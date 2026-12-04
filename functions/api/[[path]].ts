import { z } from 'zod';
import {
  clearAdminCookie,
  createAdminCookie,
  hashAdminLoginIdentifier,
  hashAdminPin,
  hasAdminSession,
  isAllowedAdminOrigin,
  verifyAdminPin,
} from '../_lib/admin-auth';
import {
  createStudentLoginTicket,
  createStudentSessionToken,
  hashRateLimitIdentifier,
  verifyStudentLoginTicket,
  verifyStudentSessionRequest,
} from '../_lib/student-auth';
import {
  attachCorsHeaders,
  getProctorPermissions,
  resolveProctorCors,
  verifyProctorApiKey,
} from '../_lib/proctor-auth';
import { getSupabase, SupabaseConfigError, type PagesContext } from '../_lib/supabase';
import {
  ddmmyyyyToIsoDate,
  evaluateExamScheduleWindow,
  filterActiveTodayExams,
  formatDateYYYYMMDDInOffset,
  formatExamSessionLabel,
  formatRelativeSyncTime,
  isoDateToDDMMYYYY,
  normalizeBirthDateToDDMMYYYY,
  normalizeExamSessionNumber,
  normalizeExamToken,
  normalizeTimeHHMM,
  randomizeQuestionOrder,
  sortExamsBySession,
} from '../../src/utils/cbt-logic';
import type {
  Exam,
  ExamSessionNumber,
  InstitutionSettings,
  OptionKey,
  Participant,
  Question,
  SessionTokenInfo,
  SessionTokenMap,
  SubjectQuestionStats,
} from '../../src/types/cbt';

const INSTITUTION_ID = '00000000-0000-4000-8000-000000000001';
const IMAGE_LIMIT = 5 * 1024 * 1024;
const allowedImageTypes = {
  png: { mime: 'image/png', signature: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] },
  jpg: { mime: 'image/jpeg', signature: [0xff, 0xd8, 0xff] },
  webp: { mime: 'image/webp', signature: [0x52, 0x49, 0x46, 0x46] },
  gif: { mime: 'image/gif', signature: [0x47, 0x49, 0x46, 0x38] },
} as const;

function json(data: unknown, status = 200, headers?: HeadersInit): Response {
  const responseHeaders = new Headers(headers);
  responseHeaders.set('Content-Type', 'application/json; charset=utf-8');
  responseHeaders.set('Cache-Control', 'no-store');
  return new Response(JSON.stringify(data), { status, headers: responseHeaders });
}

function failure(status: number, message: string, extra?: Record<string, unknown>): Response {
  return json({ error: message, ...extra }, status);
}

async function readJson(request: Request): Promise<any> {
  try {
    return await request.json();
  } catch {
    throw new Error('Format JSON tidak valid.');
  }
}

class ApiHttpError extends Error {
  constructor(public readonly response: Response) {
    super('API_HTTP_ERROR');
  }
}

function databaseError(error: { code?: string; message?: string }): Response {
  if (error.code === '23505') return failure(409, 'Data dengan nilai yang sama sudah terdaftar.');
  if (error.code === '23503') return failure(400, 'Data terkait tidak ditemukan atau masih digunakan.');
  if (error.code === '23514' || error.code === '22P02') return failure(400, 'Data tidak memenuhi format yang diperlukan.');
  if (error.code === 'P0001') {
    if (error.message?.includes('Waktu ujian telah berakhir')) {
      return failure(409, 'Waktu ujian telah berakhir.', { code: 'TIME_UP' });
    }
    if (error.message?.includes('Sesi ujian telah berakhir')) {
      return failure(409, 'Sesi ujian telah berakhir.', { code: 'ALREADY_COMPLETED' });
    }
    if (
      error.message?.includes('Kepemilikan sesi tidak valid') ||
      error.message?.includes('Jadwal ujian pada sesi tidak valid')
    ) {
      return failure(403, error.message, { code: 'FORBIDDEN_SESSION' });
    }
    if (error.message?.includes('Sesi tidak ditemukan')) {
      return failure(404, 'Sesi tidak ditemukan.');
    }
    return failure(400, error.message || 'Data tidak memenuhi aturan penyimpanan.');
  }
  if (error.code === '42501') {
    console.error('Supabase permission denied (42501):', error.message);
    return failure(
      500,
      'Akses tabel Supabase ditolak (42501). Jalankan perintah GRANT untuk role service_role dari supabase/fresh_install.sql di Supabase SQL Editor dan pastikan SUPABASE_SECRET_KEY menggunakan secret/service_role key.',
      { code: 'SUPABASE_PERMISSION_DENIED' }
    );
  }
  console.error('Supabase request failed:', error.code, error.message);
  return failure(500, 'Penyimpanan data gagal. Periksa konfigurasi dan migrasi Supabase.');
}

async function checked<T>(query: PromiseLike<{ data: T; error: any }>): Promise<T> {
  const { data, error } = await query;
  if (error) throw error;
  return data;
}

async function allRows<T>(
  createPage: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: any }>
): Promise<T[]> {
  const pageSize = 1000;
  const rows: T[] = [];
  for (let from = 0; ; from += pageSize) {
    const page = await checked(createPage(from, from + pageSize - 1));
    if (!page) throw new Error('Supabase mengembalikan daftar data kosong yang tidak valid.');
    rows.push(...page);
    if (page.length < pageSize) return rows;
  }
}

type InstitutionRow = InstitutionSettings & {
  admin_pin?: string;
  admin_pin_hash?: string | null;
  session_1_token?: string | null;
  session_1_token_updated_at?: string | null;
  session_2_token?: string | null;
  session_2_token_updated_at?: string | null;
};

const DEFAULT_SCHOOL_NAME = 'SDN Bangbayang I Kecamatan Lemahsugih';
const DEFAULT_ACADEMIC_YEAR = '2026/2027';
const LEGACY_PLACEHOLDER_SCHOOL_NAMES = new Set([
  'cbt',
  'madrasah cbt',
  'cbt sekolah / madrasah',
  'mtsn 1 model nusantara',
]);

async function getInstitution(client: ReturnType<typeof getSupabase>): Promise<InstitutionRow> {
  const data = await checked(
    client.from('institution_settings').select('*').eq('id', INSTITUTION_ID).maybeSingle()
  );
  if (!data) throw new Error('Data institution_settings belum tersedia. Jalankan SQL Supabase dari repository.');
  const row = data as InstitutionRow;
  const patch: Record<string, string> = {};
  if (LEGACY_PLACEHOLDER_SCHOOL_NAMES.has(String(row.school_name || '').trim().toLowerCase())) {
    patch.school_name = DEFAULT_SCHOOL_NAME;
  }
  if (String(row.academic_year || '').trim() === '2025/2026') {
    patch.academic_year = DEFAULT_ACADEMIC_YEAR;
  }
  if (Object.keys(patch).length > 0) {
    patch.updated_at = new Date().toISOString();
    const updated = await client
      .from('institution_settings')
      .update(patch)
      .eq('id', INSTITUTION_ID)
      .select('*')
      .maybeSingle();
    if (!updated.error && updated.data) {
      return updated.data as InstitutionRow;
    }
    return { ...row, ...patch };
  }
  return row;
}

function publicInstitution(institution: InstitutionRow): InstitutionSettings {
  const {
    admin_pin: _pin,
    admin_pin_hash: _hash,
    session_1_token: _s1Tok,
    session_1_token_updated_at: _s1At,
    session_2_token: _s2Tok,
    session_2_token_updated_at: _s2At,
    ...visible
  } = institution;
  return visible;
}

function participantForClient<T extends Participant | null>(participant: T): T {
  if (!participant) return participant;
  return {
    ...participant,
    birth_date: isoDateToDDMMYYYY(participant.birth_date),
  } as T;
}

function normalizeExamMetadata(exam: Exam): Exam {
  return {
    ...exam,
    open_time: normalizeTimeHHMM(exam.open_time) || null,
    close_time: normalizeTimeHHMM(exam.close_time) || null,
    tz_offset_minutes:
      typeof exam.tz_offset_minutes === 'number' && Number.isFinite(exam.tz_offset_minutes)
        ? exam.tz_offset_minutes
        : 420,
    show_score_to_student: exam.show_score_to_student !== false,
    session_number: normalizeExamSessionNumber(exam.session_number),
  };
}

function safeExam(exam: Exam, questionCount?: number): Exam {
  const { exam_token: _token, token_updated_at: _updated, ...publicExam } = normalizeExamMetadata(exam);
  return {
    ...publicExam,
    ...(typeof questionCount === 'number' ? { question_count: questionCount } : {}),
  };
}

function isMissingMigrationColumnError(error: any, columnNames: string[]): boolean {
  const code = String(error?.code || '');
  const message = String(error?.message || '').toLowerCase();
  if (code !== '42703' && code !== 'PGRST204') return false;
  return columnNames.some((col) => message.includes(col.toLowerCase()));
}

function newExamToken(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = crypto.getRandomValues(new Uint8Array(6));
  return Array.from(bytes, (byte) => alphabet[byte % alphabet.length]).join('');
}

function readInstitutionSessionToken(
  institution: InstitutionRow,
  sessionNumber: ExamSessionNumber
): { token: string; updatedAt: string } {
  if (sessionNumber === 2) {
    return {
      token: normalizeExamToken(institution.session_2_token || ''),
      updatedAt: String(institution.session_2_token_updated_at || ''),
    };
  }
  return {
    token: normalizeExamToken(institution.session_1_token || ''),
    updatedAt: String(institution.session_1_token_updated_at || ''),
  };
}

async function persistSessionToken(
  client: ReturnType<typeof getSupabase>,
  sessionNumber: ExamSessionNumber,
  token: string,
  updatedAt: string
): Promise<void> {
  const cleanToken = normalizeExamToken(token);
  const instUpdates =
    sessionNumber === 2
      ? { session_2_token: cleanToken, session_2_token_updated_at: updatedAt }
      : { session_1_token: cleanToken, session_1_token_updated_at: updatedAt };

  const instRes = await client
    .from('institution_settings')
    .update(instUpdates)
    .eq('id', INSTITUTION_ID);
  if (
    instRes.error &&
    !isMissingMigrationColumnError(instRes.error, [
      'session_1_token',
      'session_1_token_updated_at',
      'session_2_token',
      'session_2_token_updated_at',
    ])
  ) {
    throw instRes.error;
  }

  const examRes = await client
    .from('exams')
    .update({ exam_token: cleanToken, token_updated_at: updatedAt })
    .eq('session_number', sessionNumber);
  if (examRes.error) {
    if (isMissingMigrationColumnError(examRes.error, ['session_number'])) {
      if (sessionNumber === 1) {
        await checked(
          client
            .from('exams')
            .update({ exam_token: cleanToken, token_updated_at: updatedAt })
            .not('id', 'is', null)
        );
      }
    } else {
      throw examRes.error;
    }
  }
}

async function resolveSessionToken(
  client: ReturnType<typeof getSupabase>,
  sessionNumber: ExamSessionNumber,
  institution: InstitutionRow,
  examsInSession: Exam[],
  options: { autoInitialize?: boolean } = {}
): Promise<{ token: string; updated_at: string }> {
  const fromInstitution = readInstitutionSessionToken(institution, sessionNumber);
  if (fromInstitution.token) {
    return {
      token: fromInstitution.token,
      updated_at: fromInstitution.updatedAt || new Date().toISOString(),
    };
  }

  const candidateExam = [...examsInSession]
    .filter((item) => Boolean(normalizeExamToken(item.exam_token || '')))
    .sort((a, b) => {
      if (a.is_active !== b.is_active) return a.is_active ? -1 : 1;
      return String(b.token_updated_at || '').localeCompare(String(a.token_updated_at || ''));
    })[0];

  if (candidateExam?.exam_token) {
    const existingToken = normalizeExamToken(candidateExam.exam_token);
    const existingUpdatedAt = candidateExam.token_updated_at || new Date().toISOString();
    await persistSessionToken(client, sessionNumber, existingToken, existingUpdatedAt);
    return { token: existingToken, updated_at: existingUpdatedAt };
  }

  if (options.autoInitialize) {
    const freshToken = newExamToken();
    const now = new Date().toISOString();
    await persistSessionToken(client, sessionNumber, freshToken, now);
    return { token: freshToken, updated_at: now };
  }

  return { token: '', updated_at: '' };
}

function cookieResponse(data: unknown, cookie: string): Response {
  return json(data, 200, { 'Set-Cookie': cookie });
}

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, '\\$&');
}

function getClientIp(request: Request): string {
  const cfIp = request.headers.get('CF-Connecting-IP')?.trim();
  if (cfIp) return cfIp;
  const forwarded = request.headers.get('X-Forwarded-For')?.split(',')[0]?.trim();
  if (forwarded) return forwarded;
  return 'local-dev';
}

function isSafeImageUrl(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed) return true;
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) return true;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

function isParticipantClassAllowed(participantClass: string, examClass: string): boolean {
  const normalizedExam = (examClass || '').trim().toLowerCase();
  if (!normalizedExam || normalizedExam === 'semua kelas' || normalizedExam === 'all') {
    return true;
  }
  const normalizedParticipant = (participantClass || '').trim().toLowerCase();
  if (!normalizedParticipant) return false;
  const allowedClasses = normalizedExam
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
  return allowedClasses.includes(normalizedParticipant);
}

function computeServerRemainingSeconds(
  startTime: string,
  durationMinutes: number,
  extraMinutes = 0
): number {
  const totalMinutes = Math.max(durationMinutes, 1) + Math.max(0, Number(extraMinutes) || 0);
  const startMs = Date.parse(startTime);
  if (!Number.isFinite(startMs)) return Math.max(0, totalMinutes * 60);
  const endMs = startMs + totalMinutes * 60_000;
  return Math.max(0, Math.floor((endMs - Date.now()) / 1000));
}

function isPastExamDeadline(
  startTime: string,
  durationMinutes: number,
  graceSeconds = 30,
  extraMinutes = 0
): boolean {
  const totalMinutes = Math.max(durationMinutes, 1) + Math.max(0, Number(extraMinutes) || 0);
  const startMs = Date.parse(startTime);
  if (!Number.isFinite(startMs)) return false;
  const deadlineMs = startMs + totalMinutes * 60_000 + graceSeconds * 1000;
  return Date.now() > deadlineMs;
}

async function checkRateLimit(
  client: ReturnType<typeof getSupabase>,
  identifierHash: string,
  maxAttempts: number,
  windowMinutes = 15
): Promise<boolean> {
  const { data, error } = await client.rpc('check_rate_limit', {
    p_identifier_hash: identifierHash,
    p_max_attempts: maxAttempts,
    p_window_minutes: windowMinutes,
  });
  if (!error) return Boolean(data);
  if (error.code === 'PGRST202' || error.code === '42883') {
    return true;
  }
  throw error;
}

async function resetRateLimit(
  client: ReturnType<typeof getSupabase>,
  identifierHash: string
): Promise<void> {
  const { error } = await client.rpc('reset_admin_login_limit', {
    p_identifier_hash: identifierHash,
  });
  if (error && error.code !== 'PGRST202' && error.code !== '42883') {
    throw error;
  }
}

async function resolveExamKkm(
  client: ReturnType<typeof getSupabase>,
  exam: Exam | undefined | null,
  fallbackKkm: number
): Promise<number> {
  if (!exam?.mata_pelajaran_id) return fallbackKkm;
  const subject = await checked(
    client
      .from('mata_pelajaran')
      .select('"Nilai KKM"')
      .eq('id', exam.mata_pelajaran_id)
      .maybeSingle()
  );
  if (subject && subject['Nilai KKM'] !== null && subject['Nilai KKM'] !== undefined) {
    return Number(subject['Nilai KKM']);
  }
  return fallbackKkm;
}

