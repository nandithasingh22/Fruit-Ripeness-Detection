'use strict';

class ValidationError extends Error {
  constructor(message, field) {
    super(message);
    this.status = 400;
    this.field = field;
  }
}

const fail = (msg, field) => { throw new ValidationError(msg, field); };

function str(v, label, { min = 1, max = 100, field } = {}) {
  if (typeof v !== 'string') fail(`${label} is required.`, field);
  const s = v.trim().replace(/\s+/g, ' ');
  if (s.length < min) fail(`${label} is required.`, field);
  if (s.length > max) fail(`${label} must be at most ${max} characters.`, field);
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(s)) fail(`${label} contains invalid characters.`, field);
  return s;
}

function optStr(v, label, opts = {}) {
  if (v === undefined || v === null || String(v).trim() === '') return '';
  return str(v, label, { ...opts, min: 0 });
}

function num(v, label, { min = -Infinity, max = Infinity, field, exclusiveMin = false } = {}) {
  if (v === '' || v === null || v === undefined || typeof v === 'boolean') fail(`${label} is required.`, field);
  const n = Number(v);
  if (!Number.isFinite(n)) fail(`${label} must be a number.`, field);
  if (exclusiveMin ? n <= min : n < min) fail(`${label} must be ${exclusiveMin ? 'greater than' : 'at least'} ${min}.`, field);
  if (n > max) fail(`${label} must be at most ${max}.`, field);
  return n;
}

function oneOf(v, label, allowed, field) {
  if (!allowed.includes(v)) fail(`${label} must be one of: ${allowed.join(', ')}.`, field);
  return v;
}

function isoDate(v, label, field) {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) fail(`${label} must be a valid date (YYYY-MM-DD).`, field);
  const d = new Date(v + 'T00:00:00Z');
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== v) fail(`${label} must be a valid date.`, field);
  return v;
}

const round = (n, dp = 1) => Math.round(n * 10 ** dp) / 10 ** dp;

module.exports = { ValidationError, str, optStr, num, oneOf, isoDate, round };
