'use strict';
const jwt = require('jsonwebtoken');
const config = require('./config');

const ROLES = ['farmer', 'retailer', 'customer'];

function issueToken(user) {
  return jwt.sign({ sub: user.id, role: user.role }, config.jwtSecret, {
    expiresIn: `${config.tokenTtlDays}d`,
    algorithm: 'HS256',
  });
}

function setAuthCookie(req, res, token) {
  res.cookie(config.cookieName, token, {
    httpOnly: true,
    sameSite: 'strict',
    secure: req.secure, // true automatically when served over HTTPS (set TRUST_PROXY behind a proxy)
    maxAge: config.tokenTtlDays * 24 * 3600 * 1000,
    path: '/',
  });
}

const clearAuthCookie = (res) => res.clearCookie(config.cookieName, { path: '/' });

const publicUser = (u) => ({ id: u.id, role: u.role, loginId: u.login_id, fullName: u.full_name });

// Loads the user (if any) from the session cookie / bearer token onto req.user.
function loadUser(db) {
  const find = db.prepare('SELECT * FROM users WHERE id = ?');
  return (req, _res, next) => {
    let token = req.cookies?.[config.cookieName];
    const h = req.get('authorization');
    if (!token && h && /^Bearer /i.test(h)) token = h.slice(7).trim();
    if (token) {
      try {
        const payload = jwt.verify(token, config.jwtSecret, { algorithms: ['HS256'] });
        const user = find.get(payload.sub);
        if (user && user.role === payload.role) req.user = user;
      } catch { /* invalid or expired token => treated as signed out */ }
    }
    next();
  };
}

function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user) return res.status(401).json({ error: 'Please sign in to continue.' });
    if (!roles.includes(req.user.role)) {
      return res.status(403).json({ error: 'This action is not available for your account type.' });
    }
    next();
  };
}

module.exports = { ROLES, issueToken, setAuthCookie, clearAuthCookie, publicUser, loadUser, requireRole };
