// Entry server lokal/VPS/Docker: `node src/server.js` (atau `npm start`).
import { createApp } from './app.js'

const app = createApp()
const port = Number(process.env.PORT) || 3000
const host = process.env.HOST || '0.0.0.0'

// Inisialisasi store dulu: konfigurasi salah harus gagal sebelum port dibuka.
await app.ready()
const server = await app.listen(port, host)

console.log(`json-server modern berjalan di http://${host}:${port}`)
console.log(`  store     : ${app.storeType}`)
console.log(`  dashboard : http://${host}:${port}/admin`)
console.log(`  REST API  : http://${host}:${port}/api/:collection`)
console.log(`  health    : http://${host}:${port}/health`)
if (process.env.ADMIN_PASSWORD && !process.env.ADMIN_PASSWORD_HASH) {
  console.log('  peringatan: ADMIN_PASSWORD plaintext dipakai — production gunakan ADMIN_PASSWORD_HASH (npm run hash-password)')
}
if ((process.env.ADMIN_PASSWORD_HASH || process.env.ADMIN_PASSWORD) && !process.env.AUTH_SECRET) {
  console.log('  peringatan: AUTH_SECRET belum diset — token ditandatangani dari hash password. Set AUTH_SECRET acak untuk production.')
}
if ((process.env.API_KEY || process.env.ADMIN_PASSWORD_HASH || process.env.ADMIN_PASSWORD) && !process.env.CORS_ORIGIN) {
  console.log('  CORS      : memantulkan origin request (set CORS_ORIGIN untuk membatasi ke domain tertentu)')
}
if (process.env.ADMIN_PASSWORD_HASH || process.env.ADMIN_PASSWORD) {
  console.log('  login     : POST /api/_auth/login')
}

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, async () => {
    console.log(`\n${signal} diterima, mematikan server…`)
    server.close(async () => {
      try { await (await app.ready()).close() } catch {}
      process.exit(0)
    })
    setTimeout(() => process.exit(1), 5000).unref()
  })
}
