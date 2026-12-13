import test from 'node:test';
import assert from 'node:assert/strict';
import WebTorrent from 'webtorrent';
import { torrentIdentifierFromMagnet } from '../server/torrent-identifiers.js';

test('WebTorrent parses hexadecimal and base32 identifiers without crashing', async () => {
  const cases = [
    ['magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567', '0123456789abcdef0123456789abcdef01234567'],
    ['magnet:?xt=urn:btih:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', '0000000000000000000000000000000000000000']
  ];

  for (const [magnet, expectedHash] of cases) {
    const client = new WebTorrent({ dht: false, tracker: false });
    let torrent;
    try {
      const identifier = torrentIdentifierFromMagnet(magnet);
      assert.ok(identifier, 'magnet should produce a parsed identifier');
      torrent = client.add(identifier, { deselect: true });
      const actualHash = await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('WebTorrent did not emit infoHash')), 5000);
        torrent.once('infoHash', hash => {
          clearTimeout(timer);
          resolve(hash);
        });
        torrent.once('error', error => {
          clearTimeout(timer);
          reject(error);
        });
      });
      assert.equal(actualHash, expectedHash);
    } finally {
      if (torrent && !torrent.destroyed) torrent.destroy();
      await new Promise(resolve => client.destroy(resolve));
    }
  }
});
