import { isSupabaseConfigured, supabase, supabasePublishableKey, supabaseUrl } from '../lib/supabase.js';
import { updateTorrentLibraryEntry } from './torrent-library.js';

const TORRENT_API = String(import.meta.env.VITE_TORRENT_SERVICE_URL || 'https://torrent-ntdm.onrender.com').replace(/\/+$/, '');
const PEER_CACHE_MS = 90_000;

function peerCountOf(value) {
  return Math.max(Number(value?.peerCount) || 0, Number(value?.connectedPeerCount) || 0);
}

async function requestTorrentApi(path, body, token, timeoutMs) {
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
      signal: AbortSignal.timeout(timeoutMs)
    });
  } catch (error) {
    if (error?.name === 'TimeoutError' || error?.name === 'AbortError') {
      throw new Error(path === '/api/torrents/check'
        ? 'The peer check timed out. Your magnet is still saved; try Download again in a moment.'
        : 'The download request timed out. Your magnet is still saved; try again.');
    }
    if (error instanceof TypeError) {
      throw new Error('Could not connect to AniOrbit’s download service. Your magnet is still saved; try again.');
    }
    throw error;
  }
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload.error || 'The download service returned an error (' + response.status + ').');
  return payload;
}

export async function startTorrentDownload(item, selection = {}, onStatus = () => {}) {
  if (!item?.source || !item?.id) throw new Error('This release is no longer in your saved library.');
  if (!supabase || !isSupabaseConfigured || !supabaseUrl || !supabasePublishableKey) {
    throw new Error('AniOrbit accounts are not configured, so downloads cannot verify your sign-in.');
  }

  const { data, error } = await supabase.auth.getSession();
  if (error) throw error;
  const token = data.session?.access_token;
  if (!token) throw new Error('Sign in to AniOrbit using the account button at the top of the page first.');

  let current = item;
  const age = Date.now() - Date.parse(item.checkedAt || '');
  const peersAlreadyFresh = item.availability === 'online'
    && peerCountOf(item) > 0
    && Number.isFinite(age)
    && age >= 0
    && age <= PEER_CACHE_MS;

  if (!peersAlreadyFresh) {
    onStatus('Checking peers for this release…');
    let checked;
    try {
      const payload = await requestTorrentApi('/api/torrents/check', { sources: [item.source] }, token, 45_000);
      checked = payload.results?.[0];
      if (!checked) throw new Error('The peer check did not return a result.');
    } catch (checkError) {
      updateTorrentLibraryEntry(item.id, {
        availability: 'error',
        availabilityMessage: checkError.message || 'The peer check failed.',
        checkedAt: new Date().toISOString()
      });
      throw checkError;
    }

    const patch = {
      availability: checked.status || 'error',
      peerCount: Number(checked.peerCount) || 0,
      connectedPeerCount: Number(checked.connectedPeerCount) || 0,
      progress: Number(checked.progress) || 0,
      files: Array.isArray(checked.files) ? checked.files : item.files || [],
      metadataReady: typeof checked.metadataReady === 'boolean' ? checked.metadataReady : item.metadataReady,
      trackerCount: Number(checked.trackerCount) || 0,
      discoverySignals: Array.isArray(checked.discoverySignals) ? checked.discoverySignals : [],
      availabilityMessage: checked.message || '',
      checkedAt: checked.checkedAt || new Date().toISOString()
    };
    updateTorrentLibraryEntry(item.id, patch);
    current = { ...item, ...patch };

    if (current.availability !== 'online' || peerCountOf(current) < 1) {
      throw new Error(current.availabilityMessage || 'No peers were found for this release right now. It is still saved; try again later.');
    }
  }

  onStatus('Peers found. Starting the download…');
  const organization = current.organization || {};
  const rawFileIndex = selection.fileIndex ?? organization.fileIndex;
  const fileIndex = rawFileIndex !== undefined && rawFileIndex !== null && rawFileIndex !== ''
    && Number.isInteger(Number(rawFileIndex)) && Number(rawFileIndex) >= 0
    ? Number(rawFileIndex)
    : undefined;
  const result = await requestTorrentApi('/api/downloads', {
    source: current.source,
    title: selection.title || organization.title || current.name,
    episode: Number(selection.episode ?? organization.episode) || null,
    fileIndex,
    mediaType: selection.mediaType || organization.mediaType || null
  }, token, 150_000);

  updateTorrentLibraryEntry(item.id, { lastDownloadAt: new Date().toISOString() });
  const historyTitle = String(selection.title || organization.title || current.name || 'Download').slice(0, 180);
  const { error: historyError } = await supabase.from('private_download_history').insert({
    title: historyTitle,
    file_name: String(result.fileName || 'Downloaded file').slice(0, 260),
    size_bytes: Math.max(0, Number(result.size) || 0),
    media_type: String(selection.mediaType || organization.mediaType || '').slice(0, 40) || null
  });
  if (historyError) console.warn('AniOrbit could not save private download history:', historyError.message);
  const anchor = document.createElement('a');
  anchor.href = TORRENT_API + result.downloadUrl;
  anchor.rel = 'noopener noreferrer';
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();

  return {
    fileName: result.fileName,
    size: Number(result.size) || 0,
    peerCount: Number(result.peerCount) || peerCountOf(current)
  };
}
