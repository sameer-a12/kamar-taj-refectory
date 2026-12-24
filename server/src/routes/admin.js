import { Router } from 'express';
import { config } from '../config.js';
import { query } from '../db.js';
import { requireRole } from '../auth.js';
import { isValidDate, toMeal } from './meals.js';

const BAD_DATE = 'date must be a real date in the form YYYY-MM-DD';

async function resolveDay(rawDate) {
  if (rawDate !== undefined && !isValidDate(rawDate)) {
    return null;
  }
  const { rows } = await query(
    'SELECT COALESCE($1::date, (statement_timestamp() AT TIME ZONE $2::text)::date) AS day',
    [rawDate ?? null, config.appTimeZone],
  );
  return rows[0].day;
}

export const adminRouter = Router();

adminRouter.get('/api/head-counts', requireRole('admin'), async (req, res) => {
  const day = await resolveDay(req.query.date);
  if (day === null) {
    res.status(400).json({ error: BAD_DATE });
    return;
  }

  const { rows } = await query(
    `SELECT m.id, m.meal_date, m.meal_type, m.serve_start, m.serve_end, m.cutoff_at,
            m.cutoff_at <= statement_timestamp() AS cutoff_passed,
            COALESCE(c.total, 0) AS opted_in_total,
            COALESCE(c.veg, 0) AS opted_in_veg,
            COALESCE(c.non_veg, 0) AS opted_in_non_veg,
            COALESCE(k.checked_in, 0) AS checked_in
     FROM meals m
     LEFT JOIN (
       SELECT meal_id,
              count(*) FILTER (WHERE opted_in)::int AS total,
              count(*) FILTER (WHERE opted_in AND dietary_pref = 'veg')::int AS veg,
              count(*) FILTER (WHERE opted_in AND dietary_pref = 'non_veg')::int AS non_veg
       FROM meal_choices GROUP BY meal_id
     ) c ON c.meal_id = m.id
     LEFT JOIN (
       SELECT meal_id, count(*)::int AS checked_in FROM check_ins GROUP BY meal_id
     ) k ON k.meal_id = m.id
     WHERE m.meal_date = $1
     ORDER BY m.serve_start`,
    [day],
  );

  res.json({
    date: day,
    meals: rows.map((row) => ({
      ...toMeal(row),
      cutoffPassed: row.cutoff_passed,
      optedIn: {
        total: row.opted_in_total,
        veg: row.opted_in_veg,
        nonVeg: row.opted_in_non_veg,
      },
      checkedIn: row.checked_in,
    })),
  });
});

adminRouter.get('/api/ledger', requireRole('admin'), async (req, res) => {
  const day = await resolveDay(req.query.date);
  if (day === null) {
    res.status(400).json({ error: BAD_DATE });
    return;
  }

  const { rows } = await query(
    `SELECT l.id, l.event_type, l.created_at, l.actor_id, a.full_name AS actor_name,
            l.student_id, s.full_name AS student_name,
            l.meal_id, m.meal_date, m.meal_type, l.details
     FROM ledger l
     JOIN users a ON a.id = l.actor_id
     LEFT JOIN users s ON s.id = l.student_id
     LEFT JOIN meals m ON m.id = l.meal_id
     WHERE l.created_at >= ($1::date::timestamp AT TIME ZONE $2::text)
       AND l.created_at < (($1::date + 1)::timestamp AT TIME ZONE $2::text)
     ORDER BY l.id DESC`,
    [day, config.appTimeZone],
  );

  res.json({
    date: day,
    entries: rows.map((row) => ({
      id: row.id,
      eventType: row.event_type,
      createdAt: row.created_at,
      actorId: row.actor_id,
      actorName: row.actor_name,
      studentId: row.student_id,
      studentName: row.student_name,
      mealId: row.meal_id,
      mealDate: row.meal_date,
      mealType: row.meal_type,
      details: row.details,
    })),
  });
});
