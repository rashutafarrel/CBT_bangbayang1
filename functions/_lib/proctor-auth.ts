import type { CloudflareBindings } from './supabase';

export const DEFAULT_PROCTOR_ORIGINS = ['https://ujian-smpikhb.cloud.run'] as const;
const MIN_PROCTOR_API_KEY_LENGTH = 24;

export interface ProctorPermissions {
  can_view_monitoring: true;
  can_extend_time: true;
  can_force_submit: true;
  can_regenerate_token: boolean;
  can_reset_participant: boolean;
}

export interface ProctorCorsCheck {
  allowed: boolean;
  origin: string | null;
  headers: Record<string, string>;
}

export type ProctorAuthResult =
  | { ok: true }
  | { ok: false; status: 401 | 503; code: string; message: string };

function isPlaceholderSecret(value: string): boolean {
  if (!value) return true;
  return /^(MY_|YOUR_|REPLACE_|CHANGE_ME|PLACEHOLDER|EXAMPLE|TODO|<.+>)/i.test(value);
}

function parseBooleanFlag(raw: string | undefined, defaultValue: boolean): boolean {
  if (raw === undefined || raw === null || raw.trim() === '') return defaultValue;
  const normalized = raw.trim().toLowerCase();
  if (normalized === 'false' || normalized === '0' || normalized === 'no' || normalized === 'off') {
    return false;
  }
  if (normalized === 'true' || normalized === '1' || normalized === 'yes' || normalized === 'on') {
    return true;
  }
  return defaultValue;
}

export function getProctorPermissions(env: CloudflareBindings): ProctorPermissions {
  return {
    can_view_monitoring: true,
    can_extend_time: true,
    can_force_submit: true,
    can_regenerate_token: parseBooleanFlag(env.PROCTOR_ALLOW_TOKEN_REGENERATE, true),
    can_reset_participant: parseBooleanFlag(env.PROCTOR_ALLOW_RESET_PARTICIPANT, true),
  };
}

function normalizeOriginEntry(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed || trimmed === '*') return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

export function getAllowedProctorOrigins(env: CloudflareBindings): string[] {
  const rawList = (env.PROCTOR_ALLOWED_ORIGINS || '').trim();
  if (!rawList) {
    return [...DEFAULT_PROCTOR_ORIGINS];
  }
  const normalized = rawList
    .split(',')
    .map(normalizeOriginEntry)
    .filter((item): item is string => Boolean(item));
  return normalized.length > 0 ? Array.from(new Set(normalized)) : [...DEFAULT_PROCTOR_ORIGINS];
}

function isSameOrigin(request: Request, originUrl: URL): boolean {
  try {
    const reqUrl = new URL(request.url);
    const forwardedHost = request.headers.get('X-Forwarded-Host')?.split(',')[0].trim();
    const forwardedProto = request.headers.get('X-Forwarded-Proto')?.split(',')[0].trim();
    const expectedOrigin = forwardedHost
      ? `${forwardedProto || reqUrl.protocol.replace(':', '')}://${forwardedHost}`
      : reqUrl.origin;
    return originUrl.origin === reqUrl.origin || originUrl.origin === expectedOrigin;
  } catch {
    return false;
  }
}

export function resolveProctorCors(request: Request, env: CloudflareBindings): ProctorCorsCheck {
  const rawOrigin = request.headers.get('Origin');
  if (!rawOrigin) {
    return {
      allowed: true,
      origin: null,
      headers: { Vary: 'Origin' },
    };
  }

  let parsedOrigin: URL;
  try {
    parsedOrigin = new URL(rawOrigin);
  } catch {
    return {
      allowed: false,
      origin: rawOrigin,
      headers: { Vary: 'Origin' },
    };
  }

  const allowedOrigins = getAllowedProctorOrigins(env);
  const isAllowed =
    isSameOrigin(request, parsedOrigin) || allowedOrigins.includes(parsedOrigin.origin);

  if (!isAllowed) {
    return {
      allowed: false,
      origin: parsedOrigin.origin,
      headers: { Vary: 'Origin' },
    };
  }

  return {
    allowed: true,
    origin: parsedOrigin.origin,
    headers: {
      'Access-Control-Allow-Origin': parsedOrigin.origin,
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Authorization, Content-Type',
      'Access-Control-Max-Age': '600',
      Vary: 'Origin',
    },
  };
}

export function attachCorsHeaders(response: Response, corsHeaders: Record<string, string>): Response {
  const headers = new Headers(response.headers);
  for (const [key, value] of Object.entries(corsHeaders)) {
    headers.set(key, value);
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

export function extractBearerToken(request: Request): string {
  const header = request.headers.get('Authorization') || '';
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  return match ? match[1].trim() : '';
}

async function sha256Bytes(value: string): Promise<Uint8Array> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return new Uint8Array(digest);
}

function timingSafeEqualBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let mismatch = 0;
  for (let i = 0; i < a.length; i++) {
    mismatch |= a[i] ^ b[i];
  }
  return mismatch === 0;
}

export async function verifyProctorApiKey(
  request: Request,
  env: CloudflareBindings
): Promise<ProctorAuthResult> {
  const expectedKey = (env.PROCTOR_API_KEY || '').trim();
  if (!expectedKey || isPlaceholderSecret(expectedKey) || expectedKey.length < MIN_PROCTOR_API_KEY_LENGTH) {
    return {
      ok: false,
      status: 503,
      code: 'PROCTOR_API_DISABLED',
      message:
        'API Monitoring Pengawas belum diaktifkan. Konfigurasi PROCTOR_API_KEY (minimal 24 karakter acak) di environment server CBT.',
    };
  }

  const providedKey = extractBearerToken(request);
  if (!providedKey) {
    return {
      ok: false,
      status: 401,
      code: 'UNAUTHORIZED',
      message: 'Header Authorization: Bearer <PROCTOR_API_KEY> wajib disertakan.',
    };
  }

  const [providedDigest, expectedDigest] = await Promise.all([
    sha256Bytes(providedKey),
    sha256Bytes(expectedKey),
  ]);

  if (!timingSafeEqualBytes(providedDigest, expectedDigest)) {
    return {
      ok: false,
      status: 401,
      code: 'UNAUTHORIZED',
      message: 'Kunci API Pengawas tidak valid.',
    };
  }

  return { ok: true };
}
