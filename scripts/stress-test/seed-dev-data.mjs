/**
 * Seeds isolated development stress-test data (150 test students, 1 subject, 40 MC questions, 1 active exam).
 * Works with BOTH a real Supabase Development project and the local PostgREST dev server.
 *
 * Usage:
 *   SUPABASE_URL=http://127.0.0.1:54321 SUPABASE_SECRET_KEY=sb_secret_... node scripts/stress-test/seed-dev-data.mjs --students=150
 */

import fs from 'node:fs';
import { createClient } from '@supabase/supabase-js';
import {
  assertSafeDevSupabaseUrl,
  STRESS_CLASS_NAME,
  STRESS_EXAM_TITLE,
  STRESS_PREFIX,
  STRESS_SUBJECT_CODE,
} from './safety.mjs';

function parseArg(name, fallback) {
  const prefix = `--${name}=`;
  const found = process.argv.find((a) => a.startsWith(prefix));
  return found ? found.slice(prefix.length) : fallback;
}

async function main() {
  const studentCount = Math.max(1, Number(parseArg('students', '150')));
  const questionCount = Math.max(1, Number(parseArg('questions', '40')));
  const manifestPath = parseArg('manifest', '/tmp/cbt-stress-manifest.json');

  const supabaseUrl = process.env.SUPABASE_URL?.trim();
  const supabaseKey = (
    process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY
  )?.trim();

  if (!supabaseUrl || !supabaseKey) {
    throw new Error('SUPABASE_URL dan SUPABASE_SECRET_KEY wajib diisi di environment.');
  }

  assertSafeDevSupabaseUrl(supabaseUrl);

  const client = createClient(supabaseUrl, supabaseKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  // 1. Cleanup previous STRESS-DEV-* records first for clean idempotent run
  const { data: oldSubjects } = await client
    .from('mata_pelajaran')
    .select('id')
    .eq('Kode MP', STRESS_SUBJECT_CODE);
  if (oldSubjects?.length) {
    for (const s of oldSubjects) {
      await client.from('exams').delete().eq('mata_pelajaran_id', s.id);
      await client.from('questions').delete().eq('mata_pelajaran_id', s.id);
      await client.from('mata_pelajaran').delete().eq('id', s.id);
    }
  }
  await client.from('participants').delete().ilike('exam_number', `${STRESS_PREFIX}%`);

  // 2. Insert isolated subject
  const { data: subject, error: subjectErr } = await client
    .from('mata_pelajaran')
    .insert({
      'Mata Pelajaran': 'Simulasi Stress Test Dev',
      'Nama Guru': 'Proktor Pengujian',
      'Kode MP': STRESS_SUBJECT_CODE,
      'Nilai KKM': 75,
      Kelas: STRESS_CLASS_NAME,
    })
    .select('*')
    .single();
  if (subjectErr) throw subjectErr;

  // 3. Insert isolated exam (120 minutes, active, randomized)
  const examToken = 'DEV999';
  const { data: exam, error: examErr } = await client
    .from('exams')
    .insert({
      title: STRESS_EXAM_TITLE,
      subject_name: 'Simulasi Stress Test Dev',
      class_name: STRESS_CLASS_NAME,
      mata_pelajaran_id: subject.id,
      duration_minutes: 120,
      exam_date: new Date().toISOString().slice(0, 10),
      exam_token: examToken,
      is_active: true,
      randomize_questions: true,
    })
    .select('*')
    .single();
  if (examErr) throw examErr;

  // 4. Insert 40 multiple-choice questions with deterministic answer keys
  const options = ['A', 'B', 'C', 'D'];
  const questionRows = Array.from({ length: questionCount }, (_, idx) => {
    const num = idx + 1;
    const correct = options[idx % 4];
    return {
      exam_id: null,
      mata_pelajaran_id: subject.id,
      question_number: num,
      question_text: `Soal Stress Test Dev No. ${num}: Hitung hasil $x = ${num} + ${num}$.`,
      image_url: '',
      option_a: `Pilihan A untuk soal ${num}`,
      option_b: `Pilihan B untuk soal ${num}`,
      option_c: `Pilihan C untuk soal ${num}`,
      option_d: `Pilihan D untuk soal ${num}`,
      option_a_image: '',
      option_b_image: '',
      option_c_image: '',
      option_d_image: '',
      correct_answer: correct,
      score_weight: 1,
    };
  });

  const { data: insertedQuestions, error: qErr } = await client
    .from('questions')
    .insert(questionRows)
    .select('id, question_number, correct_answer, score_weight');
  if (qErr) throw qErr;

  // 5. Insert isolated test participants (STRESS-DEV-0001 .. STRESS-DEV-0150)
  const participantRows = Array.from({ length: studentCount }, (_, idx) => {
    const code = String(idx + 1).padStart(4, '0');
    return {
      exam_number: `${STRESS_PREFIX}${code}`,
      full_name: `Peserta Stress Dev ${code}`,
      class_name: STRESS_CLASS_NAME,
      birth_place: 'Kota Uji',
      birth_date: '2011-05-14',
      is_active: true,
    };
  });

  const { data: insertedParticipants, error: pErr } = await client
    .from('participants')
    .insert(participantRows)
    .select('id, exam_number, full_name, class_name');
  if (pErr) throw pErr;

  const manifest = {
    created_at: new Date().toISOString(),
    subject_id: subject.id,
    exam: {
      id: exam.id,
      title: exam.title,
      exam_token: examToken,
      duration_minutes: exam.duration_minutes,
    },
    questions: insertedQuestions,
    participants: insertedParticipants,
  };

  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));
  console.log(
    `[seed-dev-data] Seeded ${insertedParticipants.length} isolated students (${STRESS_PREFIX}0001..), ` +
      `${insertedQuestions.length} questions, exam=${exam.id}. Manifest -> ${manifestPath}`
  );
}

main().catch((err) => {
  console.error('[seed-dev-data] Failed:', err);
  process.exit(1);
});
