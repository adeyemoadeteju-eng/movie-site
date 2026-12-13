import { classifyAnimeFile, classifyTorrentSource } from './anime-media-organizer.js';

export const TORRENT_LIBRARY_KEY = 'aniorbit-torrent-library-v1';
export const TORRENT_LIBRARY_CHANGE_EVENT = 'aniorbit-torrent-library-change';
const LEGACY_LIBRARY_KEY = 'aniorbit-webtorrent-queue-v1';
export const MAX_TORRENT_LIBRARY_SIZE = 3000;

function base32BtihToHex(value) {
  const alphabet = 'abcdefghijklmnopqrstuvwxyz234567';
  let accumulator = 0;
  let bits = 0;
  let hex = '';
  for (const character of String(value || '').toLowerCase()) {
    const digit = alphabet.indexOf(character);
    if (digit < 0) return '';
    accumulator = (accumulator << 5) | digit;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      hex += ((accumulator >> bits) & 255).toString(16).padStart(2, '0');
      accumulator &= (1 << bits) - 1;
    }
  }
  return bits === 0 && hex.length === 40 ? hex : '';
}

function torrentInfoHash(source) {
  try {
    const topic = new URL(source).searchParams.getAll('xt').find(value => /^urn:btih:/i.test(value));
    if (!topic) return '';
    const value = topic.slice('urn:btih:'.length);
    return /^[a-f0-9]{40}$/i.test(value) ? value.toLowerCase() : base32BtihToHex(value);
  } catch {
    return '';
  }
}

export function normalizeTorrentSource(value) {
  const raw = String(value || '').trim();
  if (!/^magnet:\?/i.test(raw)) return '';
  try {
    const url = new URL(raw);
    const valid = url.searchParams.getAll('xt').some(value =>
      /^urn:btih:(?:[a-f0-9]{40}|[a-z2-7]{32})$/i.test(value)
    );
    return valid ? raw : '';
  } catch {
    return '';
  }
}

/**
 * Splits magnets even when a user pastes them together with no whitespace.
 * Every query parameter, including every tracker, remains part of its magnet.
 */
export function parseTorrentBatch(value) {
  const input = String(value || '');
  const entries = new Map();
  // Split at every magnet start so adjacent links work even without separators.
  // Only read the URI token itself, allowing .txt files to contain headings,
  // bullet points, comments, or other notes between magnet links.
  const chunks = input.split(/(?=magnet:\?)/i);
  for (const chunk of chunks) {
    const match = /^\s*(magnet:\?[^\s<>"'`]+)/i.exec(chunk);
    if (!match) continue;
    const candidate = match[1].replace(/[),;.!]+$/g, '');
    const source = normalizeTorrentSource(candidate);
    if (!source) continue;
    const hash = torrentInfoHash(source);
    if (hash && !entries.has(hash) && entries.size < MAX_TORRENT_LIBRARY_SIZE) entries.set(hash, source);
  }
  return [...entries.values()];
}

function readRawLibrary() {
  try {
    const current = JSON.parse(localStorage.getItem(TORRENT_LIBRARY_KEY) || 'null');
    if (Array.isArray(current)) return current;
  } catch {}
  try {
    const legacy = JSON.parse(localStorage.getItem(LEGACY_LIBRARY_KEY) || '[]');
    if (Array.isArray(legacy)) {
      const valid = legacy.filter(item => item && normalizeTorrentSource(item.source));
      localStorage.setItem(TORRENT_LIBRARY_KEY, JSON.stringify(valid));
      return valid;
    }
  } catch {}
  return [];
}

export function readTorrentLibrary() {
  return readRawLibrary().filter(item =>
    item && typeof item.id === 'string' && normalizeTorrentSource(item.source)
  );
}

export function saveTorrentLibrary(items) {
  const safe = (Array.isArray(items) ? items : [])
    .filter(item => item && typeof item.id === 'string' && normalizeTorrentSource(item.source));
  localStorage.setItem(TORRENT_LIBRARY_KEY, JSON.stringify(safe));
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event(TORRENT_LIBRARY_CHANGE_EVENT));
  }
  return safe;
}

