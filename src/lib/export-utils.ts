import * as XLSX from 'xlsx';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import type {
  EssayGradingStatus,
  Exam,
  ExamResult,
  InstitutionSettings,
  Participant,
  Question,
  Subject,
} from '../types/cbt';

export function buildParticipantTemplateWorkbook(): XLSX.WorkBook {
  const rows = [
    {
      'Nomor Peserta': '2026-007',
      'Nama Peserta': 'Salma Azzahra',
      Kelas: 'IX-A',
      'Tempat Lahir': 'Jakarta',
      'Tanggal Lahir': '14/05/2011',
    },
    {
      'Nomor Peserta': '2026-008',
      'Nama Peserta': 'Hasan Basri',
      Kelas: 'IX-B',
      'Tempat Lahir': 'Bandung',
      'Tanggal Lahir': '23/09/2011',
    },
  ];
  const worksheet = XLSX.utils.json_to_sheet(rows);
  worksheet['!cols'] = [
    { wch: 18 }, // Nomor Peserta
    { wch: 28 }, // Nama Peserta
    { wch: 14 }, // Kelas
    { wch: 20 }, // Tempat Lahir
    { wch: 22 }, // Tanggal Lahir
  ];
  // Force text format '@' on Tanggal Lahir cells so Excel preserves dd/mm/yyyy literally
  for (const addr of ['E1', 'E2', 'E3']) {
    if (worksheet[addr]) {
      worksheet[addr].z = '@';
    }
  }

  const guideRows = [
    { Kolom: 'Nomor Peserta', Keterangan: 'Nomor unik kartu peserta ujian (wajib diisi).' },
    { Kolom: 'Nama Peserta', Keterangan: 'Nama lengkap peserta sesuai kartu ujian (wajib diisi).' },
    { Kolom: 'Kelas', Keterangan: 'Kelas atau rombongan belajar peserta (contoh: IX-A). Default: Umum.' },
    { Kolom: 'Tempat Lahir', Keterangan: 'Nama kota/kabupaten tempat lahir peserta (contoh: Jakarta).' },
    {
      Kolom: 'Tanggal Lahir',
      Keterangan: 'Wajib menggunakan format dd/mm/yyyy (Tanggal/Bulan/Tahun 4 digit), contoh: 14/05/2011.',
    },
  ];
  const wsGuide = XLSX.utils.json_to_sheet(guideRows);
  wsGuide['!cols'] = [{ wch: 20 }, { wch: 76 }];

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, 'Template Peserta');
  XLSX.utils.book_append_sheet(workbook, wsGuide, 'Petunjuk Pengisian');
  return workbook;
}

export function downloadParticipantTemplate(): void {
  const workbook = buildParticipantTemplateWorkbook();
  XLSX.writeFile(workbook, 'template-peserta-cbt.xlsx');
}

