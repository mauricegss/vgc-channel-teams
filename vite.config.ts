import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    // Binários baixados na hora (yt-dlp/ffmpeg) não devem ser assistidos:
    // o Vite reclama com EBUSY enquanto eles são executados
    watch: {
      ignored: ['**/scripts/bin/**', '**/.frames/**', '**/public/frames/**'],
    },
    // Em desenvolvimento local, /api é encaminhado para o servidor local
    // (scripts/local-server.ts — rode `npm run dev`, que sobe API + frontend)
    proxy: {
      '/api': {
        target: 'http://localhost:3001',
        changeOrigin: true,
      },
    },
  },
})
