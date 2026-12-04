# Cloudflare Pages deployment

## 1. Prepare Supabase

For a brand-new Supabase project, you can run `supabase/fresh_install.sql` once in the Supabase SQL Editor. For an existing database, run `supabase/schema.sql`, then `supabase/migrations/20261117_cloudflare_pages.sql`, `supabase/migrations/20261118_mata_pelajaran.sql`, `supabase/migrations/20261118_subject_kkm_grading.sql`, `supabase/migrations/20261124_audit_fixes.sql`, `supabase/migrations/20261124_autosave_120_optimization.sql`, `supabase/migrations/20261125_exam_sessions_number.sql`, `supabase/migrations/20261125_exam_proctor_controls.sql`, `supabase/migrations/20261125_session_tokens.sql`, and `supabase/migrations/20261126_essay_questions.sql` manually in order. The application does not apply schema changes to a remote project. The migrations remove the old plaintext/default admin PIN, restrict direct table access to server-side requests, support subject-linked questions, essay/uraian grading, and KKM grading with server-side deadline enforcement, add revision-safe batched autosave and atomic submission RPCs, add exam session grouping (Sesi 1 & Sesi 2) with per-session active tokens, add proctor time-extension / sync tracking / automatic open-close schedules / score visibility controls, add transactional bulk import/reset/rate-limit RPCs, and configure the public-read `cbt-assets` Storage bucket.

Existing records in a local `data/cbt-store.json` are not copied automatically. Import participants, exams, and questions through the administrator UI after setting up the database.

## 2. Configure Pages

Connect the repository in Cloudflare Pages and set these values in **Build configuration** (the Pages dashboard, not `wrangler.jsonc`):

- Build command: `npm run build`
- Build output directory: `dist`
- Root directory: repository root (the `functions` directory must remain at the root)
- Node.js version: `22` (automatically configured via `.nvmrc`, or set `NODE_VERSION=22` in build environment variables)

The deployed hostname should be `*.pages.dev` (or a custom domain attached to that Pages project). A `*.workers.dev` hostname indicates a regular Cloudflare Worker deployment; it will not automatically include this Pages `functions` directory. Create/deploy a **Pages** project from the GitHub repository rather than deploying the built `dist` assets as a Worker.

Add these values in **Settings → Variables and Secrets** for the production environment (and preview environments if they should access the same database):

- `SUPABASE_URL`: the Supabase project URL.
- `SUPABASE_SECRET_KEY`: a Supabase server secret key. `SUPABASE_SERVICE_ROLE_KEY` is also supported for projects using the legacy service-role JWT. Set one server key only; never use an `sb_publishable_` or anon key.
- `ADMIN_PIN`: a private initial administrator PIN. An administrator may change it from the UI; the replacement is stored as a keyed hash in `institution_settings`.
- `ADMIN_SESSION_SECRET`: a private random secret of at least 32 characters used to sign administrator cookies and PIN hashes.

Set secrets as encrypted secrets, not `VITE_*` variables. Do not put credentials in the repository. `GEMINI_API_KEY` and `APP_URL` are not currently used by this application; no value for either is required.
Keep `ADMIN_SESSION_SECRET` stable: rotating it invalidates current sessions and hashes for a PIN changed in the UI. To recover to the configured `ADMIN_PIN` after rotating it, clear `institution_settings.admin_pin_hash` in Supabase.

## 3. Run Pages Functions locally

Copy `.dev.vars.example` to `.dev.vars`, replace the placeholders with local secrets, then run `npm run dev`. This builds the Vite frontend and starts Wrangler Pages with the root `functions` routes. After building, `npm run preview` also serves through Wrangler Pages. `.dev.vars` and local `.env` files are ignored by Git. `npm run dev:vite` is only for frontend-only Vite work and does not provide API routes.

## 4. Deploy

Push the application to a GitHub branch and select that repository/branch in Cloudflare Pages. Configure the build command/output directory above, add the production secrets, and let Pages build the branch. For later releases, push or merge changes to the connected branch; Pages will create a deployment. Do not deploy until the SQL has been run and the required secrets are set.

## 5. Integrasi Monitoring Pengawas (`https://ujian-smpikhb.cloud.run/pengawas/login` & Android)

Aplikasi CBT ini menyediakan API khusus pengawas (`/api/proctor/*`) yang terpisah dari sesi Admin (`/api/admin/*`). Endpoint ini hanya mengakses data monitoring, token Sesi 1/2, tambah waktu, paksa selesai, dan reset sesi—tanpa akses ke Bank Soal, kunci jawaban, atau pengaturan Admin.

### Environment Variables di Cloudflare Pages (CBT)

- `PROCTOR_API_KEY`: kunci rahasia server minimal 24 karakter acak (wajib disimpan sebagai encrypted secret; jangan taruh di frontend atau APK Android).
- `PROCTOR_ALLOWED_ORIGINS`: daftar domain web pengawas yang diizinkan, dipisahkan koma (default: `https://ujian-smpikhb.cloud.run`).
- `PROCTOR_ALLOW_TOKEN_REGENERATE`: `true` (default) atau `false` jika hanya Admin CBT yang boleh mengacak token sesi.
- `PROCTOR_ALLOW_RESET_PARTICIPANT`: `true` (default) atau `false` jika pengawas tidak diizinkan mereset peserta.

### Pola Integrasi (Server-to-Server Proxy)

Backend `https://ujian-smpikhb.cloud.run` memverifikasi sesi login role `pengawas` dari `/pengawas/login` (maupun dari aplikasi Android pengawas), lalu meneruskan request ke CBT dengan header:

```http
Authorization: Bearer <PROCTOR_API_KEY>
```

### Daftar Endpoint `/api/proctor/*`

1. `GET /api/proctor/monitoring`
   - Query filter opsional: `exam_id` (UUID), `session_number` (`1` atau `2`), `class_name` (bisa dipisah koma, mis. `IX-A,IX-B`), `status` (`all` | `sedang_ujian` | `macet_sinkron` | `ada_pelanggaran` | `selesai` | `belum_mulai`), `search` (nama/no peserta/kelas).
   - Mengembalikan `server_time`, `institution`, `permissions`, `session_tokens` (Sesi 1 & 2), `summary` (5 KPI), `classes`, `exams`, dan `rows`.
2. `POST /api/proctor/session-tokens/:sessionNumber/regenerate` (`1` atau `2`)
   - Mengacak ulang token Sesi 1 atau Sesi 2.
3. `POST /api/proctor/sessions/:sessionId/extend-time`
   - Body JSON: `{ "add_minutes": 10 }` (1–180 menit) untuk 1 peserta.
4. `POST /api/proctor/exams/:examId/extend-time`
   - Body JSON: `{ "add_minutes": 15 }` (1–180 menit) untuk semua peserta aktif pada 1 jadwal ujian.
5. `POST /api/proctor/sessions/:sessionId/force-submit`
   - Memaksa selesai sesi peserta dan langsung menilai jawaban yang sudah tersimpan.
6. `POST /api/proctor/reset-participant`
   - Body JSON: `{ "participant_id": "<uuid>", "exam_id": "<uuid>" }`.

