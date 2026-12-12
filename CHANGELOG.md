# Changelog

Semua perubahan penting proyek ini dicatat di file ini.
Format mengikuti [Keep a Changelog](https://keepachangelog.com/id/1.1.0/),
dan proyek ini menggunakan [Semantic Versioning](https://semver.org/lang/id/).

## [2.1.0]

### Ditambahkan

- Login admin: `POST /api/_auth/login` dengan password ter-hash PBKDF2,
  token sesi HS256, cookie httpOnly, dan rate-limit percobaan login.
  Endpoint sensitif (export database, daftar/drop collection, import)
  kini khusus admin bila kredensial dikonfigurasi.
- Store MongoDB (`STORE=mongo`) lewat driver resmi `mongodb`,
  dengan pemetaan `_id` ↔ `id` ala Mongoose.
- Security headers (CSP khusus dashboard, `nosniff`, `DENY` framing,
  `no-referrer`, `no-store`) dan penyembunyian detail error di production.
- Script `npm run hash-password` untuk membuat `ADMIN_PASSWORD_HASH`.
- Template GitHub (CI, issue, pull request) serta `SECURITY.md` dan
  `CONTRIBUTING.md`.

### Diubah

- Bila autentikasi aktif tetapi `CORS_ORIGIN` belum diset, origin request
  kini dipantulkan (reflect) alih-alih wildcard `*`.
- `npm test` kini hijau juga di Node 20 (test SQLite dilewati bila
  `node:sqlite` belum tersedia).

## [2.0.0]

### Ditambahkan

- Tulis ulang total dari versi 1.x: zero-dependency, ESM, Node >= 20.
- CRUD lengkap per collection termasuk batch, filter operator, search,
  sort, pagination, validasi schema opsional, dan timestamps.
- Dashboard admin di `/admin`, export/import database.
- Store: file JSON, SQLite (`node:sqlite`), memory, Supabase, serta
  MySQL/MariaDB/PostgreSQL (driver opsional atau HTTP bridge).
- Entry point Vercel (`api/index.js`), Cloudflare Workers (`worker.js`),
  dan Docker.

### Dihapus

- Dependensi Express dan paket `fs` dari versi lama.

## [1.0.0]

- Versi awal: `GET /` dan `POST /` untuk membaca/menulis satu file JSON.
