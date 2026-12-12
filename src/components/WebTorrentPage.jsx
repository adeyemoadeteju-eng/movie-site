import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import WebTorrent from 'webtorrent';
import { classifyTorrentSource, organizeAnimeMedia } from '../utils/anime-media-organizer.js';

const STORAGE_KEY = 'aniorbit-webtorrent-queue-v1';
const WEBRTC_TRACKERS = [
  'wss://tracker.btorrent.xyz',
  'wss://tracker.fastcast.nz',
  'wss://tracker.openwebtorrent.com'
];
const SAMPLE_TORRENTS = [
  { name: 'Sintel · public sample', source: 'https://webtorrent.io/torrents/sintel.torrent' },
  { name: 'Big Buck Bunny · public sample', source: 'https://webtorrent.io/torrents/big-buck-bunny.torrent' },
  { name: 'Tears of Steel · public sample', source: 'https://webtorrent.io/torrents/tears-of-steel.torrent' }
];

const emptyQueue = () => [];
const readSaved = () => {
  try {
    const value = JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]');
    if (!Array.isArray(value)) return emptyQueue();
    return value.filter(item =>
      item &&
      typeof item.id === 'string' &&
      typeof item.name === 'string' &&
      typeof item.source === 'string' &&
      !item.source.startsWith('upload:')
    );
  } catch {
    return emptyQueue();
  }
};
const persistQueue = items => {
  try {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify(
        items
          .filter(item => item.source && !item.source.startsWith('upload:'))
          .map(({ id, name, source, organization, availability }) => ({
            id,
            name,
            source,
            availability: availability || 'checking',
            ...(organization && typeof organization === 'object' ? { organization } : {})
          }))
      )
    );
  } catch {
    // Browsers may disable or limit local storage. The active queue still works.
  }
};
const bytes = value => {
  const number = Number(value) || 0;
  if (number < 1) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const index = Math.min(units.length - 1, Math.floor(Math.log(number) / Math.log(1024)));
  return (number / Math.pow(1024, index)).toFixed(index ? 1 : 0) + ' ' + units[index];
};
const speed = value => bytes(value) + '/s';
const makeId = () => Math.random().toString(36).slice(2) + Date.now().toString(36);
const displayName = source => {
  if (/^magnet:/i.test(source)) {
    try {
      return new URL(source).searchParams.get('dn') || 'Magnet torrent';
    } catch {
      return 'Magnet torrent';
    }
  }
  try {
    return decodeURIComponent(new URL(source).pathname.split('/').pop() || 'Torrent URL');
  } catch {
    return 'Torrent URL';
  }
};
const sourceIdentity = source => {
  if (/^magnet:/i.test(source)) {
    try {
      return new URL(source).searchParams.get('xt')?.toLowerCase() || source;
    } catch {
      return source;
    }
  }
  try {
    const url = new URL(source);
    url.hash = '';
    return url.href;
  } catch {
    return source;
  }
};
const parseInputs = value => {
  // Accept one link per line, or multiple links pasted with spaces between them.
  const candidates = String(value || '').match(/magnet:\?[^\s"'<>]+|https?:\/\/[^\s"'<>]+/gi) || [];
  const found = new Map();

  for (const candidate of candidates) {
    const line = candidate.replace(/[;,]+$/g, '').trim();
    if (/^magnet:\?/i.test(line)) {
      try {
        const url = new URL(line);
        const topics = url.searchParams.getAll('xt');
        const hasValidTopic = topics.some(topic =>
          /^urn:btih:(?:[a-f0-9]{40}|[a-z2-7]{32})$/i.test(topic) ||
          /^urn:btmh:/i.test(topic)
        );
        if (!hasValidTopic) continue;
        found.set(sourceIdentity(line), line);
      } catch {
        // Ignore malformed magnet URIs.
      }
      continue;
    }

    try {
      const url = new URL(line);
      if ((url.protocol === 'https:' || url.protocol === 'http:') &&
          /\.torrent$/i.test(url.pathname)) {
        found.set(sourceIdentity(line), line);
      }
    } catch {
      // Ignore anything that is not a magnet URI or direct .torrent URL.
    }
  }

  return [...found.values()];
};
const isMediaFile = name => /\.(mp4|m4v|webm|ogv|ogg|mp3|m4a|aac|wav|flac|mov|mkv|avi)$/i.test(name);
const safeFileName = name => String(name || 'download').split(/[\\/]/).pop() || 'download';

async function waitForActiveWorker(registration) {
  let worker = registration.active || registration.waiting || registration.installing;
  if (!worker) throw new Error('The WebTorrent service worker could not be found.');

  if (worker.state !== 'activated') {
    await new Promise((resolve, reject) => {
      const timeout = window.setTimeout(() => {
        worker.removeEventListener('statechange', onStateChange);
        reject(new Error('The browser service worker did not activate in time.'));
      }, 20000);

      const onStateChange = () => {
        if (worker.state === 'activated') {
          window.clearTimeout(timeout);
          worker.removeEventListener('statechange', onStateChange);
          resolve();
        } else if (worker.state === 'redundant') {
          window.clearTimeout(timeout);
          worker.removeEventListener('statechange', onStateChange);
          reject(new Error('The browser marked the WebTorrent service worker as redundant.'));
        }
      };

      worker.addEventListener('statechange', onStateChange);
      onStateChange();
    });
  }

  worker = registration.active || worker;
  if (worker.state !== 'activated') {
    throw new Error('The WebTorrent service worker is not active.');
  }
  return registration;
}

export default function WebTorrentPage({ Header, Footer }) {
  const [items, setItems] = useState(() => readSaved().map(item => ({
    ...item,
    status: 'Queued',
    availability: 'checking',
    addedAt: Date.now(),
    lastPeerAt: 0,
    progress: 0,
    downloadSpeed: 0,
    uploadSpeed: 0,
    peers: 0,
    files: [],
    error: ''
  })));
  const [searchParams] = useSearchParams();
  const autoDownloadId = searchParams.get('autodownload') || '';
  const itemsRef = useRef(items);
  const clientRef = useRef(null);
  const serverRef = useRef(null);
  const torrentsRef = useRef(new Map());
  const videoRef = useRef(null);
  const activeFileRef = useRef(null);
  const uploadRef = useRef(null);
  const timerRef = useRef(null);
  const autoDownloadStartedRef = useRef(new Set());

  const [input, setInput] = useState('');
  const [engineReady, setEngineReady] = useState(false);
  const [serverReady, setServerReady] = useState(false);
  const [webrtcSupported, setWebrtcSupported] = useState(false);
  const [message, setMessage] = useState('Starting the browser torrent engine…');
  const [active, setActive] = useState(null);
  const [busyDownloads, setBusyDownloads] = useState({});
  const [audioStatus, setAudioStatus] = useState('English audio is checked when playback starts.');

  const updateItems = updater => {
    const next = typeof updater === 'function' ? updater(itemsRef.current) : updater;
    itemsRef.current = next;
    setItems(next);
    return next;
  };

  const patch = (id, values) => {
    const next = updateItems(current => current.map(item => item.id === id ? { ...item, ...values } : item));
    if (Object.prototype.hasOwnProperty.call(values, 'availability')) {
      persistQueue(next);
    }
  };

  const attachTorrent = (id, torrent, label) => {
    torrentsRef.current.set(id, torrent);

    torrent.on('warning', error => {
      patch(id, { error: String(error?.message || error) });
    });
    torrent.on('error', error => {
      patch(id, {
        status: 'Error',
        availability: 'error',
        error: String(error?.message || error)
      });
    });
    torrent.on('done', () => {
      patch(id, { status: 'Complete', progress: 100, downloadSpeed: 0 });
    });
    torrent.on('wire', () => {
      patch(id, {
        peers: Number(torrent.numPeers) || 0,
        availability: 'online',
        lastPeerAt: Date.now()
      });
    });
    torrent.on('noPeers', () => {
      if (!torrent.paused && !torrent.done && !(Number(torrent.numPeers) > 0)) {
        patch(id, { status: 'Waiting for WebRTC peers' });
      }
    });

    const updateFiles = () => {
      const files = (torrent.files || []).map((file, index) => ({
        index,
        name: file.path || file.name || ('File ' + (index + 1)),
        size: Number(file.length) || 0,
        type: file.type || 'application/octet-stream'
      }));

      // Keep imported entries as a catalogue. Only a file the user selects
      // for download/playback should be selected for transfer.
      for (const file of torrent.files || []) {
        try { file.deselect(); } catch {}
      }

      patch(id, {
        name: torrent.name || label,
        files,
        status: torrent.done ? 'Complete' : (torrent.numPeers ? 'Connected · files indexed' : 'Metadata found'),
        availability: torrent.numPeers ? 'online' : 'metadata-found',
        error: ''
      });
    };

    if (torrent.ready) updateFiles();
    else torrent.once('ready', updateFiles);
  };

  const bootEngine = useCallback(async (isCancelled = () => false) => {
    if (!WebTorrent.WEBRTC_SUPPORT) {
      throw new Error('This browser does not expose WebRTC. Use an up-to-date browser over HTTPS.');
    }

    setWebrtcSupported(true);

    const client = new WebTorrent({
      dht: false,
      lsd: false,
      natUpnp: false,
      natPmp: false,
      utp: false,
      maxConns: 24,
      tracker: { announce: WEBRTC_TRACKERS }
    });

    clientRef.current = client;
    client.on('error', error => {
      setEngineReady(false);
      setMessage('Torrent client error: ' + String(error?.message || error));
    });

    let streamServer = null;
    try {
      if (!('serviceWorker' in navigator) || !window.isSecureContext) {
        throw new Error('Service Workers require HTTPS (or localhost) in this browser.');
      }

      const basePath = new URL(import.meta.env.BASE_URL || '/', window.location.origin);
      const workerUrl = new URL('webtorrent-sw.js', basePath).href;
      const registration = await navigator.serviceWorker.register(workerUrl, {
        scope: basePath.pathname
      });
      await waitForActiveWorker(registration);
      if (isCancelled()) {
        if (!client.destroyed) client.destroy();
        return;
      }
      streamServer = client.createServer({ controller: registration });
      serverRef.current = streamServer;
      setServerReady(true);
    } catch (error) {
      setServerReady(false);
      setMessage('Torrent engine is available, but browser streaming could not start: ' + String(error?.message || error));
    }

    const saved = readSaved();
    for (const item of saved) {
      if (torrentsRef.current.has(item.id)) continue;
      try {
        const torrent = client.add(item.source);
        attachTorrent(item.id, torrent, item.name);
      } catch (error) {
        patch(item.id, { status: 'Error', error: String(error?.message || error) });
      }
    }

    setEngineReady(true);
    if (streamServer) {
      setMessage('Ready · WebRTC enabled · WebSocket trackers configured');
    } else {
      setMessage('Torrent engine ready. Streaming needs a secure page and an active Service Worker.');
    }

    timerRef.current = window.setInterval(() => {
      setItems(current => {
        let availabilityChanged = false;
        const now = Date.now();
        const next = current.map(item => {
          const torrent = torrentsRef.current.get(item.id);
          if (!torrent) return item;
          if (item.status === 'Error') return item;

          const peers = Number(torrent.numPeers) || 0;
          let availability = peers > 0 ? 'online' : (item.availability || 'checking');
          const lastSeen = Number(item.lastPeerAt || item.addedAt) || now;
          if (peers > 0) {
            availability = 'online';
          } else if (now - lastSeen >= 90000 && availability !== 'error') {
            availability = 'no-peers';
          }
          if (availability !== item.availability) availabilityChanged = true;

          const status = torrent.done
            ? 'Complete'
            : torrent.paused
              ? 'Paused'
              : peers
                ? (torrent.ready ? 'Peers responding · ' : 'Connecting · ') + peers + ' WebRTC peer' + (peers === 1 ? '' : 's')
                : availability === 'no-peers'
                  ? 'No WebRTC peers found after 90 seconds'
                  : !torrent.ready
                    ? 'Checking trackers and metadata'
                    : 'Metadata found · waiting for peers';

          return {
            ...item,
            availability,
            progress: Math.max(0, Math.min(100, Number(torrent.progress || 0) * 100)),
            downloadSpeed: Number(torrent.downloadSpeed) || 0,
            uploadSpeed: Number(torrent.uploadSpeed) || 0,
            peers,
            status: item.status === 'Complete' && torrent.done ? 'Complete' : status
          };
        });
        itemsRef.current = next;
        if (availabilityChanged) persistQueue(next);
        return next;
      });
    }, 1000);
  }, []);

  useEffect(() => {
    let cancelled = false;

    (async () => {
      try {
        if (!WebTorrent.WEBRTC_SUPPORT) {
          throw new Error('WebRTC is not available in this browser.');
        }
        await bootEngine(() => cancelled);
      } catch (error) {
        if (!cancelled) {
          setEngineReady(false);
          setMessage('WebTorrent could not start: ' + String(error?.message || error));
        }
      }
    })();

    return () => {
      cancelled = true;
      if (timerRef.current) window.clearInterval(timerRef.current);
      try {
        if (serverRef.current) serverRef.current.close();
      } catch {}
      serverRef.current = null;
      try {
        if (clientRef.current && !clientRef.current.destroyed) {
          clientRef.current.destroy();
        }
      } catch {}
      clientRef.current = null;
      torrentsRef.current.clear();
    };
  }, [bootEngine]);

  useEffect(() => {
    if (!engineReady) return;
    const client = clientRef.current;
    if (!client || client.destroyed) return;

    for (const item of itemsRef.current) {
      if (!item.source || item.source.startsWith('upload:') || torrentsRef.current.has(item.id)) continue;
      try {
        const torrent = client.add(item.source);
        attachTorrent(item.id, torrent, item.name);
      } catch (error) {
        patch(item.id, {
          status: 'Error',
          availability: 'error',
          error: String(error?.message || error)
        });
      }
    }
  }, [engineReady]);

  const addSource = (source, name, organization = null) => {
    const client = clientRef.current;
    const canCheckNow = Boolean(client && !client.destroyed);

    const identity = sourceIdentity(source);
    if (itemsRef.current.some(item => sourceIdentity(item.source) === identity)) return false;

    const id = makeId();
    const label = name || displayName(source);
    const entry = {
      id,
      name: label,
      source,
      ...(organization && typeof organization === 'object' ? { organization } : {}),
      status: canCheckNow ? 'Checking availability' : 'Saved in local catalogue',
      availability: 'checking',
      addedAt: Date.now(),
      lastPeerAt: 0,
      progress: 0,
      downloadSpeed: 0,
      uploadSpeed: 0,
      peers: 0,
      files: [],
      error: ''
    };

    const next = updateItems(current => [entry, ...current]);
    persistQueue(next);

    // Saving the magnet is independent of the WebTorrent engine. If the
    // engine is down, the catalogue survives and will be checked on next start.
    if (!canCheckNow) return true;

    try {
      const torrent = client.add(source);
      attachTorrent(id, torrent, label);
      return true;
    } catch (error) {
      patch(id, { status: 'Error', availability: 'error', error: String(error?.message || error) });
      return false;
    }
  };

  const addMany = () => {
    const links = parseInputs(input);
    if (!links.length) {
      setMessage('Paste valid magnet links or direct HTTP(S) .torrent URLs, one per line.');
      return;
    }

    let added = 0;
    let duplicates = 0;
    for (const link of links) {
      const parsed = classifyTorrentSource(link);
      const organization = {
        title: parsed.title === 'Needs review' ? '' : parsed.title,
        season: parsed.season,
        episode: parsed.episode,
        mediaType: parsed.mediaType,
        year: parsed.year,
        audioLanguages: parsed.audioLanguages,
        subtitleLanguages: parsed.subtitleLanguages,
        languageSource: 'magnet-display-name',
        classificationConfidence: parsed.confidence
      };
      if (addSource(link, parsed.releaseName, organization)) added++;
      else duplicates++;
    }

    setInput('');
    const engineAvailable = Boolean(clientRef.current && !clientRef.current.destroyed);
    setMessage(
      'Saved ' + added + ' torrent' + (added === 1 ? '' : 's') + ' to your local catalogue' +
      (duplicates ? ' · skipped ' + duplicates + ' duplicate entries' : '') +
      (engineAvailable
        ? '. AniOrbit is checking their WebRTC availability.'
        : '. Availability checks will start when the browser torrent engine is available.')
    );
  };

  const addSamples = () => {
    let added = 0;
    for (const sample of SAMPLE_TORRENTS) {
      if (addSource(sample.source, sample.name)) added++;
    }
    setMessage(added
      ? 'Added ' + added + ' public sample torrent' + (added === 1 ? '' : 's') + '.'
      : 'The public sample torrents are already in your queue.');
  };

  const addFiles = async event => {
    const files = Array.from(event.target.files || []);
    let added = 0;

    for (const file of files) {
      try {
        const buffer = new Uint8Array(await file.arrayBuffer());
        const id = makeId();
        const label = file.name.replace(/\.torrent$/i, '') || 'Uploaded torrent';
        const entry = {
          id,
          name: label,
          source: 'upload:' + file.name,
          status: 'Checking availability',
          availability: 'checking',
          addedAt: Date.now(),
          lastPeerAt: 0,
          progress: 0,
          downloadSpeed: 0,
          uploadSpeed: 0,
          peers: 0,
          files: [],
          error: ''
        };

        updateItems(current => [entry, ...current]);
        const torrent = clientRef.current.add(buffer);
        attachTorrent(id, torrent, label);
        added++;
      } catch (error) {
        setMessage('Could not add ' + file.name + ': ' + String(error?.message || error));
      }
    }

    if (added) {
      setMessage('Added ' + added + ' .torrent file' + (added === 1 ? '' : 's') + '. Re-select uploaded files after refreshing the page.');
    }
    event.target.value = '';
  };

  const retryTorrent = async id => {
    const client = clientRef.current;
    const item = itemsRef.current.find(entry => entry.id === id);
    if (!client || client.destroyed || !item) return;

    try {
      const oldTorrent = torrentsRef.current.get(id);
      if (oldTorrent) {
        try { await client.remove(oldTorrent); } catch { try { oldTorrent.destroy(); } catch {} }
      }
      torrentsRef.current.delete(id);
      patch(id, {
        status: 'Checking availability',
        availability: 'checking',
        addedAt: Date.now(),
        lastPeerAt: 0,
        peers: 0,
        progress: 0,
        error: ''
      });
      const torrent = client.add(item.source);
      attachTorrent(id, torrent, item.name);
      setMessage('Rechecking ' + item.name + ' for WebRTC peers.');
    } catch (error) {
      patch(id, { status: 'Error', availability: 'error', error: String(error?.message || error) });
    }
  };

  const togglePause = id => {
    const torrent = torrentsRef.current.get(id);
    if (!torrent) return;

    try {
      if (torrent.paused) {
        torrent.resume();
        patch(id, { status: 'Searching for WebRTC peers' });
      } else {
        torrent.pause();
        patch(id, { status: 'Paused', downloadSpeed: 0, uploadSpeed: 0 });
      }
    } catch (error) {
      patch(id, { status: 'Error', error: String(error?.message || error) });
    }
  };

  const selectEnglishAudio = () => {
    const video = videoRef.current;
    const tracks = video?.audioTracks;

    if (!tracks || typeof tracks.length !== 'number') {
      setAudioStatus('This browser does not expose audio-track details for this file. Default audio is unchanged.');
      return;
    }

    const availableTracks = Array.from({ length: tracks.length }, (_, index) => tracks[index]);
    if (!availableTracks.length) {
      setAudioStatus('No separate audio tracks were exposed. Default audio is unchanged.');
      return;
    }

    const englishIndex = availableTracks.findIndex(track => {
      const language = String(track.language || '').toLowerCase().split(/[-_]/)[0];
      const label = String(track.label || '');
      return language === 'en' || language === 'eng' || /\benglish\b/i.test(label);
    });

    if (englishIndex < 0) {
      setAudioStatus('No English-labelled audio track was found. The file default is being used.');
      return;
    }

    try {
      availableTracks.forEach((track, index) => {
        track.enabled = index === englishIndex;
      });
      setAudioStatus('English audio selected automatically.');
    } catch {
      setAudioStatus('English audio was found, but this browser would not let AniOrbit switch tracks.');
    }
  };

  const stopPlayback = () => {
    try {
      activeFileRef.current?.deselect();
    } catch {}
    activeFileRef.current = null;

    const video = videoRef.current;
    if (video) {
      video.pause();
      video.removeAttribute('src');
      video.load();
    }
    setActive(null);
  };

  const removeTorrent = async id => {
    const torrent = torrentsRef.current.get(id);
    if (active?.id === id) stopPlayback();

    try {
      if (torrent && clientRef.current && !clientRef.current.destroyed) {
        await clientRef.current.remove(torrent);
      }
    } catch {
      try { torrent?.destroy(); } catch {}
    }

    torrentsRef.current.delete(id);
    const next = updateItems(current => current.filter(item => item.id !== id));
    persistQueue(next);
  };

  const playFile = async (item, file) => {
    if (!serverReady) {
      setMessage('Browser streaming is unavailable until the WebTorrent Service Worker is active.');
      return;
    }

    const torrent = torrentsRef.current.get(item.id);
    const target = torrent?.files?.[file.index];
    const video = videoRef.current;

    if (!target || !video) {
      setMessage('The selected file is not ready yet.');
      return;
    }

    try {
      stopPlayback();
      target.select(10);
      activeFileRef.current = target;
      setActive({ id: item.id, name: file.name, torrentName: item.name });
      target.streamTo(video);
      video.load();
      const playResult = video.play();
      if (playResult && typeof playResult.catch === 'function') {
        playResult.catch(() => {
          setMessage('Press Play in the player to begin. Browser codec support varies by file format.');
        });
      }
    } catch (error) {
      setMessage('Could not stream this file: ' + String(error?.message || error));
    }
  };

  const downloadFile = async (item, file) => {
    const torrent = torrentsRef.current.get(item.id);
    const target = torrent?.files?.[file.index];
    if (!target) {
      setMessage('The selected file is not ready yet.');
      return;
    }

    setBusyDownloads(current => ({ ...current, [item.id + ':' + file.index]: true }));
    try {
      target.select(10);
      const suggestedName = safeFileName(file.name);

      if (typeof window.showSaveFilePicker === 'function') {
        const handle = await window.showSaveFilePicker({ suggestedName });
        const writable = await handle.createWritable();
        await target.stream().pipeTo(writable);
        setMessage('Saved ' + suggestedName + '.');
      } else if (serverReady) {
        const anchor = document.createElement('a');
        anchor.href = target.streamURL;
        anchor.download = suggestedName;
        anchor.rel = 'noopener';
        document.body.appendChild(anchor);
        anchor.click();
        anchor.remove();
        setMessage('Started browser download for ' + suggestedName + '.');
      } else {
        throw new Error('This browser needs the File System Access API or the WebTorrent streaming Service Worker to save files.');
      }
    } catch (error) {
      if (error?.name === 'AbortError') {
        setMessage('Download cancelled.');
      } else {
        setMessage('Download failed: ' + String(error?.message || error));
      }
    } finally {
      setBusyDownloads(current => ({ ...current, [item.id + ':' + file.index]: false }));
    }
  };

  useEffect(() => {
    if (!autoDownloadId || !engineReady || !serverReady) return;
    if (autoDownloadStartedRef.current.has(autoDownloadId)) return;

    const item = items.find(entry => entry.id === autoDownloadId);
    if (!item) return;
    if (item.availability === 'no-peers' || item.availability === 'error') {
      setMessage('This torrent has not responded yet. AniOrbit is rechecking it; the browser download will start only after a WebRTC peer responds.');
      return;
    }
    if (item.availability !== 'online' || !(Number(item.peers) > 0)) {
      if (item.files?.length) setMessage('English-tagged release found. Waiting for a WebRTC peer before starting the browser download…');
      return;
    }
    if (!item.files?.length) return;

    const mediaFiles = item.files.filter(file => isMediaFile(file.name));
    const wantedEpisode = Number(item.organization?.episode) || null;
    let selectedFile = null;

    if (wantedEpisode) {
      selectedFile = mediaFiles.find(file =>
        Number(classifyAnimeFile(file.name, item.name).episode) === wantedEpisode
      ) || null;
    }
    if (!selectedFile && mediaFiles.length === 1) selectedFile = mediaFiles[0];

    if (!selectedFile) {
      if (mediaFiles.length > 1) {
        setMessage('The torrent is available, but AniOrbit could not safely identify one episode file. Choose the correct file from the list below.');
      } else if (!mediaFiles.length) {
        setMessage('Torrent metadata arrived, but no supported media file was found.');
      }
      return;
    }

    const torrent = torrentsRef.current.get(item.id);
    const target = torrent?.files?.[selectedFile.index];
    if (!target || !target.streamURL) {
      setMessage('The selected file is ready, but the browser download stream is not available yet.');
      return;
    }

    autoDownloadStartedRef.current.add(autoDownloadId);
    try {
      target.select(10);
      const anchor = document.createElement('a');
      anchor.href = target.streamURL;
      anchor.download = safeFileName(selectedFile.name);
      anchor.rel = 'noopener';
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      setMessage('Started the browser download for ' + selectedFile.name + '.');
    } catch (error) {
      autoDownloadStartedRef.current.delete(autoDownloadId);
      setMessage('Automatic download could not start: ' + String(error?.message || error) + '. Use the Download button beside the file.');
    }
  }, [autoDownloadId, engineReady, serverReady, items]);

  const totalDown = items.reduce((sum, item) => sum + (item.downloadSpeed || 0), 0);
  const totalUp = items.reduce((sum, item) => sum + (item.uploadSpeed || 0), 0);
  const totalPeers = items.reduce((sum, item) => sum + (item.peers || 0), 0);
  const completed = items.filter(item => item.status === 'Complete').length;
  const animeGroups = organizeAnimeMedia(items);
  const organizedFileCount = animeGroups.reduce((total, group) => total + group.files.length, 0);
  const importPreview = parseInputs(input).map(source => ({
    source,
    ...classifyTorrentSource(source)
  }));

  const clearCompleted = async () => {
    const ids = items.filter(item => item.status === 'Complete').map(item => item.id);
    for (const id of ids) await removeTorrent(id);
  };

  return (
    <>
      <Header showSearch={false} />
      <main className="ao-webtorrent-page">
        <header className="ao-webtorrent-heading">
          <div>
            <span className="ao-webtorrent-kicker">PERSONAL MEDIA · BROWSER TORRENT CLIENT</span>
            <h1>WebTorrent</h1>
            <p>Import a batch, connect to WebRTC peers, stream compatible media, or save files directly from your browser.</p>
          </div>
          <span className={'ao-webtorrent-engine ' + (engineReady ? 'is-ready' : '')}>
            <i />
            {engineReady ? 'ENGINE READY' : 'ENGINE STARTING'}
          </span>
        </header>

        <section className="ao-webtorrent-connection">
          <div className="ao-webtorrent-connection-status">
            <span className={'ao-webtorrent-status-dot ' + (webrtcSupported ? 'is-on' : '')} />
            <div>
              <b>{webrtcSupported ? 'WebRTC supported' : 'Checking WebRTC support'}</b>
              <span>{serverReady ? 'Browser streaming service is active.' : 'Streaming service is initializing.'}</span>
            </div>
          </div>
          <div className="ao-webtorrent-tracker-list">
            <span>WEBRTC TRACKERS</span>
            {WEBRTC_TRACKERS.map(tracker => <code key={tracker}>{tracker}</code>)}
          </div>
        </section>

        <section className="ao-webtorrent-stats">
          <div><span>QUEUE</span><b>{items.length}</b></div>
          <div><span>WEBRTC PEERS</span><b>{totalPeers}</b></div>
          <div><span>DOWNLOAD</span><b>{speed(totalDown)}</b></div>
          <div><span>UPLOAD</span><b>{speed(totalUp)}</b></div>
          <div><span>COMPLETE</span><b>{completed}</b></div>
        </section>

        <section className="ao-webtorrent-panel">
          <div className="ao-webtorrent-panel-head">
            <div>
              <span className="ao-webtorrent-eyebrow">BULK IMPORT</span>
              <h2>Add torrents</h2>
            </div>
            <div className="ao-webtorrent-import-actions">
              <button type="button" className="ao-webtorrent-secondary" onClick={addSamples} disabled={!engineReady}>
                Add public samples
              </button>
              <button type="button" className="ao-webtorrent-secondary" onClick={() => uploadRef.current?.click()} disabled={!engineReady}>
                Upload .torrent files
              </button>
              <input
                ref={uploadRef}
                type="file"
                accept=".torrent,application/x-bittorrent"
                multiple
                hidden
                onChange={addFiles}
              />
            </div>
          </div>
          <textarea
            value={input}
            onChange={event => setInput(event.target.value)}
            placeholder={'Paste as many magnet links as you like — one per line or separated by spaces'}
            aria-label="Torrent links"
          />
          {importPreview.length > 0 && (
            <div className="ao-webtorrent-import-preview" aria-live="polite">
              <div className="ao-webtorrent-import-preview-head">
                <b>Import preview</b>
                <span>{importPreview.length} valid unique link{importPreview.length === 1 ? '' : 's'}</span>
              </div>
              <div className="ao-webtorrent-import-preview-list">
                {importPreview.slice(0, 12).map(entry => (
                  <article className="ao-webtorrent-import-preview-item" key={sourceIdentity(entry.source)}>
                    <div className="ao-webtorrent-import-preview-copy">
                      <b>{entry.title}</b>
                      <span>{entry.mediaTypeLabel}{entry.year ? ' · ' + entry.year : ''}{entry.season ? ' · Season ' + entry.season : ''}{entry.episode ? ' · Episode ' + String(entry.episode).padStart(2, '0') : ''}</span>
                      <small>
                        {entry.audioLanguages.length
                          ? 'Audio tags: ' + entry.audioLanguages.join(', ')
                          : entry.dualAudioMentioned ? 'Dual audio noted · languages not named' : 'Audio tags not found'}
                        {entry.subtitleLanguages.length ? ' · Subtitle tags: ' + entry.subtitleLanguages.join(', ') : ''}
                        {' · verify after files load'}
                      </small>
                    </div>
                    <span className={'ao-webtorrent-import-kind is-' + entry.mediaType}>{entry.mediaType === 'episode' ? 'EPISODE' : entry.mediaType === 'movie' ? 'MOVIE' : entry.mediaType === 'collection' ? 'COLLECTION' : 'REVIEW'}</span>
                  </article>
                ))}
                {importPreview.length > 12 && (
                  <p className="ao-webtorrent-import-more">And {importPreview.length - 12} more…</p>
                )}
              </div>
            </div>
          )}
          <div className="ao-webtorrent-add-row">
            <span>Duplicates are skipped. Imports are saved in this browser only; torrent files are inspected after metadata connects.</span>
            <button type="button" disabled={importPreview.length === 0} onClick={addMany}>Import all {importPreview.length || ''}</button>
          </div>
          <p className="ao-webtorrent-status" role="status" aria-live="polite">{message}</p>
        </section>

        <section className="ao-webtorrent-panel ao-webtorrent-anime-library">
          <div className="ao-webtorrent-panel-head">
            <div>
              <span className="ao-webtorrent-eyebrow">AUTO-ORGANIZED LIBRARY</span>
              <h2>Anime &amp; episodes <small>{organizedFileCount} media files</small></h2>
            </div>
            <span className="ao-webtorrent-library-count">{animeGroups.length} groups</span>
          </div>

          {!animeGroups.length ? (
            <div className="ao-webtorrent-empty">
              <span>▤</span>
              <b>Your anime library will appear here</b>
              <p>Add a magnet link or .torrent file. AniOrbit will organize media after torrent metadata reveals the filenames.</p>
            </div>
          ) : (
            <div className="ao-webtorrent-anime-groups">
              {animeGroups.map(group => (
                <article className="ao-webtorrent-anime-group" key={group.title}>
                  <div className="ao-webtorrent-anime-group-head">
                    <div>
                      <b>{group.title}</b>
                      <span>{group.files.length} media file{group.files.length === 1 ? '' : 's'}</span>
                    </div>
                    {group.title === 'Needs review' && <span className="ao-webtorrent-review-label">REVIEW TITLE</span>}
                  </div>
                  <div className="ao-webtorrent-anime-episodes">
                    {group.files.map(file => {
                      const owner = items.find(item => item.id === file.torrentId);
                      const fileKey = file.torrentId + ':' + file.index;
                      const episodeLabel = file.episode
                        ? (file.season ? 'Season ' + file.season + ' · ' : '') + 'Episode ' + String(file.episode).padStart(2, '0')
                        : 'Episode not detected';
                      return (
                        <div className="ao-webtorrent-anime-episode" key={fileKey}>
                          <div className="ao-webtorrent-anime-episode-copy">
                            <b>{episodeLabel}</b>
                            <span title={file.name}>{file.name}</span>
                            <small>{file.torrentName} · {file.status}</small>
                            <small className="ao-webtorrent-audio-hint">Audio: checked when played</small>
                          </div>
                          <div className="ao-webtorrent-anime-episode-actions">
                            <button
                              type="button"
                              onClick={() => owner && playFile(owner, file)}
                              disabled={!owner || !serverReady}
                            >
                              Play
                            </button>
                            <button
                              type="button"
                              onClick={() => owner && downloadFile(owner, file)}
                              disabled={!owner || Boolean(busyDownloads[fileKey])}
                            >
                              {busyDownloads[fileKey] ? 'Saving…' : 'Download'}
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </article>
              ))}
            </div>
          )}
        </section>

        <section className="ao-webtorrent-panel">
          <div className="ao-webtorrent-panel-head">
            <div>
              <span className="ao-webtorrent-eyebrow">YOUR COLLECTION</span>
              <h2>Queue <small>{items.length} torrents</small></h2>
            </div>
            <button
              type="button"
              className="ao-webtorrent-text-button"
              onClick={clearCompleted}
              disabled={!completed}
            >
              Remove completed
            </button>
          </div>

          {!items.length ? (
            <div className="ao-webtorrent-empty">
              <span>◈</span>
              <b>Your queue is empty</b>
              <p>Paste magnet links, upload .torrent files, or add the public sample torrents.</p>
            </div>
          ) : (
            <div className="ao-webtorrent-list">
              {items.map(item => (
                <article className="ao-webtorrent-item" key={item.id}>
                  <div className="ao-webtorrent-item-main">
                    <div className="ao-webtorrent-torrent-icon">◈</div>
                    <div className="ao-webtorrent-item-copy">
                      <b title={item.name}>{item.name}</b>
                      <span>
                        {item.status}
                        {item.peers ? ' · ' + item.peers + ' peers' : ''}
                        {item.error ? ' · ' + item.error : ''}
                      </span>
                      <small className={'ao-webtorrent-availability is-' + (item.availability || 'checking')}>
                        {item.availability === 'online' ? 'Availability: peers responding'
                          : item.availability === 'metadata-found' ? 'Availability: metadata found; waiting for peers'
                            : item.availability === 'no-peers' ? 'Availability: no WebRTC peers in 90s · may be temporarily offline'
                              : item.availability === 'error' ? 'Availability: connection error'
                                : 'Availability: checking'}
                      </small>
                      <div className="ao-webtorrent-progress">
                        <i style={{ width: item.progress + '%' }} />
                      </div>
                      <small>
                        {item.progress.toFixed(1)}% · ↓ {speed(item.downloadSpeed)} · ↑ {speed(item.uploadSpeed)}
                      </small>
                    </div>
                    <div className="ao-webtorrent-item-actions">
                      <button
                        type="button"
                        className="ao-webtorrent-remove"
                        onClick={() => togglePause(item.id)}
                        disabled={!torrentsRef.current.has(item.id) || item.status === 'Error'}
                      >
                        {item.status === 'Paused' ? 'Resume' : 'Pause'}
                      </button>
                      {(item.availability === 'no-peers' || item.availability === 'error') && (
                        <button type="button" className="ao-webtorrent-remove" onClick={() => retryTorrent(item.id)}>
                          Retry check
                        </button>
                      )}
                      <button type="button" className="ao-webtorrent-remove" onClick={() => removeTorrent(item.id)}>
                        Remove
                      </button>
                    </div>
                  </div>

                  {item.files.length > 0 && (
                    <div className="ao-webtorrent-files">
                      <span>FILES ({item.files.length})</span>
                      {item.files.map(file => (
                        <div className="ao-webtorrent-file-row" key={file.index}>
                          <div className="ao-webtorrent-file-name">
                            <b title={file.name}>{file.name}</b>
                            <small>{bytes(file.size)}</small>
                          </div>
                          <div className="ao-webtorrent-file-actions">
                            {isMediaFile(file.name) && (
                              <button
                                type="button"
                                onClick={() => playFile(item, file)}
                                disabled={!serverReady}
                              >
                                Play
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => downloadFile(item, file)}
                              disabled={Boolean(busyDownloads[item.id + ':' + file.index])}
                            >
                              {busyDownloads[item.id + ':' + file.index] ? 'Saving…' : 'Download'}
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </article>
              ))}
            </div>
          )}
        </section>

        <section className="ao-webtorrent-panel">
          <div className="ao-webtorrent-panel-head">
            <div>
              <span className="ao-webtorrent-eyebrow">IN-APP PLAYER</span>
              <h2>{active?.name || 'Now playing'}</h2>
            </div>
            {active && (
              <button type="button" className="ao-webtorrent-secondary" onClick={stopPlayback}>
                Stop playback
              </button>
            )}
          </div>
          <video
            ref={videoRef}
            controls
            playsInline
            preload="metadata"
            className="ao-webtorrent-video"
            onLoadedMetadata={selectEnglishAudio}
            onCanPlay={selectEnglishAudio}
            onError={() => setMessage('Playback failed. This browser may not support the file container or video codec. Try downloading the file instead.')}
          />
          <p className="ao-webtorrent-player-note">
            {active
              ? 'Streaming ' + active.name + ' from ' + active.torrentName + '. The browser buffers the requested portions as they arrive.'
              : 'Choose Play beside a compatible media file. MP4 and WebM are the safest browser formats; MKV/HEVC support varies by device.'}
          </p>
          <p className="ao-webtorrent-audio-status" role="status" aria-live="polite">{audioStatus}</p>
        </section>

        <p className="ao-webtorrent-footnote">
          Your imported torrent catalogue is saved in this browser. AniOrbit checks peers and metadata, but does not download every entry until you choose a file.
          WebTorrent in browsers connects to WebRTC-capable peers through WebSocket trackers. Regular BitTorrent-only peers cannot connect.
          Transfers still use your device’s network and local browser storage; this is not a remote/cloud downloader.
        </p>
      </main>
      <Footer />
    </>
  );
}
