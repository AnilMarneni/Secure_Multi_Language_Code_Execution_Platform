# Load test results — API layer only (executor stubbed)

Date: 2026-12-28. Tool: autocannon. Machine: this VM, loopback, Node v24.22.1.
Server: Express app with in-memory store and the **stub executor** (5 ms simulated
delay). Submitted code was **not executed** — this VM has no Docker daemon and
untrusted code must never run unsandboxed. These numbers measure API queueing,
verdict polling and storage only; they say nothing about Docker execution
throughput. Rate limits were raised via env for the test
(`RATE_LIMIT_*_PER_MIN=1000000`); production defaults are 30 submissions/min/IP
and 600 reads/min/IP. Raw output: `raw-results.json`. Reproduce: `npm run loadtest`.

| Scenario | Connections | Duration | Req/s | p50 | p99 | Errors |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| GET /api/health | 50 | 10 s | 14,903 | 2 ms | 6 ms | 0 |
| GET /api/submissions/:id (verdict polling) | 50 | 10 s | 11,576 | 3 ms | 12 ms | 0 |
| GET /api/submissions (history list) | 50 | 10 s | 12,904 | 3 ms | 7 ms | 0 |
| POST /api/submissions (queue + stub run) | 20 | 10 s | 8,350 | 1 ms | 7 ms | 0 |

Caveats: single run, loopback (no network), in-memory storage, stub executor.
Treat as an API-layer ceiling on this machine, not production capacity.
