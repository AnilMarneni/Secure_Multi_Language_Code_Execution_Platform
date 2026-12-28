'use strict';
const express = require('express');
const cors = require('cors');
const { createController } = require('./controllers/submission.controller');
const { rateLimit, apiKeyAuth } = require('./middleware/rateLimit');
const { MemoryStore } = require('./store');
const StubExecutor = require('./sandbox/stub.service');
const SandboxService = require('./sandbox/sandbox.service');

/**
 * Executor selection:
 * - EXECUTOR_MODE=docker -> real Docker sandbox (fails cleanly per
 *   submission if the daemon is unavailable; never runs code on host)
 * - EXECUTOR_MODE=stub   -> labelled demo, code is NOT executed
 * - unset: docker when not on Vercel, stub on Vercel (no Docker daemon
 *   exists in serverless), so the deployed demo is honest by default.
 */
function pickExecutor() {
  const mode = process.env.EXECUTOR_MODE || (process.env.VERCEL ? 'stub' : 'docker');
  return mode === 'stub' ? new StubExecutor() : new SandboxService();
}

function createApp({ store, executor } = {}) {
  const app = express();
  const theStore = store || new MemoryStore();
  const theExecutor = executor || pickExecutor();
  const controller = createController({ store: theStore, executor: theExecutor });
  const demoMode = theStore.mode === 'memory' || theExecutor.mode === 'stub';

  app.use(cors());
  app.use(express.json({ limit: '256kb' }));

  const submitLimit = rateLimit({
    windowMs: 60000,
    max: Number(process.env.RATE_LIMIT_SUBMISSIONS_PER_MIN || 30),
    message: 'Too many submissions, slow down.',
  });
  const readLimit = rateLimit({
    windowMs: 60000,
    max: Number(process.env.RATE_LIMIT_READS_PER_MIN || 600),
  });

  app.get('/api/health', (req, res) => {
    res.status(200).json({
      status: 'UP',
      timestamp: new Date().toISOString(),
      demoMode,
      executor: theExecutor.mode,
      storage: theStore.mode,
      note: theExecutor.mode === 'stub'
        ? 'Demo mode: submitted code is NOT executed; verdicts are simulated. Run the backend on a Docker-capable host for real execution.'
        : 'Real Docker sandbox execution.',
    });
  });

  app.post('/api/submissions', submitLimit, apiKeyAuth, controller.submitCode);
  app.get('/api/submissions', readLimit, controller.getAllSubmissions);
  app.get('/api/submissions/:id', readLimit, controller.getSubmission);

  app.use((err, req, res, next) => {
    if (err.type === 'entity.too.large') return res.status(413).json({ error: 'Request body too large.' });
    if (err instanceof SyntaxError) return res.status(400).json({ error: 'Invalid JSON body.' });
    return next(err);
  });

  app.locals.store = theStore;
  app.locals.executor = theExecutor;
  return app;
}

module.exports = { createApp, pickExecutor };
