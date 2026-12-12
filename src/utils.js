// Utilitas kecil tanpa dependensi eksternal dan tanpa API khusus-platform
// (globalThis.crypto + TextEncoder tersedia di Node, Deno, Bun, Workers, browser).

export class HttpError extends Error {
  constructor (status, code, message) {
    super(message)
    this.status = status
    this.code = code
  }
}

export const isPlainObject = (v) =>
  v !== null && typeof v === 'object' && !Array.isArray(v)

export const clone = (v) =>
  v === undefined ? undefined : structuredClone(v)

const COLLECTION_RE = /^[A-Za-z0-9_-]{1,64}$/
const RESERVED_COLLECTION_NAMES = new Set(['constructor', 'prototype', '__proto__'])
export function assertCollectionName (name) {
  if (!COLLECTION_RE.test(name || '') || name.startsWith('_') || RESERVED_COLLECTION_NAMES.has(name)) {
    throw new HttpError(400, 'INVALID_COLLECTION',
      `Nama collection tidak valid: "${name}". Gunakan huruf/angka/-/_ (maks 64) dan jangan diawali "_".`)
  }
  return name
}

/** Ubah segmen URL id menjadi number bila integer, selain itu tetap string. */
export function parseId (segment) {
  if (/^-?\d+$/.test(segment)) {
    const n = Number(segment)
    if (Number.isSafeInteger(n)) return n
  }
  return segment
}

/** UUID lintas-platform (Web Crypto), dengan fallback manual bila tidak ada. */
export function genUUID () {
  const c = globalThis.crypto
  if (c?.randomUUID) return c.randomUUID()
  if (c?.getRandomValues) {
    const b = c.getRandomValues(new Uint8Array(16))
    b[6] = (b[6] & 0x0f) | 0x40; b[8] = (b[8] & 0x3f) | 0x80
    const hex = [...b].map(x => x.toString(16).padStart(2, '0')).join('')
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, ch => {
    const r = (Math.random() * 16) | 0
    return (ch === 'x' ? r : (r & 0x3) | 0x8).toString(16)
  })
}

/** Perbandingan string constant-time-ish tanpa node:crypto (aman di edge runtime). */
export function safeEqual (a, b) {
  const sa = String(a); const sb = String(b)
  let diff = sa.length ^ sb.length
  const len = Math.max(sa.length, sb.length)
  for (let i = 0; i < len; i++) {
    diff |= (sa.charCodeAt(i) || 0) ^ (sb.charCodeAt(i) || 0)
  }
  return diff === 0
}

/** dirname lintas-platform tanpa node:path (untuk path file lokal Windows/POSIX). */
export function dirOf (p) {
  const s = String(p)
  const i = Math.max(s.lastIndexOf('/'), s.lastIndexOf('\\'))
  if (i < 0) return '.'
  if (i === 0) return s[0]
  return s.slice(0, i)
}

/** Akses field bersarang via dot-path: getField(doc, 'address.city'). */
export function getField (doc, field) {
  if (doc == null) return undefined
  if (!field.includes('.')) return doc[field]
  let cur = doc
  for (const part of field.split('.')) {
    if (cur == null || typeof cur !== 'object') return undefined
    cur = cur[part]
  }
  return cur
}

/** Dokumen yang disimpan store wajib punya id — gagalkan lebih awal dengan pesan jelas. */
export function assertDocId (doc) {
  if (!isPlainObject(doc) || doc.id === undefined || doc.id === null) {
    throw new HttpError(400, 'MISSING_ID', 'Dokumen wajib memiliki field "id"')
  }
}

/** id berikutnya: numerik (1,2,3...) bila collection numerik/kosong, UUID bila tidak. */
export function nextId (docs) {
  let max = 0
  for (const d of docs) {
    if (d.id === undefined || d.id === null) continue
    if (typeof d.id === 'number' && Number.isInteger(d.id)) max = Math.max(max, d.id)
    else if (typeof d.id === 'string' && /^\d+$/.test(d.id)) max = Math.max(max, Number(d.id))
    else return genUUID() // id non-integer/non-numerik (termasuk float) → UUID, bukan 2.5
  }
  return max + 1
}

