import { defineConfig } from 'vite'

// Relative base so the build can live in any sub-folder.
export default defineConfig({ base: './', build: { chunkSizeWarningLimit: 900 } })
