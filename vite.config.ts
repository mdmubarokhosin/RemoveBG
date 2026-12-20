import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';

const page = (p: string) => fileURLToPath(new URL(p, import.meta.url));

/**
 * Required headers for WASM multi-threading (SharedArrayBuffer).
 *
 * The background-removal plugin runs an ONNX model via onnxruntime-web.
 * Multi-threaded WASM needs cross-origin isolation, otherwise the plugin
 * silently falls back to the much slower single-threaded mode.
 *
 * `server.headers` covers `npm run dev` and `preview.headers` covers
 * `npm run preview` (local production test). For the real deployment,
 * `public/_headers` applies the same headers on Cloudflare Pages.
 */
const crossOriginIsolationHeaders = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp'
};

export default defineConfig({
  // `host: true` exposes the dev/preview server on the local network,
  // which makes testing from a mobile browser (e.g. via Termux) possible.
  server: {
    host: true,
    port: 5173,
    headers: crossOriginIsolationHeaders
  },
  preview: {
    host: true,
    port: 4173,
    headers: crossOriginIsolationHeaders
  },
  // Multi-page app: the design editor at "/" and the free
  // on-device background remover at "/removebg/".
  build: {
    rollupOptions: {
      input: {
        main: page('./index.html'),
        removebg: page('./removebg/index.html')
      }
    }
  },
  // The background-removal plugin loads its inference worker via
  // `new Worker(new URL(..., import.meta.url))` and the worker itself uses
  // dynamic imports (code splitting). Rollup (Vite 7) only supports that
  // combination with ES module workers, hence `format: 'es'`.
  worker: {
    format: 'es'
  },
  optimizeDeps: {
    exclude: ['onnxruntime-web']
  }
});
