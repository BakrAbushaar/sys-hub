import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// base './' so the built UI loads from Tauri's bundled assets
export default defineConfig({
  plugins: [react()],
  base: './',
  build: {
    outDir: 'dist',
    emptyOutDir: true
  },
  server: {
    port: 5173,
    strictPort: true
  }
})