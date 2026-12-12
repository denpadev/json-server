import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createApp, createStore } from '../src/index.js'

async function req (app, path, init = {}) {
  const res = await app.handleFetch(new Request('http://test' + path, init))
  const text = await res.text()
  let body = null
  try { body = text ? JSON.parse(text) : null } catch { body = text }
  return { status: res.status, headers: res.headers, body, text }
}
const jsonInit = (method, data) => ({
  method,
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(data)
})
const memoryApp = (opts = {}) =>
  createApp({ store: 'memory', timestamps: false, ...opts })

test('CRUD lengkap + query (filter, search, sort, pagination)', async () => {
  const app = memoryApp()

  let r = await req(app, '/api/users', jsonInit('POST', { name: 'Andi', age: 30, role: 'admin' }))
  assert.equal(r.status, 201); assert.equal(r.body.data.id, 1)
  await req(app, '/api/users', jsonInit('POST', { name: 'Budi', age: 25, role: 'editor' }))
  await req(app, '/api/users', jsonInit('POST', { name: 'Citra', age: 41, role: 'editor' }))
  await req(app, '/api/users', jsonInit('POST', { name: 'Andini', age: 19, role: 'viewer' }))

  r = await req(app, '/api/users/2')
  assert.equal(r.body.data.name, 'Budi')

  r = await req(app, '/api/users?role=editor&_sort=age&_order=desc&_page=1&_limit=1')
  assert.equal(r.body.meta.total, 2)
  assert.equal(r.body.data[0].name, 'Citra')
  assert.equal(r.headers.get('x-total-count'), '2')

  r = await req(app, '/api/users?age_gte=30&age_lt=41')
  assert.deepEqual(r.body.data.map(d => d.name), ['Andi'])

  r = await req(app, '/api/users?_search=andi')
  assert.equal(r.body.meta.total, 2) // Andi + Andini

  r = await req(app, '/api/users', jsonInit('PATCH', {}))
  assert.equal(r.status, 405)

  r = await req(app, '/api/users/1', jsonInit('PATCH', { age: 31 }))
  assert.equal(r.body.data.age, 31); assert.equal(r.body.data.name, 'Andi')

  r = await req(app, '/api/users/1', jsonInit('PUT', { name: 'Andi Baru' }))
  assert.deepEqual(r.body.data, { id: 1, name: 'Andi Baru' }) // PUT = replace penuh

  r = await req(app, '/api/users/99')
  assert.equal(r.status, 404)

  r = await req(app, '/api/users/1', { method: 'DELETE' })
  assert.equal(r.body.deleted, true)
  r = await req(app, '/api/users/1')
  assert.equal(r.status, 404)
})

test('batch, duplikat id, collections admin, export/import, legacy', async () => {
  const app = memoryApp()

  let r = await req(app, '/api/items/batch', jsonInit('POST', { docs: [{ id: 'a', v: 1 }, { id: 'b', v: 2 }] }))
  assert.equal(r.status, 201); assert.equal(r.body.data.length, 2)

  r = await req(app, '/api/items', jsonInit('POST', { id: 'a', v: 9 }))
  assert.equal(r.status, 409)

  r = await req(app, '/api/items/batch', jsonInit('PATCH', { docs: [{ id: 'a', v: 10 }] }))
  assert.equal(r.body.data[0].v, 10)

  r = await req(app, '/api/_collections', jsonInit('POST', { name: 'tags' }))
  assert.equal(r.status, 201)

  r = await req(app, '/api')
  assert.ok(r.body.collections.some(c => c.name === 'items'))

  r = await req(app, '/db')
  assert.ok(Array.isArray(r.body.items))

  r = await req(app, '/api/_import', jsonInit('POST', { mode: 'replace', data: { only: [{ id: 1 }] } }))
  r = await req(app, '/db')
  assert.deepEqual(Object.keys(r.body), ['only'])

  // alias tanpa /api (kompatibel json-server lama)
  r = await req(app, '/only', jsonInit('POST', { name: 'legacy' }))
  assert.equal(r.status, 201)
  r = await req(app, '/only?bare=1')
  assert.ok(Array.isArray(r.body))

  // legacy POST / mengganti seluruh DB
  r = await req(app, '/', jsonInit('POST', { fresh: [{ id: 1 }] }))
  assert.equal(r.status, 200)

  r = await req(app, '/api/_collections/fresh', { method: 'DELETE' })
  assert.equal(r.status, 200)
  r = await req(app, '/api/fresh')
  assert.equal(r.body.meta.total, 0)
})

test('validasi schema ala Mongoose + timestamps + auth', async () => {
  const app = memoryApp({
    schemas: {
      users: {
        required: ['email'],
        fields: {
          name: { type: 'string', required: true },
          age: { type: 'integer', min: 0, max: 150 },
          role: { type: 'string', enum: ['admin', 'editor'] }
        }
      }
    }
  })
  let r = await req(app, '/api/users', jsonInit('POST', { age: -1, role: 'root' }))
  assert.equal(r.status, 400); assert.equal(r.body.code, 'VALIDATION_ERROR')
  r = await req(app, '/api/users', jsonInit('POST', { name: 'A', email: 'a@x.id', age: 20, role: 'admin' }))
  assert.equal(r.status, 201)

  const app2 = memoryApp({ authKey: 'rahasia', timestamps: true })
  r = await req(app2, '/api/x', jsonInit('POST', { a: 1 }))
  assert.equal(r.status, 401)
  r = await req(app2, '/api/x', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': 'rahasia' },
    body: JSON.stringify({ a: 1 })
  })
  assert.equal(r.status, 201)
  assert.ok(r.body.data.createdAt) // timestamps aktif default di app2? (memoryApp set false kecuali override)
})

