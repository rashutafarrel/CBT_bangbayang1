/**
 * Local PostgREST-compatible Development Database Server backed by real SQLite WAL (bun:sqlite).
 *
 * Purpose:
 * Enables running REAL end-to-end HTTP stress tests through the unmodified
 * Cloudflare Pages Functions backend (`wrangler pages dev` -> `functions/api/[[path]].ts`
 * -> `@supabase/supabase-js`) in development environments without an external Supabase Dev project.
 *
 * Usage:
 *   bun scripts/stress-test/local-postgrest-server.mjs
 */

import { Database } from 'bun:sqlite';
import crypto from 'node:crypto';
import { summarizeLatencies } from './safety.mjs';

const PORT = Number(process.env.DEV_POSTGREST_PORT || 54321);
const EXPECTED_KEY = process.env.DEV_SUPABASE_SECRET_KEY || 'sb_secret_local_dev_stress_key';
const SIMULATED_DB_RTT_MS = Math.max(0, Number(process.env.SIMULATED_DB_RTT_MS || 0));
const DB_MAX_POOL = Math.max(1, Number(process.env.DB_MAX_POOL || 60));
const DB_PATH = process.env.DEV_SQLITE_PATH || '/tmp/cbt-stress-dev.sqlite';
const INSTITUTION_ID = '00000000-0000-4000-8000-000000000001';

const db = new Database(DB_PATH, { create: true });
db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA synchronous = NORMAL;');
db.exec('PRAGMA foreign_keys = ON;');
db.exec('PRAGMA busy_timeout = 5000;');

