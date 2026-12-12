#!/usr/bin/env node
// Buat hash password admin untuk environment variable ADMIN_PASSWORD_HASH.
//
// Cara pakai (disarankan lewat env agar password tidak masuk riwayat shell):
//   ADMIN_PASSWORD='password-ku' node scripts/hash-password.mjs
// atau:  node scripts/hash-password.mjs 'password-ku'
//
// Lalu salin baris ADMIN_PASSWORD_HASH=... ke file .env / secret manager kamu.
// JANGAN pernah commit password asli maupun hash-nya ke repo.
import { hashPassword } from '../src/auth.js'

const password = process.env.ADMIN_PASSWORD || process.argv[2]
if (!password) {
  console.error("Penggunaan: ADMIN_PASSWORD='...' node scripts/hash-password.mjs")
  process.exit(1)
}

const hash = await hashPassword(password)
console.log('ADMIN_PASSWORD_HASH=' + hash)
console.log('# Contoh .env lengkap:')
console.log('# ADMIN_USER=admin')
console.log('# AUTH_SECRET=' + '<ganti-dengan-string-acak-minimal-32-karakter>')
