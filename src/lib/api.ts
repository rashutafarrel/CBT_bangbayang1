import type {
  ActiveExamBootstrap,
  Exam,
  ExamResult,
  ExamSession,
  ExamSessionNumber,
  HiddenExamSubmissionReceipt,
  InstitutionSettings,
  OptionKey,
  Participant,
  Question,
  QuestionType,
  SessionEssayReviewData,
  SessionTokenMap,
  StudentAnswerMap,
  StudentDashboardData,
  Subject,
  SubjectQuestionStats,
} from '../types/cbt';

const LOCAL_CACHE_PREFIX = 'madrasah_cbt_session_';
const ADMIN_AUTH_KEY = 'madrasah_cbt_admin_authenticated';

export function getAdminHeaders(): Record<string, string> {
  return { 'Content-Type': 'application/json' };
}

export function saveAdminAuth(): void {
  sessionStorage.setItem(ADMIN_AUTH_KEY, 'true');
}

export function clearAdminAuth(): void {
  sessionStorage.removeItem(ADMIN_AUTH_KEY);
  void fetch('/api/admin/logout', { method: 'POST' }).catch((error) => {
    console.error('Gagal mengakhiri sesi administrator:', error);
  });
}

export function hasAdminAuth(): boolean {
  return sessionStorage.getItem(ADMIN_AUTH_KEY) === 'true';
}

export function saveLocalSessionCache(
  sessionId: string,
  answers: StudentAnswerMap,
  pendingSyncIds: string[]
): void {
  try {
    localStorage.setItem(
      `${LOCAL_CACHE_PREFIX}${sessionId}`,
      JSON.stringify({ answers, pendingSyncIds, savedAt: Date.now() })
    );
  } catch {
    // Ignore storage quota errors
  }
}

export function loadLocalSessionCache(sessionId: string): {
  answers: StudentAnswerMap;
  pendingSyncIds: string[];
} | null {
  try {
    const raw = localStorage.getItem(`${LOCAL_CACHE_PREFIX}${sessionId}`);
    if (!raw) return null;
    return JSON.parse(raw) as { answers: StudentAnswerMap; pendingSyncIds: string[] };
  } catch {
    return null;
  }
}

export function clearLocalSessionCache(sessionId: string): void {
  try {
    localStorage.removeItem(`${LOCAL_CACHE_PREFIX}${sessionId}`);
  } catch {
    // Ignore
  }
}

export async function fetchPublicBootstrap(): Promise<{
  institution: InstitutionSettings;
  exams: Exam[];
}> {
  const res = await fetch('/api/public/bootstrap');
  if (!res.ok) throw new Error('Gagal memuat konfigurasi ujian.');
  return res.json();
}

