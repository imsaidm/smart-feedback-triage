import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// In development, /api calls go to the backend on port 4000.
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      '/api': process.env.VITE_API_PROXY || 'http://localhost:4000',
    },
  },
  test: {
    environment: 'jsdom',
  },
});
