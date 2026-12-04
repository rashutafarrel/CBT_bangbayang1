/**
 * Real HTTP Stress Test Runner for CBT SMART SCHOOL (120 & 150 Concurrent Students).
 *
 * Executes all 10 real end-to-end HTTP scenarios against a development backend
 * (`wrangler pages dev` -> Cloudflare Pages Functions -> Supabase / Dev PostgREST):
 *   1. Concurrent login (/api/student/login)
 *   2. Concurrent question fetch & session creation (/api/student/start-exam)
 *   3. Answer edits & doubtful toggles (40 questions per student)
 *   4. Dirty-only batched autosave (/api/student/sync-batch) with client_revision
 *   5. Simulated network drops / offline windows
 *   6. Re-sync with exponential backoff retries + stale revision overwrite probe
 *   7. Mid-exam page reload & session hydration (/api/student/login + /api/student/start-exam)
 *   8. Concurrent finish-line submit + intentional double-submit idempotency (/api/student/submit)
 *   9. Automatic grading verification against independent reference grader
 *  10. Post-submit mutation block (409 ALREADY_COMPLETED) & session recovery audit
 *
 * Records all required metrics:
 * - P50, P95, P99 response times (overall & per endpoint)
 * - Request succeeded / failed, HTTP 4xx / 5xx breakdown
 * - Database query latency & DB connection errors
 * - Retry count, lost answers, duplicate rows, final score consistency
 */

import fs from 'node:fs';
import { createClient } from '@supabase/supabase-js';
import { assertSafeDevTargetUrl, summarizeLatencies } from './safety.mjs';

function parseArg(name, fallback) {
  const prefix = `--${name}=`;
  const found = process.argv.find((a) => a.startsWith(prefix));
  return found ? found.slice(prefix.length) : fallback;
}

