import { Router } from 'express';
import { withTransaction } from '../db.js';
import { requireRole, toPublicUser } from '../auth.js';
import { addLedgerEntry } from '../ledger.js';

const DIETARY_PREFS = ['veg', 'non_veg'];

export const meRouter = Router();

meRouter.put('/api/me/dietary-pref', requireRole('student'), async (req, res) => {
  const { dietaryPref } = req.body ?? {};
  if (!DIETARY_PREFS.includes(dietaryPref)) {
    res.status(400).json({ error: 'dietaryPref must be veg or non_veg' });
    return;
  }

  const studentId = req.user.id;

  const outcome = await withTransaction(async (client) => {
    const { rows: lockedRows } = await client.query(
      'SELECT dietary_pref FROM users WHERE id = $1 FOR UPDATE',
      [studentId],
    );
    if (lockedRows.length === 0) {
      return { status: 401, error: 'Not logged in' };
    }
    const from = lockedRows[0].dietary_pref;

    const { rows: userRows } = await client.query(
      `UPDATE users SET dietary_pref = $2 WHERE id = $1
       RETURNING id, username, full_name, role, dietary_pref`,
      [studentId, dietaryPref],
    );

    await client.query(
      `UPDATE meal_choices mc
       SET dietary_pref = $2, updated_at = now()
       FROM meals m
       WHERE mc.meal_id = m.id
         AND mc.student_id = $1
         AND m.cutoff_at > statement_timestamp()`,
      [studentId, dietaryPref],
    );

    await addLedgerEntry(client, {
      eventType: 'preference_updated',
      actorId: studentId,
      studentId,
      details: { from, to: dietaryPref },
    });

    return { status: 200, user: toPublicUser(userRows[0]) };
  });

  if (outcome.error) {
    res.status(outcome.status).json({ error: outcome.error });
    return;
  }
  res.json(outcome.user);
});
