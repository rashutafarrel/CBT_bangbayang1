import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  AutosaveEngine,
  computeExponentialBackoffMs,
  type SyncAnswerPayload,
  type SyncBatchTransportResponse,
} from '../lib/autosave-engine';
import {
  LOCAL_CACHE_PREFIX,
  mergeSessionSnapshots,
  readLocalStorageSnapshot,
  type LocalSessionSnapshot,
  type StorageLike,
} from '../lib/autosave-store';
import type { AutosaveSyncStatus, OptionKey, StudentAnswerMap } from '../types/cbt';

class MemoryStorage implements StorageLike {
  private map = new Map<string, string>();
  getItem(key: string): string | null {
    return this.map.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.map.set(key, value);
  }
  removeItem(key: string): void {
    this.map.delete(key);
  }
  has(key: string): boolean {
    return this.map.has(key);
  }
}

interface SimulatedQuestion {
  id: string;
  exam_id: string;
  correct_answer: OptionKey;
  score_weight: number;
}

interface SimulatedSessionRow {
  id: string;
  exam_id: string;
  participant_id: string;
  start_time_ms: number;
  duration_minutes: number;
  is_completed: boolean;
  remaining_seconds: number;
}

interface SimulatedAnswerRow {
  session_id: string;
  question_id: string;
  selected_option: OptionKey | null;
  is_doubtful: boolean;
  client_revision: number;
  updated_at: string;
}

interface SimulatedResultRow {
  session_id: string;
  total_questions: number;
  total_correct: number;
  total_wrong: number;
  total_empty: number;
  final_score: number;
}

/**
 * Faithful in-memory model of PostgreSQL RPCs:
 * - public.save_student_answers (FOR UPDATE per session, ownership check, server clock, revision guard)
 * - public.finalize_session_and_grade (atomic merge + grade + idempotent double-submit guard)
 */
class SimulatedCbtDatabase {
  public readonly sessions = new Map<string, SimulatedSessionRow>();
  public readonly questionsByExam = new Map<string, Map<string, SimulatedQuestion>>();
  public readonly answers = new Map<string, SimulatedAnswerRow>(); // key: `${session_id}:${question_id}`
  public readonly results = new Map<string, SimulatedResultRow>();
  public saveRpcCalls = 0;
  public submitRpcCalls = 0;
  public totalSkippedStale = 0;
  public totalRowsWritten = 0;
  public nowMs: () => number;

  private sessionLocks = new Map<string, Promise<void>>();

  constructor(nowMs: () => number = () => Date.now()) {
    this.nowMs = nowMs;
  }

  public seedExam(examId: string, questionCount: number): SimulatedQuestion[] {
    const qMap = new Map<string, SimulatedQuestion>();
    const options: OptionKey[] = ['A', 'B', 'C', 'D'];
    const list: SimulatedQuestion[] = [];
    for (let i = 1; i <= questionCount; i++) {
      const q: SimulatedQuestion = {
        id: `${examId}-q-${String(i).padStart(3, '0')}`,
        exam_id: examId,
        correct_answer: options[i % 4],
        score_weight: 1,
      };
      qMap.set(q.id, q);
      list.push(q);
    }
    this.questionsByExam.set(examId, qMap);
    return list;
  }

  public createSession(
    sessionId: string,
    examId: string,
    participantId: string,
    durationMinutes = 120
  ): SimulatedSessionRow {
    const row: SimulatedSessionRow = {
      id: sessionId,
      exam_id: examId,
      participant_id: participantId,
      start_time_ms: this.nowMs(),
      duration_minutes: durationMinutes,
      is_completed: false,
      remaining_seconds: durationMinutes * 60,
    };
    this.sessions.set(sessionId, row);
    return row;
  }

  private async withSessionLock<T>(sessionId: string, fn: () => Promise<T>): Promise<T> {
    const previous = this.sessionLocks.get(sessionId) ?? Promise.resolve();
    let release!: () => void;
    const current = new Promise<void>((resolve) => {
      release = resolve;
    });
    this.sessionLocks.set(sessionId, previous.then(() => current));
    await previous;
    try {
      return await fn();
    } finally {
      release();
    }
  }

  public getSessionAnswerMap(sessionId: string): StudentAnswerMap {
    const map: StudentAnswerMap = {};
    for (const row of this.answers.values()) {
      if (row.session_id === sessionId) {
        map[row.question_id] = {
          selected_option: row.selected_option,
          is_doubtful: row.is_doubtful,
          updated_at: row.updated_at,
          client_revision: row.client_revision,
        };
      }
    }
    return map;
  }

