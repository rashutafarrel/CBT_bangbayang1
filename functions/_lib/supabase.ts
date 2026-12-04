import { createClient } from '@supabase/supabase-js';

export interface CloudflareBindings {
  SUPABASE_URL?: string;
  SUPABASE_SECRET_KEY?: string;
  SUPABASE_SERVICE_ROLE_KEY?: string;
  ADMIN_PIN?: string;
  ADMIN_SESSION_SECRET?: string;
  PROCTOR_API_KEY?: string;
  PROCTOR_ALLOWED_ORIGINS?: string;
  PROCTOR_ALLOW_TOKEN_REGENERATE?: string;
  PROCTOR_ALLOW_RESET_PARTICIPANT?: string;
}

export interface PagesContext {
  request: Request;
  env: CloudflareBindings;
}

export type SupabaseConfigErrorCode = 'MISSING_CONFIG' | 'INVALID_KEY' | 'INVALID_URL';

export class SupabaseConfigError extends Error {
  readonly code: SupabaseConfigErrorCode;

  constructor(code: SupabaseConfigErrorCode, message: string) {
    super(message);
    this.name = 'SupabaseConfigError';
    this.code = code;
  }
}

function cleanEnvValue(raw: string | undefined, expectedVarNames: string[] = []): string {
  if (!raw) return '';
  let value = raw.trim();

  for (const name of expectedVarNames) {
    const prefix = `${name}=`;
    if (value.startsWith(prefix)) {
      value = value.slice(prefix.length).trim();
    }
  }

  while (
    value.length >= 2 &&
    ((value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'")) ||
      (value.startsWith('`') && value.endsWith('`')))
  ) {
    value = value.slice(1, -1).trim();
  }

  if (/^Bearer\s+/i.test(value)) {
    value = value.replace(/^Bearer\s+/i, '').trim();
  }

  return value;
}

function isPlaceholderValue(value: string): boolean {
  if (!value) return true;
  return (
    /^(MY_|YOUR_|REPLACE_|CHANGE_ME|PLACEHOLDER|EXAMPLE|TODO|<.+>)/i.test(value) ||
    /YOUR_PROJECT_ID/i.test(value)
  );
}

function validateServerKey(key: string): { ok: true } | { ok: false; message: string } {
  if (key.startsWith('sb_publishable_')) {
    return { ok: false, message: 'Kunci Supabase server tidak boleh berupa sb_publishable_.' };
  }
  if (key.startsWith('sbp_')) {
    return {
      ok: false,
      message:
        'Kunci yang diisi adalah Personal Access Token (sbp_). Gunakan SUPABASE_SECRET_KEY (sb_secret_...) atau legacy service_role JWT dari Project Settings → API.',
    };
  }
  if (key.startsWith('eyJ')) {
    try {
      const parts = key.split('.');
      if (parts.length < 2) {
        return { ok: false, message: 'Format kunci Supabase server tidak valid.' };
      }
      const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
      const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
      const payload = JSON.parse(atob(padded));
      if (payload.role !== 'service_role') {
        return { ok: false, message: 'Kunci Supabase harus berupa secret/service role.' };
      }
      return { ok: true };
    } catch {
      return { ok: false, message: 'Format kunci Supabase server tidak valid.' };
    }
  }
  if (key.startsWith('sb_secret_')) {
    return { ok: true };
  }
  return {
    ok: false,
    message: 'Gunakan SUPABASE_SECRET_KEY (sb_secret_...) atau SUPABASE_SERVICE_ROLE_KEY service_role.',
  };
}

export function getSupabase(env: CloudflareBindings) {
  const url = cleanEnvValue(env.SUPABASE_URL, ['SUPABASE_URL']);
  const primaryKey = cleanEnvValue(env.SUPABASE_SECRET_KEY, [
    'SUPABASE_SECRET_KEY',
    'SUPABASE_SERVICE_ROLE_KEY',
  ]);
  const legacyKey = cleanEnvValue(env.SUPABASE_SERVICE_ROLE_KEY, [
    'SUPABASE_SERVICE_ROLE_KEY',
    'SUPABASE_SECRET_KEY',
  ]);

  let key = '';
  if (primaryKey && !isPlaceholderValue(primaryKey)) {
    const primaryValidation = validateServerKey(primaryKey);
    if (primaryValidation.ok) {
      key = primaryKey;
    } else if (legacyKey && !isPlaceholderValue(legacyKey) && validateServerKey(legacyKey).ok) {
      key = legacyKey;
    } else {
      key = primaryKey;
    }
  } else if (legacyKey && !isPlaceholderValue(legacyKey)) {
    key = legacyKey;
  }

  if (!url || isPlaceholderValue(url) || !key || isPlaceholderValue(key)) {
    throw new SupabaseConfigError(
      'MISSING_CONFIG',
      'SUPABASE_URL dan SUPABASE_SECRET_KEY wajib dikonfigurasi di environment server.'
    );
  }

  const keyValidation = validateServerKey(key);
  if (!keyValidation.ok) {
    throw new SupabaseConfigError('INVALID_KEY', keyValidation.message);
  }

  try {
    const parsedUrl = new URL(url);
    if (parsedUrl.protocol !== 'https:' && parsedUrl.protocol !== 'http:') {
      throw new Error('Invalid protocol');
    }
  } catch {
    throw new SupabaseConfigError('INVALID_URL', 'SUPABASE_URL tidak valid.');
  }

  return createClient(url, key, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}