export function updateTorrentLibraryEntry(id, patch) {
  const entries = readTorrentLibrary();
  const updated = entries.map(item => item.id === id ? { ...item, ...patch } : item);
  saveTorrentLibrary(updated);
  return updated;
}

export function removeTorrentLibraryEntry(id) {
  const entries = readTorrentLibrary().filter(item => item.id !== id);
  saveTorrentLibrary(entries);
  return entries;
}

function normalizeMediaTitle(value) {
  return String(value || '')
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\b(?:the|a|an)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function titleSimilarity(left, right) {
  const a = normalizeMediaTitle(left);
  const b = normalizeMediaTitle(right);
  if (!a || !b) return 0;
  if (a === b) return 1;
  const aWords = new Set(a.split(' ').filter(word => word.length > 1));
  const bWords = new Set(b.split(' ').filter(word => word.length > 1));
  if (aWords.size < 2 || bWords.size < 2) return 0;
  const overlap = [...aWords].filter(word => bWords.has(word)).length;
  const smaller = Math.min(aWords.size, bWords.size);
  const larger = Math.max(aWords.size, bWords.size);
  if (overlap === smaller) return 0.9;
  const coverage = overlap / larger;
  return coverage >= 0.86 ? coverage : 0;
}

export function findTorrentForMedia({
  titles = [],
  episode = null,
  mediaType = 'any',
  requireEnglish = true,
  requirePeers = false,
  libraryItems = null
} = {}) {
  const queue = Array.isArray(libraryItems) ? libraryItems : readTorrentLibrary();
  const wantedTitles = (Array.isArray(titles) ? titles : [titles])
    .map(value => String(value || '').trim())
    .filter(Boolean);
  const ranked = [];
  let titleMatches = 0;
  let englishMatches = 0;
  let episodeMatches = 0;
  let peerlessMatches = false;
  const requestedEpisode = Number(episode) || null;

  for (const item of queue) {
    const source = normalizeTorrentSource(item.source);
    if (!source) continue;
    const parsed = classifyTorrentSource(source);
    const organization = item.organization && typeof item.organization === 'object'
      ? item.organization
      : {};
    const releaseTitle = String(
      organization.title && organization.title !== 'Needs review'
        ? organization.title
        : parsed.title && parsed.title !== 'Needs review' ? parsed.title : item.name || ''
    ).trim();
    const languageHints = Array.isArray(organization.languageHints) && organization.languageHints.length
      ? organization.languageHints
      : Array.isArray(organization.audioLanguages) && organization.audioLanguages.length
        ? organization.audioLanguages
        : parsed.audioLanguages;
    const englishTagged = languageHints.some(value => /^(?:english|eng|en)$/i.test(String(value)));
    if (requireEnglish && !englishTagged) {
      if (Math.max(0, ...wantedTitles.map(value => titleSimilarity(releaseTitle, value))) > 0) titleMatches++;
      continue;
    }
    if (englishTagged) englishMatches++;

    const candidates = [{
      title: releaseTitle,
      season: Number(organization.season ?? parsed.season) || null,
      episode: Number(organization.episode ?? parsed.episode) || null,
      mediaType: organization.mediaType || parsed.mediaType,
      file: null
    }];

    // A batch/season torrent can have a generic display name. Use the checked
    // metadata filenames to attach its individual episodes to catalogue titles.
    for (const file of Array.isArray(item.files) ? item.files : []) {
      if (!/\.(?:mp4|m4v|webm|ogv|ogg|mov|mkv|avi)$/i.test(String(file?.name || ''))) continue;
      const classified = classifyAnimeFile(file.name, item.name || parsed.releaseName);
      if (!['filename', 'folder'].includes(classified.confidence) || !classified.title || classified.title === 'Needs review') continue;
      candidates.push({
        title: classified.title,
        season: Number(classified.season ?? organization.season) || null,
        episode: Number(classified.episode ?? organization.episode) || null,
        mediaType: Number(classified.episode) > 0 ? 'episode' : (organization.mediaType || parsed.mediaType),
        file
      });
    }

    const mediaFileCount = (Array.isArray(item.files) ? item.files : [])
      .filter(file => /\.(?:mp4|m4v|webm|ogv|ogg|mov|mkv|avi)$/i.test(String(file?.name || ''))).length;
    for (const candidate of candidates) {
      const titleScore = Math.max(0, ...wantedTitles.map(value => titleSimilarity(candidate.title, value)));
      if (!titleScore) continue;
      titleMatches++;

      if (mediaType === 'episode' && candidate.mediaType === 'movie') continue;
      if (mediaType === 'collection' && (
        candidate.mediaType === 'movie' || Number(candidate.episode) > 0
      )) continue;
      if (mediaType === 'movie' && !['movie', 'release'].includes(candidate.mediaType)) continue;

      const candidateEpisode = Number(candidate.episode) || null;
      if (requestedEpisode && candidateEpisode && requestedEpisode !== candidateEpisode) continue;
      // Multi-episode torrents must match an exact filename episode. Never
      // offer a generic release-level match that could select the wrong file.
      if (requestedEpisode && mediaFileCount > 1 && !candidate.file && !candidateEpisode) continue;
      if (requestedEpisode && candidate.file && !candidateEpisode) continue;
      if (requestedEpisode && candidateEpisode === requestedEpisode) episodeMatches++;

      if (requireEnglish && !englishTagged) continue;
      const availability = String(item.availability || 'unknown');
      const peerCount = Math.max(Number(item.peerCount) || 0, Number(item.connectedPeerCount) || 0);
      const hasPeers = availability === 'online' && peerCount > 0;
      if (requirePeers && !hasPeers) {
        peerlessMatches = true;
        continue;
      }

      const availabilityScore = availability === 'online' ? 35
        : availability === 'metadata-found' ? 15
          : availability === 'no-peers' ? -20
            : availability === 'unreachable' ? -35
              : availability === 'error' ? -50 : 0;
      const episodeScore = requestedEpisode && candidateEpisode === requestedEpisode ? 100
        : requestedEpisode && !candidateEpisode ? 15 : 0;
      const fileScore = candidate.file ? 45 : 0;
      ranked.push({
        item,
        parsed,
        matchedFile: candidate.file,
        organization: {
          ...organization,
          title: candidate.title || releaseTitle,
          season: candidate.season,
          episode: candidateEpisode,
          languageHints
        },
        englishTagged,
        score: titleScore * 100 + episodeScore + fileScore + availabilityScore
      });
    }
  }

  ranked.sort((a, b) => b.score - a.score);
  if (ranked.length) return { status: 'match', ...ranked[0], alternatives: ranked.slice(1) };
  if (titleMatches && requireEnglish && !englishMatches) return { status: 'no-english', titleMatches };
  if (requestedEpisode && titleMatches && !episodeMatches) return { status: 'wrong-episode', titleMatches };
  if (requirePeers && peerlessMatches) return { status: 'no-peers', titleMatches };
  return { status: 'not-found', titleMatches };
}

/** Save one imported, user-supplied magnet in this browser's private catalogue. */
export function queueTorrentSource(value, label, organization = {}) {
  const source = normalizeTorrentSource(value);
  if (!source) return { ok: false, reason: 'That is not a valid magnet link.' };

  try {
    const queue = readTorrentLibrary();
    const parsed = classifyTorrentSource(source);
    const hash = torrentInfoHash(source);
    const existing = queue.find(item => torrentInfoHash(item.source) === hash && hash);

    const context = {
      ...parsed,
      ...organization,
      title: String(organization.title || parsed.title || label || 'Needs review').trim().slice(0, 180),
      languageHints: Array.isArray(organization.languageHints) && organization.languageHints.length
        ? organization.languageHints
        : parsed.audioLanguages
    };

    if (existing) {
      // Keep the original source/name in place, but enrich it with missing
      // anime-page context when the same torrent is later attached to a title.
      const previousOrganization = existing.organization || {};
      existing.organization = { ...context, ...previousOrganization };
      if (organization.animeId && !previousOrganization.animeId) {
        existing.organization.animeId = String(organization.animeId);
      }
      if (organization.episode && !previousOrganization.episode) {
        existing.organization.episode = Number(organization.episode);
      }
      if (organization.season && !previousOrganization.season) {
        existing.organization.season = Number(organization.season);
      }
      if (organization.fileIndex !== undefined && organization.fileIndex !== null && organization.fileIndex !== '' && Number.isInteger(Number(organization.fileIndex)) && Number(organization.fileIndex) >= 0) {
        existing.organization.fileIndex = Number(organization.fileIndex);
      }
      if (organization.fileName && !previousOrganization.fileName) {
        existing.organization.fileName = String(organization.fileName);
      }
      saveTorrentLibrary(queue);
      return { ok: true, duplicate: true, entry: existing };
    }

    if (queue.length >= MAX_TORRENT_LIBRARY_SIZE) {
      return { ok: false, reason: 'Your AniOrbit library is full (3,000 torrents). Remove an item before adding more.' };
    }

    const entry = {
      id: crypto.randomUUID?.() || 'torrent-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8),
      name: String(label || context.title || 'Imported torrent').trim().slice(0, 180),
      source,
      organization: context,
      availability: 'unknown',
      peerCount: 0,
      importedAt: new Date().toISOString()
    };
    saveTorrentLibrary([entry, ...queue]);
    return { ok: true, duplicate: false, entry };
  } catch {
    return { ok: false, reason: 'AniOrbit could not save the catalogue in this browser. Check your browser storage settings.' };
  }
}


/** Insert several user-provided magnets with a single localStorage write. */
export function queueTorrentSources(records = []) {
  try {
    const queue = readTorrentLibrary();
    const byHash = new Map();
    for (const item of queue) {
      const hash = torrentInfoHash(item.source);
      if (hash) byHash.set(hash, item);
    }
    const added = [];
    const duplicates = [];
    const pending = [];
    let rejected = 0;

    for (const record of Array.isArray(records) ? records : []) {
      const source = normalizeTorrentSource(record?.source);
      if (!source) {
        rejected += 1;
        continue;
      }
      const organization = record?.organization && typeof record.organization === 'object' ? record.organization : {};
      const parsed = classifyTorrentSource(source);
      const context = {
        ...parsed,
        ...organization,
        title: String(organization.title || parsed.title || record?.label || 'Needs review').trim().slice(0, 180),
        languageHints: Array.isArray(organization.languageHints) && organization.languageHints.length
          ? organization.languageHints
          : parsed.audioLanguages
      };
      const hash = torrentInfoHash(source);
      const existing = hash ? byHash.get(hash) : null;
      if (existing) {
        const previousOrganization = existing.organization || {};
        existing.organization = { ...context, ...previousOrganization };
        for (const key of ['animeId', 'episode', 'season', 'fileIndex', 'fileName']) {
          const value = organization[key];
          if (value === undefined || value === null || value === '') continue;
          if (['episode', 'season', 'fileIndex'].includes(key)) {
            const numeric = Number(value);
            if (Number.isInteger(numeric) && numeric >= 0) existing.organization[key] = numeric;
          } else {
            existing.organization[key] = String(value);
          }
        }
        duplicates.push(existing);
        if (!existing.checkedAt || ['unknown', 'checking', 'error', 'unreachable'].includes(existing.availability || 'unknown')) pending.push(existing);
        continue;
      }
      if (queue.length >= MAX_TORRENT_LIBRARY_SIZE) {
        rejected += 1;
        continue;
      }
      const entry = {
        id: crypto.randomUUID?.() || 'torrent-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8),
        name: String(record?.label || context.title || 'Imported torrent').trim().slice(0, 180),
        source,
        organization: context,
        availability: 'unknown',
        peerCount: 0,
        importedAt: new Date().toISOString()
      };
      queue.push(entry);
      if (hash) byHash.set(hash, entry);
      added.push(entry);
      pending.push(entry);
    }
    if (added.length || duplicates.length) saveTorrentLibrary(queue);
    return { ok: true, added, duplicates, pending, rejected, items: queue };
  } catch {
    return {
      ok: false, added: [], duplicates: [], pending: [],
      rejected: Array.isArray(records) ? records.length : 0,
      items: readTorrentLibrary(),
      reason: 'AniOrbit could not save the catalogue in this browser. Check browser storage space and settings.'
    };
  }
}