export function downloadQuestionTemplate(): void {
  const sampleRows = [
    {
      'Nomor Soal': 1,
      'Tipe Soal': 'PG',
      Pertanyaan:
        'Hasil dari operasi pecahan $\\frac{3}{4} + \\frac{1}{2}$ dalam bentuk paling sederhana adalah...',
      'Gambar Soal': '',
      'Opsi A': '$1$',
      'Gambar Opsi A': '',
      'Opsi B': '$\\frac{5}{4}$',
      'Gambar Opsi B': '',
      'Opsi C': '$\\frac{4}{6}$',
      'Gambar Opsi C': '',
      'Opsi D': '$\\frac{3}{2}$',
      'Gambar Opsi D': '',
      'Kunci Jawaban': 'B',
      'Rubrik / Kunci Essay': '',
      Bobot: 2,
    },
    {
      'Nomor Soal': 2,
      'Tipe Soal': 'PG',
      Pertanyaan:
        'Perhatikan gambar rangkaian listrik berikut. Jika setiap opsi A–D berupa gambar grafik atau rangkaian, Anda dapat menyematkan gambar langsung pada cell kolom Gambar Opsi di samping kolom Opsi.',
      'Gambar Soal': '',
      'Opsi A': 'Opsi A (teks opsional jika ada gambar)',
      'Gambar Opsi A': '',
      'Opsi B': 'Opsi B',
      'Gambar Opsi B': '',
      'Opsi C': 'Opsi C',
      'Gambar Opsi C': '',
      'Opsi D': 'Opsi D',
      'Gambar Opsi D': '',
      'Kunci Jawaban': 'A',
      'Rubrik / Kunci Essay': '',
      Bobot: 2,
    },
    {
      'Nomor Soal': 3,
      'Tipe Soal': 'Essay',
      Pertanyaan:
        'Jelaskan langkah-langkah menyelesaikan persamaan kuadrat $x^2 - 5x + 6 = 0$ dengan metode pemfaktoran beserta himpunan penyelesaiannya!',
      'Gambar Soal': '',
      'Opsi A': '',
      'Gambar Opsi A': '',
      'Opsi B': '',
      'Gambar Opsi B': '',
      'Opsi C': '',
      'Gambar Opsi C': '',
      'Opsi D': '',
      'Gambar Opsi D': '',
      'Kunci Jawaban': '',
      'Rubrik / Kunci Essay':
        'Faktorisasi $(x - 2)(x - 3) = 0$ (bobot 5), akar $x = 2$ atau $x = 3$ dan HP = {2, 3} (bobot 5).',
      Bobot: 10,
    },
  ];

  const guideRows = [
    { Kolom: 'Nomor Soal', Keterangan: 'Angka urut soal (1, 2, 3, ...). Jika kosong akan diisi otomatis.' },
    {
      Kolom: 'Tipe Soal',
      Keterangan: 'Isi "PG" (Pilihan Ganda, default jika kosong) atau "Essay" / "Uraian" untuk soal uraian.',
    },
    {
      Kolom: 'Pertanyaan',
      Keterangan: 'Teks soal. Gunakan $...$ untuk rumus KaTeX inline atau $$...$$ untuk rumus blok.',
    },
    {
      Kolom: 'Gambar Soal',
      Keterangan:
        'Opsional. Sematkan gambar langsung ke dalam cell Excel (Insert -> Pictures -> Place in Cell / tempel di cell) atau isi URL gambar.',
    },
    {
      Kolom: 'Opsi A – D',
      Keterangan:
        'Khusus soal PG: isi teks pilihan jawaban (mendukung KaTeX). Untuk soal Essay, kolom Opsi A–D dikosongkan.',
    },
    {
      Kolom: 'Gambar Opsi A – D',
      Keterangan:
        'Opsional khusus soal PG. Kolom di samping masing-masing jawaban untuk menyematkan gambar opsi langsung di cell Excel (.xlsx) atau URL gambar.',
    },
    {
      Kolom: 'Kunci Jawaban',
      Keterangan: 'Khusus soal PG: isi satu huruf kapital A, B, C, atau D. Kosongkan untuk soal Essay.',
    },
    {
      Kolom: 'Rubrik / Kunci Essay',
      Keterangan:
        'Opsional khusus soal Essay: panduan/acuan jawaban bagi guru saat mengoreksi (tidak ditampilkan ke siswa).',
    },
    { Kolom: 'Bobot', Keterangan: 'Angka bobot nilai soal (misal 1, 2, atau 10 untuk essay). Default: 1.' },
  ];

  const wsQuestions = XLSX.utils.json_to_sheet(sampleRows);
  wsQuestions['!cols'] = [
    { wch: 11 }, // Nomor Soal
    { wch: 11 }, // Tipe Soal
    { wch: 52 }, // Pertanyaan
    { wch: 18 }, // Gambar Soal
    { wch: 18 }, // Opsi A
    { wch: 18 }, // Gambar Opsi A
    { wch: 18 }, // Opsi B
    { wch: 18 }, // Gambar Opsi B
    { wch: 18 }, // Opsi C
    { wch: 18 }, // Gambar Opsi C
    { wch: 18 }, // Opsi D
    { wch: 18 }, // Gambar Opsi D
    { wch: 14 }, // Kunci Jawaban
    { wch: 36 }, // Rubrik / Kunci Essay
    { wch: 10 }, // Bobot
  ];
  wsQuestions['!rows'] = [{ hpt: 24 }, { hpt: 48 }, { hpt: 48 }, { hpt: 48 }];

  const wsGuide = XLSX.utils.json_to_sheet(guideRows);
  wsGuide['!cols'] = [{ wch: 24 }, { wch: 88 }];

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, wsQuestions, 'Template Soal');
  XLSX.utils.book_append_sheet(workbook, wsGuide, 'Petunjuk Pengisian');
  XLSX.writeFile(workbook, 'template-bank-soal-cbt.xlsx');
}

