import { argon2id } from "hash-wasm";
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { getSql } from "./db.server";

/**
 * Server half of the sync credential scheme (docs/api-contract.md).
 *
 * The browser sends `authKey = Argon2id(password, authSalt)` and never the
 * password. The server stores `Argon2id(authKey, serverSalt)`, so a database
 * dump is not directly usable as a login and the vault key cannot be derived
 * from anything stored here.
 */

const KDF = {
  parallelism: 1,
  iterations: 2,
  memorySize: 19456,
  hashLength: 32,
} as const;

export const SESSION_COOKIE = "presence_session";
const SESSION_MAX_AGE = 60 * 60 * 24 * 30;
const WINDOW_MINUTES = 15;
const MAX_BODY = 1_048_576;

export const LIMITS = {
  salts: 30,
  register: 5,
  loginPerUser: 5,
  loginPerIp: 20,
  delete: 5,
};

const USERNAME_RE = /^[a-z0-9_-]{3,24}$/;
const BASE64_RE = /^[A-Za-z0-9+/]+={0,2}$/;

// ---------------------------------------------------------------- responses

const JSON_HEADERS = {
  "content-type": "application/json; charset=utf-8",
  "cache-control": "no-store",
};

export function json(body: unknown, status = 200, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...JSON_HEADERS, ...headers },
  });
}

export function fail(
  code: string,
  status: number,
  message: string,
  extra: Record<string, unknown> = {},
  headers: Record<string, string> = {},
) {
  return json({ error: { code, message }, ...extra }, status, headers);
}

/** Returns a parsed object, or the error Response to return as-is. */
export async function readJson(
  request: Request,
  maxBytes = MAX_BODY,
): Promise<Record<string, unknown> | Response> {
  const type = request.headers.get("content-type") ?? "";
  if (!type.toLowerCase().includes("application/json")) {
    return fail("invalid_request", 415, "Expected an application/json body.");
  }

  const text = await request.text();
  if (text.length > maxBytes) {
    return fail("payload_too_large", 413, "That request is too large.");
  }

  try {
    const parsed: unknown = JSON.parse(text);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      return fail("invalid_request", 400, "That request body is not a JSON object.");
    }
    return parsed as Record<string, unknown>;
  } catch {
    return fail("invalid_request", 400, "That request body is not valid JSON.");
  }
}

// ------------------------------------------------------------------ encoding

/** Base64 of `bytes` decoded, or null when it is not valid base64 of that size. */
export function decodeFixed(value: unknown, bytes: number): Buffer | null {
  if (typeof value !== "string" || value.length === 0 || !BASE64_RE.test(value)) return null;
  const buffer = Buffer.from(value, "base64");
  return buffer.length === bytes ? buffer : null;
}

export function decodeBounded(value: unknown, min: number, max: number): Buffer | null {
  if (typeof value !== "string" || value.length === 0 || !BASE64_RE.test(value)) return null;
  const buffer = Buffer.from(value, "base64");
  return buffer.length >= min && buffer.length <= max ? buffer : null;
}

export function toBase64(buffer: Buffer): string {
  return buffer.toString("base64");
}

