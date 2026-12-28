import { useCallback, useEffect, useRef, useState } from 'react';
import { apiRequest } from '../api.js';
import {
  formatIstDateTime,
  formatIstTime,
  formatMealDate,
  formatServingTime,
  istDateOf,
  mealTypeName,
  toIstIso,
} from '../time.js';

const MEAL_TYPES = ['breakfast', 'lunch', 'dinner'];

const PLAIN_REFUSALS = {
  'cutoffAt must be before serveStart': 'The cutoff must be before serving starts',
  'serveEnd must be after serveStart': 'Serving must end after it starts',
  'cutoffAt must be in the future': 'The cutoff must be in the future',
};

const ALREADY_EXISTS = /^A (breakfast|lunch|dinner) already exists for (\d{4}-\d{2}-\d{2})$/;

function plainRefusal(message) {
  if (Object.hasOwn(PLAIN_REFUSALS, message)) {
    return PLAIN_REFUSALS[message];
  }
  const match = ALREADY_EXISTS.exec(message);
  if (match) {
    return `A ${match[1]} already exists for ${formatMealDate(match[2])}`;
  }
  return message;
}

function cutoffText(meal) {
  return istDateOf(meal.cutoffAt) === meal.mealDate
    ? formatIstTime(meal.cutoffAt)
    : formatIstDateTime(meal.cutoffAt);
}

function MealCount({ meal }) {
  const cutoff = cutoffText(meal);
  return (
    <section className="card meal-count" aria-label={mealTypeName(meal.mealType)}>
      <div className="meal-count-head">
        <h2 className="card-heading">{mealTypeName(meal.mealType)}</h2>
        <span className="quiet">{formatServingTime(meal.serveStart, meal.serveEnd)}</span>
      </div>
      {meal.cutoffPassed && <p className="quiet">Cutoff {cutoff}, locked</p>}
      <div className="to-cook">
        <h3 className="to-cook-heading">{meal.cutoffPassed ? 'To cook' : 'To cook so far'}</h3>
        {!meal.cutoffPassed && <p className="quiet">Can still change until {cutoff}.</p>}
        <div className="to-cook-numbers">
          <p className="cook-number">
            <span className="cook-count">{meal.optedIn.veg}</span> veg
          </p>
          <p className="cook-number">
            <span className="cook-count">{meal.optedIn.nonVeg}</span> non-veg
          </p>
        </div>
      </div>
      <p>
        Checked in: {meal.checkedIn} of {meal.optedIn.total}
      </p>
    </section>
  );
}

