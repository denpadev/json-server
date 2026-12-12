// Test regresi untuk bug-bug tersembunyi yang ditemukan saat audit.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, rm } from 'node:fs/promises'
import { readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createApp, createRouter, createStore, MemoryStore, SqlStore, SupabaseStore } from '../src/index.js'

async function req (app, path, init = {}) {
  const res = await app.handleFetch(new Request('http://test' + path, init))
  const text = await res.text()
  let body = null
  try { body = text ? JSON.parse(text) : null } catch { body = text }
  return { status: res.status, headers: res.headers, body, text }
}
const j = (method, data) => ({
  method,
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(data)
})
const memApp = (opts = {}) => createApp({ store: 'memory', timestamps: false, ...opts })

test('DELETE batch benar-benar membaca body {ids}', async () => {
  const app = memApp()
  await req(app, '/api/items/batch', j('POST', { docs: [{ id: 1 }, { id: 2 }, { id: 3 }] }))
  const r = await req(app, '/api/items/batch', j('DELETE', { ids: [1, 3, 99] }))
  assert.equal(r.status, 200)
  assert.equal(r.body.deleted, 2)
  const list = await req(app, '/api/items')
  assert.deepEqual(list.body.data.map(d => d.id), [2])
})

test('batch & POST array atomik: gagal di tengah = tidak ada yang masuk', async () => {
  const app = memApp({
    schemas: { users: { fields: { age: { type: 'integer', min: 0 } } } }
  })
  // Dokumen kedua tidak valid → dokumen pertama tidak boleh ikut tersimpan
  let r = await req(app, '/api/users/batch', j('POST', { docs: [{ name: 'Ok' }, { name: 'Bad', age: -5 }] }))
  assert.equal(r.status, 400)
  r = await req(app, '/api/users')
  assert.equal(r.body.meta.total, 0)

  // Duplikat id di dalam payload yang sama
  r = await req(app, '/api/users', j('POST', [{ id: 1 }, { id: 1 }]))
  assert.equal(r.status, 409)
  r = await req(app, '/api/users')
  assert.equal(r.body.meta.total, 0)

  // PATCH batch: item kedua menunjuk id yang tidak ada → pertama tidak berubah
  await req(app, '/api/users', j('POST', { id: 1, name: 'Asli' }))
  r = await req(app, '/api/users/batch', j('PATCH', { docs: [{ id: 1, name: 'Baru' }, { id: 404, name: 'X' }] }))
  assert.equal(r.status, 404)
  r = await req(app, '/api/users/1')
  assert.equal(r.body.data.name, 'Asli')
})

test('import/replace: isi id kosong, tolak duplikat, validasi schema, mode typo ditolak', async () => {
  const app = memApp({
    schemas: { users: { required: ['name'] } }
  })
  await req(app, '/api/users', j('POST', { name: 'Lama' }))

  // id kosong diisi otomatis
  let r = await req(app, '/db', j('POST', { users: [{ name: 'TanpaId' }] }))
  assert.equal(r.status, 200)
  assert.equal(r.body.users[0].id, 1)

  // duplikat id dalam payload → DB tidak berubah
  r = await req(app, '/db', j('POST', { users: [{ id: 7, name: 'A' }, { id: 7, name: 'B' }] }))
  assert.equal(r.status, 409)
  r = await req(app, '/api/users/1')
  assert.equal(r.body.data.name, 'TanpaId')

  // melanggar schema → DB tidak berubah
  r = await req(app, '/api/_import', j('POST', { mode: 'replace', data: { users: [{ age: 3 }] } }))
  assert.equal(r.status, 400)
  r = await req(app, '/api/users/1')
  assert.equal(r.body.data.name, 'TanpaId')

  // typo mode TIDAK boleh menjadi replace yang menghapus DB
  r = await req(app, '/api/_import', j('POST', { mode: 'replce', data: { users: [{ name: 'Baru' }] } }))
  assert.equal(r.status, 400)
  assert.equal(r.body.code, 'INVALID_MODE')
  r = await req(app, '/api/users/1')
  assert.equal(r.body.data.name, 'TanpaId')
})

