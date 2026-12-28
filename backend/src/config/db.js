'use strict';
const mongoose = require('mongoose');

/**
 * Connects to MongoDB when MONGODB_URI is set. Returns true on success.
 * Never exits the process: on failure (or no URI) the caller falls back to
 * labelled in-memory demo storage.
 */
async function connectDB() {
  const uri = process.env.MONGODB_URI;
  if (!uri) {
    console.log('MONGODB_URI not set: using in-memory demo storage (data resets on restart).');
    return false;
  }
  try {
    await mongoose.connect(uri, { serverSelectionTimeoutMS: 5000 });
    console.log(`MongoDB connected: ${mongoose.connection.host}`);
    return true;
  } catch (error) {
    console.error(`MongoDB connection failed (${error.message}); falling back to in-memory demo storage.`);
    return false;
  }
}

module.exports = connectDB;