function safeExportFilePart(value: string): string {
  return value.toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'soal';
}

export function exportQuestionsToExcel(
  questions: Question[],
  subject: Subject,
  institution: InstitutionSettings
): void {
  const rows = [...questions]
    .sort((a, b) => a.question_number - b.question_number)
    .map((question) => {
      const isEssay = question.question_type === 'essay';
      return {
        'Nomor Soal': question.question_number,
        'Tipe Soal': isEssay ? 'Essay' : 'PG',
        Pertanyaan: question.question_text,
        'Gambar Soal': question.image_url,
        'Opsi A': isEssay ? '' : question.option_a,
        'Gambar Opsi A': isEssay ? '' : question.option_a_image,
        'Opsi B': isEssay ? '' : question.option_b,
        'Gambar Opsi B': isEssay ? '' : question.option_b_image,
        'Opsi C': isEssay ? '' : question.option_c,
        'Gambar Opsi C': isEssay ? '' : question.option_c_image,
        'Opsi D': isEssay ? '' : question.option_d,
        'Gambar Opsi D': isEssay ? '' : question.option_d_image,
        'Kunci Jawaban': isEssay ? '' : question.correct_answer || '',
        'Rubrik / Kunci Essay': isEssay ? question.essay_reference_answer || '' : '',
        Bobot: question.score_weight,
      };
    });
  const worksheet = XLSX.utils.json_to_sheet(rows);
  worksheet['!cols'] = [
    { wch: 11 }, { wch: 10 }, { wch: 52 }, { wch: 24 }, { wch: 24 }, { wch: 24 }, { wch: 24 },
    { wch: 24 }, { wch: 24 }, { wch: 24 }, { wch: 24 }, { wch: 24 }, { wch: 14 }, { wch: 36 }, { wch: 10 },
  ];

  const essayCount = questions.filter((q) => q.question_type === 'essay').length;
  const infoSheet = XLSX.utils.json_to_sheet([
    { Informasi: 'Nama Sekolah', Nilai: institution.school_name },
    { Informasi: 'Nama Ujian', Nilai: institution.exam_event_name },
    { Informasi: 'Mata Pelajaran', Nilai: subject.subject_name },
    { Informasi: 'Kode Mata Pelajaran', Nilai: subject.code },
    { Informasi: 'Kelas', Nilai: subject.class_name || 'Semua Kelas' },
    { Informasi: 'Jumlah Soal', Nilai: `${questions.length} (${questions.length - essayCount} PG, ${essayCount} Essay)` },
  ]);
  infoSheet['!cols'] = [{ wch: 24 }, { wch: 60 }];

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, 'Bank Soal');
  XLSX.utils.book_append_sheet(workbook, infoSheet, 'Informasi');
  XLSX.writeFile(
    workbook,
    `bank-soal-${safeExportFilePart(subject.code || subject.subject_name)}.xlsx`
  );
}

function isAllowedPdfImageSrc(src: string): boolean {
  const trimmed = src.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) return true;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

async function loadImageForPdf(src: string): Promise<{
  dataUrl: string;
  format: 'PNG' | 'JPEG';
} | null> {
  if (!isAllowedPdfImageSrc(src)) return null;
  try {
    const response = await fetch(src.trim());
    if (!response.ok) return null;
    const blob = await response.blob();
    if (!blob.type.startsWith('image/') || blob.type === 'image/svg+xml') return null;
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(new Error('Gagal membaca gambar'));
      reader.readAsDataURL(blob);
    });
    if (blob.type === 'image/png') {
      return { dataUrl, format: 'PNG' };
    }
    if (blob.type === 'image/jpeg' || blob.type === 'image/jpg') {
      return { dataUrl, format: 'JPEG' };
    }
    // Convert WebP/GIF/BMP to PNG via offscreen canvas so jsPDF.addImage never throws
    const pngDataUrl = await new Promise<string | null>((resolve) => {
      const img = new Image();
      img.onload = () => {
        try {
          const canvas = document.createElement('canvas');
          canvas.width = img.naturalWidth || img.width;
          canvas.height = img.naturalHeight || img.height;
          const ctx = canvas.getContext('2d');
          if (!ctx || !canvas.width || !canvas.height) {
            resolve(null);
            return;
          }
          ctx.drawImage(img, 0, 0);
          resolve(canvas.toDataURL('image/png'));
        } catch {
          resolve(null);
        }
      };
      img.onerror = () => resolve(null);
      img.src = dataUrl;
    });
    return pngDataUrl ? { dataUrl: pngDataUrl, format: 'PNG' } : null;
  } catch {
    return null;
  }
}

