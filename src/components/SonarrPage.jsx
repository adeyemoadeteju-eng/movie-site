import React, { useState } from 'react';
import { Link } from 'react-router-dom';

const URL_STORAGE_KEY = 'aniorbit-sonarr-url-v1';

function cleanServerUrl(value) {
  const parsed = new URL(String(value || '').trim());
  if (!['http:', 'https:'].includes(parsed.protocol)) {
    throw new Error('Use an http:// or https:// Sonarr server address.');
  }
  if (parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new Error('Enter only the Sonarr server address, without login details or query parameters.');
  }
  const isLoopback = ['localhost', '127.0.0.1', '[::1]'].includes(parsed.hostname);
  if (parsed.protocol === 'http:' && !isLoopback) {
    throw new Error('Use HTTPS for a remote Sonarr server. Plain HTTP is only allowed for localhost.');
  }
  return parsed.toString().replace(/\/+$/, '');
}

function apiRoot(serverUrl) {
  return /\/api\/v3$/i.test(serverUrl) ? serverUrl : serverUrl + '/api/v3';
}

async function requestSonarr(serverUrl, apiKey, path) {
  const response = await fetch(apiRoot(serverUrl) + path, {
    method: 'GET',
    headers: { 'X-Api-Key': apiKey, Accept: 'application/json' },
    cache: 'no-store',
    credentials: 'omit'
  });
  if (response.status === 401 || response.status === 403) {
    throw new Error('Sonarr rejected the API key. Check the key in Sonarr → Settings → General.');
  }
  if (!response.ok) {
    throw new Error('Sonarr returned HTTP ' + response.status + '. Check the address and API access.');
  }
  return response.json();
}

function episodeCounts(series) {
  const stats = series.statistics || {};
  const downloaded = Number(stats.episodeFileCount || 0);
  const total = Number(stats.episodeCount || stats.totalEpisodeCount || 0);
  if (total > 0) return downloaded + ' / ' + total + ' episodes available';
  if (downloaded > 0) return downloaded + ' episode files available';
  return 'Episode file totals not reported';
}

function queueLabel(item) {
  const episode = item.episode || {};
  const seriesName = item.series?.title || 'Series';
  const episodeName = episode.title || item.title || 'Episode';
  const season = Number(episode.seasonNumber);
  const number = Number(episode.episodeNumber);
  const code = Number.isFinite(season) && Number.isFinite(number)
    ? ' · S' + String(season).padStart(2, '0') + 'E' + String(number).padStart(2, '0')
    : '';
  return { seriesName, episodeName, code };
}

