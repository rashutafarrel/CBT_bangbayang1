import test from 'node:test';
import assert from 'node:assert/strict';
import {
  attachCorsHeaders,
  extractBearerToken,
  getAllowedProctorOrigins,
  getProctorPermissions,
  resolveProctorCors,
  verifyProctorApiKey,
} from './proctor-auth';
import type { CloudflareBindings } from './supabase';

const TEST_API_KEY = 'proctor_secret_key_for_unit_test_1234567890';

test('defaults allowed origins to ujian-smpikhb.cloud.run and normalizes paths', () => {
  assert.deepEqual(getAllowedProctorOrigins({}), ['https://ujian-smpikhb.cloud.run']);
  assert.deepEqual(
    getAllowedProctorOrigins({
      PROCTOR_ALLOWED_ORIGINS:
        'https://ujian-smpikhb.cloud.run/pengawas/login, *, invalid-url, https://admin.example.sch.id/panel',
    }),
    ['https://ujian-smpikhb.cloud.run', 'https://admin.example.sch.id']
  );
});

test('allows server-to-server requests without Origin header and strict allowlisted browser origins', () => {
  const env: CloudflareBindings = {
    PROCTOR_ALLOWED_ORIGINS: 'https://ujian-smpikhb.cloud.run/pengawas/login',
  };

  const s2sReq = new Request('https://cbt.example.pages.dev/api/proctor/monitoring');
  const s2sCors = resolveProctorCors(s2sReq, env);
  assert.equal(s2sCors.allowed, true);
  assert.equal(s2sCors.headers['Access-Control-Allow-Origin'], undefined);

  const allowedBrowserReq = new Request('https://cbt.example.pages.dev/api/proctor/monitoring', {
    headers: { Origin: 'https://ujian-smpikhb.cloud.run' },
  });
  const allowedCors = resolveProctorCors(allowedBrowserReq, env);
  assert.equal(allowedCors.allowed, true);
  assert.equal(allowedCors.headers['Access-Control-Allow-Origin'], 'https://ujian-smpikhb.cloud.run');
  assert.notEqual(allowedCors.headers['Access-Control-Allow-Origin'], '*');

  const blockedBrowserReq = new Request('https://cbt.example.pages.dev/api/proctor/monitoring', {
    headers: { Origin: 'https://evil.example.com' },
  });
  const blockedCors = resolveProctorCors(blockedBrowserReq, env);
  assert.equal(blockedCors.allowed, false);
  assert.equal(blockedCors.headers['Access-Control-Allow-Origin'], undefined);
});

test('keeps proctor API disabled when PROCTOR_API_KEY is missing, too short, or placeholder', async () => {
  const req = new Request('https://cbt.example.pages.dev/api/proctor/monitoring', {
    headers: { Authorization: `Bearer ${TEST_API_KEY}` },
  });

  const missingRes = await verifyProctorApiKey(req, {});
  assert.equal(missingRes.ok, false);
  if (!missingRes.ok) {
    assert.equal(missingRes.status, 503);
    assert.equal(missingRes.code, 'PROCTOR_API_DISABLED');
  }

  const shortRes = await verifyProctorApiKey(req, { PROCTOR_API_KEY: 'too-short' });
  assert.equal(shortRes.ok, false);
  if (!shortRes.ok) assert.equal(shortRes.status, 503);

  const placeholderRes = await verifyProctorApiKey(req, {
    PROCTOR_API_KEY: 'REPLACE_WITH_AT_LEAST_24_RANDOM_CHARACTERS',
  });
  assert.equal(placeholderRes.ok, false);
  if (!placeholderRes.ok) assert.equal(placeholderRes.status, 503);
});

test('rejects missing or invalid Bearer tokens and accepts matching PROCTOR_API_KEY', async () => {
  const env: CloudflareBindings = { PROCTOR_API_KEY: TEST_API_KEY };

  const noAuthReq = new Request('https://cbt.example.pages.dev/api/proctor/monitoring');
  assert.equal(extractBearerToken(noAuthReq), '');
  const noAuthRes = await verifyProctorApiKey(noAuthReq, env);
  assert.equal(noAuthRes.ok, false);
  if (!noAuthRes.ok) assert.equal(noAuthRes.status, 401);

  const wrongReq = new Request('https://cbt.example.pages.dev/api/proctor/monitoring', {
    headers: { Authorization: 'Bearer wrong_secret_key_for_unit_test_0000000000' },
  });
  const wrongRes = await verifyProctorApiKey(wrongReq, env);
  assert.equal(wrongRes.ok, false);
  if (!wrongRes.ok) assert.equal(wrongRes.status, 401);

  const validReq = new Request('https://cbt.example.pages.dev/api/proctor/monitoring', {
    headers: { Authorization: `Bearer ${TEST_API_KEY}` },
  });
  const validRes = await verifyProctorApiKey(validReq, env);
  assert.deepEqual(validRes, { ok: true });
});

test('parses optional proctor permission flags and attaches CORS headers cleanly', () => {
  assert.deepEqual(getProctorPermissions({}), {
    can_view_monitoring: true,
    can_extend_time: true,
    can_force_submit: true,
    can_regenerate_token: true,
    can_reset_participant: true,
  });

  assert.deepEqual(
    getProctorPermissions({
      PROCTOR_ALLOW_TOKEN_REGENERATE: 'false',
      PROCTOR_ALLOW_RESET_PARTICIPANT: '0',
    }),
    {
      can_view_monitoring: true,
      can_extend_time: true,
      can_force_submit: true,
      can_regenerate_token: false,
      can_reset_participant: false,
    }
  );

  const base = new Response(JSON.stringify({ ok: true }), { status: 200 });
  const withCors = attachCorsHeaders(base, {
    'Access-Control-Allow-Origin': 'https://ujian-smpikhb.cloud.run',
    Vary: 'Origin',
  });
  assert.equal(withCors.headers.get('Access-Control-Allow-Origin'), 'https://ujian-smpikhb.cloud.run');
  assert.equal(withCors.headers.get('Vary'), 'Origin');
});
