import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { nodePolyfills } from 'vite-plugin-node-polyfills'

// WebTorrent 2.x ships browser replacements for Node-only transports and stores.
// Force its filesystem chunk store to the browser File System Access implementation.
// Without this, Vite can pull in fs-chunk-store and evaluate a Node-only class whose
// base "fs" export is unavailable in the browser (Class extends value undefined).
export default defineConfig({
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
      'fs-chunk-store': 'fsa-chunk-store',
    },
  },
  build: {
    target: 'es2015',
  },
})
