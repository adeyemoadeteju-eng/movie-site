import React, { useState } from 'react';

const URL_STORAGE_KEY = 'aniorbit-radarr-url-v1';

function cleanServerUrl(value) {
  const parsed = new URL(String(value || '').trim());
  if (!['http:', 'https:'].includes(parsed.protocol)) {
    throw new Error('Use an http:// or https:// Radarr server address.');
  }
  if (parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new Error('Enter only the Radarr server address, without login details or query parameters.');
  }
  const isLoopback = ['localhost', '127.0.0.1', '[::1]'].includes(parsed.hostname);
  if (parsed.protocol === 'http:' && !isLoopback) {
    throw new Error('Use HTTPS for a remote Radarr server. Plain HTTP is only allowed for localhost.');
  }
  return parsed.toString().replace(/\/+$/, '');
}

function apiRoot(serverUrl) {
  return /\/api\/v3$/i.test(serverUrl) ? serverUrl : serverUrl + '/api/v3';
}

async function requestRadarr(serverUrl, apiKey, path) {
  const response = await fetch(apiRoot(serverUrl) + path, {
    method: 'GET',
    headers: { 'X-Api-Key': apiKey, Accept: 'application/json' },
    cache: 'no-store',
    credentials: 'omit'
  });
  if (response.status === 401 || response.status === 403) {
    throw new Error('Radarr rejected the API key. Check the key in Radarr → Settings → General.');
  }
  if (!response.ok) {
    throw new Error('Radarr returned HTTP ' + response.status + '. Check the address and API access.');
  }
  return response.json();
}

function movieFileLabel(movie) {
  if (movie.hasFile) return 'Movie file available';
  if (movie.status === 'released') return 'No movie file in library';
  return movie.status || 'No movie file';
}

function queueLabel(item) {
  const movie = item.movie || {};
  return {
    title: movie.title || item.title || 'Movie',
    year: Number(movie.year || item.year) || null
  };
}

function statusLabel(value) {
  if (!value) return 'Unknown status';
  return String(value).replace(/([a-z])([A-Z])/g, '$1 $2');
}

