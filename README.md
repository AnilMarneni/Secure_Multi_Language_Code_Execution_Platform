# Secure Multi-Language Code Execution Platform

MERN stack (MongoDB, Express, React, Node) judge that executes untrusted
C++, Python and JavaScript inside short-lived Docker containers and returns
AC / WA / TLE / RTE / CE verdicts.

![Platform Screenshot](docs/cpp-screenshot.png)

## Two modes — read this first

| Mode | Where | What happens to submitted code |
| --- | --- | --- |
| **Real execution** (`EXECUTOR_MODE=docker`) | Any host with a Docker daemon (your laptop, a VM) | Runs in an isolated container with the limits below |
| **Demo** (`EXECUTOR_MODE=stub`) | Vercel deployment, tests, load tests | **Not executed at all.** Verdicts are simulated and labelled `simulated: true` in the API and UI |

Vercel serverless has no Docker daemon, so the live deployment is demo mode
with a banner saying so. The server never falls back to running code on the
host: if Docker is unavailable in docker mode, the submission ends as
`SYSTEM_ERROR` with the reason, and the server stays up.

## Architecture

```
React (Vite, Monaco) --HTTP--> Express API --spawn (no shell)--> docker run ...
                                    |
                          MongoDB (Mongoose) or labelled
                          in-memory demo store when MONGODB_URI is unset
```

- `POST /api/submissions` validates, stores `PENDING`, runs async, returns 202.
- Frontend polls `GET /api/submissions/:id` until a final verdict.
- Executor and store are pluggable (`backend/src/app.js`): Docker or stub
  executor; MongoDB or in-memory store. That is what makes the API testable
  and load-testable without Docker.

## Security model (docker mode)

Every run **and the C++ compile step** use argument-array `spawn` (no shell)
with: `--network none`, `--cpus 0.5`, `--memory/--memory-swap` (default
128 MB), `--pids-limit 30`, `--read-only` rootfs (+ small noexec tmpfs),
`--cap-drop ALL`, `--security-opt no-new-privileges`, `--user 65534:65534`,
`timeout` wall-clock limit (default 2 s), output capped at 1 MB, source/input
mounted read-only. Exit 124 → TLE, 137 → memory-limit RTE.

API layer: per-IP rate limits (30 submissions/min, 600 reads/min by default),
optional `x-api-key` auth when `API_KEY` is set, code ≤ 64 KB, ≤ 20 testcases,
request body ≤ 256 KB.

Limits of the model, honestly: containers share the host kernel (not a VM
boundary); `memoryUsed` is reported as `null` because short-lived containers
finish before `docker stats` can sample reliably — the memory *limit* is
enforced, usage is not measured, and no number is invented. For hostile
multi-tenant use you would want gVisor/Firecracker-class isolation, a queue
with per-user quotas, and image pinning by digest.

## Run it

Real execution (needs Docker running):

```bash
npm install --ignore-scripts
cp .env.example .env   # EXECUTOR_MODE=docker; MONGODB_URI optional
npm start              # API on :5000
npm --prefix frontend install --ignore-scripts
npm --prefix frontend run dev   # UI on :5173, proxies same-origin /api in prod;
                                # for local dev set VITE_API_BASE_URL=http://localhost:5000/api
```

Demo mode (no Docker, no MongoDB): `EXECUTOR_MODE=stub npm start`.

MongoDB is optional: without `MONGODB_URI` the server uses labelled in-memory
demo storage instead of exiting. With a free MongoDB Atlas M0 URI set,
submissions persist.

## Tests and load test

`npm test` — 10 tests (node:test): docker argument security flags for run and
compile, clean failure when Docker is missing, stub honesty
(`memoryUsed: null`, `simulated: true`), evaluation verdicts, validation,
health demo labelling, submit→poll flow, 400/404, rate-limit 429.

`npm run loadtest` — autocannon against the API with the stub executor.
2026-12-28, loopback, this VM: health 14,903 req/s, verdict polling
11,576 req/s (p99 12 ms), history 12,904 req/s, submission queueing
8,350 req/s, 0 errors. **API-layer numbers only** — code was not executed.
Method, caveats and raw output: [loadtest/RESULTS.md](loadtest/RESULTS.md).

## Deploy status

- Live demo: https://code-execution-mern.vercel.app (verified 2026-12-28: homepage 200, health reports demo/stub, submission returns simulated AC)
- Frontend + API: Vercel free Hobby tier, demo mode (stub executor,
  in-memory storage unless `MONGODB_URI` is set). See `vercel.json`,
  `api/index.js`.
- Real executor: needs a host where the backend can reach a Docker daemon.
  Free PaaS tiers (Render, Railway) run your container but do not give you a
  daemon to spawn sibling sandbox containers (that needs privileged
  docker-in-docker), and free VM tiers generally require a card. So there is
  currently no genuinely free, no-card host for real execution; run it
  locally or on any VM you control and point `VITE_API_BASE_URL` at it.

## API

| Method | Endpoint | Description |
| --- | --- | --- |
| POST | `/api/submissions` | Submit `{code, language, testCases[], timeLimit?, memoryLimit?}` → 202 + `submissionId` |
| GET | `/api/submissions/:id` | Status, per-testcase results, verdict, `simulated` flag |
| GET | `/api/submissions` | Latest 20 submissions |
| GET | `/api/health` | `demoMode`, `executor`, `storage` and an explanatory note |
