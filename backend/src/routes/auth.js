'use strict';
const express = require('express');
const bcrypt = require('bcryptjs');
const { ROLES, issueToken, setAuthCookie, clearAuthCookie, publicUser } = require('../auth');
const v = require('../validate');

// A fixed hash used to keep login timing similar whether or not the account exists.
const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', 10);

module.exports = function authRoutes(db) {
  const router = express.Router();
  const byLogin = db.prepare('SELECT * FROM users WHERE role = ? AND lower(login_id) = lower(?)');
  const insert = db.prepare('INSERT INTO users (role, login_id, full_name, password_hash) VALUES (?,?,?,?)');
  const byId = db.prepare('SELECT * FROM users WHERE id = ?');
  const farmerNameTaken = db.prepare("SELECT 1 FROM users WHERE role = 'farmer' AND lower(full_name) = lower(?)");

  router.post('/register', async (req, res, next) => {
    try {
      const b = req.body || {};
      const role = v.oneOf(b.role, 'Role', ROLES, 'role');
      const fullName = v.str(b.fullName, 'Full name', { min: 2, max: 80, field: 'fullName' });
      const loginId = v.str(b.loginId, 'Login ID', { min: 3, max: 32, field: 'loginId' });
      if (!/^[A-Za-z0-9._@-]+$/.test(loginId)) {
        throw new v.ValidationError('Login ID may only contain letters, numbers and . _ @ -', 'loginId');
      }
      const password = typeof b.password === 'string' ? b.password : '';
      if (password.length < 8) throw new v.ValidationError('Password must be at least 8 characters.', 'password');
      if (Buffer.byteLength(password) > 72) throw new v.ValidationError('Password is too long (max 72 bytes).', 'password');

      if (byLogin.get(role, loginId)) {
        return res.status(409).json({ error: 'That login ID is already taken for this role.', field: 'loginId' });
      }
      if (role === 'farmer' && farmerNameTaken.get(fullName)) {
        return res.status(409).json({ error: 'A farmer with this name is already registered. Use your full farm name.', field: 'fullName' });
      }
      const hash = await bcrypt.hash(password, 10);
      const id = insert.run(role, loginId, fullName, hash).lastInsertRowid;
      const user = byId.get(id);
      setAuthCookie(req, res, issueToken(user));
      res.status(201).json({ user: publicUser(user) });
    } catch (e) { next(e); }
  });

  router.post('/login', async (req, res, next) => {
    try {
      const b = req.body || {};
      const role = v.oneOf(b.role, 'Role', ROLES, 'role');
      const loginId = typeof b.loginId === 'string' ? b.loginId.trim() : '';
      const password = typeof b.password === 'string' ? b.password : '';
      if (!loginId || !password) throw new v.ValidationError('Please enter your login ID and password.');
      const user = byLogin.get(role, loginId);
      const ok = await bcrypt.compare(password, user ? user.password_hash : DUMMY_HASH);
      if (!user || !ok) return res.status(401).json({ error: 'Invalid login ID or password for this role.' });
      setAuthCookie(req, res, issueToken(user));
      res.json({ user: publicUser(user) });
    } catch (e) { next(e); }
  });

  router.post('/logout', (_req, res) => {
    clearAuthCookie(res);
    res.json({ ok: true });
  });

  router.get('/me', (req, res) => {
    res.json({ user: req.user ? publicUser(req.user) : null });
  });

  return router;
};
