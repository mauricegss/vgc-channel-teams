import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    // Binários baixados na hora (yt-dlp/ffmpeg) e frames temporários não devem
    // ser assistidos: o Vite reclama com EBUSY enquanto eles são executados.
    // (public/frames NÃO entra aqui: o Vite precisa ver os prints novos para
    // servi-los — arquivos criados com o servidor no ar ficam fora do cache.)
    watch: {
      ignored: ['**/scripts/bin/**', '**/.frames/**'],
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
