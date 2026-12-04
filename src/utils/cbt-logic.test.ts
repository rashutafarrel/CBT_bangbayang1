import test from 'node:test';
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import * as XLSX from 'xlsx';
import {
  formatTimeMMSS,
  generateExamToken,
  normalizeExamToken,
  normalizeExamSessionNumber,
  formatExamSessionLabel,
  sortExamsBySession,
  filterExamsBySession,
  normalizeTimeHHMM,
  evaluateExamScheduleWindow,
  formatDateYYYYMMDDInOffset,
  isExamVisibleOnStudentLogin,
  filterActiveTodayExams,
  formatExamWindowRange,
  formatRelativeSyncTime,
  calculateExamScore,
  randomizeQuestionOrder,
  filterQuestionIndices,
  evaluateAntiCheatViolation,
  normalizeBirthDateToDDMMYYYY,
  formatBirthInfo,
  parseParticipantImportRows,
  parseQuestionImportRows,
  normalizeQuestionType,
  isAnswerEntryFilled,
} from './cbt-logic';
import { buildParticipantTemplateWorkbook } from '../lib/export-utils';
import { parseMathSegments } from './katex-utils';
import { buildQuestionRowsWithImages } from './xlsx-images';

test('formatTimeMMSS formats seconds cleanly with zero padding', () => {
  assert.equal(formatTimeMMSS(0), '00:00');
  assert.equal(formatTimeMMSS(65), '01:05');
  assert.equal(formatTimeMMSS(5400), '90:00');
  assert.equal(formatTimeMMSS(-10), '00:00');
});

test('generateExamToken produces 6-char unambiguous uppercase tokens and normalizeExamToken trims/uppercases', () => {
  const t1 = generateExamToken();
  const t2 = generateExamToken();
  assert.equal(t1.length, 6);
  assert.match(t1, /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6}$/);
  assert.match(t2, /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6}$/);
  assert.equal(normalizeExamToken('  ab7 k2m  '), 'AB7K2M');
});

test('calculateExamScore computes weighted scores and KKM passing status', () => {
  const questions = [
    { id: 'q1', correct_answer: 'A' as const, score_weight: 2 },
    { id: 'q2', correct_answer: 'B' as const, score_weight: 3 },
    { id: 'q3', correct_answer: 'C' as const, score_weight: 5 },
  ];

  const answers = {
    q1: { selected_option: 'A' as const }, // +2
    q2: { selected_option: 'D' as const }, // wrong
    // q3 empty
  };

  const res = calculateExamScore(questions, answers, 75);
  assert.equal(res.total_questions, 3);
  assert.equal(res.total_correct, 1);
  assert.equal(res.total_wrong, 1);
  assert.equal(res.total_empty, 1);
  assert.equal(res.final_score, 20);
  assert.equal(res.passing_status, 'Belum Lulus');

  const passingRes = calculateExamScore(
    questions,
    {
      q1: { selected_option: 'A' },
      q2: { selected_option: 'B' },
      q3: { selected_option: 'C' },
    },
    75
  );
  assert.equal(passingRes.final_score, 100);
  assert.equal(passingRes.passing_status, 'Lulus');
});

test('randomizeQuestionOrder is deterministic for a fixed seed and ordered when disabled', () => {
  const qs = [
    { id: 'q1', question_number: 1 },
    { id: 'q2', question_number: 2 },
    { id: 'q3', question_number: 3 },
    { id: 'q4', question_number: 4 },
    { id: 'q5', question_number: 5 },
  ];

  const ordered = randomizeQuestionOrder(qs, 'p1:e1', false);
  assert.deepEqual(
    ordered.map((q) => q.id),
    ['q1', 'q2', 'q3', 'q4', 'q5']
  );

  const shuffledA = randomizeQuestionOrder(qs, 'p1:e1', true);
  const shuffledB = randomizeQuestionOrder(qs, 'p1:e1', true);
  assert.deepEqual(
    shuffledA.map((q) => q.id),
    shuffledB.map((q) => q.id)
  );
  assert.equal(shuffledA.length, 5);
});

