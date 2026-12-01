const { spawn } = require('child_process');
const fs = require('fs/promises');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { StringDecoder } = require('string_decoder');

const envInt = (name, fallback) => {
  const n = parseInt(process.env[name], 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
};

// Programs that wait for keyboard input sit idle (almost no CPU), so they
// don't need a slot to be scarce -- 10 was easily exhausted by one class.
const MAX_CONCURRENT_RUNS = envInt('MAX_CONCURRENT_RUNS', 25);
// Wall-clock limit. Generous so students have time to type input; runaway
// loops are caught much sooner by the CPU-time limit below.
const RUN_TIMEOUT_MS = envInt('RUN_TIMEOUT_MS', 120000);
const CPU_LIMIT_SECONDS = envInt('CPU_LIMIT_SECONDS', 10);
const COMPILE_TIMEOUT_MS = envInt('COMPILE_TIMEOUT_MS', 20000);
const OUTPUT_LIMIT_BYTES = 1024 * 1024; // 1MB
const MEMORY_LIMIT_KB = 256 * 1024; // 256MB, enforced via `ulimit -v`
// Total processes/threads for the sandbox user (fork-bomb guard). Only
// enforced when runs execute as a non-root SANDBOX_UID -- the kernel ignores
// RLIMIT_NPROC for root.
const MAX_PROCESSES = envInt('MAX_PROCESSES', 1024);

// When set (see Dockerfile), user programs run as this unprivileged user, so
// they can't kill or tamper with the service itself, which runs as root.
const SANDBOX_UID = process.env.SANDBOX_UID ? parseInt(process.env.SANDBOX_UID, 10) : null;
const SANDBOX_GID = process.env.SANDBOX_GID ? parseInt(process.env.SANDBOX_GID, 10) : SANDBOX_UID;

let activeRuns = 0;

// Piped (non-tty) stdout is block-buffered by default for glibc/CPython
// programs, so a prompt printed without a trailing newline (e.g.
// `input("Enter a number: ")`) can sit in the buffer and never reach the
// client until it fills up. `-u` forces Python unbuffered; `stdbuf -o0 -e0`
// does the same for compiled C/C++ binaries via glibc's stdio. The JVM's
// System.out uses its own internal buffering (not glibc stdio), which
// stdbuf can't reach, so a bare `print()` right before a `Scanner` read can
// still lag until a `println`/flush/exit happens for Java specifically.
//
// `ulimitMemory`: the JVM and V8 reserve far more *virtual* address space
// than they use, so a 256MB `ulimit -v` makes them fail at startup ("Could
// not reserve enough space for object heap"). They get heap flags instead.
const LANGUAGES = {
  python: {
    fileName: 'main.py',
    ulimitMemory: true,
    run: (dir) => ['python3', ['-u', 'main.py'], dir],
  },
  javascript: {
    fileName: 'main.js',
    ulimitMemory: false,
    run: (dir) => ['node', ['--max-old-space-size=256', 'main.js'], dir],
  },
  c: {
    fileName: 'main.c',
    ulimitMemory: true,
    compile: (dir) => ['gcc', ['main.c', '-O2', '-o', 'a.out', '-lm'], dir],
    run: (dir) => ['stdbuf', ['-o0', '-e0', './a.out'], dir],
  },
  cpp: {
    fileName: 'main.cpp',
    ulimitMemory: true,
    compile: (dir) => ['g++', ['main.cpp', '-O2', '-o', 'a.out'], dir],
    run: (dir) => ['stdbuf', ['-o0', '-e0', './a.out'], dir],
  },
  java: {
    fileName: 'Main.java',
    ulimitMemory: false,
    compile: (dir) => ['javac', ['-J-Xmx512m', 'Main.java'], dir],
    run: (dir) => ['java', [
      '-Xmx256m', '-Xss16m', '-XX:+UseSerialGC', '-XX:TieredStopAtLevel=1',
      '-cp', dir, 'Main',
    ], dir],
  },
};

const sandboxIds = () =>
  SANDBOX_UID !== null && process.getuid && process.getuid() === 0
    ? { uid: SANDBOX_UID, gid: SANDBOX_GID }
    : {};

// Wraps the run command with a shell so `ulimit` applies resource ceilings to
// it. Only PATH (and HOME) is passed through as env, so a sandboxed program
// can never read this service's own secrets (SECRET_KEY, FRONT_END, ...).
// `detached` puts it in its own process group so kill() also takes down any
// processes it forked.
function spawnLimited(command, args, cwd, { ulimitMemory }) {
  const quoted = [command, ...args]
    .map((a) => `'${String(a).replace(/'/g, `'\\''`)}'`)
    .join(' ');
  const limits = [`ulimit -t ${CPU_LIMIT_SECONDS}`];
  if (ulimitMemory) limits.push(`ulimit -v ${MEMORY_LIMIT_KB}`);
  if (sandboxIds().uid !== undefined) limits.push(`ulimit -u ${MAX_PROCESSES}`);
  const wrapped = `${limits.join('; ')}; exec ${quoted}`;
  return spawn('bash', ['-c', wrapped], {
    cwd,
    env: { PATH: process.env.PATH, HOME: cwd },
    stdio: ['pipe', 'pipe', 'pipe'],
    detached: true,
    ...sandboxIds(),
  });
}

function killTree(child) {
  if (process.platform === 'win32') {
    // Local development only: no process groups on Windows.
    spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
    return;
  }
  try {
    process.kill(-child.pid, 'SIGKILL');
  } catch {
    try { child.kill('SIGKILL'); } catch { /* already gone */ }
  }
}

function compile(lang, dir) {
  const [cmd, args] = lang.compile(dir);
  return new Promise((resolve) => {
    const proc = spawn(cmd, args, { cwd: dir, detached: true, env: { PATH: process.env.PATH, HOME: dir } });
    let stderr = '';
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      killTree(proc);
    }, COMPILE_TIMEOUT_MS);
    const collect = (d) => {
      if (stderr.length < 64 * 1024) stderr += d;
    };
    proc.stdout.on('data', collect);
    proc.stderr.on('data', collect);
    proc.on('error', (err) => {
      clearTimeout(timer);
      resolve({ code: 1, stderr: err.message });
    });
    proc.on('close', (code) => {
      clearTimeout(timer);
      resolve(timedOut
        ? { code: 1, stderr: `Compilation timed out after ${COMPILE_TIMEOUT_MS / 1000}s` }
        : { code, stderr });
    });
  });
}

async function runCode({ language, code, onStdout, onStderr, onExit, onError }) {
  const lang = LANGUAGES[language];
  if (!lang) {
    onError('Unsupported language');
    return null;
  }
  if (activeRuns >= MAX_CONCURRENT_RUNS) {
    onError('Server is busy, please try again shortly');
    return null;
  }

  // Reserve the slot for the whole run, compile included, so a burst of
  // compiles can't bypass the concurrency limit.
  activeRuns += 1;
  let released = false;
  const release = () => {
    if (!released) {
      released = true;
      activeRuns -= 1;
    }
  };

  const dir = path.join(os.tmpdir(), `run-${crypto.randomUUID()}`);
  const cleanup = () => fs.rm(dir, { recursive: true, force: true }).catch(() => {});

  try {
    await fs.mkdir(dir, { recursive: true, mode: 0o700 });
    await fs.writeFile(path.join(dir, lang.fileName), code, 'utf-8');
  } catch (err) {
    release();
    await cleanup();
    onError(`Could not prepare the run: ${err.message}`);
    return null;
  }

  if (lang.compile) {
    const compileResult = await compile(lang, dir);
    if (compileResult.code !== 0) {
      release();
      await cleanup();
      onError(compileResult.stderr || 'Compilation failed');
      return null;
    }
  }

  // Hand the run directory to the sandbox user (programs may write files).
  const ids = sandboxIds();
  if (ids.uid !== undefined) {
    try {
      for (const name of await fs.readdir(dir)) {
        await fs.chown(path.join(dir, name), ids.uid, ids.gid);
      }
      await fs.chown(dir, ids.uid, ids.gid);
    } catch (err) {
      release();
      await cleanup();
      onError(`Could not prepare the run: ${err.message}`);
      return null;
    }
  }

  const [runCmd, runArgs] = lang.run(dir);
  const child = spawnLimited(runCmd, runArgs, dir, lang);

  let outputBytes = 0;
  let killedForOutput = false;
  let killedForTimeout = false;
  let killedByUser = false;
  let finished = false;

  // Writing to a program that already exited raises EPIPE asynchronously.
  // Without a listener that 'error' event crashes the whole service.
  child.stdin.on('error', () => {});

  const checkOutputLimit = (chunkLen) => {
    outputBytes += chunkLen;
    if (outputBytes > OUTPUT_LIMIT_BYTES && !killedForOutput) {
      killedForOutput = true;
      killTree(child);
    }
  };

  // Decoders keep multi-byte UTF-8 characters intact across chunk boundaries.
  const outDecoder = new StringDecoder('utf8');
  const errDecoder = new StringDecoder('utf8');
  child.stdout.on('data', (d) => {
    checkOutputLimit(d.length);
    if (!killedForOutput) onStdout(outDecoder.write(d));
  });
  child.stderr.on('data', (d) => {
    checkOutputLimit(d.length);
    if (!killedForOutput) onStderr(errDecoder.write(d));
  });

  const timeoutHandle = setTimeout(() => {
    killedForTimeout = true;
    killTree(child);
  }, RUN_TIMEOUT_MS);

  const finish = async () => {
    if (finished) return false;
    finished = true;
    clearTimeout(timeoutHandle);
    release();
    await cleanup();
    return true;
  };

  child.on('error', async (err) => {
    if (await finish()) onError(`Failed to start process: ${err.message}`);
  });

  child.on('close', async (code, signal) => {
    if (!(await finish())) return;
    if (killedForTimeout) {
      onError(`Timed out after ${RUN_TIMEOUT_MS / 1000}s`);
    } else if (killedForOutput) {
      onError('Output limit exceeded');
    } else if (signal === 'SIGXCPU' || (signal === 'SIGKILL' && !killedByUser)) {
      onError(`Time limit exceeded (${CPU_LIMIT_SECONDS}s of CPU) -- check for an infinite loop`);
    } else {
      onExit(code, signal);
    }
  });

  return {
    write(data) {
      if (finished || !child.stdin.writable) return;
      child.stdin.write(data);
    },
    kill() {
      killedByUser = true;
      killTree(child);
    },
  };
}

module.exports = { runCode, LANGUAGES };
