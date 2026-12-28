'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { buildCompileArgs, buildRunArgs } = require('../src/sandbox/dockerArgs');
const SandboxService = require('../src/sandbox/sandbox.service');
const StubExecutor = require('../src/sandbox/stub.service');
const evaluation = require('../src/services/evaluation.service');
const { validateSubmission } = require('../src/controllers/submission.controller');
const { createApp } = require('../src/app');
const { MemoryStore } = require('../src/store');

const hasPair = (args, flag, value) => args.some((a, i) => a === flag && args[i + 1] === value);

test('run args enforce cpu, memory, network, pids, read-only, caps', () => {
  for (const language of ['cpp', 'python', 'javascript']) {
    const args = buildRunArgs({
      submissionId: 'abc123', index: 0, language, tempDir: '/tmp/t',
      sourceFileName: 'code_abc123.py', binaryName: 'bin_abc123',
      inputFileName: 'input_abc123_0.txt', timeLimitMs: 2000, memoryLimitMb: 128,
    });
    assert.ok(hasPair(args, '--cpus', '0.5'), `${language} cpu cap`);
    assert.ok(hasPair(args, '--network', 'none'));
    assert.ok(hasPair(args, '--memory', '128m'));
    assert.ok(hasPair(args, '--memory-swap', '128m'));
    assert.ok(hasPair(args, '--pids-limit', '30'));
    assert.ok(args.includes('--read-only'));
    assert.ok(hasPair(args, '--cap-drop', 'ALL'));
    assert.ok(hasPair(args, '--security-opt', 'no-new-privileges'));
    assert.ok(args.join(' ').includes('timeout 2.0s'));
  }
});

test('compile args are isolated too (network/cpu/memory/pids)', () => {
  const args = buildCompileArgs({
    submissionId: 'abc123', tempDir: '/tmp/t',
    sourceFileName: 'code_abc123.cpp', binaryName: 'bin_abc123',
  });
  assert.ok(hasPair(args, '--network', 'none'));
  assert.ok(hasPair(args, '--cpus', '0.5'));
  assert.ok(hasPair(args, '--memory', '512m'));
  assert.ok(hasPair(args, '--pids-limit', '30'));
  assert.ok(hasPair(args, '--cap-drop', 'ALL'));
});

test('docker executor fails cleanly when docker is unavailable, never runs host code', async () => {
  const svc = new SandboxService({ dockerBin: '/nonexistent/docker-binary' });
  await assert.rejects(
    svc.execute('x1', 'print(1)', 'python', [{ input: '', expectedOutput: '1' }]),
    (err) => err.code === 'DOCKER_UNAVAILABLE'
  );
});

test('stub executor simulates without executing and reports memoryUsed null', async () => {
  const stub = new StubExecutor({ delayMs: 1 });
  const r = await stub.execute('x2', 'raise SystemExit(1)', 'python', [{ input: '5 10', expectedOutput: '15' }]);
  assert.equal(r.simulated, true);
  assert.equal(r.memoryUsed, null);
  assert.equal(r.testCaseResults[0].memoryUsed, null);
  assert.equal(r.testCaseResults[0].output, '15');
});

test('evaluation: AC/WA and first-failure verdict', () => {
  const ok = evaluation.evaluate([{ input: '', output: '15\n', expectedOutput: '15', status: 'AC', executionTime: 1, memoryUsed: null }]);
  assert.equal(ok.verdict, 'AC');
  const wa = evaluation.evaluate([
    { input: '', output: '15', expectedOutput: '15', status: 'AC', executionTime: 1, memoryUsed: null },
    { input: '', output: '16', expectedOutput: '15', status: 'AC', executionTime: 1, memoryUsed: null },
  ]);
  assert.equal(wa.verdict, 'WA');
  const tle = evaluation.evaluate([{ input: '', output: '', expectedOutput: '15', status: 'TLE', executionTime: 2000, memoryUsed: null }]);
  assert.equal(tle.verdict, 'TLE');
});

test('validation rejects empty code, bad language, no testcases, oversize', () => {
  assert.ok(validateSubmission({ code: '', language: 'python', testCases: [{}] }).error);
  assert.ok(validateSubmission({ code: 'x', language: 'ruby', testCases: [{}] }).error);
  assert.ok(validateSubmission({ code: 'x', language: 'python', testCases: [] }).error);
  assert.ok(validateSubmission({ code: 'x'.repeat(70000), language: 'python', testCases: [{}] }).error);
  assert.ok(validateSubmission({ code: 'x', language: 'python', testCases: Array(21).fill({}) }).error);
  assert.ok(validateSubmission({ code: 'x', language: 'python', testCases: [{}], timeLimit: 10 }).error);
  const good = validateSubmission({ code: 'print(1)', language: 'python', testCases: [{ input: 5, expectedOutput: 15 }] });
  assert.equal(good.testCases[0].input, '5');
});

// --- API integration (stub executor + memory store) ---
let server;
let base;
before(async () => {
  process.env.RATE_LIMIT_SUBMISSIONS_PER_MIN = '5';
  const app = createApp({ store: new MemoryStore(), executor: new StubExecutor({ delayMs: 1 }) });
  await new Promise((resolve) => { server = app.listen(0, resolve); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

test('health labels demo mode and stub executor', async () => {
  const r = await fetch(`${base}/api/health`);
  const body = await r.json();
  assert.equal(r.status, 200);
  assert.equal(body.demoMode, true);
  assert.equal(body.executor, 'stub');
  assert.match(body.note, /NOT executed/);
});

test('submit -> poll -> simulated AC verdict, memoryUsed null', async () => {
  const post = await fetch(`${base}/api/submissions`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ code: 'print(15)', language: 'python', testCases: [{ input: '5 10', expectedOutput: '15' }] }),
  });
  assert.equal(post.status, 202);
  const { submissionId, simulated } = await post.json();
  assert.equal(simulated, true);
  let sub;
  for (let i = 0; i < 50; i++) {
    sub = await (await fetch(`${base}/api/submissions/${submissionId}`)).json();
    if (sub.verdict !== 'PENDING' && sub.verdict !== 'RUNNING') break;
    await new Promise((r) => setTimeout(r, 20));
  }
  assert.equal(sub.verdict, 'AC');
  assert.equal(sub.simulated, true);
  assert.equal(sub.memoryUsed, null);
});

test('validation error is 400, unknown id is 404', async () => {
  const bad = await fetch(`${base}/api/submissions`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ code: '', language: 'python', testCases: [{}] }),
  });
  assert.equal(bad.status, 400);
  const missing = await fetch(`${base}/api/submissions/doesnotexist`);
  assert.equal(missing.status, 404);
});

test('submission rate limit returns 429 after the configured max', async () => {
  let last;
  for (let i = 0; i < 8; i++) {
    last = await fetch(`${base}/api/submissions`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code: 'print(1)', language: 'python', testCases: [{ input: '', expectedOutput: '1' }] }),
    });
  }
  assert.equal(last.status, 429);
});