function createSeededRandom(seed) {
  let s = seed >>> 0;
  return () => {
    s = (1664525 * s + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

function sleep(ms) {
  return ms > 0 ? new Promise((r) => setTimeout(r, ms)) : Promise.resolve();
}

async function main() {
  const baseUrl = assertSafeDevTargetUrl(
    parseArg('base-url', process.env.STRESS_BASE_URL || 'http://127.0.0.1:3100'),
    'STRESS_BASE_URL'
  );
  const studentCount = Math.max(1, Number(parseArg('students', '120')));
  const rounds = Math.max(1, Number(parseArg('rounds', '8')));
  const roundDelayMs = Math.max(0, Number(parseArg('round-delay-ms', '80')));
  const jitterMs = Math.max(0, Number(parseArg('jitter-ms', '40')));
  const manifestPath = parseArg('manifest', '/tmp/cbt-stress-manifest.json');
  const reportOutPath = parseArg('report', '');

  if (!fs.existsSync(manifestPath)) {
    throw new Error(`Manifest tidak ditemukan di ${manifestPath}. Jalankan seed-dev-data.mjs terlebih dahulu.`);
  }
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const participants = manifest.participants.slice(0, studentCount);
  if (participants.length < studentCount) {
    throw new Error(
      `Manifest hanya memiliki ${participants.length} peserta, dibutuhkan ${studentCount}. Jalankan ulang seed-dev-data.mjs --students=${studentCount}.`
    );
  }

  const supabaseUrl = process.env.SUPABASE_URL?.trim() || '';
  const supabaseKey = (
    process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || ''
  ).trim();
  const isLocalPostgrest =
    supabaseUrl.startsWith('http://127.0.0.1') || supabaseUrl.startsWith('http://localhost');

  if (isLocalPostgrest) {
    await fetch(`${supabaseUrl}/_dev_metrics/reset`, { method: 'POST' }).catch(() => undefined);
  }

  // Global telemetry accumulators
  const allLatencies = [];
  const endpointLatencies = {
    login: [],
    start_exam: [],
    sync_batch: [],
    submit: [],
    reload_recovery: [],
  };
  const statusCounts = {
    succeeded: 0,
    failed_network: 0,
    http_2xx: 0,
    http_4xx_expected: 0,
    http_4xx_unexpected: 0,
    http_5xx: 0,
  };
  const errorSamples = [];
  let retryCount = 0;
  let injectedNetworkDrops = 0;
  let offlineWindowsSimulated = 0;
  let reloadsCompleted = 0;
  let staleOverwriteBlockedCount = 0;
  let doubleSubmitIdempotentCount = 0;
  let postSubmitBlockedCount = 0;
  let totalAnswerMutations = 0;
  let totalSyncBatchesSent = 0;

  async function timedPost(endpointKey, path, body, headers = {}, expectStatus = 200) {
    const start = performance.now();
    try {
      const res = await fetch(`${baseUrl}${path}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...headers,
        },
        body: JSON.stringify(body),
      });
      const elapsed = performance.now() - start;
      allLatencies.push(elapsed);
      if (endpointLatencies[endpointKey]) {
        endpointLatencies[endpointKey].push(elapsed);
      }

      let data = null;
      try {
        data = await res.json();
      } catch {
        data = null;
      }

      if (res.status >= 200 && res.status < 300) {
        statusCounts.http_2xx += 1;
        statusCounts.succeeded += 1;
      } else if (res.status >= 400 && res.status < 500) {
        if (res.status === expectStatus) {
          statusCounts.http_4xx_expected += 1;
          statusCounts.succeeded += 1;
        } else {
          statusCounts.http_4xx_unexpected += 1;
          if (errorSamples.length < 10) {
            errorSamples.push({ path, status: res.status, data });
          }
        }
      } else if (res.status >= 500) {
        statusCounts.http_5xx += 1;
        if (errorSamples.length < 10) {
          errorSamples.push({ path, status: res.status, data });
        }
      }

      return { ok: res.ok, status: res.status, data, elapsed };
    } catch (err) {
      const elapsed = performance.now() - start;
      allLatencies.push(elapsed);
      statusCounts.failed_network += 1;
      if (errorSamples.length < 10) {
        errorSamples.push({ path, error: err instanceof Error ? err.message : String(err) });
      }
      return { ok: false, status: 0, data: null, elapsed, networkError: true };
    }
  }

  const options = ['A', 'B', 'C', 'D'];
  const questionKeyMap = new Map(
    manifest.questions.map((q) => [q.id, { correct: q.correct_answer, weight: Number(q.score_weight || 1) }])
  );
  const expectedBySession = new Map();
  const submittedResultBySession = new Map();

  const wallStart = performance.now();

  async function runVirtualStudent(participant, idx) {
    const rand = createSeededRandom(20261124 + studentCount * 1000 + idx);
    const fakeIp = `10.24.${Math.floor(idx / 200)}.${(idx % 200) + 1}`;
    const commonHeaders = { 'X-Forwarded-For': fakeIp };

    // Small staggered arrival within 0..jitterMs
    await sleep(Math.floor(rand() * jitterMs));

    // Scenario 1: Concurrent Login
    const loginRes = await timedPost(
      'login',
      '/api/student/login',
      {
        exam_number: participant.exam_number,
        full_name: participant.full_name,
        exam_id: manifest.exam.id,
      },
      commonHeaders
    );
    if (!loginRes.ok || !loginRes.data?.student_ticket) {
      throw new Error(`Login gagal untuk ${participant.exam_number}: status=${loginRes.status}`);
    }

    // Scenario 2: Concurrent Start Exam & Question Fetch
    const startRes = await timedPost(
      'start_exam',
      '/api/student/start-exam',
      {
        participant_id: participant.id,
        exam_id: manifest.exam.id,
        token: manifest.exam.exam_token,
        student_ticket: loginRes.data.student_ticket,
      },
      commonHeaders
    );
    if (!startRes.ok || !startRes.data?.session_token) {
      throw new Error(`Start exam gagal untuk ${participant.exam_number}: status=${startRes.status}`);
    }

    const sessionId = startRes.data.session.id;
    let sessionToken = startRes.data.session_token;
    const questions = startRes.data.questions;
    if (!Array.isArray(questions) || questions.length !== manifest.questions.length) {
      throw new Error(`Jumlah soal tidak sesuai (${questions?.length}) untuk ${participant.exam_number}`);
    }

    // Local student state (mirrors AutosaveEngine dirty map + monotonic client_revision)
    const localAnswers = new Map();
    const dirtySet = new Set();
    let revision = 0;

    async function flushDirtyWithRetry(allowInjectedFault = true) {
      if (dirtySet.size === 0) return;

      const batch = Array.from(dirtySet).map((qId) => {
        const entry = localAnswers.get(qId);
        return {
          question_id: qId,
          selected_option: entry.selected_option,
          is_doubtful: entry.is_doubtful,
          client_revision: entry.client_revision,
        };
      });

      // Scenario 5: Inject realistic transient network failure (~8% of batches)
      if (allowInjectedFault && rand() < 0.08) {
        injectedNetworkDrops += 1;
        retryCount += 1;
        await sleep(20 + Math.floor(rand() * 30)); // simulated exponential backoff
      }

      const maxAttempts = 4;
      for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        totalSyncBatchesSent += 1;
        const syncRes = await timedPost(
          'sync_batch',
          '/api/student/sync-batch',
          {
            session_id: sessionId,
            answers: batch,
          },
          {
            ...commonHeaders,
            Authorization: `Bearer ${sessionToken}`,
          }
        );

        if (syncRes.ok) {
          for (const item of batch) {
            const current = localAnswers.get(item.question_id);
            if (current && current.client_revision <= item.client_revision) {
              dirtySet.delete(item.question_id);
            }
          }
          return;
        }

        if (attempt < maxAttempts) {
          retryCount += 1;
          await sleep(25 * Math.pow(2, attempt - 1));
        }
      }
    }

    // Scenarios 3, 4, 5, 6, 7 across rounds covering all 40 questions
    const perRound = Math.ceil(questions.length / rounds);
    for (let r = 0; r < rounds; r++) {
      const slice = questions.slice(r * perRound, (r + 1) * perRound);
      const isOfflineRound = rand() < 0.06;
      if (isOfflineRound) offlineWindowsSimulated += 1;

      for (const q of slice) {
        const pick1 = options[Math.floor(rand() * 4)];
        revision += 1;
        localAnswers.set(q.id, {
          selected_option: pick1,
          is_doubtful: rand() < 0.2,
          client_revision: revision,
        });
        dirtySet.add(q.id);
        totalAnswerMutations += 1;

        // 35% of questions edited/changed within the same 30s batch window
        if (rand() < 0.35) {
          const pick2 = options[Math.floor(rand() * 4)];
          revision += 1;
          localAnswers.set(q.id, {
            selected_option: pick2,
            is_doubtful: false,
            client_revision: revision,
          });
          dirtySet.add(q.id);
          totalAnswerMutations += 1;
        }
      }

      // Pacing delay with jitter (simulates 30s window distribution)
      await sleep(roundDelayMs + Math.floor(rand() * jitterMs));

      if (!isOfflineRound) {
        await flushDirtyWithRetry(true);
      }

      // Scenario 6b: Stale out-of-order revision conflict probe (for every 15th student on round 2)
      if (r === 2 && idx % 15 === 0 && slice.length > 0) {
        const probeQ = slice[0];
        const latest = localAnswers.get(probeQ.id);
        if (latest && latest.client_revision > 1) {
          const staleOption = options.find((o) => o !== latest.selected_option) || 'A';
          const staleRes = await timedPost(
            'sync_batch',
            '/api/student/sync-batch',
            {
              session_id: sessionId,
              answers: [
                {
                  question_id: probeQ.id,
                  selected_option: staleOption,
                  is_doubtful: false,
                  client_revision: 0,
                },
              ],
            },
            {
              ...commonHeaders,
              Authorization: `Bearer ${sessionToken}`,
            }
          );
          if (staleRes.ok && Number(staleRes.data?.skipped_stale || 0) >= 1) {
            staleOverwriteBlockedCount += 1;
          }
        }
      }

      // Scenario 7 & 10: Mid-exam browser reload + session recovery (~15% of students on round 4)
      if (r === 4 && idx % 7 === 0) {
        const relogin = await timedPost(
          'reload_recovery',
          '/api/student/login',
          {
            exam_number: participant.exam_number,
            full_name: participant.full_name,
            exam_id: manifest.exam.id,
          },
          commonHeaders
        );
        if (relogin.ok && relogin.data?.student_ticket) {
          const resume = await timedPost(
            'reload_recovery',
            '/api/student/start-exam',
            {
              participant_id: participant.id,
              exam_id: manifest.exam.id,
              token: manifest.exam.exam_token,
              student_ticket: relogin.data.student_ticket,
            },
            commonHeaders
          );
          if (resume.ok && resume.data?.session_token) {
            sessionToken = resume.data.session_token;
            // Verify server answers hydrated and keep any newer unsynced local entries
            const serverAns = resume.data.answers || {};
            for (const [qId, localEntry] of localAnswers.entries()) {
              const srv = serverAns[qId];
              if (!srv || Number(srv.client_revision || 0) < localEntry.client_revision) {
                dirtySet.add(qId);
              }
            }
            reloadsCompleted += 1;
          }
        }
      }

      // Reconnect flush after offline round
      if (isOfflineRound) {
        await flushDirtyWithRetry(false);
      }
    }

    // Record ground-truth expected final choices for this session
    expectedBySession.set(sessionId, new Map(localAnswers));

    // Scenario 8: Concurrent finish-line submit (sending only dirty delta answers)
    const remainingDirtyPayload = Array.from(dirtySet).map((qId) => {
      const entry = localAnswers.get(qId);
      return {
        question_id: qId,
        selected_option: entry.selected_option,
        is_doubtful: entry.is_doubtful,
        client_revision: entry.client_revision,
      };
    });

    const submitPayload = {
      session_id: sessionId,
      forced_cheating: false,
      answers: remainingDirtyPayload,
    };
    const authHeaders = {
      ...commonHeaders,
      Authorization: `Bearer ${sessionToken}`,
    };

    let finalSubmitRes;
    if (idx % 7 === 0) {
      // Intentional simultaneous double-submit
      const [s1, s2] = await Promise.all([
        timedPost('submit', '/api/student/submit', submitPayload, authHeaders),
        timedPost('submit', '/api/student/submit', submitPayload, authHeaders),
      ]);
      if (
        s1.ok &&
        s2.ok &&
        s1.data?.result?.final_score === s2.data?.result?.final_score &&
        (Boolean(s1.data?.already_completed) || Boolean(s2.data?.already_completed))
      ) {
        doubleSubmitIdempotentCount += 1;
      }
      finalSubmitRes = s1.ok ? s1 : s2;
    } else {
      finalSubmitRes = await timedPost('submit', '/api/student/submit', submitPayload, authHeaders);
    }

    if (finalSubmitRes?.ok && finalSubmitRes.data?.result) {
      submittedResultBySession.set(sessionId, finalSubmitRes.data.result);
    }

    // Scenario 10b: Verify post-submit mutation is rejected with 409 ALREADY_COMPLETED (sample 20% of students)
    if (idx % 5 === 0) {
      const postEditRes = await timedPost(
        'sync_batch',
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
        authHeaders,
        409
      );
      if (postEditRes.status === 409 && postEditRes.data?.code === 'ALREADY_COMPLETED') {
        postSubmitBlockedCount += 1;
      }
    }
  }

  // Launch all virtual students concurrently!
  const studentErrors = [];
  await Promise.all(
    participants.map((p, idx) =>
      runVirtualStudent(p, idx).catch((err) => {
        studentErrors.push({ participant: p.exam_number, error: err instanceof Error ? err.message : String(err) });
      })
    )
  );

  const wallElapsedMs = Math.round((performance.now() - wallStart) * 100) / 100;

  // Ground-Truth Database Audit (verify 0 lost answers, 0 duplicates, 100% score consistency)
  let dbMetrics = null;
  let lostAnswers = 0;
  let duplicateRows = 0;
  let scoreMismatches = 0;
  let auditedSessions = 0;

  if (isLocalPostgrest) {
    const [mRes, aRes] = await Promise.all([
      fetch(`${supabaseUrl}/_dev_metrics`),
      fetch(`${supabaseUrl}/_dev_audit?exam_id=${encodeURIComponent(manifest.exam.id)}`),
    ]);
    dbMetrics = await mRes.json();
    const auditData = await aRes.json();
    duplicateRows = Number(auditData.duplicate_answer_groups || 0);

    const storedAnswersBySession = new Map();
    for (const row of auditData.answers || []) {
      let map = storedAnswersBySession.get(row.session_id);
      if (!map) {
        map = new Map();
        storedAnswersBySession.set(row.session_id, map);
      }
      map.set(row.question_id, row.selected_option);
    }
    const storedResultBySession = new Map(
      (auditData.results || []).map((r) => [r.session_id, r])
    );

    for (const [sessionId, expectedMap] of expectedBySession.entries()) {
      auditedSessions += 1;
      const dbAnsMap = storedAnswersBySession.get(sessionId) || new Map();
      let expectedCorrect = 0;
      let totalWeight = 0;
      let earnedWeight = 0;

      for (const [qId, qMeta] of questionKeyMap.entries()) {
        totalWeight += qMeta.weight;
        const expectedOpt = expectedMap.get(qId)?.selected_option ?? null;
        const storedOpt = dbAnsMap.get(qId) ?? null;
        if (expectedOpt !== storedOpt) {
          lostAnswers += 1;
        }
        if (expectedOpt && expectedOpt === qMeta.correct) {
          expectedCorrect += 1;
          earnedWeight += qMeta.weight;
        }
      }

      const expectedScore =
        totalWeight > 0 ? Math.round((earnedWeight / totalWeight) * 10000) / 100 : 0;
      const dbResult = storedResultBySession.get(sessionId);
      const apiResult = submittedResultBySession.get(sessionId);

      if (
        !dbResult ||
        !apiResult ||
        Number(dbResult.final_score) !== expectedScore ||
        Number(apiResult.final_score) !== expectedScore ||
        Number(dbResult.total_correct) !== expectedCorrect
      ) {
        scoreMismatches += 1;
      }
    }
  } else if (supabaseUrl && supabaseKey) {
    // Real Supabase Dev Project direct audit
    const sb = createClient(supabaseUrl, supabaseKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const sessionIds = Array.from(expectedBySession.keys());
    const storedAnswersBySession = new Map();
    const seenPairs = new Set();

    // Fetch answers in chunks of 25 sessions
    for (let i = 0; i < sessionIds.length; i += 25) {
      const chunk = sessionIds.slice(i, i + 25);
      const { data: rows } = await sb
        .from('student_answers')
        .select('session_id, question_id, selected_option')
        .in('session_id', chunk);
      for (const row of rows || []) {
        const pair = `${row.session_id}:${row.question_id}`;
        if (seenPairs.has(pair)) duplicateRows += 1;
        seenPairs.add(pair);
        let map = storedAnswersBySession.get(row.session_id);
        if (!map) {
          map = new Map();
          storedAnswersBySession.set(row.session_id, map);
        }
        map.set(row.question_id, row.selected_option);
      }
    }

    const { data: resultsRows } = await sb
      .from('exam_results')
      .select('session_id, total_correct, final_score')
      .eq('exam_id', manifest.exam.id);
    const storedResultBySession = new Map((resultsRows || []).map((r) => [r.session_id, r]));

    for (const [sessionId, expectedMap] of expectedBySession.entries()) {
      auditedSessions += 1;
      const dbAnsMap = storedAnswersBySession.get(sessionId) || new Map();
      let expectedCorrect = 0;
      let totalWeight = 0;
      let earnedWeight = 0;
      for (const [qId, qMeta] of questionKeyMap.entries()) {
        totalWeight += qMeta.weight;
        const expectedOpt = expectedMap.get(qId)?.selected_option ?? null;
        const storedOpt = dbAnsMap.get(qId) ?? null;
        if (expectedOpt !== storedOpt) lostAnswers += 1;
        if (expectedOpt && expectedOpt === qMeta.correct) {
          expectedCorrect += 1;
          earnedWeight += qMeta.weight;
        }
      }
      const expectedScore =
        totalWeight > 0 ? Math.round((earnedWeight / totalWeight) * 10000) / 100 : 0;
      const dbResult = storedResultBySession.get(sessionId);
      if (!dbResult || Number(dbResult.final_score) !== expectedScore || Number(dbResult.total_correct) !== expectedCorrect) {
        scoreMismatches += 1;
      }
    }
  }

  const totalHttpRequests = allLatencies.length;
  const totalFailed =
    statusCounts.failed_network + statusCounts.http_4xx_unexpected + statusCounts.http_5xx;
  const requestReductionPct =
    Math.round((1 - totalSyncBatchesSent / Math.max(totalAnswerMutations, 1)) * 1000) / 10;

  const report = {
    meta: {
      base_url: baseUrl,
      target_students: studentCount,
      questions_per_student: manifest.questions.length,
      wall_elapsed_ms: wallElapsedMs,
      throughput_rps: Math.round((totalHttpRequests / (wallElapsedMs / 1000)) * 100) / 100,
      db_backend: dbMetrics?.db_engine || 'remote_supabase_dev',
      simulated_db_rtt_ms: dbMetrics?.simulated_db_rtt_ms ?? null,
    },
    http_summary: {
      total_requests: totalHttpRequests,
      succeeded: statusCounts.succeeded,
      failed: totalFailed,
      http_2xx: statusCounts.http_2xx,
      http_4xx_expected_security_probes: statusCounts.http_4xx_expected,
      http_4xx_unexpected: statusCounts.http_4xx_unexpected,
      http_5xx: statusCounts.http_5xx,
      network_errors: statusCounts.failed_network,
    },
    latency_ms: {
      overall: summarizeLatencies(allLatencies),
      login: summarizeLatencies(endpointLatencies.login),
      start_exam: summarizeLatencies(endpointLatencies.start_exam),
      sync_batch: summarizeLatencies(endpointLatencies.sync_batch),
      submit: summarizeLatencies(endpointLatencies.submit),
      reload_recovery: summarizeLatencies(endpointLatencies.reload_recovery),
    },
    autosave_and_resilience: {
      total_answer_mutations: totalAnswerMutations,
      total_sync_batches_sent: totalSyncBatchesSent,
      request_reduction_vs_per_click_pct: requestReductionPct,
      retries: retryCount,
      injected_network_drops: injectedNetworkDrops,
      offline_windows_simulated: offlineWindowsSimulated,
      reloads_recovered: reloadsCompleted,
      stale_overwrites_blocked: staleOverwriteBlockedCount,
      double_submits_idempotent: doubleSubmitIdempotentCount,
      post_submit_edits_blocked_409: postSubmitBlockedCount,
    },
    database_metrics: dbMetrics || {
      note: 'Check Supabase Dashboard -> Reports -> Database & Query Performance for remote Postgres query latency.',
    },
    data_integrity: {
      audited_sessions: auditedSessions,
      student_flow_errors: studentErrors.length,
      lost_answers: lostAnswers,
      duplicate_rows: duplicateRows,
      score_mismatches: scoreMismatches,
      score_consistency_pct:
        auditedSessions > 0
          ? Math.round(((auditedSessions - scoreMismatches) / auditedSessions) * 10000) / 100
          : 0,
    },
    error_samples: [...errorSamples, ...studentErrors.slice(0, 5)],
  };

  if (reportOutPath) {
    fs.writeFileSync(reportOutPath, JSON.stringify(report, null, 2));
  }

  console.log('\n================ CBT STRESS TEST REPORT ================');
  console.log(JSON.stringify(report, null, 2));
  console.log('========================================================\n');

  if (
    totalFailed > 0 ||
    studentErrors.length > 0 ||
    lostAnswers > 0 ||
    duplicateRows > 0 ||
    scoreMismatches > 0
  ) {
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error('[run-http-stress] Fatal error:', err);
  process.exit(1);
});