/** Only the SHA-256 of a session token is stored, so a dump cannot be replayed. */
function tokenHash(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

// --------------------------------------------------------------------- argon

async function argon2(secret: string, salt: Buffer): Promise<Buffer> {
  const result = (await argon2id({
    password: secret,
    salt: new Uint8Array(salt),
    ...KDF,
    outputType: "binary",
  })) as Uint8Array;
  return Buffer.from(result);
}

export async function hashAuthKey(authKey: string, salt: Buffer): Promise<string> {
  return toBase64(await argon2(authKey, salt));
}

export function constantTimeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

/** Burns the same Argon2 work a real account would, so timing does not leak. */
const DUMMY_SALT = Buffer.alloc(16, 7);
export async function burnAuthKeyTime(authKey: string): Promise<void> {
  await argon2(authKey, DUMMY_SALT);
}

// ------------------------------------------------------------------ identity

export function normalizeUsername(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const value = raw.trim().toLowerCase();
  return USERNAME_RE.test(value) ? value : null;
}

export function usernameProblem(raw: unknown): string | null {
  if (typeof raw !== "string" || raw.trim().length === 0) return "Enter a username.";
  const value = raw.trim().toLowerCase();
  if (value.length < 3) return "Use at least 3 characters.";
  if (value.length > 24) return "Use at most 24 characters.";
  if (!USERNAME_RE.test(value)) return "Use only letters, numbers, - and _.";
  return null;
}

/**
 * Deterministic stand-in salts for usernames that do not exist, so the endpoint
 * answers identically either way and cannot be used to enumerate accounts.
 */
export function decoySalts(username: string): { authSalt: string; encSalt: string } {
  const secret = process.env.DATABASE_URL ?? "presence";
  const digest = createHmac("sha256", secret).update(`salt:${username}`).digest();
  return {
    authSalt: digest.subarray(0, 16).toString("base64"),
    encSalt: digest.subarray(16, 32).toString("base64"),
  };
}

// ------------------------------------------------------------------ sessions

function clientIp(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for") ?? "";
  const raw =
    forwarded.split(",")[0]?.trim() ||
    request.headers.get("x-real-ip") ||
    request.headers.get("cf-connecting-ip") ||
    "unknown";
  return createHash("sha256").update(`ip:${raw}`).digest("hex").slice(0, 32);
}

export function ipBucket(request: Request): string {
  return `i:${clientIp(request)}`;
}

export function userBucket(username: string): string {
  return `u:${username}`;
}

function cookieFor(request: Request, token: string, maxAge: number): string {
  const secure = new URL(request.url).protocol === "https:" ? "; Secure" : "";
  return `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure}`;
}

export async function createSession(request: Request, userId: string) {
  const sql = getSql();
  const token = randomBytes(32).toString("base64url");
  const expires = new Date(Date.now() + SESSION_MAX_AGE * 1000).toISOString();

  await sql`
    insert into sessions (token_hash, user_id, expires_at)
    values (${tokenHash(token)}, ${userId}, ${expires})
  `;

  return {
    token,
    cookie: cookieFor(request, token, SESSION_MAX_AGE),
    clearCookie: cookieFor(request, "", 0),
  };
}

export function clearedCookie(request: Request) {
  return cookieFor(request, "", 0);
}

export function sessionToken(request: Request): string | null {
  const header = request.headers.get("cookie");
  if (!header) return null;
  for (const part of header.split(";")) {
    const [name, ...rest] = part.trim().split("=");
    if (name === SESSION_COOKIE) {
      const value = rest.join("=");
      return value.length > 0 ? value : null;
    }
  }
  return null;
}

export type SessionUser = { id: string; username: string };

export async function currentUser(request: Request): Promise<SessionUser | null> {
  const token = sessionToken(request);
  if (!token) return null;

  const sql = getSql();
  const rows = (await sql`
    select u.id, u.username
    from sessions s
    join users u on u.id = s.user_id
    where s.token_hash = ${tokenHash(token)} and s.expires_at > now()
    limit 1
  `) as SessionUser[];

  return rows[0] ?? null;
}

export async function endSession(request: Request, everywhere = false) {
  const token = sessionToken(request);
  if (!token) return;
  const sql = getSql();

  if (everywhere) {
    const user = await currentUser(request);
    if (user) await sql`delete from sessions where user_id = ${user.id}`;
    return;
  }

  await sql`delete from sessions where token_hash = ${tokenHash(token)}`;
}

// --------------------------------------------------------------- rate limits

/** Fixed-window counter. Returns true when the caller is over the limit. */
export async function overLimit(
  bucket: string,
  limit: number,
  windowMinutes = WINDOW_MINUTES,
): Promise<boolean> {
  const sql = getSql();
  const span = windowMinutes * 60_000;
  const windowStart = new Date(Math.floor(Date.now() / span) * span).toISOString();

  const rows = (await sql`
    insert into login_attempts (bucket, window_start, count)
    values (${bucket}, ${windowStart}, 1)
    on conflict (bucket, window_start)
    do update set count = login_attempts.count + 1
    returning count
  `) as Array<{ count: number }>;

  return (rows[0]?.count ?? 1) > limit;
}

export async function clearLimit(bucket: string) {
  const sql = getSql();
  await sql`delete from login_attempts where bucket = ${bucket}`;
}