test('HEAD berperilaku seperti GET tanpa body', async () => {
  const app = memApp()
  await req(app, '/api/users', j('POST', { name: 'Head' }))
  const res = await app.handleFetch(new Request('http://test/api/users', { method: 'HEAD' }))
  assert.equal(res.status, 200)
  assert.equal(await res.text(), '')
  const health = await app.handleFetch(new Request('http://test/health', { method: 'HEAD' }))
  assert.equal(health.status, 200)
})

test('collection bernama db/admin/health tidak tertimpa route khusus', async () => {
  const app = memApp()
  let r = await req(app, '/api/db', j('POST', { name: 'ini collection db' }))
  assert.equal(r.status, 201) // bukan export seluruh DB
  r = await req(app, '/api/admin', j('POST', { name: 'ini collection admin' }))
  assert.equal(r.status, 201)
  r = await req(app, '/api/health')
  assert.equal(r.status, 200)
  assert.equal(r.body.meta.collection, 'health')
  // route khusus tetap berfungsi di path tanpa /api
  r = await req(app, '/db')
  assert.ok('db' in r.body && 'admin' in r.body)
  const admin = await app.handleFetch(new Request('http://test/admin'))
  assert.equal(admin.status, 200)
})

test('URL tidak valid → 400 (bukan crash), CORS hadir pada respons router langsung', async () => {
  const app = memApp()
  const bad = await app.router.handle({ method: 'GET', url: 'http://[invalid', headers: {}, bodyText: '' })
  assert.equal(bad.status, 400)
  assert.equal(JSON.parse(bad.body).code, 'INVALID_URL')
  assert.equal(bad.headers['access-control-allow-origin'], '*')

  const miss = await app.router.handle({ method: 'GET', url: 'http://x/api/nope/1', headers: {}, bodyText: '' })
  assert.equal(miss.headers['access-control-allow-origin'], '*') // juga pada error
})

test('modul edge tidak mengimpor node:* secara statis (Cloudflare Workers aman)', () => {
  const files = [
    'src/app.js', 'src/router.js', 'src/utils.js', 'src/admin.js',
    'src/store/index.js', 'src/store/memory.js', 'src/store/file.js',
    'src/store/sqlite.js', 'src/store/supabase.js', 'src/store/sql.js'
  ]
  for (const f of files) {
    const src = readFileSync(f, 'utf8')
    assert.ok(!/^import[\s\S]*?from\s+['"]node:/m.test(src), `${f} masih mengimpor node:* secara statis`)
    assert.ok(!/\bBuffer\b/.test(src), `${f} masih memakai Buffer`)
  }
})

test('worker.js bisa melayani request fetch (tanpa runtime Node)', async () => {
  const worker = (await import('../worker.js')).default
  let res = await worker.fetch(new Request('http://worker/api/things', j('POST', { name: 'Edge' })), {})
  assert.equal(res.status, 201)
  res = await worker.fetch(new Request('http://worker/api/things'), {})
  const body = await res.json()
  assert.equal(body.data[0].name, 'Edge')
})

test('STORE typo gagal keras, bukan diam-diam memakai file', async () => {
  assert.throws(() => createApp({ env: { STORE: 'supabse' } }), /tidak dikenal/)
  await assert.rejects(() => createStore('bogus-store'), /tidak dikenal/)
})

test('FileStore: antrian tulis pulih setelah satu kegagalan', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'jsonsrv-q-'))
  const file = join(dir, 'db.json')
  const store = await createStore('file', { file })
  await store.put('users', { id: 1, name: 'Pertama' })

  // Sabotase: ganti file dengan direktori agar rename gagal sekali
  await rm(file)
  await mkdir(file)
  await assert.rejects(() => store.put('users', { id: 2, name: 'Kedua' }), /Gagal menulis/)
  await rm(file, { recursive: true })

  // Penulisan berikutnya HARUS berhasil dan berisi semua data di memori
  await store.put('users', { id: 3, name: 'Ketiga' })
  const onDisk = JSON.parse(await readFile(file, 'utf8'))
  assert.deepEqual(onDisk.users.map(u => u.name), ['Pertama', 'Kedua', 'Ketiga'])
  await store.close()
})

