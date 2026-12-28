import { defineConfig } from 'vite';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { APP_NAME } from './src/name.ts';

const manifest = JSON.stringify({
  name: APP_NAME,
  short_name: APP_NAME,
  start_url: '.',
  display: 'standalone',
  background_color: '#ffffff',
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
      generateBundle(_options, bundle) {
        // Everything the app needs to open without a signal. The version changes with the files.
        const files = ['./', './icon.svg', './icon-192.png', './site.webmanifest', ...Object.keys(bundle).filter((f) => /\.(js|css)$|mona-sans-latin(-ext)?-.*woff2$/.test(f)).map((f) => `./${f}`)];
        const version = createHash('sha256').update(files.join()).digest('hex').slice(0, 10);
        const worker = readFileSync(new URL('./src/sw.js', import.meta.url), 'utf8').replace('__VERSION__', version).replace('__FILES__', JSON.stringify(files));
        this.emitFile({ type: 'asset', fileName: 'sw.js', source: worker });
        this.emitFile({ type: 'asset', fileName: 'site.webmanifest', source: manifest });
      },
    },
  ],
});