function printableQuestionText(value: string): string {
  return value
    .replace(/\$\$?/g, '')
    .replace(/\\frac\{([^{}]*)\}\{([^{}]*)\}/g, '($1/$2)')
    .replace(/\\sqrt\{([^{}]*)\}/g, '√($1)')
    .replace(/\\(?:text|mathrm|mathbf)\{([^{}]*)\}/g, '$1')
    .replace(/[\\{}]/g, '')
    .trim();
}

export async function exportQuestionsToPDF(
  questions: Question[],
  subject: Subject,
  institution: InstitutionSettings,
  options: { includeAnswerKey?: boolean } = {}
): Promise<void> {
  const includeAnswerKey = Boolean(options.includeAnswerKey);
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 14;
  const contentWidth = pageWidth - margin * 2;
  let y = 15;

  const footer = () => {
    const pageCount = doc.getNumberOfPages();
    for (let page = 1; page <= pageCount; page += 1) {
      doc.setPage(page);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8);
      doc.setTextColor(100, 116, 139);
      doc.text(`Halaman ${page} dari ${pageCount}`, pageWidth - margin, pageHeight - 8, {
        align: 'right',
      });
    }
  };

  const ensureSpace = (height: number) => {
    if (y + height > pageHeight - 16) {
      doc.addPage();
      y = 16;
    }
  };

  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(15);
  doc.text(institution.school_name, pageWidth / 2, y, { align: 'center' });
  y += 6;
  doc.setFontSize(11);
  doc.text(institution.exam_event_name, pageWidth / 2, y, { align: 'center' });
  y += 4;
  doc.setDrawColor(30, 41, 59);
  doc.setLineWidth(0.5);
  doc.line(margin, y, pageWidth - margin, y);
  y += 7;

  autoTable(doc, {
    startY: y,
    theme: 'grid',
    margin: { left: margin, right: margin },
    tableWidth: contentWidth,
    styles: { font: 'helvetica', fontSize: 9, textColor: [15, 23, 42], cellPadding: 2.5 },
    columnStyles: {
      0: { fontStyle: 'bold', cellWidth: 34 },
      1: { cellWidth: 62 },
      2: { fontStyle: 'bold', cellWidth: 28 },
      3: { cellWidth: 'auto' },
    },
    body: [
      ['Mata Pelajaran', subject.subject_name, 'Kelas', subject.class_name || 'Semua Kelas'],
      ['Guru Pengampu', subject.teacher_name || '-', 'Kode MP', subject.code],
      [
        'Jumlah Soal',
        `${questions.length} Soal`,
        'Dokumen',
        includeAnswerKey ? 'Naskah + Kunci Jawaban' : 'Naskah Soal',
      ],
    ],
  });
  y = (doc as jsPDF & { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY || y;
  y += 10;

  const essayCount = questions.filter((q) => q.question_type === 'essay').length;
  const mcCount = questions.length - essayCount;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  const instructionText =
    essayCount > 0 && mcCount > 0
      ? 'Kerjakan soal pilihan ganda (A–D) dan soal uraian/essay dengan teliti.'
      : essayCount > 0
      ? 'Jawablah soal uraian/essay berikut secara jelas dan lengkap.'
      : 'Pilihlah jawaban yang paling tepat pada pilihan A, B, C, atau D.';
  doc.text(instructionText, margin, y);
  y += 8;

  const orderedQuestions = [...questions].sort((a, b) => a.question_number - b.question_number);
  for (const question of orderedQuestions) {
    const isEssay = question.question_type === 'essay';
    const rawQText = printableQuestionText(question.question_text || '(Soal bergambar)');
    const questionText = isEssay ? `[Essay / Uraian · Bobot ${question.score_weight}] ${rawQText}` : rawQText;
    const textLines = doc.splitTextToSize(questionText, contentWidth - 9) as string[];
    const image = await loadImageForPdf(question.image_url);
    const imageHeight = image ? 35 : 0;
    ensureSpace(8 + textLines.length * 4.5 + imageHeight + 26);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    doc.setTextColor(15, 23, 42);
    doc.text(`${question.question_number}.`, margin, y);
    doc.setFont('helvetica', 'normal');
    doc.text(textLines, margin + 7, y);
    y += Math.max(5, textLines.length * 4.5) + 2;

    if (image) {
      const props = doc.getImageProperties(image.dataUrl);
      const width = Math.min(68, props.width || 68);
      const height = Math.min(35, width * ((props.height || 1) / (props.width || 1)));
      ensureSpace(height + 3);
      doc.addImage(image.dataUrl, image.format, margin + 7, y, width, height, undefined, 'MEDIUM');
      y += height + 3;
    }

    if (isEssay) {
      if (includeAnswerKey) {
        const rubric = printableQuestionText(
          question.essay_reference_answer || '(Belum ada rubrik acuan — koreksi manual guru)'
        );
        const rubricLines = doc.splitTextToSize(`Acuan Jawaban: ${rubric}`, contentWidth - 12) as string[];
        ensureSpace(rubricLines.length * 4.2 + 8);
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(8.5);
        doc.setTextColor(15, 118, 110);
        doc.text(rubricLines, margin + 9, y);
        y += rubricLines.length * 4.2 + 1;
        doc.text(`Tipe: Essay / Uraian   |   Bobot Maksimal: ${question.score_weight}`, margin + 9, y);
        doc.setTextColor(15, 23, 42);
        y += 4.5;
      } else {
        ensureSpace(22);
        doc.setDrawColor(203, 213, 225);
        doc.setLineWidth(0.25);
        for (let lineIdx = 0; lineIdx < 3; lineIdx += 1) {
          y += 5.5;
          doc.line(margin + 9, y, pageWidth - margin, y);
        }
        y += 2;
      }
      y += 4;
      continue;
    }

    const options = [
      ['A', question.option_a, question.option_a_image],
      ['B', question.option_b, question.option_b_image],
      ['C', question.option_c, question.option_c_image],
      ['D', question.option_d, question.option_d_image],
    ] as const;
    for (const [key, text, imageUrl] of options) {
      const optionText = printableQuestionText(text || '(Gambar)');
      const optionLines = doc.splitTextToSize(optionText, contentWidth - 18) as string[];
      const optionImage = await loadImageForPdf(imageUrl);
      const optionImageHeight = optionImage ? 18 : 0;
      ensureSpace(optionLines.length * 4.2 + optionImageHeight + 3);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(9.5);
      doc.text(`${key}.`, margin + 9, y);
      doc.text(optionLines, margin + 16, y);
      y += Math.max(4.2, optionLines.length * 4.2) + 1;
      if (optionImage) {
        const props = doc.getImageProperties(optionImage.dataUrl);
        const width = Math.min(40, props.width || 40);
        const height = Math.min(18, width * ((props.height || 1) / (props.width || 1)));
        ensureSpace(height + 2);
        doc.addImage(optionImage.dataUrl, optionImage.format, margin + 16, y, width, height, undefined, 'MEDIUM');
        y += height + 2;
      }
    }
    if (includeAnswerKey) {
      ensureSpace(6);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8.5);
      doc.setTextColor(15, 118, 110);
      doc.text(
        `Kunci Jawaban: ${question.correct_answer || '-'}   |   Bobot: ${question.score_weight}`,
        margin + 9,
        y
      );
      doc.setTextColor(15, 23, 42);
      y += 4.5;
    }
    y += 4;
  }

  if (includeAnswerKey && orderedQuestions.length > 0) {
    doc.addPage();
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(12);
    doc.setTextColor(15, 23, 42);
    doc.text(
      `Rekap Kunci Jawaban — ${subject.subject_name} (${subject.code})`,
      margin,
      16
    );
    autoTable(doc, {
      startY: 22,
      theme: 'grid',
      margin: { left: margin, right: margin },
      head: [['No. Soal', 'Tipe', 'Kunci / Acuan', 'Bobot']],
      body: orderedQuestions.map((q) => [
        String(q.question_number),
        q.question_type === 'essay' ? 'Essay' : 'PG',
        q.question_type === 'essay'
          ? 'Essay (Koreksi Manual)'
          : q.correct_answer || '-',
        String(q.score_weight),
      ]),
      styles: { fontSize: 9, textColor: [15, 23, 42] },
      headStyles: { fillColor: [15, 23, 42] },
    });
  }

  footer();
  const suffix = includeAnswerKey ? '-kunci' : '';
  doc.save(`soal-${safeExportFilePart(subject.code || subject.subject_name)}${suffix}.pdf`);
}