test('filterQuestionIndices filters answered, unanswered, and doubtful states accurately', () => {
  const ids = ['q1', 'q2', 'q3', 'q4'];
  const answers = {
    q1: { selected_option: 'A' as const, is_doubtful: false, updated_at: '' },
    q2: { selected_option: 'B' as const, is_doubtful: true, updated_at: '' },
    q3: { selected_option: null, is_doubtful: false, updated_at: '' },
  };

  assert.deepEqual(filterQuestionIndices(ids, answers, 'all'), [0, 1, 2, 3]);
  assert.deepEqual(filterQuestionIndices(ids, answers, 'answered'), [0]);
  assert.deepEqual(filterQuestionIndices(ids, answers, 'doubtful'), [1]);
  assert.deepEqual(filterQuestionIndices(ids, answers, 'unanswered'), [2, 3]);
});

test('evaluateAntiCheatViolation enforces >=5s grace and 3-strike force submit', () => {
  const underThreshold = evaluateAntiCheatViolation(0, 3.2, 'tab_switch');
  assert.equal(underThreshold.isViolation, false);
  assert.equal(underThreshold.action, 'none');

  const strike1 = evaluateAntiCheatViolation(0, 6, 'tab_switch');
  assert.equal(strike1.isViolation, true);
  assert.equal(strike1.newCount, 1);
  assert.equal(strike1.action, 'warn');

  const strike2 = evaluateAntiCheatViolation(1, 5, 'tab_switch');
  assert.equal(strike2.newCount, 2);
  assert.equal(strike2.action, 'warn');

  const strike3 = evaluateAntiCheatViolation(2, 7, 'tab_switch');
  assert.equal(strike3.newCount, 3);
  assert.equal(strike3.action, 'force_submit');
});

test('normalizeBirthDateToDDMMYYYY handles dd/mm/yyyy, separators, ISO, Excel serials, and rejects invalid dates', () => {
  assert.equal(normalizeBirthDateToDDMMYYYY('14/05/2011'), '14/05/2011');
  assert.equal(normalizeBirthDateToDDMMYYYY('5/8/2011'), '05/08/2011');
  assert.equal(normalizeBirthDateToDDMMYYYY('15-08-2011'), '15/08/2011');
  assert.equal(normalizeBirthDateToDDMMYYYY('2011-08-15'), '15/08/2011');
  // Excel serial 40770 = 2011-08-15
  assert.equal(normalizeBirthDateToDDMMYYYY(40770), '15/08/2011');
  // Leap year check
  assert.equal(normalizeBirthDateToDDMMYYYY('29/02/2012'), '29/02/2012');
  assert.equal(normalizeBirthDateToDDMMYYYY('29/02/2011'), null);
  assert.equal(normalizeBirthDateToDDMMYYYY('31/04/2011'), null);
  assert.equal(normalizeBirthDateToDDMMYYYY('08/15/2011'), null);
  assert.equal(normalizeBirthDateToDDMMYYYY('bukan-tanggal'), null);

  assert.equal(formatBirthInfo('Jakarta', '14/05/2011'), 'Jakarta, 14/05/2011');
  assert.equal(formatBirthInfo('Bandung', ''), 'Bandung');
  assert.equal(formatBirthInfo('', ''), '-');
});

