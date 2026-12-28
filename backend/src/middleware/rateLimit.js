'use strict';
/** Small in-memory fixed-window rate limiter (per IP). No extra dependency. */
function rateLimit({ windowMs = 60000, max = 30, message = 'Too many requests, slow down.' } = {}) {
  const hits = new Map();
  return (req, res, next) => {
    const now = Date.now();
    const key = req.ip || req.socket?.remoteAddress || 'unknown';
    let entry = hits.get(key);
    if (!entry || now - entry.start >= windowMs) {
      entry = { start: now, count: 0 };
      hits.set(key, entry);
    }
    entry.count += 1;
    res.setHeader('X-RateLimit-Limit', String(max));
    res.setHeader('X-RateLimit-Remaining', String(Math.max(0, max - entry.count)));
    if (entry.count > max) {
      res.setHeader('Retry-After', String(Math.ceil((entry.start + windowMs - now) / 1000)));
      return res.status(429).json({ error: message });
    }
    return next();
  };
}

/** Optional API key: enforced only when API_KEY is set in the environment. */
function apiKeyAuth(req, res, next) {
  const expected = process.env.API_KEY;
  if (!expected) return next();
  if (req.get('x-api-key') === expected) return next();
  return res.status(401).json({ error: 'Missing or invalid x-api-key header.' });
}

module.exports = { rateLimit, apiKeyAuth };