async function uploadImage(
  client: ReturnType<typeof getSupabase>,
  filenameHint: string,
  dataUrl: string
): Promise<string> {
  const trimmed = dataUrl.trim();
  if (!trimmed) return '';
  if (!trimmed.startsWith('data:')) {
    if (!isSafeImageUrl(trimmed)) {
      throw new Error('Format gambar harus berupa URL http/https atau path relatif yang valid.');
    }
    return trimmed;
  }

  const match = /^data:(image\/(?:png|jpeg|jpg|webp|gif));base64,([A-Za-z0-9+/]+={0,2})$/i.exec(trimmed);
  if (!match) throw new Error('Format gambar harus PNG, JPG, WEBP, atau GIF.');
  const type = match[1].toLowerCase();
  const encoded = match[2];
  if (Math.floor((encoded.length * 3) / 4) > IMAGE_LIMIT) {
    throw new Error('Ukuran gambar maksimal 5 MB per file.');
  }
  const binary = atob(encoded);
  if (binary.length > IMAGE_LIMIT) throw new Error('Ukuran gambar maksimal 5 MB per file.');
  const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
  const extension = type === 'image/jpeg' || type === 'image/jpg' ? 'jpg' : type.slice(6);
  const descriptor = allowedImageTypes[extension as keyof typeof allowedImageTypes];
  const matchesSignature = descriptor.signature.every((byte, index) => bytes[index] === byte);
  const webpSignatureValid =
    extension !== 'webp' ||
    (bytes.length >= 12 &&
      bytes[8] === 0x57 &&
      bytes[9] === 0x45 &&
      bytes[10] === 0x42 &&
      bytes[11] === 0x50);
  if (!matchesSignature || !webpSignatureValid) {
    throw new Error('Isi file tidak cocok dengan tipe gambar yang dikirim.');
  }

  const safeName = filenameHint.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32) || 'asset';
  const objectName = `${crypto.randomUUID()}-${safeName}.${extension}`;
  const { error } = await client.storage.from('cbt-assets').upload(objectName, bytes, {
    contentType: descriptor.mime,
    upsert: false,
  });
  if (error) throw error;
  return client.storage.from('cbt-assets').getPublicUrl(objectName).data.publicUrl;
}

async function requireActiveSessionWithExam(
  client: ReturnType<typeof getSupabase>,
  sessionId: string
) {
  const session = await checked(
    client.from('exam_sessions').select('*').eq('id', sessionId).maybeSingle()
  );
  if (!session) return { response: failure(404, 'Sesi tidak ditemukan.') };
  if (session.is_completed) return { response: failure(409, 'Sesi ujian telah berakhir.') };
  const exam = await checked(
    client.from('exams').select('*').eq('id', session.exam_id).maybeSingle()
  );
  if (!exam) return { response: failure(404, 'Jadwal ujian tidak ditemukan.') };
  return { session, exam: exam as Exam };
}

const safeImageUrlField = z
  .string()
  .trim()
  .default('')
  .refine((val) => isSafeImageUrl(val), {
    message: 'URL gambar harus berupa alamat http/https atau path relatif yang aman.',
  });

const studentLoginSchema = z.object({
  exam_number: z.string().trim().min(1),
  full_name: z.string().trim().min(1),
  exam_id: z.string().trim().min(1),
});

const startExamSchema = z.object({
  participant_id: z.string().trim().min(1),
  exam_id: z.string().trim().min(1),
  token: z.string().trim().min(1),
  student_ticket: z.string().trim().min(1),
});

const answerSchema = z.object({
  session_id: z.string().min(1),
  question_id: z.string().min(1),
  selected_option: z.enum(['A', 'B', 'C', 'D']).nullable(),
  answer_text: z.string().max(10000).optional().default(''),
  is_doubtful: z.boolean(),
  client_revision: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER).optional().default(0),
  remaining_seconds: z.number().int().min(0).optional(),
});

const batchAnswerSchema = z.object({
  question_id: z.string().min(1),
  selected_option: z.enum(['A', 'B', 'C', 'D']).nullable(),
  answer_text: z.string().max(10000).optional().default(''),
  is_doubtful: z.boolean(),
  client_revision: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER).optional().default(0),
});

type BatchAnswerInput = z.infer<typeof batchAnswerSchema>;

function deduplicateBatchAnswers(answers: BatchAnswerInput[]): BatchAnswerInput[] {
  const map = new Map<string, BatchAnswerInput>();
  for (const item of answers) {
    const existing = map.get(item.question_id);
    if (!existing || item.client_revision >= existing.client_revision) {
      map.set(item.question_id, item);
    }
  }
  return Array.from(map.values());
}

const participantSchema = z.object({
  exam_number: z.string().trim().min(1),
  full_name: z.string().trim().min(1),
  class_name: z.string().trim().min(1),
  birth_place: z.string().trim().default(''),
  birth_date: z.string().trim().default(''),
  is_active: z.boolean().default(true),
});

const optionalHHMMField = z
  .string()
  .trim()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Format jam harus HH:MM (contoh: 08:00).')
  .or(z.literal(''))
  .nullable()
  .optional();

const examSchema = z
  .object({
    title: z.string().trim().min(2),
    subject_name: z.string().trim().min(2),
    class_name: z.string().trim().default(''),
    mata_pelajaran_id: z.number().int().positive().nullable().optional(),
    duration_minutes: z.number().int().min(1).max(300),
    exam_date: z.string().trim().min(4),
    open_time: optionalHHMMField,
    close_time: optionalHHMMField,
    tz_offset_minutes: z.number().int().min(-720).max(840).optional().default(420),
    show_score_to_student: z.boolean().optional().default(true),
    session_number: z.union([z.literal(1), z.literal(2)]).optional().default(1),
    is_active: z.boolean().default(true),
    randomize_questions: z.boolean().default(false),
  })
  .refine(
    (data) => {
      const open = normalizeTimeHHMM(data.open_time);
      const close = normalizeTimeHHMM(data.close_time);
      if (open && close) return close > open;
      return true;
    },
    { message: 'Jam tutup ujian harus lebih besar dari jam mulai.' }
  );

const subjectSchema = z.object({
  subject_name: z.string().trim().min(2),
  teacher_name: z.string().trim().min(2),
  code: z.string().trim().min(1),
  kkm_score: z.number().min(0).max(100),
  class_name: z.string().trim().default(''),
});

function subjectForClient(subject: any) {
  return {
    id: Number(subject.id),
    subject_name: subject['Mata Pelajaran'],
    teacher_name: subject['Nama Guru'],
    code: subject['Kode MP'],
    kkm_score: Number(subject['Nilai KKM']),
    class_name: subject['Kelas'] || '',
  };
}

const questionSchema = z
  .object({
    exam_id: z.string().min(1).nullable().optional(),
    mata_pelajaran_id: z.number().int().positive(),
    question_number: z.number().int().min(1),
    question_type: z.enum(['multiple_choice', 'essay']).optional().default('multiple_choice'),
    question_text: z.string().trim().default(''),
    image_url: safeImageUrlField,
    option_a: z.string().trim().default(''),
    option_b: z.string().trim().default(''),
    option_c: z.string().trim().default(''),
    option_d: z.string().trim().default(''),
    option_a_image: safeImageUrlField,
    option_b_image: safeImageUrlField,
    option_c_image: safeImageUrlField,
    option_d_image: safeImageUrlField,
    correct_answer: z.enum(['A', 'B', 'C', 'D']).nullable().optional(),
    essay_reference_answer: z.string().trim().max(5000).optional().default(''),
    score_weight: z.number().min(0.5).max(100).default(1),
  })
  .superRefine((question, ctx) => {
    if (!question.question_text && !question.image_url) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Pertanyaan atau gambar stimulus wajib diisi.',
      });
    }
    if (question.question_type !== 'essay') {
      const hasAllOptions =
        Boolean(question.option_a || question.option_a_image) &&
        Boolean(question.option_b || question.option_b_image) &&
        Boolean(question.option_c || question.option_c_image) &&
        Boolean(question.option_d || question.option_d_image);
      if (!hasAllOptions) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'Setiap opsi A-D wajib memiliki teks atau gambar.',
        });
      }
      if (!question.correct_answer || !['A', 'B', 'C', 'D'].includes(question.correct_answer)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'Kunci jawaban pilihan ganda (A-D) wajib dipilih.',
        });
      }
    }
  });

function normalizeQuestionPayload(question: z.infer<typeof questionSchema>) {
  const isEssay = question.question_type === 'essay';
  return {
    exam_id: question.exam_id ?? null,
    mata_pelajaran_id: question.mata_pelajaran_id,
    question_number: question.question_number,
    question_type: isEssay ? ('essay' as const) : ('multiple_choice' as const),
    question_text: question.question_text,
    image_url: question.image_url,
    option_a: isEssay ? '' : question.option_a,
    option_b: isEssay ? '' : question.option_b,
    option_c: isEssay ? '' : question.option_c,
    option_d: isEssay ? '' : question.option_d,
    option_a_image: isEssay ? '' : question.option_a_image,
    option_b_image: isEssay ? '' : question.option_b_image,
    option_c_image: isEssay ? '' : question.option_c_image,
    option_d_image: isEssay ? '' : question.option_d_image,
    correct_answer: isEssay ? null : (question.correct_answer as OptionKey),
    essay_reference_answer: isEssay ? question.essay_reference_answer : '',
    score_weight: question.score_weight,
  };
}

interface SessionOwnership {
  participantId: string;
  examId: string;
}

interface SaveAnswersResult {
  saved_count: number;
  skipped_stale_count: number;
  remaining_seconds?: number;
  server_time: string;
}

async function saveAnswers(
  client: ReturnType<typeof getSupabase>,
  sessionId: string,
  answers: BatchAnswerInput[],
  remainingSeconds?: number,
  ownership?: SessionOwnership
): Promise<SaveAnswersResult> {
  const deduped = deduplicateBatchAnswers(answers);
  const rpcResult = await client.rpc('save_student_answers', {
    p_session_id: sessionId,
    p_answers: deduped,
    p_remaining_seconds: remainingSeconds ?? null,
    p_participant_id: ownership?.participantId ?? null,
    p_exam_id: ownership?.examId ?? null,
  });

  if (!rpcResult.error) {
    const payload = (rpcResult.data || {}) as Partial<SaveAnswersResult>;
    return {
      saved_count: typeof payload.saved_count === 'number' ? payload.saved_count : deduped.length,
      skipped_stale_count:
        typeof payload.skipped_stale_count === 'number' ? payload.skipped_stale_count : 0,
      remaining_seconds:
        typeof payload.remaining_seconds === 'number' ? payload.remaining_seconds : undefined,
      server_time:
        typeof payload.server_time === 'string' ? payload.server_time : new Date().toISOString(),
    };
  }

  // Backward-compatible fallback if 20261124_autosave_120_optimization.sql has not been applied yet
  if (rpcResult.error.code !== 'PGRST202' && rpcResult.error.code !== '42883') {
    throw rpcResult.error;
  }

  const checkedSession = await requireActiveSessionWithExam(client, sessionId);
  if (checkedSession.response) throw new ApiHttpError(checkedSession.response);

  if (ownership) {
    if (checkedSession.session.participant_id !== ownership.participantId) {
      throw new ApiHttpError(
        failure(403, 'Kepemilikan sesi tidak valid.', { code: 'FORBIDDEN_SESSION' })
      );
    }
    if (checkedSession.session.exam_id !== ownership.examId) {
      throw new ApiHttpError(
        failure(403, 'Jadwal ujian pada sesi tidak valid.', { code: 'FORBIDDEN_SESSION' })
      );
    }
  }

  const extraMinutes = Number(checkedSession.session.extra_minutes ?? 0);
  if (
    isPastExamDeadline(
      checkedSession.session.start_time,
      checkedSession.exam.duration_minutes,
      45,
      extraMinutes
    )
  ) {
    throw new ApiHttpError(failure(409, 'Waktu ujian telah berakhir.', { code: 'TIME_UP' }));
  }

  const serverRemaining = computeServerRemainingSeconds(
    checkedSession.session.start_time,
    checkedSession.exam.duration_minutes,
    extraMinutes
  );

  const legacyAnswers = deduped.map(({ question_id, selected_option, is_doubtful }) => ({
    question_id,
    selected_option,
    is_doubtful,
  }));

  await checked(
    client.rpc('save_student_answers', {
      p_session_id: sessionId,
      p_answers: legacyAnswers,
      p_remaining_seconds: serverRemaining,
    })
  );

  return {
    saved_count: deduped.length,
    skipped_stale_count: 0,
    remaining_seconds: serverRemaining,
    server_time: new Date().toISOString(),
  };
}

async function finishSession(
  client: ReturnType<typeof getSupabase>,
  sessionId: string,
  forcedCheating: boolean,
  answers?: BatchAnswerInput[],
  ownership?: SessionOwnership
) {
  const deduped = answers && answers.length > 0 ? deduplicateBatchAnswers(answers) : null;
  const rpcResult = await client.rpc('finalize_session_and_grade', {
    p_session_id: sessionId,
    p_forced_cheating: forcedCheating,
    p_answers: deduped,
    p_participant_id: ownership?.participantId ?? null,
    p_exam_id: ownership?.examId ?? null,
  });

  if (!rpcResult.error) {
    return rpcResult.data;
  }

  // Backward-compatible fallback if 20261124_autosave_120_optimization.sql has not been applied yet
  if (rpcResult.error.code !== 'PGRST202' && rpcResult.error.code !== '42883') {
    throw rpcResult.error;
  }

  const session = await checked(
    client.from('exam_sessions').select('*').eq('id', sessionId).maybeSingle()
  );
  if (!session) return null;
  if (ownership) {
    if (session.participant_id !== ownership.participantId) {
      throw new ApiHttpError(
        failure(403, 'Kepemilikan sesi tidak valid.', { code: 'FORBIDDEN_SESSION' })
      );
    }
    if (session.exam_id !== ownership.examId) {
      throw new ApiHttpError(
        failure(403, 'Jadwal ujian pada sesi tidak valid.', { code: 'FORBIDDEN_SESSION' })
      );
    }
  }

  if (!session.is_completed && deduped && deduped.length > 0) {
    const exam = await checked(
      client.from('exams').select('*').eq('id', session.exam_id).maybeSingle()
    );
    const extraMinutes = Number(session.extra_minutes ?? 0);
    const withinSubmitGrace =
      !exam || !isPastExamDeadline(session.start_time, exam.duration_minutes, 45, extraMinutes);
    if (withinSubmitGrace) {
      await checked(
        client.rpc('save_student_answers', {
          p_session_id: session.id,
          p_answers: deduped.map(({ question_id, selected_option, is_doubtful }) => ({
            question_id,
            selected_option,
            is_doubtful,
          })),
          p_remaining_seconds: null,
        })
      );
    }
  }

  return checked(
    client.rpc('finalize_session_and_grade', {
      p_session_id: sessionId,
      p_forced_cheating: forcedCheating,
    })
  );
}

