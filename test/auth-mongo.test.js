import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  createApp, hashPassword, verifyPassword, signToken, MongoStore, MemoryStore
} from '../src/index.js'

async function req (app, path, init = {}) {
  const res = await app.handleFetch(new Request('http://test' + path, init))
  const text = await res.text()
  let body = null
  try { body = text ? JSON.parse(text) : null } catch { body = text }
  return { status: res.status, headers: res.headers, body, text }
}
const j = (method, data, headers = {}) => ({
  method,
  headers: { 'content-type': 'application/json', ...headers },
  body: JSON.stringify(data)
})

async function adminApp (opts = {}) {
  const hash = await hashPassword('rahasia-admin', 1000) // iterasi kecil untuk test
  const app = createApp({
    store: 'memory',
    timestamps: false,
    adminUser: 'denpadev',
    adminPasswordHash: hash,
    authSecret: 'test-secret-yang-panjang',
    ...opts
  })
  return { app, hash }
}

test('hashPassword + verifyPassword (pbkdf2, sha256, plaintext, rusak)', async () => {
  const hash = await hashPassword('sandi123', 1000)
  assert.match(hash, /^pbkdf2\$1000\$[A-Za-z0-9_-]+\$[A-Za-z0-9_-]+$/)
  assert.equal(await verifyPassword('sandi123', hash), true)
  assert.equal(await verifyPassword('salah', hash), false)
  assert.equal(await verifyPassword('sandi123', hash.replace(/.$/, 'x')), false)
  assert.equal(await verifyPassword('sandi123', 'bukan-format-valid'), false)
})

test('login admin: gagal 401, berhasil dapat token + cookie httpOnly, token bisa menulis', async () => {
  const { app } = await adminApp()
  let r = await req(app, '/api/_auth/login', j('POST', { username: 'denpadev', password: 'salah' }))
  assert.equal(r.status, 401)
  assert.equal(r.body.code, 'INVALID_CREDENTIALS')

  r = await req(app, '/api/_auth/login', j('POST', { username: 'denpadev', password: 'rahasia-admin' }))
  assert.equal(r.status, 200)
  assert.equal(r.body.user.username, 'denpadev')
  assert.equal(r.body.user.role, 'admin')
  const token = r.body.token
  assert.equal(token.split('.').length, 3)
  assert.match(r.headers.get('set-cookie') || '', /HttpOnly/)
  assert.match(r.headers.get('set-cookie') || '', /SameSite=Strict/)

  // Baca publik tetap terbuka, tulis wajib admin
  r = await req(app, '/api/users', j('POST', { name: 'TanpaLogin' }))
  assert.equal(r.status, 401)
  r = await req(app, '/api/users', j('POST', { name: 'PakaiToken' }, { authorization: 'Bearer ' + token }))
  assert.equal(r.status, 201)
  r = await req(app, '/api/users', j('POST', { name: 'PakaiCookie' }, { cookie: 'js_admin_token=' + token }))
  assert.equal(r.status, 201)

  // Token rusak / kedaluwarsa ditolak
  const tampered = token.slice(0, -1) + (token.endsWith('a') ? 'b' : 'a')
  r = await req(app, '/api/users', j('POST', { name: 'X' }, { authorization: 'Bearer ' + tampered }))
  assert.equal(r.status, 401)
  const expired = await signToken(
    { sub: 'denpadev', role: 'admin', iat: 1000, exp: 2000 }, 'test-secret-yang-panjang')
  r = await req(app, '/api/users', j('POST', { name: 'X' }, { authorization: 'Bearer ' + expired }))
  assert.equal(r.status, 401)

  // /me
  r = await req(app, '/api/_auth/me')
  assert.equal(r.status, 401)
  r = await req(app, '/api/_auth/me', { headers: { authorization: 'Bearer ' + token } })
  assert.equal(r.body.user.username, 'denpadev')
  assert.equal(r.body.user.role, 'admin')
})

test('endpoint sensitif khusus admin: export & daftar collection', async () => {
  const { app } = await adminApp()
  await req(app, '/api/users', j('POST', { name: 'Rahasia' })) // 401, belum ada data
  let r = await req(app, '/db')
  assert.equal(r.status, 401) // export penuh wajib admin
  r = await req(app, '/api/_export')
  assert.equal(r.status, 401)
  r = await req(app, '/api/_collections')
  assert.equal(r.status, 401)
  r = await req(app, '/api/users') // baca collection biasa tetap publik
  assert.equal(r.status, 200)
})

