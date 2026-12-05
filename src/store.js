'use strict';
const crypto = require('crypto');
const config = require('./config');

/**
 * In-memory, short-lived storage. Nothing is written to a database and
 * entries expire automatically. URLs are never logged.
 */
const analyses = new Map(); // token -> { info, url, platform, options, expires }

const newId = () => crypto.randomBytes(16).toString('hex');

function saveAnalysis(data) {
  const token = newId();
  analyses.set(token, { ...data, expires: Date.now() + config.analysisTtlMs });
  return token;
}

function getAnalysis(token) {
  if (typeof token !== 'string' || !/^[a-f0-9]{32}$/.test(token)) return null;
  const a = analyses.get(token);
  if (!a) return null;
  if (a.expires < Date.now()) {
    analyses.delete(token);
    return null;
  }
  return a;
}

setInterval(() => {
  const now = Date.now();
  for (const [k, v] of analyses) if (v.expires < now) analyses.delete(k);
}, 60_000).unref();

module.exports = { newId, saveAnalysis, getAnalysis };
