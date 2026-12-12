// Entry Cloudflare Workers (Web Standard / fetch handler).
// Pakai wrangler: `npx wrangler dev worker.js` / `npx wrangler deploy worker.js`
// File & SQLite tidak tersedia di Workers, jadi gunakan:
//   - memory (default, data hilang saat isolate mati), atau
//   - supabase: set SUPABASE_URL & SUPABASE_SERVICE_ROLE_KEY sebagai secret/var.
import { createApp } from './src/index.js'

let memoryApp = null

export default {
  async fetch (request, env = {}) {
    let app
    if (env.SUPABASE_URL && (env.SUPABASE_SERVICE_ROLE_KEY || env.SUPABASE_ANON_KEY)) {
      app = createApp({ env: { ...env, STORE: 'supabase' } })
    } else {
      memoryApp ??= createApp({ env: { STORE: 'memory' } })
      app = memoryApp
    }
    return app.handleFetch(request)
  }
}
