import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { classifyTorrentSource } from '../utils/anime-media-organizer.js';
import {
  parseTorrentBatch,
  readTorrentLibrary,
  queueTorrentSource,
  saveTorrentLibrary,
  updateTorrentLibraryEntry,
  removeTorrentLibraryEntry
} from '../utils/torrent-library.js';
import { isSupabaseConfigured, supabase, supabasePublishableKey, supabaseUrl } from '../lib/supabase.js';

const TORRENT_API = String(import.meta.env.VITE_TORRENT_SERVICE_URL || 'https://torrent-ntdm.onrender.com').replace(/\/+$/, '');

function formatBytes(value) {
  const bytes = Number(value) || 0;
  if (!bytes) return 'Size unknown';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const index = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  return (bytes / Math.pow(1024, index)).toFixed(index > 1 ? 1 : 0) + ' ' + units[index];
}

function availabilityLabel(item) {
  const status = item.availability || 'unknown';
  if (status === 'online') return (Number(item.peerCount) || 0) + ' peer' + (Number(item.peerCount) === 1 ? '' : 's') + ' found';
  if (status === 'no-peers') return 'No peers found';
  if (status === 'unreachable') return 'No metadata response';
  if (status === 'error') return 'Check failed';
  if (status === 'checking') return 'Checking availability…';
  return 'Not checked yet';
}

function statusClass(item) {
  const value = item.availability || 'unknown';
  return value === 'online' ? 'is-online'
    : value === 'no-peers' || value === 'unreachable' || value === 'error' ? 'is-unavailable'
      : 'is-pending';
}

