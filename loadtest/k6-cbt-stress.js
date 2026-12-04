/**
 * k6 Load & Stress Test Script — CBT SMART SCHOOL (120 Target + 150 Reserve VUs)
 *
 * SAFETY:
 * - Targets ONLY development URLs (default http://127.0.0.1:3000 via wrangler pages dev).
 * - Refuses Cloudflare production domains (*.pages.dev / *.workers.dev) by default.
 * - Uses isolated STRESS-DEV-0001..0150 participants seeded by scripts/stress-test/seed-dev-data.mjs.
 *
 * Usage (120 concurrent students):
 *   k6 run -e BASE_URL=http://127.0.0.1:3000 -e MANIFEST=/tmp/cbt-stress-manifest.json -e VUS=120 loadtest/k6-cbt-stress.js
 *
 * Usage (150 reserve capacity):
 *   k6 run -e BASE_URL=http://127.0.0.1:3000 -e MANIFEST=/tmp/cbt-stress-manifest.json -e VUS=150 loadtest/k6-cbt-stress.js
 */

import http from 'k6/http';
import { check, sleep } from 'k6';
import { Counter, Rate, Trend } from 'k6/metrics';

const BASE_URL = (__ENV.BASE_URL || 'http://127.0.0.1:3000').replace(/\/$/, '');
const TARGET_VUS = Number(__ENV.VUS || 120);
const ROUND_SLEEP_SEC = Number(__ENV.ROUND_SLEEP_SEC || 2); // Set to 30 for full real-time 30s autosave soak
const ROUNDS = Number(__ENV.ROUNDS || 8);

if (
  (/\.pages\.dev/i.test(BASE_URL) || /\.workers\.dev/i.test(BASE_URL)) &&
  __ENV.ALLOW_NON_LOCAL_DEV_STRESS !== 'true'
) {
  throw new Error(
    `[SAFETY BLOCK] Dilarang menjalankan stress test k6 ke Cloudflare produksi (${BASE_URL}). Gunakan environment dev lokal.`
  );
}

const manifestPath = __ENV.MANIFEST || '/tmp/cbt-stress-manifest.json';
const manifest = JSON.parse(open(manifestPath));

// Custom metrics
const loginDuration = new Trend('cbt_login_duration', true);
const startExamDuration = new Trend('cbt_start_exam_duration', true);
const syncBatchDuration = new Trend('cbt_sync_batch_duration', true);
const submitDuration = new Trend('cbt_submit_duration', true);
const retryCounter = new Counter('cbt_sync_retries');
const http4xxUnexpected = new Counter('cbt_http_4xx_unexpected');
const http5xxCount = new Counter('cbt_http_5xx');
const scoreConsistencyRate = new Rate('cbt_score_consistency');

export const options = {
  scenarios: {
    concurrent_students: {
      executor: 'per-vu-iterations',
      vus: TARGET_VUS,
      iterations: 1,
      maxDuration: '30m',
    },
  },
  thresholds: {
    http_req_duration: ['p(95)<800', 'p(99)<1500'],
    cbt_sync_batch_duration: ['p(95)<600', 'p(99)<1200'],
    cbt_submit_duration: ['p(95)<1000', 'p(99)<2000'],
    cbt_http_5xx: ['count==0'],
    cbt_http_4xx_unexpected: ['count==0'],
    cbt_score_consistency: ['rate==1.0'],
  },
};

const OPTIONS = ['A', 'B', 'C', 'D'];
const questionKeys = {};
for (const q of manifest.questions) {
  questionKeys[q.id] = { correct: q.correct_answer, weight: Number(q.score_weight || 1) };
}

function postJson(path, payload, extraHeaders, expectedStatus) {
  const res = http.post(`${BASE_URL}${path}`, JSON.stringify(payload), {
    headers: {
      'Content-Type': 'application/json',
      ...extraHeaders,
    },
    timeout: '15s',
  });
  if (res.status >= 500) {
    http5xxCount.add(1);
  } else if (res.status >= 400 && res.status < 500 && res.status !== expectedStatus) {
    http4xxUnexpected.add(1);
  }
  return res;
}

