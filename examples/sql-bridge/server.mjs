// Contoh bridge: json-server (STORE=sql, DATABASE_URL=http://localhost:3100)
//   -> POST {op, collection, id, doc} -> MySQL/MariaDB (yang dikelola phpMyAdmin).
//
// Jalankan:
//   cd examples/sql-bridge && npm install
//   MYSQL_URL=mysql://root:password@localhost:3306/namadatabase node server.mjs
// lalu di folder utama:  STORE=sql DATABASE_URL=http://localhost:3100 npm start
//
// Tabel dibuat otomatis per collection: id VARCHAR PK, data JSON, timestamps.
// Kamu bisa membuka tabel-tabel itu dari phpMyAdmin seperti biasa.
import { createServer } from 'node:http'
import mysql from 'mysql2/promise'

const URL_DB = process.env.MYSQL_URL || process.env.DATABASE_URL
if (!URL_DB) { console.error('Set MYSQL_URL dulu'); process.exit(1) }
const KEY = process.env.BRIDGE_KEY || ''
const pool = mysql.createPool(URL_DB)

const q = (id) => '`' + String(id).replace(/`/g, '``') + '`'
const assertCol = (name) => {
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(name || '') || String(name).startsWith('_')) {
    const e = new Error('Nama collection tidak valid'); e.status = 400; throw e
  }
}
async function ensure (col) {
  assertCol(col)
  await pool.execute(`CREATE TABLE IF NOT EXISTS ${q(col)} (
    id VARCHAR(191) PRIMARY KEY, data JSON NOT NULL,
    created_at TIMESTAMP(6) DEFAULT CURRENT_TIMESTAMP(6),
    updated_at TIMESTAMP(6) DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6)`)
  await pool.execute('CREATE TABLE IF NOT EXISTS _jsonserver_collections (name VARCHAR(64) PRIMARY KEY)')
  await pool.execute('INSERT IGNORE INTO _jsonserver_collections(name) VALUES (?)', [col])
}

async function handle (op, body) {
  const col = body.collection
  switch (op) {
    case 'collections': {
      await pool.execute('CREATE TABLE IF NOT EXISTS _jsonserver_collections (name VARCHAR(64) PRIMARY KEY)')
      const [rows] = await pool.execute('SELECT name FROM _jsonserver_collections ORDER BY name')
      return { collections: rows.map(r => r.name) }
    }
    case 'createCollection': await ensure(col); return { ok: true }
    case 'dropCollection':
      await pool.execute(`DROP TABLE IF EXISTS ${q(col)}`)
      await pool.execute('DELETE FROM _jsonserver_collections WHERE name = ?', [col])
      return { ok: true }
    case 'all': {
      await ensure(col)
      const [rows] = await pool.execute(`SELECT data FROM ${q(col)} ORDER BY created_at, id`)
      return { data: rows.map(r => typeof r.data === 'string' ? JSON.parse(r.data) : r.data) }
    }
    case 'get': {
      await ensure(col)
      const [rows] = await pool.execute(`SELECT data FROM ${q(col)} WHERE id = ?`, [String(body.id)])
      const d = rows[0]?.data
      return { data: d === undefined ? null : (typeof d === 'string' ? JSON.parse(d) : d) }
    }
    case 'put': {
      await ensure(col)
      await pool.execute(
        `INSERT INTO ${q(col)}(id, data) VALUES (?, ?) ON DUPLICATE KEY UPDATE data = VALUES(data)`,
        [String(body.doc.id), JSON.stringify(body.doc)])
      return { data: body.doc }
    }
    case 'remove': {
      const got = await handle('get', body)
      if (!got.data) return { data: null }
      await pool.execute(`DELETE FROM ${q(col)} WHERE id = ?`, [String(body.id)])
      return { data: got.data }
    }
    case 'clear': {
      await ensure(col)
      const [rows] = await pool.execute(`SELECT COUNT(*) n FROM ${q(col)}`)
      await pool.execute(`DELETE FROM ${q(col)}`)
      return { count: Number(rows[0].n) }
    }
    case 'replaceAll': {
      for (const name of Object.keys(body.db || {})) await ensure(name) // preflight sebelum drop
      const { collections } = await handle('collections', {})
      for (const name of collections) await handle('dropCollection', { collection: name })
      for (const [name, docs] of Object.entries(body.db || {})) {
        await ensure(name)
        for (const doc of docs) await handle('put', { collection: name, doc })
      }
      return { ok: true }
    }
    default: { const e = new Error('op tidak dikenal: ' + op); e.status = 400; throw e }
  }
}

createServer((req, res) => {
  let raw = ''
  let tooLarge = false
  req.on('data', c => {
    if (tooLarge) return
    raw += c
    if (raw.length > 1_000_000) { tooLarge = true; raw = '' }
  })
  req.on('end', async () => {
    try {
      if (tooLarge) throw Object.assign(new Error('Body melebihi batas 1MB'), { status: 413 })
      if (KEY && req.headers['x-bridge-key'] !== KEY) throw Object.assign(new Error('unauthorized'), { status: 401 })
      const body = raw ? JSON.parse(raw) : {}
      const out = await handle(body.op, body)
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify(out))
    } catch (err) {
      res.writeHead(err.status || 500, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ error: err.message }))
    }
  })
}).listen(Number(process.env.PORT) || 3100, () => {
  console.log('SQL bridge (MySQL) mendengarkan di port', process.env.PORT || 3100)
})
