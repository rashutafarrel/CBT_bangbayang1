import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const FORWARDED_BINDINGS = [
  'SUPABASE_URL',
  'SUPABASE_SECRET_KEY',
  'SUPABASE_SERVICE_ROLE_KEY',
  'ADMIN_PIN',
  'ADMIN_SESSION_SECRET',
  'PROCTOR_API_KEY',
  'PROCTOR_ALLOWED_ORIGINS',
  'PROCTOR_ALLOW_TOKEN_REGENERATE',
  'PROCTOR_ALLOW_RESET_PARTICIPANT',
];

function resolveBin(name) {
  const binName = process.platform === 'win32' ? `${name}.cmd` : name;
  const localBin = path.resolve(process.cwd(), 'node_modules', '.bin', binName);
  return fs.existsSync(localBin) ? localBin : binName;
}

function runCommand(command, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      stdio: 'inherit',
      env: process.env,
      shell: process.platform === 'win32',
    });

    const forwardSignal = (signal) => {
      if (!child.killed) {
        child.kill(signal);
      }
    };

    process.on('SIGINT', forwardSignal);
    process.on('SIGTERM', forwardSignal);

    child.on('error', (error) => {
      process.off('SIGINT', forwardSignal);
      process.off('SIGTERM', forwardSignal);
      reject(error);
    });

    child.on('exit', (code, signal) => {
      process.off('SIGINT', forwardSignal);
      process.off('SIGTERM', forwardSignal);
      if (signal) {
        process.kill(process.pid, signal);
        return;
      }
      resolve(code ?? 0);
    });
  });
}

function parseArgs(argv) {
  let shouldBuild = false;
  let hasIp = false;
  let hasPort = false;
  const explicitBindings = new Set();
  const wranglerArgs = [];

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];

    if (arg === '--build') {
      shouldBuild = true;
      continue;
    }

    if (arg === '--host' || arg === '-H') {
      hasIp = true;
      const next = argv[i + 1];
      if (next && !next.startsWith('-')) {
        wranglerArgs.push('--ip', next);
        i++;
      } else {
        wranglerArgs.push('--ip', '0.0.0.0');
      }
      continue;
    }

    if (arg.startsWith('--host=')) {
      hasIp = true;
      wranglerArgs.push('--ip', arg.slice('--host='.length) || '0.0.0.0');
      continue;
    }

    if (arg === '--ip') {
      hasIp = true;
      wranglerArgs.push(arg);
      if (argv[i + 1] && !argv[i + 1].startsWith('-')) {
        wranglerArgs.push(argv[++i]);
      }
      continue;
    }

    if (arg.startsWith('--ip=')) {
      hasIp = true;
      wranglerArgs.push(arg);
      continue;
    }

    if (arg === '--port' || arg === '-p') {
      hasPort = true;
      const next = argv[i + 1];
      if (next && !next.startsWith('-')) {
        wranglerArgs.push('--port', next);
        i++;
      }
      continue;
    }

    if (arg.startsWith('--port=')) {
      hasPort = true;
      wranglerArgs.push('--port', arg.slice('--port='.length));
      continue;
    }

    if (arg === '--binding' || arg === '-b') {
      wranglerArgs.push(arg);
      const next = argv[i + 1];
      if (next) {
        const key = next.split('=')[0];
        if (key) explicitBindings.add(key);
        wranglerArgs.push(next);
        i++;
      }
      continue;
    }

    if (arg.startsWith('--binding=')) {
      const value = arg.slice('--binding='.length);
      const key = value.split('=')[0];
      if (key) explicitBindings.add(key);
      wranglerArgs.push(arg);
      continue;
    }

    wranglerArgs.push(arg);
  }

  if (!hasIp) {
    wranglerArgs.push('--ip', '0.0.0.0');
  }
  if (!hasPort) {
    wranglerArgs.push('--port', process.env.PORT || '3000');
  }

  for (const key of FORWARDED_BINDINGS) {
    const rawValue = process.env[key];
    const value = rawValue ? rawValue.trim() : '';
    const isPlaceholder =
      !value ||
      /^(MY_|YOUR_|REPLACE_|CHANGE_ME|PLACEHOLDER|EXAMPLE|TODO|<.+>)/i.test(value) ||
      /YOUR_PROJECT_ID/i.test(value);
    if (!isPlaceholder && !explicitBindings.has(key)) {
      wranglerArgs.push('--binding', `${key}=${value}`);
    }
  }

  return { shouldBuild, wranglerArgs };
}

async function main() {
  const { shouldBuild, wranglerArgs } = parseArgs(process.argv.slice(2));

  if (shouldBuild) {
    const buildExitCode = await runCommand(resolveBin('vite'), ['build']);
    if (buildExitCode !== 0) {
      process.exit(buildExitCode);
    }
  }

  const exitCode = await runCommand(resolveBin('wrangler'), ['pages', 'dev', 'dist', ...wranglerArgs]);
  process.exit(exitCode);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
