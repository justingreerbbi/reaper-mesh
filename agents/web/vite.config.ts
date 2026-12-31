import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { defineConfig, type Plugin } from 'vite';
import { defineBuild } from '../../tools/build-info.ts';

/** Writes service-worker.js with the list of built files and a version made from their contents. */
function serviceWorker(): Plugin {
  const source = (name: string) => readFileSync(new URL(name, import.meta.url), 'utf8');
  const pages = [
    'favicon.svg',
    'theme.css',
    'local-data-cleared.html',
    'local-session-closed.html',
  ];
  return {
    name: 'reaper-mesh-service-worker',
    apply: 'build',
    enforce: 'post',
    generateBundle: {
      order: 'post',
      handler(_, bundle) {
        const hash = createHash('sha256');
        const files: string[] = [];
        for (const [name, file] of Object.entries(bundle).sort(([a], [b]) => (a < b ? -1 : 1))) {
          if (name.endsWith('.map')) continue;
          files.push(name);
          hash.update(name).update(file.type === 'chunk' ? file.code : file.source);
        }
        for (const name of pages) {
          files.push(name);
          hash.update(name).update(source(`public/${name}`));
        }
        const worker = source('service-worker.js')
          .replace("'__VERSION__'", JSON.stringify(hash.digest('hex').slice(0, 16)))
          .replace("'__FILES__'", JSON.stringify(files));
        this.emitFile({ type: 'asset', fileName: 'service-worker.js', source: worker });
      },
    },
  };
}

export default defineConfig({
  define: defineBuild(),
  plugins: [serviceWorker()],
  worker: { format: 'es' },
  // Their own files find their worker by address, which the dev server's bundling would break.
  optimizeDeps: { exclude: ['maplibre-gl'] },
});