async function handleProctorRequest(
  request: Request,
  env: PagesContext['env'],
  url: URL,
  path: string,
  method: string
): Promise<Response> {
  const cors = resolveProctorCors(request, env);

  if (method === 'OPTIONS') {
    if (!cors.allowed) {
      return attachCorsHeaders(
        failure(403, 'Origin tidak diizinkan untuk mengakses API Monitoring Pengawas.', {
          code: 'ORIGIN_NOT_ALLOWED',
        }),
        cors.headers
      );
    }
    return new Response(null, { status: 204, headers: cors.headers });
  }

  if (!cors.allowed) {
    return attachCorsHeaders(
      failure(403, 'Origin tidak diizinkan untuk mengakses API Monitoring Pengawas.', {
        code: 'ORIGIN_NOT_ALLOWED',
      }),
      cors.headers
    );
  }

  const auth = await verifyProctorApiKey(request, env);
  if (!auth.ok) {
    return attachCorsHeaders(failure(auth.status, auth.message, { code: auth.code }), cors.headers);
  }

  try {
    const client = getSupabase(env);
    const permissions = getProctorPermissions(env);

    if (path === '/api/proctor/monitoring' && method === 'GET') {
      const examIdParam = (url.searchParams.get('exam_id') || '').trim();
      const sessionNumberParam = (url.searchParams.get('session_number') || '').trim();
      const classNameParam = (url.searchParams.get('class_name') || '').trim();
      const statusParam = (url.searchParams.get('status') || '').trim().toLowerCase();
      const searchParam = (url.searchParams.get('search') || '').trim().toLocaleLowerCase('id');

      if (examIdParam && !z.string().uuid().safeParse(examIdParam).success) {
        return attachCorsHeaders(failure(400, 'Parameter exam_id tidak valid.'), cors.headers);
      }
      if (sessionNumberParam && sessionNumberParam !== '1' && sessionNumberParam !== '2') {
        return attachCorsHeaders(
          failure(400, 'Parameter session_number harus bernilai 1 atau 2.'),
          cors.headers
        );
      }
      const allowedStatusValues = new Set([
        '',
        'all',
        'sedang_ujian',
        'macet_sinkron',
        'ada_pelanggaran',
        'selesai',
        'belum_mulai',
      ]);
      if (!allowedStatusValues.has(statusParam)) {
        return attachCorsHeaders(
          failure(
            400,
            'Parameter status tidak valid. Gunakan: all, sedang_ujian, macet_sinkron, ada_pelanggaran, selesai, atau belum_mulai.'
          ),
          cors.headers
        );
      }

      const [institution, participants, exams, sessions, results, questions, subjects, sessionAnswers] =
        await Promise.all([
          getInstitution(client),
          allRows((from, to) =>
            client.from('participants').select('*').order('class_name').order('full_name').order('id').range(from, to)
          ),
          allRows((from, to) => client.from('exams').select('*').order('created_at').order('id').range(from, to)),
          allRows((from, to) =>
            client.from('exam_sessions').select('*').order('start_time').order('id').range(from, to)
          ),
          allRows((from, to) =>
            client.from('exam_results').select('*').order('completed_at').order('id').range(from, to)
          ),
          allRows((from, to) =>
            client.from('questions').select('exam_id, mata_pelajaran_id').order('id').range(from, to)
          ),
          allRows((from, to) => client.from('mata_pelajaran').select('id, "Kode MP"').order('id').range(from, to)),
          allRows((from, to) =>
            client.from('student_answers').select('session_id, selected_option, answer_text, updated_at').order('id').range(from, to)
          ).catch((err: any) => {
            if (!isMissingMigrationColumnError(err, ['answer_text'])) throw err;
            return allRows((from, to) =>
              client.from('student_answers').select('session_id, selected_option, updated_at').order('id').range(from, to)
            );
          }),
        ]);

      const nowMs = Date.now();
      const serverTimeIso = new Date(nowMs).toISOString();

      const questionCounts = new Map<string, number>();
      for (const q of questions as Array<{ exam_id?: string | null; mata_pelajaran_id?: number | null }>) {
        const key = q.mata_pelajaran_id ? `s:${q.mata_pelajaran_id}` : `e:${q.exam_id}`;
        questionCounts.set(key, (questionCounts.get(key) || 0) + 1);
      }
      const subjectCodes = new Map<number, string>(
        subjects.map((subject: any) => [Number(subject.id), String(subject['Kode MP'] || '')])
      );

      const answerStats = new Map<string, { answered: number; latestAt: string | null }>();
      for (const answer of sessionAnswers as Array<{
        session_id: string;
        selected_option: string | null;
        answer_text?: string | null;
        updated_at: string | null;
      }>) {
        const stat = answerStats.get(answer.session_id) || { answered: 0, latestAt: null };
        if (answer.selected_option || (answer.answer_text && answer.answer_text.trim().length > 0)) {
          stat.answered += 1;
        }
        if (answer.updated_at && (!stat.latestAt || answer.updated_at > stat.latestAt)) {
          stat.latestAt = answer.updated_at;
        }
        answerStats.set(answer.session_id, stat);
      }

      const normalizedExams = sortExamsBySession(
        exams.map((exam: Exam) => ({
          ...normalizeExamMetadata(exam),
          question_count:
            questionCounts.get(exam.mata_pelajaran_id ? `s:${exam.mata_pelajaran_id}` : `e:${exam.id}`) || 0,
          subject_code: exam.mata_pelajaran_id ? subjectCodes.get(Number(exam.mata_pelajaran_id)) || '' : '',
        }))
      );

      const sessionTokens = {} as SessionTokenMap;
      for (const sessionNum of [1, 2] as ExamSessionNumber[]) {
        const sessionExams = normalizedExams.filter(
          (exam) => normalizeExamSessionNumber(exam.session_number) === sessionNum
        );
        const activeSessionExams = sessionExams.filter((exam) => exam.is_active);
        const sessionExamIds = new Set(sessionExams.map((exam) => exam.id));
        const activeParticipantsCount = sessions.filter(
          (session: any) => !session.is_completed && sessionExamIds.has(session.exam_id)
        ).length;
        const resolved = await resolveSessionToken(client, sessionNum, institution, sessionExams, {
          autoInitialize: activeSessionExams.length > 0,
        });
        sessionTokens[sessionNum] = {
          session_number: sessionNum,
          token: resolved.token,
          updated_at: resolved.updated_at,
          is_active: activeSessionExams.length > 0,
          active_exams_count: activeSessionExams.length,
          active_participants_count: activeParticipantsCount,
        };
      }

      const activeSessionsByExam = new Map<string, number>();
      const completedByExam = new Map<string, number>();
      const sessionByPair = new Map<string, any>();
      for (const session of sessions as any[]) {
        const pairKey = `${session.exam_id}:${session.participant_id}`;
        const existing = sessionByPair.get(pairKey);
        if (!existing || String(session.start_time || '') > String(existing.start_time || '')) {
          sessionByPair.set(pairKey, session);
        }
        if (!session.is_completed) {
          activeSessionsByExam.set(session.exam_id, (activeSessionsByExam.get(session.exam_id) || 0) + 1);
        } else {
          completedByExam.set(session.exam_id, (completedByExam.get(session.exam_id) || 0) + 1);
        }
      }

      const resultByPair = new Map<string, any>();
      for (const result of results as any[]) {
        const pairKey = `${result.exam_id}:${result.participant_id}`;
        const existing = resultByPair.get(pairKey);
        if (!existing || String(result.completed_at || '') > String(existing.completed_at || '')) {
          resultByPair.set(pairKey, result);
        }
      }

      const examSummaries = normalizedExams.map((exam) => {
        const sn = normalizeExamSessionNumber(exam.session_number);
        const scheduleWindow = evaluateExamScheduleWindow(exam, nowMs);
        return {
          id: exam.id,
          title: exam.title,
          subject_name: exam.subject_name,
          subject_code: exam.subject_code || '',
          class_name: exam.class_name,
          exam_date: exam.exam_date,
          duration_minutes: exam.duration_minutes,
          session_number: sn,
          session_label: formatExamSessionLabel(sn),
          open_time: exam.open_time || null,
          close_time: exam.close_time || null,
          is_active: exam.is_active,
          show_score_to_student: exam.show_score_to_student !== false,
          question_count: exam.question_count ?? 0,
          active_session_count: activeSessionsByExam.get(exam.id) || 0,
          completed_count: completedByExam.get(exam.id) || 0,
          schedule_status: scheduleWindow.status,
          schedule_label: scheduleWindow.label,
          session_token: sessionTokens[sn]?.token || '',
        };
      });

      let targetExams = normalizedExams;
      if (examIdParam) {
        const matched = normalizedExams.find((exam) => exam.id === examIdParam);
        if (!matched) {
          return attachCorsHeaders(failure(404, 'Jadwal ujian tidak ditemukan.'), cors.headers);
        }
        targetExams = [matched];
      } else {
        const sessionFiltered = sessionNumberParam
          ? normalizedExams.filter(
              (exam) => String(normalizeExamSessionNumber(exam.session_number)) === sessionNumberParam
            )
          : normalizedExams;
        const activeInScope = sessionFiltered.filter((exam) => exam.is_active);
        if (activeInScope.length > 0) {
          targetExams = activeInScope;
        } else {
          const examsWithActivity = sessionFiltered.filter(
            (exam) => (activeSessionsByExam.get(exam.id) || 0) > 0 || (completedByExam.get(exam.id) || 0) > 0
          );
          targetExams = examsWithActivity.length > 0 ? examsWithActivity : sessionFiltered;
        }
      }

      const classFilterSet = new Set(
        classNameParam
          .split(',')
          .map((item) => item.trim().toLowerCase())
          .filter(Boolean)
      );

      const allClasses = Array.from(
        new Set(
          (participants as Participant[])
            .filter((p) => p.is_active !== false)
            .map((p) => (p.class_name || '').trim())
            .filter(Boolean)
        )
      ).sort((a, b) => a.localeCompare(b, 'id'));

      const cohortRows: Array<Record<string, unknown>> = [];
      for (const exam of targetExams) {
        const sn = normalizeExamSessionNumber(exam.session_number);
        const totalQuestions = exam.question_count ?? 0;

        for (const participant of participants as Participant[]) {
          const pairKey = `${exam.id}:${participant.id}`;
          const session = sessionByPair.get(pairKey);
          const result = resultByPair.get(pairKey);

          const isEligible =
            participant.is_active !== false && isParticipantClassAllowed(participant.class_name, exam.class_name);
          if (!isEligible && !session && !result) continue;

          if (classFilterSet.size > 0) {
            const pClass = (participant.class_name || '').trim().toLowerCase();
            if (!classFilterSet.has(pClass)) continue;
          }

          const stat = session ? answerStats.get(session.id) : undefined;
          const extraMinutes = session ? Number(session.extra_minutes ?? 0) : 0;
          const isCompleted = Boolean(session?.is_completed || result);
          const hasStarted = Boolean(session);

          const liveRemaining = !hasStarted
            ? exam.duration_minutes * 60
            : isCompleted
              ? 0
              : computeServerRemainingSeconds(session.start_time, exam.duration_minutes, extraMinutes);

          const sessionSync = typeof session?.last_synced_at === 'string' ? session.last_synced_at : null;
          const latestSync =
            sessionSync && stat?.latestAt
              ? sessionSync > stat.latestAt
                ? sessionSync
                : stat.latestAt
              : sessionSync || stat?.latestAt || null;

          const syncMeta = hasStarted && !isCompleted ? formatRelativeSyncTime(latestSync, nowMs) : null;
          const isSyncStalled = Boolean(hasStarted && !isCompleted && syncMeta?.isStale);
          const violationsCount = Number(session?.violations_count ?? result?.violations_count ?? 0);
          const rawSessionStatus = String(session?.status || result?.integrity_status || '');
          const hasViolations = violationsCount > 0 || rawSessionStatus === 'Dicurigai Curang';

          const monitoringStatus = isCompleted
            ? 'selesai'
            : hasStarted
              ? 'sedang_ujian'
              : 'belum_mulai';

          cohortRows.push({
            participant_id: participant.id,
            exam_number: participant.exam_number,
            full_name: participant.full_name,
            class_name: participant.class_name,
            exam_id: exam.id,
            exam_title: exam.title,
            subject_name: exam.subject_name,
            session_number: sn,
            session_label: formatExamSessionLabel(sn),
            session_id: session?.id || null,
            monitoring_status: monitoringStatus,
            integrity_status: rawSessionStatus || (hasStarted ? 'Normal' : 'Belum Mulai'),
            answered_count:
              stat?.answered ??
              (result
                ? Math.max(0, Number(result.total_questions || 0) - Number(result.total_empty || 0))
                : 0),
            total_questions: totalQuestions,
            remaining_seconds: liveRemaining,
            extra_minutes: extraMinutes,
            violations_count: violationsCount,
            has_violations: hasViolations,
            last_synced_at: latestSync,
            sync_age_seconds: syncMeta?.secondsAgo ?? null,
            sync_label: syncMeta?.label ?? (isCompleted ? 'selesai' : 'belum mulai'),
            is_sync_stalled: isSyncStalled,
            start_time: session?.start_time || null,
            end_time: session?.end_time || result?.completed_at || null,
            final_score: result ? Number(result.final_score) : null,
            correct_count: result ? Number(result.total_correct ?? 0) : null,
            wrong_count: result ? Number(result.total_wrong ?? 0) : null,
          });
        }
      }

      const summary = {
        total_rows: cohortRows.length,
        sedang_ujian: cohortRows.filter((row) => row.monitoring_status === 'sedang_ujian').length,
        macet_sinkron: cohortRows.filter((row) => Boolean(row.is_sync_stalled)).length,
        ada_pelanggaran: cohortRows.filter((row) => Boolean(row.has_violations)).length,
        selesai: cohortRows.filter((row) => row.monitoring_status === 'selesai').length,
        belum_mulai: cohortRows.filter((row) => row.monitoring_status === 'belum_mulai').length,
      };

      const filteredRows = cohortRows
        .filter((row) => {
          if (statusParam && statusParam !== 'all') {
            if (statusParam === 'macet_sinkron' && !row.is_sync_stalled) return false;
            if (statusParam === 'ada_pelanggaran' && !row.has_violations) return false;
            if (
              (statusParam === 'sedang_ujian' || statusParam === 'selesai' || statusParam === 'belum_mulai') &&
              row.monitoring_status !== statusParam
            ) {
              return false;
            }
          }
          if (searchParam) {
            const haystack = `${row.full_name} ${row.exam_number} ${row.class_name}`.toLocaleLowerCase('id');
            if (!haystack.includes(searchParam)) return false;
          }
          return true;
        })
        .sort((a, b) => {
          const rank = (row: Record<string, unknown>) => {
            if (row.monitoring_status === 'sedang_ujian' && row.is_sync_stalled) return 0;
            if (row.monitoring_status === 'sedang_ujian' && row.has_violations) return 1;
            if (row.monitoring_status === 'sedang_ujian') return 2;
            if (row.monitoring_status === 'belum_mulai') return 3;
            return 4;
          };
          const diff = rank(a) - rank(b);
          if (diff !== 0) return diff;
          const classDiff = String(a.class_name || '').localeCompare(String(b.class_name || ''), 'id');
          if (classDiff !== 0) return classDiff;
          return String(a.full_name || '').localeCompare(String(b.full_name || ''), 'id');
        });

      const visibleInstitution = publicInstitution(institution);
      return attachCorsHeaders(
        json({
          ok: true,
          server_time: serverTimeIso,
          institution: {
            school_name: visibleInstitution.school_name,
            exam_event_name: visibleInstitution.exam_event_name,
            academic_year: visibleInstitution.academic_year,
            logo_url: visibleInstitution.logo_url,
          },
          permissions,
          session_tokens: sessionTokens,
          summary,
          classes: allClasses,
          exams: examSummaries,
          rows: filteredRows,
        }),
        cors.headers
      );
    }

    const proctorTokenMatch = /^\/api\/proctor\/session-tokens\/(1|2)\/regenerate$/.exec(path);
    if (proctorTokenMatch && method === 'POST') {
      if (!permissions.can_regenerate_token) {
        return attachCorsHeaders(
          failure(403, 'Pengacakan token sesi oleh pengawas dinonaktifkan oleh administrator.', {
            code: 'TOKEN_REGENERATE_DISABLED',
          }),
          cors.headers
        );
      }
      const sessionNumber = normalizeExamSessionNumber(Number(proctorTokenMatch[1]));
      const nextToken = newExamToken();
      const now = new Date().toISOString();
      await persistSessionToken(client, sessionNumber, nextToken, now);
      return attachCorsHeaders(
        json({
          ok: true,
          session_number: sessionNumber,
          token: nextToken,
          updated_at: now,
        }),
        cors.headers
      );
    }

    const proctorSessionMatch = /^\/api\/proctor\/sessions\/([^/]+)\/(force-submit|extend-time)$/.exec(path);
    if (proctorSessionMatch && method === 'POST' && proctorSessionMatch[2] === 'force-submit') {
      const sessionId = decodeURIComponent(proctorSessionMatch[1]);
      if (!z.string().uuid().safeParse(sessionId).success) {
        return attachCorsHeaders(failure(400, 'ID sesi ujian tidak valid.'), cors.headers);
      }
      const finalized = await finishSession(client, sessionId, false);
      if (!finalized) {
        return attachCorsHeaders(failure(404, 'Sesi ujian tidak ditemukan.'), cors.headers);
      }
      return attachCorsHeaders(
        json({
          ok: true,
          already_completed: Boolean(finalized.already_completed),
          result: finalized.result,
          participant: participantForClient(finalized.participant),
          exam: finalized.exam ? safeExam(finalized.exam) : undefined,
        }),
        cors.headers
      );
    }

    if (proctorSessionMatch && method === 'POST' && proctorSessionMatch[2] === 'extend-time') {
      const schema = z.object({
        add_minutes: z.number().int().min(1, 'Minimal tambahan 1 menit.').max(180, 'Maksimal tambahan 180 menit.'),
      });
      const parsed = schema.safeParse(await readJson(request));
      if (!parsed.success) {
        return attachCorsHeaders(
          failure(400, parsed.error.issues[0]?.message || 'Jumlah tambahan waktu tidak valid.'),
          cors.headers
        );
      }
      const sessionId = decodeURIComponent(proctorSessionMatch[1]);
      if (!z.string().uuid().safeParse(sessionId).success) {
        return attachCorsHeaders(failure(400, 'ID sesi ujian tidak valid.'), cors.headers);
      }
      const rpcRes = await client.rpc('extend_session_time', {
        p_session_id: sessionId,
        p_add_minutes: parsed.data.add_minutes,
      });
      if (rpcRes.error) {
        if (rpcRes.error.code === 'PGRST202' || rpcRes.error.code === '42883') {
          return attachCorsHeaders(
            failure(
              400,
              'Fitur tambah waktu belum aktif di database. Jalankan migrasi supabase/migrations/20261125_exam_proctor_controls.sql di Supabase SQL Editor.'
            ),
            cors.headers
          );
        }
        const msg = String(rpcRes.error.message || '');
        if (/tidak ditemukan/i.test(msg)) return attachCorsHeaders(failure(404, msg), cors.headers);
        if (/sudah selesai|tambahan waktu/i.test(msg)) return attachCorsHeaders(failure(400, msg), cors.headers);
        throw rpcRes.error;
      }
      return attachCorsHeaders(json({ ok: true, session: rpcRes.data }), cors.headers);
    }

    const proctorExamMatch = /^\/api\/proctor\/exams\/([^/]+)\/extend-time$/.exec(path);
    if (proctorExamMatch && method === 'POST') {
      const schema = z.object({
        add_minutes: z.number().int().min(1, 'Minimal tambahan 1 menit.').max(180, 'Maksimal tambahan 180 menit.'),
      });
      const parsed = schema.safeParse(await readJson(request));
      if (!parsed.success) {
        return attachCorsHeaders(
          failure(400, parsed.error.issues[0]?.message || 'Jumlah tambahan waktu tidak valid.'),
          cors.headers
        );
      }
      const examId = decodeURIComponent(proctorExamMatch[1]);
      if (!z.string().uuid().safeParse(examId).success) {
        return attachCorsHeaders(failure(400, 'ID jadwal ujian tidak valid.'), cors.headers);
      }
      const rpcRes = await client.rpc('extend_exam_sessions_time', {
        p_exam_id: examId,
        p_add_minutes: parsed.data.add_minutes,
      });
      if (rpcRes.error) {
        if (rpcRes.error.code === 'PGRST202' || rpcRes.error.code === '42883') {
          return attachCorsHeaders(
            failure(
              400,
              'Fitur tambah waktu belum aktif di database. Jalankan migrasi supabase/migrations/20261125_exam_proctor_controls.sql di Supabase SQL Editor.'
            ),
            cors.headers
          );
        }
        const msg = String(rpcRes.error.message || '');
        if (/tidak ditemukan/i.test(msg)) return attachCorsHeaders(failure(404, msg), cors.headers);
        if (/tambahan waktu/i.test(msg)) return attachCorsHeaders(failure(400, msg), cors.headers);
        throw rpcRes.error;
      }
      const payload = (rpcRes.data || {}) as { updated_count?: number };
      return attachCorsHeaders(
        json({
          ok: true,
          exam_id: examId,
          added_minutes: parsed.data.add_minutes,
          updated_count: Number(payload.updated_count ?? 0),
        }),
        cors.headers
      );
    }

    if (path === '/api/proctor/reset-participant' && method === 'POST') {
      if (!permissions.can_reset_participant) {
        return attachCorsHeaders(
          failure(403, 'Reset sesi peserta oleh pengawas dinonaktifkan oleh administrator.', {
            code: 'RESET_PARTICIPANT_DISABLED',
          }),
          cors.headers
        );
      }
      const schema = z.object({
        participant_id: z.string().uuid('ID peserta tidak valid.'),
        exam_id: z.string().uuid('ID jadwal ujian tidak valid.'),
      });
      const parsed = schema.safeParse(await readJson(request));
      if (!parsed.success) {
        return attachCorsHeaders(
          failure(400, parsed.error.issues[0]?.message || 'Peserta dan jadwal ujian harus valid.'),
          cors.headers
        );
      }
      await checked(
        client.rpc('reset_participant_exam', {
          p_participant_id: parsed.data.participant_id,
          p_exam_id: parsed.data.exam_id,
        })
      );
      return attachCorsHeaders(json({ ok: true }), cors.headers);
    }

    return attachCorsHeaders(failure(404, 'Endpoint API Pengawas tidak ditemukan.'), cors.headers);
  } catch (error: any) {
    if (error instanceof ApiHttpError) {
      return attachCorsHeaders(error.response, cors.headers);
    }
    if (error instanceof SupabaseConfigError) {
      return attachCorsHeaders(
        failure(503, error.message, {
          code: error.code,
          title: 'Konfigurasi Database Belum Siap',
          message: error.message,
        }),
        cors.headers
      );
    }
    if (error?.code) {
      return attachCorsHeaders(databaseError(error), cors.headers);
    }
    if (error instanceof Error && error.message === 'Format JSON tidak valid.') {
      return attachCorsHeaders(failure(400, error.message), cors.headers);
    }
    console.error('Proctor API request failed:', error);
    return attachCorsHeaders(
      failure(500, error instanceof Error ? error.message : 'Terjadi kesalahan server.'),
      cors.headers
    );
  }
}

