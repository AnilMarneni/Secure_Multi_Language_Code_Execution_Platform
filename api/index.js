'use strict';
// Vercel serverless entry (free Hobby tier).
// Vercel has no Docker daemon, so the executor is the labelled stub:
// submitted code is NOT executed here and verdicts are simulated.
// With MONGODB_URI set, submissions persist in MongoDB; without it they
// live in per-instance memory and reset on cold start.
const mongoose = require('mongoose');
const { createApp } = require('../backend/src/app');
const { MemoryStore, MongooseStore } = require('../backend/src/store');
const StubExecutor = require('../backend/src/sandbox/stub.service');

let appPromise = null;

async function buildApp() {
  let store = new MemoryStore();
  if (process.env.MONGODB_URI) {
    try {
      if (mongoose.connection.readyState === 0) {
        await mongoose.connect(process.env.MONGODB_URI, { serverSelectionTimeoutMS: 5000 });
      }
      store = new MongooseStore(require('../backend/src/models/Submission'));
    } catch (err) {
      console.error(`MongoDB connect failed (${err.message}); demo memory storage.`);
    }
  }
  return createApp({ store, executor: new StubExecutor() });
}

module.exports = async (req, res) => {
  if (!appPromise) appPromise = buildApp();
  const app = await appPromise;
  return app(req, res);
};