db.exec(`
  CREATE TABLE IF NOT EXISTS institution_settings (
    id TEXT PRIMARY KEY,
    school_name TEXT NOT NULL,
    logo_url TEXT NOT NULL DEFAULT '',
    academic_year TEXT NOT NULL DEFAULT '2025/2026',
    exam_event_name TEXT NOT NULL DEFAULT 'Asesmen Sumatif Dev',
    kkm_score REAL NOT NULL DEFAULT 75,
    admin_pin_hash TEXT,
    session_1_token TEXT NOT NULL DEFAULT '',
    session_1_token_updated_at TEXT NOT NULL DEFAULT '',
    session_2_token TEXT NOT NULL DEFAULT '',
    session_2_token_updated_at TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS mata_pelajaran (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    "Mata Pelajaran" TEXT NOT NULL,
    "Nama Guru" TEXT NOT NULL,
    "Kode MP" TEXT NOT NULL UNIQUE,
    "Nilai KKM" REAL NOT NULL DEFAULT 75,
    "Kelas" TEXT
  );

  CREATE TABLE IF NOT EXISTS exams (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    subject_name TEXT NOT NULL,
    class_name TEXT NOT NULL DEFAULT '',
    mata_pelajaran_id INTEGER REFERENCES mata_pelajaran(id) ON DELETE SET NULL,
    duration_minutes INTEGER NOT NULL DEFAULT 120,
    exam_date TEXT NOT NULL DEFAULT '2026-11-24',
    open_time TEXT,
    close_time TEXT,
    tz_offset_minutes INTEGER NOT NULL DEFAULT 420,
    show_score_to_student INTEGER NOT NULL DEFAULT 1,
    session_number INTEGER NOT NULL DEFAULT 1,
    exam_token TEXT NOT NULL,
    token_updated_at TEXT NOT NULL,
    is_active INTEGER NOT NULL DEFAULT 1,
    randomize_questions INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS participants (
    id TEXT PRIMARY KEY,
    exam_number TEXT NOT NULL UNIQUE,
    full_name TEXT NOT NULL,
    class_name TEXT NOT NULL,
    birth_place TEXT NOT NULL DEFAULT '',
    birth_date TEXT,
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS questions (
    id TEXT PRIMARY KEY,
    exam_id TEXT REFERENCES exams(id) ON DELETE CASCADE,
    mata_pelajaran_id INTEGER REFERENCES mata_pelajaran(id) ON DELETE CASCADE,
    question_number INTEGER NOT NULL,
    question_text TEXT NOT NULL DEFAULT '',
    image_url TEXT NOT NULL DEFAULT '',
    option_a TEXT NOT NULL DEFAULT '',
    option_b TEXT NOT NULL DEFAULT '',
    option_c TEXT NOT NULL DEFAULT '',
    option_d TEXT NOT NULL DEFAULT '',
    option_a_image TEXT NOT NULL DEFAULT '',
    option_b_image TEXT NOT NULL DEFAULT '',
    option_c_image TEXT NOT NULL DEFAULT '',
    option_d_image TEXT NOT NULL DEFAULT '',
    correct_answer TEXT NOT NULL,
    score_weight REAL NOT NULL DEFAULT 1
  );

  CREATE TABLE IF NOT EXISTS exam_sessions (
    id TEXT PRIMARY KEY,
    exam_id TEXT NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
    participant_id TEXT NOT NULL REFERENCES participants(id) ON DELETE CASCADE,
    start_time TEXT NOT NULL,
    end_time TEXT,
    remaining_seconds INTEGER NOT NULL,
    extra_minutes INTEGER NOT NULL DEFAULT 0,
    last_synced_at TEXT,
    status TEXT NOT NULL DEFAULT 'Mengerjakan',
    violations_count INTEGER NOT NULL DEFAULT 0,
    is_completed INTEGER NOT NULL DEFAULT 0,
    ip_address TEXT NOT NULL DEFAULT '',
    question_order TEXT NOT NULL DEFAULT '[]',
    UNIQUE (exam_id, participant_id)
  );

  CREATE TABLE IF NOT EXISTS student_answers (
    id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL REFERENCES exam_sessions(id) ON DELETE CASCADE,
    question_id TEXT NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
    selected_option TEXT,
    is_doubtful INTEGER NOT NULL DEFAULT 0,
    client_revision INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL,
    UNIQUE (session_id, question_id)
  );

  CREATE TABLE IF NOT EXISTS exam_results (
    id TEXT PRIMARY KEY,
    exam_id TEXT NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
    participant_id TEXT NOT NULL REFERENCES participants(id) ON DELETE CASCADE,
    session_id TEXT NOT NULL UNIQUE REFERENCES exam_sessions(id) ON DELETE CASCADE,
    total_questions INTEGER NOT NULL,
    total_correct INTEGER NOT NULL,
    total_wrong INTEGER NOT NULL,
    total_empty INTEGER NOT NULL,
    final_score REAL NOT NULL,
    passing_status TEXT NOT NULL,
    integrity_status TEXT NOT NULL,
    violations_count INTEGER NOT NULL DEFAULT 0,
    completed_at TEXT NOT NULL,
    UNIQUE (exam_id, participant_id)
  );

  CREATE TABLE IF NOT EXISTS admin_login_attempts (
    identifier_hash TEXT PRIMARY KEY,
    attempts INTEGER NOT NULL DEFAULT 0,
    window_started_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_student_answers_session ON student_answers(session_id);
  CREATE INDEX IF NOT EXISTS idx_exam_sessions_exam_completed ON exam_sessions(exam_id, is_completed);
  CREATE INDEX IF NOT EXISTS idx_questions_mp ON questions(mata_pelajaran_id);
`);

db.query(
  `INSERT OR IGNORE INTO institution_settings (id, school_name, logo_url, academic_year, exam_event_name, kkm_score, updated_at)
   VALUES (?, 'CBT Smart School (Dev Stress)', '', '2025/2026', 'Stress Test Lingkungan Pengembangan', 75, ?)`
).run(INSTITUTION_ID, new Date().toISOString());

let activeConnections = 0;
let peakActiveConnections = 0;
let connectionErrors = 0;
let totalQueries = 0;
const dbLatenciesMs = [];
const rpcLatenciesByName = new Map();

function resetMetrics() {
  activeConnections = 0;
  peakActiveConnections = 0;
  connectionErrors = 0;
  totalQueries = 0;
  dbLatenciesMs.length = 0;
  rpcLatenciesByName.clear();
}

function jsonResponse(data, status = 200, extraHeaders) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...extraHeaders,
    },
  });
}

