/*
 * WebTorrent 2.x browser streaming bridge.
 * WebTorrent's BrowserServer sends requests to the active page through a
 * MessageChannel; this worker turns those messages into range-capable responses.
 */
const PORT_TIMEOUT_MS = 5000;
let supportsCancellation = false;

self.addEventListener('install', event => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', event => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('fetch', event => {
  const base = self.registration.scope + 'webtorrent/';
  const url = event.request.url;

  if (!url.startsWith(base)) return;

  if (url.startsWith(base + 'keepalive/')) {
    event.respondWith(new Response(null, { status: 204 }));
    return;
  }

  if (url.startsWith(base + 'cancel/')) {
    event.respondWith(new Response(new ReadableStream({
      cancel() {
        supportsCancellation = true;
      }
    })));
    return;
  }

  event.respondWith(serveTorrentRequest(event.request));
});

async function serveTorrentRequest(request) {
  const windows = await self.clients.matchAll({
    type: 'window',
    includeUncontrolled: true
  });

  if (!windows.length) {
    return new Response('Open AniOrbit WebTorrent to serve this stream.', { status: 503 });
  }

  const requestData = {
    url: request.url,
    method: request.method,
    headers: Object.fromEntries(request.headers.entries()),
    scope: self.registration.scope,
    destination: request.destination,
    type: 'webtorrent'
  };

  let responseMessage;
  let responsePort;
  const ports = [];

  try {
    const result = await new Promise((resolve, reject) => {
      let settled = false;
      const timeout = setTimeout(() => {
        if (settled) return;
        settled = true;
        reject(new Error('No active WebTorrent page responded to the stream request.'));
      }, 15000);

      for (const client of windows) {
        const channel = new MessageChannel();
        const port = channel.port1;
        ports.push(port);

        port.onmessage = event => {
          if (settled) {
            port.close();
            return;
          }
          settled = true;
          clearTimeout(timeout);
          resolve({ data: event.data, port });
        };

        client.postMessage(requestData, [channel.port2]);
      }
    });

    responseMessage = result.data;
    responsePort = result.port;
  } catch (error) {
    ports.forEach(port => {
      try { port.close(); } catch {}
    });
    return new Response(String(error.message || error), { status: 503 });
  }

  ports.forEach(port => {
    if (port !== responsePort) {
      try { port.close(); } catch {}
    }
  });

  if (!responseMessage || typeof responseMessage.body === 'undefined') {
    responsePort.close();
    return new Response('WebTorrent returned an empty response.', { status: 502 });
  }

  if (responseMessage.body !== 'STREAM') {
    try { responsePort.postMessage(false); } catch {}
    responsePort.close();
    return new Response(responseMessage.body === false ? null : responseMessage.body, responseMessage);
  }

  let timeoutId = null;
  const cleanup = () => {
    try { responsePort.postMessage(false); } catch {}
    clearTimeout(timeoutId);
    responsePort.onmessage = null;
    try { responsePort.close(); } catch {}
  };

  const body = new ReadableStream({
    pull(controller) {
      return new Promise(resolve => {
        responsePort.onmessage = event => {
          const chunk = event.data;
          if (chunk) {
            controller.enqueue(chunk);
          } else {
            cleanup();
            controller.close();
          }
          resolve();
        };

        if (!supportsCancellation && request.destination !== 'document') {
          clearTimeout(timeoutId);
          timeoutId = setTimeout(() => {
            cleanup();
            try { controller.close(); } catch {}
            resolve();
          }, PORT_TIMEOUT_MS);
        }

        responsePort.postMessage(true);
      });
    },
    cancel() {
      cleanup();
    }
  });

  return new Response(body, responseMessage);
}
