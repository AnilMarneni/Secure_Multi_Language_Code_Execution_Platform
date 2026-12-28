'use strict';
const crypto = require('crypto');

/**
 * Submission storage. With MONGODB_URI set, Mongoose/MongoDB is used.
 * Without it (or if the connection fails) the server runs in labelled
 * in-memory demo mode instead of exiting: data lives in a Map and resets
 * on restart/cold start, same pattern as the other MERN projects.
 */
class MemoryStore {
  constructor() { this.mode = 'memory'; this.map = new Map(); }
  async create(doc) {
    const record = { _id: crypto.randomBytes(12).toString('hex'), createdAt: new Date(), ...doc };
    this.map.set(record._id, record);
    return record;
  }
  async update(id, patch) {
    const record = this.map.get(id);
    if (!record) return null;
    Object.assign(record, patch);
    return record;
  }
  async get(id) { return this.map.get(id) || null; }
  async list(limit = 20) {
    return [...this.map.values()]
      .sort((a, b) => b.createdAt - a.createdAt)
      .slice(0, limit)
      .map(({ _id, language, verdict, createdAt, executionTime, memoryUsed }) =>
        ({ _id, language, verdict, createdAt, executionTime, memoryUsed }));
  }
}

class MongooseStore {
  constructor(Submission) { this.mode = 'mongodb'; this.Submission = Submission; }
  async create(doc) { const s = new this.Submission(doc); await s.save(); return s.toObject(); }
  async update(id, patch) {
    const s = await this.Submission.findByIdAndUpdate(id, patch, { new: true });
    return s ? s.toObject() : null;
  }
  async get(id) {
    if (!/^[a-f0-9]{24}$/i.test(id)) return null;
    const s = await this.Submission.findById(id);
    return s ? s.toObject() : null;
  }
  async list(limit = 20) {
    return this.Submission.find().sort({ createdAt: -1 }).limit(limit)
      .select('_id language verdict createdAt executionTime memoryUsed').lean();
  }
}

module.exports = { MemoryStore, MongooseStore };