test('parseParticipantImportRows normalizes birth place, dd/mm/yyyy dates, Excel serials, TTL fallback, and flags invalid dates', () => {
  const rows = [
    {
      'Nomor Peserta': '2026-101',
      'Nama Peserta': 'Siti Aminah',
      Kelas: 'IX-A',
      'Tempat Lahir': 'Jakarta',
      'Tanggal Lahir': '14/05/2011',
    },
    {
      'Nomor Peserta': '2026-101',
      'Nama Peserta': 'Siti Duplicate',
      Kelas: 'IX-A',
      'Tempat Lahir': 'Jakarta',
      'Tanggal Lahir': '14/05/2011',
    },
    {
      exam_number: '2026-102',
      full_name: 'Budi Santoso',
      class_name: 'IX-B',
      birth_place: 'Surabaya',
      birth_date: 40770, // Excel serial for 15/08/2011
    },
    {
      'Nomor Peserta': '2026-103',
      'Nama Peserta': 'Rina Kartika',
      Kelas: 'VIII-A',
      TTL: 'Bandung, 2-9-2012',
    },
    {
      'Nomor Peserta': '2026-104',
      'Nama Peserta': 'Invalid Tanggal',
      Kelas: 'VIII-B',
      'Tempat Lahir': 'Medan',
      'Tanggal Lahir': '31/02/2011',
    },
    { 'Nomor Peserta': '', 'Nama Peserta': 'Tanpa Nomor' },
  ];

  const { valid, errors, skippedDuplicates } = parseParticipantImportRows(rows);
  assert.equal(valid.length, 3);
  assert.equal(skippedDuplicates, 1);
  assert.equal(errors.length, 2);
  assert.deepEqual(valid[0], {
    exam_number: '2026-101',
    full_name: 'Siti Aminah',
    class_name: 'IX-A',
    birth_place: 'Jakarta',
    birth_date: '14/05/2011',
  });
  assert.deepEqual(valid[1], {
    exam_number: '2026-102',
    full_name: 'Budi Santoso',
    class_name: 'IX-B',
    birth_place: 'Surabaya',
    birth_date: '15/08/2011',
  });
  assert.deepEqual(valid[2], {
    exam_number: '2026-103',
    full_name: 'Rina Kartika',
    class_name: 'VIII-A',
    birth_place: 'Bandung',
    birth_date: '02/09/2012',
  });
  assert.equal(errors[0].rowNumber, 6);
  assert.equal(errors[1].rowNumber, 7);
});

test('buildParticipantTemplateWorkbook generates Template Peserta with Tempat Lahir, Tanggal Lahir dd/mm/yyyy, and guide sheet', () => {
  const wb = buildParticipantTemplateWorkbook();
  assert.deepEqual(wb.SheetNames, ['Template Peserta', 'Petunjuk Pengisian']);
  const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(wb.Sheets['Template Peserta']);
  assert.equal(rows.length, 2);
  assert.equal(rows[0]['Tempat Lahir'], 'Jakarta');
  assert.equal(rows[0]['Tanggal Lahir'], '14/05/2011');
  assert.equal(wb.Sheets['Template Peserta']['E2'].z, '@');
  const parsed = parseParticipantImportRows(rows);
  assert.equal(parsed.errors.length, 0);
  assert.equal(parsed.valid.length, 2);
});

test('parseMathSegments extracts inline and block KaTeX expressions cleanly', () => {
  const segments = parseMathSegments(
    'Diketahui energi $E = mc^2$ dan rumus kuadrat $$x = \\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a}$$ selesai.'
  );
  assert.equal(segments.length, 5);
  assert.deepEqual(segments[0], { type: 'text', content: 'Diketahui energi ' });
  assert.deepEqual(segments[1], { type: 'inline-math', content: 'E = mc^2' });
  assert.deepEqual(segments[2], { type: 'text', content: ' dan rumus kuadrat ' });
  assert.deepEqual(segments[3], {
    type: 'block-math',
    content: 'x = \\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a}',
  });
  assert.deepEqual(segments[4], { type: 'text', content: ' selesai.' });
});

test('parseQuestionImportRows parses Indonesian Excel question template (A-D) and flags invalid rows including key E', () => {
  const rows = [
    {
      'Nomor Soal': 1,
      Pertanyaan: 'Nilai dari $\\frac{1}{2} + \\frac{1}{4}$ adalah...',
      'Opsi A': '$\\frac{1}{4}$',
      'Opsi B': '$\\frac{3}{4}$',
      'Opsi C': '$1$',
      'Opsi D': '$\\frac{5}{4}$',
      'Kunci Jawaban': 'b',
      Bobot: 2,
    },
    {
      Pertanyaan: 'Baris tanpa nomor otomatis dan tanpa bobot',
      'Opsi A': 'Satu',
      'Opsi B': 'Dua',
      'Opsi C': 'Tiga',
      'Opsi D': 'Empat',
      'Kunci Jawaban': 'D',
    },
    {
      Pertanyaan: 'Baris kunci E ditolak karena hanya sampai D',
      'Opsi A': '1',
      'Opsi B': '2',
      'Opsi C': '3',
      'Opsi D': '4',
      'Kunci Jawaban': 'E',
    },
  ];

  const { valid, errors } = parseQuestionImportRows(rows);
  assert.equal(valid.length, 2);
  assert.equal(errors.length, 1);
  assert.equal(valid[0].correct_answer, 'B');
  assert.equal(valid[0].score_weight, 2);
  assert.equal(valid[1].question_number, 2);
  assert.equal(valid[1].score_weight, 1);
  assert.equal(errors[0].rowNumber, 4);
});

