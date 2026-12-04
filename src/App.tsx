import { useCallback, useEffect, useState } from 'react';
import { fetchPublicBootstrap, hasAdminAuth } from './lib/api';
import { WelcomePage } from './pages/WelcomePage';
import { StudentLoginPage } from './pages/StudentLoginPage';
import { StudentDashboardPage } from './pages/StudentDashboardPage';
import { ExamWorkspacePage } from './pages/ExamWorkspacePage';
import { ExamResultPage } from './pages/ExamResultPage';
import { AdminLoginPage } from './pages/AdminLoginPage';
import { AdminDashboardLayout } from './pages/AdminDashboardLayout';
import { ThemeToggle } from './components/ThemeToggle';
import type {
  ActiveExamBootstrap,
  Exam,
  ExamResult,
  HiddenExamSubmissionReceipt,
  InstitutionSettings,
  Participant,
  StudentDashboardData,
} from './types/cbt';

type AppRoute =
  | 'welcome'
  | 'student_login'
  | 'student_dashboard'
  | 'student_exam'
  | 'student_result'
  | 'admin_login'
  | 'admin_dashboard';

export default function App() {
  const [route, setRoute] = useState<AppRoute>(() => {
    if (typeof window !== 'undefined') {
      const path = window.location.pathname;
      if (path.startsWith('/admin')) {
        return hasAdminAuth() ? 'admin_dashboard' : 'admin_login';
      }
      if (path === '/ujian/login') {
        return 'student_login';
      }
    }
    return 'welcome';
  });

  const [institution, setInstitution] = useState<InstitutionSettings>({
    id: '00000000-0000-4000-8000-000000000001',
    school_name: 'SDN Bangbayang I Kecamatan Lemahsugih',
    logo_url: '',
    academic_year: '2026/2027',
    exam_event_name: 'Sistem Ujian Berbasis Komputer',
    kkm_score: 75,
  });
  const [exams, setExams] = useState<Exam[]>([]);
  const [studentDashboard, setStudentDashboard] = useState<StudentDashboardData | null>(null);
  const [activeBootstrap, setActiveBootstrap] = useState<ActiveExamBootstrap | null>(null);
  const [finishedState, setFinishedState] = useState<{
    result: ExamResult | null;
    score_hidden?: boolean;
    submission_receipt?: HiddenExamSubmissionReceipt;
    exam: Exam;
    participant: Participant;
    institution: InstitutionSettings;
    kkm_score?: number;
  } | null>(null);

  const refreshBootstrap = useCallback(async () => {
    try {
      const data = await fetchPublicBootstrap();
      setInstitution(data.institution);
      setExams(data.exams);
    } catch {
      // Keep fallback institution identity
    }
  }, []);

  useEffect(() => {
    void refreshBootstrap();
  }, [refreshBootstrap]);

  const navigate = useCallback((nextRoute: AppRoute, urlPath: string) => {
    setRoute(nextRoute);
    if (typeof window !== 'undefined' && window.location.pathname !== urlPath) {
      window.history.pushState({}, '', urlPath);
    }
  }, []);

  useEffect(() => {
    const handlePopState = () => {
      if (route === 'student_exam' && activeBootstrap) {
        window.history.pushState({}, '', '/ujian/ruang');
        return;
      }
      const path = window.location.pathname;
      if (path.startsWith('/admin')) {
        setRoute(hasAdminAuth() ? 'admin_dashboard' : 'admin_login');
      } else if (path === '/ujian/konfirmasi' && studentDashboard) {
        setRoute('student_dashboard');
      } else if (path === '/ujian/selesai' && finishedState) {
        setRoute('student_result');
      } else if (path === '/ujian/login') {
        setRoute('student_login');
      } else {
        setRoute('welcome');
      }
    };

    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, [activeBootstrap, finishedState, route, studentDashboard]);

  useEffect(() => {
    if (route !== 'student_exam') return;
    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [route]);

  let page: React.ReactNode;

  if (route === 'student_dashboard' && studentDashboard) {
    page = (
      <StudentDashboardPage
        dashboard={studentDashboard}
        onStartExam={(bootstrap) => {
          setActiveBootstrap(bootstrap);
          setStudentDashboard(null);
          navigate('student_exam', '/ujian/ruang');
        }}
        onLogout={() => {
          setStudentDashboard(null);
          void refreshBootstrap();
          navigate('student_login', '/ujian/login');
        }}
      />
    );
  } else if (route === 'student_exam' && activeBootstrap) {
    page = (
      <ExamWorkspacePage
        bootstrap={activeBootstrap}
        onExamSubmitted={(payload) => {
          setFinishedState(payload);
          setActiveBootstrap(null);
          navigate('student_result', '/ujian/selesai');
        }}
      />
    );
  } else if (route === 'student_result' && finishedState) {
    page = (
      <ExamResultPage
        institution={finishedState.institution}
        participant={finishedState.participant}
        exam={finishedState.exam}
        result={finishedState.result}
        scoreHidden={finishedState.score_hidden}
        submissionReceipt={finishedState.submission_receipt}
        kkmScore={finishedState.kkm_score}
        onLogout={() => {
          setFinishedState(null);
          void refreshBootstrap();
          navigate('student_login', '/ujian/login');
        }}
      />
    );
  } else if (route === 'admin_login') {
    page = (
      <AdminLoginPage
        schoolName={institution.school_name}
        onSuccess={() => navigate('admin_dashboard', '/admin/dashboard')}
        onBackToStudent={() => {
          void refreshBootstrap();
          navigate('student_login', '/ujian/login');
        }}
      />
    );
  } else if (route === 'admin_dashboard') {
    page = (
      <AdminDashboardLayout
        onLogoutToStudent={() => {
          void refreshBootstrap();
          navigate('student_login', '/ujian/login');
        }}
        onUnauthorized={() => navigate('admin_login', '/admin/login')}
      />
    );
  } else if (route === 'student_login') {
    page = (
      <StudentLoginPage
        institution={institution}
        exams={exams}
        onLoginSuccess={(dashboard) => {
          setStudentDashboard(dashboard);
          navigate('student_dashboard', '/ujian/konfirmasi');
        }}
        onGoToAdmin={() =>
          navigate(
            hasAdminAuth() ? 'admin_dashboard' : 'admin_login',
            hasAdminAuth() ? '/admin/dashboard' : '/admin/login'
          )
        }
      />
    );
  } else {
    page = (
      <WelcomePage
        institution={institution}
        onSelectStudent={() => {
          void refreshBootstrap();
          navigate('student_login', '/ujian/login');
        }}
        onSelectProctor={() =>
          navigate(
            hasAdminAuth() ? 'admin_dashboard' : 'admin_login',
            hasAdminAuth() ? '/admin/dashboard' : '/admin/login'
          )
        }
      />
    );
  }

  return (
    <>
      {page}
      {route !== 'welcome' && <ThemeToggle />}
    </>
  );
}