test('timestamps default aktif (createdAt/updatedAt)', async () => {
  const app = createApp({ store: 'memory' })
  const r = await req(app, '/api/t', jsonInit('POST', { a: 1 }))
  assert.ok(r.body.data.createdAt && r.body.data.updatedAt)
})

test('store file persisten antar restart', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'jsonsrv-'))
  const file = join(dir, 'db.json')
  let store = await createStore('file', { file })
  let app = createApp({ store, timestamps: false })
  await req(app, '/api/users', jsonInit('POST', { name: 'Persist' }))
  const onDisk = JSON.parse(await readFile(file, 'utf8'))
  assert.equal(onDisk.users[0].name, 'Persist')

  store = await createStore('file', { file }) // "restart"
  app = createApp({ store, timestamps: false })
  const r = await req(app, '/api/users/1')
  assert.equal(r.body.data.name, 'Persist')
})

test('store sqlite persisten (node:sqlite)', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'jsonsrv-sqlite-'))
  const file = join(dir, 'db.sqlite')
  let store
  try {
    store = await createStore('sqlite', { sqliteFile: file })
  } catch (err) {
    if (err.code === 'SQLITE_UNAVAILABLE') return t.skip('node:sqlite butuh Node >= 22.5')
    throw err
  }
  let app = createApp({ store, timestamps: false })
  await req(app, '/api/users', jsonInit('POST', { name: 'Sqlite' }))
  await store.close()

  store = await createStore('sqlite', { sqliteFile: file })
  app = createApp({ store, timestamps: false })
  const r = await req(app, '/api/users')
  assert.equal(r.body.data[0].name, 'Sqlite')
  await store.close()
})

test('store supabase via fetch tiruan (PostgREST)', async () => {
  const tables = new Map()
  const fetchImpl = async (url, init = {}) => {
    const u = new URL(url)
    const table = decodeURIComponent(u.pathname.split('/').pop())
    assert.equal(init.headers.apikey, 'test-key')
    if (!tables.has(table)) tables.set(table, new Map())
    const rows = tables.get(table)
    const method = init.method || 'GET'
    if (method === 'POST') {
      const body = JSON.parse(init.body)
      rows.set(body.id, { id: body.id, data: body.data })
      return Response.json([{ id: body.id, data: body.data }])
    }
    if (method === 'DELETE') {
      const id = u.searchParams.get('id')?.split('.').pop()
      if (id === '__none__') rows.clear(); else rows.delete(id)
      return new Response(null, { status: 204 })
    }
    const id = u.searchParams.get('id')?.split('.').pop()
    const list = id ? [rows.get(id)].filter(Boolean) : [...rows.values()]
    return Response.json(list)
  }
  const { SupabaseStore } = await import('../src/index.js')
  const store = new SupabaseStore({ url: 'https://example.supabase.co', key: 'test-key', fetchImpl })
  await store.init()
  const app = createApp({ store, timestamps: false })
  let r = await req(app, '/api/users', jsonInit('POST', { name: 'Supa' }))
  assert.equal(r.status, 201)
  r = await req(app, '/api/users')
  assert.equal(r.body.data[0].name, 'Supa')
  r = await req(app, '/api/users/1', { method: 'DELETE' })
  assert.equal(r.status, 200)
})

test('store sql mode HTTP bridge via fetch tiruan', async () => {
  const db = new Map()
  const fetchImpl = async (url, init) => {
    const { op, collection, id, doc } = JSON.parse(init.body)
    db[collection] ??= new Map()
    const rows = db[collection]
    if (op === 'put') { rows.set(String(doc.id), doc); return Response.json({ data: doc }) }
    if (op === 'all') return Response.json({ data: [...rows.values()] })
    if (op === 'get') return Response.json({ data: rows.get(String(id)) || null })
    if (op === 'remove') { const d = rows.get(String(id)) || null; rows.delete(String(id)); return Response.json({ data: d }) }
    if (op === 'collections') return Response.json({ collections: Object.keys(db) })
    if (op === 'createCollection') { db[collection] ??= new Map(); return Response.json({ ok: true }) }
    if (op === 'clear') { const n = rows.size; rows.clear(); return Response.json({ count: n }) }
    return Response.json({})
  }
  const { SqlStore } = await import('../src/index.js')
  const store = new SqlStore({ url: 'https://bridge.example.com', fetchImpl })
  await store.init()
  const app = createApp({ store, timestamps: false })
  let r = await req(app, '/api/things', jsonInit('POST', { name: 'Bridge' }))
  assert.equal(r.status, 201)
  r = await req(app, '/api/things')
  assert.equal(r.body.data[0].name, 'Bridge')
})

test('health, dashboard & halaman root', async () => {
  const app = memoryApp()
  let r = await req(app, '/health')
  assert.equal(r.body.status, 'ok')
  r = await req(app, '/admin')
  assert.ok(r.text.includes('<title>Admin'))
  assert.ok(r.text.includes('/api/_collections'))
  r = await req(app, '/', { headers: { accept: 'application/json' } })
  assert.deepEqual(r.body, {})
})