function hydrateRow(table, row) {
  if (!row) return null;
  const copy = { ...row };
  if (table === 'exams') {
    copy.is_active = Boolean(copy.is_active);
    copy.randomize_questions = Boolean(copy.randomize_questions);
  } else if (table === 'participants') {
    copy.is_active = Boolean(copy.is_active);
  } else if (table === 'exam_sessions') {
    copy.is_completed = Boolean(copy.is_completed);
    try {
      copy.question_order =
        typeof copy.question_order === 'string'
          ? JSON.parse(copy.question_order)
          : copy.question_order || [];
    } catch {
      copy.question_order = [];
    }
  } else if (table === 'student_answers') {
    copy.is_doubtful = Boolean(copy.is_doubtful);
    copy.client_revision = Number(copy.client_revision ?? 0);
  }
  return copy;
}

function projectColumns(row, selectParam) {
  if (!selectParam || selectParam === '*') return row;
  const cols = selectParam.split(',').map((c) => c.trim().replace(/^"|"$/g, ''));
  const out = {};
  for (const col of cols) {
    if (col in row) out[col] = row[col];
  }
  return out;
}

const ALLOWED_TABLES = new Set([
  'institution_settings',
  'mata_pelajaran',
  'exams',
  'participants',
  'questions',
  'exam_sessions',
  'student_answers',
  'exam_results',
]);

function quoteIdentifier(col) {
  const clean = col.replace(/^"|"$/g, '');
  if (!/^[a-zA-Z0-9_ ]+$/.test(clean)) {
    throw new Error(`Invalid column identifier: ${col}`);
  }
  return `"${clean}"`;
}

function buildWhereClause(searchParams) {
  const clauses = [];
  const values = [];
  const reserved = new Set(['select', 'order', 'limit', 'offset', 'on_conflict']);

  for (const [key, rawVal] of searchParams.entries()) {
    if (reserved.has(key)) continue;
    const col = quoteIdentifier(key);
    if (rawVal.startsWith('eq.')) {
      let val = rawVal.slice(3);
      if (val === 'true') val = 1;
      else if (val === 'false') val = 0;
      clauses.push(`${col} = ?`);
      values.push(val);
    } else if (rawVal.startsWith('ilike.')) {
      const val = rawVal.slice(6).replace(/\*/g, '%');
      clauses.push(`LOWER(${col}) LIKE LOWER(?) ESCAPE '\\'`);
      values.push(val);
    } else if (rawVal.startsWith('in.(') && rawVal.endsWith(')')) {
      const items = rawVal
        .slice(4, -1)
        .split(',')
        .map((s) => s.trim().replace(/^"|"$/g, ''))
        .filter(Boolean);
      if (items.length === 0) {
        clauses.push('1 = 0');
      } else {
        clauses.push(`${col} IN (${items.map(() => '?').join(',')})`);
        values.push(...items);
      }
    } else if (rawVal === 'is.null') {
      clauses.push(`${col} IS NULL`);
    }
  }

  return {
    clause: clauses.length ? `WHERE ${clauses.join(' AND ')}` : '',
    values,
  };
}

