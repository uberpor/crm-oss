import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const raiz = fileURLToPath(new URL('..', import.meta.url));

const { marca } = JSON.parse(readFileSync(new URL('../cliente.json', import.meta.url), 'utf8')) as { marca: string };
const escapar = (t: string) => t.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

export default defineConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  envDir: raiz,
  plugins: [react(), { name: 'marca', transformIndexHtml: (html) => html.replaceAll('%MARCA%', escapar(marca)) }],
  build: { outDir: fileURLToPath(new URL('../dist', import.meta.url)), emptyOutDir: true, sourcemap: false, chunkSizeWarningLimit: 800 },
  server: { port: 5173, strictPort: true },
  preview: { port: 4173, strictPort: true },
});
