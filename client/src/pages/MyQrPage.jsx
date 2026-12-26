import { useCallback, useEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';
import { apiRequest } from '../api.js';
import { formatIstDateTime, formatIstTime, istDateOf, mealTitle } from '../time.js';
import { useServerClock } from '../useServerClock.js';

const REFRESH_MS = 20000;
const RETRY_MS = 5000;
const SHOW_LIMIT_MS = 30000;
const QR_DRAW_SIZE = 560;

async function drawQr(token) {
  const imageUrl = await QRCode.toDataURL(token, {
    width: QR_DRAW_SIZE,
    margin: 2,
    errorCorrectionLevel: 'M',
  });
  const image = new Image();
  image.src = imageUrl;
  try {
    await image.decode();
  } catch {
    return imageUrl;
  }
  return imageUrl;
}

function servingLine(meal, nowMs) {
  if (nowMs === null || meal === null) {
    return '';
  }
  const start = Date.parse(meal.serveStart);
  if (nowMs < start) {
    const when =
      istDateOf(start) === istDateOf(nowMs) ? formatIstTime(start) : formatIstDateTime(start);
    return `Serving starts at ${when}.`;
  }
  return 'Show this code at the counter.';
}

function chooseMeal(meals, currentId, preferredId) {
  const ids = meals.map((meal) => meal.id);
  if (currentId !== null && ids.includes(currentId)) {
    return currentId;
  }
  if (preferredId !== null && ids.includes(preferredId)) {
    return preferredId;
  }
  return ids[0] ?? null;
}

export function MyQrPage({ initialMealId }) {
  const [list, setList] = useState(null);
  const [listLoading, setListLoading] = useState(false);
  const [listError, setListError] = useState('');
  const [selectedId, setSelectedId] = useState(null);
  const [qr, setQr] = useState(null);
  const [qrError, setQrError] = useState('');
  const [copyStatus, setCopyStatus] = useState('');
  const listCounter = useRef(0);
  const tokenCounter = useRef(0);
  const nextTimer = useRef(null);
  const removeTimer = useRef(null);
  const selectedRef = useRef(null);
  const preferredRef = useRef(initialMealId ?? null);
  const reloadedFor = useRef(new Set());

  const nowMs = useServerClock(list?.serverNow, list?.receivedAt);

  const loadList = useCallback(async () => {
    listCounter.current += 1;
    const loadId = listCounter.current;
    setListLoading(true);
    try {
      const reply = await apiRequest('GET', '/api/meals');
      const receivedAt = Date.now();
      if (loadId !== listCounter.current) {
        return;
      }
      const meals = reply.meals.filter((meal) => meal.optedIn);
      const nextId = chooseMeal(meals, selectedRef.current, preferredRef.current);
      preferredRef.current = null;
      selectedRef.current = nextId;
      setList({ serverNow: reply.serverNow, receivedAt, meals });
      setSelectedId(nextId);
      setListError('');
    } catch (err) {
      if (loadId !== listCounter.current || err.status === 401) {
        return;
      }
      setListError(err.message);
    } finally {
      if (loadId === listCounter.current) {
        setListLoading(false);
      }
    }
  }, []);

  const fetchToken = useCallback(
    async (mealId) => {
      tokenCounter.current += 1;
      const fetchId = tokenCounter.current;
      const sentAt = performance.now();
      clearTimeout(nextTimer.current);
      nextTimer.current = setTimeout(() => fetchToken(mealId), REFRESH_MS);
      try {
        const reply = await apiRequest('GET', `/api/meals/${mealId}/qr-token`);
        if (fetchId !== tokenCounter.current) {
          return;
        }
        const imageUrl = await drawQr(reply.token);
        if (fetchId !== tokenCounter.current) {
          return;
        }
        setQr({ token: reply.token, imageUrl });
        setQrError('');
        setCopyStatus('');
        clearTimeout(removeTimer.current);
        removeTimer.current = setTimeout(
          () => setQr(null),
          Math.max(0, sentAt + SHOW_LIMIT_MS - performance.now()),
        );
      } catch (err) {
        if (fetchId !== tokenCounter.current || err.status === 401) {
          return;
        }
        setQrError(err.message);
        clearTimeout(nextTimer.current);
        nextTimer.current = setTimeout(() => fetchToken(mealId), RETRY_MS);
        if (err.status >= 400 && err.status < 500) {
          loadList();
        }
      }
    },
    [loadList],
  );

  useEffect(() => {
    loadList();
    return () => {
      listCounter.current += 1;
    };
  }, [loadList]);

  useEffect(() => {
    selectedRef.current = selectedId;
    setQr(null);
    setQrError('');
    setCopyStatus('');
    if (selectedId !== null) {
      fetchToken(selectedId);
    }
    return () => {
      tokenCounter.current += 1;
      clearTimeout(nextTimer.current);
      clearTimeout(removeTimer.current);
    };
  }, [selectedId, fetchToken]);

  useEffect(() => {
    function handleVisibility() {
      if (document.visibilityState !== 'visible') {
        return;
      }
      clearTimeout(removeTimer.current);
      setQr(null);
      if (selectedRef.current !== null) {
        fetchToken(selectedRef.current);
      }
      loadList();
    }
    document.addEventListener('visibilitychange', handleVisibility);
    return () => document.removeEventListener('visibilitychange', handleVisibility);
  }, [fetchToken, loadList]);

  useEffect(() => {
    if (nowMs === null || list === null) {
      return;
    }
    let due = false;
    for (const meal of list.meals) {
      if (Date.parse(meal.serveEnd) <= nowMs && !reloadedFor.current.has(meal.id)) {
        reloadedFor.current.add(meal.id);
        due = true;
      }
    }
    if (due) {
      loadList();
    }
  }, [nowMs, list, loadList]);

  async function copyCode() {
    if (qr === null) {
      return;
    }
    try {
      await navigator.clipboard.writeText(qr.token);
      setCopyStatus('Copied');
    } catch {
      setCopyStatus('Could not copy');
    }
  }

  const selectedMeal = list?.meals.find((meal) => meal.id === selectedId) ?? null;
  const canCopy = typeof navigator !== 'undefined' && Boolean(navigator.clipboard?.writeText);

  return (
    <main className="page">
      <h1 className="page-title">My QR</h1>

      {list === null && !listError && (
        <section className="card">
          <p className="quiet">Loading meals…</p>
        </section>
      )}

      {list === null && listError && (
        <section className="card">
          <p className="message error" role="alert">
            {listError}
          </p>
          <button
            type="button"
            className="button-primary"
            onClick={() => loadList()}
            disabled={listLoading}
          >
            Try again
          </button>
        </section>
      )}

      {list !== null && list.meals.length === 0 && (
        <section className="card">
          {listError && (
            <p className="message error" role="alert">
              {listError}
            </p>
          )}
          <p className="quiet">You have not opted in to any upcoming meal.</p>
        </section>
      )}

      {list !== null && list.meals.length > 0 && (
        <section className="card qr-card">
          <div className="field">
            <label htmlFor="qr-meal">Meal</label>
            <select
              id="qr-meal"
              value={selectedId ?? ''}
              onChange={(event) => setSelectedId(Number(event.target.value))}
            >
              {list.meals.map((meal) => (
                <option key={meal.id} value={meal.id}>
                  {nowMs === null ? meal.mealType : mealTitle(meal, nowMs)},{' '}
                  {formatIstTime(meal.serveStart)}
                </option>
              ))}
            </select>
          </div>

          {listError && (
            <p className="message error" role="alert">
              {listError}
            </p>
          )}
          {qrError && qrError !== listError && (
            <p className="message error" role="alert">
              {qrError}
            </p>
          )}

          <div className="qr-frame">
            {qr ? (
              <img src={qr.imageUrl} alt="Meal QR code" width="280" height="280" />
            ) : (
              <p className="quiet">Getting a new code…</p>
            )}
          </div>

          <p className="qr-line quiet">{servingLine(selectedMeal, nowMs)}</p>

          {canCopy && (
            <div className="copy-row">
              <button
                type="button"
                className="button-secondary"
                onClick={copyCode}
                disabled={qr === null}
              >
                Copy code
              </button>
              <span role="status">{copyStatus}</span>
            </div>
          )}
        </section>
      )}
    </main>
  );
}