test('parseQuestionImportRows accepts image-only options and adjacent option image columns (A-D)', () => {
  const rows = [
    {
      'Nomor Soal': 1,
      Pertanyaan: 'Manakah grafik fungsi kuadrat $y = x^2$?',
      'Opsi A': '',
      'Gambar Opsi A': 'data:image/png;base64,AAAA',
      'Opsi B': 'Grafik B',
      'Gambar Opsi B': 'https://example.com/b.png',
      'Opsi C': '',
      'Gambar Opsi C': 'data:image/png;base64,CCCC',
      'Opsi D': '',
      'Gambar Opsi D': 'data:image/png;base64,DDDD',
      'Kunci Jawaban': 'A',
    },
  ];

  const { valid, errors } = parseQuestionImportRows(rows);
  assert.equal(errors.length, 0);
  assert.equal(valid.length, 1);
  assert.equal(valid[0].option_a, '');
  assert.equal(valid[0].option_a_image, 'data:image/png;base64,AAAA');
  assert.equal(valid[0].option_b, 'Grafik B');
  assert.equal(valid[0].option_b_image, 'https://example.com/b.png');
  assert.equal(valid[0].option_d_image, 'data:image/png;base64,DDDD');
});

test('buildQuestionRowsWithImages extracts embedded cell images (drawing anchors & Place-in-Cell) beside option columns A-D', async () => {
  // Build base XLSX workbook with adjacent Gambar Opsi A..D columns
  const ws = XLSX.utils.json_to_sheet([
    {
      'Nomor Soal': 1,
      Pertanyaan: 'Pilih gambar bangun ruang tabung:',
      'Gambar Soal': '',
      'Opsi A': '',
      'Gambar Opsi A': '',
      'Opsi B': 'Bola',
      'Gambar Opsi B': '',
      'Opsi C': 'Kerucut',
      'Gambar Opsi C': '',
      'Opsi D': '',
      'Gambar Opsi D': '',
      'Kunci Jawaban': 'A',
      Bobot: 2,
    },
  ]);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Template Soal');
  const baseBuf = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;

  // Inject OOXML drawing images at col 4 (Gambar Opsi A), col 6 (Gambar Opsi B),
  // plus Excel 365 Place-in-Cell (vm="1") at col 10 row 1 (K2 = Gambar Opsi D)
  const zip = await JSZip.loadAsync(baseBuf);
  const tinyPng = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
    'base64'
  );
  zip.file('xl/media/image1.png', tinyPng);
  zip.file('xl/media/image2.png', tinyPng);

  zip.file(
    'xl/worksheets/_rels/sheet1.xml.rels',
    `<?xml version="1.0" encoding="UTF-8"?>
    <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
      <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/drawing" Target="../drawings/drawing1.xml"/>
    </Relationships>`
  );
  zip.file(
    'xl/drawings/_rels/drawing1.xml.rels',
    `<?xml version="1.0" encoding="UTF-8"?>
    <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
      <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/image1.png"/>
    </Relationships>`
  );
  zip.file(
    'xl/drawings/drawing1.xml',
    `<?xml version="1.0" encoding="UTF-8"?>
    <xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
      <xdr:oneCellAnchor>
        <xdr:from><xdr:col>4</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>1</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from>
        <xdr:pic><xdr:blipFill><a:blip r:embed="rId1"/></xdr:blipFill></xdr:pic>
      </xdr:oneCellAnchor>
      <xdr:twoCellAnchor>
        <xdr:from><xdr:col>6</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>1</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from>
        <xdr:pic><xdr:blipFill><a:blip r:embed="rId1"/></xdr:blipFill></xdr:pic>
      </xdr:twoCellAnchor>
    </xdr:wsDr>`
  );

  // Add Place-in-Cell metadata for K2 (col 10, row 1 -> Gambar Opsi D)
  const sheetXml = await zip.file('xl/worksheets/sheet1.xml')!.async('string');
  zip.file(
    'xl/worksheets/sheet1.xml',
    sheetXml.replace(/<\/row>(?![\s\S]*<\/row>)/, '<c r="K2" vm="1"/></row>')
  );
  zip.file(
    'xl/metadata.xml',
    `<metadata><valueMetadata><bk><rc t="1" v="0"/></bk></valueMetadata></metadata>`
  );
  zip.file(
    'xl/richData/rdrichvalue.xml',
    `<rvData><rv s="0"><v>0</v></rv></rvData>`
  );
  zip.file(
    'xl/richData/richValueRel.xml',
    `<richValueRels xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><rel r:id="rId1"/></richValueRels>`
  );
  zip.file(
    'xl/richData/_rels/richValueRel.xml.rels',
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/image2.png"/></Relationships>`
  );

  const enrichedBytes = await zip.generateAsync({ type: 'uint8array' });
  const rows = await buildQuestionRowsWithImages(enrichedBytes);
  const { valid, errors } = parseQuestionImportRows(rows);

  assert.equal(errors.length, 0);
  assert.equal(valid.length, 1);
  assert.ok(valid[0].option_a_image.startsWith('data:image/png;base64,'));
  assert.ok(valid[0].option_b_image.startsWith('data:image/png;base64,'));
  assert.ok(valid[0].option_d_image.startsWith('data:image/png;base64,'));
});

