import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { fileURLToPath } from 'node:url'
import { defineConfig, type Plugin } from 'vite'

const abs = (p: string) => fileURLToPath(new URL(p, import.meta.url)).replaceAll('\\', '/')

// Only the dedicated `e2e` mode swaps real inference for deterministic mocks.
// Production and dev builds never include the mock files.
function mockEngines(): Plugin {
  const swaps: Record<string, string> = {
    [abs('./src/services/background-removal/engine.ts')]: abs('./src/test/mocks/bg-engine.ts'),
    [abs('./src/services/depth/engine.ts')]: abs('./src/test/mocks/depth-engine.ts'),
    [abs('./src/services/upscaling/engine.ts')]: abs('./src/test/mocks/upscale-engine.ts'),
  }
  return {
    name: 'pixellift-mock-engines',
    enforce: 'pre',
    async resolveId(source, importer) {
      const resolved = await this.resolve(source, importer, { skipSelf: true })
      return resolved && swaps[resolved.id] ? swaps[resolved.id] : null
    },
  }
}

// Cross-origin isolation lets ONNX Runtime use multi-threaded WebAssembly. `credentialless`
// keeps cross-origin model/CDN fetches working. Mirrored in vercel.json for production.
const isolation = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'credentialless',
}

export default defineConfig(({ mode }) => ({
  plugins: [react(), tailwindcss(), ...(mode === 'e2e' ? [mockEngines()] : [])],
  server: { headers: isolation },
  preview: { headers: isolation },
  optimizeDeps: { exclude: ['@huggingface/transformers'] },
  // The lazy model chunks (transformers.js, TensorFlow.js) are large by nature and load on demand.
  build: {
    chunkSizeWarningLimit: 1200,
    // ONNX Runtime starts a worker from the transformers chunk. If that chunk imports the app entry, React
    // starts inside the worker and CPU inference dies. scripts/check-build.mjs guards this.
    rolldownOptions: { output: { codeSplitting: { groups: [{ name: 'vite-preload', test: /vite[\\/]preload-helper/ }] } } },
  },
  test: {
    environment: 'jsdom',
    include: ['src/**/*.test.ts', 'src/**/*.test.tsx'],
  },
}))
