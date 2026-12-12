// Factory store. Kontrak adapter (semua async):
// init(), listCollections(), createCollection(name), dropCollection(name),
// all(col), get(col,id), insert(col,doc), put(col,doc) [upsert],
// remove(col,id) -> doc|null, clear(col) -> jumlah, replaceAll(db), close()
import { HttpError } from '../utils.js'
import { MemoryStore } from './memory.js'
import { FileStore } from './file.js'
import { SqliteStore } from './sqlite.js'
import { SupabaseStore } from './supabase.js'
import { SqlStore } from './sql.js'
import { MongoStore } from './mongo.js'

export { MemoryStore, FileStore, SqliteStore, SupabaseStore, SqlStore, MongoStore }

const ALIASES = {
  json: 'file', file: 'file', local: 'file',
  memory: 'memory', mem: 'memory',
  sqlite: 'sqlite',
  supabase: 'supabase',
  mongo: 'mongo', mongodb: 'mongo',
  mysql: 'sql', mariadb: 'sql', postgres: 'sql', postgresql: 'sql', pg: 'sql', sql: 'sql', bridge: 'sql'
}

/** Tentukan konfigurasi store dari environment (sinkron, untuk logging). */
export function resolveStoreConfig (env = process.env) {
  const rawType = (env.STORE || env.DB_DRIVER || env.DATABASE_DRIVER || '').toLowerCase()
  // Typo STORE (mis. "supabse") harus gagal keras — diam-diam jatuh ke file
  // berarti aplikasi menulis ke database yang salah.
  if (rawType && !ALIASES[rawType]) {
    throw new HttpError(500, 'UNKNOWN_STORE', `STORE="${rawType}" tidak dikenal. Pilihan valid: file, sqlite, memory, supabase, mongo, sql`)
  }
  let type = ALIASES[rawType] || ''

  if (!type) {
    if (env.DATABASE_URL || env.SQL_URL || env.MYSQL_URL) type = 'sql'
    else if (env.MONGODB_URL || env.MONGO_URL) type = 'mongo'
    else if (env.SUPABASE_URL && (env.SUPABASE_SERVICE_ROLE_KEY || env.SUPABASE_ANON_KEY || env.SUPABASE_KEY)) type = 'supabase'
    else if (env.VERCEL) type = 'memory' // filesystem Vercel ephemeral/read-only
    else type = 'file' // default lokal: persisten tanpa setup
  }

  const supabaseKey = env.SUPABASE_SERVICE_ROLE_KEY || env.SUPABASE_KEY || env.SUPABASE_ANON_KEY || ''
  const sqlUrl = env.DATABASE_URL || env.SQL_URL || env.MYSQL_URL || ''
  return {
    type,
    file: env.DB_FILE || env.DATABASE_FILE || './database/database.json',
    sqliteFile: env.SQLITE_FILE || env.DATABASE_SQLITE || './database/database.sqlite',
    supabaseUrl: env.SUPABASE_URL || '',
    supabaseKey,
    mongoUrl: env.MONGODB_URL || env.MONGO_URL || '',
    mongoDb: env.MONGODB_DB || env.MONGO_DB || null,
    sqlUrl,
    sqlKey: env.SQL_KEY || env.BRIDGE_KEY || ''
  }
}

export function buildStore (config) {
  switch (config.type) {
    case 'memory': return new MemoryStore()
    case 'sqlite': return new SqliteStore(config.sqliteFile)
    case 'supabase': return new SupabaseStore({ url: config.supabaseUrl, key: config.supabaseKey })
    case 'mongo': return new MongoStore({
      url: config.url || config.mongoUrl,
      dbName: config.dbName || config.mongoDb,
      client: config.client || null,
      db: config.db || null,
      ObjectId: config.ObjectId || null
    })
    case 'sql': return new SqlStore({ url: config.sqlUrl, key: config.sqlKey })
    case 'file': return new FileStore(config.file)
    default:
      throw new HttpError(500, 'UNKNOWN_STORE', `Store "${config.type}" tidak dikenal. Pilihan valid: file, sqlite, memory, supabase, mongo, sql`)
  }
}

/** Buat + init store dari nama, object config, atau instance yang sudah jadi. */
export async function createStore (input, opts = {}, env = process.env) {
  if (input && typeof input === 'object' && typeof input.all === 'function') return input
  if (input && typeof input === 'object' && input.type) {
    const store = buildStore({ ...resolveStoreConfig(env), ...input })
    await store.init()
    return store
  }
  const name = typeof input === 'string' ? (ALIASES[input.toLowerCase()] || input) : null
  const config = { ...resolveStoreConfig(env), ...(name ? { type: name } : {}), ...opts }
  const store = buildStore(config)
  await store.init()
  return store
}