/** Samakan backdoor _id (ala Mongo/Mongoose) menjadi id. */
export function normalizeDoc (doc) {
  if (!isPlainObject(doc)) return doc
  const out = { ...doc }
  if (out.id === undefined && out._id !== undefined) out.id = out._id
  delete out._id
  return out
}

const OPERATORS = [
  ['_gte', 'gte'], ['_lte', 'lte'], ['_nin', 'nin'], ['_ne', 'ne'],
  ['_gt', 'gt'], ['_lt', 'lt'], ['_like', 'like'], ['_in', 'in'],
  ['_exists', 'exists']
]
const RESERVED = new Set([
  '_page', '_limit', '_sort', '_order', '_search', '_embed', '_expand',
  'page', 'limit', 'perPage', 'sort', 'order', 'q', 'search', 'bare', 'raw'
])

export function parseQuery (params) {
  const filters = []
  for (const [key, value] of params.entries()) {
    if (RESERVED.has(key)) continue
    let field = key; let op = 'eq'
    for (const [suffix, name] of OPERATORS) {
      if (key.length > suffix.length && key.endsWith(suffix)) {
        field = key.slice(0, -suffix.length); op = name; break
      }
    }
    // Parameter sama yang diulang (?role=a&role=b) bersifat OR, bukan mustahil.
    const dup = filters.find(f => f.field === field && f.op === 'eq' && op === 'eq')
    if (dup) { dup.op = 'in'; dup.value = `${dup.value},${value}` } else filters.push({ field, op, value })
  }
  const get = (...keys) => keys.map(k => params.get(k)).find(v => v != null)
  const sortRaw = get('_sort', 'sort') || ''
  const orderRaw = (get('_order', 'order') || '').split(',').map(s => s.trim().toLowerCase())
  const sort = sortRaw.split(',').map(s => s.trim()).filter(Boolean).map((f, i) => {
    if (f.startsWith('-')) return { field: f.slice(1), dir: -1 }
    const o = orderRaw.length === 1 ? orderRaw[0] : orderRaw[i]
    return { field: f, dir: o === 'desc' ? -1 : 1 }
  })
  const limitParam = get('_limit', 'limit', 'perPage')
  const limitRaw = parseInt(limitParam || '', 10)
  const page = Math.max(1, parseInt(get('_page', 'page') || '1', 10) || 1)
  return {
    filters,
    sort,
    search: (get('_search', 'q', 'search') || '').toLowerCase(),
    page,
    // limit=0 yang eksplisit berarti "halaman kosong", bukan "tanpa batas"
    limit: limitParam != null && Number.isFinite(limitRaw) && limitRaw >= 0 ? limitRaw : null,
    bare: params.has('bare') || params.has('raw')
  }
}

function looseEqual (a, b) {
  if (a === b) return true
  if (a === null && b === 'null') return true
  if (a === undefined && b === 'undefined') return true
  if (typeof a === 'number' && b !== '' && Number.isFinite(Number(b))) return a === Number(b)
  if (typeof a === 'boolean' && (b === 'true' || b === 'false')) return a === (b === 'true')
  return false
}

/** Cocokkan nilai field (yang boleh berupa array) dengan satu nilai filter. */
function valueMatches (fieldValue, value) {
  return Array.isArray(fieldValue)
    ? fieldValue.some(x => looseEqual(x, value))
    : looseEqual(fieldValue, value)
}

function compare (a, b) {
  if (a === b) return 0
  if (a == null) return -1
  if (b == null) return 1
  const na = Number(a); const nb = Number(b)
  if (Number.isFinite(na) && Number.isFinite(nb) &&
      (typeof a === 'number' || /^-?\d+(\.\d+)?$/.test(String(a))) &&
      (typeof b === 'number' || /^-?\d+(\.\d+)?$/.test(String(b)))) return na - nb
  return String(a).localeCompare(String(b))
}

