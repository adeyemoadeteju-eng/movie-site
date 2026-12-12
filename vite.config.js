import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { nodePolyfills } from 'vite-plugin-node-polyfills'
import { fileURLToPath } from 'node:url'

// Netlify publishes the Vite output at the domain root, even for deploy previews.
// GitHub Pages is hosted under /movie-site/, so give that path only to GitHub Actions
// builds that are not running inside Netlify.
const isGitHubPagesBuild = process.env.GITHUB_ACTIONS === 'true'
  && process.env.NETLIFY !== 'true'

export default defineConfig({
  plugins: [
    react(),
    nodePolyfills({
      include: ['events', 'path', 'crypto', 'stream', 'buffer', 'process', 'util', 'url', 'assert'],
      globals: { Buffer: true, global: true, process: true },
    }),
  ],
  resolve: {
    alias: {
      events: 'events/',
      'bittorrent-dht': fileURLToPath(new URL('./src/shims/bittorrent-dht.js', import.meta.url)),
    },
  },
  // Keep output syntax conservative for the built-in browsers on older Smart TVs.
  build: { target: 'es2015' },
})
