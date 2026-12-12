# json-server

![Node.js](https://img.shields.io/badge/node-%3E%3D20-brightgreen)
![Lisensi](https://img.shields.io/badge/license-ISC-green)
![Dependensi](https://img.shields.io/badge/dependencies-0-brightgreen)

API mock berbasis REST dengan database JSON/SQL yang bisa diganti-ganti.
Ditujukan untuk prototyping frontend, demo, dan backend kecil yang tidak
perlu setup database terpisah — cukup satu perintah, langsung dapat
endpoint CRUD, dashboard admin, dan (bila mau) login khusus admin.

Dibuat dan dirawat oleh **[denpadev](https://github.com/denpadev)**.

Versi lama (1.x) hanya bisa membaca dan menulis satu file JSON lewat
`GET /` dan `POST /`. Versi 2.x dirombak total: tanpa dependensi npm sama
sekali di core, ditulis dengan ESM modern, dan bisa berjalan di lokal,
Docker, Vercel, Cloudflare Workers, maupun VPS.

## Daftar isi

- [Fitur](#fitur)
- [Mulai cepat](#mulai-cepat)
- [Konsep data](#konsep-data)
- [REST API](#rest-api)
- [Dashboard admin](#dashboard-admin)
- [Login admin dan keamanan](#login-admin-dan-keamanan)
- [Pilihan database](#pilihan-database)
- [MongoDB](#mongodb)
- [Supabase](#supabase)
- [MySQL, MariaDB, dan PostgreSQL](#mysql-mariadb-dan-postgresql)
- [Validasi schema](#validasi-schema)
- [Deployment](#deployment)
- [Konfigurasi](#konfigurasi)
- [Dipakai sebagai library](#dipakai-sebagai-library)
- [Struktur proyek](#struktur-proyek)
- [Pengembangan](#pengembangan)
- [Migrasi dari versi 1.x](#migrasi-dari-versi-1x)
- [Kredit dan lisensi](#kredit-dan-lisensi)

## Fitur

- CRUD lengkap per collection: list, get, create, replace (PUT), patch,
  delete, termasuk operasi batch.
- Query: filter dengan operator (`_gte`, `_like`, `_in`, dan kawan-kawan),
  pencarian teks, sort multi-field, pagination, dan filter bersarang
  (dot-path, misalnya `address.city`).
- Dashboard admin di `/admin` untuk mengelola collection dan record
  tanpa perlu menyentuh file secara manual.
- Login khusus admin (password ter-hash PBKDF2, token sesi, cookie
  httpOnly) dan API key master sebagai alternatif.
- Tujuh pilihan penyimpanan: file JSON lokal, SQLite, memory, Supabase,
  MongoDB, MySQL/MariaDB, dan PostgreSQL.
- Validasi schema opsional ala Mongoose dan timestamps otomatis.
- Export/import seluruh database dalam satu file JSON.
- Zero-dependency di core. Driver database (MongoDB/MySQL/PostgreSQL)
  bersifat opsional dan hanya dimuat bila store tersebut dipakai.

## Mulai cepat

Prasyarat: Node.js 20 atau lebih baru. Tidak ada langkah `npm install`
untuk menjalankan core.

```bash
git clone https://github.com/denpadev/json-server.git
cd json-server
npm start
```

Server berjalan di `http://localhost:3000`. Dashboard admin ada di
`/admin`, daftar collection di `/api`, dan export database di `/db`.

Coba CRUD lewat curl:

```bash
# Buat dokumen
curl -X POST localhost:3000/api/users \
  -H 'Content-Type: application/json' \
  -d '{"name":"Andi","email":"andi@mail.id","age":29}'

# Ambil daftar (dengan filter dan pagination)
curl 'localhost:3000/api/users?age_gte=25&_sort=age&_order=desc&_page=1&_limit=10'

# Ubah sebagian data
curl -X PATCH localhost:3000/api/users/1 \
  -H 'Content-Type: application/json' -d '{"age":30}'

# Hapus
curl -X DELETE localhost:3000/api/users/1
```

Untuk pengembangan dengan auto-restart tersedia `npm run dev`
(`node --watch`). Contoh data siap impor ada di
[`examples/sample-db.json`](examples/sample-db.json).

## Konsep data

Data terdiri dari **collection** (kumpulan dokumen) dan **dokumen**
(object JSON) yang wajib punya field `id` di dalamnya.

```json
{
  "users": [
    { "id": 1, "name": "Andi" },
    { "id": 2, "name": "Budi" }
  ],
  "posts": [
    { "id": 1, "userId": 1, "title": "Halo dunia" }
  ]
}
```

Beberapa hal yang perlu diketahui:

- Bila `id` tidak dikirim saat create, id dibuat otomatis: angka urut
  untuk collection numerik, UUID untuk yang bukan.
- Field `_id` (gaya Mongo/Mongoose) diterima dan otomatis diubah
  menjadi `id`, begitu sebaliknya pada store MongoDB.
- `createdAt` dan `updatedAt` ditambahkan otomatis, kecuali bila
  `TIMESTAMPS=false`.
- Nama collection hanya boleh berisi huruf, angka, `-`, dan `_`,
  maksimal 64 karakter, dan tidak boleh diawali `_` (awalan tersebut
  dipakai untuk endpoint internal seperti `_import`).

## REST API

Prefix `/api` boleh dihilangkan; `GET /users` berfungsi sama dengan
`GET /api/users`.

| Method | Endpoint | Keterangan |
|---|---|---|
| GET | `/api/:collection` | Ambil daftar dokumen (dengan query) |
| GET | `/api/:collection/:id` | Ambil satu dokumen |
| POST | `/api/:collection` | Buat dokumen. Body array berarti buat banyak sekaligus |
| PUT | `/api/:collection/:id` | Ganti seluruh dokumen (upsert bila belum ada) |
| PATCH | `/api/:collection/:id` | Ubah sebagian field |
| DELETE | `/api/:collection/:id` | Hapus satu dokumen |
| DELETE | `/api/:collection` | Kosongkan satu collection |
| POST | `/api/:collection/batch` | Buat banyak: `{"docs":[…]}` atau array langsung |
| PATCH | `/api/:collection/batch` | Ubah banyak: `{"docs":[{"id":…}]}` |
| DELETE | `/api/:collection/batch` | Hapus banyak: `{"ids":[…]}` |
| GET | `/api` | Daftar collection beserta jumlah dokumen |
| GET | `/api/_collections` | Sama, dalam format dashboard (khusus admin bila auth aktif) |
| POST | `/api/_collections` | Buat collection kosong: `{"name":"tags"}` |
| DELETE | `/api/_collections/:name` | Hapus collection beserta isinya |
| GET | `/api/_stats` | Ringkasan isi database (khusus admin bila auth aktif) |
| GET | `/api/_export` / `/db` | Export seluruh database (khusus admin bila auth aktif) |
| POST | `/api/_import` | Impor: `{"mode":"replace"\|"merge","data":{…}}` |
| POST / PUT | `/db` | Ganti seluruh isi database |
| POST | `/api/_auth/login` | Login admin, lihat bagian berikutnya |
| GET | `/api/_auth/me` | Cek sesi yang sedang login |
| POST | `/api/_auth/logout` | Keluar (menghapus cookie sesi) |
| GET | `/health` | Status server |
| GET | `/admin` | Dashboard admin |

Respons daftar memakai envelope:

```json
{
  "data": [{ "id": 1, "name": "Andi" }],
  "meta": { "collection": "users", "total": 42, "page": 1, "limit": 10, "pages": 5 }
}
```

Header `X-Total-Count` selalu disertakan. Tambahkan `?bare=1` bila
klienmu mengharapkan array polos (kompatibel json-server versi lama).

Error selalu berbentuk `{ "error": "...", "code": "..." }` dengan kode
antara lain `VALIDATION_ERROR`, `NOT_FOUND`, `DUPLICATE_ID`,
`UNAUTHORIZED`, `INVALID_CREDENTIALS`, dan `RATE_LIMITED`.

### Query

| Parameter | Contoh | Keterangan |
|---|---|---|
| `field=nilai` | `?role=admin` | Sama dengan |
| `field_ne`, `_gt`, `_gte`, `_lt`, `_lte` | `?age_gte=30` | Perbandingan |
| `field_like` | `?name_like=andi` | Mengandung teks (case-insensitive) |
| `field_in` / `field_nin` | `?role_in=admin,editor` | Termasuk daftar; juga bekerja pada field array |
| `field_exists` | `?email_exists=false` | Field ada atau tidak ada |
| `address.city` | `?address.city=Jakarta` | Field bersarang |
| `_search` / `q` | `?_search=andi` | Cari di semua field dokumen |
| `_sort`, `_order` | `?_sort=age,name&_order=desc,asc` | Urutkan (awalan `-` juga bisa: `_sort=-age`) |
| `_page`, `_limit` | `?_page=2&_limit=10` | Pagination |

Parameter filter yang sama bila diulang bersifat OR:
`?role=admin&role=editor` mengembalikan dokumen dengan salah satu
kedua nilai tersebut.

## Dashboard admin

Buka `/admin` di browser. Dashboard adalah satu halaman HTML mandiri
(tanpa framework dan tanpa aset eksternal) yang menyediakan:

- daftar collection beserta jumlah record,
- tabel record dengan pencarian dan pagination,
- tambah/edit record lewat form field atau editor JSON,
- buat dan drop collection,
- export seluruh database ke file dan import file JSON (mode replace),
- form login admin di header bila autentikasi dikonfigurasi.

## Login admin dan keamanan

Tanpa kredensial apa pun, server berjalan dalam **mode terbuka**:
semua orang bisa membaca dan menulis. Mode ini hanya layak untuk
pengembangan lokal. Untuk deployment yang lebih serius, aktifkan login
admin:

```bash
# 1. Buat hash password (jangan commit password aslinya)
ADMIN_PASSWORD='password-ku' npm run hash-password
# atau: node scripts/hash-password.mjs 'password-ku'

# 2. Isi environment berikut (di shell, file .env, atau secret manager)
ADMIN_USER=denpadev
ADMIN_PASSWORD_HASH=pbkdf2$210000$...$...
AUTH_SECRET=<string acak, minimal 32 karakter>
npm start
```

Cara kerjanya:

- `POST /api/_auth/login` menerima `{"username": "...", "password": "..."}`.
  Bila benar, server menerbitkan token sesi HS256 (format JWT) yang
  berlaku sampai `AUTH_TTL_SECONDS` (default 24 jam), sekaligus memasang
  cookie `httpOnly` yang dipakai dashboard.
- Token yang sama bisa dikirim sebagai `Authorization: Bearer <token>`
  untuk akses API dari luar browser.
- `API_KEY` lama tetap berfungsi sebagai kunci master
  (`x-api-key: ...`) dan cocok untuk integrasi antar-server.
- Login yang gagal dibatasi: setelah 5 kali gagal dari satu IP, login
  dikunci 10 menit (respons `429`).

Bila kredensial tercatat, perilaku keamanannya:

| Aksi | Tanpa login |
|---|---|
| Baca collection publik (`GET /api/users`) | Boleh, kecuali `REQUIRE_AUTH=true` |
| Semua operasi tulis (POST/PUT/PATCH/DELETE) | Wajib admin |
| Export database (`GET /db`, `/api/_export`), statistik, daftar collection admin | Wajib admin |
| Import, drop collection, ganti seluruh database | Wajib admin |

Hal lain yang sudah dikerjakan untuk mengurangi risiko: password
diverifikasi dengan PBKDF2 (210 ribu iterasi), perbandingan rahasia
memakai perbandingan waktu-konstan, identifier SQL selalu di-quote dan
nilainya diparameterisasi, nama collection divalidasi ketat (termasuk
menolak nama yang bisa mencemari prototipe), ukuran body dibatasi,
dan semua respons membawa security headers (`nosniff`, `DENY` untuk
framing, CSP untuk dashboard). Detail error internal disembunyikan
saat `NODE_ENV=production`, dan CORS otomatis memantulkan origin
request bila auth aktif tetapi `CORS_ORIGIN` belum diset.

Satu catatan yang perlu disampaikan apa adanya: **tidak ada sistem
yang mustahil diretas**, termasuk proyek ini. Perlindungan di atas
adalah pengerasan standar, bukan jaminan. Kamu tetap perlu menjalankan
server di balik HTTPS, memakai `AUTH_SECRET` dan password yang kuat
serta unik, membatasi `CORS_ORIGIN` ke domain frontend-mu, dan
memperbarui runtime secara berkala. Kebijakan pelaporan kerentanan
ada di [`SECURITY.md`](SECURITY.md).

## Pilihan database

Store dipilih lewat environment variable `STORE`. Tanpa nilai itu,
server mendeteksi dari variabel yang tersedia, dan sebagai jalan
terakhir memakai file JSON lokal.

| Store | Nilai `STORE` | Persisten | Keterangan |
|---|---|---|---|
| File JSON lokal | `file` | Ya | Default di lokal, VPS, dan Docker |
| SQLite | `sqlite` | Ya | Memakai `node:sqlite` bawaan Node >= 22.5, tanpa driver |
| Memory | `memory` | Tidak | Untuk Vercel/serverless dan testing |
| Supabase | `supabase` | Ya | Lewat REST PostgREST, tanpa SDK |
| MongoDB | `mongo` | Ya | Lewat driver resmi `mongodb` (opsional) |
| MySQL/MariaDB | `sql` | Ya | Driver `mysql2` opsional, atau mode bridge |
| PostgreSQL | `sql` | Ya | Driver `pg` opsional, atau mode bridge |

> Filesystem di Vercel dan Workers bersifat sementara. Untuk
> deployment serverless yang datanya harus bertahan, gunakan store
> `supabase`, `mongo`, atau `sql`.

## MongoDB

Store ini memakai driver resmi `mongodb` — driver yang sama menjadi
fondasi Mongoose. Driver bersifat opsional: core tidak menginstalnya,
dan server akan memberi pesan jelas bila driver belum ada.

```bash
npm install mongodb
STORE=mongo MONGODB_URL=mongodb://user:password@localhost:27017/namadatabase npm start
# Atlas: MONGODB_URL=mongodb+srv://user:password@cluster.mongodb.net/namadatabase
```

Pemetaan datanya mengikuti konvensi Mongo:

- Setiap collection json-server adalah satu collection MongoDB.
- Field `id` pada API disimpan sebagai `_id` di MongoDB. Nilai yang
  berbentuk 24 karakter heksadesimal disimpan sebagai ObjectId asli;
  nilai numerik dan string lain disimpan apa adanya.
- Bila kamu sudah punya collection dari aplikasi Mongoose, dokumennya
  bisa langsung dibaca: `_id` akan diekspos sebagai `id`, dan field
  lain dipertahankan utuh. Skema Mongoose yang sudah ada
  tetap berlaku di sisi aplikasi Mongoose-mu; lapisan ini schemaless.

Catatan: ObjectId yang dibaca dari Mongo selalu kembali sebagai string
heksadesimal pada API, sesuai konvensi Mongoose (`doc.id`).

## Supabase

Tidak perlu SDK — store ini berbicara langsung dengan REST API
PostgREST milik Supabase.

1. Di dashboard Supabase, buka **SQL Editor** dan jalankan isi
   [`supabase/schema.sql`](supabase/schema.sql). File itu membuat
   tabel contoh `users`, `posts`, dan registry `_jsonserver_collections`.
2. Salin Project URL dan service_role key (Settings → API), lalu:

   ```bash
   STORE=supabase
   SUPABASE_URL=https://xxxx.supabase.co
   SUPABASE_SERVICE_ROLE_KEY=eyJ...
   ```

Setiap collection adalah satu tabel dengan kolom `id` (text),
`data` (jsonb berisi dokumen utuh), `created_at`, dan `updated_at`.
Dokumen tetap bisa ditanya lewat kolom JSON tersebut, misalnya
`select data->>'name' from public.users;`. Untuk collection lain,
tambahkan tabel serupa — contohnya ada di komentar `schema.sql`.

Service role key melewati RLS, jadi gunakan hanya di server. Jangan
pernah menaruhnya di frontend.

## MySQL, MariaDB, dan PostgreSQL

Ada dua cara menghubungkan:

**Langsung, dengan driver opsional.** Core tetap tanpa dependensi;
driver hanya dimuat bila mode ini dipakai:

```bash
npm install mysql2        # atau: npm install pg
STORE=sql DATABASE_URL=mysql://root:password@localhost:3306/namadatabase npm start
```

Setiap collection menjadi tabel sungguhan (`id` primary key, `data`
JSON/JSONB, timestamps). Tabel-tabel ini bisa dibuka dan diedit dari
phpMyAdmin seperti biasa, karena phpMyAdmin dan server REST berbagi
data yang sama. Registry collection disimpan di tabel
`_jsonserver_collections`.

**Lewat HTTP bridge**, untuk deployment serverless yang database
SQL-nya berada di tempat lain. Bridge kecil sudah disediakan di
[`examples/sql-bridge/`](examples/sql-bridge/); di sisi utama cukup:

```bash
STORE=sql DATABASE_URL=https://bridge.example.com npm start
```

## Validasi schema

Schema bersifat opsional dan didefinisikan saat memakai server sebagai
library (lihat bagian library di bawah). Bentuknya sengaja mirip
Mongoose:

```js
schemas: {
  users: {
    required: ['name', 'email'],
    fields: {
      name:  { type: 'string', required: true, minLength: 2 },
      email: { type: 'string', match: '^[^@\\s]+@[^@\\s]+$' },
      age:   { type: 'integer', min: 0, max: 150 },
      role:  { type: 'string', enum: ['admin', 'editor', 'viewer'] }
    }
  }
}
```

Tipe yang didukung: `string`, `number`, `integer`, `boolean`, `array`,
dan `object`. Aturannya: `required`, `min`, `max`, `minLength`,
`maxLength`, `enum`, dan `match` (regex). Pelanggaran menghasilkan
respons `400 VALIDATION_ERROR` — termasuk pada jalur import dan batch,
bukan hanya create biasa.

## Deployment

### Vercel

Impor repo ini ke Vercel, atau lewat CLI:

```bash
npm i -g vercel && vercel
```

Tidak ada build step: `vercel.json` me-rewrite semua route ke fungsi
serverless di `api/index.js`. Filesystem Vercel tidak persisten,
jadi default store di sana adalah `memory`. Untuk data yang bertahan
setelah redeploy, set di Environment Variables Vercel:

```text
STORE=supabase
SUPABASE_URL=https://xxxx.supabase.co
SUPABASE_SERVICE_ROLE_KEY=eyJ...
ADMIN_USER=denpadev
ADMIN_PASSWORD_HASH=pbkdf2$...
AUTH_SECRET=<string acak yang panjang>
```

### Docker

```bash
docker compose up -d --build
```

Image memakai `node:24-alpine`, berjalan sebagai user non-root, dan
data disimpan di volume `./database`.

### Cloudflare Workers

```bash
npx wrangler dev worker.js
npx wrangler deploy worker.js
```

Workers hanya mendukung store `memory` dan `supabase` — `file`,
`sqlite`, `mongo`, dan `sql` langsung membutuhkan runtime Node.
Bun dan Deno bisa menjalankan `node src/server.js` seperti biasa,
dengan catatan serupa untuk store yang butuh API Node khusus.

### VPS biasa

Cukup jalankan sebagai proses Node, misalnya lewat systemd atau PM2:

```bash
PORT=3000 STORE=file npm start
```

## Konfigurasi

Semua konfigurasi lewat environment variable. Rincian contohnya ada
di [`.env.example`](.env.example).

| Variabel | Default | Keterangan |
|---|---|---|
| `STORE` | `file` (lokal) | `file`, `sqlite`, `memory`, `supabase`, `mongo`, `sql` |
| `DB_FILE` | `./database/database.json` | Path file JSON pada store `file` |
| `SQLITE_FILE` | `./database/database.sqlite` | Path file SQLite pada store `sqlite` |
| `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` | — | Kredensial Supabase |
| `MONGODB_URL`, `MONGODB_DB` | — | Koneksi MongoDB; nama database boleh dari connection string |
| `DATABASE_URL` | — | `mysql://…`, `postgres://…`, atau URL bridge HTTPS |
| `SQL_KEY` / `BRIDGE_KEY` | — | Kunci header bridge HTTP |
| `ADMIN_USER` | `admin` | Username untuk login admin |
| `ADMIN_PASSWORD_HASH` | — | Hash PBKDF2 hasil `npm run hash-password` |
| `ADMIN_PASSWORD` | — | Plaintext; hanya untuk lokal, abaikan di production |
| `AUTH_SECRET` | — | Rahasia penanda tangan token; wajib kuat di production |
| `AUTH_TTL_SECONDS` | `86400` | Masa berlaku token sesi (detik) |
| `API_KEY` (`ADMIN_KEY`) | — | Kunci master alternatif selain login password |
| `REQUIRE_AUTH` | `false` | `true` berarti semua endpoint, termasuk baca, wajib login/API key |
| `CORS_ORIGIN` | `*`, atau reflect bila auth aktif | Origin yang diizinkan |
| `MAX_BODY_BYTES` | `1000000` | Batas ukuran body request |
| `TIMESTAMPS` | `true` | `false` untuk tidak membuat `createdAt`/`updatedAt` |
| `NODE_ENV` | — | `production` menyembunyikan detail error internal |
| `PORT`, `HOST` | `3000`, `0.0.0.0` | Alamat bind server |

Typo pada `STORE` (misalnya `supabse`) membuat server gagal mulai
dengan pesan yang jelas. Sengaja begitu: jatuh diam-diam ke file JSON
berarti aplikasi menulis ke database yang salah.

## Dipakai sebagai library

Inti aplikasi tidak terikat ke satu runtime. Ada handler Node HTTP
dan handler Web Standard (`Request`/`Response`), sehingga bisa
dibenamkan ke server sendiri atau diuji tanpa HTTP sungguhan:

```js
import { createApp, createStore } from './src/index.js'

// Server Node biasa
const app = createApp({ store: 'sqlite' })
app.listen(3000)

// Web Standard (Workers, Deno, Bun edge, testing)
const res = await app.handleFetch(new Request('http://localhost/api/users', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ name: 'Andi' })
}))
```

Store-nya juga bisa dipakai langsung tanpa lewat HTTP:

```js
const store = await createStore('mongo', { url: process.env.MONGODB_URL })
await store.put('users', { id: 1, name: 'Andi' })
console.log(await store.all('users'))
```

## Struktur proyek

```text
.
├── index.js                  entry lama: `node index.js` menjalankan server
├── src/
│   ├── server.js             entry server lokal/VPS/Docker
│   ├── app.js                createApp(): handler Node + Web Standard
│   ├── router.js             seluruh logika REST, CRUD, dan auth
│   ├── auth.js               hash password PBKDF2 dan token HS256
│   ├── admin.js              dashboard /admin (satu file HTML)
│   ├── utils.js              id, query, filter/sort, validasi schema
│   ├── index.js              ekspor untuk dipakai sebagai library
│   └── store/
│       ├── index.js          factory store + resolusi konfigurasi env
│       ├── file.js           file JSON lokal (tulis atomik)
│       ├── sqlite.js         SQLite via node:sqlite
│       ├── memory.js         in-memory (serverless dan testing)
│       ├── supabase.js       Supabase via PostgREST
│       ├── mongo.js          MongoDB via driver resmi mongodb
│       └── sql.js            MySQL/MariaDB/PostgreSQL langsung / bridge
├── scripts/
│   └── hash-password.mjs     membuat ADMIN_PASSWORD_HASH
├── api/index.js              entry Vercel
├── worker.js                 entry Cloudflare Workers
├── supabase/schema.sql       skema tabel untuk Supabase
├── examples/
│   ├── sample-db.json        data contoh siap impor
│   └── sql-bridge/           contoh bridge HTTP ke MySQL (phpMyAdmin)
├── test/                     test suite (node:test, tanpa dependensi)
├── .github/                  workflow CI dan template issue/PR
├── database/database.json    data lokal pada store file
├── Dockerfile
├── docker-compose.yml
├── vercel.json
└── .env.example
```

## Pengembangan

```bash
npm test            # menjalankan seluruh test suite
npm run check       # pemeriksaan sintaks file utama
npm run hash-password
```

Test suite mencakup CRUD dan query, batch, import, autentikasi dan
rate-limit login, persistensi file dan SQLite, store Supabase dan
bridge dengan `fetch` tiruan, serta MongoDB dengan Db tiruan.
Panduan kontribusi ada di [`CONTRIBUTING.md`](CONTRIBUTING.md), dan
perubahan antarversi dicatat di [`CHANGELOG.md`](CHANGELOG.md).

## Migrasi dari versi 1.x

Format `database/database.json` lama tetap dipakai apa adanya —
server versi baru langsung membacanya.

| Versi lama | Versi baru |
|---|---|
| `GET /` membaca file mentah | `GET /db`, atau `GET /` dengan header `Accept: application/json` |
| `POST /` menulis file | `POST /db` atau `POST /api/_import` |
| — | CRUD per collection di `/api/:collection/:id` |
| — | Dashboard `/admin`, login admin, dan store MongoDB/MySQL/PostgreSQL |

Route tanpa prefix tetap berfungsi: `GET /users`, `POST /users`, dst.

## Kredit dan lisensi

Dibuat dan dirawat oleh **denpadev** — https://github.com/denpadev

Lisensi ISC. Singkatnya: bebas memakai, menyalin, mengubah, dan
membagikan perangkat lunak ini, dengan atau tanpa atribusi, atas
risiko sendiri. Teks lengkapnya mengikuti isi file lisensi standar ISC.
Untuk melaporkan kerentanan, lihat [`SECURITY.md`](SECURITY.md).
