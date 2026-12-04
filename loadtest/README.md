# Panduan Stress Test Backend CBT SMART SCHOOL (Target 120 & 150 Siswa)

> **PERINGATAN KESELAMATAN**
> - Selalu gunakan **Project Supabase Pengembangan (Dev)** — JANGAN pernah menjalankan stress test ke database ujian produksi.
> - JANGAN menjalankan stress test ke domain Cloudflare Pages produksi (`*.pages.dev` atau domain sekolah produksi). Skrip ini memiliki *safety guard* otomatis untuk memblokir domain produksi.
> - Semua peserta uji dibuat terisolasi dengan prefiks `STRESS-DEV-0001` s.d. `STRESS-DEV-0150` dan kelas `STRESS-DEV`.

## 1. Persiapan Environment Pengembangan (Supabase Dev)
1. Buat project Supabase terpisah khusus **Development/Staging**, lalu jalankan seluruh migrasi SQL berurutan (termasuk `20261124_autosave_120_optimization.sql`).
2. Pastikan `.dev.vars` (tidak pernah di-commit ke Git) berisi kredensial **Supabase Dev**:
   ```env
   SUPABASE_URL=https://<dev-project-ref>.supabase.co
   SUPABASE_SECRET_KEY=sb_secret_...
   ADMIN_PIN=123456
   ADMIN_SESSION_SECRET=dev_stress_secret_min_32_chars_random
   ```
3. Jalankan server pengembangan lokal:
   ```bash
   npm run dev
   ```

## 2. Seed Data Peserta Uji Terisolasi (150 Siswa + 40 Soal)
```bash
CONFIRM_DEV_SUPABASE_PROJECT=true \
SUPABASE_URL=https://<dev-project-ref>.supabase.co \
SUPABASE_SECRET_KEY=sb_secret_... \
node scripts/stress-test/seed-dev-data.mjs --students=150 --questions=40
```

## 3. Jalankan Stress Test (Opsi A: Node/Bun HTTP Runner — Tanpa Install k6)
### Target 120 Siswa Bersamaan
```bash
SUPABASE_URL=https://<dev-project-ref>.supabase.co \
SUPABASE_SECRET_KEY=sb_secret_... \
node scripts/stress-test/run-http-stress.mjs \
  --base-url=http://127.0.0.1:3000 \
  --students=120 \
  --rounds=8 \
  --round-delay-ms=200 \
  --report=/tmp/cbt-stress-120.json
```

### Uji Kapasitas Cadangan 150 Siswa Bersamaan
*(Seed ulang dulu agar sesi bersih, lalu jalankan `--students=150`)*
```bash
CONFIRM_DEV_SUPABASE_PROJECT=true \
SUPABASE_URL=https://<dev-project-ref>.supabase.co \
SUPABASE_SECRET_KEY=sb_secret_... \
node scripts/stress-test/seed-dev-data.mjs --students=150 --questions=40

SUPABASE_URL=https://<dev-project-ref>.supabase.co \
SUPABASE_SECRET_KEY=sb_secret_... \
node scripts/stress-test/run-http-stress.mjs \
  --base-url=http://127.0.0.1:3000 \
  --students=150 \
  --rounds=8 \
  --round-delay-ms=200 \
  --report=/tmp/cbt-stress-150.json
```

## 4. Jalankan Stress Test (Opsi B: k6)
```bash
# 120 VU (simulasi 30 detik nyata: set ROUND_SLEEP_SEC=30)
k6 run -e BASE_URL=http://127.0.0.1:3000 -e MANIFEST=/tmp/cbt-stress-manifest.json -e VUS=120 -e ROUND_SLEEP_SEC=5 loadtest/k6-cbt-stress.js

# 150 VU cadangan
k6 run -e BASE_URL=http://127.0.0.1:3000 -e MANIFEST=/tmp/cbt-stress-manifest.json -e VUS=150 -e ROUND_SLEEP_SEC=5 loadtest/k6-cbt-stress.js
```

## 5. Bersihkan Data Uji Terisolasi Setelah Selesai
```bash
CONFIRM_DEV_SUPABASE_PROJECT=true \
SUPABASE_URL=https://<dev-project-ref>.supabase.co \
SUPABASE_SECRET_KEY=sb_secret_... \
node scripts/stress-test/cleanup-dev-data.mjs
```
