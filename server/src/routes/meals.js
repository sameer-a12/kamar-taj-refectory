import { Router } from 'express';
import { config } from '../config.js';
import { query, withTransaction } from '../db.js';
import { requireRole } from '../auth.js';
import { addLedgerEntry } from '../ledger.js';

const MEAL_TYPES = ['breakfast', 'lunch', 'dinner'];

const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

const DATE_TIME_PATTERN =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,3})?)?(?:Z|[+-](\d{2}):(\d{2}))$/;

const DATE_TIME_FIELDS = ['serveStart', 'serveEnd', 'cutoffAt'];

function isLeapYear(year) {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

function daysInMonth(year, month) {
  return [31, isLeapYear(year) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1];
}

function isRealDate(year, month, day) {
  return year >= 1 && month >= 1 && month <= 12 && day >= 1 && day <= daysInMonth(year, month);
}

function isValidDate(value) {
  if (typeof value !== 'string') return false;
  const match = DATE_PATTERN.exec(value);
  if (!match) return false;
  return isRealDate(Number(match[1]), Number(match[2]), Number(match[3]));
}

function isValidDateTime(value) {
  if (typeof value !== 'string') return false;
  const match = DATE_TIME_PATTERN.exec(value);
  if (!match) return false;
  const [, year, month, day, hour, minute, second = '0', offsetHour = '0', offsetMinute = '0'] =
    match;
  return (
    isRealDate(Number(year), Number(month), Number(day)) &&
    Number(hour) <= 23 &&
    Number(minute) <= 59 &&
    Number(second) <= 59 &&
    Number(offsetHour) <= 14 &&
    Number(offsetMinute) <= 59
  );
}

function findMealProblem(body) {
  if (!isValidDate(body.mealDate)) {
    return 'mealDate must be a real date in the form YYYY-MM-DD';
  }
  if (!MEAL_TYPES.includes(body.mealType)) {
    return 'mealType must be breakfast, lunch or dinner';
  }
  for (const field of DATE_TIME_FIELDS) {
    if (!isValidDateTime(body[field])) {
      return `${field} must be a date and time with a time zone, e.g. 2099-01-10T12:30:00+05:30`;
    }
  }
  const serveStart = Date.parse(body.serveStart);
  if (Date.parse(body.serveEnd) <= serveStart) {
    return 'serveEnd must be after serveStart';
  }
  if (Date.parse(body.cutoffAt) >= serveStart) {
    return 'cutoffAt must be before serveStart';
  }
  return null;
}

function toMeal(row) {
  return {
    id: row.id,
    mealDate: row.meal_date,
    mealType: row.meal_type,
    serveStart: row.serve_start,
    serveEnd: row.serve_end,
    cutoffAt: row.cutoff_at,
  };
}

export const mealsRouter = Router();

mealsRouter.post('/api/meals', requireRole('admin'), async (req, res) => {
  const body = req.body ?? {};
  const problem = findMealProblem(body);
  if (problem) {
    res.status(400).json({ error: problem });
    return;
  }

  const { mealDate, mealType, serveStart, serveEnd, cutoffAt } = body;

  const { rows: checkRows } = await query(
    `SELECT ($1::timestamptz AT TIME ZONE $2::text)::date = $3::date AS date_matches,
            $4::timestamptz > statement_timestamp() AS cutoff_in_future`,
    [serveStart, config.appTimeZone, mealDate, cutoffAt],
  );
  const check = checkRows[0];
  if (!check.date_matches) {
    res.status(400).json({
      error: `mealDate must be the date of serveStart in ${config.appTimeZone} time`,
    });
    return;
  }
  if (!check.cutoff_in_future) {
    res.status(400).json({ error: 'cutoffAt must be in the future' });
    return;
  }

  let meal;
  try {
    meal = await withTransaction(async (client) => {
      const { rows } = await client.query(
        `INSERT INTO meals (meal_date, meal_type, serve_start, serve_end, cutoff_at, created_by)
         VALUES ($1, $2, $3, $4, $5, $6)
         RETURNING id, meal_date, meal_type, serve_start, serve_end, cutoff_at`,
        [mealDate, mealType, serveStart, serveEnd, cutoffAt, req.user.id],
      );
      const created = toMeal(rows[0]);
      const { id, ...details } = created;
      await addLedgerEntry(client, {
        eventType: 'meal_created',
        actorId: req.user.id,
        mealId: id,
        details,
      });
      return created;
    });
  } catch (err) {
    if (err.code === '23505' && err.constraint === 'meals_date_type_unique') {
      res.status(409).json({ error: `A ${mealType} already exists for ${mealDate}` });
      return;
    }
    throw err;
  }

  res.status(201).json(meal);
});

mealsRouter.get('/api/meals', requireRole('student'), async (req, res) => {
  const { rows: clockRows } = await query('SELECT now() AS server_now');

  const { rows } = await query(
    `SELECT m.id, m.meal_date, m.meal_type, m.serve_start, m.serve_end, m.cutoff_at,
            m.cutoff_at <= statement_timestamp() AS cutoff_passed,
            COALESCE(c.opted_in, false) AS opted_in
     FROM meals m
     LEFT JOIN meal_choices c ON c.meal_id = m.id AND c.student_id = $1
     WHERE m.serve_end > now()
     ORDER BY m.serve_start`,
    [req.user.id],
  );

  res.json({
    serverNow: clockRows[0].server_now,
    meals: rows.map((row) => ({
      ...toMeal(row),
      cutoffPassed: row.cutoff_passed,
      optedIn: row.opted_in,
    })),
  });
});
