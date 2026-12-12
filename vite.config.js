import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { nodePolyfills } from 'vite-plugin-node-polyfills'
import { fileURLToPath } from 'node:url'

// GitHub Pages hosts this repository below /movie-site/. Netlify and Cloudflare
// Pages publish at the domain root.
const isGitHubPagesBuild = process.env.GITHUB_ACTIONS === 'true'
  && process.env.NETLIFY !== 'true'

export default defineConfig({
  base: isGitHubPagesBuild ? '/movie-site/' : '/',
  plugins: [
    react(),
    nodePolyfills({
      include: ['events', 'path', 'crypto', 'stream', 'buffer', 'process', 'util', 'url', 'assert'],
      globals: { Buffer: true, global: true, process: true },
    }),
  ],
  resolve: {
    mainFields: ['browser', 'module', 'jsnext:main', 'jsnext'],
    alias: {
      events: 'events/',
      // WebTorrent's browser filesystem store avoids the Node fs-chunk-store
      // class, which can otherwise extend an unavailable "fs" export.
      'fs-chunk-store': 'fsa-chunk-store',
      // Browser WebTorrent does not use DHT, but torrent-discovery still imports
      // the named Client export and checks that it is not a function.
      'bittorrent-dht': fileURLToPath(new URL('./src/shims/bittorrent-dht.js', import.meta.url)),
    },
  },
  build: {
    target: 'es2015',
  },
})