export async function studentLogin(payload: {
  exam_number: string;
  full_name: string;
  exam_id: string;
}): Promise<StudentDashboardData> {
  const res = await fetch('/api/student/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = await res.json();
  if (!res.ok) {
    const err = new Error(data.message || 'Gagal masuk ujian.') as Error & {
      code?: string;
      title?: string;
    };
    err.code = data.code;
    err.title = data.title;
    throw err;
  }
  return data;
}

export async function startStudentExam(payload: {
  participant_id: string;
  exam_id: string;
  token: string;
  student_ticket: string;
}): Promise<ActiveExamBootstrap> {
  const res = await fetch('/api/student/start-exam', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = await res.json();
  if (!res.ok) {
    const err = new Error(data.message || data.error || 'Token ujian tidak valid.') as Error & {
      code?: string;
      title?: string;
    };
    err.code = data.code;
    err.title = data.title;
    throw err;
  }
  return data;
}

function getStudentSessionHeaders(sessionToken: string): Record<string, string> {
  return {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${sessionToken}`,
  };
}

export interface StudentSyncResponse {
  ok?: boolean;
  synced?: number;
  skipped_stale?: number;
  remaining_seconds?: number;
  server_time?: string;
  updated_at?: string;
}

export async function saveStudentAnswer(
  payload: {
    session_id: string;
    question_id: string;
    selected_option: OptionKey | null;
    answer_text?: string;
    is_doubtful: boolean;
    client_revision?: number;
    remaining_seconds?: number;
  },
  sessionToken: string
): Promise<StudentSyncResponse> {
  const res = await fetch('/api/student/answer', {
    method: 'POST',
    headers: getStudentSessionHeaders(sessionToken),
    body: JSON.stringify(payload),
  });
  let data: StudentSyncResponse & { error?: string; code?: string } = {};
  try {
    data = (await res.json()) as StudentSyncResponse & { error?: string; code?: string };
  } catch {
    // Ignore non-JSON body
  }
  if (!res.ok) {
    const err = new Error(data.error || 'Sinkronisasi gagal') as Error & {
      code?: string;
      status?: number;
    };
    err.code = data.code;
    err.status = res.status;
    throw err;
  }
  return data;
}

export async function syncStudentBatch(
  payload: {
    session_id: string;
    remaining_seconds?: number;
    answers: {
      question_id: string;
      selected_option: OptionKey | null;
      answer_text?: string;
      is_doubtful: boolean;
      client_revision?: number;
    }[];
  },
  sessionToken: string
): Promise<StudentSyncResponse> {
  const res = await fetch('/api/student/sync-batch', {
    method: 'POST',
    headers: getStudentSessionHeaders(sessionToken),
    body: JSON.stringify(payload),
  });
  let data: StudentSyncResponse & { error?: string; code?: string } = {};
  try {
    data = (await res.json()) as StudentSyncResponse & { error?: string; code?: string };
  } catch {
    // Ignore non-JSON body
  }
  if (!res.ok) {
    const err = new Error(data.error || 'Sinkronisasi batch gagal') as Error & {
      code?: string;
      status?: number;
    };
    err.code = data.code;
    err.status = res.status;
    throw err;
  }
  return data;
}

export async function reportViolation(
  payload: {
    session_id: string;
    violations_count: number;
    force_submit?: boolean;
    answers?: {
      question_id: string;
      selected_option: OptionKey | null;
      answer_text?: string;
      is_doubtful: boolean;
      client_revision?: number;
    }[];
  },
  sessionToken: string
): Promise<{ disqualified: boolean; result?: ExamResult | null }> {
  const res = await fetch('/api/student/violation', {
    method: 'POST',
    headers: getStudentSessionHeaders(sessionToken),
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error('Gagal mencatat pelanggaran');
  return res.json();
}

export async function submitStudentExam(
  payload: {
    session_id: string;
    forced_cheating?: boolean;
    answers?: {
      question_id: string;
      selected_option: OptionKey | null;
      answer_text?: string;
      is_doubtful: boolean;
      client_revision?: number;
    }[];
  },
  sessionToken: string
): Promise<{
  result: ExamResult | null;
  score_hidden?: boolean;
  submission_receipt?: HiddenExamSubmissionReceipt;
  exam: Exam;
  participant: Participant;
  institution: InstitutionSettings;
  kkm_score?: number;
  already_completed?: boolean;
}> {
  const res = await fetch('/api/student/submit', {
    method: 'POST',
    headers: getStudentSessionHeaders(sessionToken),
    body: JSON.stringify(payload),
  });
  let data: any = {};
  try {
    data = await res.json();
  } catch {
    // Ignore non-JSON body
  }
  if (!res.ok) {
    const err = new Error(data?.error || 'Gagal mengirim jawaban ujian.') as Error & {
      code?: string;
      status?: number;
    };
    err.code = data?.code;
    err.status = res.status;
    throw err;
  }
  return data;
}

// Admin APIs
export async function adminLogin(pin: string): Promise<void> {
  const res = await fetch('/api/admin/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ pin }),
  });
  const responseText = await res.text();
  let data: { error?: string } | null = null;
  if (responseText) {
    try {
      data = JSON.parse(responseText) as { error?: string };
    } catch {
      if (!res.ok) {
        throw new Error(
          `API tidak tersedia (HTTP ${res.status}). Pastikan aplikasi dideploy sebagai Cloudflare Pages dan folder functions ikut terdeploy.`
        );
      }
      throw new Error('Respons login server tidak valid.');
    }
  }
  if (!res.ok) {
    throw new Error(data?.error || `Gagal masuk ke server (HTTP ${res.status}).`);
  }
  if (!data) throw new Error('Respons login server kosong.');
  saveAdminAuth();
}

export interface AdminOverviewData {
  metrics: {
    totalParticipants: number;
    totalCompleted: number;
    notStarted: number;
    inProgress: number;
    flaggedCheating: number;
    averageScore: number;
  };
  institution: InstitutionSettings;
  session_tokens?: SessionTokenMap;
  subject_question_stats?: Record<string, SubjectQuestionStats>;
  exams: Exam[];
  participants: Participant[];
  sessions: ExamSession[];
  results: ExamResult[];
}

async function parseJsonSafe(res: Response): Promise<Record<string, any>> {
  try {
    return (await res.json()) as Record<string, any>;
  } catch {
    return {};
  }
}

function assertAdminResponseOk(
  res: Response,
  data: Record<string, any>,
  fallbackMessage: string
): void {
  if (res.status === 401) {
    clearAdminAuth();
    throw new Error('UNAUTHORIZED');
  }
  if (!res.ok) {
    throw new Error(typeof data?.error === 'string' && data.error ? data.error : fallbackMessage);
  }
}

export async function fetchSubjects(): Promise<Subject[]> {
  const res = await fetch('/api/admin/mata-pelajaran', { headers: getAdminHeaders() });
  const data = await parseJsonSafe(res);
  assertAdminResponseOk(res, data, 'Gagal memuat data mata pelajaran.');
  return data.subjects;
}

export async function createSubject(payload: Omit<Subject, 'id'>): Promise<Subject> {
  const res = await fetch('/api/admin/mata-pelajaran', {
    method: 'POST',
    headers: getAdminHeaders(),
    body: JSON.stringify(payload),
  });
  const data = await parseJsonSafe(res);
  assertAdminResponseOk(res, data, 'Gagal menambah mata pelajaran.');
  return data.subject;
}

export async function updateSubject(id: number, payload: Omit<Subject, 'id'>): Promise<Subject> {
  const res = await fetch(`/api/admin/mata-pelajaran/${id}`, {
    method: 'PUT',
    headers: getAdminHeaders(),
    body: JSON.stringify(payload),
  });
  const data = await parseJsonSafe(res);
  assertAdminResponseOk(res, data, 'Gagal memperbarui mata pelajaran.');
  return data.subject;
}

export async function deleteSubject(id: number): Promise<void> {
  const res = await fetch(`/api/admin/mata-pelajaran/${id}`, {
    method: 'DELETE',
    headers: getAdminHeaders(),
  });
  const data = await parseJsonSafe(res);
  assertAdminResponseOk(res, data, 'Gagal menghapus mata pelajaran.');
}

export async function fetchAdminOverview(): Promise<AdminOverviewData> {
  const res = await fetch('/api/admin/overview', { headers: getAdminHeaders() });
  const data = await parseJsonSafe(res);
  assertAdminResponseOk(res, data, 'Gagal memuat data dashboard proktor.');
  return data as AdminOverviewData;
}

export async function updateInstitutionSettings(payload: {
  school_name: string;
  logo_url?: string;
  academic_year: string;
  exam_event_name: string;
  new_admin_pin?: string;
}): Promise<InstitutionSettings> {
  const res = await fetch('/api/admin/settings', {
    method: 'PUT',
    headers: getAdminHeaders(),
    body: JSON.stringify(payload),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Gagal menyimpan pengaturan.');
  return data.institution;
}

export async function uploadAdminImage(filename: string, dataUrl: string): Promise<string> {
  const res = await fetch('/api/admin/upload', {
    method: 'POST',
    headers: getAdminHeaders(),
    body: JSON.stringify({ filename, dataUrl }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Gagal mengunggah gambar.');
  return data.url;
}

export async function createParticipant(payload: Omit<Participant, 'id'>): Promise<Participant> {
  const res = await fetch('/api/admin/participants', {
    method: 'POST',
    headers: getAdminHeaders(),
    body: JSON.stringify(payload),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Gagal menambah peserta.');
  return data.participant;
}

export async function updateParticipant(
  id: string,
  payload: Omit<Participant, 'id'>
): Promise<Participant> {
  const res = await fetch(`/api/admin/participants/${id}`, {
    method: 'PUT',
    headers: getAdminHeaders(),
    body: JSON.stringify(payload),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Gagal memperbarui peserta.');
  return data.participant;
}

export async function deleteParticipant(id: string): Promise<void> {
  const res = await fetch(`/api/admin/participants/${id}`, {
    method: 'DELETE',
    headers: getAdminHeaders(),
  });
  const data = await parseJsonSafe(res);
  assertAdminResponseOk(res, data, 'Gagal menghapus peserta.');
}

export async function bulkImportParticipants(
  participants: {
    exam_number: string;
    full_name: string;
    class_name: string;
    birth_place?: string;
    birth_date?: string;
  }[]
): Promise<{ added: number; skipped: number }> {
  const res = await fetch('/api/admin/participants/bulk', {
    method: 'POST',
    headers: getAdminHeaders(),
    body: JSON.stringify({ participants }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Gagal mengimpor peserta.');
  return data;
}

export async function createExam(
  payload: Omit<Exam, 'id' | 'created_at' | 'question_count'>
): Promise<Exam> {
  const res = await fetch('/api/admin/exams', {
    method: 'POST',
    headers: getAdminHeaders(),
    body: JSON.stringify(payload),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Gagal menambah ujian.');
  return data.exam;
}

export async function updateExam(
  id: string,
  payload: Omit<Exam, 'id' | 'created_at' | 'question_count'>
): Promise<Exam> {
  const res = await fetch(`/api/admin/exams/${id}`, {
    method: 'PUT',
    headers: getAdminHeaders(),
    body: JSON.stringify(payload),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Gagal memperbarui ujian.');
  return data.exam;
}

export async function deleteExam(id: string): Promise<void> {
  const res = await fetch(`/api/admin/exams/${id}`, {
    method: 'DELETE',
    headers: getAdminHeaders(),
  });
  const data = await parseJsonSafe(res);
  assertAdminResponseOk(res, data, 'Gagal menghapus ujian.');
}

export async function regenerateExamToken(id: string): Promise<Exam> {
  const res = await fetch(`/api/admin/exams/${id}/regenerate-token`, {
    method: 'POST',
    headers: getAdminHeaders(),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Gagal membuat token ujian baru.');
  return data.exam;
}

export async function regenerateSessionToken(
  sessionNumber: ExamSessionNumber
): Promise<{ session_number: ExamSessionNumber; token: string; updated_at: string }> {
  const res = await fetch(`/api/admin/session-tokens/${sessionNumber}/regenerate`, {
    method: 'POST',
    headers: getAdminHeaders(),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Gagal membuat token sesi baru.');
  return data.session_token;
}

export async function fetchQuestionsByExam(examId: string): Promise<Question[]> {
  const res = await fetch(`/api/admin/questions?exam_id=${encodeURIComponent(examId)}`, {
    headers: getAdminHeaders(),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Gagal memuat bank soal.');
  return data.questions;
}

export async function fetchQuestionsBySubject(subjectId: number): Promise<Question[]> {
  const res = await fetch(`/api/admin/questions?subject_id=${encodeURIComponent(subjectId)}`, {
    headers: getAdminHeaders(),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Gagal memuat bank soal.');
  return data.questions;
}

export async function createQuestion(payload: Omit<Question, 'id'>): Promise<Question> {
  const res = await fetch('/api/admin/questions', {
    method: 'POST',
    headers: getAdminHeaders(),
    body: JSON.stringify(payload),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Gagal menyimpan soal.');
  return data.question;
}

export async function updateQuestion(id: string, payload: Omit<Question, 'id'>): Promise<Question> {
  const res = await fetch(`/api/admin/questions/${id}`, {
    method: 'PUT',
    headers: getAdminHeaders(),
    body: JSON.stringify(payload),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Gagal memperbarui soal.');
  return data.question;
}

export async function deleteQuestion(id: string): Promise<void> {
  const res = await fetch(`/api/admin/questions/${id}`, {
    method: 'DELETE',
    headers: getAdminHeaders(),
  });
  const data = await parseJsonSafe(res);
  assertAdminResponseOk(res, data, 'Gagal menghapus soal.');
}

export async function bulkImportQuestions(payload: {
  mata_pelajaran_id: number;
  mode: 'append' | 'replace';
  questions: {
    question_number: number;
    question_type?: QuestionType;
    question_text: string;
    image_url?: string;
    option_a: string;
    option_b: string;
    option_c: string;
    option_d: string;
    option_a_image?: string;
    option_b_image?: string;
    option_c_image?: string;
    option_d_image?: string;
    correct_answer?: OptionKey | null;
    essay_reference_answer?: string;
    score_weight: number;
  }[];
}): Promise<{ added: number; totalForSubject: number }> {
  const res = await fetch('/api/admin/questions/bulk', {
    method: 'POST',
    headers: getAdminHeaders(),
    body: JSON.stringify(payload),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Gagal mengimpor soal dari Excel.');
  return data;
}

export async function resetParticipantExam(participantId: string, examId: string): Promise<void> {
  const res = await fetch('/api/admin/reset-participant', {
    method: 'POST',
    headers: getAdminHeaders(),
    body: JSON.stringify({ participant_id: participantId, exam_id: examId }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Gagal mereset status peserta.');
}

export async function forceSubmitSession(sessionId: string): Promise<{
  ok: boolean;
  already_completed: boolean;
  result: ExamResult;
}> {
  const res = await fetch(`/api/admin/sessions/${encodeURIComponent(sessionId)}/force-submit`, {
    method: 'POST',
    headers: getAdminHeaders(),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Gagal memaksa selesai sesi peserta.');
  return data;
}

export async function extendSessionTime(
  sessionId: string,
  addMinutes: number
): Promise<{ ok: boolean; session: ExamSession }> {
  const res = await fetch(`/api/admin/sessions/${encodeURIComponent(sessionId)}/extend-time`, {
    method: 'POST',
    headers: getAdminHeaders(),
    body: JSON.stringify({ add_minutes: addMinutes }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Gagal menambah waktu sesi peserta.');
  return data;
}

export async function extendExamSessionsTime(
  examId: string,
  addMinutes: number
): Promise<{ ok: boolean; updated_count: number; added_minutes: number }> {
  const res = await fetch(`/api/admin/exams/${encodeURIComponent(examId)}/extend-time`, {
    method: 'POST',
    headers: getAdminHeaders(),
    body: JSON.stringify({ add_minutes: addMinutes }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Gagal menambah waktu jadwal ujian.');
  return data;
}

export async function fetchSessionEssays(sessionId: string): Promise<SessionEssayReviewData> {
  const res = await fetch(`/api/admin/sessions/${encodeURIComponent(sessionId)}/essays`, {
    headers: getAdminHeaders(),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Gagal memuat jawaban essay peserta.');
  return data;
}

export async function gradeSessionEssays(
  sessionId: string,
  grades: {
    question_id: string;
    essay_score: number;
    essay_feedback?: string;
  }[]
): Promise<{ ok: boolean; result: ExamResult; kkm_score?: number }> {
  const res = await fetch(`/api/admin/sessions/${encodeURIComponent(sessionId)}/grade-essays`, {
    method: 'POST',
    headers: getAdminHeaders(),
    body: JSON.stringify({ grades }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Gagal menyimpan nilai koreksi essay.');
  return data;
}