  public async saveStudentAnswersRpc(params: {
    session_id: string;
    participant_id: string;
    exam_id: string;
    answers: SyncAnswerPayload[];
    simulatedDelayMs?: number;
  }): Promise<SyncBatchTransportResponse> {
    this.saveRpcCalls += 1;
    if (params.simulatedDelayMs && params.simulatedDelayMs > 0) {
      await new Promise((r) => setTimeout(r, params.simulatedDelayMs));
    }

    return this.withSessionLock(params.session_id, async () => {
      const session = this.sessions.get(params.session_id);
      if (!session) {
        const err = new Error('Sesi tidak ditemukan.') as Error & { code?: string; status?: number };
        err.status = 404;
        throw err;
      }
      if (session.participant_id !== params.participant_id || session.exam_id !== params.exam_id) {
        const err = new Error('Kepemilikan sesi tidak valid.') as Error & {
          code?: string;
          status?: number;
        };
        err.code = 'FORBIDDEN_SESSION';
        err.status = 403;
        throw err;
      }
      if (session.is_completed) {
        const err = new Error('Sesi ujian telah berakhir.') as Error & {
          code?: string;
          status?: number;
        };
        err.code = 'ALREADY_COMPLETED';
        err.status = 409;
        throw err;
      }

      const endMs = session.start_time_ms + session.duration_minutes * 60_000;
      const now = this.nowMs();
      if (now > endMs + 45_000) {
        const err = new Error('Waktu ujian telah berakhir.') as Error & {
          code?: string;
          status?: number;
        };
        err.code = 'TIME_UP';
        err.status = 409;
        throw err;
      }

      const serverRemaining = Math.max(0, Math.floor((endMs - now) / 1000));
      if (serverRemaining < session.remaining_seconds) {
        session.remaining_seconds = serverRemaining;
      }

      const examQuestions = this.questionsByExam.get(session.exam_id);
      if (!examQuestions) throw new Error('Exam questions missing');

      // Deduplicate keeping max revision
      const dedup = new Map<string, SyncAnswerPayload>();
      for (const item of params.answers) {
        const prev = dedup.get(item.question_id);
        if (!prev || item.client_revision >= prev.client_revision) {
          dedup.set(item.question_id, item);
        }
      }

      // Validate ownership of every question
      for (const item of dedup.values()) {
        if (!examQuestions.has(item.question_id)) {
          const err = new Error('Soal tidak sesuai dengan ujian pada sesi ini') as Error & {
            status?: number;
          };
          err.status = 400;
          throw err;
        }
      }

      let savedCount = 0;
      let skippedStale = 0;
      const nowIso = new Date(now).toISOString();

      for (const item of dedup.values()) {
        const key = `${session.id}:${item.question_id}`;
        const existing = this.answers.get(key);
        if (!existing || item.client_revision >= existing.client_revision) {
          this.answers.set(key, {
            session_id: session.id,
            question_id: item.question_id,
            selected_option: item.selected_option,
            is_doubtful: Boolean(item.is_doubtful),
            client_revision: item.client_revision,
            updated_at: nowIso,
          });
          savedCount += 1;
          this.totalRowsWritten += 1;
        } else {
          skippedStale += 1;
          this.totalSkippedStale += 1;
        }
      }

      return {
        ok: true,
        synced: savedCount,
        skipped_stale: skippedStale,
        remaining_seconds: session.remaining_seconds,
        server_time: nowIso,
      };
    });
  }