test('login di-rate-limit: 5x gagal → 429', async () => {
  const { app } = await adminApp()
  for (let i = 0; i < 5; i++) {
    const r = await req(app, '/api/_auth/login', j('POST', { username: 'denpadev', password: 'salah' + i }))
    assert.equal(r.status, 401)
  }
  const r = await req(app, '/api/_auth/login', j('POST', { username: 'denpadev', password: 'rahasia-admin' }))
  assert.equal(r.status, 429)
  assert.equal(r.body.code, 'RATE_LIMITED')
})

test('REQUIRE_AUTH: semua baca wajib login; mode terbuka tanpa kredensial', async () => {
  const { app } = await adminApp({ requireAuth: true })
  let r = await req(app, '/api/users')
  assert.equal(r.status, 401)
  const login = await req(app, '/api/_auth/login', j('POST', { username: 'denpadev', password: 'rahasia-admin' }))
  r = await req(app, '/api/users', { headers: { authorization: 'Bearer ' + login.body.token } })
  assert.equal(r.status, 200)

  const open = createApp({ store: 'memory' })
  r = await req(open, '/api/_auth/me')
  assert.equal(r.body.mode, 'open')
  r = await req(open, '/api/_auth/login', j('POST', { username: 'x', password: 'y' }))
  assert.equal(r.status, 503) // login tidak dikonfigurasi di mode terbuka
})

test('API key master lama tetap berfungsi sebagai admin', async () => {
  const app = createApp({ store: 'memory', timestamps: false, authKey: 'master-key' })
  const r = await req(app, '/api/users', j('POST', { name: 'Master' }, { 'x-api-key': 'master-key' }))
  assert.equal(r.status, 201)
})

test('security headers hadir (API & dashboard), production menyembunyikan detail error', async () => {
  const app = createApp({ store: 'memory' })
  let res = await app.handleFetch(new Request('http://test/api/users'))
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff')
  assert.equal(res.headers.get('x-frame-options'), 'DENY')
  assert.equal(res.headers.get('referrer-policy'), 'no-referrer')
  assert.equal(res.headers.get('cache-control'), 'no-store')

  res = await app.handleFetch(new Request('http://test/admin'))
  const csp = res.headers.get('content-security-policy') || ''
  assert.match(csp, /frame-ancestors 'none'/)
  assert.match(csp, /base-uri 'none'/)

  const badStore = new MemoryStore()
  badStore.all = async () => { throw new Error('path rahasia /internal/db.sqlite') }
  const prod = createApp({ store: badStore, env: { STORE: 'memory', NODE_ENV: 'production' } })
  const r = await req(prod, '/api/users')
  assert.equal(r.status, 500)
  assert.ok(!JSON.stringify(r.body).includes('rahasia'))
})

test('prototype pollution & nama collection berbahaya ditolak', async () => {
  const app = createApp({ store: 'memory', timestamps: false })
  const payload = '{"__proto__":{"polluted":"yes"},"name":"uji"}'
  const res = await app.handleFetch(new Request('http://test/api/users', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: payload
  }))
  assert.equal(res.status, 201)
  assert.equal({}.polluted, undefined)
  assert.equal(Object.prototype.polluted, undefined)

  for (const name of ['constructor', 'prototype', '__proto__']) {
    const r = await req(app, '/api/_collections', j('POST', { name }))
    assert.equal(r.status, 400, name)
  }
})

