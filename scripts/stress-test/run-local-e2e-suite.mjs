/**
 * Self-contained End-to-End Local Development Stress Test Orchestrator.
 *
 * Boots:
 *  1. Local PostgREST SQLite WAL Dev DB on 127.0.0.1:54321
 *  2. Real Cloudflare Pages Functions runtime (`wrangler pages dev dist`) on 127.0.0.1:3100
 *
 * Runs real concurrent HTTP load tests (120 & 150 students, all 10 scenarios) and cleans up
 * temporary processes and SQLite files automatically.
 */

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const DEV_DB_PORT = 54321;
const DEV_APP_PORT = 3100;
const DEV_KEY = 'sb_secret_local_dev_stress_key';
const DEV_SESSION_SECRET = 'dev_stress_secret_key_for_local_e2e_testing_only_32b';
const DB_PATH = '/tmp/cbt-stress-dev.sqlite';
const MANIFEST_PATH = '/tmp/cbt-stress-manifest.json';

function cleanupSqliteFiles() {
  for (const suffix of ['', '-wal', '-shm']) {
    const target = `${DB_PATH}${suffix}`;
    if (fs.existsSync(target)) {
      fs.rmSync(target, { force: true });
    }
  }
}

async function waitForHttp(url, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.status > 0) return;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Timeout waiting for ${url}`);
}

function runSubcommand(command, args, env) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      stdio: 'inherit',
      env: { ...process.env, ...env },
    });
    child.on('error', reject);
    child.on('exit', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`${command} ${args.join(' ')} exited with code ${code}`));
    });
  });
}

async function runProfile({ label, students, simulatedDbRttMs, dbMaxPool, reportPath }) {
  console.log(`\n>>> Starting E2E Profile: ${label} (students=${students}, db_rtt=${simulatedDbRttMs}ms, pool=${dbMaxPool}) <<<`);
  cleanupSqliteFiles();

  const dbProc = spawn('bun', ['scripts/stress-test/local-postgrest-server.mjs'], {
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...process.env,
      DEV_POSTGREST_PORT: String(DEV_DB_PORT),
      DEV_SUPABASE_SECRET_KEY: DEV_KEY,
      DEV_SQLITE_PATH: DB_PATH,
      SIMULATED_DB_RTT_MS: String(simulatedDbRttMs),
      DB_MAX_POOL: String(dbMaxPool),
    },
  });
  dbProc.stderr.on('data', (chunk) => process.stderr.write(chunk));

  const wranglerBin = path.resolve(process.cwd(), 'node_modules', '.bin', 'wrangler');
  const appProc = spawn(
    wranglerBin,
    [
      'pages',
      'dev',
      'dist',
      '--ip',
      '127.0.0.1',
      '--port',
      String(DEV_APP_PORT),
      '--binding',
      `SUPABASE_URL=http://127.0.0.1:${DEV_DB_PORT}`,
      '--binding',
      `SUPABASE_SECRET_KEY=${DEV_KEY}`,
      '--binding',
      'ADMIN_PIN=123456',
      '--binding',
      `ADMIN_SESSION_SECRET=${DEV_SESSION_SECRET}`,
    ],
    {
      stdio: ['ignore', 'pipe', 'pipe'],
      env: process.env,
    }
  );
  appProc.stderr.on('data', (chunk) => {
    const text = chunk.toString();
    if (/ERROR|Exception/i.test(text)) {
      process.stderr.write(`[wrangler] ${text}`);
    }
  });

  try {
    await waitForHttp(`http://127.0.0.1:${DEV_DB_PORT}/_dev_metrics`, 10000);
    await waitForHttp(`http://127.0.0.1:${DEV_APP_PORT}/api/health`, 25000);

    const commonEnv = {
      SUPABASE_URL: `http://127.0.0.1:${DEV_DB_PORT}`,
      SUPABASE_SECRET_KEY: DEV_KEY,
    };

    await runSubcommand(
      'node',
      [
        'scripts/stress-test/seed-dev-data.mjs',
        `--students=${students}`,
        '--questions=40',
        `--manifest=${MANIFEST_PATH}`,
      ],
      commonEnv
    );

    await runSubcommand(
      'node',
      [
        'scripts/stress-test/run-http-stress.mjs',
        `--base-url=http://127.0.0.1:${DEV_APP_PORT}`,
        `--students=${students}`,
        '--rounds=8',
        '--round-delay-ms=80',
        '--jitter-ms=60',
        `--manifest=${MANIFEST_PATH}`,
        `--report=${reportPath}`,
      ],
      commonEnv
    );
  } finally {
    appProc.kill('SIGTERM');
    dbProc.kill('SIGTERM');
    await new Promise((r) => setTimeout(r, 400));
    cleanupSqliteFiles();
  }
}

async function main() {
  if (!fs.existsSync(path.resolve(process.cwd(), 'dist', 'index.html'))) {
    await runSubcommand('npm', ['run', 'build'], {});
  }

  const profileArg = process.argv.find((a) => a.startsWith('--profile='));
  const selected = profileArg ? profileArg.slice('--profile='.length) : 'all';

  const profiles = [
    {
      id: '1',
      label: '120 SISWA (Local Baseline)',
      students: 120,
      simulatedDbRttMs: 0,
      dbMaxPool: 100,
      reportPath: '/tmp/cbt-stress-report-120-local.json',
    },
    {
      id: '2',
      label: '150 SISWA (Reserve Capacity Baseline)',
      students: 150,
      simulatedDbRttMs: 0,
      dbMaxPool: 100,
      reportPath: '/tmp/cbt-stress-report-150-local.json',
    },
    {
      id: '3',
      label: '150 SISWA (Cloud Postgres RTT 15ms + Pool Cap 60 — Free/Micro Bottleneck Test)',
      students: 150,
      simulatedDbRttMs: 15,
      dbMaxPool: 60,
      reportPath: '/tmp/cbt-stress-report-150-cloud-pool60.json',
    },
    {
      id: '4',
      label: '120 SISWA (Cloud Postgres RTT 15ms + Pool Cap 200 — Supabase Pro Target)',
      students: 120,
      simulatedDbRttMs: 15,
      dbMaxPool: 200,
      reportPath: '/tmp/cbt-stress-report-120-cloud-pool200.json',
    },
    {
      id: '5',
      label: '150 SISWA (Cloud Postgres RTT 15ms + Pool Cap 200 — Supabase Pro Reserve)',
      students: 150,
      simulatedDbRttMs: 15,
      dbMaxPool: 200,
      reportPath: '/tmp/cbt-stress-report-150-cloud-pool200.json',
    },
  ];

  for (const p of profiles) {
    if (selected === 'all' || selected === p.id) {
      await runProfile(p);
    }
  }
}

main().catch((err) => {
  console.error('[run-local-e2e-suite] Failed:', err);
  process.exit(1);
});
