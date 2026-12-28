import { defineConfig } from 'vite';
import { APP_NAME } from './src/name.ts';

const manifest = JSON.stringify({
  name: APP_NAME,
  short_name: APP_NAME,
  start_url: '.',
  display: 'standalone',
  background_color: '#eef0f4',
  theme_color: '#ffffff',
  icons: [192, 512].map((size) => ({ src: `icon-${size}.png`, sizes: `${size}x${size}`, type: 'image/png' })),
});

// Relative paths let the build run from a sub-path such as GitHub Pages.
export default defineConfig({
  base: './',
  worker: { format: 'es' },
  build: { chunkSizeWarningLimit: 1500 },
  plugins: [
    {
      name: 'app-name',
      transformIndexHtml: (html) => html.replaceAll('%APP_NAME%', APP_NAME),
      generateBundle() {
        this.emitFile({ type: 'asset', fileName: 'site.webmanifest', source: manifest });
      },
    },
  ],
});
