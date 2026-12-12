// Store in-memory: tercepat, cocok untuk Vercel/serverless & testing.
// Data hilang saat proses mati — untuk persisten di serverless gunakan Supabase/SQL.
import { assertDocId, clone, HttpError } from '../utils.js'

export class MemoryStore {
  constructor () {
    this.kind = 'memory'
    this.data = new Map() // collection -> doc[]
  }

  async init () {}

  _col (name, create = false) {
    if (!this.data.has(name)) {
      if (!create) return []
      this.data.set(name, [])
    }
    return this.data.get(name)
  }

  async listCollections () { return [...this.data.keys()] }

  async createCollection (name) {
    this._col(name, true)
  }

  async dropCollection (name) { this.data.delete(name) }

  async all (collection) { return clone(this._col(collection)) }

  async get (collection, id) {
    const doc = this._col(collection).find(d => String(d.id) === String(id))
    return doc ? clone(doc) : null
  }

  async insert (collection, doc) {
    assertDocId(doc)
    const docs = this._col(collection, true)
    if (docs.some(d => String(d.id) === String(doc.id))) {
      throw new HttpError(409, 'DUPLICATE_ID', `id "${doc.id}" sudah ada`)
    }
    docs.push(clone(doc))
    return clone(doc)
  }

  async put (collection, doc) {
    assertDocId(doc)
    const docs = this._col(collection, true)
    const i = docs.findIndex(d => String(d.id) === String(doc.id))
    if (i >= 0) docs[i] = clone(doc); else docs.push(clone(doc))
    return clone(doc)
  }

  async remove (collection, id) {
    const docs = this._col(collection)
    const i = docs.findIndex(d => String(d.id) === String(id))
    if (i < 0) return null
    const [removed] = docs.splice(i, 1)
    return clone(removed)
  }

  async clear (collection) {
    const n = this._col(collection).length
    if (this.data.has(collection)) this.data.set(collection, [])
    return n
  }

  async replaceAll (db) {
    for (const docs of Object.values(db)) for (const doc of docs) assertDocId(doc)
    this.data = new Map(Object.entries(clone(db)))
  }

  async close () {}
}
