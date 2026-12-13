import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { organizeAnimeMedia } from '../utils/anime-media-organizer.js';
import {
  parseTorrentBatch,
  readTorrentLibrary,
  queueTorrentSource,
  saveTorrentLibrary,
  updateTorrentLibraryEntry,
  removeTorrentLibraryEntry
} from '../utils/torrent-library.js';
import { importTxtFilesSequentially } from '../utils/txt-import.js';
import { isSupabaseConfigured, supabase, supabasePublishableKey, supabaseUrl } from '../lib/supabase.js';

const TORRENT_API = String(import.meta.env.VITE_TORRENT_SERVICE_URL || 'https://torrent-ntdm.onrender.com').replace(/\/+$/, '');
const MAX_TEXT_FILES = 100;
const MAX_MAGNETS_PER_TEXT_FILE = 30;
const MAX_TEXT_IMPORT_BYTES = 10 * 1024 * 1024;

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
  if (status === 'no-peers') return 'Metadata found · no peers';
  if (status === 'unreachable') return 'Metadata not received';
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

function restoreLibraryItems() {
  const saved = readTorrentLibrary();
  let changed = false;
  const restored = saved.map(item => {
    if (item.availability !== 'checking') return item;
    changed = true;
    return {
      ...item,
      availability: 'error',
      availabilityMessage: 'The previous availability check was interrupted. Tap Recheck to try again.'
    };
  });
  if (changed) saveTorrentLibrary(restored);
  return restored;
}

