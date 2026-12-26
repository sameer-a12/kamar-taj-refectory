import { useCallback, useEffect, useRef, useState } from 'react';
import { apiRequest } from '../api.js';
import {
  countdownText,
  dayLabel,
  formatServingTime,
  greetingFor,
  mealTitle,
  mealTypeName,
} from '../time.js';
import { useServerClock } from '../useServerClock.js';

const DIET_NOTE =
  'Applies to new choices and to meals that are not locked yet. Locked meals keep your old choice.';

function servingText(meal) {
  return formatServingTime(meal.serveStart, meal.serveEnd);
}

function isLocked(meal, nowMs) {
  return meal.cutoffPassed || (nowMs !== null && Date.parse(meal.cutoffAt) <= nowMs);
}

function isServing(meal, nowMs) {
  return (
    nowMs !== null && Date.parse(meal.serveStart) <= nowMs && nowMs < Date.parse(meal.serveEnd)
  );
}

function cutoffText(meal, nowMs) {
  if (meal.cutoffPassed || nowMs === null) {
    return 'Locked';
  }
  return countdownText(Date.parse(meal.cutoffAt) - nowMs);
}

function groupByDay(meals) {
  const groups = [];
  for (const meal of meals) {
    const last = groups[groups.length - 1];
    if (last && last.mealDate === meal.mealDate) {
      last.meals.push(meal);
    } else {
      groups.push({ mealDate: meal.mealDate, meals: [meal] });
    }
  }
  return groups;
}

