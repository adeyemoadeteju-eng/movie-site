const WEBTORRENT_QUEUE_KEY = 'aniorbit-webtorrent-queue-v1';

export function normalizeTorrentSource(value) {
  const raw = String(value || '').trim();
  if (/^magnet:/i.test(raw)) {
    try {
      const url = new URL(raw);
      const hasHash = url.searchParams.getAll('xt').some(value =>
        /^urn:btih:(?:[a-f0-9]{40}|[a-z2-7]{32})$/i.test(value) ||
        /^urn:btmh:/i.test(value)
      );
      return hasHash ? raw : '';
    } catch {
      return '';
    }
  }

  try {
    const url = new URL(raw);
    return url.protocol === 'https:' && /\.torrent$/i.test(url.pathname) ? url.href : '';
  } catch {
    return '';
  }
}


/**
 * Parses a batch of magnet URIs even when they are pasted directly together
 * without spaces or line breaks. Tracker URLs stay inside their magnet URI.
 * Direct HTTPS .torrent URLs are accepted as separate entries too.
 */
export function parseTorrentBatch(value) {
  const input = String(value || '');
  const found = new Map();

  const magnetChunks = input
    .split(/(?=magnet:\?)/i)
    .map(chunk => chunk.trim())
    .filter(chunk => /^magnet:\?/i.test(chunk));

  for (const chunk of magnetChunks) {
    const source = chunk.replace(/[\s,;]+$/g, '');
    try {
      const url = new URL(source);
      const topics = url.searchParams.getAll('xt');
      const topic = topics.find(value =>
        /^urn:btih:(?:[a-f0-9]{40}|[a-z2-7]{32})$/i.test(value) ||
        /^urn:btmh:/i.test(value)
      );
      if (!topic) continue;
      const identity = topic.toLowerCase();
      if (!found.has(identity)) found.set(identity, source);
    } catch {
      // Ignore malformed chunks without discarding other valid links.
    }
  }

  const directUrls = input.match(/https?:\/\/[^\s"'<>]+/gi) || [];
  for (const candidate of directUrls) {
    const source = candidate.replace(/[),;]+$/g, '');
    const normalized = normalizeTorrentSource(source);
    if (!normalized) continue;
    try {
      const url = new URL(normalized);
      const identity = url.href;
      if (!found.has(identity)) found.set(identity, normalized);
    } catch {
      // normalizeTorrentSource already rejects malformed URLs.
    }
  }

  return [...found.values()];
}

function readQueue() {
  try {
    const items = JSON.parse(localStorage.getItem(WEBTORRENT_QUEUE_KEY) || '[]');
    return Array.isArray(items) ? items.filter(item =>
      item && typeof item.source === 'string' && typeof item.id === 'string'
    ) : [];
  } catch {
    return [];
  }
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
  const smallerSize = Math.min(aWords.size, bWords.size);
  const largerSize = Math.max(aWords.size, bWords.size);
  if (smallerSize >= 2 && overlap === smallerSize) return 0.9;
  const coverage = overlap / largerSize;
  return coverage >= 0.86 ? coverage : 0;
}

/**
 * Searches only torrents the user already imported into this browser.
 * English is inferred from the release-name tags and is not audio-track
 * verification. Items marked no-peers/error are never selected automatically.
 */
export function findTorrentForMedia({
  titles = [],
  episode = null,
  mediaType = 'episode',
  requireEnglish = true
} = {}) {
  let queue = [];
  try {
    queue = readQueue();
  } catch {
    queue = [];
  }

  const wantedTitles = (Array.isArray(titles) ? titles : [titles])
    .map(value => String(value || '').trim())
    .filter(Boolean);
  const ranked = [];
  let titleMatches = 0;
  let episodeMatches = 0;
  let englishMatches = 0;

  for (const item of queue) {
    const source = normalizeTorrentSource(item?.source);
    if (!source) continue;

    const parsed = classifyTorrentSource(source);
    const organization = item.organization && typeof item.organization === 'object'
      ? item.organization
      : {};
    const catalogueTitle = String(organization.title || parsed.title || item.name || '').trim();
    const titleScore = Math.max(0, ...wantedTitles.map(value => titleSimilarity(catalogueTitle, value)));
    if (!titleScore) continue;
    titleMatches++;

    const candidateType = organization.mediaType || parsed.mediaType;
    if (mediaType === 'episode' && candidateType === 'movie') continue;
    if (mediaType === 'collection' && (candidateType === 'movie' || Number(organization.episode ?? parsed.episode) > 0)) continue;
    if (mediaType === 'movie' && candidateType !== 'movie' && candidateType !== 'release') continue;

    const candidateEpisode = Number(organization.episode ?? parsed.episode) || null;
    const requestedEpisode = Number(episode) || null;

    const languages = Array.isArray(organization.audioLanguages) && organization.audioLanguages.length
      ? organization.audioLanguages
      : parsed.audioLanguages;
    const englishTagged = languages.some(value => /^(?:english|eng|en)$/i.test(String(value)));
    if (requireEnglish && !englishTagged) continue;
    if (englishTagged) englishMatches++;

    if (requestedEpisode && candidateEpisode && candidateEpisode !== requestedEpisode) continue;
    if (requestedEpisode && candidateEpisode === requestedEpisode) episodeMatches++;

    const availability = String(item.availability || 'unknown');

    // Prefer currently responding swarms, but still allow a stale/unavailable
    // record to be rechecked by the WebTorrent page before any file is saved.
    const availabilityScore = availability === 'online' ? 30
      : availability === 'metadata-found' ? 15
        : availability === 'no-peers' ? -40
          : availability === 'error' ? -80
            : 0;
    const episodeScore = requestedEpisode && candidateEpisode === requestedEpisode ? 100
      : requestedEpisode && !candidateEpisode ? 20
        : 0;
    const mediaScore = mediaType === 'collection' && !candidateEpisode ? 20
      : candidateEpisode ? 10
        : 0;

    ranked.push({
      item,
      parsed,
      organization: {
        ...organization,
        title: organization.title || parsed.title,
        episode: candidateEpisode,
        audioLanguages: languages
      },
      englishTagged,
      score: titleScore * 100 + episodeScore + mediaScore + availabilityScore
    });
  }

  ranked.sort((a, b) => b.score - a.score);

  if (ranked.length) {
    return { status: 'match', ...ranked[0], alternatives: ranked.slice(1) };
  }
  if (titleMatches && requireEnglish && !englishMatches) {
    return { status: 'no-english', titleMatches };
  }
  if (titleMatches && requestedEpisodeHasNoMatch(episodeMatches, episode)) {
    return { status: 'wrong-episode', titleMatches };
  }
  return { status: 'not-found', titleMatches };
}

function requestedEpisodeHasNoMatch(episodeMatches, episode) {
  return Boolean(Number(episode)) && episodeMatches === 0;
}

/**
 * Adds a user-provided, authorized magnet or HTTPS .torrent URL to AniOrbit's
 * browser queue, preserving the anime/episode context supplied by the page.
 */
export function queueTorrentSource(value, label, organization = {}) {
  const source = normalizeTorrentSource(value);
  if (!source) {
    return { ok: false, reason: 'Use a valid BitTorrent magnet link or a direct HTTPS .torrent URL.' };
  }

  try {
    const queue = readQueue();
    const duplicate = queue.find(item => item.source === source);
    const context = {
      title: String(organization.title || '').trim().slice(0, 160),
      animeId: String(organization.animeId || '').trim().slice(0, 40),
      season: Number.isSafeInteger(Number(organization.season)) && Number(organization.season) > 0
        ? Number(organization.season)
        : null,
      episode: Number.isSafeInteger(Number(organization.episode)) && Number(organization.episode) > 0
        ? Number(organization.episode)
        : null
    };

    if (duplicate) {
      const previous = duplicate.organization && typeof duplicate.organization === 'object'
        ? duplicate.organization
        : {};
      duplicate.organization = {
        ...context,
        ...previous,
        ...(context.animeId ? { animeId: context.animeId } : {}),
        ...(context.episode ? { episode: context.episode } : {}),
        ...(context.season ? { season: context.season } : {}),
        ...(context.audioLanguages?.length && !previous.audioLanguages?.length
          ? { audioLanguages: context.audioLanguages }
          : {})
      };
      localStorage.setItem(WEBTORRENT_QUEUE_KEY, JSON.stringify(queue));
      return { ok: true, duplicate: true, entry: duplicate };
    }

    const entry = {
      id: 'handoff-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8),
      name: String(label || context.title || 'AniOrbit torrent').trim().slice(0, 160),
      source,
      organization: context
    };
    localStorage.setItem(WEBTORRENT_QUEUE_KEY, JSON.stringify([entry, ...queue]));
    return { ok: true, duplicate: false, entry };
  } catch {
    return { ok: false, reason: 'AniOrbit could not save the queue in this browser. Check your browser storage settings.' };
  }
}