export async function onRequest(context: PagesContext): Promise<Response> {
  const { request, env } = context;
  const url = new URL(request.url);
  const path = url.pathname;
  const method = request.method.toUpperCase();

  if (path === '/api/health' && method === 'GET') {
    return json({ ok: true, timestamp: new Date().toISOString() });
  }
  if (path === '/api/admin/logout' && method === 'POST') {
    return cookieResponse({ ok: true }, clearAdminCookie(request));
  }
  if (path.startsWith('/api/proctor/')) {
    return handleProctorRequest(request, env, url, path, method);
  }

  try {
    const client = getSupabase(env);

    if (path === '/api/admin/login' && method === 'POST') {
      if (!isAllowedAdminOrigin(request)) {
        return failure(403, 'Permintaan dari origin tidak diizinkan.');
      }
      const body = await readJson(request);
      const pin = typeof body?.pin === 'string' ? body.pin.trim() : '';
      if (!pin) return failure(401, 'PIN Proktor / Admin salah. Periksa kembali PIN Anda.');
      const loginIdentifier = await hashAdminLoginIdentifier(getClientIp(request), env);
      const allowed = await checked(
        client.rpc('check_admin_login_limit', { p_identifier_hash: loginIdentifier })
      );
      if (!allowed) return failure(429, 'Terlalu banyak percobaan login. Coba lagi setelah 15 menit.');
      const institution = await getInstitution(client);
      if (!(await verifyAdminPin(pin, institution.admin_pin_hash, env))) {
        return failure(401, 'PIN Proktor / Admin salah. Periksa kembali PIN Anda.');
      }
      await checked(
        client.rpc('reset_admin_login_limit', { p_identifier_hash: loginIdentifier })
      );
      return cookieResponse({ ok: true }, await createAdminCookie(env, request));
    }

    const isAdminRoute = path.startsWith('/api/admin/');
    if (isAdminRoute) {
      if (method !== 'GET' && method !== 'HEAD' && !isAllowedAdminOrigin(request)) {
        return failure(403, 'Permintaan dari origin tidak diizinkan.');
      }
      if (!(await hasAdminSession(request, env))) {
        return failure(401, 'Akses proktor tidak sah. Silakan login ulang.');
      }
    }

    if (path === '/api/public/bootstrap' && method === 'GET') {
      const [institution, exams, questions, subjects] = await Promise.all([
        getInstitution(client),
        allRows((from, to) => client.from('exams').select('*').eq('is_active', true).order('created_at').order('id').range(from, to)),
        allRows((from, to) => client.from('questions').select('exam_id, mata_pelajaran_id').order('id').range(from, to)),
        allRows((from, to) => client.from('mata_pelajaran').select('id, "Kode MP"').order('id').range(from, to)),
      ]);
      const counts = new Map<string, number>();
      const subjectCodes = new Map<number, string>(subjects.map((subject: any) => [Number(subject.id), subject['Kode MP']]));
      for (const question of questions) {
        const key = question.mata_pelajaran_id ? `s:${question.mata_pelajaran_id}` : `e:${question.exam_id}`;
        counts.set(key, (counts.get(key) || 0) + 1);
      }
      const nowMs = Date.now();
      const visibleExams = filterActiveTodayExams(
        exams.map((exam: Exam) => ({
          ...safeExam(
            exam,
            counts.get(exam.mata_pelajaran_id ? `s:${exam.mata_pelajaran_id}` : `e:${exam.id}`) || 0
          ),
          subject_code: exam.mata_pelajaran_id ? subjectCodes.get(Number(exam.mata_pelajaran_id)) || '' : '',
        })),
        nowMs
      );
      return json({
        institution: publicInstitution(institution),
        exams: sortExamsBySession(visibleExams),
      });
    }

    if (path === '/api/student/login' && method === 'POST') {
      const parsed = studentLoginSchema.safeParse(await readJson(request));
      if (!parsed.success) {
        return failure(400, parsed.error.issues[0]?.message || 'Periksa kembali data login Anda.', {
          code: 'VALIDATION_ERROR',
          title: 'Input Tidak Lengkap',
          message: parsed.error.issues[0]?.message || 'Periksa kembali data login Anda.',
        });
      }
      const { exam_number, full_name, exam_id } = parsed.data;
      const loginRateKey = await hashRateLimitIdentifier(
        'student-login',
        `${getClientIp(request)}:${exam_number.toLowerCase()}`,
        env
      );
      const loginAllowed = await checkRateLimit(client, loginRateKey, 15, 15);
      if (!loginAllowed) {
        return json(
          {
            code: 'RATE_LIMITED',
            title: 'Terlalu Banyak Percobaan',
            message: 'Terlalu banyak percobaan login. Silakan tunggu beberapa menit lalu coba kembali.',
          },
          429
        );
      }
      const [participant, exam, institution] = await Promise.all([
        checked(
          client
            .from('participants')
            .select('*')
            .eq('is_active', true)
            .ilike('exam_number', escapeLike(exam_number))
            .ilike('full_name', escapeLike(full_name))
            .maybeSingle()
        ),
        checked(client.from('exams').select('*').eq('id', exam_id).eq('is_active', true).maybeSingle()),
        getInstitution(client),
      ]);
      if (!participant) {
        return json({
          code: 'NOT_FOUND',
          title: 'Data tidak ditemukan',
          message: 'No Peserta & Nama tidak cocok atau belum terdaftar di database.',
        }, 404);
      }
      if (!exam) {
        return json({
          code: 'EXAM_NOT_FOUND',
          title: 'Ujian Tidak Tersedia',
          message: 'Jadwal ujian yang dipilih tidak aktif atau tidak ditemukan.',
        }, 404);
      }
      if (!isParticipantClassAllowed(participant.class_name, exam.class_name)) {
        return json(
          {
            code: 'CLASS_MISMATCH',
            title: 'Kelas Tidak Sesuai',
            message: `Jadwal ujian ini khusus untuk kelas ${exam.class_name}. Kelas Anda terdaftar sebagai ${participant.class_name}.`,
          },
          403
        );
      }
      const [session, result, questions] = await Promise.all([
        checked(
          client
            .from('exam_sessions')
            .select('*')
            .eq('exam_id', exam.id)
            .eq('participant_id', participant.id)
            .maybeSingle()
        ),
        checked(
          client
            .from('exam_results')
            .select('id')
            .eq('exam_id', exam.id)
            .eq('participant_id', participant.id)
            .maybeSingle()
        ),
        allRows((from, to) => {
          let query = client.from('questions').select('id');
          query = exam.mata_pelajaran_id
            ? query.eq('mata_pelajaran_id', exam.mata_pelajaran_id)
            : query.eq('exam_id', exam.id);
          return query.order('id').range(from, to);
        }),
      ]);
      if (session?.is_completed || result) {
        return json({
          code: 'ALREADY_COMPLETED',
          title: 'Sudah Ujian',
          message: 'Maaf Anda sudah mengikuti ujian ini. Jika ingin mengulang, silakan hubungi admin',
        }, 409);
      }
      const nowMs = Date.now();
      const examTzOffset =
        typeof exam.tz_offset_minutes === 'number' && Number.isFinite(exam.tz_offset_minutes)
          ? exam.tz_offset_minutes
          : 420;
      const todayInExamTz = formatDateYYYYMMDDInOffset(nowMs, examTzOffset);
      const examDateStr = String(exam.exam_date || '').trim();
      if (!session && examDateStr && examDateStr < todayInExamTz) {
        return json(
          {
            code: 'SCHEDULE_CLOSED',
            title: 'Jadwal Ujian Sudah Terlewat',
            message: `Jadwal ujian ini berlangsung pada ${examDateStr} dan sudah ditutup.`,
          },
          403
        );
      }
      if (!session && examDateStr && examDateStr > todayInExamTz) {
        return json(
          {
            code: 'SCHEDULE_NOT_OPEN',
            title: 'Ujian Belum Dibuka',
            message: `Jadwal ujian ini dijadwalkan pada ${examDateStr}.`,
          },
          403
        );
      }
      const scheduleWindow = evaluateExamScheduleWindow(exam, nowMs);
      if (scheduleWindow.status === 'upcoming') {
        return json(
          {
            code: 'SCHEDULE_NOT_OPEN',
            title: 'Ujian Belum Dibuka',
            message: scheduleWindow.message,
          },
          403
        );
      }
      if (scheduleWindow.status === 'closed' && !session) {
        return json(
          {
            code: 'SCHEDULE_CLOSED',
            title: 'Jadwal Ujian Ditutup',
            message: scheduleWindow.message,
          },
          403
        );
      }
      const extraMinutes = Number(session?.extra_minutes ?? 0);
      if (
        session &&
        isPastExamDeadline(session.start_time, exam.duration_minutes, 0, extraMinutes)
      ) {
        await finishSession(client, session.id, false);
        return json({
          code: 'ALREADY_COMPLETED',
          title: 'Waktu Ujian Habis',
          message: 'Durasi sesi ujian Anda telah berakhir dan jawaban terakhir telah dinilai otomatis. Hubungi proktor jika perlu mengulang.',
        }, 409);
      }
      if (!questions.length) {
        return json({
          code: 'NO_QUESTIONS',
          title: 'Soal Belum Tersedia',
          message: 'Bank soal untuk ujian ini belum diisi oleh proktor.',
        }, 400);
      }
      await resetRateLimit(client, loginRateKey);
      const serverRemaining = session
        ? computeServerRemainingSeconds(session.start_time, exam.duration_minutes, extraMinutes)
        : exam.duration_minutes * 60;
      const studentTicket = await createStudentLoginTicket(participant.id, exam.id, env);
      return json({
        institution: publicInstitution(institution),
        participant: participantForClient(participant),
        exam: safeExam(exam, questions.length),
        has_existing_session: Boolean(session),
        remaining_seconds: serverRemaining,
        student_ticket: studentTicket,
      });
    }

    if (path === '/api/student/start-exam' && method === 'POST') {
      const parsed = startExamSchema.safeParse(await readJson(request));
      if (!parsed.success) {
        return json({
          code: 'VALIDATION_ERROR',
          title: 'Token Wajib Diisi',
          message: parsed.error.issues[0]?.message || 'Masukkan token ujian dari Admin/Proktor.',
        }, 400);
      }
      const { participant_id, exam_id, token, student_ticket } = parsed.data;
      const validTicket = await verifyStudentLoginTicket(student_ticket, participant_id, exam_id, env);
      if (!validTicket) {
        return json(
          {
            code: 'INVALID_TICKET',
            title: 'Sesi Konfirmasi Kedaluwarsa',
            message: 'Sesi verifikasi peserta tidak valid atau telah habis. Silakan login kembali.',
          },
          401
        );
      }
      const tokenRateKey = await hashRateLimitIdentifier(
        'student-token',
        `${getClientIp(request)}:${participant_id}:${exam_id}`,
        env
      );
      const tokenAllowed = await checkRateLimit(client, tokenRateKey, 10, 15);
      if (!tokenAllowed) {
        return json(
          {
            code: 'RATE_LIMITED',
            title: 'Terlalu Banyak Percobaan Token',
            message: 'Percobaan token melebihi batas. Tunggu beberapa menit atau konfirmasi token aktif ke proktor.',
          },
          429
        );
      }
      const [participant, exam, institution] = await Promise.all([
        checked(client.from('participants').select('*').eq('id', participant_id).eq('is_active', true).maybeSingle()),
        checked(client.from('exams').select('*').eq('id', exam_id).eq('is_active', true).maybeSingle()),
        getInstitution(client),
      ]);
      if (!participant) {
        return json({ code: 'NOT_FOUND', title: 'Peserta Tidak Ditemukan', message: 'Data peserta tidak ditemukan atau tidak aktif.' }, 404);
      }
      if (!exam) {
        return json({ code: 'EXAM_NOT_FOUND', title: 'Ujian Tidak Tersedia', message: 'Jadwal ujian tidak aktif atau tidak ditemukan.' }, 404);
      }
      if (!isParticipantClassAllowed(participant.class_name, exam.class_name)) {
        return json(
          {
            code: 'CLASS_MISMATCH',
            title: 'Kelas Tidak Sesuai',
            message: `Jadwal ujian ini khusus untuk kelas ${exam.class_name}.`,
          },
          403
        );
      }
      const examSessionNumber = normalizeExamSessionNumber(exam.session_number);
      let expectedSessionToken = readInstitutionSessionToken(institution, examSessionNumber).token;
      if (!expectedSessionToken) {
        const sessionExamsRes = await client
          .from('exams')
          .select('id, exam_token, token_updated_at, is_active, session_number')
          .eq('session_number', examSessionNumber);
        const sessionExams =
          sessionExamsRes.error &&
          isMissingMigrationColumnError(sessionExamsRes.error, ['session_number'])
            ? [exam]
            : ((sessionExamsRes.data || [exam]) as Exam[]);
        const resolved = await resolveSessionToken(
          client,
          examSessionNumber,
          institution,
          sessionExams,
          { autoInitialize: false }
        );
        expectedSessionToken = resolved.token || normalizeExamToken(exam.exam_token || '');
      }
      if (!expectedSessionToken || normalizeExamToken(token) !== expectedSessionToken) {
        const sessionLabel = formatExamSessionLabel(examSessionNumber);
        return json({
          code: 'INVALID_TOKEN',
          title: 'Token Sesi Tidak Valid',
          message: `Token ${sessionLabel} tidak sesuai. Silakan periksa kembali Token ${sessionLabel} aktif dari Admin/Proktor di menu Monitoring Ujian.`,
        }, 403);
      }
      const [existingSession, existingResult, rawQuestions] = await Promise.all([
        checked(client.from('exam_sessions').select('*').eq('exam_id', exam_id).eq('participant_id', participant_id).maybeSingle()),
        checked(client.from('exam_results').select('id').eq('exam_id', exam_id).eq('participant_id', participant_id).maybeSingle()),
        allRows((from, to) => {
          let query = client.from('questions').select('*');
          query = exam.mata_pelajaran_id
            ? query.eq('mata_pelajaran_id', exam.mata_pelajaran_id)
            : query.eq('exam_id', exam_id);
          return query.order('question_number').range(from, to);
        }),
      ]);
      if (existingSession?.is_completed || existingResult) {
        return json({
          code: 'ALREADY_COMPLETED',
          title: 'Sudah Ujian',
          message: 'Maaf Anda sudah mengikuti ujian ini. Jika ingin mengulang, silakan hubungi admin',
        }, 409);
      }
      const startWindow = evaluateExamScheduleWindow(exam);
      if (startWindow.status === 'upcoming') {
        return json(
          {
            code: 'SCHEDULE_NOT_OPEN',
            title: 'Ujian Belum Dibuka',
            message: startWindow.message,
          },
          403
        );
      }
      if (startWindow.status === 'closed' && !existingSession) {
        return json(
          {
            code: 'SCHEDULE_CLOSED',
            title: 'Jadwal Ujian Ditutup',
            message: startWindow.message,
          },
          403
        );
      }
      const existingExtraMinutes = Number(existingSession?.extra_minutes ?? 0);
      if (
        existingSession &&
        isPastExamDeadline(existingSession.start_time, exam.duration_minutes, 0, existingExtraMinutes)
      ) {
        await finishSession(client, existingSession.id, false);
        return json({
          code: 'ALREADY_COMPLETED',
          title: 'Waktu Ujian Habis',
          message: 'Durasi sesi ujian Anda telah berakhir dan telah dinilai otomatis.',
        }, 409);
      }
      if (!rawQuestions.length) {
        return json({
          code: 'NO_QUESTIONS',
          title: 'Soal Belum Tersedia',
          message: 'Bank soal untuk ujian ini belum diisi oleh proktor.',
        }, 400);
      }
      await resetRateLimit(client, tokenRateKey);
      let session = existingSession;
      if (!session) {
        const order = randomizeQuestionOrder(
          rawQuestions,
          `${participant.id}:${exam.id}`,
          exam.randomize_questions
        ).map((question) => question.id);
        const created = await checked(
          client
            .from('exam_sessions')
            .insert({
              exam_id,
              participant_id,
              remaining_seconds: exam.duration_minutes * 60,
              ip_address: getClientIp(request),
              question_order: order,
            })
            .select('*')
            .maybeSingle()
        ).catch(async (error: any) => {
          if (error.code !== '23505') throw error;
          return checked(
            client
              .from('exam_sessions')
              .select('*')
              .eq('exam_id', exam_id)
              .eq('participant_id', participant_id)
              .single()
          );
        });
        session = created;
      }
      if (session.is_completed) {
        return json({ code: 'ALREADY_COMPLETED', title: 'Sudah Ujian', message: 'Sesi ujian telah selesai.' }, 409);
      }
      const activeExtraMinutes = Number(session.extra_minutes ?? 0);
      const serverRemaining = computeServerRemainingSeconds(
        session.start_time,
        exam.duration_minutes,
        activeExtraMinutes
      );
      const questionMap = new Map(rawQuestions.map((question: Question) => [question.id, question]));
      const orderedQuestions = (session.question_order || [])
        .map((id: string) => questionMap.get(id))
        .filter((question: Question | undefined): question is Question => Boolean(question));
      for (const question of rawQuestions) {
        if (!session.question_order?.includes(question.id)) orderedQuestions.push(question);
      }
      let answers: Array<{
        question_id: string;
        selected_option: string | null;
        answer_text?: string | null;
        is_doubtful: boolean;
        updated_at: string;
        client_revision?: number | null;
      }>;
      try {
        answers = await allRows((from, to) =>
          client
            .from('student_answers')
            .select('question_id, selected_option, answer_text, is_doubtful, updated_at, client_revision')
            .eq('session_id', session.id)
            .order('id')
            .range(from, to)
        );
      } catch (err: any) {
        if (err?.code !== '42703') throw err;
        try {
          answers = await allRows((from, to) =>
            client
              .from('student_answers')
              .select('question_id, selected_option, is_doubtful, updated_at, client_revision')
              .eq('session_id', session.id)
              .order('id')
              .range(from, to)
          );
        } catch (fallbackErr: any) {
          if (fallbackErr?.code !== '42703') throw fallbackErr;
          answers = await allRows((from, to) =>
            client
              .from('student_answers')
              .select('question_id, selected_option, is_doubtful, updated_at')
              .eq('session_id', session.id)
              .order('id')
              .range(from, to)
          );
        }
      }
      const answerMap: Record<string, unknown> = {};
      for (const answer of answers) {
        answerMap[answer.question_id] = {
          selected_option: answer.selected_option,
          answer_text: typeof answer.answer_text === 'string' ? answer.answer_text : '',
          is_doubtful: answer.is_doubtful,
          updated_at: answer.updated_at,
          client_revision: Number(answer.client_revision ?? 0),
        };
      }
      const questionsWithoutKeys = orderedQuestions.map((question: Question) => {
        const {
          correct_answer: _key,
          essay_reference_answer: _rubric,
          ...visibleQuestion
        } = question;
        return {
          ...visibleQuestion,
          question_type: question.question_type === 'essay' ? 'essay' : 'multiple_choice',
        };
      });
      const sessionToken = await createStudentSessionToken(
        session.id,
        participant.id,
        exam.id,
        exam.duration_minutes + activeExtraMinutes,
        env
      );
      return json({
        institution: publicInstitution(institution),
        participant: participantForClient(participant),
        exam: safeExam(exam, rawQuestions.length),
        session: {
          ...session,
          extra_minutes: activeExtraMinutes,
          remaining_seconds: serverRemaining,
        },
        session_token: sessionToken,
        questions: questionsWithoutKeys,
        answers: answerMap,
      });
    }

    if (path === '/api/student/answer' && method === 'POST') {
      const parsed = answerSchema.safeParse(await readJson(request));
      if (!parsed.success) return failure(400, 'Format jawaban tidak valid');
      const { session_id, question_id, selected_option, answer_text, is_doubtful, client_revision } =
        parsed.data;
      const verified = await verifyStudentSessionRequest(request, session_id, env);
      if (!verified) return failure(401, 'Token sesi ujian tidak valid atau kedaluwarsa.');
      const saved = await saveAnswers(
        client,
        session_id,
        [{ question_id, selected_option, answer_text, is_doubtful, client_revision }],
        undefined,
        { participantId: verified.participant_id, examId: verified.exam_id }
      );
      return json({
        ok: true,
        synced: saved.saved_count,
        skipped_stale: saved.skipped_stale_count,
        updated_at: saved.server_time,
        server_time: saved.server_time,
        remaining_seconds: saved.remaining_seconds,
      });
    }

    if (path === '/api/student/sync-batch' && method === 'POST') {
      const schema = z.object({
        session_id: z.string().min(1),
        remaining_seconds: z.number().int().min(0).optional(),
        answers: z.array(batchAnswerSchema).max(250),
      });
      const parsed = schema.safeParse(await readJson(request));
      if (!parsed.success) return failure(400, 'Data sinkronisasi tidak valid');
      const verified = await verifyStudentSessionRequest(request, parsed.data.session_id, env);
      if (!verified) return failure(401, 'Token sesi ujian tidak valid atau kedaluwarsa.');
      if (parsed.data.answers.length === 0) {
        return json({
          ok: true,
          synced: 0,
          skipped_stale: 0,
          server_time: new Date().toISOString(),
        });
      }
      const saved = await saveAnswers(
        client,
        parsed.data.session_id,
        parsed.data.answers,
        undefined,
        { participantId: verified.participant_id, examId: verified.exam_id }
      );
      return json({
        ok: true,
        synced: saved.saved_count,
        skipped_stale: saved.skipped_stale_count,
        remaining_seconds: saved.remaining_seconds,
        server_time: saved.server_time,
      });
    }

    if (path === '/api/student/violation' && method === 'POST') {
      const schema = z.object({
        session_id: z.string().min(1),
        violations_count: z.number().int().min(1).max(10),
        force_submit: z.boolean().optional(),
        answers: z.array(batchAnswerSchema).max(250).optional(),
      });
      const parsed = schema.safeParse(await readJson(request));
      if (!parsed.success) return failure(400, 'Payload pelanggaran tidak valid');
      const verified = await verifyStudentSessionRequest(request, parsed.data.session_id, env);
      if (!verified) return failure(401, 'Token sesi ujian tidak valid atau kedaluwarsa.');
      const update = await checked(
        client.rpc('record_session_violation', {
          p_session_id: parsed.data.session_id,
          p_violations_count: parsed.data.violations_count,
        })
      );
      if (!update) return failure(404, 'Sesi tidak ditemukan');
      if (update.is_completed) {
        return failure(409, 'Sesi ujian telah berakhir.', { code: 'ALREADY_COMPLETED' });
      }
      if (parsed.data.force_submit || update.violations_count >= 3) {
        const finalized = await finishSession(
          client,
          parsed.data.session_id,
          true,
          parsed.data.answers,
          {
            participantId: verified.participant_id,
            examId: verified.exam_id,
          }
        );
        const showScore = finalized?.exam?.show_score_to_student !== false;
        return json({
          ok: true,
          violations_count: update.violations_count,
          disqualified: true,
          score_hidden: !showScore,
          result: showScore ? (finalized?.result ?? null) : null,
        });
      }
      return json({ ok: true, violations_count: update.violations_count, disqualified: false });
    }

    if (path === '/api/student/submit' && method === 'POST') {
      const schema = z.object({
        session_id: z.string().min(1),
        forced_cheating: z.boolean().optional(),
        answers: z.array(batchAnswerSchema).max(250).optional(),
      });
      const parsed = schema.safeParse(await readJson(request));
      if (!parsed.success) return failure(400, 'Data pengiriman tidak valid');
      const verified = await verifyStudentSessionRequest(request, parsed.data.session_id, env);
      if (!verified) return failure(401, 'Token sesi ujian tidak valid atau kedaluwarsa.');
      const [finalized, institution] = await Promise.all([
        finishSession(
          client,
          parsed.data.session_id,
          Boolean(parsed.data.forced_cheating),
          parsed.data.answers,
          { participantId: verified.participant_id, examId: verified.exam_id }
        ),
        getInstitution(client),
      ]);
      if (!finalized) return failure(404, 'Sesi tidak ditemukan');
      const effectiveKkm =
        typeof finalized.kkm_score === 'number'
          ? finalized.kkm_score
          : await resolveExamKkm(client, finalized.exam, institution.kkm_score);
      const showScore = finalized.exam?.show_score_to_student !== false;
      const hiddenReceipt = finalized.result
        ? {
            total_questions: Number(finalized.result.total_questions ?? 0),
            essay_total: Number(finalized.result.essay_total ?? 0),
            essay_grading_status: finalized.result.essay_grading_status ?? 'none',
            integrity_status: finalized.result.integrity_status,
            violations_count: Number(finalized.result.violations_count ?? 0),
            completed_at: finalized.result.completed_at,
          }
        : undefined;
      return json({
        ok: true,
        already_completed: Boolean(finalized.already_completed),
        score_hidden: !showScore,
        result: showScore ? finalized.result : null,
        ...(showScore ? {} : { submission_receipt: hiddenReceipt }),
        exam: finalized.exam ? safeExam(finalized.exam) : undefined,
        participant: participantForClient(finalized.participant),
        ...(showScore ? { kkm_score: effectiveKkm } : {}),
        institution: {
          school_name: institution.school_name,
          exam_event_name: institution.exam_event_name,
          academic_year: institution.academic_year,
          kkm_score: showScore ? effectiveKkm : 0,
          logo_url: institution.logo_url,
        },
      });
    }

    if (path === '/api/admin/overview' && method === 'GET') {
      const [institution, participants, exams, sessions, results, questions, subjects, sessionAnswers] =
        await Promise.all([
          getInstitution(client),
          allRows((from, to) => client.from('participants').select('*').order('created_at').order('id').range(from, to)),
          allRows((from, to) => client.from('exams').select('*').order('created_at').order('id').range(from, to)),
          allRows((from, to) => client.from('exam_sessions').select('*').order('start_time').order('id').range(from, to)),
          allRows((from, to) => client.from('exam_results').select('*').order('completed_at').order('id').range(from, to)),
          allRows((from, to) =>
            client
              .from('questions')
              .select(
                'exam_id, mata_pelajaran_id, question_type, score_weight, image_url, option_a_image, option_b_image, option_c_image, option_d_image, correct_answer'
              )
              .order('id')
              .range(from, to)
          ).catch((err: any) => {
            if (!isMissingMigrationColumnError(err, ['question_type'])) throw err;
            return allRows((from, to) =>
              client
                .from('questions')
                .select(
                  'exam_id, mata_pelajaran_id, score_weight, image_url, option_a_image, option_b_image, option_c_image, option_d_image, correct_answer'
                )
                .order('id')
                .range(from, to)
            );
          }),
          allRows((from, to) => client.from('mata_pelajaran').select('id, "Kode MP"').order('id').range(from, to)),
          allRows((from, to) =>
            client
              .from('student_answers')
              .select('session_id, selected_option, answer_text, updated_at')
              .order('id')
              .range(from, to)
          ).catch((err: any) => {
            if (!isMissingMigrationColumnError(err, ['answer_text'])) throw err;
            return allRows((from, to) =>
              client
                .from('student_answers')
                .select('session_id, selected_option, updated_at')
                .order('id')
                .range(from, to)
            );
          }),
        ]);
      const counts = new Map<string, number>();
      const subjectQuestionStats: Record<string, SubjectQuestionStats> = {};
      const subjectCodes = new Map<number, string>(
        subjects.map((subject: any) => [Number(subject.id), subject['Kode MP']])
      );
      for (const question of questions as Array<{
        exam_id?: string | null;
        mata_pelajaran_id?: number | null;
        question_type?: string | null;
        score_weight?: number | null;
        image_url?: string | null;
        option_a_image?: string | null;
        option_b_image?: string | null;
        option_c_image?: string | null;
        option_d_image?: string | null;
        correct_answer?: string | null;
      }>) {
        const key = question.mata_pelajaran_id ? `s:${question.mata_pelajaran_id}` : `e:${question.exam_id}`;
        counts.set(key, (counts.get(key) || 0) + 1);
        if (question.mata_pelajaran_id) {
          const sid = String(question.mata_pelajaran_id);
          if (!subjectQuestionStats[sid]) {
            subjectQuestionStats[sid] = {
              question_count: 0,
              essay_question_count: 0,
              total_weight: 0,
              image_question_count: 0,
              answer_distribution: { A: 0, B: 0, C: 0, D: 0 },
            };
          }
          const stat = subjectQuestionStats[sid];
          stat.question_count += 1;
          if (question.question_type === 'essay') {
            stat.essay_question_count = (stat.essay_question_count || 0) + 1;
          }
          stat.total_weight =
            Math.round((stat.total_weight + Number(question.score_weight || 1)) * 100) / 100;
          const hasImage = Boolean(
            (question.image_url || '').trim() ||
              (question.option_a_image || '').trim() ||
              (question.option_b_image || '').trim() ||
              (question.option_c_image || '').trim() ||
              (question.option_d_image || '').trim()
          );
          if (hasImage) stat.image_question_count += 1;
          const ans = String(question.correct_answer || '').trim().toUpperCase();
          if (ans === 'A' || ans === 'B' || ans === 'C' || ans === 'D') {
            stat.answer_distribution[ans as OptionKey] += 1;
          }
        }
      }
      const examLookup = new Map<string, Exam>(exams.map((exam: Exam) => [exam.id, exam]));
      const answerStats = new Map<string, { answered: number; latestAt: string | null }>();
      for (const answer of sessionAnswers as Array<{
        session_id: string;
        selected_option: string | null;
        answer_text?: string | null;
        updated_at: string | null;
      }>) {
        const stat = answerStats.get(answer.session_id) || { answered: 0, latestAt: null };
        if (answer.selected_option || (answer.answer_text && answer.answer_text.trim().length > 0)) {
          stat.answered += 1;
        }
        if (answer.updated_at && (!stat.latestAt || answer.updated_at > stat.latestAt)) {
          stat.latestAt = answer.updated_at;
        }
        answerStats.set(answer.session_id, stat);
      }
      const completedParticipants = new Set(results.map((result: any) => result.participant_id));
      const inProgressParticipants = new Set(
        sessions.filter((session: any) => !session.is_completed).map((session: any) => session.participant_id)
      );
      const totalCompleted = results.length;
      const enrichedSessions = sessions.map((session: any) => {
        const exam = examLookup.get(session.exam_id);
        const totalQuestions = exam
          ? counts.get(exam.mata_pelajaran_id ? `s:${exam.mata_pelajaran_id}` : `e:${exam.id}`) || 0
          : 0;
        const stat = answerStats.get(session.id);
        const extraMinutes = Number(session.extra_minutes ?? 0);
        const liveRemaining = session.is_completed
          ? 0
          : exam
            ? computeServerRemainingSeconds(session.start_time, exam.duration_minutes, extraMinutes)
            : Number(session.remaining_seconds ?? 0);
        const sessionSync = typeof session.last_synced_at === 'string' ? session.last_synced_at : null;
        const latestSync =
          sessionSync && stat?.latestAt
            ? sessionSync > stat.latestAt
              ? sessionSync
              : stat.latestAt
            : sessionSync || stat?.latestAt || null;
        return {
          ...session,
          extra_minutes: extraMinutes,
          remaining_seconds: liveRemaining,
          answered_count: stat?.answered ?? 0,
          total_questions: totalQuestions,
          last_synced_at: latestSync,
        };
      });
      const normalizedExams = sortExamsBySession(
        exams.map((exam: Exam) => ({
          ...normalizeExamMetadata(exam),
          question_count:
            counts.get(exam.mata_pelajaran_id ? `s:${exam.mata_pelajaran_id}` : `e:${exam.id}`) || 0,
          subject_code: exam.mata_pelajaran_id ? subjectCodes.get(Number(exam.mata_pelajaran_id)) || '' : '',
        }))
      );

      const sessionTokens = {} as SessionTokenMap;
      for (const sessionNum of [1, 2] as ExamSessionNumber[]) {
        const sessionExams = normalizedExams.filter(
          (exam) => normalizeExamSessionNumber(exam.session_number) === sessionNum
        );
        const activeSessionExams = sessionExams.filter((exam) => exam.is_active);
        const activeExamIds = new Set(sessionExams.map((exam) => exam.id));
        const activeParticipantsCount = sessions.filter(
          (session: any) => !session.is_completed && activeExamIds.has(session.exam_id)
        ).length;
        const resolved = await resolveSessionToken(client, sessionNum, institution, sessionExams, {
          autoInitialize: activeSessionExams.length > 0,
        });
        sessionTokens[sessionNum] = {
          session_number: sessionNum,
          token: resolved.token,
          updated_at: resolved.updated_at,
          is_active: activeSessionExams.length > 0,
          active_exams_count: activeSessionExams.length,
          active_participants_count: activeParticipantsCount,
        };
      }

      const syncedExams = normalizedExams.map((exam) => {
        const sn = normalizeExamSessionNumber(exam.session_number);
        const canonical = sessionTokens[sn];
        return canonical?.token
          ? {
              ...exam,
              exam_token: canonical.token,
              token_updated_at: canonical.updated_at || exam.token_updated_at,
            }
          : exam;
      });

      return json({
        metrics: {
          totalParticipants: participants.length,
          totalCompleted,
          notStarted: participants.filter(
            (participant: Participant) =>
              !completedParticipants.has(participant.id) && !inProgressParticipants.has(participant.id)
          ).length,
          inProgress: sessions.filter((session: any) => !session.is_completed).length,
          flaggedCheating: results.filter((result: any) => result.integrity_status === 'Dicurigai Curang').length,
          averageScore: totalCompleted
            ? Math.round((results.reduce((sum: number, result: any) => sum + Number(result.final_score), 0) / totalCompleted) * 100) / 100
            : 0,
        },
        institution: publicInstitution(institution),
        session_tokens: sessionTokens,
        subject_question_stats: subjectQuestionStats,
        exams: syncedExams,
        participants: participants.map(participantForClient),
        sessions: enrichedSessions,
        results,
      });
    }

    if (path === '/api/admin/mata-pelajaran' && method === 'GET') {
      const subjects = await allRows((from, to) =>
        client.from('mata_pelajaran').select('*').order('Mata Pelajaran').order('id').range(from, to)
      );
      return json({ subjects: subjects.map(subjectForClient) });
    }

    if (path === '/api/admin/mata-pelajaran' && method === 'POST') {
      const parsed = subjectSchema.safeParse(await readJson(request));
      if (!parsed.success) return failure(400, 'Data mata pelajaran belum lengkap.');
      const subject = await checked(
        client.from('mata_pelajaran').insert({
          'Mata Pelajaran': parsed.data.subject_name,
          'Nama Guru': parsed.data.teacher_name,
          'Kode MP': parsed.data.code,
          'Nilai KKM': parsed.data.kkm_score,
          Kelas: parsed.data.class_name || null,
        }).select('*').single()
      );
      return json({ ok: true, subject: subjectForClient(subject) });
    }

    const subjectMatch = /^\/api\/admin\/mata-pelajaran\/([^/]+)$/.exec(path);
    if (subjectMatch && method === 'PUT') {
      const subjectId = Number(decodeURIComponent(subjectMatch[1]));
      if (!Number.isInteger(subjectId) || subjectId <= 0) {
        return failure(400, 'ID mata pelajaran tidak valid.');
      }
      const parsed = subjectSchema.safeParse(await readJson(request));
      if (!parsed.success) return failure(400, 'Data mata pelajaran tidak valid.');
      const subject = await checked(
        client.from('mata_pelajaran').update({
          'Mata Pelajaran': parsed.data.subject_name,
          'Nama Guru': parsed.data.teacher_name,
          'Kode MP': parsed.data.code,
          'Nilai KKM': parsed.data.kkm_score,
          Kelas: parsed.data.class_name || null,
        }).eq('id', subjectId).select('*').maybeSingle()
      );
      if (!subject) return failure(404, 'Mata pelajaran tidak ditemukan.');
      return json({ ok: true, subject: subjectForClient(subject) });
    }
    if (subjectMatch && method === 'DELETE') {
      const subjectId = Number(decodeURIComponent(subjectMatch[1]));
      if (!Number.isInteger(subjectId) || subjectId <= 0) {
        return failure(400, 'ID mata pelajaran tidak valid.');
      }
      await checked(client.from('mata_pelajaran').delete().eq('id', subjectId));
      return json({ ok: true });
    }

    if (path === '/api/admin/settings' && method === 'PUT') {
      const schema = z.object({
        school_name: z.string().trim().min(2),
        logo_url: safeImageUrlField.optional(),
        academic_year: z.string().trim().min(4),
        exam_event_name: z.string().trim().min(2),
        new_admin_pin: z.string().trim().min(4).max(20).optional().or(z.literal('')),
      });
      const parsed = schema.safeParse(await readJson(request));
      if (!parsed.success) return failure(400, 'Pengaturan profil satuan pendidikan tidak valid.');
      const updates: Record<string, unknown> = {
        school_name: parsed.data.school_name,
        academic_year: parsed.data.academic_year,
        exam_event_name: parsed.data.exam_event_name,
        updated_at: new Date().toISOString(),
      };
      if (typeof parsed.data.logo_url === 'string') updates.logo_url = parsed.data.logo_url;
      if (parsed.data.new_admin_pin) {
        updates.admin_pin_hash = await hashAdminPin(parsed.data.new_admin_pin, env);
      }
      const institution = await checked(
        client.from('institution_settings').update(updates).eq('id', INSTITUTION_ID).select('*').single()
      );
      return json({ ok: true, institution: publicInstitution(institution) });
    }

    if (path === '/api/admin/upload' && method === 'POST') {
      const body = await readJson(request);
      if (typeof body?.dataUrl !== 'string' || !body.dataUrl.startsWith('data:image/')) {
        return failure(400, 'File gambar tidak valid.');
      }
      try {
        const imageUrl = await uploadImage(client, String(body.filename || 'asset'), body.dataUrl);
        return json({ ok: true, url: imageUrl });
      } catch (error) {
        if (
          error instanceof Error &&
          (error.message.startsWith('Format gambar') ||
            error.message.startsWith('Ukuran gambar') ||
            error.message.startsWith('Isi file'))
        ) {
          return failure(400, error.message);
        }
        throw error;
      }
    }

    if (path === '/api/admin/participants' && method === 'POST') {
      const parsed = participantSchema.safeParse(await readJson(request));
      if (!parsed.success) return failure(400, 'Data peserta tidak lengkap.');
      let birthDate = '';
      if (parsed.data.birth_date) {
        birthDate = normalizeBirthDateToDDMMYYYY(parsed.data.birth_date) || '';
        if (!birthDate) return failure(400, 'Format Tanggal Lahir tidak valid. Gunakan format dd/mm/yyyy (contoh: 14/05/2011).');
      }
      const participant = await checked(
        client
          .from('participants')
          .insert({ ...parsed.data, birth_date: ddmmyyyyToIsoDate(birthDate) })
          .select('*')
          .single()
      );
      return json({ ok: true, participant: participantForClient(participant) });
    }

    const participantMatch = /^\/api\/admin\/participants\/([^/]+)$/.exec(path);
    if (participantMatch && method === 'PUT') {
      const parsed = participantSchema.safeParse(await readJson(request));
      if (!parsed.success) return failure(400, 'Data peserta tidak valid.');
      let birthDate = '';
      if (parsed.data.birth_date) {
        birthDate = normalizeBirthDateToDDMMYYYY(parsed.data.birth_date) || '';
        if (!birthDate) return failure(400, 'Format Tanggal Lahir tidak valid. Gunakan format dd/mm/yyyy (contoh: 14/05/2011).');
      }
      const participant = await checked(
        client
          .from('participants')
          .update({ ...parsed.data, birth_date: ddmmyyyyToIsoDate(birthDate) })
          .eq('id', decodeURIComponent(participantMatch[1]))
          .select('*')
          .maybeSingle()
      );
      if (!participant) return failure(404, 'Peserta tidak ditemukan.');
      return json({ ok: true, participant: participantForClient(participant) });
    }
    if (participantMatch && method === 'DELETE') {
      await checked(client.from('participants').delete().eq('id', decodeURIComponent(participantMatch[1])));
      return json({ ok: true });
    }

    if (path === '/api/admin/participants/bulk' && method === 'POST') {
      const schema = z.object({
        participants: z.array(z.object({
          exam_number: z.string().trim().min(1),
          full_name: z.string().trim().min(1),
          class_name: z.string().trim().default('Umum'),
          birth_place: z.string().trim().optional().default(''),
          birth_date: z.string().trim().optional().default(''),
        })),
      });
      const parsed = schema.safeParse(await readJson(request));
      if (!parsed.success) return failure(400, 'Format daftar peserta impor tidak valid.');
      const normalizedItems = [];
      for (const participant of parsed.data.participants) {
        let birthDate = '';
        if (participant.birth_date) {
          birthDate = normalizeBirthDateToDDMMYYYY(participant.birth_date) || '';
          if (!birthDate) {
            return failure(400, `Tanggal Lahir "${participant.birth_date}" untuk ${participant.full_name} harus berformat dd/mm/yyyy.`);
          }
        }
        normalizedItems.push({
          ...participant,
          birth_date: ddmmyyyyToIsoDate(birthDate),
        });
      }
      const existing = await allRows((from, to) =>
        client.from('participants').select('exam_number').order('id').range(from, to)
      );
      const knownNumbers = new Set(existing.map((participant: any) => participant.exam_number.toLowerCase()));
      const toInsert: Record<string, unknown>[] = [];
      let skipped = 0;
      for (const participant of normalizedItems) {
        const number = participant.exam_number.toLowerCase();
        if (knownNumbers.has(number)) {
          skipped++;
          continue;
        }
        knownNumbers.add(number);
        toInsert.push({
          ...participant,
          is_active: true,
        });
      }
      const chunkSize = 200;
      for (let i = 0; i < toInsert.length; i += chunkSize) {
        await checked(client.from('participants').insert(toInsert.slice(i, i + chunkSize)));
      }
      return json({ ok: true, added: toInsert.length, skipped });
    }

    if (path === '/api/admin/exams' && method === 'POST') {
      const parsed = examSchema.safeParse(await readJson(request));
      if (!parsed.success) {
        return failure(400, parsed.error.issues[0]?.message || 'Data jadwal ujian tidak valid.');
      }
      const now = new Date().toISOString();
      const openTime = normalizeTimeHHMM(parsed.data.open_time) || null;
      const closeTime = normalizeTimeHHMM(parsed.data.close_time) || null;
      const showScore = parsed.data.show_score_to_student !== false;
      const sessionNumber = normalizeExamSessionNumber(parsed.data.session_number);
      const [institution, existingSessionExamsRes] = await Promise.all([
        getInstitution(client),
        client
          .from('exams')
          .select('id, exam_token, token_updated_at, is_active, session_number')
          .eq('session_number', sessionNumber),
      ]);
      const existingSessionExams =
        existingSessionExamsRes.error &&
        isMissingMigrationColumnError(existingSessionExamsRes.error, ['session_number'])
          ? []
          : ((existingSessionExamsRes.data || []) as Exam[]);
      const resolvedSessionToken = await resolveSessionToken(
        client,
        sessionNumber,
        institution,
        existingSessionExams,
        { autoInitialize: true }
      );
      const insertPayload = {
        ...parsed.data,
        mata_pelajaran_id: parsed.data.mata_pelajaran_id || null,
        open_time: openTime,
        close_time: closeTime,
        tz_offset_minutes: parsed.data.tz_offset_minutes ?? 420,
        show_score_to_student: showScore,
        session_number: sessionNumber,
        exam_token: resolvedSessionToken.token,
        token_updated_at: resolvedSessionToken.updated_at || now,
      };
      const insertRes = await client.from('exams').insert(insertPayload).select('*').single();
      let exam = insertRes.data;
      if (insertRes.error) {
        if (
          isMissingMigrationColumnError(insertRes.error, [
            'session_number',
            'open_time',
            'close_time',
            'tz_offset_minutes',
            'show_score_to_student',
          ])
        ) {
          const usesNewFeature =
            sessionNumber === 2 || Boolean(openTime) || Boolean(closeTime) || !showScore;
          if (usesNewFeature) {
            return failure(
              400,
              'Kolom jadwal baru belum tersedia di database. Jalankan migrasi supabase/migrations/20261125_exam_sessions_number.sql dan supabase/migrations/20261125_exam_proctor_controls.sql di Supabase SQL Editor.'
            );
          }
          const {
            session_number: _s,
            open_time: _o,
            close_time: _c,
            tz_offset_minutes: _t,
            show_score_to_student: _sh,
            ...legacyPayload
          } = insertPayload;
          exam = await checked(client.from('exams').insert(legacyPayload).select('*').single());
        } else {
          throw insertRes.error;
        }
      }
      return json({
        ok: true,
        exam: normalizeExamMetadata(exam),
      });
    }

    const sessionTokenMatch = /^\/api\/admin\/session-tokens\/(1|2)\/regenerate$/.exec(path);
    if (sessionTokenMatch && method === 'POST') {
      const sessionNumber = normalizeExamSessionNumber(sessionTokenMatch[1]);
      const nextToken = newExamToken();
      const now = new Date().toISOString();
      await persistSessionToken(client, sessionNumber, nextToken, now);
      return json({
        ok: true,
        session_token: {
          session_number: sessionNumber,
          token: nextToken,
          updated_at: now,
        } satisfies Pick<SessionTokenInfo, 'session_number' | 'token' | 'updated_at'>,
      });
    }

    const examMatch = /^\/api\/admin\/exams\/([^/]+)(?:\/(regenerate-token|extend-time))?$/.exec(path);
    if (examMatch && method === 'PUT' && !examMatch[2]) {
      const parsed = examSchema.safeParse(await readJson(request));
      if (!parsed.success) {
        return failure(400, parsed.error.issues[0]?.message || 'Data jadwal ujian tidak valid.');
      }
      const id = decodeURIComponent(examMatch[1]);
      const [old, institution] = await Promise.all([
        checked(client.from('exams').select('*').eq('id', id).maybeSingle()),
        getInstitution(client),
      ]);
      if (!old) return failure(404, 'Ujian tidak ditemukan.');
      const nextSessionNumber = normalizeExamSessionNumber(parsed.data.session_number);
      const nextOpenTime = normalizeTimeHHMM(parsed.data.open_time) || null;
      const nextCloseTime = normalizeTimeHHMM(parsed.data.close_time) || null;
      const nextShowScore = parsed.data.show_score_to_student !== false;
      const sessionExamsRes = await client
        .from('exams')
        .select('id, exam_token, token_updated_at, is_active, session_number')
        .eq('session_number', nextSessionNumber);
      const sessionExams =
        sessionExamsRes.error &&
        isMissingMigrationColumnError(sessionExamsRes.error, ['session_number'])
          ? [old]
          : ((sessionExamsRes.data || [old]) as Exam[]);
      const resolvedSessionToken = await resolveSessionToken(
        client,
        nextSessionNumber,
        institution,
        sessionExams,
        { autoInitialize: parsed.data.is_active }
      );
      const updates = {
        ...parsed.data,
        mata_pelajaran_id: parsed.data.mata_pelajaran_id || null,
        open_time: nextOpenTime,
        close_time: nextCloseTime,
        tz_offset_minutes: parsed.data.tz_offset_minutes ?? 420,
        show_score_to_student: nextShowScore,
        session_number: nextSessionNumber,
        ...(resolvedSessionToken.token
          ? {
              exam_token: resolvedSessionToken.token,
              token_updated_at: resolvedSessionToken.updated_at || new Date().toISOString(),
            }
          : {}),
      };
      const updateRes = await client.from('exams').update(updates).eq('id', id).select('*').single();
      let exam = updateRes.data;
      if (updateRes.error) {
        if (
          isMissingMigrationColumnError(updateRes.error, [
            'session_number',
            'open_time',
            'close_time',
            'tz_offset_minutes',
            'show_score_to_student',
          ])
        ) {
          const usesNewFeature =
            nextSessionNumber === 2 || Boolean(nextOpenTime) || Boolean(nextCloseTime) || !nextShowScore;
          if (usesNewFeature) {
            return failure(
              400,
              'Kolom jadwal baru belum tersedia di database. Jalankan migrasi supabase/migrations/20261125_exam_sessions_number.sql dan supabase/migrations/20261125_exam_proctor_controls.sql di Supabase SQL Editor.'
            );
          }
          const {
            session_number: _s,
            open_time: _o,
            close_time: _c,
            tz_offset_minutes: _t,
            show_score_to_student: _sh,
            ...legacyUpdates
          } = updates;
          exam = await checked(client.from('exams').update(legacyUpdates).eq('id', id).select('*').single());
        } else {
          throw updateRes.error;
        }
      }
      return json({
        ok: true,
        exam: normalizeExamMetadata(exam),
      });
    }
    if (examMatch && method === 'POST' && examMatch[2] === 'regenerate-token') {
      const id = decodeURIComponent(examMatch[1]);
      const existing = await checked(client.from('exams').select('*').eq('id', id).maybeSingle());
      if (!existing) return failure(404, 'Ujian tidak ditemukan.');
      const sessionNumber = normalizeExamSessionNumber(existing.session_number);
      const nextToken = newExamToken();
      const now = new Date().toISOString();
      await persistSessionToken(client, sessionNumber, nextToken, now);
      return json({
        ok: true,
        exam: normalizeExamMetadata({ ...existing, exam_token: nextToken, token_updated_at: now }),
      });
    }
    if (examMatch && method === 'POST' && examMatch[2] === 'extend-time') {
      const schema = z.object({
        add_minutes: z.number().int().min(1, 'Minimal tambahan 1 menit.').max(180, 'Maksimal tambahan 180 menit.'),
      });
      const parsed = schema.safeParse(await readJson(request));
      if (!parsed.success) {
        return failure(400, parsed.error.issues[0]?.message || 'Jumlah tambahan waktu tidak valid.');
      }
      const examId = decodeURIComponent(examMatch[1]);
      if (!z.string().uuid().safeParse(examId).success) {
        return failure(400, 'ID jadwal ujian tidak valid.');
      }
      const rpcRes = await client.rpc('extend_exam_sessions_time', {
        p_exam_id: examId,
        p_add_minutes: parsed.data.add_minutes,
      });
      if (rpcRes.error) {
        if (rpcRes.error.code === 'PGRST202' || rpcRes.error.code === '42883') {
          return failure(
            400,
            'Fitur tambah waktu belum aktif di database. Jalankan migrasi supabase/migrations/20261125_exam_proctor_controls.sql di Supabase SQL Editor.'
          );
        }
        const msg = String(rpcRes.error.message || '');
        if (/tidak ditemukan/i.test(msg)) return failure(404, msg);
        if (/tambahan waktu/i.test(msg)) return failure(400, msg);
        throw rpcRes.error;
      }
      const payload = (rpcRes.data || {}) as { updated_count?: number };
      return json({
        ok: true,
        exam_id: examId,
        added_minutes: parsed.data.add_minutes,
        updated_count: Number(payload.updated_count ?? 0),
      });
    }
    if (examMatch && method === 'DELETE' && !examMatch[2]) {
      await checked(client.from('exams').delete().eq('id', decodeURIComponent(examMatch[1])));
      return json({ ok: true });
    }

    if (path === '/api/admin/questions' && method === 'GET') {
      const examId = url.searchParams.get('exam_id');
      const subjectIdRaw = url.searchParams.get('subject_id');
      let parsedSubjectId: number | null = null;
      if (subjectIdRaw !== null && subjectIdRaw !== '') {
        parsedSubjectId = Number(subjectIdRaw);
        if (!Number.isInteger(parsedSubjectId) || parsedSubjectId <= 0) {
          return failure(400, 'Parameter subject_id tidak valid.');
        }
      }
      return json({
        questions: await allRows((from, to) => {
          let query = client.from('questions').select('*').order('question_number').order('id');
          if (parsedSubjectId !== null) query = query.eq('mata_pelajaran_id', parsedSubjectId);
          else if (examId) query = query.eq('exam_id', examId);
          return query.range(from, to);
        }),
      });
    }
    if (path === '/api/admin/questions' && method === 'POST') {
      const parsed = questionSchema.safeParse(await readJson(request));
      if (!parsed.success) {
        return failure(
          400,
          parsed.error.issues[0]?.message || 'Data soal belum lengkap. Periksa pertanyaan dan opsi jawaban.'
        );
      }
      const normalized = normalizeQuestionPayload(parsed.data);
      const insertRes = await client.from('questions').insert(normalized).select('*').single();
      let question = insertRes.data;
      if (insertRes.error) {
        if (
          isMissingMigrationColumnError(insertRes.error, ['question_type', 'essay_reference_answer'])
        ) {
          if (normalized.question_type === 'essay') {
            return failure(
              400,
              'Fitur soal essay belum aktif di database. Jalankan migrasi supabase/migrations/20261126_essay_questions.sql di Supabase SQL Editor.'
            );
          }
          const {
            question_type: _qt,
            essay_reference_answer: _ref,
            ...legacyQuestion
          } = normalized;
          question = await checked(client.from('questions').insert(legacyQuestion).select('*').single());
        } else {
          throw insertRes.error;
        }
      }
      return json({ ok: true, question });
    }
    const questionMatch = /^\/api\/admin\/questions\/([^/]+)$/.exec(path);
    if (questionMatch && method === 'PUT') {
      const parsed = questionSchema.safeParse(await readJson(request));
      if (!parsed.success) {
        return failure(400, parsed.error.issues[0]?.message || 'Data soal tidak valid.');
      }
      const id = decodeURIComponent(questionMatch[1]);
      const normalized = normalizeQuestionPayload(parsed.data);
      const updateRes = await client.from('questions').update(normalized).eq('id', id).select('*').maybeSingle();
      let question = updateRes.data;
      if (updateRes.error) {
        if (
          isMissingMigrationColumnError(updateRes.error, ['question_type', 'essay_reference_answer'])
        ) {
          if (normalized.question_type === 'essay') {
            return failure(
              400,
              'Fitur soal essay belum aktif di database. Jalankan migrasi supabase/migrations/20261126_essay_questions.sql di Supabase SQL Editor.'
            );
          }
          const {
            question_type: _qt,
            essay_reference_answer: _ref,
            ...legacyQuestion
          } = normalized;
          question = await checked(
            client.from('questions').update(legacyQuestion).eq('id', id).select('*').maybeSingle()
          );
        } else {
          throw updateRes.error;
        }
      }
      if (!question) return failure(404, 'Soal tidak ditemukan.');
      return json({ ok: true, question });
    }
    if (questionMatch && method === 'DELETE') {
      await checked(client.from('questions').delete().eq('id', decodeURIComponent(questionMatch[1])));
      return json({ ok: true });
    }

    if (path === '/api/admin/questions/bulk' && method === 'POST') {
      const importedQuestion = z
        .object({
          question_number: z.number().int().min(1),
          question_type: z.enum(['multiple_choice', 'essay']).optional().default('multiple_choice'),
          question_text: z.string().trim().default(''),
          image_url: z.string().optional().default(''),
          option_a: z.string().trim().default(''),
          option_b: z.string().trim().default(''),
          option_c: z.string().trim().default(''),
          option_d: z.string().trim().default(''),
          option_a_image: z.string().optional().default(''),
          option_b_image: z.string().optional().default(''),
          option_c_image: z.string().optional().default(''),
          option_d_image: z.string().optional().default(''),
          correct_answer: z.enum(['A', 'B', 'C', 'D']).nullable().optional(),
          essay_reference_answer: z.string().trim().max(5000).optional().default(''),
          score_weight: z.number().min(0.5).max(100).default(1),
        })
        .superRefine((question, ctx) => {
          if (!question.question_text && !question.image_url) {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              message: 'Kolom Pertanyaan dan Gambar Soal keduanya kosong.',
            });
          }
          if (question.question_type !== 'essay') {
            const hasAllOptions =
              Boolean(question.option_a || question.option_a_image) &&
              Boolean(question.option_b || question.option_b_image) &&
              Boolean(question.option_c || question.option_c_image) &&
              Boolean(question.option_d || question.option_d_image);
            if (!hasAllOptions) {
              ctx.addIssue({
                code: z.ZodIssueCode.custom,
                message: 'Setiap opsi A-D wajib memiliki teks atau gambar.',
              });
            }
            if (!question.correct_answer || !['A', 'B', 'C', 'D'].includes(question.correct_answer)) {
              ctx.addIssue({
                code: z.ZodIssueCode.custom,
                message: 'Kunci jawaban pilihan ganda harus A, B, C, atau D.',
              });
            }
          }
        });
      const schema = z.object({
        mata_pelajaran_id: z.number().int().positive(),
        mode: z.enum(['append', 'replace']).default('append'),
        questions: z.array(importedQuestion).min(1, 'Minimal harus terdapat 1 soal valid untuk diimpor.'),
      });
      const parsed = schema.safeParse(await readJson(request));
      if (!parsed.success) return failure(400, parsed.error.issues[0]?.message || 'Format impor soal Excel tidak valid.');
      const subject = await checked(client.from('mata_pelajaran').select('id').eq('id', parsed.data.mata_pelajaran_id).maybeSingle());
      if (!subject) return failure(404, 'Mata pelajaran tidak ditemukan.');

      const prepared = [];
      let hasEssay = false;
      try {
        for (let index = 0; index < parsed.data.questions.length; index++) {
          const question = parsed.data.questions[index];
          const isEssay = question.question_type === 'essay';
          if (isEssay) hasEssay = true;
          prepared.push({
            question_number: question.question_number,
            question_type: isEssay ? 'essay' : 'multiple_choice',
            question_text: question.question_text,
            image_url: await uploadImage(client, `excel-q${index + 1}`, question.image_url),
            option_a: isEssay ? '' : question.option_a,
            option_b: isEssay ? '' : question.option_b,
            option_c: isEssay ? '' : question.option_c,
            option_d: isEssay ? '' : question.option_d,
            option_a_image: isEssay ? '' : await uploadImage(client, `excel-q${index + 1}-a`, question.option_a_image),
            option_b_image: isEssay ? '' : await uploadImage(client, `excel-q${index + 1}-b`, question.option_b_image),
            option_c_image: isEssay ? '' : await uploadImage(client, `excel-q${index + 1}-c`, question.option_c_image),
            option_d_image: isEssay ? '' : await uploadImage(client, `excel-q${index + 1}-d`, question.option_d_image),
            correct_answer: isEssay ? null : question.correct_answer,
            essay_reference_answer: isEssay ? question.essay_reference_answer : '',
            score_weight: question.score_weight,
          });
        }
      } catch (error) {
        if (
          error instanceof Error &&
          (error.message.startsWith('Format gambar') ||
            error.message.startsWith('Ukuran gambar') ||
            error.message.startsWith('Isi file'))
        ) return failure(400, error.message);
        throw error;
      }
      const rpcResult = await client.rpc('import_subject_questions_bulk', {
        p_mata_pelajaran_id: parsed.data.mata_pelajaran_id,
        p_mode: parsed.data.mode,
        p_questions: prepared,
      });
      if (!rpcResult.error && Array.isArray(rpcResult.data) && rpcResult.data[0]) {
        return json({
          ok: true,
          added: Number(rpcResult.data[0].inserted_count ?? prepared.length),
          totalForSubject: Number(rpcResult.data[0].total_for_subject ?? prepared.length),
        });
      }
      if (rpcResult.error) {
        if (
          hasEssay &&
          (rpcResult.error.code === '23502' ||
            rpcResult.error.code === '23514' ||
            isMissingMigrationColumnError(rpcResult.error, ['question_type', 'essay_reference_answer']))
        ) {
          return failure(
            400,
            'Impor soal essay membutuhkan migrasi database terbaru. Jalankan supabase/migrations/20261126_essay_questions.sql di Supabase SQL Editor.'
          );
        }
        if (rpcResult.error.code !== 'PGRST202' && rpcResult.error.code !== '42883') {
          throw rpcResult.error;
        }
      }

      if (parsed.data.mode === 'replace') {
        await checked(client.from('questions').delete().eq('mata_pelajaran_id', parsed.data.mata_pelajaran_id));
      }
      const existing = await checked(
        client.from('questions').select('question_number').eq('mata_pelajaran_id', parsed.data.mata_pelajaran_id).order('question_number', { ascending: false }).limit(1)
      );
      let nextNumber = parsed.data.mode === 'replace' ? 1 : Number(existing?.[0]?.question_number || 0) + 1;
      const rows = prepared.map((question: any) => ({
        ...question,
        exam_id: null,
        mata_pelajaran_id: parsed.data.mata_pelajaran_id,
        question_number: nextNumber++,
      }));
      const insertFallback = await client.from('questions').insert(rows);
      if (insertFallback.error) {
        if (
          isMissingMigrationColumnError(insertFallback.error, ['question_type', 'essay_reference_answer'])
        ) {
          if (hasEssay) {
            return failure(
              400,
              'Impor soal essay membutuhkan migrasi database terbaru. Jalankan supabase/migrations/20261126_essay_questions.sql di Supabase SQL Editor.'
            );
          }
          const legacyRows = rows.map(({ question_type: _qt, essay_reference_answer: _ref, ...rest }) => rest);
          await checked(client.from('questions').insert(legacyRows));
        } else {
          throw insertFallback.error;
        }
      }
      const totalQuery = await client
        .from('questions')
        .select('id', { count: 'exact', head: true })
        .eq('mata_pelajaran_id', parsed.data.mata_pelajaran_id);
      if (totalQuery.error) throw totalQuery.error;
      return json({ ok: true, added: rows.length, totalForSubject: totalQuery.count ?? 0 });
    }

    const adminSessionMatch =
      /^\/api\/admin\/sessions\/([^/]+)\/(force-submit|extend-time|essays|grade-essays)$/.exec(path);
    if (adminSessionMatch && method === 'GET' && adminSessionMatch[2] === 'essays') {
      const sessionId = decodeURIComponent(adminSessionMatch[1]);
      if (!z.string().uuid().safeParse(sessionId).success) {
        return failure(400, 'ID sesi ujian tidak valid.');
      }
      const [session, result, institution] = await Promise.all([
        checked(client.from('exam_sessions').select('*').eq('id', sessionId).maybeSingle()),
        checked(client.from('exam_results').select('*').eq('session_id', sessionId).maybeSingle()),
        getInstitution(client),
      ]);
      if (!session) return failure(404, 'Sesi ujian tidak ditemukan.');
      if (!session.is_completed || !result) {
        return failure(400, 'Sesi ujian belum selesai sehingga jawaban essay belum dapat dikoreksi.');
      }
      const [exam, participant] = await Promise.all([
        checked(client.from('exams').select('*').eq('id', session.exam_id).maybeSingle()),
        checked(client.from('participants').select('*').eq('id', session.participant_id).maybeSingle()),
      ]);
      if (!exam) return failure(404, 'Jadwal ujian tidak ditemukan.');
      if (!participant) return failure(404, 'Data peserta tidak ditemukan.');

      const [allExamQuestions, sessionAnswers, effectiveKkm] = await Promise.all([
        allRows((from, to) => {
          let query = client.from('questions').select('*').order('question_number').order('id');
          query = exam.mata_pelajaran_id
            ? query.eq('mata_pelajaran_id', exam.mata_pelajaran_id)
            : query.eq('exam_id', exam.id);
          return query.range(from, to);
        }),
        allRows((from, to) =>
          client
            .from('student_answers')
            .select('question_id, selected_option, answer_text, essay_score, essay_feedback, graded_at')
            .eq('session_id', sessionId)
            .order('id')
            .range(from, to)
        ).catch((err: any) => {
          if (isMissingMigrationColumnError(err, ['answer_text', 'essay_score', 'essay_feedback', 'graded_at'])) {
            throw new ApiHttpError(
              failure(
                400,
                'Kolom koreksi essay belum tersedia di database. Jalankan supabase/migrations/20261126_essay_questions.sql di Supabase SQL Editor.'
              )
            );
          }
          throw err;
        }),
        resolveExamKkm(client, exam, institution.kkm_score),
      ]);

      const answerByQId = new Map<string, any>(
        sessionAnswers.map((ans: any) => [ans.question_id, ans])
      );

      let totalWeight = 0;
      let mcEarnedWeight = 0;
      const items = [];
      for (const q of allExamQuestions as Question[]) {
        const weight = Number(q.score_weight) > 0 ? Number(q.score_weight) : 1;
        totalWeight += weight;
        const ans = answerByQId.get(q.id);
        if (q.question_type === 'essay') {
          items.push({
            question_id: q.id,
            question_number: q.question_number,
            question_text: q.question_text || '',
            image_url: q.image_url || '',
            score_weight: weight,
            essay_reference_answer: q.essay_reference_answer || '',
            answer_text: typeof ans?.answer_text === 'string' ? ans.answer_text : '',
            essay_score:
              ans?.essay_score !== null && ans?.essay_score !== undefined
                ? Number(ans.essay_score)
                : null,
            essay_feedback: typeof ans?.essay_feedback === 'string' ? ans.essay_feedback : '',
            graded_at: ans?.graded_at ?? null,
          });
        } else if (ans?.selected_option && ans.selected_option === q.correct_answer) {
          mcEarnedWeight += weight;
        }
      }

      return json({
        session_id: sessionId,
        exam: {
          id: exam.id,
          title: exam.title,
          subject_name: exam.subject_name,
          class_name: exam.class_name,
        },
        participant: {
          id: participant.id,
          exam_number: participant.exam_number,
          full_name: participant.full_name,
          class_name: participant.class_name,
        },
        result,
        kkm_score: effectiveKkm,
        mc_earned_weight: Math.round(mcEarnedWeight * 100) / 100,
        total_weight: Math.round(totalWeight * 100) / 100,
        items,
      });
    }

    if (adminSessionMatch && method === 'POST' && adminSessionMatch[2] === 'grade-essays') {
      const sessionId = decodeURIComponent(adminSessionMatch[1]);
      if (!z.string().uuid().safeParse(sessionId).success) {
        return failure(400, 'ID sesi ujian tidak valid.');
      }
      const schema = z.object({
        grades: z
          .array(
            z.object({
              question_id: z.string().uuid('ID soal tidak valid.'),
              essay_score: z.number().min(0, 'Skor essay minimal 0.').max(100, 'Skor essay maksimal 100.'),
              essay_feedback: z.string().trim().max(2000).optional().default(''),
            })
          )
          .min(1, 'Minimal 1 nilai essay harus diisi.')
          .max(200),
      });
      const parsed = schema.safeParse(await readJson(request));
      if (!parsed.success) {
        return failure(400, parsed.error.issues[0]?.message || 'Format nilai koreksi essay tidak valid.');
      }
      const rpcRes = await client.rpc('grade_session_essays', {
        p_session_id: sessionId,
        p_grades: parsed.data.grades,
      });
      if (rpcRes.error) {
        if (rpcRes.error.code === 'PGRST202' || rpcRes.error.code === '42883') {
          return failure(
            400,
            'Fungsi koreksi essay belum aktif di database. Jalankan supabase/migrations/20261126_essay_questions.sql di Supabase SQL Editor.'
          );
        }
        const msg = String(rpcRes.error.message || '');
        if (/tidak ditemukan/i.test(msg)) return failure(404, msg);
        if (/belum selesai|melebihi bobot|bukan bertipe essay|minimal 0|tidak termasuk/i.test(msg)) {
          return failure(400, msg);
        }
        throw rpcRes.error;
      }
      const payload = (rpcRes.data || {}) as { result?: any; kkm_score?: number };
      return json({
        ok: true,
        result: payload.result,
        kkm_score: payload.kkm_score,
      });
    }

    if (adminSessionMatch && method === 'POST' && adminSessionMatch[2] === 'force-submit') {
      const sessionId = decodeURIComponent(adminSessionMatch[1]);
      if (!z.string().uuid().safeParse(sessionId).success) {
        return failure(400, 'ID sesi ujian tidak valid.');
      }
      const finalized = await finishSession(client, sessionId, false);
      if (!finalized) return failure(404, 'Sesi ujian tidak ditemukan.');
      return json({
        ok: true,
        already_completed: Boolean(finalized.already_completed),
        result: finalized.result,
        participant: participantForClient(finalized.participant),
        exam: finalized.exam ? safeExam(finalized.exam) : undefined,
      });
    }

    if (adminSessionMatch && method === 'POST' && adminSessionMatch[2] === 'extend-time') {
      const schema = z.object({
        add_minutes: z.number().int().min(1, 'Minimal tambahan 1 menit.').max(180, 'Maksimal tambahan 180 menit.'),
      });
      const parsed = schema.safeParse(await readJson(request));
      if (!parsed.success) {
        return failure(400, parsed.error.issues[0]?.message || 'Jumlah tambahan waktu tidak valid.');
      }
      const sessionId = decodeURIComponent(adminSessionMatch[1]);
      if (!z.string().uuid().safeParse(sessionId).success) {
        return failure(400, 'ID sesi ujian tidak valid.');
      }
      const rpcRes = await client.rpc('extend_session_time', {
        p_session_id: sessionId,
        p_add_minutes: parsed.data.add_minutes,
      });
      if (rpcRes.error) {
        if (rpcRes.error.code === 'PGRST202' || rpcRes.error.code === '42883') {
          return failure(
            400,
            'Fitur tambah waktu belum aktif di database. Jalankan migrasi supabase/migrations/20261125_exam_proctor_controls.sql di Supabase SQL Editor.'
          );
        }
        const msg = String(rpcRes.error.message || '');
        if (/tidak ditemukan/i.test(msg)) return failure(404, msg);
        if (/sudah selesai|tambahan waktu/i.test(msg)) return failure(400, msg);
        throw rpcRes.error;
      }
      return json({
        ok: true,
        session: rpcRes.data,
      });
    }

    if (path === '/api/admin/reset-participant' && method === 'POST') {
      const schema = z.object({ participant_id: z.string().min(1), exam_id: z.string().min(1) });
      const parsed = schema.safeParse(await readJson(request));
      if (!parsed.success) return failure(400, 'Peserta dan ujian harus dipilih.');
      await checked(
        client.rpc('reset_participant_exam', {
          p_participant_id: parsed.data.participant_id,
          p_exam_id: parsed.data.exam_id,
        })
      );
      return json({ ok: true });
    }

    return failure(404, 'Endpoint tidak ditemukan.');
  } catch (error: any) {
    if (error instanceof ApiHttpError) {
      return error.response;
    }
    if (error instanceof SupabaseConfigError) {
      if (path === '/api/public/bootstrap' && method === 'GET') {
        return json({
          institution: {
            id: INSTITUTION_ID,
            school_name: DEFAULT_SCHOOL_NAME,
            logo_url: '',
            academic_year: DEFAULT_ACADEMIC_YEAR,
            exam_event_name: 'Sistem Ujian Berbasis Komputer',
            kkm_score: 75,
          },
          exams: [],
          supabase_configured: false,
          config_notice: error.message,
        });
      }
      return failure(503, error.message, {
        code: error.code,
        title: 'Konfigurasi Database Belum Siap',
        message: error.message,
      });
    }
    if (error?.code) return databaseError(error);
    if (error instanceof Error && error.message === 'Format JSON tidak valid.') {
      return failure(400, error.message);
    }
    console.error('Pages Function request failed:', error);
    return failure(
      500,
      error instanceof Error ? error.message : 'Terjadi kesalahan server.'
    );
  }
}
