import React, { useEffect, useMemo, useState } from 'react';
import { Globe, Printer, Search } from 'lucide-react';
import QRCode from 'qrcode';
import type { AdminOverviewData } from '../../lib/api';

function getDefaultPortalUrl(): string {
  if (typeof window !== 'undefined' && window.location?.origin) {
    return window.location.origin;
  }
  return 'https://smpikhb.my.id';
}

interface AdminExamCardsTabProps {
  data: AdminOverviewData;
}

export const AdminExamCardsTab: React.FC<AdminExamCardsTabProps> = ({ data }) => {
  const { institution, participants } = data;
  const [search, setSearch] = useState('');
  const [selectedClass, setSelectedClass] = useState('all');
  const [portalUrl, setPortalUrl] = useState<string>(getDefaultPortalUrl);
  const [qrCodeUrl, setQrCodeUrl] = useState<string>('');

  const classOptions = useMemo(
    () =>
      Array.from(new Set(participants.map((participant) => participant.class_name).filter(Boolean))).sort(
        (a, b) => a.localeCompare(b, 'id')
      ),
    [participants]
  );

  const filteredParticipants = useMemo(() => {
    const query = search.trim().toLocaleLowerCase('id');
    return participants
      .filter(
        (participant) =>
          participant.is_active &&
          (selectedClass === 'all' || participant.class_name === selectedClass) &&
          (!query ||
            participant.full_name.toLocaleLowerCase('id').includes(query) ||
            participant.exam_number.toLocaleLowerCase('id').includes(query))
      )
      .sort((a, b) => a.full_name.localeCompare(b.full_name, 'id'));
  }, [participants, search, selectedClass]);

  const participantPages = useMemo(() => {
    const pages: typeof filteredParticipants[] = [];
    for (let index = 0; index < filteredParticipants.length; index += 6) {
      pages.push(filteredParticipants.slice(index, index + 6));
    }
    return pages;
  }, [filteredParticipants]);

  const effectivePortalUrl = portalUrl.trim() || getDefaultPortalUrl();

  useEffect(() => {
    let cancelled = false;
    const generateQr = async () => {
      try {
        const dataUrl = await QRCode.toDataURL(effectivePortalUrl, {
          width: 220,
          margin: 1,
          errorCorrectionLevel: 'M',
          color: { dark: '#0f172a', light: '#ffffff' },
        });
        if (!cancelled) setQrCodeUrl(dataUrl);
      } catch {
        if (!cancelled) setQrCodeUrl('');
      }
    };
    void generateQr();
    return () => {
      cancelled = true;
    };
  }, [effectivePortalUrl]);

  return (
    <div className="cards-print-root space-y-6">
      <div className="cards-print-controls flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-slate-900 dark:text-slate-50">
            Cetak Kartu Peserta Ujian
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
            Pratinjau kartu peserta format A4 berisi 6 kartu per halaman dengan QR Code menuju portal ujian siswa.
          </p>
        </div>
        <button
          type="button"
          onClick={() => window.print()}
          disabled={filteredParticipants.length === 0}
          className="h-10 px-4 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-45 text-white text-sm font-semibold inline-flex items-center gap-2 transition-colors cursor-pointer disabled:cursor-not-allowed whitespace-nowrap"
        >
          <Printer className="w-4 h-4" />
          <span>Cetak Kartu ({filteredParticipants.length})</span>
        </button>
      </div>

      <div className="cards-print-controls bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex flex-wrap items-center gap-3">
        <label className="relative w-full md:w-72">
          <Search className="w-4 h-4 text-slate-400 dark:text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Cari nama atau nomor peserta"
            aria-label="Cari nama atau nomor peserta untuk kartu"
            className="w-full h-10 pl-9 pr-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20"
          />
        </label>
        <select
          value={selectedClass}
          onChange={(event) => setSelectedClass(event.target.value)}
          aria-label="Filter kelas kartu peserta"
          className="h-10 px-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20"
        >
          <option value="all">Semua Kelas</option>
          {classOptions.map((className) => (
            <option key={className} value={className}>
              {className}
            </option>
          ))}
        </select>
        <label className="relative flex-1 min-w-60">
          <Globe className="w-4 h-4 text-slate-400 dark:text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="url"
            value={portalUrl}
            onChange={(event) => setPortalUrl(event.target.value)}
            placeholder="URL Portal Ujian untuk QR Code"
            aria-label="URL Portal Ujian untuk QR Code"
            className="w-full h-10 pl-9 pr-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-xs font-mono text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20"
          />
        </label>
        <span className="text-xs font-mono tabular-nums text-slate-600 dark:text-slate-400 whitespace-nowrap">
          {filteredParticipants.length} kartu · {participantPages.length} hal. A4
        </span>
      </div>

      {filteredParticipants.length === 0 ? (
        <div className="cards-print-controls bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-10 text-center text-sm text-slate-600 dark:text-slate-400">
          Tidak ada peserta aktif yang sesuai dengan pencarian atau filter kelas.
        </div>
      ) : (
        <div className="cards-sheet-wrap overflow-auto pb-6">
          {participantPages.map((pageParticipants, pageIndex) => (
            <section
              className="cards-sheet"
              aria-label={`Preview kartu peserta ujian A4 halaman ${pageIndex + 1}`}
              key={pageIndex}
            >
              {pageParticipants.map((participant) => (
                <article className="exam-card" key={participant.id}>
                  <div className="exam-card-accent" />
                  <div className="exam-card-header">
                    {institution.logo_url ? (
                      <img
                        className="exam-card-logo"
                        src={institution.logo_url}
                        alt={`Logo ${institution.school_name}`}
                        referrerPolicy="no-referrer"
                      />
                    ) : (
                      <div className="exam-card-logo-placeholder" aria-hidden="true">
                        {institution.school_name.slice(0, 1).toUpperCase()}
                      </div>
                    )}
                    <div className="exam-card-heading">
                      <p className="exam-card-school">{institution.school_name}</p>
                      <h2>KARTU PESERTA UJIAN</h2>
                      <p className="exam-card-event">{institution.exam_event_name}</p>
                    </div>
                  </div>

                  <div className="exam-card-body">
                    <div className="exam-card-qr-column">
                      <div className="exam-card-qr-frame">
                        {qrCodeUrl && (
                          <img
                            className="exam-card-qr"
                            src={qrCodeUrl}
                            alt={`QR Code menuju ${effectivePortalUrl}`}
                          />
                        )}
                      </div>
                      <p className="exam-card-scan">Scan untuk masuk ujian</p>
                    </div>
                    <div className="exam-card-details">
                      <div><span>Nama</span><strong>{participant.full_name}</strong></div>
                      <div><span>Kelas</span><strong>{participant.class_name || '-'}</strong></div>
                      <div><span>No. Peserta</span><strong>{participant.exam_number}</strong></div>
                      <div>
                        <span>Tempat, Tgl Lahir</span>
                        <strong>
                          {[participant.birth_place, participant.birth_date].filter(Boolean).join(', ') || '-'}
                        </strong>
                      </div>
                    </div>
                  </div>
                  <div className="exam-card-bottom-accent" />
                </article>
              ))}
            </section>
          ))}
        </div>
      )}
    </div>
  );
};
