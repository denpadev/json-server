// Router inti: murni & platform-agnostik (tanpa API khusus Node — aman di edge runtime).
// Input:  { method, url, headers, bodyText }
// Output: { status, headers, body }  (body sudah berupa string JSON/HTML)
import {
  HttpError, applyQuery, assertCollectionName, clone, isPlainObject,
  nextId, normalizeDoc, parseId, parseQuery, safeEqual, validateDoc
} from './utils.js'
import { dashboardHtml, landingHtml } from './admin.js'
import {
  cookieValue, DUMMY_PASSWORD_HASH, signToken, verifyPassword, verifyToken
} from './auth.js'

const METHODS = 'GET, POST, PUT, PATCH, DELETE, OPTIONS'
const utf8 = new TextEncoder()

function normalizeHeaders (headers) {
  const out = {}
  if (!headers) return out
  if (typeof headers.forEach === 'function') { // Web Headers
    headers.forEach((v, k) => { out[k.toLowerCase()] = v })
  } else {
    for (const [k, v] of Object.entries(headers)) out[k.toLowerCase()] = Array.isArray(v) ? v.join(', ') : String(v)
  }
  return out
}

function json (status, obj, extra = {}) {
  return {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', ...extra },
    body: JSON.stringify(obj)
  }
}

const notFound = (what = 'Data') => new HttpError(404, 'NOT_FOUND', `${what} tidak ditemukan`)

