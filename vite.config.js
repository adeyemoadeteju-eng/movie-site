import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { nodePolyfills } from 'vite-plugin-node-polyfills'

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
      // WebTorrent's Node filesystem store can evaluate a class that extends
      // an unavailable "fs" export in browser bundles. Use its browser store.
      'fs-chunk-store': 'fsa-chunk-store',
    },
  },
  build: {
    target: 'es2015',
  },
})