export function AdminMealsPage() {
  const [pickedDate, setPickedDate] = useState('');
  const [report, setReport] = useState(null);
  const [updatedAt, setUpdatedAt] = useState(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [mealDate, setMealDate] = useState('');
  const [mealType, setMealType] = useState('');
  const [startTime, setStartTime] = useState('');
  const [endTime, setEndTime] = useState('');
  const [cutoffDate, setCutoffDate] = useState('');
  const [cutoffTime, setCutoffTime] = useState('');
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState('');
  const [createSuccess, setCreateSuccess] = useState('');
  const activeRef = useRef(true);
  const loadCounter = useRef(0);

  const load = useCallback(async (date, keepShown) => {
    loadCounter.current += 1;
    const loadId = loadCounter.current;
    setLoading(true);
    setLoadError('');
    if (!keepShown) {
      setReport(null);
    }
    const path = date ? `/api/head-counts?date=${encodeURIComponent(date)}` : '/api/head-counts';
    try {
      const reply = await apiRequest('GET', path);
      if (!activeRef.current || loadId !== loadCounter.current) {
        return;
      }
      setReport(reply);
      setUpdatedAt(Date.now());
    } catch (err) {
      if (!activeRef.current || loadId !== loadCounter.current || err.status === 401) {
        return;
      }
      setLoadError(err.message);
    } finally {
      if (activeRef.current && loadId === loadCounter.current) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    activeRef.current = true;
    load('', false);
    return () => {
      activeRef.current = false;
      loadCounter.current += 1;
    };
  }, [load]);

  function changeDate(value) {
    setPickedDate(value);
    load(value, false);
  }

  function changeMealDate(value) {
    setMealDate(value);
    if (cutoffDate === '' || cutoffDate === mealDate) {
      setCutoffDate(value);
    }
  }

  async function createMeal(event) {
    event.preventDefault();
    if (creating) {
      return;
    }
    setCreating(true);
    setCreateError('');
    setCreateSuccess('');
    try {
      const created = await apiRequest('POST', '/api/meals', {
        mealDate,
        mealType,
        serveStart: toIstIso(mealDate, startTime),
        serveEnd: toIstIso(mealDate, endTime),
        cutoffAt: toIstIso(cutoffDate, cutoffTime),
      });
      if (!activeRef.current) {
        return;
      }
      setCreateSuccess(
        `Meal created: ${mealTypeName(created.mealType)}, ${formatMealDate(created.mealDate)}`,
      );
      setMealDate('');
      setCutoffDate('');
      setPickedDate(created.mealDate);
      load(created.mealDate, false);
    } catch (err) {
      if (!activeRef.current || err.status === 401) {
        return;
      }
      setCreateError(plainRefusal(err.message));
    } finally {
      if (activeRef.current) {
        setCreating(false);
      }
    }
  }

  return (
    <main className="page page-wide">
      <h1 className="page-title">Meals</h1>
      <section className="card">
        <div className="day-row">
          <div className="field">
            <label htmlFor="meals-date">Date</label>
            <input
              id="meals-date"
              type="date"
              value={pickedDate}
              onChange={(event) => changeDate(event.target.value)}
            />
          </div>
          <button
            type="button"
            className="button-secondary"
            onClick={() => load(pickedDate, true)}
            disabled={loading}
          >
            Refresh
          </button>
        </div>
        {report !== null && (
          <p className="day-status quiet">
            <span>Showing {formatMealDate(report.date)}</span>
            {updatedAt !== null && <span>Updated {formatIstTime(updatedAt)}</span>}
          </p>
        )}
      </section>
      {loadError && (
        <p className="message error" role="alert">
          {loadError}
        </p>
      )}
      {report === null && loading && (
        <section className="card">
          <p className="quiet">Loading…</p>
        </section>
      )}
      {report !== null && report.meals.length === 0 && (
        <section className="card">
          <p className="quiet">No meals on this day.</p>
        </section>
      )}
      {report !== null && report.meals.length > 0 && (
        <div className="meal-counts">
          {report.meals.map((meal) => (
            <MealCount key={meal.id} meal={meal} />
          ))}
        </div>
      )}
      <section className="card" aria-labelledby="new-meal-heading">
        <h2 id="new-meal-heading" className="card-heading">
          New meal
        </h2>
        <form className="meal-form" onSubmit={createMeal}>
          <div className="form-grid">
            <div className="field">
              <label htmlFor="new-meal-date">Meal date</label>
              <input
                id="new-meal-date"
                type="date"
                value={mealDate}
                onChange={(event) => changeMealDate(event.target.value)}
                required
              />
            </div>
            <div className="field">
              <label htmlFor="new-meal-type">Meal type</label>
              <select
                id="new-meal-type"
                value={mealType}
                onChange={(event) => setMealType(event.target.value)}
                required
              >
                <option value="" disabled>
                  Choose a type
                </option>
                {MEAL_TYPES.map((type) => (
                  <option key={type} value={type}>
                    {mealTypeName(type)}
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label htmlFor="new-meal-start">Serving starts</label>
              <input
                id="new-meal-start"
                type="time"
                value={startTime}
                onChange={(event) => setStartTime(event.target.value)}
                required
              />
            </div>
            <div className="field">
              <label htmlFor="new-meal-end">Serving ends</label>
              <input
                id="new-meal-end"
                type="time"
                value={endTime}
                onChange={(event) => setEndTime(event.target.value)}
                required
              />
            </div>
            <div className="field">
              <label htmlFor="new-meal-cutoff-date">Cutoff date</label>
              <input
                id="new-meal-cutoff-date"
                type="date"
                value={cutoffDate}
                onChange={(event) => setCutoffDate(event.target.value)}
                required
              />
            </div>
            <div className="field">
              <label htmlFor="new-meal-cutoff-time">Cutoff time</label>
              <input
                id="new-meal-cutoff-time"
                type="time"
                value={cutoffTime}
                onChange={(event) => setCutoffTime(event.target.value)}
                required
              />
            </div>
          </div>
          <button type="submit" className="button-primary button-full" disabled={creating}>
            Create meal
          </button>
          {createError && (
            <p className="message error" role="alert">
              {createError}
            </p>
          )}
          {createSuccess && (
            <p className="message success" role="status">
              {createSuccess}
            </p>
          )}
        </form>
      </section>
    </main>
  );
}
