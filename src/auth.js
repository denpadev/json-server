// Autentikasi admin tanpa dependensi eksternal, berbasis WebCrypto
// (tersedia di Node, Deno, Bun, Cloudflare Workers, dan browser).
//
// - Password disimpan sebagai hash PBKDF2-HMAC-SHA256 (format:
//   pbkdf2$<iterations>$<salt>$<hash>, base64url), atau SHA-256 hex,
//   atau — khusus kemudahan lokal — plaintext yang dibandingkan setelah
//   di-hash (produksi wajib pakai hash; buat dengan scripts/hash-password.mjs).
// - Token sesi adalah JWT HS256 bertanda tangan HMAC dengan masa berlaku
//   (exp), dikirim sebagai Bearer atau cookie httpOnly oleh endpoint login.
import { safeEqual } from './utils.js'

const enc = new TextEncoder()
const dec = new TextDecoder()
export const PBKDF2_ITERATIONS = 210_000

const subtle = () => {
  const s = globalThis.crypto?.subtle
  if (!s) throw new Error('WebCrypto tidak tersedia di runtime ini — login admin membutuhkan crypto.subtle')
  return s
}

function bytesToB64Url (bytes) {
  let bin = ''
  const CHUNK = 0x8000
  for (let i = 0; i < bytes.length; i += CHUNK) {
    bin += String.fromCharCode(...bytes.subarray(i, i + CHUNK))
  }
  return btoa(bin).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '')
}

function b64UrlToBytes (str) {
  const b64 = String(str).replaceAll('-', '+').replaceAll('_', '/')
  const padded = b64 + '='.repeat((4 - (b64.length % 4)) % 4)
  const bin = atob(padded)
  return Uint8Array.from(bin, c => c.charCodeAt(0))
}

async function sha256Hex (text) {
  const digest = await subtle().digest('SHA-256', enc.encode(String(text)))
  return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('')
}

async function derivePbkdf2 (password, salt, iterations) {
  const key = await subtle().importKey('raw', enc.encode(String(password)), 'PBKDF2', false, ['deriveBits'])
  const bits = await subtle().deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, key, 256)
  return new Uint8Array(bits)
}

/** Buat hash password format pbkdf2$iterations$salt$hash untuk environment variable. */
export async function hashPassword (password, iterations = PBKDF2_ITERATIONS) {
  if (!password) throw new Error('password kosong')
  const salt = globalThis.crypto.getRandomValues(new Uint8Array(16))
  const hash = await derivePbkdf2(password, salt, iterations)
  return `pbkdf2$${iterations}$${bytesToB64Url(salt)}$${bytesToB64Url(hash)}`
}

/** Verifikasi password terhadap nilai tersimpan (pbkdf2 / sha256 hex / plaintext lokal). */
export async function verifyPassword (password, stored) {
  if (!stored || typeof stored !== 'string') return false
  try {
    if (stored.startsWith('pbkdf2$')) {
      const [, iterRaw, saltB64, hashB64] = stored.split('$')
      const iterations = parseInt(iterRaw, 10)
      if (!Number.isFinite(iterations) || iterations < 1 || iterations > 2_000_000) return false
      const expected = b64UrlToBytes(hashB64)
      const derived = await derivePbkdf2(password, b64UrlToBytes(saltB64), iterations)
      return derived.length === expected.length &&
        safeEqual(bytesToB64Url(derived), bytesToB64Url(expected))
    }
    if (/^[0-9a-f]{64}$/i.test(stored)) {
      return safeEqual(await sha256Hex(password ?? ''), stored.toLowerCase())
    }
    // Fallback plaintext (hanya untuk kemudahan lokal): bandingkan hash-nya
    // agar perbandingannya tidak bocor lewat timing karakter per karakter.
    return safeEqual(await sha256Hex(password ?? ''), await sha256Hex(stored))
  } catch {
    return false
  }
}

async function hmacKey (secret) {
  return subtle().importKey('raw', enc.encode(String(secret)), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify'])
}

/** Terbitkan token sesi HS256 (format JWT) dengan klaim yang diberikan. */
export async function signToken (claims, secret) {
  if (!secret) throw new Error('AUTH_SECRET wajib diisi untuk menandatangani token')
  const header = bytesToB64Url(enc.encode(JSON.stringify({ alg: 'HS256', typ: 'JWT' })))
  const payload = bytesToB64Url(enc.encode(JSON.stringify(claims)))
  const input = `${header}.${payload}`
  const sig = await subtle().sign('HMAC', await hmacKey(secret), enc.encode(input))
  return `${input}.${bytesToB64Url(new Uint8Array(sig))}`
}

/** Verifikasi token; mengembalikan payload bila tanda tangan cocok & belum kedaluwarsa. */
export async function verifyToken (token, secret, now = Date.now()) {
  try {
    if (!secret || typeof token !== 'string') return null
    const parts = token.split('.')
    if (parts.length !== 3) return null
    const [headerB64, payloadB64, sigB64] = parts
    const header = JSON.parse(dec.decode(b64UrlToBytes(headerB64)))
    if (header.alg !== 'HS256') return null
    const expected = bytesToB64Url(new Uint8Array(
      await subtle().sign('HMAC', await hmacKey(secret), enc.encode(`${headerB64}.${payloadB64}`))))
    if (!safeEqual(expected, sigB64)) return null
    const payload = JSON.parse(dec.decode(b64UrlToBytes(payloadB64)))
    if (typeof payload.exp !== 'number' || payload.exp * 1000 <= now) return null
    return payload
  } catch {
    return null
  }
}

/** Hash tiruan valid untuk menyamakan waktu proses saat username tidak cocok. */
export const DUMMY_PASSWORD_HASH =
  `pbkdf2$${PBKDF2_ITERATIONS}$${'A'.repeat(22)}$${'A'.repeat(43)}`

/** Ambil satu cookie dari header Cookie mentah. */
export function cookieValue (cookieHeader, name) {
  if (!cookieHeader) return null
  for (const part of String(cookieHeader).split(';')) {
    const i = part.indexOf('=')
    if (i > -1 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim())
  }
  return null
}