export function matchDoc (doc, { filters, search }) {
  for (const { field, op, value } of filters) {
    const v = getField(doc, field)
    switch (op) {
      case 'eq': if (!valueMatches(v, value)) return false; break
      case 'ne': if (valueMatches(v, value)) return false; break
      case 'gt': if (!(compare(v, value) > 0)) return false; break
      case 'gte': if (!(compare(v, value) >= 0)) return false; break
      case 'lt': if (!(compare(v, value) < 0)) return false; break
      case 'lte': if (!(compare(v, value) <= 0)) return false; break
      case 'like': if (!String(v ?? '').toLowerCase().includes(value.toLowerCase())) return false; break
      case 'in': if (!value.split(',').some(x => valueMatches(v, x))) return false; break
      case 'nin': if (value.split(',').some(x => valueMatches(v, x))) return false; break
      case 'exists': if ((v !== undefined) !== (value !== 'false')) return false; break
    }
  }
  if (search) {
    const hit = Object.values(doc).some(v =>
      (typeof v === 'string' || typeof v === 'number')
        ? String(v).toLowerCase().includes(search)
        : JSON.stringify(v ?? '').toLowerCase().includes(search))
    if (!hit) return false
  }
  return true
}

/** Filter + search + sort + pagination. Mengembalikan [halamanDokumen, totalSebelumPaging]. */
export function applyQuery (docs, query) {
  let out = docs.filter(d => matchDoc(d, query))
  const total = out.length
  if (query.sort.length) {
    out = [...out].sort((a, b) => {
      for (const { field, dir } of query.sort) {
        const c = compare(getField(a, field), getField(b, field))
        if (c !== 0) return c * dir
      }
      return 0
    })
  }
  if (query.limit !== null) {
    const start = (query.page - 1) * query.limit
    out = out.slice(start, start + query.limit)
  }
  return [out, total]
}

// ---------- Validasi schema ala Mongoose (opsional, deklaratif) ----------
// Contoh: { users: { fields: { name: {type:'string', required:true},
//           age: {type:'integer', min:0, max:150} } } }
const TYPE_CHECKS = {
  string: v => typeof v === 'string',
  number: v => typeof v === 'number' && Number.isFinite(v),
  integer: v => Number.isInteger(v),
  boolean: v => typeof v === 'boolean',
  array: v => Array.isArray(v),
  object: v => isPlainObject(v)
}

export function validateDoc (doc, schema, { partial = false } = {}) {
  if (!schema) return
  const errors = []
  for (const f of schema.required || []) {
    if (doc[f] === undefined || doc[f] === null) errors.push(`"${f}" wajib diisi`)
  }
  for (const [field, ruleRaw] of Object.entries(schema.fields || {})) {
    const rule = typeof ruleRaw === 'string' ? { type: ruleRaw } : ruleRaw
    const v = doc[field]
    if (v === undefined || v === null) {
      if (rule.required && !partial) errors.push(`"${field}" wajib diisi`)
      continue
    }
    if (rule.type && !TYPE_CHECKS[rule.type]?.(v)) {
      errors.push(`"${field}" harus bertipe ${rule.type}`); continue
    }
    if (rule.enum && !rule.enum.includes(v)) errors.push(`"${field}" harus salah satu dari ${rule.enum.join(', ')}`)
    if (typeof v === 'number') {
      if (rule.min !== undefined && v < rule.min) errors.push(`"${field}" minimal ${rule.min}`)
      if (rule.max !== undefined && v > rule.max) errors.push(`"${field}" maksimal ${rule.max}`)
    }
    if (typeof v === 'string') {
      if (rule.minLength !== undefined && v.length < rule.minLength) errors.push(`"${field}" minimal ${rule.minLength} karakter`)
      if (rule.maxLength !== undefined && v.length > rule.maxLength) errors.push(`"${field}" maksimal ${rule.maxLength} karakter`)
      if (rule.match && !(new RegExp(rule.match)).test(v)) errors.push(`"${field}" format tidak sesuai`)
    }
  }
  if (errors.length) {
    throw new HttpError(400, 'VALIDATION_ERROR', errors.join('; '))
  }
}
