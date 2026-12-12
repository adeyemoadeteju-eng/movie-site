import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// GitHub Pages hosts this repository below /movie-site/. Netlify and Cloudflare
// Pages publish at the domain root.
const isGitHubPagesBuild = process.env.GITHUB_ACTIONS === 'true'
  && process.env.NETLIFY !== 'true'

export default defineConfig({
  base: isGitHubPagesBuild ? '/movie-site/' : '/',
  plugins: [react()],
  build: {
    target: 'es2015',
  },
})
