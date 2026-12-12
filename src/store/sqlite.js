// Store SQLite memakai node:sqlite bawaan Node >= 22.5 (tanpa install driver).
// Setiap collection menjadi baris-baris di tabel _jsonserver_docs dan bisa
// dibuka/diinspeksi lewat SQLite Browser, Datasette, atau tool SQL lain.
// data disimpan sebagai JSON sehingga schema tetap fleksibel (schemaless).
import { assertDocId, dirOf, clone, HttpError } from '../utils.js'
// fs di-import dinamis di init() agar modul ini aman dimuat di edge runtime.

export class SqliteStore {
  constructor (file = './database/database.sqlite') {
    this.kind = 'sqlite'
    this.file = file
    this.db = null
  }

  async init () {
    let DatabaseSync
    try {
      ;({ DatabaseSync } = await import('node:sqlite'))
    } catch {
      throw new HttpError(500, 'SQLITE_UNAVAILABLE',
        'node:sqlite tidak tersedia. Gunakan Node >= 22.5, atau STORE=file / STORE=memory')
    }
    const dir = dirOf(this.file)
    if (dir !== '.') {
      const { mkdir } = await import('node:fs/promises')
      await mkdir(dir, { recursive: true })
    }
    this.db = new DatabaseSync(this.file)
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS _jsonserver_collections (
        name TEXT PRIMARY KEY,
        created_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
      );
      CREATE TABLE IF NOT EXISTS _jsonserver_docs (
        collection TEXT NOT NULL,
        id TEXT NOT NULL,
        data TEXT NOT NULL,
        created_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
        updated_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
        PRIMARY KEY (collection, id)
      );`)
    this.stmt = {
      collections: this.db.prepare(
        `SELECT name FROM _jsonserver_collections
         UNION SELECT DISTINCT collection AS name FROM _jsonserver_docs ORDER BY name`),
      addCollection: this.db.prepare(
        'INSERT OR IGNORE INTO _jsonserver_collections(name) VALUES (?)'),
      all: this.db.prepare(
        'SELECT data FROM _jsonserver_docs WHERE collection = ? ORDER BY rowid ASC'),
      get: this.db.prepare(
        'SELECT data FROM _jsonserver_docs WHERE collection = ? AND id = ?'),
      put: this.db.prepare(`
        INSERT INTO _jsonserver_docs(collection, id, data) VALUES (?, ?, ?)
        ON CONFLICT(collection, id) DO UPDATE SET
          data = excluded.data,
          updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')`),
      remove: this.db.prepare(
        'DELETE FROM _jsonserver_docs WHERE collection = ? AND id = ?'),
      clear: this.db.prepare('DELETE FROM _jsonserver_docs WHERE collection = ?'),
      dropCollection: this.db.prepare(
        'DELETE FROM _jsonserver_collections WHERE name = ?')
    }
  }

  _ready () { if (!this.db) throw new Error('SqliteStore belum di-init') }
  _parse (row) { return row ? JSON.parse(row.data) : null }

  async listCollections () {
    this._ready()
    return this.stmt.collections.all().map(r => r.name)
  }

  async createCollection (name) {
    this._ready(); this.stmt.addCollection.run(name)
  }

  async dropCollection (name) {
    this._ready()
    this.stmt.clear.run(name); this.stmt.dropCollection.run(name)
  }

  async all (collection) {
    this._ready()
    return this.stmt.all.all(collection).map(r => JSON.parse(r.data))
  }

  async get (collection, id) {
    this._ready()
    return this._parse(this.stmt.get.get(collection, String(id)))
  }

  async insert (collection, doc) {
    assertDocId(doc)
    if (await this.get(collection, doc.id)) {
      throw new HttpError(409, 'DUPLICATE_ID', `id "${doc.id}" sudah ada`)
    }
    return this.put(collection, doc)
  }

  async put (collection, doc) {
    assertDocId(doc)
    this._ready()
    this.stmt.addCollection.run(collection)
    this.stmt.put.run(collection, String(doc.id), JSON.stringify(doc))
    return clone(doc)
  }

  async remove (collection, id) {
    const doc = await this.get(collection, id)
    if (!doc) return null
    this.stmt.remove.run(collection, String(id))
    return doc
  }

  async clear (collection) {
    this._ready()
    const n = this.stmt.all.all(collection).length
    this.stmt.clear.run(collection)
    return n
  }

  async replaceAll (db) {
    this._ready()
    for (const docs of Object.values(db)) for (const doc of docs) assertDocId(doc)
    const run = this.db.transaction((entries) => {
      this.db.exec('DELETE FROM _jsonserver_docs; DELETE FROM _jsonserver_collections;')
      for (const [name, docs] of entries) {
        this.stmt.addCollection.run(name)
        for (const doc of docs) {
          this.stmt.put.run(name, String(doc.id), JSON.stringify(doc))
        }
      }
    })
    run(Object.entries(db))
  }

  async close () { this.db?.close(); this.db = null }
}
