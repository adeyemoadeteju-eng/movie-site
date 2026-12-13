import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import WebTorrent from 'webtorrent';
import { classifyAnimeFile } from '../src/utils/anime-media-organizer.js';

const PORT = Number(process.env.PORT || 10000);
const DOWNLOAD_ROOT = path.join(os.tmpdir(), 'aniorbit-torrent-downloads');
const ALLOWED_ORIGINS = new Set([
  'https://adeyemoadeteju-eng.github.io',
  'https://aniorbit.netlify.app'
]);
const MAX_BODY_BYTES = 1_000_000;
const MAX_BATCH = 30;
const CHECK_TIMEOUT_MS = 6_500;
const CHECK_SETTLE_MS = 1_000;
const METADATA_TIMEOUT_MS = 120_000;
const DOWNLOAD_LIFETIME_MS = 2 * 60 * 60 * 1000;
const MAX_ACTIVE_DOWNLOADS = 2;
const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX = 30;
const rateBuckets = new Map();
const downloads = new Map();

fs.mkdirSync(DOWNLOAD_ROOT, { recursive: true });

function send(res, status, payload, extraHeaders = {}) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...extraHeaders
  });
  res.end(JSON.stringify(payload));
}

function allowedOrigin(req) {
  const origin = req.headers.origin;
  return !origin || ALLOWED_ORIGINS.has(origin);
}

function applyCors(req, res) {
  const origin = req.headers.origin;
  if (origin && ALLOWED_ORIGINS.has(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, apikey, X-Supabase-Url');
  res.setHeader('Access-Control-Max-Age', '600');
}

function clientIp(req) {
  const forwarded = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
  return forwarded || req.socket.remoteAddress || 'unknown';
}

function withinRateLimit(req) {
  const ip = clientIp(req);
  const now = Date.now();
  const recent = (rateBuckets.get(ip) || []).filter(time => now - time < RATE_LIMIT_WINDOW_MS);
  if (recent.length >= RATE_LIMIT_MAX) {
    rateBuckets.set(ip, recent);
    return false;
  }
  recent.push(now);
  rateBuckets.set(ip, recent);
  return true;
}

async function readJson(req) {
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) throw new Error('Request body is too large.');
    chunks.push(chunk);
  }
  if (!size) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new Error('Request body must be valid JSON.');
  }
}

function validSupabaseUrl(value) {
  try {
    const url = new URL(String(value || ''));
    return url.protocol === 'https:' && /^[a-z0-9-]+\.supabase\.co$/i.test(url.hostname)
      ? url.origin
      : '';
  } catch {
    return '';
  }
}

async function authenticate(req) {
  const authorization = String(req.headers.authorization || '');
  const apiKey = String(req.headers.apikey || '');
  const supabaseUrl = validSupabaseUrl(req.headers['x-supabase-url']);
  if (!/^Bearer\s+\S+$/i.test(authorization) || !apiKey || !supabaseUrl) return null;

  try {
    const response = await fetch(supabaseUrl + '/auth/v1/user', {
      headers: { Authorization: authorization, apikey: apiKey, Accept: 'application/json' },
      signal: AbortSignal.timeout(8000)
    });
    if (!response.ok) return null;
    const user = await response.json();
    return user && typeof user.id === 'string' ? user : null;
  } catch {
    return null;
  }
}

function normalizeMagnet(value) {
  const source = String(value || '').trim();
  if (source.length > 60_000 || !/^magnet:\?/i.test(source)) return '';
  try {
    const url = new URL(source);
    // WebTorrent's magnet parser expects a literal, lowercase "xt=urn:btih:"
    // field. URLSearchParams also accepts encoded/case-varied forms, so
    // canonicalize that field before handing the URI to WebTorrent.
    const hashTopic = [...url.searchParams.entries()].find(([key, item]) =>
      key.toLowerCase() === 'xt' &&
      /^urn:btih:(?:[a-f0-9]{40}|[a-z2-7]{32})$/i.test(item)
    )?.[1];
    if (!hashTopic) return '';

    const hash = hashTopic.slice('urn:btih:'.length).toLowerCase();
    const remaining = new URLSearchParams();
    for (const [key, item] of url.searchParams.entries()) {
      if (key.toLowerCase() !== 'xt') remaining.append(key, item);
    }
    const extraParameters = remaining.toString();
    return 'magnet:?xt=urn:btih:' + hash + (extraParameters ? '&' + extraParameters : '');
  } catch {
    return '';
  }
}

