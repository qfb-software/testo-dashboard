import { fileURLToPath, URL } from 'node:url'

import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import vueDevTools from 'vite-plugin-vue-devtools'

const liveApiOrigin = 'https://testo-api.qfoodbeverage.com'
const liveAdminOrigin = 'https://testo.qfoodbeverage.com'

function liveApiProxy() {
  return {
    target: liveApiOrigin,
    changeOrigin: true,
    secure: true,
    cookieDomainRewrite: '',
    configure(proxy: any) {
      proxy.on('proxyReq', (proxyRequest: import('node:http').ClientRequest) => {
        // Production CORS and Sanctum trust the deployed admin origin. The
        // browser still talks to the same-origin Vite proxy on localhost.
        proxyRequest.setHeader('origin', liveAdminOrigin)
        proxyRequest.setHeader('referer', `${liveAdminOrigin}/`)
      })
    },
  }
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [
    vue(),
    vueDevTools(),
  ],
  server: {
    proxy: {
      '/api': liveApiProxy(),
      '/sanctum': liveApiProxy(),
    },
  },
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
})