test('dot-path pada filter & sort, filter berulang bersifat OR, limit=0', async () => {
  const app = memApp()
  await req(app, '/api/users/batch', j('POST', {
    docs: [
      { name: 'A', address: { city: 'Jakarta' } },
      { name: 'B', address: { city: 'Bandung' } },
      { name: 'C', address: { city: 'Jakarta' } }
    ]
  }))
  let r = await req(app, '/api/users?address.city=Jakarta&_sort=name&_order=desc')
  assert.deepEqual(r.body.data.map(d => d.name), ['C', 'A'])

  r = await req(app, '/api/users?address.city=Jakarta&address.city=Bandung')
  assert.equal(r.body.meta.total, 3) // OR, bukan mustahil

  r = await req(app, '/api/users?_limit=0')
  assert.equal(r.body.meta.total, 3)
  assert.equal(r.body.data.length, 0)
  assert.equal(r.body.meta.limit, 0)
})

test('id string "001" bisa diakses & diubah lewat URL', async () => {
  const app = memApp()
  await req(app, '/api/users', j('POST', { id: '001', name: 'Nol' }))
  let r = await req(app, '/api/users/001')
  assert.equal(r.status, 200)
  assert.equal(r.body.data.id, '001')
  r = await req(app, '/api/users/001', j('PATCH', { name: 'Nol2' }))
  assert.equal(r.body.data.id, '001')
  assert.equal(r.body.data.name, 'Nol2')
})

test('nextId tidak menghasilkan float untuk collection ber-id float', async () => {
  const app = memApp()
  await req(app, '/api/things', j('POST', [{ id: 1.5 }, { id: 2.5 }]))
  const r = await req(app, '/api/things', j('POST', {}))
  assert.equal(typeof r.body.data.id, 'string')
  assert.ok(r.body.data.id.length >= 32) // UUID, bukan 2.5/3.5
})

test('SqlStore menolak DATABASE_URL tanpa skema; Supabase meneruskan error non-404 & fallback tanpa created_at', async () => {
  assert.throws(() => new SqlStore({ url: 'localhost:3100' }), /tidak dikenali/)

  const failing = new SupabaseStore({
    url: 'https://x.supabase.co', key: 'k',
    fetchImpl: async () => Response.json({ message: 'bad key' }, { status: 401 })
  })
  await assert.rejects(() => failing.listCollections(), /401/)

  const noCreatedAt = new SupabaseStore({
    url: 'https://x.supabase.co', key: 'k',
    fetchImpl: async (url) => {
      const u = new URL(url)
      if (u.searchParams.has('order')) return Response.json({ message: 'no column' }, { status: 400 })
      return Response.json([{ id: '1', data: { id: 1, name: 'Fallback' } }])
    }
  })
  const docs = await noCreatedAt.all('users')
  assert.equal(docs[0].name, 'Fallback')
})

test('body melebihi batas ditolak 413 saat streaming (handleFetch)', async () => {
  const app = memApp({ maxBodyBytes: 10 })
  const r = await req(app, '/api/users', j('POST', { name: 'jauh melebihi sepuluh byte' }))
  assert.equal(r.status, 413)
})

