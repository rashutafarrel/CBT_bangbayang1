import assert from 'node:assert/strict';
import test from 'node:test';
import {
  clearAdminCookie,
  createAdminCookie,
  hasAdminSession,
  hashAdminPin,
  verifyAdminPin,
} from './admin-auth';
import type { CloudflareBindings } from './supabase';

const TEST_ENV: CloudflareBindings = {
  SUPABASE_URL: 'https://example.supabase.co',
  SUPABASE_SECRET_KEY: 'sb_secret_test_key',
  ADMIN_PIN: '246810',
  ADMIN_SESSION_SECRET: '0123456789abcdef0123456789abcdef_secret_session_key',
};

test('verifyAdminPin validates plaintext env PIN and stored HMAC hash', async () => {
  assert.equal(await verifyAdminPin('246810', null, TEST_ENV), true);
  assert.equal(await verifyAdminPin('999999', null, TEST_ENV), false);
  assert.equal(await verifyAdminPin('246', null, TEST_ENV), false);

  const hashed = await hashAdminPin('778899', TEST_ENV);
  assert.equal(await verifyAdminPin('778899', hashed, TEST_ENV), true);
  assert.equal(await verifyAdminPin('246810', hashed, TEST_ENV), false);
});

test('createAdminCookie & clearAdminCookie use iframe-safe attributes on HTTPS and Lax on HTTP', async () => {
  const httpsReq = new Request('https://cbt.example.com/api/admin/login', {
    method: 'POST',
    headers: { 'X-Forwarded-Proto': 'https' },
  });
  const httpsCookie = await createAdminCookie(TEST_ENV, httpsReq);
  assert.match(httpsCookie, /HttpOnly/);
  assert.match(httpsCookie, /Secure/);
  assert.match(httpsCookie, /SameSite=None/);
  assert.match(httpsCookie, /Partitioned/);

  const clearedHttps = clearAdminCookie(httpsReq);
  assert.match(clearedHttps, /Max-Age=0/);
  assert.match(clearedHttps, /SameSite=None/);
  assert.match(clearedHttps, /Partitioned/);

  const httpReq = new Request('http://localhost:3000/api/admin/login', { method: 'POST' });
  const httpCookie = await createAdminCookie(TEST_ENV, httpReq);
  assert.match(httpCookie, /HttpOnly/);
  assert.doesNotMatch(httpCookie, /; Secure/);
  assert.match(httpCookie, /SameSite=Lax/);
});

test('hasAdminSession accepts valid signed session cookie and rejects tampered cookies', async () => {
  const httpsReq = new Request('https://cbt.example.com/api/admin/login', { method: 'POST' });
  const setCookie = await createAdminCookie(TEST_ENV, httpsReq);
  const cookiePair = setCookie.split(';')[0];

  const authedReq = new Request('https://cbt.example.com/api/admin/overview', {
    headers: { Cookie: cookiePair },
  });
  assert.equal(await hasAdminSession(authedReq, TEST_ENV), true);

  const tamperedReq = new Request('https://cbt.example.com/api/admin/overview', {
    headers: { Cookie: `${cookiePair}tampered` },
  });
  assert.equal(await hasAdminSession(tamperedReq, TEST_ENV), false);
});