function getInfoHash(source) {
  try {
    const topic = new URL(source).searchParams.getAll('xt').find(item => /^urn:btih:/i.test(item));
    return topic ? topic.slice(9).toLowerCase() : '';
  } catch {
    return '';
  }
}

function getTorrentOptions(source) {
  const url = new URL(source);
  const trackerUrls = url.searchParams.getAll('tr')
    .filter(value => {
      try {
        return ['udp:', 'http:', 'https:', 'ws:', 'wss:'].includes(new URL(value).protocol);
      } catch {
        return false;
      }
    })
    .slice(0, 50);
  const webSeeds = [...url.searchParams.getAll('ws'), ...url.searchParams.getAll('as')]
    .filter(value => {
      try {
        return ['http:', 'https:'].includes(new URL(value).protocol);
      } catch {
        return false;
      }
    })
    .slice(0, 20);

  return {
    path: DOWNLOAD_ROOT,
    announce: [...new Set(trackerUrls)],
    urlList: [...new Set(webSeeds)]
  };
}

function destroyTorrent(torrent) {
  if (!torrent || torrent.destroyed) return;
  try {
    torrent.destroy(() => {});
  } catch {
    try { torrent.destroy(); } catch {}
  }
}

function waitForMetadata(torrent, timeoutMs) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      torrent.removeListener('ready', onReady);
      torrent.removeListener('error', onError);
      error ? reject(error) : resolve(torrent);
    };
    const onReady = () => finish();
    const onError = error => finish(error);
    const timer = setTimeout(() => finish(new Error('Torrent metadata was not found in time.')), timeoutMs);
    torrent.once('ready', onReady);
    torrent.once('error', onError);
    if (torrent.ready) finish();
  });
}

async function checkMagnets(sources) {
  // One WebTorrent client per batch avoids repeatedly booting DHT/tracker
  // connections for every magnet in the same import.
  const client = new WebTorrent();
  client.on('error', error => {
    console.warn('[torrent-check] WebTorrent client error:', error?.message || error);
  });
  const entries = sources.map(source => {
    const normalized = normalizeMagnet(source);
    if (!normalized) {
      return { result: { status: 'error', peerCount: 0, message: 'Invalid magnet link.' } };
    }
    try {
      const infoHash = getInfoHash(normalized);
      if (!infoHash) {
        return { result: { status: 'error', peerCount: 0, message: 'The magnet does not contain a supported BitTorrent info-hash.' } };
      }
      // Pass a plain hash into WebTorrent instead of its full magnet URI.
      // This avoids a parser crash seen with some valid imported magnet formats.
      return { torrent: client.add(infoHash, getTorrentOptions(normalized)) };
    } catch (error) {
      return { result: { status: 'error', peerCount: 0, message: error.message || 'The magnet could not be checked.' } };
    }
  });

  try {
    await Promise.all(entries.map(async entry => {
      if (!entry.torrent) return;
      try {
        await waitForMetadata(entry.torrent, CHECK_TIMEOUT_MS);
        entry.metadataReady = true;
      } catch (error) {
        entry.error = error;
      }
    }));

    // Give newly discovered peers a brief moment to finish their handshakes.
    await new Promise(resolve => setTimeout(resolve, CHECK_SETTLE_MS));

    return entries.map(entry => {
      if (entry.result) return entry.result;
      const torrent = entry.torrent;
      const peerCount = Number(torrent.numPeers || 0);
      if (!entry.metadataReady) {
        return {
          status: 'unreachable',
          peerCount,
          message: 'No metadata response within 6.5 seconds. This does not prove the torrent is permanently dead.',
          checkedAt: new Date().toISOString()
        };
      }
      return {
        status: peerCount > 0 ? 'online' : 'no-peers',
        peerCount,
        progress: Number(torrent.progress || 0),
        files: (torrent.files || []).slice(0, 80).map((file, index) => ({
          index, name: String(file.name || '').slice(0, 260), size: Number(file.length || 0)
        })),
        checkedAt: new Date().toISOString()
      };
    });
  } finally {
    try { await new Promise(resolve => client.destroy(resolve)); } catch {}
  }
}

