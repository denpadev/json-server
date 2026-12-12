// Store Supabase (PostgreSQL) lewat PostgREST REST API — tanpa install SDK.
// Setiap collection = satu tabel dengan kolom: id (text PK), data (jsonb),
// created_at, updated_at. Jalankan supabase/schema.sql di SQL Editor Supabase
// untuk membuat tabel + registry _jsonserver_collections.
// Gunakan SERVICE ROLE key di server saja (melewati RLS), jangan expose ke browser.
import { assertDocId, clone, HttpError } from '../utils.js'

export class SupabaseStore {
  constructor ({ url, key, schema = 'public', fetchImpl = globalThis.fetch, tablePrefix = '' } = {}) {
    if (!url || !key) {
      throw new HttpError(500, 'SUPABASE_CONFIG_MISSING',
        'STORE=supabase membutuhkan SUPABASE_URL dan SUPABASE_SERVICE_ROLE_KEY (atau SUPABASE_ANON_KEY)')
    }
    this.kind = 'supabase'
    this.base = url.replace(/\/+$/, '')
    this.key = key
    this.schema = schema
    this.fetchImpl = fetchImpl
    this.tablePrefix = tablePrefix
  }

  async init () {
    if (typeof this.fetchImpl !== 'function') throw new Error('fetch tidak tersedia di runtime ini')
  }

  _table (collection) { return encodeURIComponent(this.tablePrefix + collection) }

  async _req (table, { method = 'GET', query = '', body, prefer } = {}) {
    const res = await this.fetchImpl(`${this.base}/rest/v1/${table}?${query}`, {
      method,
      headers: {
        apikey: this.key,
        Authorization: `Bearer ${this.key}`,
        'Content-Type': 'application/json',
        ...(prefer ? { Prefer: prefer } : {})
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {})
    })
    if (!res.ok) {
      const text = await res.text().catch(() => '')
      const hint = res.status === 404
        ? 'Tabel belum ada. Jalankan supabase/schema.sql di Supabase SQL Editor, buat tabel dengan kolom (id text PK, data jsonb, created_at, updated_at).'
        : ''
      throw new HttpError(res.status >= 500 ? 502 : res.status, 'SUPABASE_ERROR',
        `Supabase ${res.status}: ${text.slice(0, 300)} ${hint}`.trim())
    }
    const text = await res.text()
    return text ? JSON.parse(text) : null
  }

  _rowsToDocs (rows) {
    return (rows || []).map(r => {
      const data = typeof r.data === 'string' ? JSON.parse(r.data) : r.data
      return (data && typeof data === 'object') ? { ...data, id: data.id ?? r.id } : { id: r.id }
    })
  }

  async listCollections () {
    try {
      const rows = await this._req('_jsonserver_collections', { query: 'select=name&order=name.asc' })
      return (rows || []).map(r => r.name)
    } catch (err) {
      // Hanya registry-yang-belum-dibuat (404) yang ditoleransi. Error lain
      // (auth, jaringan, 5xx) harus muncul agar tidak menyamar sebagai "kosong".
      if (err.status === 404) return []
      throw err
    }
  }

  async createCollection (name) {
    // PostgREST tidak bisa membuat tabel (DDL). Pastikan tabel+registry ada via schema.sql.
    await this._req(this._table(name), { query: 'select=id&limit=1' })
    try {
      await this._req('_jsonserver_collections', {
        method: 'POST',
        body: { name },
        prefer: 'resolution=merge-duplicates,return=minimal'
      })
    } catch { /* registry opsional */ }
  }

  async dropCollection (name) {
    await this.clear(name)
    try {
      await this._req('_jsonserver_collections', { method: 'DELETE', query: `name=eq.${encodeURIComponent(name)}` })
    } catch { /* abaikan */ }
    // Catatan: DROP TABLE fisik harus lewat SQL Editor (GRANT DDL tidak tersedia via REST).
  }

  async all (collection) {
    try {
      const rows = await this._req(this._table(collection), {
        query: 'select=id,data&order=created_at.asc'
      })
      return this._rowsToDocs(rows)
    } catch (err) {
      // Tabel buatan pengguna tanpa kolom created_at: coba lagi tanpa order.
      if (err.status !== 400) throw err
      const rows = await this._req(this._table(collection), { query: 'select=id,data' })
      return this._rowsToDocs(rows)
    }
  }

  async get (collection, id) {
    const rows = await this._req(this._table(collection), {
      query: `select=id,data&id=eq.${encodeURIComponent(String(id))}`
    })
    const docs = this._rowsToDocs(rows)
    return docs[0] || null
  }

  async insert (collection, doc) { return this.put(collection, doc) }

  async put (collection, doc) {
    assertDocId(doc)
    const rows = await this._req(this._table(collection), {
      method: 'POST',
      body: { id: String(doc.id), data: doc, updated_at: new Date().toISOString() },
      prefer: 'resolution=merge-duplicates,return=representation'
    })
    return clone(this._rowsToDocs(rows)[0] || doc)
  }

  async remove (collection, id) {
    const doc = await this.get(collection, id)
    if (!doc) return null
    await this._req(this._table(collection), {
      method: 'DELETE',
      query: `id=eq.${encodeURIComponent(String(id))}`
    })
    return doc
  }

  async clear (collection) {
    const docs = await this.all(collection)
    if (docs.length) {
      // id != sentinel menghapus semua baris nyata tanpa perlu tahu daftar id
      await this._req(this._table(collection), {
        method: 'DELETE',
        query: 'id=neq.__none__'
      })
    }
    return docs.length
  }

  async replaceAll (db) {
    for (const docs of Object.values(db)) for (const doc of docs) assertDocId(doc)
    // Preflight: pastikan semua tabel tujuan ada SEBELUM menghapus apa pun,
    // agar replace yang gagal tidak menyisakan database kosong.
    for (const name of Object.keys(db)) await this.createCollection(name)
    for (const name of await this.listCollections()) await this.clear(name)
    for (const [name, docs] of Object.entries(db)) {
      for (const doc of docs) await this.put(name, doc)
    }
  }

  async close () {}
}