function handleRpc(rpcName, body) {
  const start = performance.now();
  try {
    if (rpcName === 'check_rate_limit') {
      const idHash = String(body.p_identifier_hash || '');
      const maxAttempts = Number(body.p_max_attempts || 15);
      const windowMinutes = Number(body.p_window_minutes || 15);
      const nowMs = Date.now();
      const row = db
        .query('SELECT attempts, window_started_at FROM admin_login_attempts WHERE identifier_hash = ?')
        .get(idHash);

      if (!row || nowMs - Date.parse(row.window_started_at) > windowMinutes * 60_000) {
        db.query(
          `INSERT INTO admin_login_attempts (identifier_hash, attempts, window_started_at)
           VALUES (?, 1, ?)
           ON CONFLICT(identifier_hash) DO UPDATE SET attempts = 1, window_started_at = excluded.window_started_at`
        ).run(idHash, new Date(nowMs).toISOString());
        return jsonResponse(true);
      }
      if (row.attempts >= maxAttempts) {
        return jsonResponse(false);
      }
      db.query('UPDATE admin_login_attempts SET attempts = attempts + 1 WHERE identifier_hash = ?').run(idHash);
      return jsonResponse(true);
    }

    if (rpcName === 'reset_admin_login_limit') {
      db.query('DELETE FROM admin_login_attempts WHERE identifier_hash = ?').run(
        String(body.p_identifier_hash || '')
      );
      return new Response(null, { status: 204 });
    }

    if (rpcName === 'save_student_answers') {
      const sessionId = String(body.p_session_id || '');
      const answers = body.p_answers;
      const participantId = body.p_participant_id ? String(body.p_participant_id) : null;
      const examId = body.p_exam_id ? String(body.p_exam_id) : null;

      const tx = db.transaction(() => {
        const session = db
          .query(
            `SELECT es.*, ex.mata_pelajaran_id, ex.duration_minutes
             FROM exam_sessions es
             JOIN exams ex ON ex.id = es.exam_id
             WHERE es.id = ?`
          )
          .get(sessionId);

        if (!session) throw { code: 'P0001', message: 'Sesi tidak ditemukan' };
        if (participantId && session.participant_id !== participantId) {
          throw { code: 'P0001', message: 'Kepemilikan sesi tidak valid' };
        }
        if (examId && session.exam_id !== examId) {
          throw { code: 'P0001', message: 'Jadwal ujian pada sesi tidak valid' };
        }
        if (session.is_completed) {
          throw { code: 'P0001', message: 'Sesi ujian telah berakhir' };
        }

        const nowMs = Date.now();
        const endMs = Date.parse(session.start_time) + Number(session.duration_minutes) * 60_000;
        if (nowMs > endMs + 45_000) {
          throw { code: 'P0001', message: 'Waktu ujian telah berakhir' };
        }
        if (!Array.isArray(answers)) {
          throw { code: 'P0001', message: 'Format jawaban tidak valid' };
        }
        if (answers.length > 250) {
          throw { code: 'P0001', message: 'Jumlah jawaban dalam satu batch melebihi batas maksimal' };
        }

        let serverRemaining = Math.max(0, Math.floor((endMs - nowMs) / 1000));
        if (serverRemaining < Number(session.remaining_seconds)) {
          db.query('UPDATE exam_sessions SET remaining_seconds = ? WHERE id = ?').run(
            serverRemaining,
            sessionId
          );
        } else {
          serverRemaining = Number(session.remaining_seconds);
        }

        const nowIso = new Date(nowMs).toISOString();
        if (answers.length === 0) {
          return {
            ok: true,
            saved_count: 0,
            skipped_stale_count: 0,
            remaining_seconds: serverRemaining,
            server_time: nowIso,
          };
        }

        const dedup = new Map();
        for (const item of answers) {
          const qId = String(item.question_id || '');
          const rev = Math.max(0, Math.floor(Number(item.client_revision ?? 0)));
          const prev = dedup.get(qId);
          if (!prev || rev >= prev.client_revision) {
            dedup.set(qId, {
              question_id: qId,
              selected_option: item.selected_option ?? null,
              is_doubtful: Boolean(item.is_doubtful),
              client_revision: rev,
            });
          }
        }

        const qCheckStmt = session.mata_pelajaran_id
          ? db.query('SELECT 1 FROM questions WHERE id = ? AND mata_pelajaran_id = ?')
          : db.query('SELECT 1 FROM questions WHERE id = ? AND exam_id = ?');
        const ownerId = session.mata_pelajaran_id ?? session.exam_id;

        for (const item of dedup.values()) {
          if (item.selected_option !== null && !['A', 'B', 'C', 'D'].includes(item.selected_option)) {
            throw { code: 'P0001', message: 'Opsi jawaban harus berupa A, B, C, D, atau kosong' };
          }
          if (!qCheckStmt.get(item.question_id, ownerId)) {
            throw { code: 'P0001', message: 'Soal tidak sesuai dengan ujian pada sesi ini' };
          }
        }

        const upsertStmt = db.query(
          `INSERT INTO student_answers (id, session_id, question_id, selected_option, is_doubtful, client_revision, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(session_id, question_id) DO UPDATE SET
             selected_option = excluded.selected_option,
             is_doubtful = excluded.is_doubtful,
             client_revision = excluded.client_revision,
             updated_at = excluded.updated_at
           WHERE excluded.client_revision >= student_answers.client_revision`
        );

        let savedCount = 0;
        const sortedItems = Array.from(dedup.values()).sort((a, b) =>
          a.question_id.localeCompare(b.question_id)
        );
        for (const item of sortedItems) {
          const res = upsertStmt.run(
            crypto.randomUUID(),
            sessionId,
            item.question_id,
            item.selected_option,
            item.is_doubtful ? 1 : 0,
            item.client_revision,
            nowIso
          );
          if (res.changes > 0) savedCount += 1;
        }

        return {
          ok: true,
          saved_count: savedCount,
          skipped_stale_count: Math.max(0, sortedItems.length - savedCount),
          remaining_seconds: serverRemaining,
          server_time: nowIso,
        };
      });

      return jsonResponse(tx());
    }

    if (rpcName === 'finalize_session_and_grade') {
      const sessionId = String(body.p_session_id || '');
      const forcedCheating = Boolean(body.p_forced_cheating);
      const answers = Array.isArray(body.p_answers) ? body.p_answers : null;
      const participantId = body.p_participant_id ? String(body.p_participant_id) : null;
      const examId = body.p_exam_id ? String(body.p_exam_id) : null;

      const tx = db.transaction(() => {
        const session = db.query('SELECT * FROM exam_sessions WHERE id = ?').get(sessionId);
        if (!session) return null;
        if (participantId && session.participant_id !== participantId) {
          throw { code: 'P0001', message: 'Kepemilikan sesi tidak valid' };
        }
        if (examId && session.exam_id !== examId) {
          throw { code: 'P0001', message: 'Jadwal ujian pada sesi tidak valid' };
        }

        const exam = db.query('SELECT * FROM exams WHERE id = ?').get(session.exam_id);
        const participant = db
          .query('SELECT * FROM participants WHERE id = ?')
          .get(session.participant_id);
        const inst = db
          .query('SELECT kkm_score FROM institution_settings WHERE id = ?')
          .get(INSTITUTION_ID);
        const mp = exam?.mata_pelajaran_id
          ? db.query('SELECT "Nilai KKM" AS kkm FROM mata_pelajaran WHERE id = ?').get(
              exam.mata_pelajaran_id
            )
          : null;
        const kkm = Number(mp?.kkm ?? inst?.kkm_score ?? 75);

        if (session.is_completed) {
          const existingResult = db
            .query('SELECT * FROM exam_results WHERE session_id = ?')
            .get(session.id);
          if (!existingResult) {
            throw { code: 'P0001', message: 'Sesi selesai tidak memiliki hasil penilaian' };
          }
          return {
            result: existingResult,
            exam: hydrateRow('exams', exam),
            participant: hydrateRow('participants', participant),
            kkm_score: kkm,
            already_completed: true,
          };
        }

        const nowMs = Date.now();
        const nowIso = new Date(nowMs).toISOString();
        const endMs = Date.parse(session.start_time) + Number(exam.duration_minutes) * 60_000;
        const withinGrace = nowMs <= endMs + 45_000;

        if (withinGrace && answers && answers.length > 0 && answers.length <= 250) {
          const qCheckStmt = exam.mata_pelajaran_id
            ? db.query('SELECT 1 FROM questions WHERE id = ? AND mata_pelajaran_id = ?')
            : db.query('SELECT 1 FROM questions WHERE id = ? AND exam_id = ?');
          const ownerId = exam.mata_pelajaran_id ?? session.exam_id;

          const dedup = new Map();
          let allValid = true;
          for (const item of answers) {
            const qId = String(item.question_id || '');
            const opt = item.selected_option ?? null;
            const rev = Math.max(0, Math.floor(Number(item.client_revision ?? 0)));
            if ((opt !== null && !['A', 'B', 'C', 'D'].includes(opt)) || !qCheckStmt.get(qId, ownerId)) {
              allValid = false;
              break;
            }
            const prev = dedup.get(qId);
            if (!prev || rev >= prev.client_revision) {
              dedup.set(qId, {
                question_id: qId,
                selected_option: opt,
                is_doubtful: Boolean(item.is_doubtful),
                client_revision: rev,
              });
            }
          }

          if (allValid) {
            const upsertStmt = db.query(
              `INSERT INTO student_answers (id, session_id, question_id, selected_option, is_doubtful, client_revision, updated_at)
               VALUES (?, ?, ?, ?, ?, ?, ?)
               ON CONFLICT(session_id, question_id) DO UPDATE SET
                 selected_option = excluded.selected_option,
                 is_doubtful = excluded.is_doubtful,
                 client_revision = excluded.client_revision,
                 updated_at = excluded.updated_at
               WHERE excluded.client_revision >= student_answers.client_revision`
            );
            for (const item of dedup.values()) {
              upsertStmt.run(
                crypto.randomUUID(),
                session.id,
                item.question_id,
                item.selected_option,
                item.is_doubtful ? 1 : 0,
                item.client_revision,
                nowIso
              );
            }
          }
        }

        const gradingRows = exam.mata_pelajaran_id
          ? db
              .query(
                `SELECT q.correct_answer, q.score_weight, a.selected_option
                 FROM questions q
                 LEFT JOIN student_answers a ON a.question_id = q.id AND a.session_id = ?
                 WHERE q.mata_pelajaran_id = ?`
              )
              .all(session.id, exam.mata_pelajaran_id)
          : db
              .query(
                `SELECT q.correct_answer, q.score_weight, a.selected_option
                 FROM questions q
                 LEFT JOIN student_answers a ON a.question_id = q.id AND a.session_id = ?
                 WHERE q.exam_id = ?`
              )
              .all(session.id, session.exam_id);

        let totalCorrect = 0;
        let totalEmpty = 0;
        let totalWeight = 0;
        let earnedWeight = 0;
        for (const r of gradingRows) {
          totalWeight += Number(r.score_weight);
          if (!r.selected_option) {
            totalEmpty += 1;
          } else if (r.selected_option === r.correct_answer) {
            totalCorrect += 1;
            earnedWeight += Number(r.score_weight);
          }
        }
        const totalQuestions = gradingRows.length;
        const totalWrong = totalQuestions - totalCorrect - totalEmpty;
        const finalScore =
          totalWeight > 0 ? Math.round((earnedWeight / totalWeight) * 10000) / 100 : 0;
        const isCheating = forcedCheating || Number(session.violations_count) >= 3;

        db.query(
          `UPDATE exam_sessions
           SET is_completed = 1, end_time = ?, remaining_seconds = 0, status = ?
           WHERE id = ?`
        ).run(nowIso, isCheating ? 'Dicurigai Curang' : 'Selesai', session.id);

        const resultId = crypto.randomUUID();
        db.query(
          `INSERT INTO exam_results (
             id, exam_id, participant_id, session_id, total_questions, total_correct, total_wrong,
             total_empty, final_score, passing_status, integrity_status, violations_count, completed_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(exam_id, participant_id) DO UPDATE SET
             session_id = excluded.session_id,
             total_questions = excluded.total_questions,
             total_correct = excluded.total_correct,
             total_wrong = excluded.total_wrong,
             total_empty = excluded.total_empty,
             final_score = excluded.final_score,
             passing_status = excluded.passing_status,
             integrity_status = excluded.integrity_status,
             violations_count = excluded.violations_count,
             completed_at = excluded.completed_at`
        ).run(
          resultId,
          session.exam_id,
          session.participant_id,
          session.id,
          totalQuestions,
          totalCorrect,
          totalWrong,
          totalEmpty,
          finalScore,
          finalScore >= kkm ? 'Lulus' : 'Belum Lulus',
          isCheating ? 'Dicurigai Curang' : 'Normal',
          Number(session.violations_count),
          nowIso
        );

        const storedResult = db
          .query('SELECT * FROM exam_results WHERE session_id = ?')
          .get(session.id);

        return {
          result: storedResult,
          exam: hydrateRow('exams', exam),
          participant: hydrateRow('participants', participant),
          kkm_score: kkm,
          already_completed: false,
        };
      });

      return jsonResponse(tx());
    }

    if (rpcName === 'reset_participant_exam') {
      const pId = String(body.p_participant_id || '');
      const eId = String(body.p_exam_id || '');
      db.query('DELETE FROM exam_results WHERE participant_id = ? AND exam_id = ?').run(pId, eId);
      db.query('DELETE FROM exam_sessions WHERE participant_id = ? AND exam_id = ?').run(pId, eId);
      return new Response(null, { status: 204 });
    }

    return jsonResponse(
      { code: 'PGRST202', message: `Could not find the function public.${rpcName}` },
      404
    );
  } catch (err) {
    if (err?.code === 'P0001') {
      return jsonResponse({ code: 'P0001', message: err.message }, 400);
    }
    console.error(`[local-postgrest] RPC ${rpcName} error:`, err);
    return jsonResponse({ code: 'XX000', message: err?.message || 'Internal DB error' }, 500);
  } finally {
    const dur = performance.now() - start;
    const list = rpcLatenciesByName.get(rpcName) ?? [];
    list.push(dur);
    rpcLatenciesByName.set(rpcName, list);
  }
}

