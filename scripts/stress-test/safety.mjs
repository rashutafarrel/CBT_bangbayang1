/**
 * Safety guards to ensure stress testing NEVER targets production Cloudflare
 * deployments or production student records.
 */

export const STRESS_PREFIX = 'STRESS-DEV-';
export const STRESS_CLASS_NAME = 'STRESS-DEV';
export const STRESS_SUBJECT_CODE = 'STRESS-DEV';
export const STRESS_EXAM_TITLE = 'Ujian Stress Test Dev (Isolasi)';

const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '0.0.0.0']);

export function assertSafeDevTargetUrl(rawUrl, label = 'TARGET_URL') {
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error(`${label} tidak valid: ${rawUrl}`);
  }

  const host = parsed.hostname.toLowerCase();
  const isLocal = LOCAL_HOSTS.has(host) || host.endsWith('.local');

  // Hard block Cloudflare Pages production domains unless explicitly overridden for staging
  const looksLikeCloudflareProd =
    host.endsWith('.pages.dev') || host.endsWith('.workers.dev') || host.endsWith('.run.app');

  if (!isLocal) {
    if (process.env.ALLOW_NON_LOCAL_DEV_STRESS !== 'true') {
      throw new Error(
        `[SAFETY BLOCK] ${label} (${rawUrl}) bukan host lokal. ` +
          `Dilarang menjalankan stress test ke Cloudflare/server produksi! ` +
          `Gunakan http://127.0.0.1:3000 (wrangler pages dev) atau set ALLOW_NON_LOCAL_DEV_STRESS=true khusus untuk staging dev.`
      );
    }
    if (looksLikeCloudflareProd && process.env.CONFIRM_STAGING_NOT_PROD !== 'true') {
      throw new Error(
        `[SAFETY BLOCK] ${label} (${rawUrl}) terdeteksi domain Cloudflare/Cloud Run. ` +
          `Stress test terhadap Cloudflare produksi dilarang.`
      );
    }
  }

  return parsed.origin;
}

export function assertSafeDevSupabaseUrl(rawUrl) {
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error(`SUPABASE_URL tidak valid: ${rawUrl}`);
  }

  const host = parsed.hostname.toLowerCase();
  const isLocal = LOCAL_HOSTS.has(host) || host.endsWith('.local');

  if (!isLocal && process.env.CONFIRM_DEV_SUPABASE_PROJECT !== 'true') {
    throw new Error(
      `[SAFETY BLOCK] SUPABASE_URL (${parsed.origin}) adalah project Supabase remote. ` +
        `Pastikan ini adalah DATABASE PENGEMBANGAN (bukan database ujian produksi), ` +
        `lalu set CONFIRM_DEV_SUPABASE_PROJECT=true untuk melanjutkan.`
    );
  }

  return parsed.origin;
}

export function computePercentile(sortedValues, p) {
  if (!sortedValues.length) return 0;
  const idx = Math.min(
    sortedValues.length - 1,
    Math.max(0, Math.ceil((p / 100) * sortedValues.length) - 1)
  );
  return Math.round(sortedValues[idx] * 100) / 100;
}

export function summarizeLatencies(values) {
  if (!values.length) {
    return { count: 0, min: 0, avg: 0, p50: 0, p95: 0, p99: 0, max: 0 };
  }
  const sorted = [...values].sort((a, b) => a - b);
  const sum = sorted.reduce((acc, v) => acc + v, 0);
  return {
    count: sorted.length,
    min: Math.round(sorted[0] * 100) / 100,
    avg: Math.round((sum / sorted.length) * 100) / 100,
    p50: computePercentile(sorted, 50),
    p95: computePercentile(sorted, 95),
    p99: computePercentile(sorted, 99),
    max: Math.round(sorted[sorted.length - 1] * 100) / 100,
  };
}
