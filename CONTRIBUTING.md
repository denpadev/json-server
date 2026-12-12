# Berkontribusi

Terima kasih sudah mau berkontribusi. Proyek ini kecil dan sengaja dibuat
tanpa dependensi inti, jadi panduan ini pun singkat.

## Menyiapkan lingkungan lokal

Butuh Node.js 20 atau lebih baru. Tidak ada langkah `npm install` untuk
core — dependensi hanya diperlukan bila kamu menguji mode tertentu
(misalnya `npm i mysql2`, `npm i pg`, atau `npm i mongodb`).

```bash
git clone https://github.com/denpadev/json-server.git
cd json-server
npm test            # seluruh test suite harus lolos sebelum & sesudah perubahan
npm start           # jalankan server lokal di http://localhost:3000
```

Untuk test SQLite dibutuhkan Node >= 22.5; di bawah itu test tersebut
dilewati secara otomatis dan tidak dianggap gagal.

## Alur perubahan

1. Buat branch dari `main`, misalnya `feat/export-csv` atau `fix/login-429`.
2. Kerjakan perubahan beserta test-nya. Bugfix sebisa mungkin didahului
   test yang gagal dulu (reproduksi), lalu diperbaiki sampai hijau.
3. Jaga prinsip proyek:
   - core tetap **zero-dependency** dan ESM,
   - kode inti (`src/router.js`, `src/app.js`, `src/utils.js`, store)
     tetap aman dimuat di edge runtime — jangan impor `node:*` secara
     statis di top-level modul yang dipakai Workers,
   - perilaku baru yang terlihat pengguna dicatat di `CHANGELOG.md`.
4. Buka pull request dengan template yang tersedia; jelaskan masalahnya,
   bukan hanya perubahannya.

## Hal yang tidak akan diterima

- Commit yang berisi kredensial, token, atau file `.env`.
- Dependensi runtime baru tanpa alasan kuat (tambah sebagai dependensi
  opsional yang dimuat dinamis bila terpaksa, seperti driver database).
- Perubahan besar tanpa test atau tanpa penjelasan di PR.

## Melaporkan bug

Pakai template issue. Sertakan versi Node, nilai `STORE`, dan langkah
reproduksi. Untuk kerentanan keamanan, ikuti `SECURITY.md` — jangan
dibuka sebagai issue publik.
