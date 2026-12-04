export type OptionKey = 'A' | 'B' | 'C' | 'D';
export type QuestionType = 'multiple_choice' | 'essay';
export type EssayGradingStatus = 'none' | 'pending' | 'graded';
export type ExamSessionNumber = 1 | 2;

export interface InstitutionSettings {
  id: string;
  school_name: string;
  logo_url: string;
  academic_year: string;
  exam_event_name: string;
  kkm_score: number;
}

export interface SessionTokenInfo {
  session_number: ExamSessionNumber;
  token: string;
  updated_at: string;
  is_active: boolean;
  active_exams_count: number;
  active_participants_count: number;
}

export type SessionTokenMap = Record<ExamSessionNumber, SessionTokenInfo>;

export interface Exam {
  id: string;
  mata_pelajaran_id?: number | null;
  title: string;
  subject_name: string;
  subject_code?: string;
  class_name: string;
  duration_minutes: number;
  exam_date: string;
  open_time?: string | null;
  close_time?: string | null;
  tz_offset_minutes?: number;
  show_score_to_student?: boolean;
  session_number?: ExamSessionNumber;
  is_active: boolean;
  randomize_questions: boolean;
  created_at: string;
  question_count?: number;
  exam_token?: string;
  token_updated_at?: string;
}

export interface Subject {
  id: number;
  subject_name: string;
  teacher_name: string;
  code: string;
  kkm_score: number;
  class_name: string;
}

export interface SubjectQuestionStats {
  question_count: number;
  essay_question_count?: number;
  total_weight: number;
  image_question_count: number;
  answer_distribution: Record<OptionKey, number>;
}

export interface Participant {
  id: string;
  exam_number: string;
  full_name: string;
  class_name: string;
  birth_place: string;
  birth_date: string;
  is_active: boolean;
}

export interface Question {
  id: string;
  exam_id?: string | null;
  mata_pelajaran_id?: number | null;
  question_number: number;
  question_type?: QuestionType;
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
  correct_answer?: OptionKey | null;
  essay_reference_answer?: string;
  score_weight: number;
}

export type StudentQuestion = Omit<Question, 'correct_answer' | 'essay_reference_answer'>;

export interface ExamSession {
  id: string;
  exam_id: string;
  participant_id: string;
  start_time: string;
  end_time: string | null;
  remaining_seconds: number;
  extra_minutes?: number;
  last_synced_at?: string | null;
  answered_count?: number;
  total_questions?: number;
  is_completed: boolean;
  violations_count: number;
  status: 'Sedang Ujian' | 'Selesai' | 'Dicurigai Curang';
  ip_address: string;
  question_order: string[];
}

export interface StudentAnswer {
  id: string;
  session_id: string;
  question_id: string;
  selected_option: OptionKey | null;
  answer_text?: string;
  essay_score?: number | null;
  essay_feedback?: string;
  graded_at?: string | null;
  is_doubtful: boolean;
  updated_at: string;
  client_revision?: number;
}

export interface ExamResult {
  id: string;
  exam_id: string;
  participant_id: string;
  session_id: string;
  total_questions: number;
  total_correct: number;
  total_wrong: number;
  total_empty: number;
  essay_total?: number;
  essay_graded?: number;
  essay_grading_status?: EssayGradingStatus;
  final_score: number;
  passing_status: 'Lulus' | 'Belum Lulus';
  integrity_status: 'Normal' | 'Dicurigai Curang';
  violations_count: number;
  completed_at: string;
}

export interface HiddenExamSubmissionReceipt {
  total_questions: number;
  essay_total?: number;
  essay_grading_status?: EssayGradingStatus;
  integrity_status: 'Normal' | 'Dicurigai Curang';
  violations_count: number;
  completed_at: string;
}

export interface StudentAnswerEntry {
  selected_option: OptionKey | null;
  answer_text?: string;
  essay_score?: number | null;
  essay_feedback?: string;
  graded_at?: string | null;
  is_doubtful: boolean;
  updated_at: string;
  client_revision?: number;
}

export interface StudentAnswerMap {
  [questionId: string]: StudentAnswerEntry;
}

export type AutosaveSyncStatus = 'saved' | 'pending' | 'syncing' | 'offline' | 'error';

export type QuestionFilterMode = 'all' | 'answered' | 'unanswered' | 'doubtful';

export interface StudentDashboardData {
  institution: InstitutionSettings;
  participant: Participant;
  exam: Exam;
  has_existing_session: boolean;
  remaining_seconds: number;
  student_ticket: string;
}

export interface ActiveExamBootstrap {
  institution: InstitutionSettings;
  participant: Participant;
  exam: Exam;
  session: ExamSession;
  session_token: string;
  questions: StudentQuestion[];
  answers: StudentAnswerMap;
}

export interface EssayGradingItem {
  question_id: string;
  question_number: number;
  question_text: string;
  image_url: string;
  score_weight: number;
  essay_reference_answer: string;
  answer_text: string;
  essay_score: number | null;
  essay_feedback: string;
  graded_at: string | null;
}

export interface SessionEssayReviewData {
  session_id: string;
  exam: Pick<Exam, 'id' | 'title' | 'subject_name' | 'class_name'>;
  participant: Pick<Participant, 'id' | 'exam_number' | 'full_name' | 'class_name'>;
  result: ExamResult;
  kkm_score: number;
  mc_earned_weight: number;
  total_weight: number;
  items: EssayGradingItem[];
}
