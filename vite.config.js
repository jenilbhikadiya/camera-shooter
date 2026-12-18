import { defineConfig } from 'vite';
import basicSsl from '@vitejs/plugin-basic-ssl';

// `npm run dev` serves over HTTPS on your LAN so a phone can open it:
// browsers only allow the camera and motion sensors on secure (https) pages.
export default defineConfig({
  base: './',
  plugins: [basicSsl()],
  build: { outDir: 'dist', assetsInlineLimit: 0 },
});
