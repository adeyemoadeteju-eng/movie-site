/**
 * Build a WebTorrent-ready parsed identifier from a user-supplied magnet.
 * Passing an infoHashBuffer avoids WebTorrent's magnet-uri base32 parser path,
 * which can throw when decoding some valid 32-character BTIH hashes.
 */

function decodeBase32ToHex(value) {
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
      hex += ((accumulator >> bits) & 0xff).toString(16).padStart(2, '0');
      accumulator &= (1 << bits) - 1;
    }
  }

  return bits === 0 && hex.length === 40 ? hex : '';
}

export function normalizeTorrentMagnet(value) {
  const source = String(value || '').trim();
  if (source.length > 60_000 || !/^magnet:\?/i.test(source)) return '';

  try {
    const url = new URL(source);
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

export function torrentIdentifierFromMagnet(value) {
  const normalized = normalizeTorrentMagnet(value);
  if (!normalized) return null;

  try {
    const url = new URL(normalized);
    const topic = url.searchParams.getAll('xt').find(item => /^urn:btih:/i.test(item));
    if (!topic) return null;

    const encodedHash = topic.slice('urn:btih:'.length);
    const infoHash = /^[a-f0-9]{40}$/i.test(encodedHash)
      ? encodedHash.toLowerCase()
      : decodeBase32ToHex(encodedHash);
    if (!infoHash) return null;

    const trackers = url.searchParams.getAll('tr').filter(value => {
      try {
        return ['udp:', 'http:', 'https:', 'ws:', 'wss:'].includes(new URL(value).protocol);
      } catch {
        return false;
      }
    }).slice(0, 50);

    const webSeeds = [...url.searchParams.getAll('ws'), ...url.searchParams.getAll('as')]
      .filter(value => {
        try {
          return ['http:', 'https:'].includes(new URL(value).protocol);
        } catch {
          return false;
        }
      }).slice(0, 20);

    return {
      infoHash,
      infoHashBuffer: Buffer.from(infoHash, 'hex'),
      announce: [...new Set(trackers)],
      urlList: [...new Set(webSeeds)]
    };
  } catch {
    return null;
  }
}