export interface ScoreExportRow {
  session_id: string;
  no_peserta: string;
  nama_peserta: string;
  kelas: string;
  mata_pelajaran: string;
  kkm: number | null;
  benar: number;
  salah: number;
  kosong: number;
  essay_total: number;
  essay_graded: number;
  essay_grading_status: EssayGradingStatus;
  status_essay: string;
  nilai_akhir: number;
  status_lulus: string;
  integritas: string;
  pelanggaran: number;
  waktu_selesai: string;
}

export function buildScoreExportRows(
  results: ExamResult[],
  participants: Participant[],
  exams: Exam[],
  subjects: Subject[] = []
): ScoreExportRow[] {
  const pMap = new Map(participants.map((p) => [p.id, p]));
  const eMap = new Map(exams.map((e) => [e.id, e]));
  const subjectMap = new Map(subjects.map((subject) => [subject.id, subject]));

  return results.map((r) => {
    const p = pMap.get(r.participant_id);
    const e = eMap.get(r.exam_id);
    const subject = e?.mata_pelajaran_id ? subjectMap.get(Number(e.mata_pelajaran_id)) : undefined;
    const kkm = subject?.kkm_score ?? null;
    const essayTotal = Number(r.essay_total ?? 0);
    const essayGraded = Number(r.essay_graded ?? 0);
    const essayStatus: EssayGradingStatus =
      r.essay_grading_status ?? (essayTotal > 0 ? (essayGraded >= essayTotal ? 'graded' : 'pending') : 'none');
    const statusEssay =
      essayTotal <= 0
        ? '-'
        : essayStatus === 'graded'
        ? `Terkoreksi (${essayGraded}/${essayTotal})`
        : `Menunggu Koreksi (${essayGraded}/${essayTotal})`;

    return {
      session_id: r.session_id,
      no_peserta: p?.exam_number || '-',
      nama_peserta: p?.full_name || '-',
      kelas: p?.class_name || '-',
      mata_pelajaran: e?.subject_name || '-',
      kkm,
      benar: r.total_correct,
      salah: r.total_wrong,
      kosong: r.total_empty,
      essay_total: essayTotal,
      essay_graded: essayGraded,
      essay_grading_status: essayStatus,
      status_essay: statusEssay,
      nilai_akhir: Number(r.final_score),
      status_lulus:
        kkm === null ? r.passing_status : Number(r.final_score) >= kkm ? 'Lulus' : 'Belum Lulus',
      integritas: r.integrity_status,
      pelanggaran: r.violations_count,
      waktu_selesai: new Date(r.completed_at).toLocaleString('id-ID'),
    };
  });
}