export default function SonarrPage({ Header, Footer }) {
  const [serverUrl, setServerUrl] = useState(() => {
    try { return localStorage.getItem(URL_STORAGE_KEY) || 'http://localhost:8989'; }
    catch { return 'http://localhost:8989'; }
  });
  const [apiKey, setApiKey] = useState('');
  const [connected, setConnected] = useState(false);
  const [version, setVersion] = useState('');
  const [series, setSeries] = useState([]);
  const [queue, setQueue] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [lastUpdated, setLastUpdated] = useState('');

  const connect = async event => {
    event.preventDefault();
    if (loading) return;
    setLoading(true);
    setError('');
    try {
      const cleanUrl = cleanServerUrl(serverUrl);
      const key = apiKey.trim();
      if (!key) throw new Error('Enter the API key from Sonarr → Settings → General.');
      const status = await requestSonarr(cleanUrl, key, '/system/status');
      const [seriesResult, queueResult] = await Promise.all([
        requestSonarr(cleanUrl, key, '/series'),
        requestSonarr(cleanUrl, key, '/queue?page=1&pageSize=50&includeSeries=true&includeEpisode=true')
      ]);
      const seriesItems = Array.isArray(seriesResult) ? seriesResult : [];
      const queueItems = Array.isArray(queueResult) ? queueResult : (queueResult?.records || []);
      setServerUrl(cleanUrl);
      try { localStorage.setItem(URL_STORAGE_KEY, cleanUrl); } catch {}
      setSeries(seriesItems.slice().sort((a, b) => String(a.title || '').localeCompare(String(b.title || ''))));
      setQueue(queueItems);
      setVersion(status?.version || '');
      setConnected(true);
      setLastUpdated(new Date().toLocaleString());
    } catch (err) {
      setConnected(false);
      setSeries([]);
      setQueue([]);
      setError(err?.message || 'Could not connect to Sonarr.');
    } finally {
      setLoading(false);
    }
  };

  const refresh = async () => {
    if (!connected || loading) return;
    setLoading(true);
    setError('');
    try {
      const cleanUrl = cleanServerUrl(serverUrl);
      const [status, seriesResult, queueResult] = await Promise.all([
        requestSonarr(cleanUrl, apiKey, '/system/status'),
        requestSonarr(cleanUrl, apiKey, '/series'),
        requestSonarr(cleanUrl, apiKey, '/queue?page=1&pageSize=50&includeSeries=true&includeEpisode=true')
      ]);
      setSeries((Array.isArray(seriesResult) ? seriesResult : []).slice().sort((a, b) => String(a.title || '').localeCompare(String(b.title || ''))));
      setQueue(Array.isArray(queueResult) ? queueResult : (queueResult?.records || []));
      setVersion(status?.version || '');
      setLastUpdated(new Date().toLocaleString());
    } catch (err) {
      setError(err?.message || 'Could not refresh Sonarr.');
      if (/API key|HTTP 401|HTTP 403/i.test(err?.message || '')) setConnected(false);
    } finally {
      setLoading(false);
    }
  };

  const disconnect = () => {
    setApiKey('');
    setConnected(false);
    setVersion('');
    setSeries([]);
    setQueue([]);
    setError('');
    setLastUpdated('');
  };

  return (
    <>
      <Header showSearch={false} />
      <main className="ao-sonarr-page">
        <div className="ao-sonarr-heading">
          <div>
            <span className="ao-sonarr-kicker">INTEGRATIONS</span>
            <h1>Sonarr</h1>
            <p>Connect your own Sonarr server to view your series library and current activity in AniOrbit.</p>
          </div>
          <a className="ao-sonarr-external" href="https://sonarr.tv/" target="_blank" rel="noreferrer">Sonarr website ↗</a>
        </div>

        <section className="ao-sonarr-connection">
          <div className="ao-sonarr-section-head">
            <div>
              <span className="ao-sonarr-eyebrow">SERVER CONNECTION</span>
              <h2>Connect your instance</h2>
            </div>
            <span className={'ao-sonarr-state' + (connected ? ' is-connected' : '')}>
              <i aria-hidden="true" />{connected ? 'Connected' : 'Not connected'}
            </span>
          </div>

          <form className="ao-sonarr-form" onSubmit={connect}>
            <label>
              Sonarr server URL
              <input
                type="url"
                value={serverUrl}
                onChange={event => setServerUrl(event.target.value)}
                placeholder="http://localhost:8989"
                autoComplete="url"
                required
              />
            </label>
            <label>
              Sonarr API key
              <input
                type="password"
                value={apiKey}
                onChange={event => setApiKey(event.target.value)}
                placeholder="Paste your Sonarr API key"
                autoComplete="off"
                spellCheck="false"
                required
              />
            </label>
            <div className="ao-sonarr-form-actions">
              <button type="submit" disabled={loading}>{loading ? 'Connecting…' : connected ? 'Reconnect' : 'Connect Sonarr'}</button>
              {connected && <button type="button" className="ao-sonarr-secondary" onClick={refresh} disabled={loading}>{loading ? 'Refreshing…' : 'Refresh library'}</button>}
              {connected && <button type="button" className="ao-sonarr-text-button" onClick={disconnect}>Disconnect</button>}
            </div>
          </form>

          <p className="ao-sonarr-security-note">
            Your API key stays in this page's memory and is not saved to AniOrbit or browser storage. The server URL is saved on this device for convenience. Use HTTPS for remote servers.
          </p>
          {error && <p className="ao-sonarr-error" role="alert">{error} If the address and key are correct, your Sonarr server or reverse proxy may need to allow requests from this AniOrbit page.</p>}
          {connected && <p className="ao-sonarr-connected-note" role="status">Connected to Sonarr {version ? 'v' + version : ''}{lastUpdated ? ' · Updated ' + lastUpdated : ''}</p>}
        </section>

        {connected && (
          <>
            <section className="ao-sonarr-library">
              <div className="ao-sonarr-section-head">
                <div><span className="ao-sonarr-eyebrow">YOUR SONARR COLLECTION</span><h2>Series library</h2></div>
                <span className="ao-sonarr-count">{series.length} {series.length === 1 ? 'series' : 'series'}</span>
              </div>
              {series.length ? (
                <div className="ao-sonarr-series-grid">
                  {series.map(item => (
                    <article className="ao-sonarr-series-card" key={item.id}>
                      <div className="ao-sonarr-series-top">
                        <h3>{item.title || 'Untitled series'}</h3>
                        <span className="ao-sonarr-series-status">{item.status || 'Unknown status'}</span>
                      </div>
                      <p>{episodeCounts(item)}</p>
                      <div className="ao-sonarr-series-meta">
                        <span>{item.monitored ? 'Monitored' : 'Not monitored'}</span>
                        {Number(item.year) > 0 && <span>{item.year}</span>}
                      </div>
                    </article>
                  ))}
                </div>
              ) : <div className="ao-sonarr-empty">No series were returned by this Sonarr instance yet.</div>}
            </section>

            <section className="ao-sonarr-queue">
              <div className="ao-sonarr-section-head">
                <div><span className="ao-sonarr-eyebrow">CURRENT ACTIVITY</span><h2>Download queue</h2></div>
                <span className="ao-sonarr-count">{queue.length} {queue.length === 1 ? 'item' : 'items'}</span>
              </div>
              {queue.length ? (
                <div className="ao-sonarr-queue-list">
                  {queue.map((item, index) => {
                    const label = queueLabel(item);
                    return (
                      <article key={item.id || item.downloadId || index}>
                        <div><b>{label.seriesName}</b><span>{label.code} · {label.episodeName}</span></div>
                        <em>{item.status || item.trackedDownloadStatus || 'In progress'}</em>
                      </article>
                    );
                  })}
                </div>
              ) : <div className="ao-sonarr-empty">The Sonarr queue is currently empty.</div>}
            </section>
          </>
        )}

        <div className="ao-sonarr-footer-note">
          <b>Read-only connection</b>
          <span>AniOrbit only reads your Sonarr system status, series library and queue. It does not add series, search indexers, or start downloads. Use your own Sonarr setup only for media you are authorized to access.</span>
        </div>
      </main>
      <Footer />
    </>
  );
}
