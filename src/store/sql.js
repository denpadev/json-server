// Store SQL untuk MySQL/MariaDB (phpMyAdmin) & PostgreSQL.
// Dua mode:
//  1. Langsung: DATABASE_URL=mysql://... atau postgres://...
//     Membutuhkan driver opsional yang di-install pengguna: `npm i mysql2` atau `npm i pg`
//     (core tetap zero-dependency; driver hanya dimuat bila mode ini dipakai).
//  2. HTTP bridge: DATABASE_URL=https://bridge.example.com
//     POST {op, collection, id, doc} -> lihat examples/sql-bridge/.
//     Berguna di serverless yang tidak cocok membawa driver native.
import { assertDocId, clone, HttpError, assertCollectionName } from '../utils.js'

const quoteMysql = (id) => '`' + id.replace(/`/g, '``') + '`'
const quotePg = (id) => '"' + id.replace(/"/g, '""') + '"'

export class SqlStore {
  constructor ({ url, key = '', fetchImpl = globalThis.fetch } = {}) {
    if (!url) throw new HttpError(500, 'SQL_CONFIG_MISSING', 'STORE=sql membutuhkan DATABASE_URL / SQL_URL')
    this.kind = 'sql'
    this.url = url
    this.key = key
    this.fetchImpl = fetchImpl
    this.mode = /^(mysql|mariadb):\/\//.test(url) ? 'mysql'
      : /^postgres(ql)?:\/\//.test(url) ? 'pg' : 'http'
    if (this.mode === 'http' && !/^https?:\/\//.test(url)) {
      throw new HttpError(500, 'SQL_CONFIG_INVALID',
        `DATABASE_URL tidak dikenali: "${url}". Gunakan mysql://…, postgres://…, atau URL bridge http(s)://…`)
    }
    this.pool = null
    this._ensured = new Set()
  }

  async init () {
    if (this.mode === 'http') return
    if (this.mode === 'mysql') {
      let mysql2
      try { mysql2 = await import('mysql2/promise') } catch {
        throw new HttpError(500, 'MYSQL_DRIVER_MISSING',
          'Driver MySQL belum terpasang. Jalankan: npm install mysql2')
      }
      this.pool = mysql2.createPool(this.url)
    } else {
      let pg
      try { pg = await import('pg') } catch {
        throw new HttpError(500, 'PG_DRIVER_MISSING',
          'Driver PostgreSQL belum terpasang. Jalankan: npm install pg')
      }
      this.pool = new pg.Pool({ connectionString: this.url })
    }
    await this._ensureRegistry()
  }

  _q (ident) { return this.mode === 'mysql' ? quoteMysql(ident) : quotePg(ident) }
  _ph (i) { return this.mode === 'mysql' ? '?' : `$${i + 1}` }

  async _exec (sql, params = []) {
    if (this.mode === 'mysql') {
      const [rows] = await this.pool.execute(sql, params)
      return rows
    }
    const res = await this.pool.query(sql, params)
    return res.rows
  }

  async _ensureRegistry () {
    if (this.mode === 'http') return
    const dataType = this.mode === 'mysql' ? 'JSON' : 'JSONB'
    const ts = this.mode === 'mysql'
      // Presisi mikrodetik agar urutan insert sesama detik tetap stabil
      ? 'TIMESTAMP(6) DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6)'
      : 'TIMESTAMPTZ DEFAULT now()'
    await this._exec(
      `CREATE TABLE IF NOT EXISTS ${this._q('_jsonserver_collections')} (name VARCHAR(64) PRIMARY KEY, created_at ${ts})`)
    this._dataType = dataType; this._ts = ts
  }

  async _ensure (collection) {
    assertCollectionName(collection)
    if (this.mode === 'http' || this._ensured.has(collection)) return
    const t = this._q(collection)
    const idType = this.mode === 'mysql' ? 'VARCHAR(191)' : 'TEXT'
    await this._exec(
      `CREATE TABLE IF NOT EXISTS ${t} (id ${idType} PRIMARY KEY, data ${this._dataType} NOT NULL, created_at ${this._ts}, updated_at ${this._ts})`)
    if (this.mode === 'mysql') {
      await this._exec(
        `INSERT INTO ${this._q('_jsonserver_collections')}(name) VALUES (?) ON DUPLICATE KEY UPDATE name = name`,
        [collection])
    } else {
      await this._exec(
        `INSERT INTO ${this._q('_jsonserver_collections')}(name) VALUES ($1) ON CONFLICT (name) DO NOTHING`,
        [collection])
    }
    this._ensured.add(collection)
  }

  async _http (op, payload = {}) {
    const res = await this.fetchImpl(this.url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(this.key ? { 'x-bridge-key': this.key } : {})
      },
      body: JSON.stringify({ op, ...payload })
    })
    if (!res.ok) {
      const text = await res.text().catch(() => '')
      throw new HttpError(res.status >= 500 ? 502 : res.status, 'SQL_BRIDGE_ERROR', `SQL bridge ${res.status}: ${text.slice(0, 300)}`)
    }
    const text = await res.text().catch(() => '')
    if (!text) return {}
    try { return JSON.parse(text) } catch {
      throw new HttpError(502, 'SQL_BRIDGE_ERROR', 'SQL bridge merespons body non-JSON')
    }
  }

  _parseData (v) { return typeof v === 'string' ? JSON.parse(v) : v }

  async listCollections () {
    if (this.mode === 'http') return (await this._http('collections')).collections || []
    const rows = await this._exec(`SELECT name FROM ${this._q('_jsonserver_collections')} ORDER BY name`)
    return rows.map(r => r.name)
  }

  async createCollection (name) {
    if (this.mode === 'http') return this._http('createCollection', { collection: name })
    await this._ensure(name)
  }

  async dropCollection (name) {
    if (this.mode === 'http') return this._http('dropCollection', { collection: name })
    await this._ensure(name)
    await this._exec(`DROP TABLE IF EXISTS ${this._q(name)}`)
    await this._exec(`DELETE FROM ${this._q('_jsonserver_collections')} WHERE name = ${this._ph(0)}`, [name])
    this._ensured.delete(name)
  }

  async all (collection) {
    if (this.mode === 'http') return (await this._http('all', { collection })).data || []
    await this._ensure(collection)
    const rows = await this._exec(`SELECT data FROM ${this._q(collection)} ORDER BY created_at ASC, id ASC`)
    return rows.map(r => this._parseData(r.data))
  }

  async get (collection, id) {
    if (this.mode === 'http') return (await this._http('get', { collection, id })).data || null
    await this._ensure(collection)
    const rows = await this._exec(
      `SELECT data FROM ${this._q(collection)} WHERE id = ${this._ph(0)}`, [String(id)])
    return rows[0] ? this._parseData(rows[0].data) : null
  }

  async insert (collection, doc) { return this.put(collection, doc) }

  async put (collection, doc) {
    assertDocId(doc)
    if (this.mode === 'http') return (await this._http('put', { collection, doc })).data || doc
    await this._ensure(collection)
    const data = JSON.stringify(doc)
    if (this.mode === 'mysql') {
      await this._exec(
        `INSERT INTO ${this._q(collection)}(id, data) VALUES (?, ?)
         ON DUPLICATE KEY UPDATE data = VALUES(data)`,
        [String(doc.id), data])
    } else {
      await this._exec(
        `INSERT INTO ${this._q(collection)}(id, data) VALUES ($1, $2::jsonb)
         ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data, updated_at = now()`,
        [String(doc.id), data])
    }
    return clone(doc)
  }

  async remove (collection, id) {
    if (this.mode === 'http') return (await this._http('remove', { collection, id })).data || null
    const doc = await this.get(collection, id)
    if (!doc) return null
    await this._exec(`DELETE FROM ${this._q(collection)} WHERE id = ${this._ph(0)}`, [String(id)])
    return doc
  }

  async clear (collection) {
    if (this.mode === 'http') return (await this._http('clear', { collection })).count || 0
    await this._ensure(collection)
    const rows = await this._exec(`SELECT COUNT(*) AS n FROM ${this._q(collection)}`)
    const n = Number(rows[0].n)
    await this._exec(`DELETE FROM ${this._q(collection)}`)
    return n
  }

  async replaceAll (db) {
    for (const docs of Object.values(db)) for (const doc of docs) assertDocId(doc)
    if (this.mode === 'http') return this._http('replaceAll', { db })
    // Preflight: buat semua tabel tujuan dulu sebelum drop apa pun.
    for (const name of Object.keys(db)) await this._ensure(name)
    for (const name of await this.listCollections()) await this.dropCollection(name)
    for (const [name, docs] of Object.entries(db)) {
      await this._ensure(name)
      for (const doc of docs) await this.put(name, doc)
    }
  }

  async close () {
    if (this.pool?.end) await this.pool.end().catch(() => {})
    this.pool = null
  }
}