export function exportScoresToExcel(
  rows: ScoreExportRow[],
  institution: InstitutionSettings
): void {
  const formatted = rows.map((r, idx) => ({
    No: idx + 1,
    'Nomor Peserta': r.no_peserta,
    'Nama Peserta': r.nama_peserta,
    Kelas: r.kelas,
    'Mata Pelajaran': r.mata_pelajaran,
    KKM: r.kkm ?? '-',
    Benar: r.benar,
    Salah: r.salah,
    Kosong: r.kosong,
    'Status Essay': r.status_essay,
    'Nilai Akhir': r.nilai_akhir,
    'Status Kelulusan': r.status_lulus,
    Integritas: r.integritas,
    Pelanggaran: r.pelanggaran,
    'Waktu Selesai': r.waktu_selesai,
  }));

  const ws = XLSX.utils.json_to_sheet(formatted);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Rekap Nilai');
  const safeName = institution.exam_event_name.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  XLSX.writeFile(wb, `rekap-nilai-${safeName}.xlsx`);
}

export function exportScoresToPDF(
  rows: ScoreExportRow[],
  institution: InstitutionSettings
): void {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  doc.setFontSize(14);
  doc.text(`Rekapitulasi Nilai CBT — ${institution.exam_event_name}`, 14, 15);
  doc.setFontSize(10);
  doc.text(
    `${institution.school_name} | Tahun Pelajaran ${institution.academic_year}`,
    14,
    22
  );

  autoTable(doc, {
    startY: 27,
    head: [
      [
        'No',
        'No. Peserta',
        'Nama Peserta',
        'Kelas',
        'Mata Pelajaran',
        'B',
        'S',
        'K',
        'Essay',
        'Nilai',
        'Status',
        'Integritas',
      ],
    ],
    body: rows.map((r, i) => [
      i + 1,
      r.no_peserta,
      r.nama_peserta,
      r.kelas,
      r.mata_pelajaran,
      r.benar,
      r.salah,
      r.kosong,
      r.status_essay,
      r.nilai_akhir.toFixed(2),
      r.status_lulus,
      r.integritas,
    ]),
    styles: { fontSize: 8.5 },
    headStyles: { fillColor: [30, 41, 59] },
  });

  doc.save('rekap-nilai-cbt.pdf');
}

