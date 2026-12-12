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
      if (!duplicate.organization?.title && context.title) {
        duplicate.organization = context;
        localStorage.setItem(WEBTORRENT_QUEUE_KEY, JSON.stringify(queue));
      }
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
