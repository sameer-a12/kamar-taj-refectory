import { Router } from 'express';
import { config } from '../config.js';
import { query, withTransaction } from '../db.js';
import { requireRole } from '../auth.js';
import { addLedgerEntry } from '../ledger.js';
import { createQrToken, tokenExpiresAtMs, windowFor } from '../qr.js';

const MEAL_TYPES = ['breakfast', 'lunch', 'dinner'];

const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

const DATE_TIME_PATTERN =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,3})?)?(?:Z|[+-](\d{2}):(\d{2}))$/;

const DATE_TIME_FIELDS = ['serveStart', 'serveEnd', 'cutoffAt'];

const MEAL_ID_PATTERN = /^[1-9]\d*$/;

const MAX_INTEGER_ID = 2147483647;

function isLeapYear(year) {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

function daysInMonth(year, month) {
  return [31, isLeapYear(year) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1];
}

function isRealDate(year, month, day) {
  return year >= 1 && month >= 1 && month <= 12 && day >= 1 && day <= daysInMonth(year, month);
}

export function isValidDate(value) {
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

function parseMealId(rawMealId) {
  if (!MEAL_ID_PATTERN.test(rawMealId) || Number(rawMealId) > MAX_INTEGER_ID) {
    return null;
  }
  return Number(rawMealId);
}

export function toMeal(row) {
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

mealsRouter.put('/api/meals/:mealId/choice', requireRole('student'), async (req, res) => {
  const mealId = parseMealId(req.params.mealId);
  if (mealId === null) {
    res.status(400).json({ error: 'mealId must be a positive whole number' });
    return;
  }

  const { optedIn } = req.body ?? {};
  if (typeof optedIn !== 'boolean') {
    res.status(400).json({ error: 'optedIn must be true or false' });
    return;
  }

  const studentId = req.user.id;

  const outcome = await withTransaction(async (client) => {
    const { rows: userRows } = await client.query(
      'SELECT dietary_pref FROM users WHERE id = $1 FOR UPDATE',
      [studentId],
    );
    if (userRows.length === 0) {
      return { status: 401, error: 'Not logged in' };
    }

    const { rows } = await client.query(
      `INSERT INTO meal_choices (student_id, meal_id, opted_in, dietary_pref)
       SELECT $1, m.id, $2, $3 FROM meals m
       WHERE m.id = $4 AND m.cutoff_at > statement_timestamp()
       ON CONFLICT (student_id, meal_id) DO UPDATE
         SET opted_in = EXCLUDED.opted_in,
             dietary_pref = EXCLUDED.dietary_pref,
             updated_at = now()
       RETURNING meal_id, opted_in, dietary_pref`,
      [studentId, optedIn, userRows[0].dietary_pref, mealId],
    );

    if (rows.length === 0) {
      const { rows: mealRows } = await client.query('SELECT 1 FROM meals WHERE id = $1', [mealId]);
      if (mealRows.length === 0) {
        return { status: 404, error: 'Meal not found' };
      }
      return { status: 409, error: 'Choices for this meal are locked (the cutoff has passed)' };
    }

    const choice = {
      mealId: rows[0].meal_id,
      optedIn: rows[0].opted_in,
      dietaryPref: rows[0].dietary_pref,
    };
    await addLedgerEntry(client, {
      eventType: 'choice_updated',
      actorId: studentId,
      studentId,
      mealId,
      details: { optedIn: choice.optedIn, dietaryPref: choice.dietaryPref },
    });
    return { status: 200, choice };
  });

  if (outcome.error) {
    res.status(outcome.status).json({ error: outcome.error });
    return;
  }
  res.json(outcome.choice);
});

mealsRouter.get('/api/meals/:mealId/qr-token', requireRole('student'), async (req, res) => {
  const mealId = parseMealId(req.params.mealId);
  if (mealId === null) {
    res.status(400).json({ error: 'mealId must be a positive whole number' });
    return;
  }

  const { rows } = await query(
    `SELECT statement_timestamp() AS now,
            EXISTS (SELECT 1 FROM meals WHERE id = $1) AS meal_exists`,
    [mealId],
  );
  if (!rows[0].meal_exists) {
    res.status(404).json({ error: 'Meal not found' });
    return;
  }

  const nowMs = rows[0].now.getTime();
  const token = createQrToken({ studentId: req.user.id, mealId, nowMs });
  res.json({
    token,
    expiresAt: new Date(tokenExpiresAtMs(windowFor(nowMs))).toISOString(),
  });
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