test('exam session helpers normalize, label, sort, and separate Sesi 1 (Pelajaran A) and Sesi 2 (Pelajaran B)', () => {
  assert.equal(normalizeExamSessionNumber(undefined), 1);
  assert.equal(normalizeExamSessionNumber(1), 1);
  assert.equal(normalizeExamSessionNumber('1'), 1);
  assert.equal(normalizeExamSessionNumber(2), 2);
  assert.equal(normalizeExamSessionNumber('2'), 2);
  assert.equal(normalizeExamSessionNumber(99), 1);

  assert.equal(formatExamSessionLabel(1), 'Sesi 1');
  assert.equal(formatExamSessionLabel(2), 'Sesi 2');
  assert.equal(formatExamSessionLabel(undefined), 'Sesi 1');

  const exams = [
    { id: 'day1-b', subject_name: 'Pelajaran B', exam_date: '2026-11-25', session_number: 2, created_at: '2026-11-20T08:00:00Z' },
    { id: 'day2-a', subject_name: 'Pelajaran C', exam_date: '2026-11-26', session_number: 1, created_at: '2026-11-20T08:00:00Z' },
    { id: 'day1-a', subject_name: 'Pelajaran A', exam_date: '2026-11-25', session_number: 1, created_at: '2026-11-20T09:00:00Z' },
  ];

  const sorted = sortExamsBySession(exams);
  assert.deepEqual(
    sorted.map((e) => e.id),
    ['day1-a', 'day1-b', 'day2-a']
  );

  const sesi1 = filterExamsBySession(sorted, 1);
  const sesi2 = filterExamsBySession(sorted, 2);
  assert.deepEqual(
    sesi1.map((e) => e.subject_name),
    ['Pelajaran A', 'Pelajaran C']
  );
  assert.deepEqual(
    sesi2.map((e) => e.subject_name),
    ['Pelajaran B']
  );
  assert.equal(filterExamsBySession(sorted, 'all').length, 3);
});

