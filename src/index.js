// Library entry — dipakai sebagai dependency di project lain:
//   import { createApp, createStore } from 'json-server-modern'
// (nama package mengikuti package.json di folder ini)
export { createApp } from './app.js'
export { createRouter } from './router.js'
export {
  createStore, resolveStoreConfig,
  MemoryStore, FileStore, SqliteStore, SupabaseStore, SqlStore, MongoStore
} from './store/index.js'
export { HttpError, validateDoc } from './utils.js'
export { hashPassword, verifyPassword, signToken, verifyToken } from './auth.js'
