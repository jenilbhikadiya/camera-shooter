import { defineConfig } from 'vite';
import basicSsl from '@vitejs/plugin-basic-ssl';
import { cpSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';

// Copies the web-app manifest and icons into dist/ at the same paths the
// page uses when GitHub Pages serves the repo directly.
const copyAppFiles = () => ({
  name: 'copy-app-files',
  closeBundle() {
    cpSync('manifest.webmanifest', 'dist/manifest.webmanifest');
    cpSync('sw.js', 'dist/sw.js');
    cpSync('icons', 'dist/icons', { recursive: true });
    // Vite also emits a hashed copy under assets/: point its paths one level up.
    for (const f of readdirSync('dist/assets').filter((n) => n.endsWith('.webmanifest'))) {
      const p = `dist/assets/${f}`;
      writeFileSync(p, readFileSync(p, 'utf8').replaceAll('"./"', '"../"').replaceAll('"icons/', '"../icons/'));
    }
  },
});

// `npm run dev` serves over HTTPS on your LAN so a phone can open it:
// browsers only allow the camera and motion sensors on secure (https) pages.
export default defineConfig({
  base: './',
  plugins: [basicSsl(), copyAppFiles()],
  build: { outDir: 'dist', assetsInlineLimit: 0 },
});