export function exportStudentReceiptPDF(params: {
  institution: InstitutionSettings;
  participant: Participant;
  exam: Exam;
  result: ExamResult;
  kkmScore?: number;
}): void {
  const { institution, participant, exam, result, kkmScore } = params;
  const effectiveKkm = kkmScore ?? institution.kkm_score;
  const essayTotal = Number(result.essay_total ?? 0);
  const essayPending = essayTotal > 0 && result.essay_grading_status === 'pending';
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });

  doc.setFontSize(15);
  doc.text('BUKTI HASIL UJIAN BERBASIS KOMPUTER (CBT)', 20, 22);
  doc.setFontSize(11);
  doc.text(institution.school_name, 20, 29);
  doc.text(`${institution.exam_event_name} · Tahun Pelajaran ${institution.academic_year}`, 20, 35);

  doc.setDrawColor(148, 163, 184);
  doc.line(20, 40, 190, 40);

  const bodyRows: [string, string][] = [
    ['Nomor Peserta', participant.exam_number],
    ['Nama Lengkap', participant.full_name],
    ['Tempat, Tanggal Lahir', [participant.birth_place, participant.birth_date].filter(Boolean).join(', ') || '-'],
    ['Kelas / Rombel', participant.class_name],
    ['Mata Pelajaran', exam.subject_name],
    ['Judul Ujian', exam.title],
    ['Total Soal', String(result.total_questions)],
    ['Jawaban Benar (PG)', String(result.total_correct)],
    ['Jawaban Salah (PG)', String(result.total_wrong)],
    ['Tidak Dijawab', String(result.total_empty)],
  ];

  if (essayTotal > 0) {
    bodyRows.push([
      'Status Koreksi Essay',
      essayPending
        ? `Menunggu koreksi guru (${result.essay_graded ?? 0}/${essayTotal} soal)`
        : `Sudah dikoreksi (${result.essay_graded ?? essayTotal}/${essayTotal} soal)`,
    ]);
  }

  bodyRows.push(
    [
      essayPending ? 'Nilai Sementara (Skala 0-100)' : 'Nilai Akhir (Skala 0-100)',
      Number(result.final_score).toFixed(2),
    ],
    [
      'Status Kelulusan (KKM ' + effectiveKkm + ')',
      essayPending ? 'Menunggu Koreksi Essay' : result.passing_status,
    ],
    ['Status Integritas', `${result.integrity_status} (${result.violations_count} pelanggaran)`],
    ['Waktu Selesai', new Date(result.completed_at).toLocaleString('id-ID')]
  );

  autoTable(doc, {
    startY: 46,
    theme: 'grid',
    head: [['Keterangan', 'Detail']],
    body: bodyRows,
    headStyles: { fillColor: [15, 23, 42] },
    styles: { fontSize: 10 },
  });

  doc.save(`bukti-ujian-${participant.exam_number}.pdf`);
}
