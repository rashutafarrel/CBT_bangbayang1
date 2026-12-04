import type {
  EssayGradingStatus,
  ExamSessionNumber,
  OptionKey,
  Question,
  QuestionType,
  StudentAnswerMap,
  QuestionFilterMode,
} from '../types/cbt';

export function normalizeQuestionType(value: unknown): QuestionType {
  const raw = String(value ?? '').trim().toLowerCase();
  if (
    raw === 'essay' ||
    raw === 'uraian' ||
    raw === 'esai' ||
    raw === 'isian' ||
    raw === 'isian panjang' ||
    raw === 'jawaban singkat'
  ) {
    return 'essay';
  }
  return 'multiple_choice';
}

export function isAnswerEntryFilled(
  entry?: { selected_option?: OptionKey | null; answer_text?: string | null } | null
): boolean {
  if (!entry) return false;
  if (entry.selected_option) return true;
  return typeof entry.answer_text === 'string' && entry.answer_text.trim().length > 0;
}

export function normalizeExamSessionNumber(value: unknown): ExamSessionNumber {
  return Number(value) === 2 ? 2 : 1;
}

export function formatExamSessionLabel(value: unknown): 'Sesi 1' | 'Sesi 2' {
  return normalizeExamSessionNumber(value) === 2 ? 'Sesi 2' : 'Sesi 1';
}

export function sortExamsBySession<
  T extends {
    exam_date?: string;
    session_number?: unknown;
    created_at?: string;
    subject_name?: string;
  },
>(exams: T[]): T[] {
  return [...exams].sort((a, b) => {
    const dateA = a.exam_date || '';
    const dateB = b.exam_date || '';
    if (dateA !== dateB) return dateA.localeCompare(dateB);
    const sessionDiff =
      normalizeExamSessionNumber(a.session_number) - normalizeExamSessionNumber(b.session_number);
    if (sessionDiff !== 0) return sessionDiff;
    const createdA = a.created_at || '';
    const createdB = b.created_at || '';
    if (createdA !== createdB) return createdA.localeCompare(createdB);
    return (a.subject_name || '').localeCompare(b.subject_name || '', 'id');
  });
}

export function filterExamsBySession<T extends { session_number?: unknown }>(
  exams: T[],
  session: ExamSessionNumber | 'all'
): T[] {
  if (session === 'all') return exams;
  return exams.filter((exam) => normalizeExamSessionNumber(exam.session_number) === session);
}

export function normalizeTimeHHMM(value: unknown): string {
  if (typeof value !== 'string') return '';
  const trimmed = value.trim();
  if (!trimmed) return '';
  const match = /^([01]\d|2[0-3]):([0-5]\d)(?::[0-5]\d)?$/.exec(trimmed);
  if (!match) return '';
  return `${match[1]}:${match[2]}`;
}

function parseScheduleTimestampMs(
  examDate: string | undefined,
  hhmm: string,
  tzOffsetMinutes: number
): number | null {
  if (!examDate || !hhmm) return null;
  const dateMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(examDate.trim());
  const timeMatch = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(hhmm.trim());
  if (!dateMatch || !timeMatch) return null;
  const year = Number(dateMatch[1]);
  const month = Number(dateMatch[2]);
  const day = Number(dateMatch[3]);
  const hour = Number(timeMatch[1]);
  const minute = Number(timeMatch[2]);
  const safeOffset = Number.isFinite(tzOffsetMinutes) ? tzOffsetMinutes : 420;
  return Date.UTC(year, month - 1, day, hour, minute, 0, 0) - safeOffset * 60_000;
}

export interface ExamScheduleWindowEvaluation {
  status: 'open' | 'upcoming' | 'closed';
  hasWindow: boolean;
  openTime: string;
  closeTime: string;
  openAtMs: number | null;
  closeAtMs: number | null;
  label: string;
  message: string;
}

