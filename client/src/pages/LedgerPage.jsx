import { useCallback, useEffect, useRef, useState } from 'react';
import { apiRequest } from '../api.js';
import {
  formatIstClock,
  formatIstDateTime,
  formatIstTime,
  formatMealDate,
  formatServingTime,
  istDateOf,
  mealTypeName,
} from '../time.js';

const NONE = '–';
const EVENT_NAMES = {
  meal_created: 'Meal created',
  choice_updated: 'Choice',
  preference_updated: 'Preference',
  check_in: 'Check-in',
};
const DIET_NAMES = { veg: 'Veg', non_veg: 'Non-veg' };

function dietName(value) {
  return DIET_NAMES[value] ?? String(value);
}

function rawDetails(details) {
  try {
    return JSON.stringify(details) ?? NONE;
  } catch {
    return NONE;
  }
}

function detailsText(entry) {
  const details = entry.details ?? {};
  try {
    if (entry.eventType === 'meal_created') {
      const cutoff =
        istDateOf(details.cutoffAt) === details.mealDate
          ? formatIstTime(details.cutoffAt)
          : formatIstDateTime(details.cutoffAt);
      return `${formatServingTime(details.serveStart, details.serveEnd)}, cutoff ${cutoff}`;
    }
    if (entry.eventType === 'choice_updated') {
      return `${details.optedIn ? 'In' : 'Out'}, ${dietName(details.dietaryPref)}`;
    }
    if (entry.eventType === 'preference_updated') {
      return `${dietName(details.from)} to ${dietName(details.to)}`;
    }
    if (entry.eventType === 'check_in') {
      return NONE;
    }
  } catch {
    return rawDetails(entry.details);
  }
  return rawDetails(entry.details);
}

function mealText(entry) {
  if (entry.mealId === null) {
    return NONE;
  }
  return `${mealTypeName(entry.mealType)}, ${formatMealDate(entry.mealDate)}`;
}

function cellClass(value, base) {
  return value === NONE ? `ledger-labelled ${base} ledger-none` : `ledger-labelled ${base}`;
}

function LedgerRow({ entry }) {
  const studentName = entry.studentName ?? NONE;
  const meal = mealText(entry);
  const details = detailsText(entry);
  return (
    <tr>
      <td className="ledger-time">
        {formatIstClock(entry.createdAt)}
        <span className="ledger-time-zone"> IST</span>
      </td>
      <td className="ledger-event">{EVENT_NAMES[entry.eventType] ?? entry.eventType}</td>
      <td className="ledger-labelled ledger-one-line" data-label="By">
        {entry.actorName}
      </td>
      <td className={cellClass(studentName, 'ledger-one-line')} data-label="Student">
        {studentName}
      </td>
      <td className={cellClass(meal, 'ledger-one-line')} data-label="Meal">
        {meal}
      </td>
      <td className={cellClass(details, 'ledger-details')} data-label="Details">
        {details}
      </td>
    </tr>
  );
}

export function LedgerPage() {
  const [pickedDate, setPickedDate] = useState('');
  const [report, setReport] = useState(null);
  const [updatedAt, setUpdatedAt] = useState(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState('');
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
    const path = date ? `/api/ledger?date=${encodeURIComponent(date)}` : '/api/ledger';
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

  return (
    <main className="page page-wide">
      <h1 className="page-title">Ledger</h1>
      <section className="card">
        <div className="day-row">
          <div className="field">
            <label htmlFor="ledger-date">Date</label>
            <input
              id="ledger-date"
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
      {report !== null && report.entries.length === 0 && (
        <section className="card">
          <p className="quiet">No ledger rows on this day.</p>
        </section>
      )}
      {report !== null && report.entries.length > 0 && (
        <section className="card ledger-card" aria-label="Ledger rows">
          <table className="ledger-table">
            <thead>
              <tr>
                <th scope="col">Time (IST)</th>
                <th scope="col">Event</th>
                <th scope="col">By</th>
                <th scope="col">Student</th>
                <th scope="col">Meal</th>
                <th scope="col">Details</th>
              </tr>
            </thead>
            <tbody>
              {report.entries.map((entry) => (
                <LedgerRow key={entry.id} entry={entry} />
              ))}
            </tbody>
          </table>
        </section>
      )}
    </main>
  );
}