function isMediaFile(name) {
  return /\.(?:mkv|mp4|m4v|webm|avi|mov|ogv)$/i.test(String(name || ''));
}

function chooseFile(torrent, requestedEpisode, title, mediaType) {
  const media = (torrent.files || []).filter(file => isMediaFile(file.name));
  if (!media.length) throw new Error('No playable video file was found in this torrent.');
  if (media.length === 1) return media[0];
  if (mediaType === 'movie') return media.slice().sort((a, b) => Number(b.length || 0) - Number(a.length || 0))[0];

  const episode = Number(requestedEpisode) || null;
  if (episode) {
    const matches = media.filter(file => {
      const parsed = classifyAnimeFile(file.name, title || '');
      return Number(parsed.episode) === episode;
    });
    if (matches.length === 1) return matches[0];
    if (matches.length > 1) throw new Error('More than one file matches that episode. Please import a release with a single matching video file.');
  }

  throw new Error('This torrent contains multiple episodes. Use the Download button beside the exact episode so AniOrbit can select the right file.');
}

function safeFilename(value) {
  const name = path.basename(String(value || 'download').replace(/[\u0000-\u001f]/g, ''));
  return name.replace(/[<>:"/\\|?*]/g, '_').slice(0, 180) || 'aniorbit-download';
}

function cleanupDownload(id) {
  const job = downloads.get(id);
  if (!job) return;
  clearTimeout(job.timer);
  downloads.delete(id);
  destroyTorrent(job.torrent);
  try { job.client?.destroy(() => {}); } catch {}
}

async function startDownload(user, payload) {
  const active = [...downloads.values()].filter(job => job.userId === user.id).length;
  if (active >= MAX_ACTIVE_DOWNLOADS) {
    const error = new Error('You already have two active downloads. Finish one before starting another.');
    error.status = 429;
    throw error;
  }

  const source = normalizeMagnet(payload.source);
  if (!source) {
    const error = new Error('A valid magnet link is required.');
    error.status = 400;
    throw error;
  }

  const client = new WebTorrent();
  client.on('error', error => {
    console.warn('[torrent-download] WebTorrent client error:', error?.message || error);
  });
  let torrent;
  try {
    const infoHash = getInfoHash(source);
    if (!infoHash) throw new Error('The magnet does not contain a supported BitTorrent info-hash.');
    torrent = client.add(infoHash, getTorrentOptions(source));
    await waitForMetadata(torrent, METADATA_TIMEOUT_MS);
    const file = chooseFile(torrent, payload.episode, payload.title, payload.mediaType);
    for (const other of torrent.files || []) {
      try {
        if (other === file) other.select();
        else other.deselect();
      } catch {}
    }

    const id = crypto.randomUUID();
    const token = crypto.randomBytes(32).toString('hex');
    const job = {
      id, token, userId: user.id, client, torrent, file,
      createdAt: Date.now(),
      timer: setTimeout(() => cleanupDownload(id), DOWNLOAD_LIFETIME_MS)
    };
    downloads.set(id, job);
    return {
      id,
      fileName: safeFilename(file.name),
      size: Number(file.length || 0),
      peerCount: Number(torrent.numPeers || 0),
      downloadUrl: '/api/downloads/' + id + '/file?token=' + token
    };
  } catch (error) {
    destroyTorrent(torrent);
    try { await new Promise(resolve => client.destroy(resolve)); } catch {}
    throw error;
  }
}

async function handle(req, res) {
  applyCors(req, res);
  if (!allowedOrigin(req)) return send(res, 403, { error: 'This site is not allowed to use the torrent service.' });
  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    return res.end();
  }

  const url = new URL(req.url || '/', 'http://localhost');
  if (req.method === 'GET' && url.pathname === '/') {
    return send(res, 200, {
      ok: true,
      service: 'AniOrbit torrent service',
      message: 'The download API is running. Open AniOrbit to import and manage magnets.',
      health: '/healthz'
    });
  }
  if (req.method === 'GET' && url.pathname === '/healthz') {
    return send(res, 200, { ok: true, service: 'AniOrbit torrent service', engine: 'server-side', activeDownloads: downloads.size });
  }

  const fileMatch = req.method === 'GET' && url.pathname.match(/^\/api\/downloads\/([a-f0-9-]+)\/file$/i);
  if (fileMatch) {
    const job = downloads.get(fileMatch[1]);
    if (!job || job.token !== url.searchParams.get('token') || job.createdAt + DOWNLOAD_LIFETIME_MS < Date.now()) {
      return send(res, 404, { error: 'This download link has expired. Start the download again from AniOrbit.' });
    }

    const filename = safeFilename(job.file.name);
    res.writeHead(200, {
      'Content-Type': 'application/octet-stream',
      'Content-Length': String(job.file.length),
      'Content-Disposition': "attachment; filename*=UTF-8''" + encodeURIComponent(filename),
      'Cache-Control': 'no-store',
      'Access-Control-Allow-Origin': req.headers.origin || '*',
      'Access-Control-Expose-Headers': 'Content-Disposition, Content-Length'
    });
    const stream = job.file.createReadStream();
    stream.on('error', () => {
      if (!res.headersSent) send(res, 502, { error: 'The torrent stream stopped before the file finished.' });
      else res.destroy();
      cleanupDownload(job.id);
    });
    stream.on('end', () => cleanupDownload(job.id));
    res.on('close', () => {
      if (!res.writableEnded) cleanupDownload(job.id);
    });
    stream.pipe(res);
    return;
  }

  if (!req.url?.startsWith('/api/')) return send(res, 404, { error: 'Not found.' });
  if (!withinRateLimit(req)) return send(res, 429, { error: 'Too many requests. Try again in a minute.' });

  const user = await authenticate(req);
  if (!user) return send(res, 401, { error: 'Sign in to AniOrbit before using downloads.' });

  try {
    if (req.method === 'POST' && url.pathname === '/api/torrents/check') {
      const body = await readJson(req);
      const raw = Array.isArray(body.sources) ? body.sources.slice(0, MAX_BATCH) : [];
      if (!raw.length) return send(res, 400, { error: 'Paste one or more magnet links first.' });
      const sources = raw.map(normalizeMagnet);
      const results = await checkMagnets(sources);
      return send(res, 200, { results });
    }

    if (req.method === 'POST' && url.pathname === '/api/downloads') {
      const body = await readJson(req);
      const result = await startDownload(user, body);
      return send(res, 200, result);
    }

    return send(res, 404, { error: 'Not found.' });
  } catch (error) {
    return send(res, Number(error.status) || 500, { error: error.message || 'Torrent service error.' });
  }
}

const server = http.createServer((req, res) => {
  handle(req, res).catch(error => {
    if (!res.headersSent) send(res, 500, { error: 'Unexpected torrent service error.' });
    else res.destroy(error);
  });
});
server.listen(PORT, '0.0.0.0', () => {
  console.log('AniOrbit torrent service listening on port ' + PORT);
});
server.on('close', () => {
  for (const id of downloads.keys()) cleanupDownload(id);
});