export function evaluateExamScheduleWindow(
  exam: {
    exam_date?: string;
    open_time?: string | null;
    close_time?: string | null;
    tz_offset_minutes?: number | null;
  },
  nowMs: number = Date.now()
): ExamScheduleWindowEvaluation {
  const openTime = normalizeTimeHHMM(exam.open_time);
  const closeTime = normalizeTimeHHMM(exam.close_time);
  const tzOffset =
    typeof exam.tz_offset_minutes === 'number' && Number.isFinite(exam.tz_offset_minutes)
      ? exam.tz_offset_minutes
      : 420;

  const openAtMs = openTime ? parseScheduleTimestampMs(exam.exam_date, openTime, tzOffset) : null;
  const closeAtMs = closeTime ? parseScheduleTimestampMs(exam.exam_date, closeTime, tzOffset) : null;
  const hasWindow = openAtMs !== null || closeAtMs !== null;

  if (openAtMs !== null && nowMs < openAtMs) {
    return {
      status: 'upcoming',
      hasWindow,
      openTime,
      closeTime,
      openAtMs,
      closeAtMs,
      label: `Dibuka ${openTime}`,
      message: `Jadwal ujian belum dibuka. Ujian dapat diakses mulai ${exam.exam_date} pukul ${openTime}.`,
    };
  }

  if (closeAtMs !== null && nowMs > closeAtMs) {
    return {
      status: 'closed',
      hasWindow,
      openTime,
      closeTime,
      openAtMs,
      closeAtMs,
      label: `Ditutup ${closeTime}`,
      message: `Jadwal ujian sudah ditutup pada ${exam.exam_date} pukul ${closeTime}.`,
    };
  }

  return {
    status: 'open',
    hasWindow,
    openTime,
    closeTime,
    openAtMs,
    closeAtMs,
    label: hasWindow ? 'Sedang Dibuka' : 'Aktif',
    message: '',
  };
}

