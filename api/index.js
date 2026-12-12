// Entry Vercel Serverless Function.
// vercel.json me-rewrite semua route ke handler ini.
// Di Vercel filesystem bersifat sementara, jadi default store = memory
// (lihat resolveStoreConfig). Untuk data persisten set di dashboard Vercel:
//   STORE=supabase  (+ SUPABASE_URL & SUPABASE_SERVICE_ROLE_KEY)
// atau STORE=sql    (+ DATABASE_URL mode bridge/https)
import { createApp } from '../src/index.js'

const app = createApp()

export default app.handler
