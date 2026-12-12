# Kebijakan keamanan

## Versi yang didukung

| Versi | Didukung |
|---|---|
| 2.x   | Ya       |
| 1.x   | Tidak    |

## Melaporkan kerentanan

Jangan membuka issue publik untuk kerentanan keamanan.

Cara yang disarankan:

1. Buka **Security Advisory** privat melalui tab *Security* di repo GitHub ini, atau
2. Hubungi maintainer (**denpadev**) lewat profil GitHub: https://github.com/denpadev

Sertakan deskripsi masalah, langkah reproduksi, dan dampak yang kamu perkirakan.
Pengakuan dan perbaikan akan diupayakan secepat yang maintainer bisa — proyek ini
dikelola secara personal, bukan tim keamanan perusahaan.

## Cakupan pengerasan bawaan

Beberapa hal yang sudah dilakukan proyek, dan batas-batasnya:

- Password admin disimpan sebagai hash PBKDF2; token sesi ditandatangani HMAC
  dan dapat kedaluwarsa. Login dibatasi 5 percobaan gagal per IP per 10 menit.
- Request tulis dan endpoint sensitif (export, import, drop collection) hanya
  untuk admin bila kredensial dikonfigurasi. Baca collection publik bisa
  dikunci penuh dengan `REQUIRE_AUTH=true`.
- Identifikasi SQL selalu di-quote dan nilai selalu diparameterisasi;
  nama collection divalidasi ketat; body request dibatasi ukurannya.
- Security headers dipasang pada semua respons; detail error internal
  disembunyikan saat `NODE_ENV=production`.

Yang **tidak** bisa dilakukan proyek ini untukmu:

- Mengganti rahasia yang lemah. Gunakan `AUTH_SECRET` acak yang panjang,
  password admin yang kuat dan unik, serta `CORS_ORIGIN` yang spesifik
  untuk domain frontend-mu.
- Menyediakan TLS. Jalankan di balik HTTPS (Vercel, Cloudflare, reverse proxy)
  agar token dan password tidak terkirim sebagai teks biasa.
- Menjamin "tidak bisa diretas siapa pun". Tidak ada sistem seperti itu —
  termasuk proyek ini. Yang bisa dilakukan adalah mengurangi permukaan
  serangan dan memperbarui dependensi/runtime secara berkala.
- Rate-limit login bersifat in-memory per instance; pada deployment
  multi-instance, batasi juga dari sisi provider/proxy-mu.