export default function RadarrPage({ Header, Footer }) {
  const [serverUrl, setServerUrl] = useState(() => {
    try { return localStorage.getItem(URL_STORAGE_KEY) || 'http://localhost:7878'; }
    catch { return 'http://localhost:7878'; }
  });
  const [apiKey, setApiKey] = useState('');
  const [connected, setConnected] = useState(false);
  const [version, setVersion] = useState('');
  const [movies, setMovies] = useState([]);
  const [queue, setQueue] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [lastUpdated, setLastUpdated] = useState('');

  const loadLibrary = async (cleanUrl, key) => {
    const [status, movieResult, queueResult] = await Promise.all([
      requestRadarr(cleanUrl, key, '/system/status'),
      requestRadarr(cleanUrl, key, '/movie'),
      requestRadarr(cleanUrl, key, '/queue?page=1&pageSize=50&includeMovie=true')
    ]);
    const movieItems = Array.isArray(movieResult) ? movieResult : [];
    const queueItems = Array.isArray(queueResult) ? queueResult : (queueResult?.records || []);
    setMovies(movieItems.slice().sort((a, b) => String(a.title || '').localeCompare(String(b.title || ''))));
    setQueue(queueItems);
    setVersion(status?.version || '');
    setLastUpdated(new Date().toLocaleString());
  };

  const connect = async event => {
    event.preventDefault();
    if (loading) return;
    setLoading(true);
    setError('');
    try {
      const cleanUrl = cleanServerUrl(serverUrl);
      const key = apiKey.trim();
      if (!key) throw new Error('Enter the API key from Radarr → Settings → General.');
      await loadLibrary(cleanUrl, key);
      setServerUrl(cleanUrl);
      try { localStorage.setItem(URL_STORAGE_KEY, cleanUrl); } catch {}
      setConnected(true);
    } catch (err) {
      setConnected(false);
      setMovies([]);
      setQueue([]);
      setError(err?.message || 'Could not connect to Radarr.');
    } finally {
      setLoading(false);
    }
  };

  const refresh = async () => {
    if (!connected || loading) return;
    setLoading(true);
    setError('');
    try {
      await loadLibrary(cleanServerUrl(serverUrl), apiKey);
    } catch (err) {
      setError(err?.message || 'Could not refresh Radarr.');
      if (/API key|HTTP 401|HTTP 403/i.test(err?.message || '')) setConnected(false);
    } finally {
      setLoading(false);
    }
  };

  const disconnect = () => {
    setApiKey('');
    setConnected(false);
    setVersion('');
    setMovies([]);
    setQueue([]);
    setError('');
    setLastUpdated('');
  };

  const availableCount = movies.filter(movie => movie.hasFile).length;

  return (
    <>
      <Header showSearch={false} />
      <main className="ao-radarr-page">
        <div className="ao-radarr-heading">
          <div>
            <span className="ao-radarr-kicker">INTEGRATIONS</span>
            <h1>Radarr</h1>
            <p>Connect your own Radarr server to view your movie library and current activity in AniOrbit.</p>
          </div>
          <a className="ao-radarr-external" href="https://radarr.video/" target="_blank" rel="noreferrer">Radarr website ↗</a>
        </div>

        <section className="ao-radarr-connection">
          <div className="ao-radarr-section-head">
            <div>
              <span className="ao-radarr-eyebrow">SERVER CONNECTION</span>
              <h2>Connect your instance</h2>
            </div>
            <span className={'ao-radarr-state' + (connected ? ' is-connected' : '')}>
              <i aria-hidden="true" />{connected ? 'Connected' : 'Not connected'}
            </span>
          </div>

          <form className="ao-radarr-form" onSubmit={connect}>
            <label>
              Radarr server URL
              <input
                type="url"
                value={serverUrl}
                onChange={event => setServerUrl(event.target.value)}
                placeholder="http://localhost:7878"
                autoComplete="url"
                required
              />
            </label>
            <label>
              Radarr API key
              <input
                type="password"
                value={apiKey}
                onChange={event => setApiKey(event.target.value)}
                placeholder="Paste your Radarr API key"
                autoComplete="off"
                spellCheck="false"
                required
              />
            </label>
            <div className="ao-radarr-form-actions">
              <button type="submit" disabled={loading}>{loading ? 'Connecting…' : connected ? 'Reconnect' : 'Connect Radarr'}</button>
              {connected && <button type="button" className="ao-radarr-secondary" onClick={refresh} disabled={loading}>{loading ? 'Refreshing…' : 'Refresh library'}</button>}
              {connected && <button type="button" className="ao-radarr-text-button" onClick={disconnect}>Disconnect</button>}
            </div>
          </form>

          <p className="ao-radarr-security-note">
            Your API key stays in this page's memory and is not saved to AniOrbit or browser storage. The server URL is saved on this device for convenience. Use HTTPS for remote servers.
          </p>
          {error && <p className="ao-radarr-error" role="alert">{error} If the address and key are correct, your Radarr server or reverse proxy may need to allow requests from this AniOrbit page.</p>}
          {connected && <p className="ao-radarr-connected-note" role="status">Connected to Radarr {version ? 'v' + version : ''}{lastUpdated ? ' · Updated ' + lastUpdated : ''}</p>}
        </section>

        {connected && (
          <>
            <section className="ao-radarr-library">
              <div className="ao-radarr-section-head">
                <div><span className="ao-radarr-eyebrow">YOUR RADARR COLLECTION</span><h2>Movie library</h2></div>
                <span className="ao-radarr-count">{movies.length} {movies.length === 1 ? 'movie' : 'movies'} · {availableCount} available</span>
              </div>
              {movies.length ? (
                <div className="ao-radarr-movie-grid">
                  {movies.map(movie => (
                    <article className="ao-radarr-movie-card" key={movie.id}>
                      <div className="ao-radarr-movie-top">
                        <h3>{movie.title || 'Untitled movie'}</h3>
                        {Number(movie.year) > 0 && <span className="ao-radarr-movie-year">{movie.year}</span>}
                      </div>
                      <p>{movieFileLabel(movie)}</p>
                      <div className="ao-radarr-movie-meta">
                        <span>{movie.monitored ? 'Monitored' : 'Not monitored'}</span>
                        <span>{statusLabel(movie.status)}</span>
                      </div>
                    </article>
                  ))}
                </div>
              ) : <div className="ao-radarr-empty">No movies were returned by this Radarr instance yet.</div>}
            </section>

            <section className="ao-radarr-queue">
              <div className="ao-radarr-section-head">
                <div><span className="ao-radarr-eyebrow">CURRENT ACTIVITY</span><h2>Download queue</h2></div>
                <span className="ao-radarr-count">{queue.length} {queue.length === 1 ? 'item' : 'items'}</span>
              </div>
              {queue.length ? (
                <div className="ao-radarr-queue-list">
                  {queue.map((item, index) => {
                    const label = queueLabel(item);
                    return (
                      <article key={item.id || item.downloadId || index}>
                        <div><b>{label.title}</b><span>{label.year ? label.year + ' · ' : ''}{item.status || item.trackedDownloadStatus || 'In progress'}</span></div>
                        <em>{item.trackedDownloadState || item.status || 'In progress'}</em>
                      </article>
                    );
                  })}
                </div>
              ) : <div className="ao-radarr-empty">The Radarr queue is currently empty.</div>}
            </section>
          </>
        )}

        <div className="ao-radarr-footer-note">
          <b>Read-only connection</b>
          <span>AniOrbit only reads your Radarr system status, movie library and queue. It does not add movies, search indexers, or start downloads. Use your own Radarr setup only for media you are authorized to access.</span>
        </div>
      </main>
      <Footer />
    </>
  );
}