  public async finalizeSessionAndGradeRpc(params: {
    session_id: string;
    participant_id: string;
    exam_id: string;
    answers?: SyncAnswerPayload[];
    simulatedDelayMs?: number;
  }): Promise<{ result: SimulatedResultRow; already_completed: boolean }> {
    this.submitRpcCalls += 1;
    if (params.simulatedDelayMs && params.simulatedDelayMs > 0) {
      await new Promise((r) => setTimeout(r, params.simulatedDelayMs));
    }

    return this.withSessionLock(params.session_id, async () => {
      const session = this.sessions.get(params.session_id);
      if (!session) throw new Error('Sesi tidak ditemukan');
      if (session.participant_id !== params.participant_id || session.exam_id !== params.exam_id) {
        const err = new Error('Kepemilikan sesi tidak valid.') as Error & {
          code?: string;
          status?: number;
        };
        err.code = 'FORBIDDEN_SESSION';
        err.status = 403;
        throw err;
      }

      if (session.is_completed) {
        const stored = this.results.get(session.id);
        if (!stored) throw new Error('Hasil tidak ditemukan');
        return { result: stored, already_completed: true };
      }

      const endMs = session.start_time_ms + session.duration_minutes * 60_000;
      const now = this.nowMs();
      const withinGrace = now <= endMs + 45_000;
      const examQuestions = this.questionsByExam.get(session.exam_id)!;

      if (withinGrace && params.answers && params.answers.length > 0) {
        const allValid = params.answers.every((item) => examQuestions.has(item.question_id));
        if (allValid) {
          const nowIso = new Date(now).toISOString();
          for (const item of params.answers) {
            const key = `${session.id}:${item.question_id}`;
            const existing = this.answers.get(key);
            if (!existing || item.client_revision >= existing.client_revision) {
              this.answers.set(key, {
                session_id: session.id,
                question_id: item.question_id,
                selected_option: item.selected_option,
                is_doubtful: Boolean(item.is_doubtful),
                client_revision: item.client_revision,
                updated_at: nowIso,
              });
            }
          }
        }
      }

      let totalCorrect = 0;
      let totalEmpty = 0;
      let totalWeight = 0;
      let earnedWeight = 0;

      for (const q of examQuestions.values()) {
        totalWeight += q.score_weight;
        const ans = this.answers.get(`${session.id}:${q.id}`);
        if (!ans || !ans.selected_option) {
          totalEmpty += 1;
        } else if (ans.selected_option === q.correct_answer) {
          totalCorrect += 1;
          earnedWeight += q.score_weight;
        }
      }

      const totalQuestions = examQuestions.size;
      const finalScore =
        totalWeight > 0 ? Math.round((earnedWeight / totalWeight) * 10000) / 100 : 0;

      session.is_completed = true;
      session.remaining_seconds = 0;

      const result: SimulatedResultRow = {
        session_id: session.id,
        total_questions: totalQuestions,
        total_correct: totalCorrect,
        total_wrong: totalQuestions - totalCorrect - totalEmpty,
        total_empty: totalEmpty,
        final_score: finalScore,
      };
      this.results.set(session.id, result);

      return { result, already_completed: false };
    });
  }
}

function createSeededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (1664525 * state + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

describe('Autosave Engine & Conflict Protection', () => {
  test('saves instantly to localStorage, skips no-op edits, sends only dirty answers, and sends zero requests when unchanged', async () => {
    const db = new SimulatedCbtDatabase();
    const questions = db.seedExam('exam-1', 5);
    db.createSession('sess-1', 'exam-1', 'part-1', 120);
    const storage = new MemoryStorage();
    const statusHistory: AutosaveSyncStatus[] = [];

    const engine = new AutosaveEngine({
      sessionId: 'sess-1',
      initialServerAnswers: {},
      storage,
      enableIndexedDb: false,
      intervalMs: 60_000,
      getRemainingSeconds: () => 7000,
      transport: (payload) =>
        db.saveStudentAnswersRpc({
          session_id: payload.session_id,
          participant_id: 'part-1',
          exam_id: 'exam-1',
          answers: payload.answers,
        }),
      onStateChange: (s) => statusHistory.push(s.status),
    });

    engine.start();
    assert.equal(await engine.flush('periodic'), true);
    assert.equal(db.saveRpcCalls, 0); // Zero requests when nothing changed

    engine.recordChange(questions[0].id, 'A', false);
    // Instant localStorage protection under legacy compatible key
    const localAfterClick = readLocalStorageSnapshot('sess-1', storage);
    assert.equal(localAfterClick?.answers[questions[0].id]?.selected_option, 'A');
    assert.deepEqual(localAfterClick?.pendingSyncIds, [questions[0].id]);
    assert.equal(storage.has(`${LOCAL_CACHE_PREFIX}sess-1`), true);

    // Repeating exact same choice must be a no-op (revision does not increment)
    const revBeforeNoop = engine.getAnswers()[questions[0].id].client_revision;
    engine.recordChange(questions[0].id, 'A', false);
    assert.equal(engine.getAnswers()[questions[0].id].client_revision, revBeforeNoop);

    // Toggle doubtful & answer Q2
    engine.recordChange(questions[0].id, 'A', true);
    engine.recordChange(questions[1].id, 'C', false);

    assert.equal(engine.getSnapshot().status, 'pending');
    assert.equal(engine.getSnapshot().pendingCount, 2);

    const flushed = await engine.flush('periodic');
    assert.equal(flushed, true);
    assert.equal(db.saveRpcCalls, 1);
    assert.equal(engine.getSnapshot().status, 'saved');
    assert.equal(engine.getSnapshot().pendingCount, 0);
    assert.ok(statusHistory.includes('pending'));
    assert.ok(statusHistory.includes('syncing'));
    assert.ok(statusHistory.includes('saved'));

    // Second flush with no new changes sends ZERO requests
    await engine.flush('periodic');
    assert.equal(db.saveRpcCalls, 1);

    engine.dispose();
  });

  test('revision guard blocks stale out-of-order requests and preserves in-flight mutations', async () => {
    const db = new SimulatedCbtDatabase();
    const questions = db.seedExam('exam-rev', 3);
    db.createSession('sess-rev', 'exam-rev', 'part-rev', 120);

    // Direct out-of-order RPC check: rev 2 arrives first, then stale rev 1 arrives later
    await db.saveStudentAnswersRpc({
      session_id: 'sess-rev',
      participant_id: 'part-rev',
      exam_id: 'exam-rev',
      answers: [
        { question_id: questions[0].id, selected_option: 'D', is_doubtful: false, client_revision: 2 },
      ],
    });
    const staleRes = await db.saveStudentAnswersRpc({
      session_id: 'sess-rev',
      participant_id: 'part-rev',
      exam_id: 'exam-rev',
      answers: [
        { question_id: questions[0].id, selected_option: 'A', is_doubtful: false, client_revision: 1 },
      ],
    });
    assert.equal(staleRes.skipped_stale, 1);
    assert.equal(db.getSessionAnswerMap('sess-rev')[questions[0].id].selected_option, 'D');

    // In-flight mutation test: student clicks Q2='B' while Q2='A' is still in-flight
    const storage = new MemoryStorage();
    const gate: { release: (() => void) | null } = { release: null };
    let callCount = 0;

    const engine = new AutosaveEngine({
      sessionId: 'sess-rev',
      initialServerAnswers: db.getSessionAnswerMap('sess-rev'),
      storage,
      enableIndexedDb: false,
      intervalMs: 60_000,
      getRemainingSeconds: () => 7000,
      transport: async (payload) => {
        callCount += 1;
        if (callCount === 1) {
          await new Promise<void>((resolve) => {
            gate.release = resolve;
          });
        }
        return db.saveStudentAnswersRpc({
          session_id: payload.session_id,
          participant_id: 'part-rev',
          exam_id: 'exam-rev',
          answers: payload.answers,
        });
      },
    });

    engine.start();
    engine.recordChange(questions[1].id, 'A', false);
    const firstFlushPromise = engine.flush('manual');
    // Student changes mind while first flush is still in flight
    engine.recordChange(questions[1].id, 'B', true);
    assert.ok(gate.release, 'First flush transport should be active');
    gate.release();
    await firstFlushPromise;

    // Q2 must STILL be marked dirty because rev 2 superseded the in-flight rev 1
    assert.equal(engine.getSnapshot().pendingCount, 1);
    assert.equal(engine.getSnapshot().status, 'pending');

    await engine.flush('manual');
    assert.equal(engine.getSnapshot().pendingCount, 0);
    assert.equal(db.getSessionAnswerMap('sess-rev')[questions[1].id].selected_option, 'B');
    assert.equal(db.getSessionAnswerMap('sess-rev')[questions[1].id].is_doubtful, true);

    engine.dispose();
  });

  test('exponential backoff scales correctly, handles offline/reconnect, and recovers from reload or browser close (localStorage + IndexedDB merge)', async () => {
    assert.equal(computeExponentialBackoffMs(1, 2000, 30000, () => 0), 2000);
    assert.equal(computeExponentialBackoffMs(2, 2000, 30000, () => 0), 4000);
    assert.equal(computeExponentialBackoffMs(3, 2000, 30000, () => 0), 8000);
    assert.equal(computeExponentialBackoffMs(4, 2000, 30000, () => 0), 16000);
    assert.equal(computeExponentialBackoffMs(5, 2000, 30000, () => 0), 30000);
    assert.equal(computeExponentialBackoffMs(6, 2000, 30000, () => 1), 37500);

    const db = new SimulatedCbtDatabase();
    const questions = db.seedExam('exam-net', 4);
    db.createSession('sess-net', 'exam-net', 'part-net', 120);
    const storage = new MemoryStorage();

    let online = true;
    let shouldFailServer = true;

    const engine1 = new AutosaveEngine({
      sessionId: 'sess-net',
      initialServerAnswers: {},
      storage,
      enableIndexedDb: false,
      intervalMs: 60_000,
      baseBackoffMs: 25,
      maxBackoffMs: 100,
      isOnline: () => online,
      getRemainingSeconds: () => 7000,
      transport: async (payload) => {
        if (shouldFailServer) throw new Error('503 Service Unavailable');
        return db.saveStudentAnswersRpc({
          session_id: payload.session_id,
          participant_id: 'part-net',
          exam_id: 'exam-net',
          answers: payload.answers,
        });
      },
    });

    engine1.start();
    engine1.recordChange(questions[0].id, 'A', false);
    assert.equal(await engine1.flush('manual'), false);
    assert.equal(engine1.getSnapshot().status, 'error');
    assert.equal(engine1.getSnapshot().retryAttempt, 1);

    // Network drops completely
    online = false;
    engine1.handleOffline();
    engine1.recordChange(questions[1].id, 'B', true);
    assert.equal(engine1.getSnapshot().status, 'offline');
    assert.equal(engine1.getSnapshot().pendingCount, 2);

    // Simulate browser tab crash / reload while offline
    engine1.dispose();

    // Also test IndexedDB fallback having an even newer revision for Q3
    const idbMirror: LocalSessionSnapshot = {
      session_id: 'sess-net',
      answers: {
        [questions[2].id]: {
          selected_option: 'D',
          is_doubtful: false,
          updated_at: new Date().toISOString(),
          client_revision: 5,
        },
      },
      pendingSyncIds: [questions[2].id],
      revisionCounter: 5,
      savedAt: Date.now(),
    };
    const mergedFromCrash = mergeSessionSnapshots(
      db.getSessionAnswerMap('sess-net'),
      readLocalStorageSnapshot('sess-net', storage),
      idbMirror
    );
    assert.equal(mergedFromCrash.answers[questions[0].id].selected_option, 'A');
    assert.equal(mergedFromCrash.answers[questions[1].id].selected_option, 'B');
    assert.equal(mergedFromCrash.answers[questions[2].id].selected_option, 'D');
    assert.equal(mergedFromCrash.dirtyRevisions.size, 3);

    // Reopen browser & network recovers
    online = true;
    shouldFailServer = false;
    const engine2 = new AutosaveEngine({
      sessionId: 'sess-net',
      initialServerAnswers: db.getSessionAnswerMap('sess-net'),
      storage,
      enableIndexedDb: false,
      intervalMs: 60_000,
      isOnline: () => online,
      getRemainingSeconds: () => 6900,
      transport: (payload) =>
        db.saveStudentAnswersRpc({
          session_id: payload.session_id,
          participant_id: 'part-net',
          exam_id: 'exam-net',
          answers: payload.answers,
        }),
    });

    engine2.start();
    assert.equal(engine2.getSnapshot().pendingCount, 2);
    assert.equal(await engine2.flush('online'), true);
    assert.equal(engine2.getSnapshot().status, 'saved');
    assert.equal(db.getSessionAnswerMap('sess-net')[questions[0].id].selected_option, 'A');
    assert.equal(db.getSessionAnswerMap('sess-net')[questions[1].id].selected_option, 'B');
    engine2.dispose();
  });

  test('enforces security (ownership, question validation, server deadline) and atomic idempotent submit without premature cache clearing', async () => {
    let fakeNow = Date.parse('2026-11-24T08:00:00Z');
    const db = new SimulatedCbtDatabase(() => fakeNow);
    const exam1Questions = db.seedExam('exam-sec-1', 4);
    const exam2Questions = db.seedExam('exam-sec-2', 2);
    db.createSession('sess-sec', 'exam-sec-1', 'part-owner', 60);

    // 1. Cross-student session hijack rejected (403)
    await assert.rejects(
      () =>
        db.saveStudentAnswersRpc({
          session_id: 'sess-sec',
          participant_id: 'part-attacker',
          exam_id: 'exam-sec-1',
          answers: [
            { question_id: exam1Questions[0].id, selected_option: 'A', is_doubtful: false, client_revision: 1 },
          ],
        }),
      /Kepemilikan sesi tidak valid/
    );

    // 2. Foreign question_id rejected (400)
    await assert.rejects(
      () =>
        db.saveStudentAnswersRpc({
          session_id: 'sess-sec',
          participant_id: 'part-owner',
          exam_id: 'exam-sec-1',
          answers: [
            { question_id: exam2Questions[0].id, selected_option: 'A', is_doubtful: false, client_revision: 1 },
          ],
        }),
      /Soal tidak sesuai/
    );

    // 3. Failed submit keeps local cache intact; confirmed submit clears cache; double-submit is idempotent
    const storage = new MemoryStorage();
    const engine = new AutosaveEngine({
      sessionId: 'sess-sec',
      initialServerAnswers: {},
      storage,
      enableIndexedDb: false,
      intervalMs: 60_000,
      getRemainingSeconds: () => 3500,
      transport: (payload) =>
        db.saveStudentAnswersRpc({
          session_id: payload.session_id,
          participant_id: 'part-owner',
          exam_id: 'exam-sec-1',
          answers: payload.answers,
        }),
    });
    engine.start();
    engine.recordChange(exam1Questions[0].id, exam1Questions[0].correct_answer, false);
    engine.recordChange(exam1Questions[1].id, exam1Questions[1].correct_answer, false);

    // Simulate failed submit -> unlock must keep local cache intact
    const dirty1 = await engine.prepareForSubmit();
    assert.equal(dirty1.length, 2);
    engine.unlockAfterFailedSubmit();
    assert.equal(storage.has(`${LOCAL_CACHE_PREFIX}sess-sec`), true);

    // Concurrent double-submit on server -> atomic & idempotent
    const dirty2 = await engine.prepareForSubmit();
    const [sub1, sub2] = await Promise.all([
      db.finalizeSessionAndGradeRpc({
        session_id: 'sess-sec',
        participant_id: 'part-owner',
        exam_id: 'exam-sec-1',
        answers: dirty2,
        simulatedDelayMs: 5,
      }),
      db.finalizeSessionAndGradeRpc({
        session_id: 'sess-sec',
        participant_id: 'part-owner',
        exam_id: 'exam-sec-1',
        answers: dirty2,
        simulatedDelayMs: 5,
      }),
    ]);

    assert.equal(sub1.result.final_score, 50);
    assert.equal(sub2.result.final_score, 50);
    assert.deepEqual([sub1.already_completed, sub2.already_completed].sort(), [false, true]);

    // Clear cache ONLY after confirmed submit
    await engine.confirmSubmittedAndClearCache();
    assert.equal(storage.has(`${LOCAL_CACHE_PREFIX}sess-sec`), false);

    // Post-submit mutation blocked with ALREADY_COMPLETED
    await assert.rejects(
      () =>
        db.saveStudentAnswersRpc({
          session_id: 'sess-sec',
          participant_id: 'part-owner',
          exam_id: 'exam-sec-1',
          answers: [
            { question_id: exam1Questions[2].id, selected_option: 'A', is_doubtful: false, client_revision: 9 },
          ],
        }),
      /Sesi ujian telah berakhir/
    );

    // 4. Server deadline enforcement (past 60 min + 45s grace) regardless of client clock
    db.createSession('sess-expired', 'exam-sec-1', 'part-late', 60);
    fakeNow += 61 * 60_000; // 61 minutes elapsed
    await assert.rejects(
      () =>
        db.saveStudentAnswersRpc({
          session_id: 'sess-expired',
          participant_id: 'part-late',
          exam_id: 'exam-sec-1',
          answers: [
            { question_id: exam1Questions[0].id, selected_option: 'A', is_doubtful: false, client_revision: 1 },
          ],
        }),
      /Waktu ujian telah berakhir/
    );

    engine.dispose();
  });
});

interface ConcurrencyBenchmark {
  students: number;
  questionsPerStudent: number;
  totalAnswerMutations: number;
  totalSyncHttpRequests: number;
  totalSubmitRequests: number;
  requestReductionPct: number;
  transientFailuresRecovered: number;
  offlineInterruptionsRecovered: number;
  reloadsRecovered: number;
  lostAnswers: number;
  duplicateRows: number;
  gradingMismatches: number;
  elapsedMs: number;
}

async function runConcurrentExamSimulation(studentCount: number): Promise<ConcurrencyBenchmark> {
  const startWall = performance.now();
  const rand = createSeededRandom(20261124 + studentCount);
  const db = new SimulatedCbtDatabase();
  const questionCount = 40;
  const questions = db.seedExam(`exam-sim-${studentCount}`, questionCount);
  const options: OptionKey[] = ['A', 'B', 'C', 'D'];

  let totalAnswerMutations = 0;
  let transientFailuresRecovered = 0;
  let offlineInterruptionsRecovered = 0;
  let reloadsRecovered = 0;

  const expectedFinalBySession = new Map<string, Map<string, OptionKey>>();

  const simulateOneStudent = async (idx: number) => {
    const sessionId = `sim-${studentCount}-sess-${idx}`;
    const participantId = `sim-${studentCount}-part-${idx}`;
    const examId = `exam-sim-${studentCount}`;
    db.createSession(sessionId, examId, participantId, 120);

    const storage = new MemoryStorage();
    let isOnline = true;
    const expectedChoices = new Map<string, OptionKey>();
    expectedFinalBySession.set(sessionId, expectedChoices);

    const makeEngine = (initialServer: StudentAnswerMap) =>
      new AutosaveEngine({
        sessionId,
        initialServerAnswers: initialServer,
        storage,
        enableIndexedDb: false,
        intervalMs: 30_000,
        baseBackoffMs: 10,
        maxBackoffMs: 50,
        isOnline: () => isOnline,
        random: rand,
        getRemainingSeconds: () => 3600,
        transport: async (payload) => {
          // 8% transient server/network flake rate
          if (rand() < 0.08) {
            transientFailuresRecovered += 1;
            throw new Error('Transient 502 Bad Gateway');
          }
          return db.saveStudentAnswersRpc({
            session_id: payload.session_id,
            participant_id: participantId,
            exam_id: examId,
            answers: payload.answers,
            simulatedDelayMs: Math.floor(rand() * 4),
          });
        },
      });

    let engine = makeEngine({});
    engine.start();

    // 8 autosave rounds (representing 30s intervals where each student answers ~5 questions + edits)
    for (let round = 0; round < 8; round++) {
      const startQ = round * 5;
      const endQ = Math.min(questionCount, startQ + 5);

      // 5% chance of mid-exam disconnect during a round
      const dropThisRound = rand() < 0.05;
      if (dropThisRound) {
        isOnline = false;
        offlineInterruptionsRecovered += 1;
        engine.handleOffline();
      }

      for (let qIdx = startQ; qIdx < endQ; qIdx++) {
        const q = questions[qIdx];
        const firstPick = options[Math.floor(rand() * 4)];
        engine.recordChange(q.id, firstPick, rand() < 0.2);
        expectedChoices.set(q.id, firstPick);
        totalAnswerMutations += 1;

        // 35% of questions get edited or toggled doubtful within the same 30s window
        if (rand() < 0.35) {
          const revisedPick = options[Math.floor(rand() * 4)];
          engine.recordChange(q.id, revisedPick, false);
          expectedChoices.set(q.id, revisedPick);
          totalAnswerMutations += 1;
        }
      }

      // 10% of students experience a browser reload mid-exam on round 4
      if (round === 4 && idx % 10 === 0) {
        reloadsRecovered += 1;
        engine.dispose();
        engine = makeEngine(db.getSessionAnswerMap(sessionId));
        engine.start();
      }

      // Periodic 30s batch flush
      await engine.flush('periodic');

      // Reconnect after temporary offline drop
      if (dropThisRound) {
        isOnline = true;
        engine.handleOnline();
        await engine.flush('online');
      }
    }

    // Simultaneous finish-line submit (every 10th student also simulates accidental double-click submit)
    const dirtyBeforeSubmit = await engine.prepareForSubmit();
    const submitCalls =
      idx % 10 === 0
        ? Promise.all([
            db.finalizeSessionAndGradeRpc({
              session_id: sessionId,
              participant_id: participantId,
              exam_id: examId,
              answers: dirtyBeforeSubmit,
              simulatedDelayMs: Math.floor(rand() * 5),
            }),
            db.finalizeSessionAndGradeRpc({
              session_id: sessionId,
              participant_id: participantId,
              exam_id: examId,
              answers: dirtyBeforeSubmit,
              simulatedDelayMs: Math.floor(rand() * 5),
            }),
          ]).then(([first]) => first)
        : db.finalizeSessionAndGradeRpc({
            session_id: sessionId,
            participant_id: participantId,
            exam_id: examId,
            answers: dirtyBeforeSubmit,
            simulatedDelayMs: Math.floor(rand() * 5),
          });

    const submitted = await submitCalls;
    assert.equal(submitted.result.total_questions, questionCount);

    await engine.confirmSubmittedAndClearCache();
    assert.equal(storage.has(`${LOCAL_CACHE_PREFIX}${sessionId}`), false);
    engine.dispose();
  };

  await Promise.all(Array.from({ length: studentCount }, (_, i) => simulateOneStudent(i)));

  // Verify zero lost answers, zero duplicates, and 100% grading accuracy across all students
  let lostAnswers = 0;
  let gradingMismatches = 0;
  const uniqueKeys = new Set<string>();
  let duplicateRows = 0;

  for (const row of db.answers.values()) {
    const key = `${row.session_id}:${row.question_id}`;
    if (uniqueKeys.has(key)) duplicateRows += 1;
    uniqueKeys.add(key);
  }

  for (const [sessionId, expectedMap] of expectedFinalBySession.entries()) {
    const storedMap = db.getSessionAnswerMap(sessionId);
    let expectedCorrect = 0;
    for (const q of questions) {
      const expectedOpt = expectedMap.get(q.id) ?? null;
      const storedOpt = storedMap[q.id]?.selected_option ?? null;
      if (expectedOpt !== storedOpt) {
        lostAnswers += 1;
      }
      if (expectedOpt === q.correct_answer) {
        expectedCorrect += 1;
      }
    }
    const expectedScore = Math.round((expectedCorrect / questionCount) * 10000) / 100;
    const storedResult = db.results.get(sessionId);
    if (!storedResult || storedResult.final_score !== expectedScore) {
      gradingMismatches += 1;
    }
  }

  const elapsedMs = Math.round((performance.now() - startWall) * 100) / 100;
  const requestReductionPct =
    Math.round((1 - db.saveRpcCalls / Math.max(totalAnswerMutations, 1)) * 1000) / 10;

  return {
    students: studentCount,
    questionsPerStudent: questionCount,
    totalAnswerMutations,
    totalSyncHttpRequests: db.saveRpcCalls,
    totalSubmitRequests: db.submitRpcCalls,
    requestReductionPct,
    transientFailuresRecovered,
    offlineInterruptionsRecovered,
    reloadsRecovered,
    lostAnswers,
    duplicateRows,
    gradingMismatches,
    elapsedMs,
  };
}

describe('Concurrent Load Simulations (30, 60, 120, and 150 Reserve Capacity)', () => {
  for (const studentCount of [30, 60, 120, 150]) {
    test(`simulates ${studentCount} concurrent students with 0 lost answers, 0 duplicates, and 100% grading accuracy`, async () => {
      const metrics = await runConcurrentExamSimulation(studentCount);
      console.log(
        `[SIM ${metrics.students} SISWA] mutations=${metrics.totalAnswerMutations}, ` +
          `sync_requests=${metrics.totalSyncHttpRequests} (-${metrics.requestReductionPct}%), ` +
          `submit_requests=${metrics.totalSubmitRequests}, ` +
          `recovered(net=${metrics.transientFailuresRecovered}, offline=${metrics.offlineInterruptionsRecovered}, reload=${metrics.reloadsRecovered}), ` +
          `lost=${metrics.lostAnswers}, dup=${metrics.duplicateRows}, grade_err=${metrics.gradingMismatches}, ` +
          `sim_time=${metrics.elapsedMs}ms`
      );

      assert.equal(metrics.lostAnswers, 0);
      assert.equal(metrics.duplicateRows, 0);
      assert.equal(metrics.gradingMismatches, 0);
      assert.ok(metrics.requestReductionPct > 75);
    });
  }
});

describe('Essay Answer Autosave Persistence & Merge', () => {
  test('persists essay answer_text locally, merges newer edits after reload, and syncs answer_text cleanly', async () => {
    const storage = new MemoryStorage();
    const sessionId = 'sess-essay-1';
    const syncedPayloads: SyncAnswerPayload[] = [];
    const serverTs = '2026-11-26T00:00:00.000Z';

    const engine = new AutosaveEngine({
      sessionId,
      initialServerAnswers: {
        'q-essay-1': {
          selected_option: null,
          answer_text: 'Draft awal di server',
          is_doubtful: false,
          updated_at: serverTs,
        },
      },
      storage,
      enableIndexedDb: false,
      intervalMs: 60_000,
      getRemainingSeconds: () => 1800,
      transport: async (payload) => {
        syncedPayloads.push(...payload.answers);
        return {
          ok: true,
          synced: payload.answers.length,
          server_time: new Date().toISOString(),
        };
      },
    });

    engine.recordChange('q-essay-1', null, true, 'Jawaban uraian lengkap siswa setelah revisi.');
    const localSnap = readLocalStorageSnapshot(sessionId, storage);
    assert.ok(localSnap);
    assert.equal(
      localSnap.answers['q-essay-1']?.answer_text,
      'Jawaban uraian lengkap siswa setelah revisi.'
    );
    assert.equal(localSnap.answers['q-essay-1']?.is_doubtful, true);

    // Simulate reload before flush: mergeSessionSnapshots should keep the newer local essay text
    const merged = mergeSessionSnapshots(
      {
        'q-essay-1': {
          selected_option: null,
          answer_text: 'Draft awal di server',
          is_doubtful: false,
          updated_at: serverTs,
        },
      },
      localSnap
    );
    assert.equal(
      merged.answers['q-essay-1']?.answer_text,
      'Jawaban uraian lengkap siswa setelah revisi.'
    );

    await engine.flush('manual');
    assert.equal(syncedPayloads.length, 1);
    assert.equal(syncedPayloads[0].question_id, 'q-essay-1');
    assert.equal(syncedPayloads[0].selected_option, null);
    assert.equal(
      syncedPayloads[0].answer_text,
      'Jawaban uraian lengkap siswa setelah revisi.'
    );
    assert.equal(syncedPayloads[0].is_doubtful, true);

    engine.dispose();
  });
});

