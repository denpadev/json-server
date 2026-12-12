// Store file JSON lokal (bawaan/default di lokal & Docker/VPS).
// Format sama dengan json-server lama: { "collection": [ {..}, {..} ] }
// Penulisan atomic (tmp + rename) dan diantrikan agar tidak race condition.
// Modul fs di-import dinamis supaya file ini aman dimuat di edge runtime
// (Workers/Deno) yang tidak menyediakan node:fs secara statis.
import { assertDocId, clone, dirOf, HttpError, isPlainObject } from '../utils.js'

export class FileStore {
  constructor (file = './database/database.json') {
    this.kind = 'file'
    this.file = file
    this.data = {}
    this._queue = Promise.resolve()
    this._fsPromise = null
  }

  _fs () {
    this._fsPromise ??= import('node:fs/promises')
    return this._fsPromise
  }

  async init () {
    const fs = await this._fs()
    await fs.mkdir(dirOf(this.file) || '.', { recursive: true })
    try {
      const raw = await fs.readFile(this.file, 'utf8')
      const parsed = raw.trim() ? JSON.parse(raw) : {}
      if (!isPlainObject(parsed)) throw new Error('format root harus berupa object')
      for (const [k, v] of Object.entries(parsed)) {
        // Object tunggal dibungkus jadi array alih-alih dibuang diam-diam
        this.data[k] = Array.isArray(v) ? v : (isPlainObject(v) ? [v] : [])
      }
    } catch (err) {
      if (err.code === 'ENOENT') { await this._save() } else if (err instanceof SyntaxError) {
        throw new HttpError(500, 'DB_CORRUPT', `File database rusak (JSON tidak valid): ${this.file}`)
      } else throw err
    }
  }

  _save () {
    const fsPromise = this._fs()
    const snapshot = clone(this.data)
    // Antrian tidak boleh ikut rejected: satu kegagalan tulis tidak boleh
    // membuat penulisan-penulisan berikutnya terlewati diam-diam.
    const run = this._queue.then(async () => {
      const fs = await fsPromise
      const tmp = `${this.file}.tmp-${process.pid}-${Date.now()}`
      await fs.writeFile(tmp, JSON.stringify(snapshot, null, 2) + '\n', 'utf8')
      await fs.rename(tmp, this.file)
    })
    this._queue = run.catch(() => {}) // rantai internal selalu resolved
    return run.catch(err => {
      throw new HttpError(500, 'DB_WRITE_FAILED',
        `Gagal menulis database (${err.message}). Di serverless (Vercel) filesystem bersifat sementara/read-only — gunakan STORE=memory atau STORE=supabase`)
    })
  }

  async listCollections () { return Object.keys(this.data) }

  async createCollection (name) {
    if (!(name in this.data)) { this.data[name] = []; await this._save() }
  }

  async dropCollection (name) {
    if (name in this.data) { delete this.data[name]; await this._save() }
  }

  async all (collection) { return clone(this.data[collection] || []) }

  async get (collection, id) {
    const doc = (this.data[collection] || []).find(d => String(d.id) === String(id))
    return doc ? clone(doc) : null
  }

  async insert (collection, doc) {
    assertDocId(doc)
    const docs = (this.data[collection] ??= [])
    if (docs.some(d => String(d.id) === String(doc.id))) {
      throw new HttpError(409, 'DUPLICATE_ID', `id "${doc.id}" sudah ada`)
    }
    docs.push(clone(doc)); await this._save()
    return clone(doc)
  }

  async put (collection, doc) {
    assertDocId(doc)
    const docs = (this.data[collection] ??= [])
    const i = docs.findIndex(d => String(d.id) === String(doc.id))
    if (i >= 0) docs[i] = clone(doc); else docs.push(clone(doc))
    await this._save()
    return clone(doc)
  }

  async remove (collection, id) {
    const docs = this.data[collection] || []
    const i = docs.findIndex(d => String(d.id) === String(id))
    if (i < 0) return null
    const [removed] = docs.splice(i, 1)
    await this._save()
    return clone(removed)
  }

  async clear (collection) {
    const n = (this.data[collection] || []).length
    if (collection in this.data) { this.data[collection] = []; await this._save() }
    return n
  }

  async replaceAll (db) {
    for (const docs of Object.values(db)) for (const doc of docs) assertDocId(doc)
    this.data = clone(db)
    await this._save()
  }

  async close () { await this._queue }
}
