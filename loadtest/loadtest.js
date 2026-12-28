'use strict';
/**
 * API-layer load test. The executor is STUBBED (this VM has no Docker
 * daemon and untrusted code must never run unsandboxed), so these numbers
 * measure Express + queueing + verdict polling + in-memory storage only.
 * They say nothing about Docker execution throughput.
 * Rate limits are raised via env for the test and disclosed in RESULTS.md.
 */
const autocannon = require('autocannon');
const fs = require('fs');
const path = require('path');
const { createApp } = require('../backend/src/app');
const { MemoryStore } = require('../backend/src/store');
const StubExecutor = require('../backend/src/sandbox/stub.service');

process.env.RATE_LIMIT_SUBMISSIONS_PER_MIN = '1000000';
process.env.RATE_LIMIT_READS_PER_MIN = '1000000';

async function run() {
  const app = createApp({ store: new MemoryStore(), executor: new StubExecutor({ delayMs: 5 }) });
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  console.log(`Load test server: ${base} (stub executor, memory store)`);

  // Seed one submission to poll.
  const seed = await fetch(`${base}/api/submissions`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ code: 'print(15)', language: 'python', testCases: [{ input: '5 10', expectedOutput: '15' }] }),
  });
  const { submissionId } = await seed.json();
  await new Promise((r) => setTimeout(r, 200));

  const scenarios = [
    { name: 'GET /api/health', url: `${base}/api/health`, connections: 50, duration: 10 },
    { name: 'GET /api/submissions/:id (verdict polling)', url: `${base}/api/submissions/${submissionId}`, connections: 50, duration: 10 },
    { name: 'GET /api/submissions (history list)', url: `${base}/api/submissions`, connections: 50, duration: 10 },
    {
      name: 'POST /api/submissions (queue + stub run)', url: `${base}/api/submissions`,
      connections: 20, duration: 10, method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code: 'print(15)', language: 'python', testCases: [{ input: '5 10', expectedOutput: '15' }] }),
    },
  ];

  const results = [];
  for (const s of scenarios) {
    const r = await autocannon({ url: s.url, connections: s.connections, duration: s.duration, method: s.method || 'GET', headers: s.headers, body: s.body });
    const row = {
      scenario: s.name, connections: s.connections, durationSec: s.duration,
      reqPerSec: Math.round(r.requests.average), p50ms: r.latency.p50, p99ms: r.latency.p99,
      errors: r.errors, non2xx: r.non2xx, totalRequests: r.requests.total,
    };
    results.push(row);
    console.log(row);
  }

  const out = { date: new Date().toISOString(), node: process.version, executor: 'stub (code NOT executed)', storage: 'in-memory', rateLimits: 'raised via env for test', results };
  fs.writeFileSync(path.join(__dirname, 'raw-results.json'), JSON.stringify(out, null, 2));
  server.close();
}

run().catch((err) => { console.error(err); process.exit(1); });