const server = Bun.serve({
  hostname: '127.0.0.1',
  port: PORT,
  async fetch(req) {
    const url = new URL(req.url);

    if (url.pathname === '/_dev_metrics' && req.method === 'GET') {
      const rpcBreakdown = {};
      for (const [name, vals] of rpcLatenciesByName.entries()) {
        rpcBreakdown[name] = summarizeLatencies(vals);
      }
      return jsonResponse({
        db_engine: 'sqlite_wal_local_postgrest',
        simulated_db_rtt_ms: SIMULATED_DB_RTT_MS,
        max_pool: DB_MAX_POOL,
        peak_active_connections: peakActiveConnections,
        connection_errors: connectionErrors,
        total_queries: totalQueries,
        query_latency_ms: summarizeLatencies(dbLatenciesMs),
        rpc_latency_ms: rpcBreakdown,
      });
    }

    if (url.pathname === '/_dev_metrics/reset' && req.method === 'POST') {
      resetMetrics();
      return jsonResponse({ ok: true });
    }

    if (url.pathname === '/_dev_audit' && req.method === 'GET') {
      const examId = url.searchParams.get('exam_id') || '';
      const sessions = db
        .query('SELECT id, participant_id, is_completed, remaining_seconds FROM exam_sessions WHERE exam_id = ?')
        .all(examId);
      const answers = db
        .query(
          `SELECT sa.session_id, sa.question_id, sa.selected_option, sa.is_doubtful, sa.client_revision
           FROM student_answers sa
           JOIN exam_sessions es ON es.id = sa.session_id
           WHERE es.exam_id = ?`
        )
        .all(examId);
      const dupAnswers = db
        .query(
          `SELECT session_id, question_id, COUNT(*) as cnt
           FROM student_answers
           GROUP BY session_id, question_id
           HAVING COUNT(*) > 1`
        )
        .all();
      const results = db
        .query(
          `SELECT session_id, participant_id, total_questions, total_correct, total_wrong, total_empty, final_score
           FROM exam_results WHERE exam_id = ?`
        )
        .all(examId);
      return jsonResponse({
        session_count: sessions.length,
        completed_sessions: sessions.filter((s) => Boolean(s.is_completed)).length,
        answer_row_count: answers.length,
        duplicate_answer_groups: dupAnswers.length,
        result_count: results.length,
        answers,
        results,
      });
    }

    const apiKey = req.headers.get('apikey') || '';
    if (apiKey !== EXPECTED_KEY) {
      return jsonResponse({ code: '401', message: 'Invalid dev API key' }, 401);
    }

    if (activeConnections >= DB_MAX_POOL) {
      connectionErrors += 1;
      return jsonResponse(
        { code: '53300', message: 'too many connections for role (simulated pool cap)' },
        503
      );
    }

    activeConnections += 1;
    if (activeConnections > peakActiveConnections) peakActiveConnections = activeConnections;
    totalQueries += 1;
    const queryStart = performance.now();

    try {
      if (SIMULATED_DB_RTT_MS > 0) {
        await new Promise((r) => setTimeout(r, SIMULATED_DB_RTT_MS));
      }

      if (url.pathname.startsWith('/rest/v1/rpc/') && req.method === 'POST') {
        const rpcName = url.pathname.slice('/rest/v1/rpc/'.length);
        const body = await req.json().catch(() => ({}));
        return handleRpc(rpcName, body);
      }

      if (!url.pathname.startsWith('/rest/v1/')) {
        return jsonResponse({ message: 'Not found' }, 404);
      }

      const table = url.pathname.slice('/rest/v1/'.length);
      if (!ALLOWED_TABLES.has(table)) {
        return jsonResponse({ code: '42P01', message: `Table ${table} not found` }, 404);
      }

      const accept = req.headers.get('accept') || '';
      const wantsObject = accept.includes('application/vnd.pgrst.object+json');
      const selectParam = url.searchParams.get('select');

      if (req.method === 'GET') {
        const { clause, values } = buildWhereClause(url.searchParams);
        const orderParts = [];
        for (const o of url.searchParams.getAll('order')) {
          for (const segment of o.split(',')) {
            const [rawCol, dir] = segment.split('.');
            if (rawCol) {
              orderParts.push(`${quoteIdentifier(rawCol)} ${dir?.toLowerCase() === 'desc' ? 'DESC' : 'ASC'}`);
            }
          }
        }
        const orderSql = orderParts.length ? `ORDER BY ${orderParts.join(', ')}` : '';
        let limitSql = '';
        const rangeHeader = req.headers.get('range');
        if (rangeHeader && /^\d+-\d+$/.test(rangeHeader)) {
          const [fromStr, toStr] = rangeHeader.split('-');
          const from = Number(fromStr);
          const to = Number(toStr);
          limitSql = `LIMIT ${Math.max(0, to - from + 1)} OFFSET ${from}`;
        }

        const rawRows = db
          .query(`SELECT * FROM ${table} ${clause} ${orderSql} ${limitSql}`)
          .all(...values);

        const rows = rawRows.map((r) => projectColumns(hydrateRow(table, r), selectParam));
        if (wantsObject) {
          if (rows.length !== 1) {
            return jsonResponse(
              {
                code: 'PGRST116',
                details: `The result contains ${rows.length} rows`,
                message: 'JSON object requested, multiple (or no) rows returned',
              },
              406
            );
          }
          return jsonResponse(rows[0]);
        }
        return jsonResponse(rows);
      }

      if (req.method === 'POST') {
        const payload = await req.json();
        const items = Array.isArray(payload) ? payload : [payload];
        const inserted = [];

        const insertTx = db.transaction(() => {
          for (const rawItem of items) {
            const item = { ...rawItem };
            if (table !== 'mata_pelajaran' && !item.id) {
              item.id = crypto.randomUUID();
            }
            if (table === 'exam_sessions') {
              if (!item.start_time) item.start_time = new Date().toISOString();
              if (Array.isArray(item.question_order)) {
                item.question_order = JSON.stringify(item.question_order);
              }
              if (item.is_completed === undefined) item.is_completed = 0;
              if (item.violations_count === undefined) item.violations_count = 0;
              if (!item.status) item.status = 'Mengerjakan';
            }
            if (table === 'exams' && !item.created_at) {
              item.created_at = new Date().toISOString();
              item.token_updated_at = item.token_updated_at || item.created_at;
            }
            if (table === 'participants' && !item.created_at) {
              item.created_at = new Date().toISOString();
            }

            const keys = Object.keys(item);
            const colsSql = keys.map(quoteIdentifier).join(', ');
            const placeholders = keys.map(() => '?').join(', ');
            const vals = keys.map((k) => {
              const v = item[k];
              if (typeof v === 'boolean') return v ? 1 : 0;
              return v;
            });

            const info = db
              .query(`INSERT INTO ${table} (${colsSql}) VALUES (${placeholders})`)
              .run(...vals);

            const row =
              table === 'mata_pelajaran'
                ? db.query(`SELECT * FROM ${table} WHERE id = ?`).get(info.lastInsertRowid)
                : db.query(`SELECT * FROM ${table} WHERE id = ?`).get(item.id);
            if (row) inserted.push(projectColumns(hydrateRow(table, row), selectParam));
          }
        });

        try {
          insertTx();
        } catch (err) {
          if (String(err?.message || '').includes('UNIQUE constraint failed')) {
            return jsonResponse({ code: '23505', message: err.message }, 409);
          }
          throw err;
        }

        if (wantsObject) {
          return jsonResponse(inserted[0] ?? null, 201);
        }
        return jsonResponse(inserted, 201);
      }

      if (req.method === 'DELETE') {
        const { clause, values } = buildWhereClause(url.searchParams);
        if (!clause) {
          return jsonResponse({ code: '400', message: 'DELETE requires filter' }, 400);
        }
        db.query(`DELETE FROM ${table} ${clause}`).run(...values);
        return new Response(null, { status: 204 });
      }

      return jsonResponse({ message: 'Method not allowed' }, 405);
    } finally {
      dbLatenciesMs.push(performance.now() - queryStart);
      activeConnections -= 1;
    }
  },
});

console.log(
  `[local-postgrest] Ready on http://127.0.0.1:${server.port} (db=${DB_PATH}, rtt=${SIMULATED_DB_RTT_MS}ms, pool=${DB_MAX_POOL})`
);
