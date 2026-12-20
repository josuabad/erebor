import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// In development the API runs behind the Docker gateway (docker compose up).
export default defineConfig({
  plugins: [react()],
  server: {
    proxy: { '/api': `http://localhost:${process.env.EREBOR_PORT ?? 8080}` },
  },
  build: { target: 'es2023' },
})
