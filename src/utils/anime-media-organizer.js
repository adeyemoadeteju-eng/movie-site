const MEDIA_EXTENSION = /\.(mp4|m4v|webm|ogv|ogg|mp3|m4a|aac|wav|flac|mov|mkv|avi)$/i;
const GENERIC_FOLDER = /^(?:season\s*\d+|specials?|extras?|ovas?|onas?|movies?|videos?|episodes?|subs?|subtitles?|audio|sample|samples?)$/i;
const QUALITY_NOISE = /\b(?:2160p|1440p|1080p|720p|480p|360p|4k|8k|x264|x265|h264|h265|hevc|av1|10bit|8bit|bluray|blu[ .-]?ray|web[ .-]?dl|webrip|hdtv|proper|repack|aac|flac|opus|dual[ ._-]?audio)\b/gi;

function cleanTitle(value) {
  return String(value || '')
    .replace(/\.(?:mp4|m4v|webm|ogv|ogg|mp3|m4a|aac|wav|flac|mov|mkv|avi)$/i, '')
    .replace(/^\[[^\]]+\]\s*/g, '')
    .replace(/\[[^\]]*\]|\([^)]*\)/g, ' ')
    .replace(QUALITY_NOISE, ' ')
    .replace(/[._]+/g, ' ')
    .replace(/\s+-\s*$/g, '')
    .replace(/[\s()[\]{}_-]+$/g, '')
    .replace(/^[-_\s]+/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function parseEpisodeToken(value) {
  const text = String(value || '');
  const patterns = [
    { regex: /(?:^|[\s._-])S(\d{1,2})[\s._-]*E(\d{1,3})(?:v\d)?(?=$|[\s._[(])/i, kind: 'season-episode' },
    { regex: /(?:^|[\s._-])(\d{1,2})x(\d{1,3})(?=$|[\s._[(])/i, kind: 'season-episode' },
    { regex: /(?:^|[\s._-])Season[\s._-]*(\d{1,2}).*?Episode[\s._-]*(\d{1,3})(?=$|[\s._[(])/i, kind: 'season-episode' },
    { regex: /(?:^|[\s._-])Ep?[\s._-]*(\d{1,3})(?=$|[\s._[(])/i, kind: 'episode' },
    { regex: /(?:^|[\s._-])Episode[\s._-]*(\d{1,3})(?=$|[\s._[(])/i, kind: 'episode' },
    { regex: /(?:^|\s)-\s*(\d{1,3})(?:v\d)?(?=$|[\s._[(])/i, kind: 'episode' },
    { regex: /(?:^|\s)\[(\d{1,3})(?:v\d)?\](?=$|[\s._])/i, kind: 'episode' }
  ];

  for (const entry of patterns) {
    const match = entry.regex.exec(text);
    if (!match) continue;
    const prefix = text.slice(0, match.index);
    if (entry.kind === 'season-episode') {
      return {
        title: cleanTitle(prefix),
        season: Number(match[1]),
        episode: Number(match[2])
      };
    }
    return {
      title: cleanTitle(prefix),
      season: null,
      episode: Number(match[1])
    };
  }
  return null;
}

function seasonFromPath(parts) {
  for (let index = parts.length - 2; index >= 0; index--) {
    const match = /^Season\s*(\d+)$/i.exec(parts[index]);
    if (match) return Number(match[1]);
  }
  return null;
}

export function isOrganizableMedia(name) {
  return MEDIA_EXTENSION.test(String(name || ''));
}

/**
 * Best-effort filename/folder classification only. It does not identify a show
 * from an external catalogue and it never claims to verify audio language.
 */
export function classifyAnimeFile(fileName, torrentName = '') {
  const parts = String(fileName || '').split(/[\\/]+/).filter(Boolean);
  const filePart = parts[parts.length - 1] || String(fileName || '');
  const fileBase = filePart.replace(/\.[a-z0-9]{2,5}$/i, '');
  const fromFile = parseEpisodeToken(fileBase);

  if (fromFile?.title) {
    return {
      title: fromFile.title,
      season: fromFile.season ?? seasonFromPath(parts),
      episode: fromFile.episode,
      confidence: 'filename'
    };
  }

  const folderParts = parts.slice(0, -1).filter(part => !GENERIC_FOLDER.test(part));
  const folderTitle = cleanTitle(folderParts[folderParts.length - 1] || '');
  const fromTorrent = cleanTitle(torrentName);

  if (folderTitle) {
    const folderEpisode = parseEpisodeToken(folderParts[folderParts.length - 1]);
    return {
      title: folderEpisode?.title || folderTitle,
      season: fromFile?.season ?? folderEpisode?.season ?? seasonFromPath(parts),
      episode: fromFile?.episode ?? folderEpisode?.episode ?? null,
      confidence: 'folder'
    };
  }

  if (fromTorrent && !/^(magnet torrent|torrent url|uploaded torrent)$/i.test(fromTorrent)) {
    const torrentEpisode = parseEpisodeToken(fromTorrent);
    return {
      title: torrentEpisode?.title || fromTorrent,
      season: torrentEpisode?.season ?? null,
      episode: torrentEpisode?.episode ?? null,
      confidence: 'torrent-name'
    };
  }

  return { title: 'Needs review', season: null, episode: null, confidence: 'unknown' };
}


const RELEASE_LANGUAGES = [
  { label: 'English', pattern: /\b(?:ENG|ENGLISH)\b/i },
  { label: 'Italian', pattern: /\b(?:ITA|ITALIAN)\b/i },
  { label: 'Japanese', pattern: /\b(?:JAP|JPN|JAPANESE)\b/i },
  { label: 'French', pattern: /\b(?:FRE|FRA|FRENCH)\b/i },
  { label: 'Spanish', pattern: /\b(?:SPANISH|ESP|LATAM|LATIN[ ._-]?AMERICA|CASTELLANO)\b/i },
  { label: 'German', pattern: /\b(?:GER|DEU|GERMAN)\b/i },
  { label: 'Portuguese', pattern: /\b(?:POR|PTBR|PORTUGUESE)\b/i },
  { label: 'Korean', pattern: /\b(?:KOR|KOREAN)\b/i },
  { label: 'Chinese', pattern: /\b(?:CHI|CHN|CHINESE)\b/i }
];

function readReleaseLanguages(value) {
  return RELEASE_LANGUAGES
    .filter(entry => entry.pattern.test(String(value || '')))
    .map(entry => entry.label);
}

/**
 * Best-effort classification from the magnet's display-name (dn) field.
 * It does not inspect torrent contents or verify audio/subtitle tracks.
 */
export function classifyTorrentSource(source) {
  let releaseName = '';
  try {
    const url = new URL(String(source || '').trim());
    releaseName = url.protocol === 'magnet:'
      ? String(url.searchParams.get('dn') || '')
      : decodeURIComponent(url.pathname.split('/').pop() || '');
  } catch {
    releaseName = '';
  }

  releaseName = releaseName.replace(/\s+/g, ' ').trim();
  if (!releaseName) {
    return {
      releaseName: 'Torrent name unavailable',
      title: 'Needs review',
      mediaType: 'unknown',
      mediaTypeLabel: 'Needs review',
      season: null,
      episode: null,
      year: null,
      audioLanguages: [],
      subtitleLanguages: [],
      dualAudioMentioned: false,
      confidence: 'unknown'
    };
  }

  const episode = parseEpisodeToken(releaseName);
  const yearMatch = /\b(19\d{2}|20\d{2})\b/.exec(releaseName);
  const qualityMatch = /\b(?:2160p|1440p|1080p|720p|480p|360p|4k|8k|x264|x265|h264|h265|hevc|av1|10bit|8bit|bluray|blu[ .-]?ray|web[ .-]?dl|webrip|hdtv)\b/i.exec(releaseName);
  const cutPoints = [yearMatch?.index, qualityMatch?.index].filter(value => Number.isInteger(value));
  const titleSource = episode?.title || (cutPoints.length
    ? releaseName.slice(0, Math.min(...cutPoints))
    : releaseName);
  const title = cleanTitle(titleSource) || 'Needs review';

  const subtitleMarker = /\b(?:SUBS?|SUBTITLES?)\b/i.exec(releaseName);
  const audioText = subtitleMarker ? releaseName.slice(0, subtitleMarker.index) : releaseName;
  const subtitleText = subtitleMarker ? releaseName.slice(subtitleMarker.index) : '';
  const audioLanguages = readReleaseLanguages(audioText);
  const subtitleLanguages = readReleaseLanguages(subtitleText);
  const mediaType = episode?.episode
    ? 'episode'
    : yearMatch
      ? 'movie'
      : /\b(?:OVA|OAD|SPECIALS?|COMPLETE SERIES|COLLECTION)\b/i.test(releaseName)
        ? 'collection'
        : 'release';

  return {
    releaseName,
    title,
    mediaType,
    mediaTypeLabel: mediaType === 'episode' ? 'Episode'
      : mediaType === 'movie' ? 'Movie'
        : mediaType === 'collection' ? 'Anime collection'
          : 'Release — review',
    season: episode?.season ?? null,
    episode: episode?.episode ?? null,
    year: yearMatch ? Number(yearMatch[1]) : null,
    audioLanguages,
    subtitleLanguages,
    dualAudioMentioned: /\bdual[ ._-]?audio\b/i.test(releaseName),
    confidence: episode?.title ? 'episode-name'
      : yearMatch ? 'year-and-title'
        : title !== 'Needs review' ? 'release-name'
          : 'unknown'
  };
}

export function organizeAnimeMedia(items = []) {
  const groups = new Map();

  for (const item of items) {
    for (const file of item.files || []) {
      if (!isOrganizableMedia(file.name)) continue;

      const parsed = classifyAnimeFile(file.name, item.name);
      const context = item.organization && typeof item.organization === 'object'
        ? item.organization
        : {};
      const hasAttachedTitle = Boolean(String(context.title || '').trim());
      const trustsFileTitle = parsed.confidence === 'filename' || parsed.confidence === 'folder';
      const classification = {
        ...parsed,
        title: hasAttachedTitle && !trustsFileTitle ? String(context.title).trim() : parsed.title,
        season: parsed.season ?? context.season ?? null,
        episode: parsed.episode ?? context.episode ?? null,
        confidence: hasAttachedTitle && !trustsFileTitle ? 'attached' : parsed.confidence
      };
      const key = classification.title.toLocaleLowerCase();
      if (!groups.has(key)) {
        groups.set(key, { title: classification.title, files: [] });
      }

      const languageHints = Array.isArray(context.languageHints) && context.languageHints.length
        ? context.languageHints
        : Array.isArray(context.audioLanguages) ? context.audioLanguages : [];
      groups.get(key).files.push({
        ...file,
        torrentId: item.id,
        torrentName: item.name,
        status: item.availability || item.status || 'unknown',
        progress: item.progress,
        fileIndex: file.index !== undefined && file.index !== null && file.index !== '' && Number.isInteger(Number(file.index)) && Number(file.index) >= 0 ? Number(file.index) : null,
        languageHints,
        subtitleLanguages: Array.isArray(context.subtitleLanguages) ? context.subtitleLanguages : [],
        mediaType: context.mediaType || null,
        animeId: context.animeId ? String(context.animeId) : null,
        title: classification.title,
        season: classification.season,
        episode: classification.episode,
        confidence: classification.confidence
      });
    }
  }

  return [...groups.values()]
    .map(group => ({
      ...group,
      files: group.files.sort((a, b) => {
        const seasonA = a.season ?? 0;
        const seasonB = b.season ?? 0;
        if (seasonA !== seasonB) return seasonA - seasonB;
        const episodeA = a.episode ?? Number.MAX_SAFE_INTEGER;
        const episodeB = b.episode ?? Number.MAX_SAFE_INTEGER;
        if (episodeA !== episodeB) return episodeA - episodeB;
        return a.name.localeCompare(b.name);
      })
    }))
    .sort((a, b) => {
      if (a.title === 'Needs review') return 1;
      if (b.title === 'Needs review') return -1;
      return a.title.localeCompare(b.title);
    });
}
