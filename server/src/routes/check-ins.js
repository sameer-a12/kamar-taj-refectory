import { Router } from 'express';
import { query, withTransaction } from '../db.js';
import { requireRole } from '../auth.js';
import { addLedgerEntry } from '../ledger.js';
import { verifyQrToken } from '../qr.js';

const REFUSALS = {
  invalid: { status: 400, error: 'This QR code is not valid' },
  expired: { status: 400, error: 'This QR code has expired' },
  not_serving: { status: 409, error: 'This meal is not being served now' },
  not_opted_in: { status: 409, error: 'This student did not opt in to this meal' },
  already_checked_in: { status: 409, error: 'This student has already checked in for this meal' },
};

function refuse(res, reason) {
  const { status, error } = REFUSALS[reason];
  res.status(status).json({ error, reason });
}

export const checkInsRouter = Router();

checkInsRouter.post('/api/check-ins', requireRole('admin', 'staff'), async (req, res) => {
  const { token } = req.body ?? {};

  const { rows: clockRows } = await query('SELECT statement_timestamp() AS now');
  const verified = verifyQrToken(token, clockRows[0].now.getTime());
  if (!verified.ok) {
    refuse(res, verified.reason);
    return;
  }

  const { studentId, mealId, window } = verified;
  const scannerId = req.user.id;

  let outcome;
  try {
    outcome = await withTransaction(async (client) => {
      const { rows } = await client.query(
        `WITH inserted AS (
           INSERT INTO check_ins (student_id, meal_id, scanned_by, checked_in_at)
           SELECT c.student_id, m.id, $3, statement_timestamp()
           FROM meals m
           JOIN meal_choices c ON c.meal_id = m.id AND c.student_id = $1 AND c.opted_in
           JOIN users u ON u.id = c.student_id AND u.role = 'student'
           WHERE m.id = $2
             AND m.serve_start <= statement_timestamp() AND statement_timestamp() < m.serve_end
           RETURNING id, student_id, meal_id, checked_in_at
         )
         SELECT i.id, i.student_id, i.meal_id, i.checked_in_at, u.full_name, c.dietary_pref
         FROM inserted i
         JOIN users u ON u.id = i.student_id
         JOIN meal_choices c ON c.student_id = i.student_id AND c.meal_id = i.meal_id`,
        [studentId, mealId, scannerId],
      );

      if (rows.length === 0) {
        const { rows: lookupRows } = await client.query(
          `SELECT m.serve_start <= statement_timestamp() AND statement_timestamp() < m.serve_end
                    AS serving,
                  u.role AS user_role,
                  COALESCE(c.opted_in, false) AS opted_in
           FROM meals m
           LEFT JOIN users u ON u.id = $1
           LEFT JOIN meal_choices c ON c.meal_id = m.id AND c.student_id = $1
           WHERE m.id = $2`,
          [studentId, mealId],
        );
        if (lookupRows.length === 0) return { reason: 'invalid' };
        const lookup = lookupRows[0];
        if (lookup.user_role !== 'student') return { reason: 'invalid' };
        if (!lookup.serving || lookup.opted_in) return { reason: 'not_serving' };
        return { reason: 'not_opted_in' };
      }

      const row = rows[0];
      await addLedgerEntry(client, {
        eventType: 'check_in',
        actorId: scannerId,
        studentId: row.student_id,
        mealId: row.meal_id,
        details: { checkInId: row.id, tokenWindow: window },
      });
      return { checkIn: row };
    });
  } catch (err) {
    if (err.code === '23505' && err.constraint === 'check_ins_student_meal_unique') {
      refuse(res, 'already_checked_in');
      return;
    }
    throw err;
  }

  if (outcome.reason) {
    refuse(res, outcome.reason);
    return;
  }

  const { checkIn } = outcome;
  res.status(201).json({
    checkInId: checkIn.id,
    studentId: checkIn.student_id,
    studentName: checkIn.full_name,
    mealId: checkIn.meal_id,
    dietaryPref: checkIn.dietary_pref,
    checkedInAt: checkIn.checked_in_at,
  });
});
