// Store MongoDB lewat driver resmi `mongodb` (fondasi yang sama dengan Mongoose).
// Driver bersifat opsional: core tetap zero-dependency, dan modul ini hanya
// memuatnya secara dinamis saat init() bila tidak ada client/db yang disuntikkan.
//
// Pemetaan dokumen mengikuti konvensi Mongoose/Mongo:
//   field `id` pada API  <->  field `_id` pada MongoDB.
// ObjectId 24-hex dipertahankan sebagai ObjectId asli; id numerik/string
// disimpan apa adanya sebagai _id. Field lain disimpan utuh (schemaless).
import { assertCollectionName, assertDocId, clone, HttpError } from '../utils.js'

export class MongoStore {
  /**
   * @param {object} opts
   * @param {string} [opts.url]        mongodb://… atau mongodb+srv://…
   * @param {string} [opts.dbName]     nama database (default dari connection string)
   * @param {object} [opts.client]     MongoClient yang sudah dibuat (jarang perlu)
   * @param {object} [opts.db]         handle Db jadi (dipakai untuk testing/mocking)
   * @param {Function} [opts.ObjectId] konstruktor ObjectId dari driver
   */
  constructor ({ url = '', dbName = null, client = null, db = null, ObjectId = null } = {}) {
    this.kind = 'mongo'
    this.url = url
    this.dbName = dbName
    this.client = client
    this._db = db
    this._ObjectId = ObjectId
    this._ownsClient = false
  }

  async init () {
    if (this._db) return
    if (!this.url && !this.client) {
      throw new HttpError(500, 'MONGO_CONFIG_MISSING',
        'STORE=mongo membutuhkan MONGODB_URL (mongodb://… atau mongodb+srv://…)')
    }
    let mongodb = null
    if (!this._ObjectId || !this.client) {
      try {
        mongodb = await import('mongodb')
      } catch {
        throw new HttpError(500, 'MONGO_DRIVER_MISSING',
          'Driver MongoDB belum terpasang. Jalankan: npm install mongodb')
      }
      this._ObjectId ??= mongodb.ObjectId
    }
    if (!this.client) {
      this.client = new mongodb.MongoClient(this.url)
      this._ownsClient = true
    }
    await this.client.connect()
    this._db = this.client.db(this.dbName || undefined)
  }

  _ready () { if (!this._db) throw new Error('MongoStore belum di-init') }
  _col (name) {
    assertCollectionName(name)
    this._ready()
    return this._db.collection(name)
  }

  _toMongoId (id) {
    if (typeof id === 'string' && /^[0-9a-fA-F]{24}$/.test(id) && this._ObjectId) {
      return new this._ObjectId(id)
    }
    return id
  }

  /** Varian _id yang dicoba saat lookup (string "1", angka 1, ObjectId, …). */
  _idVariants (id) {
    const variants = [this._toMongoId(id)]
    if (typeof id === 'string' && /^-?\d+$/.test(id) && Number.isSafeInteger(Number(id))) variants.push(Number(id))
    else if (typeof id === 'number') variants.push(String(id))
    // Dedupe berdasarkan tipe+nilai: "1" (string) dan 1 (angka) adalah
    // varian berbeda yang justru sama-sama perlu dicoba di MongoDB.
    const keyOf = (v) => (v && typeof v === 'object') ? 'oid:' + String(v) : typeof v + ':' + String(v)
    return variants.filter((v, i) => variants.findIndex(x => keyOf(x) === keyOf(v)) === i)
  }

  _fromMongo (doc) {
    if (!doc) return null
    const { _id, ...rest } = doc
    const id = (_id && typeof _id === 'object') ? String(_id) : _id
    return { ...rest, id }
  }

  _toMongo (doc) {
    assertDocId(doc)
    const { id, _id: _ignored, ...rest } = doc
    return { _id: this._toMongoId(id), ...rest }
  }

  async _findRaw (collection, id) {
    const col = this._col(collection)
    for (const v of this._idVariants(id)) {
      const doc = await col.findOne({ _id: v })
      if (doc) return doc
    }
    return null
  }

  async listCollections () {
    this._ready()
    const res = this._db.listCollections()
    const list = typeof res?.toArray === 'function' ? await res.toArray() : await res
    return list.map(c => c.name).filter(n => !String(n).startsWith('system.')).sort()
  }

  async createCollection (name) {
    assertCollectionName(name)
    this._ready()
    await this._db.createCollection(name)
  }

  async dropCollection (name) {
    const col = this._col(name)
    try {
      await col.drop()
    } catch (err) {
      if (err.code !== 26) throw err // 26 = NamespaceNotFound, abaikan
    }
  }

  async all (collection) {
    const docs = await this._col(collection).find({}).toArray()
    return docs.map(d => this._fromMongo(d))
  }

  async get (collection, id) {
    return this._fromMongo(await this._findRaw(collection, id))
  }

  async insert (collection, doc) {
    assertDocId(doc)
    try {
      await this._col(collection).insertOne(this._toMongo(doc))
    } catch (err) {
      if (err.code === 11000) throw new HttpError(409, 'DUPLICATE_ID', `id "${doc.id}" sudah ada`)
      throw err
    }
    return clone(doc)
  }

  async put (collection, doc) {
    assertDocId(doc)
    await this._col(collection).replaceOne(
      { _id: this._toMongoId(doc.id) }, this._toMongo(doc), { upsert: true })
    return clone(doc)
  }

  async remove (collection, id) {
    const raw = await this._findRaw(collection, id)
    if (!raw) return null
    await this._col(collection).deleteOne({ _id: raw._id })
    return this._fromMongo(raw)
  }

  async clear (collection) {
    const res = await this._col(collection).deleteMany({})
    return res?.deletedCount ?? 0
  }

  async replaceAll (db) {
    for (const docs of Object.values(db)) for (const doc of docs) assertDocId(doc)
    for (const name of await this.listCollections()) await this.dropCollection(name)
    for (const [name, docs] of Object.entries(db)) {
      await this.createCollection(name)
      if (docs.length) await this._col(name).insertMany(docs.map(d => this._toMongo(d)))
    }
  }

  async close () {
    if (this._ownsClient) await this.client?.close().catch(() => {})
    this._ownsClient = false
  }
}