test('normalizeTimeHHMM and formatExamWindowRange validate and format schedule windows cleanly', () => {
  assert.equal(normalizeTimeHHMM('07:30'), '07:30');
  assert.equal(normalizeTimeHHMM('09:45:00'), '09:45');
  assert.equal(normalizeTimeHHMM('23:59'), '23:59');
  assert.equal(normalizeTimeHHMM('7:30'), '');
  assert.equal(normalizeTimeHHMM('24:00'), '');
  assert.equal(normalizeTimeHHMM('12:75'), '');
  assert.equal(normalizeTimeHHMM(''), '');
  assert.equal(normalizeTimeHHMM(null), '');

  assert.equal(formatExamWindowRange('07:30', '09:30'), '07:30 – 09:30');
  assert.equal(formatExamWindowRange('07:30', null), 'Mulai 07:30');
  assert.equal(formatExamWindowRange(null, '09:30'), 'Tutup 09:30');
  assert.equal(formatExamWindowRange(null, null), '');
});

test('evaluateExamScheduleWindow enforces open/close boundaries in WIB (UTC+7) and allows unconstrained schedules', () => {
  // Schedule: 2026-11-25, 08:00 - 10:00 WIB (UTC+7 -> 01:00Z - 03:00Z)
  const schedule = {
    exam_date: '2026-11-25',
    open_time: '08:00',
    close_time: '10:00',
    tz_offset_minutes: 420,
  };

  const beforeOpen = new Date('2026-11-25T00:45:00.000Z').getTime(); // 07:45 WIB
  const duringWindow = new Date('2026-11-25T01:30:00.000Z').getTime(); // 08:30 WIB
  const atCloseEdge = new Date('2026-11-25T03:00:00.000Z').getTime(); // 10:00 WIB
  const afterClose = new Date('2026-11-25T03:00:01.000Z').getTime(); // 10:00:01 WIB

  assert.equal(evaluateExamScheduleWindow(schedule, beforeOpen).status, 'upcoming');
  assert.equal(evaluateExamScheduleWindow(schedule, duringWindow).status, 'open');
  assert.equal(evaluateExamScheduleWindow(schedule, atCloseEdge).status, 'open');
  assert.equal(evaluateExamScheduleWindow(schedule, afterClose).status, 'closed');

  const unconstrained = evaluateExamScheduleWindow(
    { exam_date: '2026-11-25', open_time: null, close_time: null, tz_offset_minutes: 420 },
    beforeOpen
  );
  assert.equal(unconstrained.status, 'open');
  assert.equal(unconstrained.hasWindow, false);
});

test('formatRelativeSyncTime classifies recent, aging, stale (>=120s), and missing sync timestamps', () => {
  const now = new Date('2026-11-25T08:00:00.000Z').getTime();

  const missing = formatRelativeSyncTime(null, now);
  assert.equal(missing.label, 'belum sinkron');
  assert.equal(missing.isStale, false);

  const fresh = formatRelativeSyncTime('2026-11-25T07:59:57.000Z', now);
  assert.equal(fresh.label, 'baru saja');
  assert.equal(fresh.isStale, false);

  const secondsAgo = formatRelativeSyncTime('2026-11-25T07:59:45.000Z', now);
  assert.equal(secondsAgo.label, '15 dtk lalu');
  assert.equal(secondsAgo.isStale, false);

  const staleMinutes = formatRelativeSyncTime('2026-11-25T07:57:00.000Z', now);
  assert.equal(staleMinutes.label, '3 mnt lalu');
  assert.equal(staleMinutes.isStale, true);
});

