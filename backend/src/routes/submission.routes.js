'use strict';
// Routes are wired in app.js (with rate limiting + optional API key).
// This module is kept for anyone importing the router directly.
const express = require('express');
const { createController } = require('../controllers/submission.controller');
const { MemoryStore } = require('../store');
const StubExecutor = require('../sandbox/stub.service');

const router = express.Router();
const controller = createController({ store: new MemoryStore(), executor: new StubExecutor() });
router.post('/', controller.submitCode);
router.get('/', controller.getAllSubmissions);
router.get('/:id', controller.getSubmission);

module.exports = router;