test('src/auth.js bebas impor node:* statis (edge-safe)', () => {
  const src = readFileSync('src/auth.js', 'utf8')
  assert.ok(!/^import[\s\S]*?from\s+['"]node:/m.test(src))
  assert.ok(!/\bBuffer\b/.test(src))
})

// ---------- MongoDB dengan fake Db (tanpa server Mongo sungguhan) ----------

class FakeObjectId {
  constructor (hex) { this.hex = hex }
  toString () { return this.hex }
}

function makeFakeDb () {
  const cols = new Map()
  const keyOf = (v) => v instanceof FakeObjectId ? 'oid:' + v.hex : typeof v + ':' + String(v)
  const makeCol = (name) => {
    const docs = new Map()
    const cloneDoc = (d) => {
      const c = structuredClone(d)
      if (d._id instanceof FakeObjectId) c._id = new FakeObjectId(d._id.hex)
      return c
    }
    return {
      docs,
      find: () => ({ toArray: async () => [...docs.values()].map(d => cloneDoc(d)) }),
      findOne: async ({ _id }) => docs.get(keyOf(_id)) || null,
      insertOne: async (doc) => {
        const k = keyOf(doc._id)
        if (docs.has(k)) { const e = new Error('duplicate'); e.code = 11000; throw e }
        docs.set(k, cloneDoc(doc))
        return { insertedId: doc._id }
      },
      insertMany: async (list) => { for (const d of list) docs.set(keyOf(d._id), cloneDoc(d)); return { insertedCount: list.length } },
      replaceOne: async ({ _id }, doc) => { docs.set(keyOf(_id), cloneDoc(doc)); return { modifiedCount: 1 } },
      deleteOne: async ({ _id }) => ({ deletedCount: docs.delete(keyOf(_id)) ? 1 : 0 }),
      deleteMany: async () => { const n = docs.size; docs.clear(); return { deletedCount: n } },
      drop: async () => { docs.clear(); cols.delete(name) }
    }
  }
  return {
    cols,
    collection: (name) => { if (!cols.has(name)) cols.set(name, makeCol(name)); return cols.get(name) },
    createCollection: async (name) => { if (!cols.has(name)) cols.set(name, makeCol(name)); return cols.get(name) },
    listCollections: () => ({ toArray: async () => [...cols.keys()].map(name => ({ name })) })
  }
}

test('MongoStore: CRUD, varian id, ObjectId, duplikat, replaceAll', async () => {
  const db = makeFakeDb()
  const store = new MongoStore({ db, ObjectId: FakeObjectId })
  await store.init()

  await store.put('users', { id: 1, name: 'Mongo' })
  assert.equal((await store.get('users', 1)).name, 'Mongo')
  assert.equal((await store.get('users', '1')).name, 'Mongo') // varian string→angka

  const hex = '0123456789abcdef01234567'
  await store.insert('users', { id: hex, name: 'Hex' })
  const rawHex = db.collection('users').docs.get('oid:' + hex)
  assert.ok(rawHex._id instanceof FakeObjectId) // tersimpan sebagai ObjectId asli
  assert.equal((await store.get('users', hex)).id, hex)

  await assert.rejects(() => store.insert('users', { id: 1 }), /sudah ada/)

  const removed = await store.remove('users', 1)
  assert.equal(removed.name, 'Mongo')
  assert.equal(await store.get('users', 1), null)

  await store.replaceAll({ posts: [{ id: 'p1', title: 'Halo' }] })
  assert.deepEqual(await store.listCollections(), ['posts'])
  assert.equal((await store.all('posts'))[0].title, 'Halo')

  assert.equal(await store.clear('posts'), 1)
  await store.dropCollection('posts')
  assert.deepEqual(await store.listCollections(), [])
})

test('MongoStore lewat HTTP API (createApp)', async () => {
  const store = new MongoStore({ db: makeFakeDb(), ObjectId: FakeObjectId })
  await store.init()
  const app = createApp({ store, timestamps: false })
  let r = await req(app, '/api/users', j('POST', { name: 'ViaAPI', age: 20 }))
  assert.equal(r.status, 201)
  const id = r.body.data.id
  r = await req(app, '/api/users/' + id, j('PATCH', { age: 21 }))
  assert.equal(r.body.data.age, 21)
  r = await req(app, '/api/users/' + id, { method: 'DELETE' })
  assert.equal(r.body.deleted, true)
})

test('MongoStore tanpa driver & tanpa url gagal dengan pesan jelas', async () => {
  const store = new MongoStore({})
  await assert.rejects(() => store.init(), /MONGODB_URL/)
  const withUrl = new MongoStore({ url: 'mongodb://localhost:27017/db' })
  // Di mesin test driver mongodb tidak terpasang → pesan install yang jelas.
  // Bila driver ternyata terpasang, init akan mencoba connect dan gagal lain;
  // terima salah satu dari keduanya, yang penting bukan sukses diam-diam.
  await assert.rejects(() => withUrl.init())
})