export default function DownloadsPage({ Header, Footer }) {
  const [searchParams] = useSearchParams();
  const [pasted, setPasted] = useState('');
  const [items, setItems] = useState(() => restoreLibraryItems());
  const [session, setSession] = useState(null);
  const [authReady, setAuthReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [checking, setChecking] = useState(false);
  const [autoChecking, setAutoChecking] = useState(false);
  const [fileImporting, setFileImporting] = useState(false);
  const [importProgress, setImportProgress] = useState(null);
  const [message, setMessage] = useState('');
  const [messageError, setMessageError] = useState(false);
  const [serviceReady, setServiceReady] = useState(null);
  const [serviceCheckKey, setServiceCheckKey] = useState(0);
  const [expanded, setExpanded] = useState('');
  const [showLibrary, setShowLibrary] = useState(false);
  const [languageFilter, setLanguageFilter] = useState('english');
  const [privateHistory, setPrivateHistory] = useState([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState('');
  const [showOrganized, setShowOrganized] = useState(false);
  const [libraryVisibleCount, setLibraryVisibleCount] = useState(50);
  const [activePlayer, setActivePlayer] = useState(null);
  const [playerBusy, setPlayerBusy] = useState(false);
  const [playerError, setPlayerError] = useState('');
  const autoStarted = useRef(false);
  const autoDownloadId = searchParams.get('autodownload');
  const parsedCount = useMemo(() => parseTorrentBatch(pasted).length, [pasted]);
  const organizedGroups = useMemo(() => showOrganized ? organizeAnimeMedia(items) : [], [items, showOrganized]);
  const uncheckedCount = useMemo(() => items.filter(item =>
    !item.checkedAt || ['unknown', 'checking', 'error', 'unreachable'].includes(item.availability || 'unknown')
  ).length, [items]);

  const refreshItems = useCallback(() => setItems(readTorrentLibrary()), []);

  const loadPrivateHistory = useCallback(async () => {
    if (!supabase || !session?.user?.id) { setPrivateHistory([]); return; }
    setHistoryLoading(true);
    setHistoryError('');
    const { data, error } = await supabase.from('private_download_history')
      .select('id,title,file_name,size_bytes,media_type,created_at')
      .order('created_at', { ascending: false }).limit(100);
    if (error) setHistoryError('Your private download history could not be loaded.');
    else setPrivateHistory(data || []);
    setHistoryLoading(false);
  }, [session?.user?.id]);

  useEffect(() => { loadPrivateHistory(); }, [loadPrivateHistory]);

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
    let retryTimer;
    const probe = async () => {
      setServiceReady(null);
      // Render's free instance may be waking from sleep. Retry before telling
      // the user the service is offline instead of failing on one cold request.
      for (const delay of [0, 2000, 5000, 9000]) {
        if (delay) {
          await new Promise(resolve => { retryTimer = setTimeout(resolve, delay); });
        }
        if (!active) return;
        try {
          const response = await fetch(TORRENT_API + '/healthz', {
            cache: 'no-store',
            signal: AbortSignal.timeout(18000)
          });
          if (!response.ok) throw new Error('Health check returned HTTP ' + response.status);
          const health = await response.json();
          if (health?.ok !== true) throw new Error('Unexpected health response');
          if (active) setServiceReady(true);
          return;
        } catch {
          // Try again; a single cold-start timeout is not a reliable outage signal.
        }
      }
      if (active) setServiceReady(false);
    };
    probe();
    return () => {
      active = false;
      clearTimeout(retryTimer);
    };
  }, [serviceCheckKey]);

  const requestApi = useCallback(async (path, body) => {
    if (!supabase || !isSupabaseConfigured || !supabaseUrl || !supabasePublishableKey) {
      throw new Error('AniOrbit accounts are not configured, so the download service cannot verify your sign-in.');
    }
    const { data, error } = await supabase.auth.getSession();
    if (error) throw error;
    const token = data.session?.access_token;
    if (!token) throw new Error('Sign in to AniOrbit using the account button at the top of the page first.');
    let response;
    try {
      response = await fetch(TORRENT_API + path, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer ' + token,
          apikey: supabasePublishableKey,
          'X-Supabase-Url': supabaseUrl
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(path === '/api/torrents/check' ? 45_000 : 150_000)
      });
    } catch (requestError) {
      if (requestError?.name === 'TimeoutError' || requestError?.name === 'AbortError') {
        throw new Error(path === '/api/torrents/check'
          ? 'The availability check timed out. Your magnets are still saved in this browser. Tap Recheck to try again.'
          : 'The download request timed out. Your catalogue is still saved; try again.');
      }
      if (requestError instanceof TypeError) {
        throw new Error('Could not connect to the download service. Your magnets are still saved in this browser. Try Check all or Recheck again.');
      }
      throw requestError;
    }
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result.error || 'The download service returned an error (' + response.status + ').');
    return result;
  }, []);

  const checkEntries = useCallback(async (entries) => {
    if (!entries.length) return;
    const requested = entries.length === 1
      ? entries
      : entries.filter(item => !item.checkedAt || ['unknown', 'checking', 'error', 'unreachable'].includes(item.availability || 'unknown'));
    if (!requested.length) {
      setMessage('All saved magnets have already been checked. Use Recheck on an individual release to refresh it.');
      setMessageError(false);
      return true;
    }
    const batch = requested.slice(0, 30);
    setChecking(true);
    setMessageError(false);
    const sources = new Set(batch.map(item => item.source));
    const pending = readTorrentLibrary().map(item => sources.has(item.source)
      ? { ...item, availability: 'checking', availabilityMessage: '' }
      : item);
    saveTorrentLibrary(pending);
    setItems(pending);
    setMessage('Checking ' + batch.length + ' magnet' + (batch.length === 1 ? '' : 's') + '…');
    try {
      const result = await requestApi('/api/torrents/check', { sources: batch.map(item => item.source) });
      const bySource = new Map(batch.map((entry, index) => [
        entry.source,
        result.results?.[index] || { status: 'error', message: 'No result returned.' }
      ]));
      const current = readTorrentLibrary();
      const updated = current.map(item => {
        const status = bySource.get(item.source);
        if (!status) return item;
        return {
          ...item,
          availability: status.status || 'error',
          peerCount: Number(status.peerCount) || 0,
          progress: Number(status.progress) || 0,
          files: Array.isArray(status.files) ? status.files : item.files || [],
          metadataReady: typeof status.metadataReady === 'boolean' ? status.metadataReady : item.metadataReady,
          connectedPeerCount: Number(status.connectedPeerCount) || 0,
          trackerCount: Number(status.trackerCount) || 0,
          discoverySignals: Array.isArray(status.discoverySignals) ? status.discoverySignals : [],
          availabilityMessage: status.message || '',
          checkedAt: status.checkedAt || new Date().toISOString()
        };
      });
      saveTorrentLibrary(updated);
      setItems(updated);
      const results = result.results || [];
      const withPeers = results.filter(item => item?.status === 'online').length;
      const metadataNoPeers = results.filter(item => item?.status === 'no-peers').length;
      const metadataMissing = results.filter(item => item?.status === 'unreachable').length;
      const failed = results.filter(item => item?.status === 'error').length;
      const remaining = Math.max(0, requested.length - batch.length);
      setMessage(batch.length + ' checked · ' + withPeers + ' with peers · ' + metadataNoPeers + ' metadata found but no peers · ' + metadataMissing + ' metadata not received · ' + failed + ' failed.' + (remaining ? ' ' + remaining + ' unchecked magnets remain.' : ''));
      return true;
    } catch (error) {
      const updated = readTorrentLibrary().map(item => sources.has(item.source)
        ? { ...item, availability: 'error', availabilityMessage: error.message || 'Availability check failed.' }
        : item);
      saveTorrentLibrary(updated);
      setItems(updated);
      setMessage(error.message || 'Availability checks could not be completed. Your saved catalogue is unchanged.');
      setMessageError(true);
      return false;
    } finally {
      setChecking(false);
    }
  }, [requestApi]);

  const loadTextFiles = useCallback(async (event) => {
    const input = event.currentTarget;
    const files = Array.from(input.files || []);
    input.value = '';
    if (!files.length) return;
    if (files.length > MAX_TEXT_FILES) {
      setMessage('You can import a maximum of 100 .txt files at a time. Select 100 files or fewer.');
      setMessageError(true);
      return;
    }
    if (files.some(file => !/\.txt$/i.test(file.name) && file.type !== 'text/plain')) {
      setMessage('Please select plain-text .txt files only.');
      setMessageError(true);
      return;
    }
    const totalBytes = files.reduce((sum, file) => sum + Number(file.size || 0), 0);
    if (totalBytes > MAX_TEXT_IMPORT_BYTES) {
      setMessage('The selected text files are larger than 10 MB total. Split the list into smaller imports and try again.');
      setMessageError(true);
      return;
    }

    setFileImporting(true);
    setMessageError(false);
    setImportProgress({ fileNumber: 0, totalFiles: files.length, fileName: 'Starting…', added: 0, checked: 0 });
    let result;
    try {
      result = await importTxtFilesSequentially({
        files,
        refreshItems,
        onProgress: progress => setImportProgress(progress),
      });
    } finally {
      setAutoChecking(false);
      setFileImporting(false);
      setImportProgress(null);
      refreshItems();
    }

    const { added, duplicates, rejected, detected, skipped, checked, processedFiles, readErrors, stopped, stopReason, availabilityPaused, availabilityFailureCount } = result;
    const summary = 'TXT import: ' + processedFiles + '/' + files.length + ' files processed · ' + added + ' new magnets added'
      + (duplicates ? ' · ' + duplicates + ' duplicates skipped' : '')
      + (rejected ? ' · ' + rejected + ' not added (library limit)' : '')
      + (skipped ? ' · ' + skipped + ' extra magnet' + (skipped === 1 ? '' : 's') + ' skipped (30 per TXT maximum)' : '')
      + (readErrors ? ' · ' + readErrors + ' files could not be read' : '')
      + '.';
    if (stopped) {
      setMessage(summary + ' ' + stopReason);
      setMessageError(true);
    } else if (!detected) {
      setMessage(summary + ' No valid magnet links were found in those files.');
      setMessageError(true);
    } else {
      setMessage(summary + ' Peer checks are not run during import. Use Check next 30 to check availability when you are ready.');
      setMessageError(readErrors > 0 || rejected > 0);
    }
  }, [refreshItems]);

  const importBatch = useCallback(async (rawText = pasted) => {
    const sources = parseTorrentBatch(rawText);
    if (!sources.length) {
      setMessage('No valid magnet links were detected. Paste magnets or load a .txt file containing magnet links.');
      setMessageError(true);
      return;
    }
    let added = 0;
    let duplicates = 0;
    let rejected = 0;
    for (const source of sources) {
      const parsed = classifyTorrentSource(source);
      const saved = queueTorrentSource(source, parsed.title || parsed.releaseName, {
        ...parsed,
        languageHints: parsed.audioLanguages || []
      });
      if (!saved.ok) rejected += 1;
      else if (saved.duplicate) duplicates += 1;
      else added += 1;
    }
    setPasted('');
    refreshItems();
    const summary = added + ' new magnet' + (added === 1 ? '' : 's') + ' saved'
      + (duplicates ? ' · ' + duplicates + ' same-info-hash duplicate' + (duplicates === 1 ? '' : 's') + ' skipped' : '')
      + (rejected ? ' · ' + rejected + ' could not be added (library limit or storage)' : '')
      + '. Different language releases are kept when they are separate torrents.';
    setMessage(summary + ' Peer checks are not run during import; they happen when you press Download or Check next 30.');
    setMessageError(rejected > 0);
  }, [pasted, refreshItems]);

  const startDownload = useCallback(async (item, automatic = false, selection = {}) => {
    if (!item || busy) return;
    setBusy(true);
    setMessageError(false);
    setMessage(automatic ? 'Preparing your selected episode…' : 'Connecting to the torrent and preparing the selected file…');
    try {
      const organization = item.organization || {};
      const rawFileIndex = selection.fileIndex ?? organization.fileIndex;
      const fileIndex = rawFileIndex !== undefined && rawFileIndex !== null && rawFileIndex !== ''
        && Number.isInteger(Number(rawFileIndex)) && Number(rawFileIndex) >= 0 ? Number(rawFileIndex) : undefined;
      const selectedEpisode = selection.episode ?? organization.episode;
      const result = await requestApi('/api/downloads', {
        source: item.source,
        title: selection.title || organization.title || item.name,
        episode: Number(selectedEpisode) || null,
        fileIndex,
        mediaType: selection.mediaType || organization.mediaType || null
      });
      updateTorrentLibraryEntry(item.id, { lastDownloadAt: new Date().toISOString() });
      if (session?.user?.id && supabase) {
        const { error: historyInsertError } = await supabase.from('private_download_history').insert({
          title: String(selection.title || organization.title || item.name || 'Download').slice(0, 180),
          file_name: String(result.fileName || 'Downloaded file').slice(0, 260),
          size_bytes: Math.max(0, Number(result.size) || 0),
          media_type: String(selection.mediaType || organization.mediaType || '').slice(0, 40) || null
        });
        if (historyInsertError) setHistoryError('The download started, but AniOrbit could not save it to your private history.');
        else loadPrivateHistory();
      }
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
  }, [busy, requestApi, refreshItems, session?.user?.id, loadPrivateHistory]);

  const downloadOrganizedFile = useCallback((file) => {
    if (!file) return;
    const torrentItem = readTorrentLibrary().find(item => item.id === file.torrentId);
    if (!torrentItem) {
      setMessage('That torrent is no longer in your library. Recheck the release and try again.');
      setMessageError(true);
      return;
    }
    const rawFileIndex = file.fileIndex !== undefined && file.fileIndex !== null ? file.fileIndex : file.index;
    if (rawFileIndex === undefined || rawFileIndex === null || rawFileIndex === '' || !Number.isInteger(Number(rawFileIndex)) || Number(rawFileIndex) < 0) {
      setMessage('AniOrbit could not identify the exact file in this torrent. Recheck its metadata and try again.');
      setMessageError(true);
      return;
    }
    startDownload(torrentItem, false, {
      title: file.name || file.title || torrentItem.name,
      episode: file.episode || null,
      fileIndex: Number(rawFileIndex),
      mediaType: file.mediaType || torrentItem.organization?.mediaType || null
    });
  }, [startDownload]);

  const playFile = useCallback(async (file) => {
    if (!file || playerBusy) return;
    const torrentItem = readTorrentLibrary().find(item => item.id === file.torrentId);
    if (!torrentItem) {
      setMessage('That torrent is no longer in your library. Recheck the release and try again.');
      setMessageError(true);
      return;
    }
    setPlayerBusy(true);
    setPlayerError('');
    setMessage('Preparing the video stream and selecting the exact file…');
    try {
      const organization = torrentItem.organization || {};
      const result = await requestApi('/api/downloads', {
        source: torrentItem.source,
        title: file.title || organization.title || torrentItem.name,
        episode: Number(file.episode) || Number(organization.episode) || null,
        fileIndex: file.fileIndex !== undefined && file.fileIndex !== null ? Number(file.fileIndex) : Number(file.index),
        mediaType: file.mediaType || organization.mediaType || null
      });
      setActivePlayer({
        id: result.id,
        token: result.streamToken,
        src: TORRENT_API + result.streamUrl,
        title: file.title || organization.title || torrentItem.name,
        fileName: result.fileName
      });
      setMessage('Stream prepared: ' + result.fileName + ' · ' + formatBytes(result.size) + '. Use the player controls to seek.');
      setMessageError(false);
    } catch (error) {
      setMessage(error.message || 'The video stream could not be started.');
      setMessageError(true);
    } finally {
      setPlayerBusy(false);
    }
  }, [playerBusy, requestApi]);

  const closePlayer = useCallback(() => {
    const current = activePlayer;
    setActivePlayer(null);
    setPlayerError('');
    if (current?.id && current?.token) {
      requestApi('/api/downloads/' + current.id + '/stop', { token: current.token }).catch(() => {});
    }
  }, [activePlayer, requestApi]);

  useEffect(() => {
    if (!autoDownloadId || !authReady || autoStarted.current) return;
    const item = items.find(entry => entry.id === autoDownloadId);
    if (!item) return;
    const rawFileIndex = searchParams.get('fileIndex');
    const parsedFileIndex = rawFileIndex !== null && rawFileIndex.trim() !== '' ? Number(rawFileIndex) : undefined;
    const rawEpisode = searchParams.get('episode');
    const parsedEpisode = rawEpisode !== null && rawEpisode.trim() !== '' ? Number(rawEpisode) : undefined;
    const selection = {
      title: searchParams.get('downloadTitle') || undefined,
      episode: Number.isInteger(parsedEpisode) && parsedEpisode > 0 ? parsedEpisode : undefined,
      fileIndex: Number.isInteger(parsedFileIndex) && parsedFileIndex >= 0 ? parsedFileIndex : undefined,
      mediaType: searchParams.get('mediaType') || undefined
    };
    autoStarted.current = true;
    startDownload(item, true, selection);
  }, [autoDownloadId, authReady, items, searchParams, startDownload]);

  const removeEntry = id => {
    const next = removeTorrentLibraryEntry(id);
    setItems(next);
    setMessage('Removed from your local catalogue.');
    setMessageError(false);
  };

  return <><Header showSearch={false} /><main className="ao-downloads-page">
    <section className="ao-downloads-hero">
      <div><span className="ao-discovery-kicker">YOUR PRIVATE LIBRARY</span><h1>Downloads</h1><p>Paste magnet links or load a .txt list. Imports save instantly; peer checks only run when requested, and downloads start directly from the title page.</p></div>
      <div className={'ao-download-service'+(serviceReady ? ' is-ready' : serviceReady === false ? ' is-offline' : '')}>
        <span className="ao-download-service-dot" />
        <span>{serviceReady === null ? 'Connecting to download service…' : serviceReady ? 'Download service online' : 'Service unreachable'}</span>
        {serviceReady === false && <button type="button" onClick={() => setServiceCheckKey(value => value + 1)}>Reconnect</button>}
      </div>
    </section>

    <section className="ao-download-import">
      <div className="ao-download-section-title"><div><span className="ao-download-kicker">BULK IMPORT</span><h2>Paste your magnets</h2></div><span>{parsedCount} detected</span></div>
      <p>Paste full magnet links exactly as copied. They can run together with no spaces or line breaks; tracker parameters are kept intact.</p>
      <textarea value={pasted} onChange={event => setPasted(event.target.value)} rows={7} placeholder="magnet:?xt=urn:btih:...&dn=Release+Name&tr=...&#10;magnet:?xt=urn:btih:...&dn=Another+Release&tr=..." aria-label="Bulk magnet links" spellCheck="false" />
      <div className="ao-download-file-row">
        <label className="ao-download-file-button">
          Add .txt files
          <input type="file" accept=".txt,text/plain" multiple aria-label="Add magnet text files" onChange={loadTextFiles} disabled={fileImporting || checking || autoChecking} />
        </label>
        <span>Up to 100 TXT files · 30 magnets per file · 10 MB total · processed one file at a time</span>
      </div>
      <div className="ao-download-import-actions"><span>Up to 3,000 saved magnets · no peer checks during import</span><button type="button" onClick={() => importBatch()} disabled={!parsedCount || checking || autoChecking || fileImporting}>Import {parsedCount || ''} magnet{parsedCount === 1 ? '' : 's'}</button></div>
      {importProgress && <div className="ao-download-import-progress" role="status">
        <div><strong>Processing TXT {importProgress.fileNumber} of {importProgress.totalFiles}</strong><span>{importProgress.fileName}</span></div>
        <div className="ao-download-import-progress-track"><i style={{ width: (importProgress.fileNumber / importProgress.totalFiles * 100) + '%' }} /></div>
        <small>{importProgress.magnetsInFile || 0} magnets in this file · {importProgress.added || 0} added · {importProgress.checked || 0} checked so far</small>
      </div>}
    </section>

    {message && <p className={'ao-download-message'+(messageError ? ' is-error' : '')} role="status">{message}</p>}

    {activePlayer && <section className="ao-download-player">
      <div className="ao-download-player-heading"><div><span className="ao-download-kicker">ANIORBIT STREAM PLAYER</span><h2>{activePlayer.title}</h2><p>{activePlayer.fileName}</p></div><button type="button" onClick={closePlayer}>Stop playback</button></div>
      <video key={activePlayer.id} controls playsInline preload="metadata" crossOrigin="anonymous" src={activePlayer.src} onError={() => setPlayerError('This browser may not support this video container or codec. MP4 (H.264/AAC) and WebM are the safest browser formats; use Download or choose a compatible file if playback is unavailable.')} />
      {playerError && <p className="ao-download-player-error" role="alert">{playerError}</p>}
      <p className="ao-download-player-note">Video is streamed from the torrent with HTTP byte-range support, so seeking does not stop the torrent session. MKV and some HEVC files may still need a compatible player.</p>
    </section>}

    <section className="ao-download-library ao-private-downloads">
      <div className="ao-download-section-title">
        <div><span className="ao-download-kicker">PRIVATE TO YOUR ACCOUNT</span><h2>My Downloads</h2></div>
        <span className="ao-download-private-label">🔒 Only you</span>
      </div>
      {!session?.user?.id ? <p className="ao-download-footnote">Sign in to see your private download history. It is never shown on public profiles.</p> : <>
        {historyError && <p className="ao-download-note" role="status">{historyError}</p>}
        {historyLoading ? <p className="ao-download-footnote">Loading your private downloads…</p> : privateHistory.length ? <div className="ao-download-list">
          {privateHistory.map(entry => <article className="ao-download-item" key={entry.id}>
            <div className="ao-download-item-main">
              <div className="ao-download-item-heading"><h3>{entry.title}</h3><span className="ao-download-status is-online">Started</span></div>
              <p className="ao-download-release">{entry.file_name}</p>
              <div className="ao-download-tags"><span>{formatBytes(entry.size_bytes)}</span><span>{new Date(entry.created_at).toLocaleString()}</span></div>
            </div>
            <button type="button" className="is-quiet" onClick={async () => {
              const { error } = await supabase.from('private_download_history').delete().eq('id', entry.id);
              if (!error) setPrivateHistory(current => current.filter(item => item.id !== entry.id));
              else setHistoryError('Could not remove this history entry.');
            }}>Remove</button>
          </article>)}
        </div> : <div className="ao-download-empty"><span>↓</span><h3>No downloads recorded yet</h3><p>Files you start from AniOrbit will appear here.</p></div>}
      </>}
      <p className="ao-download-footnote">This is private download history, not cloud storage. The actual files are saved by your browser to your device.</p>
    </section>

    <section className="ao-download-library ao-download-organized">
      <div className="ao-download-section-title">
        <div><span className="ao-download-kicker">AUTOMATIC FILE SORTING</span><h2>Organized titles</h2></div>
        <button type="button" className="ao-download-toggle" onClick={() => setShowOrganized(value => !value)}>{showOrganized ? 'Hide video files' : 'Show video files'}</button>
      </div>
      {showOrganized && (organizedGroups.length ? <>
        <div className="ao-download-organized-summary">{organizedGroups.length} titles · {organizedGroups.reduce((sum, group) => sum + group.files.length, 0)} video files</div>
        {organizedGroups.map(group => <article className="ao-download-group" key={group.title.toLowerCase()}>
          <div className="ao-download-group-heading"><h3>{group.title}</h3><span>{group.files.length} file{group.files.length === 1 ? '' : 's'}</span></div>
          <div className="ao-download-media-list">{group.files.map(file => <div className="ao-download-media-row" key={file.torrentId + ':' + String(file.fileIndex ?? file.index) + ':' + file.name}>
            <div><strong>{file.season || file.episode ? 'Season ' + (file.season || 1) + ' · Episode ' + (file.episode || '?') : file.name}</strong><small>{file.name} · {(file.languageHints || []).join(' / ') || 'Language not tagged'} · {formatBytes(file.size)}</small></div>
            <div className="ao-download-media-actions">
              <button type="button" className="ao-download-media-download" onClick={() => downloadOrganizedFile(file)} disabled={!serviceReady || busy || (file.fileIndex === null && file.index === undefined)}>{busy ? 'Preparing…' : 'Download'}</button>
              <button type="button" className="ao-download-media-play" onClick={() => playFile(file)} disabled={!serviceReady || playerBusy || (file.fileIndex === null && file.index === undefined)}>{playerBusy ? 'Preparing…' : 'Play'}</button>
            </div>
          </div>)}</div>
        </article>)}
      </> : <p className="ao-download-footnote">No organized video files yet. File lists appear after you check a release or start a download.</p>)}
    </section>

    <section className="ao-download-library">
      <div className="ao-download-section-title">
        <div><span className="ao-download-kicker">SAVED IN THIS BROWSER</span><h2>Imported catalogue</h2></div>
        <div className="ao-download-library-actions">
          <span>{items.length} / 3,000 saved · {uncheckedCount} unchecked</span>
          <button type="button" onClick={() => checkEntries(items)} disabled={!uncheckedCount || checking || autoChecking || fileImporting}>{checking ? 'Checking…' : 'Check next 30'}</button>
          <button type="button" className="ao-download-toggle" onClick={() => { setShowLibrary(value => !value); setLibraryVisibleCount(50); }}>{showLibrary ? 'Hide saved releases' : 'Manage saved releases'}</button>
        </div>
      </div>
      {showLibrary && (!items.length ? <div className="ao-download-empty"><span>↓</span><h3>Your catalogue is empty</h3><p>Paste your magnet links above to build your private download library.</p></div> :
        <>
          <div className="ao-download-language-filter">
            <label htmlFor="ao-language-filter">Audio language</label>
            <select id="ao-language-filter" value={languageFilter} onChange={event => { setLanguageFilter(event.target.value); setLibraryVisibleCount(50); }}>
              <option value="english">English audio</option>
              <option value="all">All languages</option>
            </select>
          </div>
          {(() => {
            const visibleItems = items.filter(item => {
              if (languageFilter === 'all') return true;
              const organization = item.organization || {};
              const hints = organization.languageHints || organization.audioLanguages || [];
              return hints.some(value => /^(?:english|eng|en)$/i.test(String(value)));
            });
            return <>
              <p className="ao-download-footnote">{visibleItems.length} English-tagged releases shown. Spanish-only and untagged entries stay saved; choose All languages to view them.</p>
              <div className="ao-download-list">{visibleItems.slice(0,libraryVisibleCount).map(item => {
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
                    {expanded === item.id && <div className="ao-download-details"><code>{item.source}</code>{typeof item.metadataReady === 'boolean' && <p>Metadata: {item.metadataReady ? 'received' : 'not received'} · Peers connected: {Number(item.connectedPeerCount) || 0} · Trackers listed: {Number(item.trackerCount) || 0}</p>}{Array.isArray(item.discoverySignals) && item.discoverySignals.length > 0 && <p>Discovery checks with no peers: {item.discoverySignals.join(', ')}</p>}{Array.isArray(item.files) && item.files.length > 0 && <ul>{item.files.slice(0, 12).map(file => <li key={file.index}>{file.name} · {formatBytes(file.size)}</li>)}</ul>}</div>}
                  </div>
                  <div className="ao-download-item-actions">
                    <button type="button" onClick={() => startDownload(item)} disabled={busy || !serviceReady}>{busy ? 'Preparing…' : 'Download'}</button>
                    <button type="button" className="is-secondary" onClick={() => checkEntries([item])} disabled={checking || autoChecking}>{checking ? 'Checking…' : 'Recheck'}</button>
                    <button type="button" className="is-quiet" onClick={() => removeEntry(item.id)} disabled={busy}>Remove</button>
                  </div>
                </article>;
              })}</div>
              {visibleItems.length > libraryVisibleCount && <button type="button" className="ao-download-toggle ao-download-show-more" onClick={() => setLibraryVisibleCount(count => count + 50)}>Show next {Math.min(50,visibleItems.length-libraryVisibleCount)} releases</button>}
            </>;
          })()}
        </>)}
    </section>
    <p className="ao-download-footnote">Language labels are release-name hints, not verified audio-track data. “No peers found” means the service did not see peers during its check; it does not prove the source is permanently dead. Your imported catalogue is stored locally in this browser. My Downloads is private to your signed-in account.</p>
  </main><Footer /></>;
}