export function createRouter ({
  getStore,
  storeKind = 'memory',
  schemas = {},
  authKey = '',
  adminUser = 'admin',
  adminPasswordHash = '',
  authSecret = '',
  tokenTtlSeconds = 86_400,
  exposeErrors = true,
  requireAuth = false,
  timestamps = true,
  corsOrigin = '*',
  maxBodyBytes = 1_000_000,
  startedAt = Date.now()
}) {
  let storePromise = null
  const store = async () => {
    if (!storePromise) {
      // Kegagalan init tidak di-cache: request berikutnya mencoba lagi
      // (mis. kegagalan jaringan sesaat tidak merusak server selamanya).
      storePromise = Promise.resolve().then(() => getStore()).catch(err => {
        storePromise = null
        throw err
      })
    }
    return storePromise
  }

  const corsHeaders = {
    'access-control-allow-origin': corsOrigin === 'reflect' ? '*' : corsOrigin,
    'access-control-allow-methods': METHODS,
    'access-control-allow-headers': 'Content-Type, X-API-Key, Authorization',
    'access-control-expose-headers': 'X-Total-Count',
    'vary': 'Origin'
  }

  const stamp = (doc, isNew, existing) => {
    if (!timestamps) return doc
    const now = new Date().toISOString()
    if (isNew) doc.createdAt = doc.createdAt || now
    else if (existing?.createdAt) doc.createdAt = existing.createdAt
    doc.updatedAt = now
    return doc
  }

  // --- Autentikasi admin ---
  // Kredensial admin diterima dalam tiga bentuk:
  //  1. API key master (x-api-key / Bearer <API_KEY>) — kompatibilitas lama
  //  2. Token sesi dari POST /api/_auth/login (Bearer <token>)
  //  3. Cookie httpOnly js_admin_token (diterbitkan saat login)
  const authConfigured = Boolean(authKey || adminPasswordHash)
  const effectiveSecret = authSecret || authKey || adminPasswordHash || ''

  const authenticate = async (headers) => {
    if (!authConfigured) return null
    const bearer = (headers.authorization || '').replace(/^Bearer\s+/i, '')
    if (authKey) {
      if (safeEqual(headers['x-api-key'] || '', authKey)) return { via: 'api-key' }
      if (bearer && safeEqual(bearer, authKey)) return { via: 'api-key' }
    }
    for (const token of [bearer, cookieValue(headers.cookie, 'js_admin_token')]) {
      if (token && effectiveSecret) {
        const payload = await verifyToken(token, effectiveSecret)
        if (payload?.role === 'admin') return { via: 'token', user: payload.sub }
      }
    }
    return null
  }

  const checkAuth = async (headers, method, { adminOnly = false } = {}) => {
    if (!authConfigured) return
    const isWrite = method !== 'GET' && method !== 'OPTIONS' && method !== 'HEAD'
    if (!adminOnly && !isWrite && !requireAuth) return
    if (!await authenticate(headers)) {
      throw new HttpError(401, 'UNAUTHORIZED', 'Login admin wajib. Kirim token dari POST /api/_auth/login atau API key yang valid.')
    }
  }

  // Rate-limit login: maks 5 percobaan gagal per IP per 10 menit (in-memory;
  // di serverless multi-instance hanya berlaku per instance).
  const LOGIN_WINDOW_MS = 10 * 60 * 1000
  const LOGIN_MAX_FAILURES = 5
  const loginAttempts = new Map()
  const loginIp = (headers) =>
    headers['cf-connecting-ip'] || (headers['x-forwarded-for'] || '').split(',')[0].trim() || 'unknown'
  const loginLock = (ip) => {
    const rec = loginAttempts.get(ip)
    if (!rec) return null
    if (Date.now() >= rec.resetAt) { loginAttempts.delete(ip); return null }
    return rec.count >= LOGIN_MAX_FAILURES ? rec : null
  }
  const loginRecordFailure = (ip) => {
    const now = Date.now()
    const rec = loginAttempts.get(ip)
    if (!rec || now >= rec.resetAt) {
      loginAttempts.set(ip, { count: 1, resetAt: now + LOGIN_WINDOW_MS })
    } else rec.count++
    if (loginAttempts.size > 5000) { // sapu sederhana agar map tidak membengkak
      for (const [k, v] of loginAttempts) if (now >= v.resetAt) loginAttempts.delete(k)
    }
  }

  const parseBody = (bodyText) => {
    if (!bodyText || !String(bodyText).trim()) return {}
    try { return JSON.parse(bodyText) } catch {
      throw new HttpError(400, 'INVALID_JSON', 'Body bukan JSON yang valid')
    }
  }

  const cleanDbObject = (obj) => {
    if (!isPlainObject(obj)) {
      throw new HttpError(400, 'INVALID_BODY', 'Body harus object berisi collection -> array, contoh: {"users":[{...}]}')
    }
    const out = {}
    for (const [name, docs] of Object.entries(obj)) {
      assertCollectionName(name)
      if (!Array.isArray(docs)) throw new HttpError(400, 'INVALID_BODY', `Collection "${name}" harus berupa array`)
      out[name] = docs.map(d => {
        if (!isPlainObject(d)) throw new HttpError(400, 'INVALID_BODY', `Dokumen di "${name}" harus berupa object`)
        return normalizeDoc(d)
      })
    }
    return out
  }

  // Siapkan dokumen baru secara atomik: validasi, isi id, dan cek duplikat
  // SEBELUM ada yang ditulis, sehingga kegagalan di tengah tidak menyisakan
  // data setengah masuk.
  const prepareNewDocs = async (s, collection, rawDocs, { allowUpsert = false } = {}) => {
    const existing = await s.all(collection)
    const seen = new Set(existing.map(d => String(d.id)))
    const prepared = []
    for (const raw of rawDocs) {
      if (!isPlainObject(raw)) throw new HttpError(400, 'INVALID_BODY', 'Body harus berupa object JSON')
      const doc = normalizeDoc(clone(raw))
      if (doc.id === undefined || doc.id === null) doc.id = nextId([...existing, ...prepared])
      if (!allowUpsert && seen.has(String(doc.id))) {
        throw new HttpError(409, 'DUPLICATE_ID', `id "${doc.id}" sudah ada`)
      }
      validateDoc(doc, schemas[collection])
      stamp(doc, true)
      prepared.push(doc)
      seen.add(String(doc.id))
    }
    return prepared
  }

  // Siapkan payload replace/import: isi id yang kosong, tolak id duplikat
  // di dalam payload, dan validasi schema — semua sebelum replaceAll().
  const prepareReplaceDb = (db) => {
    const out = {}
    for (const [name, docs] of Object.entries(db)) {
      const prepared = []
      const seen = new Set()
      for (const raw of docs) {
        const doc = normalizeDoc(clone(raw))
        if (doc.id === undefined || doc.id === null) doc.id = nextId(prepared)
        if (seen.has(String(doc.id))) {
          throw new HttpError(409, 'DUPLICATE_ID', `id "${doc.id}" duplikat dalam payload collection "${name}"`)
        }
        validateDoc(doc, schemas[name])
        prepared.push(doc)
        seen.add(String(doc.id))
      }
      out[name] = prepared
    }
    return out
  }

  // Cari dokumen berdasarkan segmen URL mentah dulu (id string "001" tetap
  // bisa ditemukan), lalu fallback ke bentuk numeriknya.
  const findBySeg = async (s, collection, seg) => {
    const bySeg = await s.get(collection, seg)
    if (bySeg) return bySeg
    const parsed = parseId(seg)
    return parsed === seg ? null : s.get(collection, parsed)
  }

  // ---------- Handler collection: /api/:col[/:id|/batch] ----------
  async function collectionHandler (s, method, collection, idSeg, url, body) {
    assertCollectionName(collection)
    const params = url.searchParams
    const schema = schemas[collection]

    // Batch
    if (idSeg === 'batch' && (method === 'POST' || method === 'PATCH' || method === 'DELETE')) {
      if (method === 'DELETE') {
        const ids = body?.ids
        if (!Array.isArray(ids)) throw new HttpError(400, 'INVALID_BODY', 'Kirim {"ids":[...]}')
        let deleted = 0
        for (const id of ids) if (await s.remove(collection, id)) deleted++
        return json(200, { deleted })
      }
      const docs = Array.isArray(body) ? body : body?.docs
      if (!Array.isArray(docs)) throw new HttpError(400, 'INVALID_BODY', 'Kirim array dokumen atau {"docs":[...]}')
      if (method === 'POST') {
        const prepared = await prepareNewDocs(s, collection, docs)
        const results = []
        for (const doc of prepared) results.push(await s.insert(collection, doc))
        return json(201, { data: results })
      }
      // PATCH batch: siapkan semua merge dulu, baru terapkan (atomik thd. error validasi)
      const merges = []
      for (const raw of docs) {
        if (!isPlainObject(raw)) throw new HttpError(400, 'INVALID_BODY', 'Setiap item harus berupa object')
        const input = normalizeDoc(raw)
        if (input.id === undefined || input.id === null) throw new HttpError(400, 'INVALID_BODY', 'Setiap item PATCH batch wajib punya id')
        const existing = await s.get(collection, input.id)
        if (!existing) throw notFound(`Dokumen id=${input.id}`)
        const merged = stamp({ ...existing, ...input, id: existing.id }, false, existing)
        validateDoc(merged, schema)
        merges.push(merged)
      }
      const results = []
      for (const doc of merges) results.push(await s.put(collection, doc))
      return json(200, { data: results })
    }

    if (idSeg === undefined) { // /:col
      if (method === 'GET') {
        const query = parseQuery(params)
        const [pageDocs, total] = applyQuery(await s.all(collection), query)
        if (query.bare) return json(200, pageDocs, { 'x-total-count': String(total) })
        return json(200, {
          data: pageDocs,
          meta: {
            collection, total,
            page: query.page,
            limit: query.limit,
            pages: query.limit ? Math.max(1, Math.ceil(total / query.limit)) : (query.limit === 0 && total > 0 ? 0 : 1)
          }
        }, { 'x-total-count': String(total) })
      }
      if (method === 'POST') {
        const upsert = params.get('upsert') === 'true'
        const rawDocs = Array.isArray(body) ? body : [body]
        const prepared = await prepareNewDocs(s, collection, rawDocs, { allowUpsert: upsert })
        const results = []
        for (const doc of prepared) results.push(await s.put(collection, doc))
        return json(201, { data: Array.isArray(body) ? results : results[0] })
      }
      if (method === 'DELETE') {
        return json(200, { deleted: await s.clear(collection) })
      }
      throw new HttpError(405, 'METHOD_NOT_ALLOWED', `Method ${method} tidak diizinkan pada /${collection}`)
    }

    // /:col/:id
    if (method === 'GET') {
      const doc = await findBySeg(s, collection, idSeg)
      if (!doc) throw notFound()
      return json(200, { data: doc })
    }
    if (method === 'PUT') {
      if (!isPlainObject(body)) throw new HttpError(400, 'INVALID_BODY', 'Body harus berupa object JSON')
      const existing = await findBySeg(s, collection, idSeg)
      const doc = normalizeDoc(clone(body))
      doc.id = existing?.id ?? parseId(idSeg)
      validateDoc(doc, schema)
      stamp(doc, !existing, existing)
      const saved = await s.put(collection, doc)
      return json(existing ? 200 : 201, { data: saved })
    }
    if (method === 'PATCH') {
      if (!isPlainObject(body)) throw new HttpError(400, 'INVALID_BODY', 'Body harus berupa object JSON')
      const existing = await findBySeg(s, collection, idSeg)
      if (!existing) throw notFound()
      const merged = stamp(
        { ...existing, ...normalizeDoc(body), id: existing.id }, false, existing)
      validateDoc(merged, schema)
      return json(200, { data: await s.put(collection, merged) })
    }
    if (method === 'DELETE') {
      const existing = await findBySeg(s, collection, idSeg)
      if (!existing) throw notFound()
      const removed = await s.remove(collection, existing.id)
      return json(200, { data: removed, deleted: true })
    }
    throw new HttpError(405, 'METHOD_NOT_ALLOWED', `Method ${method} tidak diizinkan pada /${collection}/${idSeg}`)
  }

  async function handleInner ({ method = 'GET', url, headers = {}, bodyText = '' }) {
    method = String(method).toUpperCase()
    if (method === 'HEAD') method = 'GET' // HEAD berperilaku seperti GET (body dibuang wrapper)
    const h = normalizeHeaders(headers)
    try {
      let u
      try {
        u = url instanceof URL ? url : new URL(String(url ?? ''), 'http://localhost')
      } catch {
        throw new HttpError(400, 'INVALID_URL', `URL tidak valid: "${url}"`)
      }
      if (method === 'OPTIONS') {
        return { status: 204, headers: {}, body: '' }
      }
      if (utf8.encode(String(bodyText ?? '')).length > maxBodyBytes) {
        throw new HttpError(413, 'PAYLOAD_TOO_LARGE', `Body melebihi batas ${maxBodyBytes} byte`)
      }

      const segments = u.pathname.split('/').filter(Boolean).map(s => {
        try { return decodeURIComponent(s) } catch { return s }
      })
      const isApi = segments[0] === 'api'
      const rest = isApi ? segments.slice(1) : segments
      const head = rest[0]

      // Halaman & utilitas — route khusus hanya di luar prefix /api,
      // sehingga /api/db tetap berarti collection bernama "db".
      if (segments.length === 0) {
        await checkAuth(h, method)
        if (method === 'POST') { // legacy json-server lama: POST / = ganti seluruh DB
          const s = await store()
          const db = prepareReplaceDb(cleanDbObject(parseBody(bodyText)))
          await s.replaceAll(db)
          return json(200, db)
        }
        if (method !== 'GET') throw new HttpError(405, 'METHOD_NOT_ALLOWED', 'Method tidak diizinkan di /')
        if ((h.accept || '').includes('application/json')) {
          return json(200, await fullDb(await store()))
        }
        return { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' }, body: landingHtml(storeKind) }
      }
      if (!isApi && head === 'health' && rest.length === 1) {
        return json(200, { status: 'ok', store: storeKind, uptimeSeconds: Math.round((Date.now() - startedAt) / 1000) })
      }
      if (!isApi && head === 'admin' && rest.length === 1) {
        if (method !== 'GET') throw new HttpError(405, 'METHOD_NOT_ALLOWED', 'Gunakan GET /admin')
        return { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' }, body: dashboardHtml() }
      }
      if (!isApi && head === 'favicon.ico') return { status: 204, headers: {}, body: '' }

      if (!isApi && head === 'db' && rest.length === 1) {
        // Export seluruh database (GET /db) khusus admin bila auth dikonfigurasi
        await checkAuth(h, method, { adminOnly: method === 'GET' })
        const s = await store()
        if (method === 'GET') return json(200, await fullDb(s))
        if (method === 'POST' || method === 'PUT') {
          const db = prepareReplaceDb(cleanDbObject(parseBody(bodyText)))
          await s.replaceAll(db)
          return json(200, db)
        }
        throw new HttpError(405, 'METHOD_NOT_ALLOWED', '/db hanya mendukung GET/POST/PUT')
      }

      // Endpoint autentikasi admin (login/me/logout) — khusus /api/_auth/*
      if (isApi && head === '_auth') {
        if (rest.length !== 2) throw notFound('Endpoint _auth')
        const sub = rest[1]
        if (sub === 'login') {
          if (method !== 'POST') throw new HttpError(405, 'METHOD_NOT_ALLOWED', 'Gunakan POST /api/_auth/login')
          if (!adminPasswordHash) {
            throw new HttpError(503, 'LOGIN_NOT_CONFIGURED', 'Login password belum dikonfigurasi. Set ADMIN_PASSWORD_HASH (dan AUTH_SECRET) di environment.')
          }
          const ip = loginIp(h)
          const locked = loginLock(ip)
          if (locked) {
            const retryAfter = Math.max(1, Math.ceil((locked.resetAt - Date.now()) / 1000))
            return json(429, { error: 'Terlalu banyak percobaan login gagal. Coba lagi nanti.', code: 'RATE_LIMITED' }, { 'retry-after': String(retryAfter) })
          }
          const credentials = parseBody(bodyText)
          const username = String(credentials?.username ?? '')
          const password = String(credentials?.password ?? '')
          const userOk = safeEqual(username, adminUser)
          // Verifikasi tetap dijalankan (dengan hash tiruan) bila username salah,
          // agar waktu proses tidak membocorkan username mana yang valid.
          const passOk = await verifyPassword(password, userOk ? adminPasswordHash : DUMMY_PASSWORD_HASH)
          if (!userOk || !passOk) {
            loginRecordFailure(ip)
            throw new HttpError(401, 'INVALID_CREDENTIALS', 'Username atau password salah.')
          }
          loginAttempts.delete(ip)
          const nowSec = Math.floor(Date.now() / 1000)
          const exp = nowSec + tokenTtlSeconds
          const token = await signToken({ sub: username, role: 'admin', iat: nowSec, exp }, effectiveSecret)
          const secure = u.protocol === 'https:' || h['x-forwarded-proto'] === 'https:'
          const cookie = `js_admin_token=${token}; HttpOnly; Path=/; Max-Age=${tokenTtlSeconds}; SameSite=Strict${secure ? '; Secure' : ''}`
          return json(200, {
            token,
            user: { username, role: 'admin' },
            expiresAt: new Date(exp * 1000).toISOString()
          }, { 'set-cookie': cookie })
        }
        if (sub === 'me') {
          if (method !== 'GET') throw new HttpError(405, 'METHOD_NOT_ALLOWED', 'Gunakan GET /api/_auth/me')
          if (!authConfigured) return json(200, { authenticated: true, mode: 'open', authConfigured: false, user: null })
          const auth = await authenticate(h)
          if (!auth) throw new HttpError(401, 'UNAUTHORIZED', 'Belum login.')
          return json(200, {
            authenticated: true, authConfigured: true, via: auth.via,
            user: { username: auth.user || adminUser, role: 'admin' }
          })
        }
        if (sub === 'logout') {
          if (method !== 'POST') throw new HttpError(405, 'METHOD_NOT_ALLOWED', 'Gunakan POST /api/_auth/logout')
          return json(200, { ok: true }, { 'set-cookie': 'js_admin_token=; HttpOnly; Path=/; Max-Age=0; SameSite=Strict' })
        }
        throw notFound('Endpoint _auth')
      }

      // Semua route data di bawah ini butuh auth bila write (atau semua bila REQUIRE_AUTH)
      await checkAuth(h, method)
      const s = await store()
      const body = ['POST', 'PUT', 'PATCH', 'DELETE'].includes(method) ? parseBody(bodyText) : {}

      if (isApi && rest.length === 0) {
        if (method !== 'GET') throw new HttpError(405, 'METHOD_NOT_ALLOWED', 'GET /api untuk daftar collection')
        const collections = []
        for (const name of await s.listCollections()) {
          collections.push({ name, count: (await s.all(name)).length })
        }
        return json(200, { store: storeKind, collections, endpoints: { admin: '/admin', health: '/health', db: '/db' } })
      }

      if (isApi && head === '_stats') {
        if (rest.length !== 1 || method !== 'GET') throw new HttpError(405, 'METHOD_NOT_ALLOWED', 'Gunakan GET /api/_stats')
        await checkAuth(h, method, { adminOnly: true })
        const stats = {}
        let totalDocs = 0
        for (const name of await s.listCollections()) {
          stats[name] = (await s.all(name)).length; totalDocs += stats[name]
        }
        return json(200, { store: storeKind, collections: stats, totalCollections: Object.keys(stats).length, totalDocs, uptimeSeconds: Math.round((Date.now() - startedAt) / 1000) })
      }
      if (isApi && head === '_export') {
        if (rest.length !== 1 || method !== 'GET') throw new HttpError(405, 'METHOD_NOT_ALLOWED', 'Gunakan GET /api/_export')
        await checkAuth(h, method, { adminOnly: true })
        return json(200, await fullDb(s))
      }
      if (isApi && head === '_import') {
        if (rest.length !== 1 || method !== 'POST') throw new HttpError(405, 'METHOD_NOT_ALLOWED', 'Gunakan POST /api/_import')
        await checkAuth(h, method, { adminOnly: true })
        const payload = (isPlainObject(body) && 'data' in body) ? body.data : body
        const mode = (isPlainObject(body) && body.mode) ? body.mode : 'replace'
        // Mode yang tidak dikenal (mis. typo) TIDAK boleh diam-diam menjadi replace.
        if (mode !== 'replace' && mode !== 'merge') {
          throw new HttpError(400, 'INVALID_MODE', `mode harus "replace" atau "merge", bukan "${mode}"`)
        }
        const db = cleanDbObject(payload)
        if (mode === 'merge') {
          // Validasi semua dokumen dulu — tidak ada penulisan bila ada yang gagal.
          for (const [name, docs] of Object.entries(db)) {
            const seen = new Set()
            for (const doc of docs) {
              validateDoc(doc, schemas[name])
              if (doc.id != null) {
                if (seen.has(String(doc.id))) throw new HttpError(409, 'DUPLICATE_ID', `id "${doc.id}" duplikat dalam payload collection "${name}"`)
                seen.add(String(doc.id))
              }
            }
          }
          for (const [name, docs] of Object.entries(db)) {
            await s.createCollection(name)
            for (const doc of docs) await s.put(name, stamp({ ...doc, id: doc.id ?? nextId(await s.all(name)) }, true))
          }
        } else {
          await s.replaceAll(prepareReplaceDb(db))
        }
        return json(200, await fullDb(s))
      }
      if (isApi && head === '_collections') {
        await checkAuth(h, method, { adminOnly: true })
        if (method === 'GET' && rest.length === 1) {
          const out = []
          for (const name of await s.listCollections()) out.push({ name, count: (await s.all(name)).length })
          return json(200, { data: out })
        }
        if (method === 'POST' && rest.length === 1) {
          const name = assertCollectionName(body?.name || '')
          await s.createCollection(name)
          return json(201, { data: { name } })
        }
        if (method === 'DELETE' && rest.length === 2) {
          await s.dropCollection(assertCollectionName(rest[1]))
          return json(200, { deleted: rest[1] })
        }
        throw new HttpError(405, 'METHOD_NOT_ALLOWED', '_collections mendukung GET/POST/DELETE /:name')
      }
      if (isApi && head.startsWith('_')) throw notFound(`Endpoint ${head}`)

      // Collection CRUD (dengan atau tanpa prefix /api)
      if (rest.length === 1 || rest.length === 2) {
        return await collectionHandler(s, method, rest[0], rest[1], u, body)
      }
      throw notFound('Route')
    } catch (err) {
      if (err instanceof HttpError) {
        return json(err.status, { error: err.message, code: err.code })
      }
      console.error('[json-server] error:', err)
      // Di production detail error internal tidak dibocorkan ke klien
      return json(500, exposeErrors
        ? { error: 'Internal server error', code: 'INTERNAL_ERROR', message: String(err?.message || err) }
        : { error: 'Internal server error', code: 'INTERNAL_ERROR' })
    }
  }

  async function fullDb (s) {
    const out = {}
    for (const name of await s.listCollections()) out[name] = await s.all(name)
    return out
  }

  // Wrapper: header CORS + keamanan selalu hadir, termasuk pada respons
  // error, juga bila router dipakai langsung tanpa app wrapper.
  async function handle (args) {
    const result = await handleInner(args)
    const requestHeaders = normalizeHeaders(args.headers)
    const allowOrigin = corsOrigin === 'reflect' ? (requestHeaders.origin || '*') : corsOrigin
    const isHtml = (result.headers['content-type'] || '').includes('text/html')
    return {
      ...result,
      headers: {
        'x-content-type-options': 'nosniff',
        'x-frame-options': 'DENY',
        'referrer-policy': 'no-referrer',
        'cache-control': 'no-store',
        ...corsHeaders,
        'access-control-allow-origin': allowOrigin,
        ...(isHtml
          ? { 'content-security-policy': "default-src 'self'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src 'self' data:; base-uri 'none'; frame-ancestors 'none'; form-action 'self'" }
          : {}),
        ...result.headers
      }
    }
  }

  return { handle, corsHeaders }
}