test('calculateExamScore handles mixed multiple-choice and essay questions across pending and graded states', () => {
  const questions = [
    { id: 'q1', question_type: 'multiple_choice' as const, correct_answer: 'A' as const, score_weight: 2 },
    { id: 'q2', question_type: 'multiple_choice' as const, correct_answer: 'B' as const, score_weight: 2 },
    { id: 'q3', question_type: 'essay' as const, correct_answer: null, score_weight: 6 },
  ];

  // Before teacher grades essay: PG contributes 2 / 10 = 20%, status pending
  const pendingScore = calculateExamScore(questions, {
    q1: { selected_option: 'A' },
    q2: { selected_option: 'C' },
    q3: { selected_option: null, answer_text: 'Penjelasan panjang siswa...' },
  });
  assert.equal(pendingScore.total_questions, 3);
  assert.equal(pendingScore.total_correct, 1);
  assert.equal(pendingScore.total_wrong, 1);
  assert.equal(pendingScore.total_empty, 0);
  assert.equal(pendingScore.essay_total, 1);
  assert.equal(pendingScore.essay_graded, 0);
  assert.equal(pendingScore.essay_grading_status, 'pending');
  assert.equal(pendingScore.final_score, 20);

  // After teacher grades essay with 5 out of 6 points
  const gradedScore = calculateExamScore(questions, {
    q1: { selected_option: 'A' },
    q2: { selected_option: 'C' },
    q3: { selected_option: null, answer_text: 'Penjelasan panjang siswa...', essay_score: 5 },
  });
  assert.equal(gradedScore.essay_total, 1);
  assert.equal(gradedScore.essay_graded, 1);
  assert.equal(gradedScore.essay_grading_status, 'graded');
  assert.equal(gradedScore.earned_weight, 7);
  assert.equal(gradedScore.total_weight, 10);
  assert.equal(gradedScore.final_score, 70);

  // Clamping above score_weight
  const clamped = calculateExamScore(questions, {
    q1: { selected_option: 'A' },
    q2: { selected_option: 'B' },
    q3: { selected_option: null, answer_text: 'Sempurna', essay_score: 99 },
  });
  assert.equal(clamped.final_score, 100);
});

test('filterQuestionIndices and isAnswerEntryFilled recognize filled vs blank essay answers', () => {
  assert.equal(normalizeQuestionType('essay'), 'essay');
  assert.equal(normalizeQuestionType('Uraian'), 'essay');
  assert.equal(normalizeQuestionType('PG'), 'multiple_choice');
  assert.equal(normalizeQuestionType(undefined), 'multiple_choice');

  assert.equal(isAnswerEntryFilled({ selected_option: null, answer_text: '   ' }), false);
  assert.equal(isAnswerEntryFilled({ selected_option: null, answer_text: 'Jawaban esai' }), true);

  const nowIso = '2026-11-26T00:00:00.000Z';
  const ids = ['q1', 'q2', 'q3', 'q4'];
  const answers = {
    q1: { selected_option: 'A' as const, is_doubtful: false, updated_at: nowIso },
    q2: { selected_option: null, answer_text: '   ', is_doubtful: false, updated_at: nowIso },
    q3: {
      selected_option: null,
      answer_text: 'Hukum Newton II adalah $F = m \\cdot a$',
      is_doubtful: true,
      updated_at: nowIso,
    },
    q4: {
      selected_option: null,
      answer_text: 'Jawaban essay final tanpa ragu.',
      is_doubtful: false,
      updated_at: nowIso,
    },
  };
  assert.deepEqual(filterQuestionIndices(ids, answers, 'answered'), [0, 3]);
  assert.deepEqual(filterQuestionIndices(ids, answers, 'unanswered'), [1]);
  assert.deepEqual(filterQuestionIndices(ids, answers, 'doubtful'), [2]);
});

test('parseQuestionImportRows parses mixed PG and Essay/Uraian Excel rows with rubric support', () => {
  const { valid, errors } = parseQuestionImportRows([
    {
      No: 1,
      'Tipe Soal': 'PG',
      'Pertanyaan (KaTeX)': 'Hasil $2+2$ adalah...',
      'Opsi A': '3',
      'Opsi B': '4',
      'Opsi C': '5',
      'Opsi D': '6',
      Kunci: 'B',
      Bobot: 2,
    },
    {
      No: 2,
      'Tipe Soal': 'Essay',
      'Pertanyaan (KaTeX)': 'Jelaskan proses fotosintesis pada tumbuhan hijau.',
      'Opsi A': '',
      'Opsi B': '',
      'Opsi C': '',
      'Opsi D': '',
      Kunci: '',
      'Rubrik / Kunci Essay': 'Menyebutkan klorofil, cahaya matahari, CO2, air, menghasilkan glukosa dan O2.',
      Bobot: 10,
    },
    {
      No: 3,
      'Tipe Soal': 'Uraian',
      'Pertanyaan (KaTeX)': 'Buktikan teorema Pythagoras.',
      Kunci: 'Minimal menjelaskan hubungan $a^2 + b^2 = c^2$',
      Bobot: 8,
    },
    {
      No: 4,
      'Tipe Soal': 'PG',
      'Pertanyaan (KaTeX)': 'PG tanpa kunci harus ditolak',
      'Opsi A': 'A',
      'Opsi B': 'B',
      'Opsi C': 'C',
      'Opsi D': 'D',
      Kunci: '',
      Bobot: 1,
    },
  ]);

  assert.equal(valid.length, 3);
  assert.equal(errors.length, 1);
  assert.equal(valid[0].question_type, 'multiple_choice');
  assert.equal(valid[0].correct_answer, 'B');
  assert.equal(valid[1].question_type, 'essay');
  assert.equal(valid[1].correct_answer, null);
  assert.equal(valid[1].score_weight, 10);
  assert.match(valid[1].essay_reference_answer, /klorofil/);
  assert.equal(valid[2].question_type, 'essay');
  assert.equal(valid[2].correct_answer, null);
  assert.match(valid[2].essay_reference_answer, /a\^2 \+ b\^2 = c\^2/);
});

