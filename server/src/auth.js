import { query } from './db.js';

export const BCRYPT_COST = 12;

export const ROLES = ['student', 'staff', 'admin'];

export function toPublicUser(row) {
  return {
    id: row.id,
    username: row.username,
    fullName: row.full_name,
    role: row.role,
    dietaryPref: row.dietary_pref,
  };
}

export function destroySession(req) {
  return new Promise((resolve, reject) => {
    req.session.destroy((err) => (err ? reject(err) : resolve()));
  });
}

export async function requireAuth(req, res, next) {
  const userId = req.session?.userId;
  if (!userId) {
    res.status(401).json({ error: 'Not logged in' });
    return;
  }

  const { rows } = await query(
    'SELECT id, username, full_name, role, dietary_pref FROM users WHERE id = $1',
    [userId],
  );

  if (rows.length === 0) {
    await destroySession(req);
    res.status(401).json({ error: 'Not logged in' });
    return;
  }

  req.user = toPublicUser(rows[0]);
  next();
}

export function requireRole(...roles) {
  if (roles.length === 0) {
    throw new Error('requireRole needs at least one role.');
  }
  for (const role of roles) {
    if (!ROLES.includes(role)) {
      throw new Error(`requireRole got an unknown role: ${JSON.stringify(role)}.`);
    }
  }

  return (req, res, next) => {
    if (!req.user) {
      res.status(401).json({ error: 'Not logged in' });
      return;
    }
    if (!roles.includes(req.user.role)) {
      res.status(403).json({ error: 'You do not have access to this' });
      return;
    }
    next();
  };
}
