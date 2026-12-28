'use strict';
/**
 * Pure builders for `docker run` argument arrays.
 * Kept separate from execution so the security flags are unit-testable
 * without a Docker daemon. Arguments are passed to spawn() as an array,
 * never through a shell, so submission-controlled values cannot inject
 * extra docker flags.
 */

const CPU_LIMIT = process.env.SANDBOX_CPUS || '0.5';
const PIDS_LIMIT = process.env.SANDBOX_PIDS_LIMIT || '30';

const IMAGES = {
  cpp: 'gcc:latest',
  python: 'python:3.11-slim',
  javascript: 'node:18-alpine',
};

function baseRunArgs({ name, memoryLimitMb, cpus = CPU_LIMIT, pidsLimit = PIDS_LIMIT }) {
  const mem = `${memoryLimitMb}m`;
  return [
    'run', '--rm',
    '--name', name,
    '--network', 'none',
    '--cpus', String(cpus),
    '--memory', mem,
    '--memory-swap', mem,
    '--pids-limit', String(pidsLimit),
    '--read-only',
    '--tmpfs', '/tmp:rw,noexec,nosuid,size=16m',
    '--cap-drop', 'ALL',
    '--security-opt', 'no-new-privileges',
    '--user', '65534:65534',
  ];
}

/** Compile step gets the same isolation as execution (previously it had none). */
function buildCompileArgs({ submissionId, tempDir, sourceFileName, binaryName, memoryLimitMb = 512, cpus = CPU_LIMIT }) {
  // Compilation needs a writable /app for the output binary, so this one
  // mount is rw; everything else (network, cpu, memory, pids, caps) is locked.
  const args = baseRunArgs({ name: `compile_${submissionId}`, memoryLimitMb, cpus })
    .filter((a) => a !== '--read-only');
  return [
    ...args,
    '-v', `${tempDir}:/app`,
    IMAGES.cpp,
    'timeout', '10s', 'g++', '-O2', '-std=c++17', `/app/${sourceFileName}`, '-o', `/app/${binaryName}`,
  ];
}

function buildRunArgs({ submissionId, index, language, tempDir, sourceFileName, binaryName, inputFileName, timeLimitMs, memoryLimitMb, cpus = CPU_LIMIT }) {
  const timeLimitSec = (timeLimitMs / 1000).toFixed(1);
  const args = baseRunArgs({ name: `sandbox_${submissionId}_${index}`, memoryLimitMb, cpus });
  const inputMount = ['-v', `${tempDir}/${inputFileName}:/app/input.txt:ro`];

  if (language === 'cpp') {
    return [...args, '-v', `${tempDir}/${binaryName}:/app/main:ro`, ...inputMount,
      IMAGES.cpp, 'sh', '-c', `timeout ${timeLimitSec}s /app/main < /app/input.txt`];
  }
  if (language === 'python') {
    return [...args, '-v', `${tempDir}/${sourceFileName}:/app/main.py:ro`, ...inputMount,
      IMAGES.python, 'sh', '-c', `timeout ${timeLimitSec}s python /app/main.py < /app/input.txt`];
  }
  if (language === 'javascript') {
    return [...args, '-v', `${tempDir}/${sourceFileName}:/app/main.js:ro`, ...inputMount,
      IMAGES.javascript, 'sh', '-c', `timeout ${timeLimitSec}s node /app/main.js < /app/input.txt`];
  }
  throw new Error(`Unsupported runtime language: ${language}`);
}

module.exports = { buildCompileArgs, buildRunArgs, baseRunArgs, IMAGES, CPU_LIMIT, PIDS_LIMIT };