test('filterActiveTodayExams shows only active exams scheduled for today that have not closed (WIB UTC+7)', () => {
  // 2026-12-04 09:45 WIB === 2026-12-04T02:45:00Z
  const nowWib0945 = Date.UTC(2026, 11, 4, 2, 45, 0);
  assert.equal(formatDateYYYYMMDDInOffset(nowWib0945, 420), '2026-12-04');

  // Verify midnight WIB rollover: 2026-12-03T17:05:00Z is already 2026-12-04 00:05 WIB
  const justAfterWibMidnight = Date.UTC(2026, 11, 3, 17, 5, 0);
  assert.equal(formatDateYYYYMMDDInOffset(justAfterWibMidnight, 420), '2026-12-04');

  const sampleExams = [
    // Past date (closed history like 2026-11-30) -> MUST HIDE
    { id: 'past-closed', is_active: true, exam_date: '2026-11-30', open_time: '08:00', close_time: '09:30', tz_offset_minutes: 420 },
    // Past date without explicit open/close window -> MUST HIDE
    { id: 'past-unconstrained', is_active: true, exam_date: '2026-12-03', open_time: null, close_time: null, tz_offset_minutes: 420 },
    // Future date -> MUST HIDE
    { id: 'future', is_active: true, exam_date: '2026-12-05', open_time: '08:00', close_time: '09:30', tz_offset_minutes: 420 },
    // Today, already closed at 09:30 (now is 09:45) -> MUST HIDE
    { id: 'today-closed', is_active: true, exam_date: '2026-12-04', open_time: '08:00', close_time: '09:30', tz_offset_minutes: 420 },
    // Today, inactive -> MUST HIDE
    { id: 'today-inactive', is_active: false, exam_date: '2026-12-04', open_time: '09:00', close_time: '11:00', tz_offset_minutes: 420 },
    // Today, currently open (09:00 - 11:00) -> SHOW
    { id: 'today-open', is_active: true, exam_date: '2026-12-04', open_time: '09:00', close_time: '11:00', tz_offset_minutes: 420 },
    // Today, upcoming Sesi 2 (10:00 - 11:30) -> SHOW
    { id: 'today-upcoming', is_active: true, exam_date: '2026-12-04', open_time: '10:00', close_time: '11:30', tz_offset_minutes: 420 },
    // Today, unconstrained (flexible time) -> SHOW
    { id: 'today-flexible', is_active: true, exam_date: '2026-12-04', open_time: null, close_time: null, tz_offset_minutes: 420 },
  ];

  const visible = filterActiveTodayExams(sampleExams, nowWib0945);
  assert.deepEqual(
    visible.map((ex) => ex.id),
    ['today-open', 'today-upcoming', 'today-flexible']
  );

  // At exact close edge (11:00:00 WIB), today-open is still visible; 1 minute later (11:01) it disappears
  const atCloseEdge = Date.UTC(2026, 11, 4, 4, 0, 0);
  const afterCloseEdge = Date.UTC(2026, 11, 4, 4, 1, 0);
  assert.equal(isExamVisibleOnStudentLogin(sampleExams[5], atCloseEdge), true);
  assert.equal(isExamVisibleOnStudentLogin(sampleExams[5], afterCloseEdge), false);
});



