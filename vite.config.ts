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

export default defineConfig(({ mode }) => ({
  plugins: [react(), tailwindcss(), ...(mode === 'e2e' ? [mockEngines()] : [])],
  optimizeDeps: { exclude: ['@huggingface/transformers'] },
  test: {
    environment: 'jsdom',
    include: ['src/**/*.test.ts', 'src/**/*.test.tsx'],
  },
}))
