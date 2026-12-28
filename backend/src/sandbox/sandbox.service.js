'use strict';
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { buildCompileArgs, buildRunArgs } = require('./dockerArgs');

const MAX_OUTPUT_BYTES = 1024 * 1024;

class DockerUnavailableError extends Error {
  constructor(message) {
    super(message);
    this.name = 'DockerUnavailableError';
    this.code = 'DOCKER_UNAVAILABLE';
  }
}

/**
 * Real executor. Runs untrusted code ONLY inside Docker containers built by
 * dockerArgs.js (--network none, --cpus 0.5, memory+pids limits, read-only,
 * cap-drop ALL, no-new-privileges, nobody user).
 * If Docker is missing/unreachable it throws DockerUnavailableError; it
 * never falls back to running code on the host.
 */
class SandboxService {
  constructor({ dockerBin = process.env.DOCKER_BIN || 'docker', tempDir } = {}) {
    this.dockerBin = dockerBin;
    this.tempDir = tempDir || path.resolve(__dirname, '../../temp');
    fs.mkdirSync(this.tempDir, { recursive: true });
    this.mode = 'docker';
  }

  runProcess(args, timeoutMs) {
    return new Promise((resolve) => {
      let stdout = '';
      let stderr = '';
      let settled = false;
      let child;
      try {
        child = spawn(this.dockerBin, args, { shell: false });
      } catch (err) {
        return resolve({ stdout, stderr: err.message, exitCode: null, spawnError: err });
      }
      const timer = setTimeout(() => { try { child.kill('SIGKILL'); } catch { /* already gone */ } }, timeoutMs);
      child.stdout.on('data', (d) => { if (stdout.length < MAX_OUTPUT_BYTES) stdout += d.toString(); });
      child.stderr.on('data', (d) => { if (stderr.length < MAX_OUTPUT_BYTES) stderr += d.toString(); });
      child.on('error', (err) => {
        if (settled) return; settled = true; clearTimeout(timer);
        resolve({ stdout, stderr: err.message, exitCode: null, spawnError: err });
      });
      child.on('close', (code) => {
        if (settled) return; settled = true; clearTimeout(timer);
        resolve({ stdout, stderr, exitCode: code });
      });
    });
  }

  async isDockerAvailable() {
    const r = await this.runProcess(['version', '--format', '{{.Server.Version}}'], 5000);
    return !r.spawnError && r.exitCode === 0;
  }

  async execute(submissionId, code, language, testCases, timeLimitMs = 2000, memoryLimitMb = 128) {
    if (!(await this.isDockerAvailable())) {
      throw new DockerUnavailableError(
        'Docker daemon is not available on this host, so code was not executed. ' +
        'Run the backend on a Docker-capable host, or set EXECUTOR_MODE=stub for the labelled demo.'
      );
    }
    const fileExt = { cpp: 'cpp', python: 'py', javascript: 'js' }[language];
    if (!fileExt) throw new Error(`Unsupported runtime language: ${language}`);
    const sourceFileName = `code_${submissionId}.${fileExt}`;
    const absTempDir = path.resolve(this.tempDir).replace(/\\/g, '/');
    try {
      fs.writeFileSync(path.join(this.tempDir, sourceFileName), code, { mode: 0o644 });
      let binaryName = null;
      if (language === 'cpp') {
        binaryName = `bin_${submissionId}`;
        const compile = await this.runProcess(
          buildCompileArgs({ submissionId, tempDir: absTempDir, sourceFileName, binaryName }), 20000);
        if (compile.spawnError) throw new DockerUnavailableError(compile.stderr);
        if (compile.exitCode !== 0) {
          return { verdict: 'CE', error: compile.stderr || compile.stdout || 'Compilation failed', testCaseResults: [], executionTime: 0, memoryUsed: null };
        }
      }
      const results = [];
      let overallVerdict = 'AC';
      let maxTime = 0;
      for (let i = 0; i < testCases.length; i++) {
        const tc = testCases[i];
        const inputFileName = `input_${submissionId}_${i}.txt`;
        fs.writeFileSync(path.join(this.tempDir, inputFileName), tc.input || '', { mode: 0o644 });
        const args = buildRunArgs({
          submissionId, index: i, language, tempDir: absTempDir,
          sourceFileName, binaryName, inputFileName, timeLimitMs, memoryLimitMb,
        });
        const start = Date.now();
        const run = await this.runProcess(args, timeLimitMs * 2 + 5000);
        const elapsed = Date.now() - start;
        if (run.spawnError) throw new DockerUnavailableError(run.stderr);
        let status = 'AC';
        let output = run.stdout;
        if (run.exitCode === 124) { status = 'TLE'; output = 'Execution Timeout Exceeded'; }
        else if (run.exitCode === 137) { status = 'RTE'; output = 'Memory Limit Exceeded'; }
        else if (run.exitCode !== 0) { status = 'RTE'; output = run.stderr || 'Runtime Error'; }
        results.push({
          input: tc.input, expectedOutput: tc.expectedOutput, output, status,
          executionTime: elapsed,
          // Not measured: short-lived containers finish before docker stats
          // can sample reliably, so report null instead of inventing a
          // number. The memory *limit* is enforced by --memory.
          memoryUsed: null,
        });
        if (elapsed > maxTime) maxTime = elapsed;
        if (status !== 'AC' && overallVerdict === 'AC') overallVerdict = status;
      }
      return { verdict: overallVerdict, error: '', testCaseResults: results, executionTime: maxTime, memoryUsed: null };
    } finally {
      this.cleanupFiles(submissionId);
    }
  }

  cleanupFiles(submissionId) {
    try {
      for (const file of fs.readdirSync(this.tempDir)) {
        if (file.includes(submissionId)) fs.unlinkSync(path.join(this.tempDir, file));
      }
    } catch { /* best effort */ }
    try {
      spawn(this.dockerBin, ['rm', '-f', `compile_${submissionId}`], { shell: false, stdio: 'ignore' }).on('error', () => {});
    } catch { /* ignore */ }
  }
}

module.exports = SandboxService;
module.exports.DockerUnavailableError = DockerUnavailableError;
