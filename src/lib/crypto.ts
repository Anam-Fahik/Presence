import { argon2id } from "hash-wasm";

/**
 * Key hierarchy for sync (see docs/sync-spec.md §4).
 *
 *   authKey = Argon2id(password, authSalt)  -> sent to the server on login
 *   KEK     = Argon2id(password, encSalt)   -> never leaves the browser
 *   DEK     = random 32 bytes               -> encrypts the vault
 *   wrapped = AES-GCM(KEK, DEK)             -> the only thing the server stores
 *
 * Two independent derivations mean the server can verify a login without ever
 * receiving the password or being able to derive the decryption key.
 */

const KDF = {
  parallelism: 1,
  iterations: 2,
  memorySize: 19456,
  hashLength: 32,
} as const;

const SALT_BYTES = 16;
const NONCE_BYTES = 12;

export type Salts = {
  authSalt: string;
  encSalt: string;
};

/** Base64 AES-GCM output: 12-byte nonce plus ciphertext. */
export type Sealed = {
  nonce: string;
  ciphertext: string;
};

export function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

export function fromBase64(value: string): Uint8Array<ArrayBuffer> {
  const binary = atob(value);
  const bytes = new Uint8Array(new ArrayBuffer(binary.length));
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

export function createSalts(): Salts {
  const make = () => toBase64(crypto.getRandomValues(new Uint8Array(SALT_BYTES)));
  return { authSalt: make(), encSalt: make() };
}

async function argon2(password: string, salt: Uint8Array): Promise<Uint8Array<ArrayBuffer>> {
  const result = await argon2id({
    password,
    salt,
    ...KDF,
    outputType: "binary",
  });
  const bytes = result as Uint8Array;
  const copy = new Uint8Array(new ArrayBuffer(bytes.length));
  copy.set(bytes);
  return copy;
}

/** Base64 of 32 raw bytes. Sent to the server; never used to decrypt. */
export async function deriveAuthKey(password: string, authSalt: string): Promise<string> {
  return toBase64(await argon2(password, fromBase64(authSalt)));
}

/** AES-GCM key that wraps the data key. Never leaves the browser. */
export async function deriveKek(password: string, encSalt: string): Promise<CryptoKey> {
  const bytes = await argon2(password, fromBase64(encSalt));
  return crypto.subtle.importKey("raw", bytes, "AES-GCM", false, ["wrapKey", "unwrapKey"]);
}

export async function generateDek(): Promise<CryptoKey> {
  return crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, true, ["encrypt", "decrypt"]);
}

export async function wrapDek(dek: CryptoKey, kek: CryptoKey): Promise<Sealed> {
  const nonce = crypto.getRandomValues(new Uint8Array(NONCE_BYTES));
  const wrapped = await crypto.subtle.wrapKey("raw", dek, kek, { name: "AES-GCM", iv: nonce });
  return { nonce: toBase64(nonce), ciphertext: toBase64(new Uint8Array(wrapped)) };
}

export async function unwrapDek(sealed: Sealed, kek: CryptoKey): Promise<CryptoKey> {
  return crypto.subtle.unwrapKey(
    "raw",
    fromBase64(sealed.ciphertext),
    kek,
    { name: "AES-GCM", iv: fromBase64(sealed.nonce) },
    { name: "AES-GCM", length: 256 },
    true,
    ["encrypt", "decrypt"],
  );
}

export async function sealVault(dek: CryptoKey, state: unknown): Promise<Sealed> {
  const nonce = crypto.getRandomValues(new Uint8Array(NONCE_BYTES));
  const ciphertext = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv: nonce },
    dek,
    new TextEncoder().encode(JSON.stringify(state)),
  );
  return { nonce: toBase64(nonce), ciphertext: toBase64(new Uint8Array(ciphertext)) };
}

export async function openVault<T>(dek: CryptoKey, sealed: Sealed): Promise<T> {
  const plaintext = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: fromBase64(sealed.nonce) },
    dek,
    fromBase64(sealed.ciphertext),
  );
  return JSON.parse(new TextDecoder().decode(plaintext)) as T;
}