export default function DownloadsPage({ Header, Footer }) {
  const [searchParams] = useSearchParams();
  const [pasted, setPasted] = useState('');
  const [items, setItems] = useState(() => readTorrentLibrary());
  const [session, setSession] = useState(null);
  const [authReady, setAuthReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [checking, setChecking] = useState(false);
  const [message, setMessage] = useState('');
  const [messageError, setMessageError] = useState(false);
  const [serviceReady, setServiceReady] = useState(null);
  const [expanded, setExpanded] = useState('');
  const autoStarted = useRef(false);
  const autoDownloadId = searchParams.get('autodownload');
  const parsedCount = useMemo(() => parseTorrentBatch(pasted).length, [pasted]);

  const refreshItems = useCallback(() => setItems(readTorrentLibrary()), []);

  useEffect(() => {
    if (!supabase) {
      setAuthReady(true);
      return undefined;
    }
    let active = true;
    supabase.auth.getSession().then(({ data }) => {
      if (!active) return;
      setSession(data.session || null);
      setAuthReady(true);
    }).catch(() => setAuthReady(true));
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, next) => {
      setSession(next || null);
      setAuthReady(true);
    });
    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, []);

  useEffect(() => {
    let active = true;
    fetch(TORRENT_API + '/healthz', { cache: 'no-store' })
      .then(response => response.ok ? response.json() : Promise.reject(new Error('offline')))
      .then(() => { if (active) setServiceReady(true); })
      .catch(() => { if (active) setServiceReady(false); });
    return () => { active = false; };
  }, []);

  const requestApi = useCallback(async (path, body) => {
    if (!supabase || !isSupabaseConfigured || !supabaseUrl || !supabasePublishableKey) {
      throw new Error('AniOrbit accounts are not configured, so the download service cannot verify your sign-in.');
    }
    const { data, error } = await supabase.auth.getSession();
    if (error) throw error;
    const token = data.session?.access_token;
    if (!token) throw new Error('Sign in to AniOrbit using the account button at the top of the page first.');
    const response = await fetch(TORRENT_API + path, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer ' + token,
        apikey: supabasePublishableKey,
        'X-Supabase-Url': supabaseUrl
      },
      body: JSON.stringify(body)
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result.error || 'The download service returned an error (' + response.status + ').');
    return result;
  }, []);

  const checkEntries = useCallback(async (entries) => {
    if (!entries.length) return;
    setChecking(true);
    setMessageError(false);
    setMessage('Checking imported magnets for responding peers…');
    try {
      const result = await requestApi('/api/torrents/check', { sources: entries.map(item => item.source) });
      const current = readTorrentLibrary();
      const updated = current.map(item => {
        const index = entries.findIndex(entry => entry.source === item.source);
        if (index < 0) return item;
        const status = result.results?.[index] || { status: 'error', message: 'No result returned.' };
        return {
          ...item,
          availability: status.status || 'error',
          peerCount: Number(status.peerCount) || 0,
          progress: Number(status.progress) || 0,
          files: Array.isArray(status.files) ? status.files : item.files || [],
          availabilityMessage: status.message || '',
          checkedAt: status.checkedAt || new Date().toISOString()
        };
      });
      saveTorrentLibrary(updated);
      setItems(updated);
      const online = result.results?.filter(item => item?.status === 'online').length || 0;
      const unavailable = result.results?.filter(item => ['no-peers', 'unreachable'].includes(item?.status)).length || 0;
      setMessage(online + ' responding · ' + unavailable + ' with no peers or metadata response. No response does not prove a torrent is permanently dead.');
    } catch (error) {
      setMessage(error.message || 'Availability checks could not be completed.');
      setMessageError(true);
    } finally {
      setChecking(false);
    }
  }, [requestApi]);

  const importBatch = useCallback(async () => {
    const sources = parseTorrentBatch(pasted);
    if (!sources.length) {
      setMessage('No valid magnet links were detected. Paste the full magnet:? strings directly together; spaces are not required.');
      setMessageError(true);
      return;
    }
    if (sources.length > 30) {
      setMessage('This import contains ' + sources.length + ' magnets. Import up to 30 at a time.');
      setMessageError(true);
      return;
    }
    const added = [];
    for (const source of sources) {
      const parsed = classifyTorrentSource(source);
      const saved = queueTorrentSource(source, parsed.title || parsed.releaseName, {
        ...parsed,
        languageHints: parsed.audioLanguages || []
      });
      if (saved.ok) added.push(saved.entry);
    }
    setPasted('');
    refreshItems();
    setMessageError(false);
    setMessage(sources.length + ' magnet' + (sources.length === 1 ? '' : 's') + ' imported into this browser’s private catalogue.');
    if (added.length) await checkEntries(added);
  }, [pasted, refreshItems, checkEntries]);

  const startDownload = useCallback(async (item, automatic = false) => {
    if (!item || busy) return;
    setBusy(true);
    setMessageError(false);
    setMessage(automatic ? 'Preparing your automatic download…' : 'Connecting to the torrent and preparing the file…');
    try {
      const organization = item.organization || {};
      const result = await requestApi('/api/downloads', {
        source: item.source,
        title: organization.title || item.name,
        episode: Number(organization.episode) || null,
        mediaType: organization.mediaType || null
      });
      updateTorrentLibraryEntry(item.id, { lastDownloadAt: new Date().toISOString() });
      refreshItems();
      const anchor = document.createElement('a');
      anchor.href = TORRENT_API + result.downloadUrl;
      anchor.rel = 'noopener noreferrer';
      anchor.style.display = 'none';
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      setMessage('Download started: ' + result.fileName + ' · ' + formatBytes(result.size) + '. Your browser will handle the file download.');
    } catch (error) {
      setMessage(error.message || 'The download could not be started.');
      setMessageError(true);
    } finally {
      setBusy(false);
    }
  }, [busy, requestApi, refreshItems]);

  useEffect(() => {
    if (!autoDownloadId || !authReady || autoStarted.current) return;
    const item = items.find(entry => entry.id === autoDownloadId);
    if (!item) return;
    autoStarted.current = true;
    startDownload(item, true);
  }, [autoDownloadId, authReady, items, startDownload]);

  const removeEntry = id => {
    const next = removeTorrentLibraryEntry(id);
    setItems(next);
    setMessage('Removed from your local catalogue.');
    setMessageError(false);
  };

  return <><Header showSearch={false} /><main className="ao-downloads-page">
    <section className="ao-downloads-hero">
      <div><span className="ao-discovery-kicker">YOUR PRIVATE LIBRARY</span><h1>Downloads</h1><p>Import magnet links in one paste. AniOrbit checks peer availability, matches titles and episodes, and sends selected files to your browser.</p></div>
      <div className={'ao-download-service'+(serviceReady ? ' is-ready' : serviceReady === false ? ' is-offline' : '')}>
        <span className="ao-download-service-dot" />
        <span>{serviceReady === null ? 'Checking service' : serviceReady ? 'Download service online' : 'Download service unavailable'}</span>
      </div>
    </section>

    <section className="ao-download-import">
      <div className="ao-download-section-title"><div><span className="ao-download-kicker">BULK IMPORT</span><h2>Paste your magnets</h2></div><span>{parsedCount} detected</span></div>
      <p>Paste full magnet links exactly as copied. They can run together with no spaces or line breaks; tracker parameters are kept intact.</p>
      <textarea value={pasted} onChange={event => setPasted(event.target.value)} rows={7} placeholder="magnet:?xt=urn:btih:...&dn=Release+Name&tr=...&#10;magnet:?xt=urn:btih:...&dn=Another+Release&tr=..." aria-label="Bulk magnet links" spellCheck="false" />
      <div className="ao-download-import-actions"><span>Up to 30 magnets per import</span><button type="button" onClick={importBatch} disabled={!parsedCount || checking}>Import {parsedCount || ''} magnet{parsedCount === 1 ? '' : 's'}</button></div>
    </section>

    {message && <p className={'ao-download-message'+(messageError ? ' is-error' : '')} role="status">{message}</p>}

    <section className="ao-download-library">
      <div className="ao-download-section-title"><div><span className="ao-download-kicker">SAVED IN THIS BROWSER</span><h2>Imported catalogue</h2></div><div className="ao-download-library-actions"><span>{items.length} saved</span><button type="button" onClick={() => checkEntries(items)} disabled={!items.length || checking}>{checking ? 'Checking…' : 'Check all'}</button></div></div>
      {!items.length ? <div className="ao-download-empty"><span>↓</span><h3>Your catalogue is empty</h3><p>Paste your magnet links above to build your private download library.</p></div> :
        <div className="ao-download-list">{items.map(item => {
          const organization = item.organization || {};
          const release = organization.releaseName || item.name;
          const languageHints = organization.languageHints || organization.audioLanguages || [];
          const tags = [organization.mediaTypeLabel || 'Release', organization.year, organization.episode ? 'S' + (organization.season || 1) + ' · E' + organization.episode : null, languageHints.length ? languageHints.join(' · ') + ' tag' : null].filter(Boolean);
          return <article className="ao-download-item" key={item.id}>
            <div className="ao-download-item-main">
              <div className="ao-download-item-heading"><h3>{organization.title || item.name || 'Unknown release'}</h3><span className={'ao-download-status '+statusClass(item)}>{availabilityLabel(item)}</span></div>
              <p className="ao-download-release">{release}</p>
              <div className="ao-download-tags">{tags.map(tag => <span key={tag}>{tag}</span>)}</div>
              {item.availabilityMessage && <p className="ao-download-note">{item.availabilityMessage}</p>}
              <button className="ao-download-details-toggle" type="button" onClick={() => setExpanded(expanded === item.id ? '' : item.id)}>{expanded === item.id ? 'Hide details' : 'Details'}</button>
              {expanded === item.id && <div className="ao-download-details"><code>{item.source}</code>{Array.isArray(item.files) && item.files.length > 0 && <ul>{item.files.slice(0, 12).map(file => <li key={file.index}>{file.name} · {formatBytes(file.size)}</li>)}</ul>}</div>}
            </div>
            <div className="ao-download-item-actions">
              <button type="button" onClick={() => startDownload(item)} disabled={busy || !serviceReady}>{busy ? 'Preparing…' : 'Download'}</button>
              <button type="button" className="is-secondary" onClick={() => checkEntries([item])} disabled={checking}>{checking ? 'Checking…' : 'Recheck'}</button>
              <button type="button" className="is-quiet" onClick={() => removeEntry(item.id)} disabled={busy}>Remove</button>
            </div>
          </article>;
        })}</div>}
    </section>
    <p className="ao-download-footnote">Language labels are release-name hints, not verified audio-track data. “No peers found” means the service did not see peers during its check; it does not prove the source is permanently dead. Your catalogue is stored locally in this browser and is not shared between devices.</p>
  </main><Footer /></>;
}