function TwoPartChoice({ label, options, value, disabled, onChange }) {
  return (
    <div className="two-part" role="group" aria-label={label}>
      {options.map((option) => (
        <button
          key={option.label}
          type="button"
          aria-pressed={value === option.value}
          disabled={disabled}
          onClick={() => onChange(option.value)}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

export function MyMealsPage({ user, onUserChange, onShowQr }) {
  const [list, setList] = useState(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [choiceError, setChoiceError] = useState('');
  const [pendingIds, setPendingIds] = useState([]);
  const [dietPending, setDietPending] = useState(false);
  const [dietError, setDietError] = useState('');
  const loadCounter = useRef(0);
  const activeRef = useRef(false);
  const reloadedFor = useRef(new Set());

  const nowMs = useServerClock(list?.serverNow, list?.receivedAt);

  const load = useCallback(async () => {
    loadCounter.current += 1;
    const loadId = loadCounter.current;
    setLoading(true);
    try {
      const reply = await apiRequest('GET', '/api/meals');
      const receivedAt = Date.now();
      if (loadId !== loadCounter.current) {
        return;
      }
      setList({ serverNow: reply.serverNow, receivedAt, meals: reply.meals });
      setLoadError('');
    } catch (err) {
      if (loadId !== loadCounter.current || err.status === 401) {
        return;
      }
      setLoadError(err.message);
    } finally {
      if (loadId === loadCounter.current) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    activeRef.current = true;
    load();
    function handleVisibility() {
      if (document.visibilityState === 'visible') {
        load();
      }
    }
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      activeRef.current = false;
      loadCounter.current += 1;
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [load]);

  useEffect(() => {
    if (nowMs === null || list === null) {
      return;
    }
    let due = false;
    for (const meal of list.meals) {
      const cutoffKey = `cutoff:${meal.id}`;
      if (!meal.cutoffPassed && Date.parse(meal.cutoffAt) <= nowMs && !reloadedFor.current.has(cutoffKey)) {
        reloadedFor.current.add(cutoffKey);
        due = true;
      }
      const endKey = `end:${meal.id}`;
      if (Date.parse(meal.serveEnd) <= nowMs && !reloadedFor.current.has(endKey)) {
        reloadedFor.current.add(endKey);
        due = true;
      }
    }
    if (due) {
      load();
    }
  }, [nowMs, list, load]);

  async function changeChoice(meal, optedIn) {
    if (meal.optedIn === optedIn) {
      return;
    }
    setPendingIds((ids) => [...ids, meal.id]);
    setChoiceError('');
    try {
      const reply = await apiRequest('PUT', `/api/meals/${meal.id}/choice`, { optedIn });
      if (!activeRef.current) {
        return;
      }
      setList((current) =>
        current === null
          ? current
          : {
              ...current,
              meals: current.meals.map((item) =>
                item.id === reply.mealId ? { ...item, optedIn: reply.optedIn } : item,
              ),
            },
      );
      load();
    } catch (err) {
      if (!activeRef.current || err.status === 401) {
        return;
      }
      setChoiceError(err.message);
      load();
    } finally {
      if (activeRef.current) {
        setPendingIds((ids) => ids.filter((id) => id !== meal.id));
      }
    }
  }

  async function changeDiet(dietaryPref) {
    if (dietaryPref === user.dietaryPref) {
      return;
    }
    setDietPending(true);
    setDietError('');
    try {
      const updated = await apiRequest('PUT', '/api/me/dietary-pref', { dietaryPref });
      onUserChange(updated);
    } catch (err) {
      if (!activeRef.current || err.status === 401) {
        return;
      }
      setDietError(err.message);
    } finally {
      if (activeRef.current) {
        setDietPending(false);
      }
    }
  }

  const visibleMeals =
    list === null
      ? []
      : list.meals.filter((meal) => nowMs === null || nowMs < Date.parse(meal.serveEnd));
  const nextMeal = visibleMeals[0] ?? null;

  return (
    <main className="page">
      {nowMs !== null && (
        <h1 className="page-title">
          {greetingFor(nowMs)}, {user.fullName}
        </h1>
      )}

      {list === null && !loadError && (
        <section className="card">
          <p className="quiet">Loading meals…</p>
        </section>
      )}

      {list === null && loadError && (
        <section className="card">
          <p className="message error" role="alert">
            {loadError}
          </p>
          <button type="button" className="button-primary" onClick={() => load()} disabled={loading}>
            Try again
          </button>
        </section>
      )}

      {list !== null && nextMeal && (
        <section className="card next-meal">
          <h2 className="card-heading">Next meal</h2>
          <p className="meal-name">{mealTitle(nextMeal, nowMs)}</p>
          <p className="quiet">{servingText(nextMeal)}</p>
          <p>
            <span className="choice-state">
              {nextMeal.optedIn ? 'You are in.' : 'You are out.'}
            </span>{' '}
            {cutoffText(nextMeal, nowMs)}
          </p>
          {nextMeal.optedIn && isServing(nextMeal, nowMs) && (
            <button
              type="button"
              className="button-primary button-full"
              onClick={() => onShowQr(nextMeal.id)}
            >
              Show my QR
            </button>
          )}
        </section>
      )}

      {list !== null && loadError && (
        <p className="message error" role="alert">
          {loadError}
        </p>
      )}

      {choiceError && !(list !== null && loadError === choiceError) && (
        <p className="message error" role="alert">
          {choiceError}
        </p>
      )}

      {list !== null && visibleMeals.length === 0 && (
        <section className="card">
          <p className="quiet">No upcoming meals.</p>
        </section>
      )}

      {list !== null &&
        groupByDay(visibleMeals).map((group) => (
          <section className="card" key={group.mealDate}>
            <h2 className="card-heading">
              {nowMs === null ? group.mealDate : dayLabel(group.mealDate, nowMs)}
            </h2>
            <ul className="meal-list">
              {group.meals.map((meal) => {
                const locked = isLocked(meal, nowMs);
                return (
                  <li className="meal-row" key={meal.id}>
                    <div className="meal-info">
                      <p className="meal-name">{mealTypeName(meal.mealType)}</p>
                      <p className="quiet">{servingText(meal)}</p>
                      <p>{cutoffText(meal, nowMs)}</p>
                    </div>
                    <TwoPartChoice
                      label={`Your choice for ${nowMs === null ? mealTypeName(meal.mealType) : mealTitle(meal, nowMs)}`}
                      options={[
                        { label: 'In', value: true },
                        { label: 'Out', value: false },
                      ]}
                      value={meal.optedIn}
                      disabled={locked || pendingIds.includes(meal.id)}
                      onChange={(optedIn) => changeChoice(meal, optedIn)}
                    />
                  </li>
                );
              })}
            </ul>
          </section>
        ))}

      <section className="card stack">
        <h2 className="card-heading">Food preference</h2>
        <TwoPartChoice
          label="Food preference"
          options={[
            { label: 'Veg', value: 'veg' },
            { label: 'Non-veg', value: 'non_veg' },
          ]}
          value={user.dietaryPref}
          disabled={dietPending}
          onChange={changeDiet}
        />
        <p className="quiet">{DIET_NOTE}</p>
        {dietError && (
          <p className="message error" role="alert">
            {dietError}
          </p>
        )}
      </section>
    </main>
  );
}
