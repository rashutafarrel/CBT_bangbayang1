import type { CloudflareBindings } from './supabase';

const COOKIE_NAME = 'cbt_admin_session';
const SESSION_SECONDS = 8 * 60 * 60;

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function base64UrlToBytes(value: string): Uint8Array {
  const base64 = value.replace(/-/g, '+').replace(/_/g, '/');
  const binary = atob(base64 + '='.repeat((4 - (base64.length % 4)) % 4));
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

async function hmac(secret: string, value: string): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify']
  );
  return new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(value)));
}

function sessionSecret(env: CloudflareBindings): string {
  const secret = env.ADMIN_SESSION_SECRET?.trim();
  if (!secret || secret.length < 32) {
    throw new Error('ADMIN_SESSION_SECRET harus diatur dan memiliki sedikitnya 32 karakter.');
  }
  return secret;
}

export async function hashAdminPin(pin: string, env: CloudflareBindings): Promise<string> {
  return bytesToBase64Url(await hmac(sessionSecret(env), `admin-pin:${pin}`));
}

export async function hashAdminLoginIdentifier(
  identifier: string,
  env: CloudflareBindings
): Promise<string> {
  return bytesToBase64Url(await hmac(sessionSecret(env), `admin-login:${identifier}`));
}

export async function verifyAdminPin(
  pin: string,
  storedHash: string | null | undefined,
  env: CloudflareBindings
): Promise<boolean> {
  const rawExpected = storedHash || (env.ADMIN_PIN || '').trim();
  if (!rawExpected || pin.length < 4) return false;
  const candidate = await hashAdminPin(pin, env);
  const expected = storedHash ? storedHash : await hashAdminPin(rawExpected, env);
  const a = new TextEncoder().encode(candidate);
  const b = new TextEncoder().encode(expected);
  if (a.length !== b.length) return false;
  let mismatch = 0;
  for (let i = 0; i < a.length; i++) mismatch |= a[i] ^ b[i];
  return mismatch === 0;
}

function isSecureRequest(request?: Request): boolean {
  if (!request) return true;
  const proto = request.headers.get('X-Forwarded-Proto');
  if (proto) return proto.split(',')[0].trim().toLowerCase() === 'https';
  try {
    return new URL(request.url).protocol === 'https:';
  } catch {
    return true;
  }
}

export function isAllowedAdminOrigin(request: Request): boolean {
  const origin = request.headers.get('Origin');
  if (!origin) return true;
  try {
    const reqUrl = new URL(request.url);
    const forwardedHost = request.headers.get('X-Forwarded-Host')?.split(',')[0].trim();
    const forwardedProto = request.headers.get('X-Forwarded-Proto')?.split(',')[0].trim();
    const expectedOrigin = forwardedHost
      ? `${forwardedProto || reqUrl.protocol.replace(':', '')}://${forwardedHost}`
      : reqUrl.origin;
    const originUrl = new URL(origin);
    return originUrl.origin === reqUrl.origin || originUrl.origin === expectedOrigin;
  } catch {
    return false;
  }
}

function cookieSecurityAttributes(request?: Request): string {
  return isSecureRequest(request)
    ? '; Secure; SameSite=None; Partitioned'
    : '; SameSite=Lax';
}

export async function createAdminCookie(
  env: CloudflareBindings,
  request?: Request
): Promise<string> {
  const expiresAt = Math.floor(Date.now() / 1000) + SESSION_SECONDS;
  const payload = bytesToBase64Url(
    new TextEncoder().encode(JSON.stringify({ exp: expiresAt, sub: 'admin' }))
  );
  const signature = bytesToBase64Url(await hmac(sessionSecret(env), `admin-session:${payload}`));
  return `${COOKIE_NAME}=${payload}.${signature}; Path=/api/admin; Max-Age=${SESSION_SECONDS}; HttpOnly${cookieSecurityAttributes(request)}`;
}

export async function hasAdminSession(request: Request, env: CloudflareBindings): Promise<boolean> {
  const cookie = request.headers.get('Cookie') || '';
  const value = cookie
    .split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${COOKIE_NAME}=`))
    ?.slice(COOKIE_NAME.length + 1);
  if (!value) return false;
  const [payload, signature, extra] = value.split('.');
  if (!payload || !signature || extra) return false;
  try {
    const secret = sessionSecret(env);
    const key = await crypto.subtle.importKey(
      'raw',
      new TextEncoder().encode(secret),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['verify']
    );
    const valid = await crypto.subtle.verify(
      'HMAC',
      key,
      Uint8Array.from(base64UrlToBytes(signature)),
      new TextEncoder().encode(`admin-session:${payload}`)
    );
    if (!valid) return false;
    const decoded = JSON.parse(new TextDecoder().decode(base64UrlToBytes(payload)));
    return decoded.sub === 'admin' && Number.isInteger(decoded.exp) && decoded.exp > Date.now() / 1000;
  } catch {
    return false;
  }
}

export function clearAdminCookie(request?: Request): string {
  return `${COOKIE_NAME}=; Path=/api/admin; Max-Age=0; HttpOnly${cookieSecurityAttributes(request)}`;
}