test('method guard endpoint internal + upsert tetap bekerja', async () => {
  const app = memApp()
  let r = await req(app, '/api/_stats', j('POST', {}))
  assert.equal(r.status, 405)
  r = await req(app, '/api/_import')
  assert.equal(r.status, 405)

  await req(app, '/api/users', j('POST', { id: 1, name: 'Satu' }))
  r = await req(app, '/api/users?upsert=true', j('POST', { id: 1, name: 'Timpa' }))
  assert.equal(r.status, 201)
  r = await req(app, '/api/users/1')
  assert.equal(r.body.data.name, 'Timpa')
})

test('router mencoba ulang init store setelah gagal sesaat', async () => {
  let calls = 0
  const mem = new MemoryStore()
  const router = createRouter({
    getStore: async () => {
      calls++
      if (calls === 1) throw new Error('kegagalan sesaat')
      return mem
    },
    timestamps: false
  })
  const first = await router.handle({ method: 'GET', url: 'http://x/api/users', headers: {}, bodyText: '' })
  assert.equal(first.status, 500)
  const second = await router.handle({ method: 'GET', url: 'http://x/api/users', headers: {}, bodyText: '' })
  assert.equal(second.status, 200)
})

test('listen() menolak dengan jelas bila port sudah dipakai', async () => {
  const app = memApp()
  const server = await app.listen(0, '127.0.0.1')
  const port = server.address().port
  await assert.rejects(() => memApp().listen(port, '127.0.0.1'), /EADDRINUSE/)
  await new Promise(resolve => server.close(resolve))
})

test('filter pada field array dan nilai null', async () => {
  const app = memApp()
  await req(app, '/api/posts/batch', j('POST', {
    docs: [
      { title: 'A', tags: ['node', 'web'], subtitle: null },
      { title: 'B', tags: ['php'], subtitle: 'halo' }
    ]
  }))
  let r = await req(app, '/api/posts?tags_in=node,php')
  assert.equal(r.body.meta.total, 2)
  r = await req(app, '/api/posts?tags=node')
  assert.deepEqual(r.body.data.map(d => d.title), ['A'])
  r = await req(app, '/api/posts?subtitle=null')
  assert.deepEqual(r.body.data.map(d => d.title), ['A'])
  r = await req(app, '/api/posts?tags_ne=node')
  assert.deepEqual(r.body.data.map(d => d.title), ['B'])
})

test('replaceAll adapter menolak dokumen tanpa id tanpa merusak data lama', async () => {
  const store = new MemoryStore()
  await store.put('users', { id: 1, name: 'Aman' })
  await assert.rejects(() => store.replaceAll({ users: [{ name: 'TanpaId' }] }), /wajib memiliki/)
  assert.equal((await store.all('users'))[0].name, 'Aman')
})

test('Supabase replaceAll: tabel tujuan hilang → gagal sebelum menghapus apa pun', async () => {
  const tables = new Map()
  const fetchImpl = async (url, init = {}) => {
    const u = new URL(url)
    const table = decodeURIComponent(u.pathname.split('/').pop())
    if (!tables.has(table)) {
      if (table === '_jsonserver_collections') tables.set(table, new Map())
      else return Response.json({ message: 'table missing' }, { status: 404 })
    }
    const rows = tables.get(table)
    const method = init.method || 'GET'
    if (method === 'POST') {
      const body = JSON.parse(init.body)
      if (body.id) rows.set(body.id, { id: body.id, data: body.data })
      else if (body.name) rows.set(body.name, { name: body.name })
      return Response.json([])
    }
    if (method === 'DELETE') return new Response(null, { status: 204 })
    return Response.json([...rows.values()])
  }
  const store = new SupabaseStore({ url: 'https://x.supabase.co', key: 'k', fetchImpl })
  await store.init()
  tables.set('users', new Map()) // tabel users sudah ada di "database"
  await store.put('users', { id: 1, name: 'TetapAda' })
  await assert.rejects(() => store.replaceAll({ kol_baru: [{ id: 1 }] }), /404|belum ada/i)
  const docs = await store.all('users')
  assert.equal(docs[0].name, 'TetapAda')
})
