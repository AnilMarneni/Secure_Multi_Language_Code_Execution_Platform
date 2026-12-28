'use strict';
const evaluationService = require('../services/evaluation.service');

const LANGUAGES = ['cpp', 'python', 'javascript'];
const MAX_CODE_BYTES = 64 * 1024;
const MAX_TESTCASES = 20;
const MAX_IO_BYTES = 64 * 1024;

function validateSubmission(body = {}) {
  const { code, language, testCases, timeLimit, memoryLimit } = body;
  if (!code || typeof code !== 'string' || !code.trim()) return { error: 'Source code cannot be empty.' };
  if (Buffer.byteLength(code) > MAX_CODE_BYTES) return { error: `Source code exceeds ${MAX_CODE_BYTES} bytes.` };
  if (!LANGUAGES.includes(language)) return { error: 'Unsupported language. Allowed: cpp, python, javascript.' };
  if (!Array.isArray(testCases) || testCases.length === 0) return { error: 'At least one testcase is required.' };
  if (testCases.length > MAX_TESTCASES) return { error: `At most ${MAX_TESTCASES} testcases per submission.` };

  const normalizedTestCases = [];
  for (let i = 0; i < testCases.length; i++) {
    const tc = testCases[i];
    if (typeof tc !== 'object' || tc === null) return { error: `Testcase at index ${i} must be a valid object.` };
    const input = tc.input == null ? '' : String(tc.input);
    const expectedOutput = tc.expectedOutput == null ? '' : String(tc.expectedOutput);
    if (Buffer.byteLength(input) > MAX_IO_BYTES || Buffer.byteLength(expectedOutput) > MAX_IO_BYTES) {
      return { error: `Testcase at index ${i} exceeds ${MAX_IO_BYTES} bytes.` };
    }
    normalizedTestCases.push({ input, expectedOutput });
  }

  let validatedTimeLimit = 2000;
  if (timeLimit != null) {
    const num = Number(timeLimit);
    if (Number.isNaN(num) || num < 500 || num > 10000) return { error: 'timeLimit must be a number between 500 and 10000 ms.' };
    validatedTimeLimit = num;
  }
  let validatedMemoryLimit = 128;
  if (memoryLimit != null) {
    const num = Number(memoryLimit);
    if (Number.isNaN(num) || num < 16 || num > 512) return { error: 'memoryLimit must be a number between 16 and 512 MB.' };
    validatedMemoryLimit = num;
  }
  return { code, language, testCases: normalizedTestCases, timeLimit: validatedTimeLimit, memoryLimit: validatedMemoryLimit };
}

function createController({ store, executor }) {
  async function runInBackground(submission, { code, language, testCases, timeLimit, memoryLimit }) {
    try {
      await store.update(submission._id, { verdict: 'RUNNING' });
      const raw = await executor.execute(submission._id.toString(), code, language, testCases, timeLimit, memoryLimit);
      if (raw.verdict === 'CE') {
        await store.update(submission._id, { verdict: 'CE', error: raw.error || '', results: [] });
      } else {
        const evaluation = evaluationService.evaluate(raw.testCaseResults);
        await store.update(submission._id, {
          verdict: evaluation.verdict,
          results: evaluation.results,
          executionTime: raw.executionTime,
          memoryUsed: raw.memoryUsed ?? null,
          simulated: Boolean(raw.simulated),
        });
      }
    } catch (error) {
      // Includes DockerUnavailableError: a clean SYSTEM_ERROR verdict with
      // the reason, never a crashed server and never host execution.
      await store.update(submission._id, { verdict: 'SYSTEM_ERROR', error: error.message });
    }
  }

  return {
    async submitCode(req, res) {
      const validated = validateSubmission(req.body);
      if (validated.error) return res.status(400).json({ error: validated.error });
      try {
        const submission = await store.create({
          code: validated.code, language: validated.language,
          testCases: validated.testCases, verdict: 'PENDING', results: [], error: '',
          executionTime: 0, memoryUsed: null, simulated: executor.mode === 'stub',
        });
        if (executor.mode === 'stub') {
          // Serverless freezes the instance after the response, so a
          // fire-and-forget job would stay RUNNING forever. The stub is
          // instant and simulated, so complete it inline before responding.
          await runInBackground(submission, validated);
          const done = await store.get(submission._id);
          return res.status(202).json({
            message: 'Submission received; simulated verdict ready (demo mode, code not executed).',
            submissionId: submission._id,
            status: done?.verdict || submission.verdict,
            simulated: true,
          });
        }
        // Real Docker executor: fire and forget; clients poll GET /:id.
        runInBackground(submission, validated).catch(() => {});
        return res.status(202).json({
          message: 'Submission received and queued.',
          submissionId: submission._id,
          status: submission.verdict,
          simulated: false,
        });
      } catch (error) {
        console.error('Submission controller error:', error);
        return res.status(500).json({ error: 'Internal server error' });
      }
    },
    async getSubmission(req, res) {
      const submission = await store.get(req.params.id);
      if (!submission) return res.status(404).json({ error: 'Submission not found' });
      return res.json(submission);
    },
    async getAllSubmissions(req, res) {
      return res.json(await store.list(20));
    },
  };
}

module.exports = { createController, validateSubmission };
