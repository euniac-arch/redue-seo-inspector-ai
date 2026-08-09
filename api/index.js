/**
 * Vercel Serverless Function entry.
 * Rewrites `/api/*` → this handler; Express owns internal routing.
 */
module.exports = require('../src/server');
