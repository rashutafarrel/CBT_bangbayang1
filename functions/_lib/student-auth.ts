import type { CloudflareBindings } from './supabase';

const LOGIN_TICKET_TTL_SECONDS = 30 * 60; // 30 minutes between login and entering token
const EXAM_SESSION_GRACE_SECONDS = 3 * 60 * 60; // +3h cushion above exam duration to safely accommodate proctor time extensions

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

function getSigningSecret(env: CloudflareBindings): string {
  const secret = env.ADMIN_SESSION_SECRET?.trim();
  if (!secret || secret.length < 32) {
    throw new Error('ADMIN_SESSION_SECRET harus diatur dan memiliki sedikitnya 32 karakter.');
  }
  return secret;
}

async function signValue(secret: string, value: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = new Uint8Array(
    await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(value))
  );
  return bytesToBase64Url(sig);
}

async function verifySignature(
  secret: string,
  value: string,
  signature: string
): Promise<boolean> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['verify']
  );
  return crypto.subtle.verify(
    'HMAC',
    key,
    Uint8Array.from(base64UrlToBytes(signature)),
    new TextEncoder().encode(value)
  );
}

export async function hashRateLimitIdentifier(
  namespace: string,
  identifier: string,
  env: CloudflareBindings
): Promise<string> {
  return signValue(getSigningSecret(env), `rate-limit:${namespace}:${identifier}`);
}

export interface StudentLoginTicketPayload {
  sub: 'student_login';
  participant_id: string;
  exam_id: string;
  exp: number;
}

export async function createStudentLoginTicket(
  participantId: string,
  examId: string,
  env: CloudflareBindings
): Promise<string> {
  const payloadObj: StudentLoginTicketPayload = {
    sub: 'student_login',
    participant_id: participantId,
    exam_id: examId,
    exp: Math.floor(Date.now() / 1000) + LOGIN_TICKET_TTL_SECONDS,
  };
  const payload = bytesToBase64Url(new TextEncoder().encode(JSON.stringify(payloadObj)));
  const signature = await signValue(getSigningSecret(env), `student-login-ticket:${payload}`);
  return `${payload}.${signature}`;
}

export async function verifyStudentLoginTicket(
  token: string | undefined,
  expectedParticipantId: string,
  expectedExamId: string,
  env: CloudflareBindings
): Promise<boolean> {
  if (!token) return false;
  const parts = token.split('.');
  if (parts.length !== 2) return false;
  const [payload, signature] = parts;
  if (!payload || !signature) return false;
  try {
    const valid = await verifySignature(
      getSigningSecret(env),
      `student-login-ticket:${payload}`,
      signature
    );
    if (!valid) return false;
    const decoded = JSON.parse(
      new TextDecoder().decode(base64UrlToBytes(payload))
    ) as StudentLoginTicketPayload;
    return (
      decoded.sub === 'student_login' &&
      decoded.participant_id === expectedParticipantId &&
      decoded.exam_id === expectedExamId &&
      Number.isInteger(decoded.exp) &&
      decoded.exp > Date.now() / 1000
    );
  } catch {
    return false;
  }
}

export interface StudentSessionTokenPayload {
  sub: 'student_session';
  session_id: string;
  participant_id: string;
  exam_id: string;
  exp: number;
}

export async function createStudentSessionToken(
  sessionId: string,
  participantId: string,
  examId: string,
  durationMinutes: number,
  env: CloudflareBindings
): Promise<string> {
  const ttl = Math.max(durationMinutes, 1) * 60 + EXAM_SESSION_GRACE_SECONDS;
  const payloadObj: StudentSessionTokenPayload = {
    sub: 'student_session',
    session_id: sessionId,
    participant_id: participantId,
    exam_id: examId,
    exp: Math.floor(Date.now() / 1000) + ttl,
  };
  const payload = bytesToBase64Url(new TextEncoder().encode(JSON.stringify(payloadObj)));
  const signature = await signValue(getSigningSecret(env), `student-exam-session:${payload}`);
  return `${payload}.${signature}`;
}

export async function verifyStudentSessionRequest(
  request: Request,
  expectedSessionId: string,
  env: CloudflareBindings
): Promise<StudentSessionTokenPayload | null> {
  const authHeader = request.headers.get('Authorization') || '';
  const match = /^Bearer\s+([^\s]+)$/i.exec(authHeader.trim());
  if (!match) return null;
  const token = match[1];
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payload, signature] = parts;
  if (!payload || !signature) return null;
  try {
    const valid = await verifySignature(
      getSigningSecret(env),
      `student-exam-session:${payload}`,
      signature
    );
    if (!valid) return null;
    const decoded = JSON.parse(
      new TextDecoder().decode(base64UrlToBytes(payload))
    ) as StudentSessionTokenPayload;
    if (
      decoded.sub !== 'student_session' ||
      decoded.session_id !== expectedSessionId ||
      !Number.isInteger(decoded.exp) ||
      decoded.exp <= Date.now() / 1000
    ) {
      return null;
    }
    return decoded;
  } catch {
    return null;
  }
}
