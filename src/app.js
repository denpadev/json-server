// App factory: menghubungkan store + router ke dua rasa runtime —
//  1. Node HTTP  (app.handler untuk http.createServer / Vercel, app.listen untuk lokal)
//  2. Web Standard (app.handleFetch — Cloudflare Workers, Deno, Bun, edge runtime)
// File ini sengaja TIDAK mengimpor node:* secara statis di top-level, supaya
// aman dimuat di edge runtime; node:http hanya di-import dinamis oleh listen().
import { createRouter } from './router.js'
import { buildStore, resolveStoreConfig } from './store/index.js'

const utf8Decoder = new TextDecoder()
const utf8Encoder = new TextEncoder()

/** Baca body Web Stream dengan batas keras: berhenti menampung begitu limit lewat. */
async function readLimited (request, limit) {
  if (!request.body || typeof request.body.getReader !== 'function') {
    const text = await request.text().catch(() => '')
    return { text, tooLarge: utf8Encoder.encode(text).length > limit }
  }
  const reader = request.body.getReader()
  let text = ''
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > limit) {
      try { await reader.cancel() } catch { /* abaikan */ }
      return { text: '', tooLarge: true }
    }
    text += utf8Decoder.decode(value, { stream: true })
  }
  text += utf8Decoder.decode()
  return { text, tooLarge: false }
}

export function createApp (options = {}) {
  const env = options.env ?? process.env
  const config = resolveStoreConfig(env)
  const storeType = options.storeType || config.type
  const storeConfig = options.storeConfig || {}
  const maxBodyBytes = options.maxBodyBytes ?? (parseInt(env.MAX_BODY_BYTES || '', 10) || 1_000_000)

  // Store bisa berupa: instance jadi, Promise<store>, nama string, atau config object.
  // Inisialisasi dilakukan lazy & sekali agar createApp tetap sinkron
  // (dipakai juga di Vercel/Workers). Kegagalan TIDAK di-cache: request
  // berikutnya mencoba init lagi.
  let storeInstance = null
  let initPromise = null
  const initStore = async () => {
    if (storeInstance) return storeInstance
    if (!initPromise) {
      initPromise = (async () => {
        const input = options.store
        if (input && typeof input.then === 'function') {
          storeInstance = await input
        } else if (input && typeof input === 'object' && typeof input.all === 'function') {
          storeInstance = input
        } else if (typeof input === 'string' || (input && typeof input === 'object' && input.type)) {
          const { createStore } = await import('./store/index.js')
          storeInstance = await createStore(input, storeConfig, env)
        } else {
          storeInstance = buildStore({ ...config, ...storeConfig })
          await storeInstance.init()
        }
        return storeInstance
      })().catch(err => { initPromise = null; throw err })
    }
    return initPromise
  }

  const authKeyValue = options.authKey ?? (env.API_KEY || env.ADMIN_KEY || '')
  const adminPasswordHash = options.adminPasswordHash ?? (env.ADMIN_PASSWORD_HASH || env.ADMIN_PASSWORD || '')
  // Bila kredensial admin dikonfigurasi tetapi CORS_ORIGIN belum diset,
  // origin request dipantulkan apa adanya (reflect) alih-alih wildcard '*'.
  const corsOrigin = options.corsOrigin ?? env.CORS_ORIGIN ??
    ((authKeyValue || adminPasswordHash) ? 'reflect' : '*')

  const router = createRouter({
    getStore: initStore,
    storeKind: storeType,
    schemas: options.schemas || {},
    authKey: authKeyValue,
    adminUser: options.adminUser ?? (env.ADMIN_USER || 'admin'),
    adminPasswordHash,
    authSecret: options.authSecret ?? (env.AUTH_SECRET || ''),
    tokenTtlSeconds: options.tokenTtlSeconds ?? (parseInt(env.AUTH_TTL_SECONDS || '', 10) || 86_400),
    exposeErrors: options.exposeErrors ?? (env.NODE_ENV !== 'production'),
    requireAuth: (options.requireAuth ?? (env.REQUIRE_AUTH === '1' || env.REQUIRE_AUTH === 'true')),
    timestamps: options.timestamps ?? (env.TIMESTAMPS !== 'false'),
    corsOrigin,
    maxBodyBytes
  })

  async function handleFetch (request) {
    const isHead = request.method.toUpperCase() === 'HEAD'
    let bodyText = ''
    if (!['GET', 'HEAD'].includes(request.method.toUpperCase())) {
      const read = await readLimited(request, maxBodyBytes)
      if (read.tooLarge) {
        return Response.json(
          { error: `Body melebihi batas ${maxBodyBytes} byte`, code: 'PAYLOAD_TOO_LARGE' },
          { status: 413, headers: router.corsHeaders }
        )
      }
      bodyText = read.text
    }
    const result = await router.handle({ method: request.method, url: new URL(request.url), headers: request.headers, bodyText })
    return new Response(isHead ? null : (result.body || null), { status: result.status, headers: result.headers })
  }

  // Handler klasik Node (req, res) — dipakai Vercel & server lokal.
  // Body ditampung dengan batas keras: chunk setelah limit dibuang (tetap
  // di-drain agar koneksi bersih), tidak pernah menumpuk di memori.
  function handler (req, res) {
    const isHead = req.method?.toUpperCase() === 'HEAD'
    const decoder = new TextDecoder()
    let bodyText = ''
    let size = 0
    let tooLarge = false
    req.on('data', chunk => {
      if (tooLarge) return
      size += chunk.length
      if (size > maxBodyBytes) { tooLarge = true; bodyText = ''; return }
      bodyText += decoder.decode(chunk, { stream: true })
    })
    req.on('end', async () => {
      try {
        if (tooLarge) {
          res.writeHead(413, { 'content-type': 'application/json', ...router.corsHeaders })
          res.end(JSON.stringify({ error: `Body melebihi batas ${maxBodyBytes} byte`, code: 'PAYLOAD_TOO_LARGE' }))
          return
        }
        const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`)
        bodyText += decoder.decode()
        const result = await router.handle({ method: req.method, url, headers: req.headers, bodyText })
        res.writeHead(result.status, result.headers)
        res.end(isHead ? '' : (result.body || ''))
      } catch (err) {
        console.error('[json-server] handler error:', err)
        if (!res.headersSent) res.writeHead(500, { 'content-type': 'application/json', ...router.corsHeaders })
        if (!res.writableEnded) res.end(JSON.stringify({ error: 'Internal server error', code: 'INTERNAL_ERROR' }))
      }
    })
    req.on('error', () => {
      if (!res.headersSent && !res.destroyed) res.writeHead(400, { 'content-type': 'application/json', ...router.corsHeaders })
      if (!res.writableEnded && !res.destroyed) res.end(JSON.stringify({ error: 'Request error', code: 'BAD_REQUEST' }))
    })
  }

  async function listen (port = Number(env.PORT) || 3000, host = env.HOST || '0.0.0.0') {
    const { createServer } = await import('node:http')
    const server = createServer(handler)
    return new Promise((resolve, reject) => {
      const onError = (err) => reject(err)
      server.once('error', onError)
      server.listen(port, host, () => {
        server.removeListener('error', onError)
        resolve(server)
      })
    })
  }

  return { handleFetch, handler, listen, router, storeType, ready: initStore }
}