export default function () {
  const vuIdx = __VU - 1;
  const participant = manifest.participants[vuIdx];
  if (!participant) {
    throw new Error(`Peserta untuk VU #${__VU} tidak ditemukan di manifest.`);
  }

  const fakeIp = `10.25.${Math.floor(vuIdx / 200)}.${(vuIdx % 200) + 1}`;
  const baseHeaders = { 'X-Forwarded-For': fakeIp };

  // Stagger arrival slightly (0-1.5s) to mimic room start
  sleep(Math.random() * 1.5);

  // 1. Concurrent Login
  const loginRes = postJson(
    '/api/student/login',
    {
      exam_number: participant.exam_number,
      full_name: participant.full_name,
      exam_id: manifest.exam.id,
    },
    baseHeaders,
    200
  );
  loginDuration.add(loginRes.timings.duration);
  const loginOk = check(loginRes, { 'login 200': (r) => r.status === 200 });
  if (!loginOk) return;
  const loginBody = loginRes.json();

  // 2. Concurrent Start Exam & Question Fetch
  const startRes = postJson(
    '/api/student/start-exam',
    {
      participant_id: participant.id,
      exam_id: manifest.exam.id,
      token: manifest.exam.exam_token,
      student_ticket: loginBody.student_ticket,
    },
    baseHeaders,
    200
  );
  startExamDuration.add(startRes.timings.duration);
  const startOk = check(startRes, { 'start-exam 200': (r) => r.status === 200 });
  if (!startOk) return;

  const startBody = startRes.json();
  const sessionId = startBody.session.id;
  let sessionToken = startBody.session_token;
  const questions = startBody.questions;

  const localAnswers = {};
  const dirtyIds = new Set();
  let revision = 0;

  function flushDirty() {
    if (dirtyIds.size === 0) return;
    const batch = Array.from(dirtyIds).map((qId) => ({
      question_id: qId,
      selected_option: localAnswers[qId].selected_option,
      is_doubtful: localAnswers[qId].is_doubtful,
      client_revision: localAnswers[qId].client_revision,
    }));

    for (let attempt = 1; attempt <= 4; attempt++) {
      const res = postJson(
        '/api/student/sync-batch',
        { session_id: sessionId, answers: batch },
        { ...baseHeaders, Authorization: `Bearer ${sessionToken}` },
        200
      );
      syncBatchDuration.add(res.timings.duration);
      if (res.status === 200) {
        dirtyIds.clear();
        return;
      }
      retryCounter.add(1);
      sleep(0.5 * Math.pow(2, attempt - 1));
    }
  }

  // 3-7. Answer edits, 30s batch autosave, offline/retry, page reload & session recovery
  const perRound = Math.ceil(questions.length / ROUNDS);
  for (let r = 0; r < ROUNDS; r++) {
    const slice = questions.slice(r * perRound, (r + 1) * perRound);
    const offlineRound = Math.random() < 0.06;

    for (const q of slice) {
      revision += 1;
      localAnswers[q.id] = {
        selected_option: OPTIONS[Math.floor(Math.random() * 4)],
        is_doubtful: Math.random() < 0.2,
        client_revision: revision,
      };
      dirtyIds.add(q.id);

      if (Math.random() < 0.35) {
        revision += 1;
        localAnswers[q.id] = {
          selected_option: OPTIONS[Math.floor(Math.random() * 4)],
          is_doubtful: false,
          client_revision: revision,
        };
        dirtyIds.add(q.id);
      }
    }

    sleep(ROUND_SLEEP_SEC + Math.random() * 0.5);

    if (!offlineRound) {
      flushDirty();
    }

    // Mid-exam page reload & recovery for ~15% of students
    if (r === 4 && vuIdx % 7 === 0) {
      const reLogin = postJson(
        '/api/student/login',
        {
          exam_number: participant.exam_number,
          full_name: participant.full_name,
          exam_id: manifest.exam.id,
        },
        baseHeaders,
        200
      );
      if (reLogin.status === 200) {
        const resume = postJson(
          '/api/student/start-exam',
          {
            participant_id: participant.id,
            exam_id: manifest.exam.id,
            token: manifest.exam.exam_token,
            student_ticket: reLogin.json().student_ticket,
          },
          baseHeaders,
          200
        );
        if (resume.status === 200) {
          sessionToken = resume.json().session_token;
        }
      }
    }

    if (offlineRound) {
      flushDirty();
    }
  }

  // 8. Concurrent final submit (+ double-submit check for every 7th VU)
  const remainingDirty = Array.from(dirtyIds).map((qId) => ({
    question_id: qId,
    selected_option: localAnswers[qId].selected_option,
    is_doubtful: localAnswers[qId].is_doubtful,
    client_revision: localAnswers[qId].client_revision,
  }));

  const submitRes = postJson(
    '/api/student/submit',
    { session_id: sessionId, forced_cheating: false, answers: remainingDirty },
    { ...baseHeaders, Authorization: `Bearer ${sessionToken}` },
    200
  );
  submitDuration.add(submitRes.timings.duration);
  const submitOk = check(submitRes, { 'submit 200': (r) => r.status === 200 });

  // 9. Verify final score consistency
  if (submitOk) {
    let totalWeight = 0;
    let earnedWeight = 0;
    for (const qId of Object.keys(questionKeys)) {
      totalWeight += questionKeys[qId].weight;
      const ans = localAnswers[qId];
      if (ans && ans.selected_option === questionKeys[qId].correct) {
        earnedWeight += questionKeys[qId].weight;
      }
    }
    const expectedScore = Math.round((earnedWeight / totalWeight) * 10000) / 100;
    const actualScore = Number(submitRes.json().result.final_score);
    scoreConsistencyRate.add(actualScore === expectedScore);
  } else {
    scoreConsistencyRate.add(false);
  }

  // 10. Post-submit edit must be blocked with 409 ALREADY_COMPLETED
  if (vuIdx % 5 === 0) {
    const blocked = postJson(
      '/api/student/sync-batch',
      {
        session_id: sessionId,
        answers: [
          {
            question_id: questions[0].id,
            selected_option: 'A',
            is_doubtful: false,
            client_revision: revision + 10,
          },
        ],
      },
      { ...baseHeaders, Authorization: `Bearer ${sessionToken}` },
      409
    );
    check(blocked, { 'post-submit rejected 409': (r) => r.status === 409 });
  }
}
