import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, '.', '');
  const backendProxy = env.VITE_BACKEND_PROXY_URL || 'http://127.0.0.1:8787';
  // The backend checks the browser's Origin against the original Host.
  const proxy = {
    '/api': { target: backendProxy, changeOrigin: false },
  };
  const allowedHosts = env.VITE_ALLOWED_HOSTS?.split(',')
    .map((host) => host.trim())
    .filter(Boolean);

  return {
    plugins: [react()],
    publicDir: 'assets',
    server: {
      host: '0.0.0.0',
      allowedHosts,
      proxy,
    },
    preview: {
      host: '0.0.0.0',
      allowedHosts,
      proxy,
    },
  };
});
