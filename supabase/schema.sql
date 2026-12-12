-- Jalankan di Supabase Dashboard -> SQL Editor.
-- Setiap "collection" json-server adalah satu tabel seperti ini:
-- id (text PK), data (jsonb berisi seluruh dokumen), created_at, updated_at.
-- Kolom data bisa ditanya dengan jsonb:  select data->>'name' from public.users;

create table if not exists public._jsonserver_collections (
  name       text primary key,
  created_at timestamptz not null default now()
);

-- Contoh collection bawaan. Tambahkan CREATE TABLE serupa untuk
-- collection lain yang kamu pakai (atau app akan memberi pesan jelas).
create table if not exists public.users (
  id         text primary key,
  data       jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.posts (
  id         text primary key,
  data       jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

insert into public._jsonserver_collections (name) values ('users'), ('posts')
on conflict (name) do nothing;

-- Catatan keamanan:
-- 1. App server memakai SERVICE ROLE key yang melewati RLS. JANGAN taruh key ini di browser/frontend.
-- 2. Bila kamu juga mengakses tabel ini langsung dari browser memakai anon key,
--    AKTIFKAN RLS lalu buat policy yang sesuai, misalnya:
-- alter table public.users enable row level security;
-- create policy "anon read" on public.users for select to anon using (true);
