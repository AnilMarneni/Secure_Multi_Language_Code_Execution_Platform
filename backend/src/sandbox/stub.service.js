'use strict';
/**
 * Demo/test executor. It NEVER executes submitted code.
 * It simulates the executor contract (async delay, per-testcase results) so
 * the API, queueing, verdict polling and UI can be demonstrated and load
 * tested on hosts without a Docker daemon (e.g. Vercel serverless).
 * Every surface that uses it must label itself demo mode: verdicts are
 * simulated by echoing the expected output, not by running the program.
 */
class StubExecutor {
  constructor({ delayMs = Number(process.env.STUB_DELAY_MS || 5) } = {}) {
    this.mode = 'stub';
    this.delayMs = delayMs;
  }

  async isDockerAvailable() { return false; }

  async execute(submissionId, code, language, testCases) {
    const start = Date.now();
    await new Promise((r) => setTimeout(r, this.delayMs));
    const elapsed = Date.now() - start;
    return {
      verdict: 'AC',
      error: '',
      simulated: true,
      testCaseResults: testCases.map((tc) => ({
        input: tc.input,
        expectedOutput: tc.expectedOutput,
        output: tc.expectedOutput,
        status: 'AC',
        executionTime: elapsed,
        memoryUsed: null,
      })),
      executionTime: elapsed,
      memoryUsed: null,
    };
  }
}

module.exports = StubExecutor;