export function formatDateYYYYMMDDInOffset(
  nowMs: number = Date.now(),
  tzOffsetMinutes: number = 420
): string {
  const safeOffset = Number.isFinite(tzOffsetMinutes) ? tzOffsetMinutes : 420;
  const shifted = new Date(nowMs + safeOffset * 60_000);
  const year = shifted.getUTCFullYear();
  const month = String(shifted.getUTCMonth() + 1).padStart(2, '0');
  const day = String(shifted.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/**
 * Determines whether an exam should appear in "Jadwal Ujian Aktif Hari Ini" on the student login page.
 * Only exams that are:
 *  1) active (`is_active !== false`)
 *  2) scheduled for TODAY in the exam's timezone (default WIB / UTC+7)
 *  3) NOT already closed (`evaluateExamScheduleWindow.status !== 'closed'`)
 * are shown. Historical past exams, future-date exams, and exams whose close_time has passed are excluded.
 */
export function isExamVisibleOnStudentLogin(
  exam: {
    is_active?: boolean;
    exam_date?: string | null;
    open_time?: string | null;
    close_time?: string | null;
    tz_offset_minutes?: number | null;
  },
  nowMs: number = Date.now()
): boolean {
  if (exam.is_active === false) return false;
  const examDate = typeof exam.exam_date === 'string' ? exam.exam_date.trim() : '';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(examDate)) return false;

  const tzOffset =
    typeof exam.tz_offset_minutes === 'number' && Number.isFinite(exam.tz_offset_minutes)
      ? exam.tz_offset_minutes
      : 420;
  const todayStr = formatDateYYYYMMDDInOffset(nowMs, tzOffset);
  if (examDate !== todayStr) return false;

  const windowEval = evaluateExamScheduleWindow(
    {
      exam_date: examDate,
      open_time: exam.open_time,
      close_time: exam.close_time,
      tz_offset_minutes: tzOffset,
    },
    nowMs
  );
  return windowEval.status !== 'closed';
}

export function filterActiveTodayExams<
  T extends {
    is_active?: boolean;
    exam_date?: string | null;
    open_time?: string | null;
    close_time?: string | null;
    tz_offset_minutes?: number | null;
  },
>(exams: T[], nowMs: number = Date.now()): T[] {
  return exams.filter((exam) => isExamVisibleOnStudentLogin(exam, nowMs));
}

export function formatExamWindowRange(
  openTime?: string | null,
  closeTime?: string | null
): string {
  const open = normalizeTimeHHMM(openTime);
  const close = normalizeTimeHHMM(closeTime);
  if (open && close) return `${open} – ${close}`;
  if (open) return `Mulai ${open}`;
  if (close) return `Tutup ${close}`;
  return '';
}

export function formatRelativeSyncTime(
  isoTimestamp: string | null | undefined,
  nowMs: number = Date.now()
): { label: string; secondsAgo: number | null; isStale: boolean } {
  if (!isoTimestamp) {
    return { label: 'belum sinkron', secondsAgo: null, isStale: false };
  }
  const parsed = Date.parse(isoTimestamp);
  if (!Number.isFinite(parsed)) {
    return { label: 'belum sinkron', secondsAgo: null, isStale: false };
  }
  const secondsAgo = Math.max(0, Math.floor((nowMs - parsed) / 1000));
  const isStale = secondsAgo >= 120;
  if (secondsAgo < 5) {
    return { label: 'baru saja', secondsAgo, isStale: false };
  }
  if (secondsAgo < 60) {
    return { label: `${secondsAgo} dtk lalu`, secondsAgo, isStale: false };
  }
  const minutes = Math.floor(secondsAgo / 60);
  if (minutes < 60) {
    return { label: `${minutes} mnt lalu`, secondsAgo, isStale };
  }
  const hours = Math.floor(minutes / 60);
  return { label: `${hours} jam lalu`, secondsAgo, isStale };
}

export function formatTimeMMSS(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

const TOKEN_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function generateExamToken(length = 6): string {
  let token = '';
  for (let i = 0; i < length; i++) {
    const idx = Math.floor(Math.random() * TOKEN_ALPHABET.length);
    token += TOKEN_ALPHABET[idx];
  }
  return token;
}

export function normalizeExamToken(token: string): string {
  return (token || '').trim().toUpperCase().replace(/\s+/g, '');
}

export interface ScoreCalculationResult {
  total_questions: number;
  total_correct: number;
  total_wrong: number;
  total_empty: number;
  essay_total: number;
  essay_graded: number;
  essay_grading_status: EssayGradingStatus;
  earned_weight: number;
  total_weight: number;
  final_score: number;
  passing_status: 'Lulus' | 'Belum Lulus';
}

export function calculateExamScore(
  questions: Pick<Question, 'id' | 'correct_answer' | 'score_weight' | 'question_type'>[],
  answers: Record<
    string,
    {
      selected_option?: OptionKey | null;
      answer_text?: string | null;
      essay_score?: number | null;
    } | undefined
  >,
  kkmThreshold = 75
): ScoreCalculationResult {
  let total_correct = 0;
  let total_wrong = 0;
  let total_empty = 0;
  let essay_total = 0;
  let essay_graded = 0;
  let earned_weight = 0;
  let total_weight = 0;

  for (const q of questions) {
    const weight = q.score_weight > 0 ? q.score_weight : 1;
    total_weight += weight;
    const entry = answers[q.id];
    const qType = normalizeQuestionType(q.question_type);

    if (qType === 'essay') {
      essay_total += 1;
      const answerText = typeof entry?.answer_text === 'string' ? entry.answer_text.trim() : '';
      if (!answerText) {
        total_empty += 1;
      }
      if (typeof entry?.essay_score === 'number' && Number.isFinite(entry.essay_score)) {
        essay_graded += 1;
        const clampedScore = Math.min(Math.max(entry.essay_score, 0), weight);
        earned_weight += clampedScore;
      }
    } else {
      const ans = entry?.selected_option ?? null;
      if (!ans) {
        total_empty += 1;
      } else if (ans === q.correct_answer) {
        total_correct += 1;
        earned_weight += weight;
      } else {
        total_wrong += 1;
      }
    }
  }

  const essay_grading_status: EssayGradingStatus =
    essay_total === 0 ? 'none' : essay_graded >= essay_total ? 'graded' : 'pending';

  const rawScore = total_weight > 0 ? (earned_weight / total_weight) * 100 : 0;
  const final_score = Math.round(rawScore * 100) / 100;
  const passing_status = final_score >= kkmThreshold ? 'Lulus' : 'Belum Lulus';

  return {
    total_questions: questions.length,
    total_correct,
    total_wrong,
    total_empty,
    essay_total,
    essay_graded,
    essay_grading_status,
    earned_weight,
    total_weight,
    final_score,
    passing_status,
  };
}

function hashSeed(str: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function createMulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return function () {
    let t = (a += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function randomizeQuestionOrder<T extends { id: string; question_number: number }>(
  questions: T[],
  seedString: string,
  randomize: boolean
): T[] {
  const sorted = [...questions].sort((a, b) => a.question_number - b.question_number);
  if (!randomize || sorted.length <= 1) {
    return sorted;
  }
  const rng = createMulberry32(hashSeed(seedString));
  for (let i = sorted.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = sorted[i];
    sorted[i] = sorted[j];
    sorted[j] = tmp;
  }
  return sorted;
}

export function filterQuestionIndices(
  questionIds: string[],
  answers: StudentAnswerMap,
  filter: QuestionFilterMode
): number[] {
  const indices: number[] = [];
  questionIds.forEach((id, idx) => {
    const entry = answers[id];
    const hasAnswer = isAnswerEntryFilled(entry);
    const isDoubtful = Boolean(entry?.is_doubtful);

    if (filter === 'all') {
      indices.push(idx);
    } else if (filter === 'answered' && hasAnswer && !isDoubtful) {
      indices.push(idx);
    } else if (filter === 'unanswered' && !hasAnswer) {
      indices.push(idx);
    } else if (filter === 'doubtful' && isDoubtful) {
      indices.push(idx);
    }
  });
  return indices;
}

export interface ViolationEvaluation {
  isViolation: boolean;
  newCount: number;
  action: 'none' | 'warn' | 'force_submit';
  message: string;
}

export function evaluateAntiCheatViolation(
  currentCount: number,
  awaySeconds: number,
  reason: 'tab_switch' | 'fullscreen_exit' | 'shortcut_blocked',
  maxViolations = 3
): ViolationEvaluation {
  if (reason === 'tab_switch' && awaySeconds < 5) {
    return {
      isViolation: false,
      newCount: currentCount,
      action: 'none',
      message: '',
    };
  }

  const newCount = currentCount + 1;
  if (newCount >= maxViolations) {
    return {
      isViolation: true,
      newCount,
      action: 'force_submit',
      message: `Pelanggaran ke-${newCount} terdeteksi. Sesuai aturan integritas ujian, sesi Anda diakhiri otomatis dengan status Dicurigai Curang.`,
    };
  }

  if (reason === 'tab_switch') {
    const remainingText =
      newCount === 1
        ? 'Jika terjadi lagi hingga batas toleransi (3 kali), maka ujian akan diakhiri otomatis.'
        : 'Peringatan terakhir! Satu pelanggaran lagi akan mengakhiri ujian Anda secara otomatis.';
    return {
      isViolation: true,
      newCount,
      action: 'warn',
      message: `Sistem mendeteksi Anda meninggalkan halaman ujian selama ${Math.round(awaySeconds)} detik. ${remainingText}`,
    };
  }

  if (reason === 'fullscreen_exit') {
    return {
      isViolation: true,
      newCount,
      action: 'warn',
      message: `Mode layar penuh (Fullscreen) dinonaktifkan. Pelanggaran tercatat (${newCount}/${maxViolations}). Harap aktifkan kembali mode layar penuh.`,
    };
  }

  return {
    isViolation: true,
    newCount,
    action: 'warn',
    message: `Aktivitas terlarang terdeteksi. Pelanggaran tercatat (${newCount}/${maxViolations}).`,
  };
}

export function normalizeBirthDateToDDMMYYYY(value: unknown): string | null {
  if (value === null || value === undefined) return null;

  let day = 0;
  let month = 0;
  let year = 0;

  if (typeof value === 'number' && Number.isFinite(value)) {
    // Excel serial date (days since 1899-12-30, accounting for Excel 1900 leap-year bug before serial 60)
    if (value < 1 || value > 2958465) return null;
    const wholeDays = Math.floor(value);
    const epochMs =
      wholeDays < 60 ? Date.UTC(1899, 11, 31) : Date.UTC(1899, 11, 30);
    const dt = new Date(epochMs + wholeDays * 86400000);
    day = dt.getUTCDate();
    month = dt.getUTCMonth() + 1;
    year = dt.getUTCFullYear();
  } else if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return null;
    day = value.getUTCDate();
    month = value.getUTCMonth() + 1;
    year = value.getUTCFullYear();
  } else {
    const raw = String(value).trim();
    if (!raw) return null;

    const dmyMatch = /^(\d{1,2})[\/\-\.](\d{1,2})[\/\-\.](\d{4})$/.exec(raw);
    const ymdMatch = /^(\d{4})[\/\-\.](\d{1,2})[\/\-\.](\d{1,2})$/.exec(raw);

    if (dmyMatch) {
      day = Number(dmyMatch[1]);
      month = Number(dmyMatch[2]);
      year = Number(dmyMatch[3]);
    } else if (ymdMatch) {
      year = Number(ymdMatch[1]);
      month = Number(ymdMatch[2]);
      day = Number(ymdMatch[3]);
    } else {
      return null;
    }
  }

  if (year < 1900 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) {
    return null;
  }

  const check = new Date(Date.UTC(year, month - 1, day));
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    return null;
  }

  return `${String(day).padStart(2, '0')}/${String(month).padStart(2, '0')}/${year}`;
}

export function formatBirthInfo(birthPlace?: string, birthDate?: string): string {
  const place = (birthPlace || '').trim();
  const date = (birthDate || '').trim();
  if (place && date) return `${place}, ${date}`;
  if (place) return place;
  if (date) return date;
  return '-';
}

export function ddmmyyyyToIsoDate(value?: string | null): string | null {
  const normalized = normalizeBirthDateToDDMMYYYY(value);
  if (!normalized) return null;
  const [dd, mm, yyyy] = normalized.split('/');
  return `${yyyy}-${mm}-${dd}`;
}

export function isoDateToDDMMYYYY(value?: string | Date | null): string {
  if (!value) return '';
  if (value instanceof Date) {
    return normalizeBirthDateToDDMMYYYY(value) || '';
  }
  const str = String(value).trim();
  if (!str) return '';
  const datePart = str.includes('T') ? str.slice(0, 10) : str;
  return normalizeBirthDateToDDMMYYYY(datePart) || '';
}

export interface ParsedParticipantRow {
  exam_number: string;
  full_name: string;
  class_name: string;
  birth_place: string;
  birth_date: string;
}

export interface ParticipantImportParseResult {
  valid: ParsedParticipantRow[];
  errors: { rowNumber: number; reason: string }[];
  skippedDuplicates: number;
}

export function parseParticipantImportRows(
  rows: Record<string, unknown>[]
): ParticipantImportParseResult {
  const valid: ParsedParticipantRow[] = [];
  const errors: { rowNumber: number; reason: string }[] = [];
  const seen = new Set<string>();
  let skippedDuplicates = 0;

  rows.forEach((row, index) => {
    const excelRowNum = index + 2;
    const normalizedStr: Record<string, string> = Object.create(null);
    const normalizedRaw: Record<string, unknown> = Object.create(null);

    for (const [k, v] of Object.entries(row)) {
      const key = k.trim().toLowerCase();
      if (!key || key === '__proto__' || key === 'constructor' || key === 'prototype') continue;
      normalizedRaw[key] = v;
      normalizedStr[key] = String(v ?? '').trim();
    }

    const examNumber =
      normalizedStr['nomor peserta'] ||
      normalizedStr['no peserta'] ||
      normalizedStr['no. peserta'] ||
      normalizedStr['no_peserta'] ||
      normalizedStr['exam_number'] ||
      normalizedStr['nisn'] ||
      '';
    const fullName =
      normalizedStr['nama peserta'] ||
      normalizedStr['nama lengkap peserta'] ||
      normalizedStr['nama lengkap'] ||
      normalizedStr['nama'] ||
      normalizedStr['full_name'] ||
      '';
    const className =
      normalizedStr['kelas'] ||
      normalizedStr['kelas / rombel'] ||
      normalizedStr['kelas / id'] ||
      normalizedStr['class'] ||
      normalizedStr['class_name'] ||
      normalizedStr['rombel'] ||
      'Umum';

    let birthPlace =
      normalizedStr['tempat lahir'] ||
      normalizedStr['tempat_lahir'] ||
      normalizedStr['kota lahir'] ||
      normalizedStr['tmp lahir'] ||
      normalizedStr['birth_place'] ||
      '';

    let rawBirthDate: unknown =
      normalizedRaw['tanggal lahir'] ??
      normalizedRaw['tanggal lahir (dd/mm/yyyy)'] ??
      normalizedRaw['tgl lahir'] ??
      normalizedRaw['tgl. lahir'] ??
      normalizedRaw['tanggal_lahir'] ??
      normalizedRaw['birth_date'] ??
      normalizedRaw['dob'] ??
      '';

    // Support combined column fallback (e.g. "Jakarta, 14/05/2011")
    const combinedTTL =
      normalizedStr['tempat & tanggal lahir'] ||
      normalizedStr['tempat, tanggal lahir'] ||
      normalizedStr['tempat tanggal lahir'] ||
      normalizedStr['ttl'] ||
      '';

    if (combinedTTL && (!birthPlace || !String(rawBirthDate ?? '').trim())) {
      const commaIdx = combinedTTL.lastIndexOf(',');
      if (commaIdx > 0) {
        if (!birthPlace) birthPlace = combinedTTL.slice(0, commaIdx).trim();
        if (!String(rawBirthDate ?? '').trim()) rawBirthDate = combinedTTL.slice(commaIdx + 1).trim();
      } else if (!birthPlace) {
        birthPlace = combinedTTL;
      }
    }

    // Skip completely empty rows
    const hasRawDate =
      typeof rawBirthDate === 'number' ||
      rawBirthDate instanceof Date ||
      String(rawBirthDate ?? '').trim() !== '';
    if (!examNumber && !fullName && !birthPlace && !hasRawDate) {
      return;
    }

    if (!examNumber || !fullName) {
      errors.push({
        rowNumber: excelRowNum,
        reason: 'Nomor Peserta dan Nama Peserta wajib diisi.',
      });
      return;
    }

    let formattedBirthDate = '';
    if (hasRawDate) {
      const parsedDate = normalizeBirthDateToDDMMYYYY(rawBirthDate);
      if (!parsedDate) {
        errors.push({
          rowNumber: excelRowNum,
          reason: `Format Tanggal Lahir "${String(rawBirthDate)}" tidak valid. Gunakan format dd/mm/yyyy (contoh: 14/05/2011).`,
        });
        return;
      }
      formattedBirthDate = parsedDate;
    }

    const dedupKey = examNumber.toLowerCase();
    if (seen.has(dedupKey)) {
      skippedDuplicates += 1;
      return;
    }
    seen.add(dedupKey);

    valid.push({
      exam_number: examNumber,
      full_name: fullName,
      class_name: className || 'Umum',
      birth_place: birthPlace,
      birth_date: formattedBirthDate,
    });
  });

  return { valid, errors, skippedDuplicates };
}

export interface ParsedQuestionRow {
  question_number: number;
  question_type: QuestionType;
  question_text: string;
  image_url: string;
  option_a: string;
  option_b: string;
  option_c: string;
  option_d: string;
  option_a_image: string;
  option_b_image: string;
  option_c_image: string;
  option_d_image: string;
  correct_answer: OptionKey | null;
  essay_reference_answer: string;
  score_weight: number;
}

export interface QuestionImportParseResult {
  valid: ParsedQuestionRow[];
  errors: { rowNumber: number; reason: string }[];
}

export function parseQuestionImportRows(rows: Record<string, unknown>[]): QuestionImportParseResult {
  const valid: ParsedQuestionRow[] = [];
  const errors: { rowNumber: number; reason: string }[] = [];

  rows.forEach((row, index) => {
    const excelRowNum = index + 2; // 1-indexed header + 1
    const normalized: Record<string, string> = Object.create(null);
    for (const [k, v] of Object.entries(row)) {
      const key = k.trim().toLowerCase();
      if (!key || key === '__proto__' || key === 'constructor' || key === 'prototype') continue;
      normalized[key] = String(v ?? '').trim();
    }

    const rawType =
      normalized['tipe soal'] ||
      normalized['jenis soal'] ||
      normalized['tipe'] ||
      normalized['jenis'] ||
      normalized['question_type'] ||
      '';
    const questionType = normalizeQuestionType(rawType);

    const questionText =
      normalized['pertanyaan'] ||
      normalized['pertanyaan (katex)'] ||
      normalized['soal'] ||
      normalized['teks soal'] ||
      normalized['wacana'] ||
      normalized['question_text'] ||
      '';

    const imageUrl =
      normalized['gambar soal'] ||
      normalized['url gambar soal'] ||
      normalized['url gambar (opsional)'] ||
      normalized['url gambar'] ||
      normalized['gambar stimulus'] ||
      normalized['gambar'] ||
      normalized['image_url'] ||
      normalized['__embedded_img_pertanyaan'] ||
      normalized['__embedded_img_soal'] ||
      '';

    const optA =
      normalized['opsi a'] || normalized['pilihan a'] || normalized['a'] || normalized['option_a'] || '';
    const optB =
      normalized['opsi b'] || normalized['pilihan b'] || normalized['b'] || normalized['option_b'] || '';
    const optC =
      normalized['opsi c'] || normalized['pilihan c'] || normalized['c'] || normalized['option_c'] || '';
    const optD =
      normalized['opsi d'] || normalized['pilihan d'] || normalized['d'] || normalized['option_d'] || '';

    const optAImg =
      normalized['gambar opsi a'] ||
      normalized['url gambar opsi a'] ||
      normalized['gambar pilihan a'] ||
      normalized['gambar a'] ||
      normalized['opsi a gambar'] ||
      normalized['option_a_image'] ||
      normalized['__embedded_img_opsi a'] ||
      normalized['__embedded_img_pilihan a'] ||
      normalized['__embedded_img_a'] ||
      '';
    const optBImg =
      normalized['gambar opsi b'] ||
      normalized['url gambar opsi b'] ||
      normalized['gambar pilihan b'] ||
      normalized['gambar b'] ||
      normalized['opsi b gambar'] ||
      normalized['option_b_image'] ||
      normalized['__embedded_img_opsi b'] ||
      normalized['__embedded_img_pilihan b'] ||
      normalized['__embedded_img_b'] ||
      '';
    const optCImg =
      normalized['gambar opsi c'] ||
      normalized['url gambar opsi c'] ||
      normalized['gambar pilihan c'] ||
      normalized['gambar c'] ||
      normalized['opsi c gambar'] ||
      normalized['option_c_image'] ||
      normalized['__embedded_img_opsi c'] ||
      normalized['__embedded_img_pilihan c'] ||
      normalized['__embedded_img_c'] ||
      '';
    const optDImg =
      normalized['gambar opsi d'] ||
      normalized['url gambar opsi d'] ||
      normalized['gambar pilihan d'] ||
      normalized['gambar d'] ||
      normalized['opsi d gambar'] ||
      normalized['option_d_image'] ||
      normalized['__embedded_img_opsi d'] ||
      normalized['__embedded_img_pilihan d'] ||
      normalized['__embedded_img_d'] ||
      '';

    const rawRubric =
      normalized['rubrik / kunci essay'] ||
      normalized['rubrik essay'] ||
      normalized['kunci essay'] ||
      normalized['acuan jawaban'] ||
      normalized['rubrik'] ||
      normalized['essay_reference_answer'] ||
      '';

    // Skip completely blank lines
    if (
      !questionText &&
      !imageUrl &&
      !optA &&
      !optB &&
      !optC &&
      !optD &&
      !optAImg &&
      !optBImg &&
      !optCImg &&
      !optDImg &&
      !rawRubric
    ) {
      return;
    }

    if (!questionText && !imageUrl) {
      errors.push({ rowNumber: excelRowNum, reason: 'Kolom Pertanyaan dan Gambar Soal keduanya kosong.' });
      return;
    }

    const rawNum = Number(
      normalized['nomor soal'] ||
        normalized['no soal'] ||
        normalized['nomor'] ||
        normalized['no'] ||
        normalized['question_number'] ||
        ''
    );
    const questionNumber =
      Number.isFinite(rawNum) && rawNum >= 1 ? Math.floor(rawNum) : valid.length + 1;

    const rawWeight = Number(
      normalized['bobot'] ||
        normalized['bobot soal'] ||
        normalized['skor'] ||
        normalized['score_weight'] ||
        '1'
    );
    const scoreWeight = Number.isFinite(rawWeight) && rawWeight >= 0.5 ? rawWeight : 1;

    const rawKeyText =
      normalized['kunci jawaban'] ||
      normalized['kunci'] ||
      normalized['jawaban'] ||
      normalized['correct_answer'] ||
      '';

    if (questionType === 'essay') {
      const essayReferenceAnswer = rawRubric || rawKeyText;
      valid.push({
        question_number: questionNumber,
        question_type: 'essay',
        question_text: questionText,
        image_url: imageUrl,
        option_a: '',
        option_b: '',
        option_c: '',
        option_d: '',
        option_a_image: '',
        option_b_image: '',
        option_c_image: '',
        option_d_image: '',
        correct_answer: null,
        essay_reference_answer: essayReferenceAnswer,
        score_weight: scoreWeight,
      });
      return;
    }

    if (
      (!optA && !optAImg) ||
      (!optB && !optBImg) ||
      (!optC && !optCImg) ||
      (!optD && !optDImg)
    ) {
      errors.push({
        rowNumber: excelRowNum,
        reason: 'Semua opsi jawaban (A–D) wajib diisi teks atau disematkan gambar di cell sampingnya.',
      });
      return;
    }

    const rawKey = rawKeyText.toUpperCase();
    if (!['A', 'B', 'C', 'D'].includes(rawKey)) {
      errors.push({
        rowNumber: excelRowNum,
        reason: `Kunci jawaban "${rawKey || '(kosong)'}" harus berupa huruf A, B, C, atau D.`,
      });
      return;
    }

    valid.push({
      question_number: questionNumber,
      question_type: 'multiple_choice',
      question_text: questionText,
      image_url: imageUrl,
      option_a: optA,
      option_b: optB,
      option_c: optC,
      option_d: optD,
      option_a_image: optAImg,
      option_b_image: optBImg,
      option_c_image: optCImg,
      option_d_image: optDImg,
      correct_answer: rawKey as OptionKey,
      essay_reference_answer: '',
      score_weight: scoreWeight,
    });
  });

  return { valid, errors };
}

