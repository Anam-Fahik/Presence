-- Presence sync backend — schema
-- See docs/sync-spec.md §5 for the reasoning behind each table.
--
-- Apply with:
--   psql "$DATABASE_URL" -f db/schema.sql
--
-- Safe to re-run: every statement is idempotent.
--
-- Design note: there is deliberately no email, name, phone or last-IP column.
-- A column that does not exist cannot accidentally be populated later.
-- Auth tables store a username, two Argon2id hashes and a wrapped data key.
-- The vault itself is ciphertext; the server cannot read a timetable or an
-- attendance record.

-- gen_random_uuid() is built in from PostgreSQL 13 onward, which every
-- supported provider meets. Only create the extension on older servers:
--   create extension if not exists pgcrypto;

-- ---------------------------------------------------------------- users

create table if not exists users (
  id          uuid primary key default gen_random_uuid(),
  username    text not null,               -- as typed, for display
  username_ci text not null,               -- lowercased, used for lookup
  auth_hash   text not null,               -- Argon2id(authKey, server_salt)
  server_salt bytea not null,              -- private, never returned by the API
  auth_salt   bytea not null,              -- public, returned pre-login
  enc_salt    bytea not null,              -- public, returned pre-login
  wrapped_dek bytea not null,              -- AES-GCM(KEK, DEK)
  created_at  timestamptz not null default now(),

  constraint users_username_ci_key unique (username_ci),
  constraint users_username_len check (char_length(username) between 3 and 24),
  constraint users_username_charset check (username_ci ~ '^[a-z0-9_-]+$')
);

-- ---------------------------------------------------------------- vaults

-- One encrypted document per user. No per-row merge across devices.
create table if not exists vaults (
  user_id    uuid primary key references users (id) on delete cascade,
  version    integer not null default 1,
  nonce      bytea not null,               -- 12-byte AES-GCM nonce
  ciphertext bytea not null,
  updated_at timestamptz not null default now(),

  constraint vaults_version_positive check (version > 0)
);

-- ---------------------------------------------------------------- sessions

-- Serverless has no shared memory, so sessions live in Postgres.
-- Only the SHA-256 of the token is stored; a dump cannot be replayed as a login.
create table if not exists sessions (
  token_hash text primary key,
  user_id    uuid not null references users (id) on delete cascade,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);

create index if not exists sessions_user_id_idx on sessions (user_id);
create index if not exists sessions_expires_at_idx on sessions (expires_at);

-- ---------------------------------------------------------- login_attempts

-- Fixed-window counter used to throttle credential stuffing.
-- bucket is 'u:<username_ci>' or 'i:<sha256(ip)>' — never a raw IP.
create table if not exists login_attempts (
  bucket       text not null,
  window_start timestamptz not null,
  count        integer not null default 0,

  primary key (bucket, window_start)
);

create index if not exists login_attempts_window_idx on login_attempts (window_start);

-- ---------------------------------------------------------------- cleanup

-- Run periodically (a Nitro scheduled task on Vercel, or manually):
--
--   delete from sessions        where expires_at < now();
--   delete from login_attempts  where window_start < now() - interval '1 day';
