import { useCallback, useEffect, useRef, useState } from 'react';
import { apiRequest, setUnauthorizedHandler } from './api.js';
import { AdminMealsPage } from './pages/AdminMealsPage.jsx';
import { LedgerPage } from './pages/LedgerPage.jsx';
import { LoginPage } from './pages/LoginPage.jsx';
import { MyMealsPage } from './pages/MyMealsPage.jsx';
import { MyQrPage } from './pages/MyQrPage.jsx';
import { ScannerPage } from './pages/ScannerPage.jsx';

const PAGES_BY_ROLE = {
  student: [
    { id: 'meals', label: 'My meals' },
    { id: 'qr', label: 'My QR' },
  ],
  staff: [{ id: 'scanner', label: 'Scanner' }],
  admin: [
    { id: 'admin-meals', label: 'Meals' },
    { id: 'ledger', label: 'Ledger' },
    { id: 'scanner', label: 'Scanner' },
  ],
};

function firstPage(role) {
  return PAGES_BY_ROLE[role]?.[0]?.id ?? null;
}

export function App() {
  const [view, setView] = useState('starting');
  const [startError, setStartError] = useState('');
  const [checking, setChecking] = useState(false);
  const [user, setUser] = useState(null);
  const [page, setPage] = useState(null);
  const [qrMealId, setQrMealId] = useState(null);
  const [logoutError, setLogoutError] = useState('');
  const [loggingOut, setLoggingOut] = useState(false);
  const checkCounter = useRef(0);

  const showLogin = useCallback(() => {
    setUser(null);
    setPage(null);
    setQrMealId(null);
    setLogoutError('');
    setView('login');
  }, []);

  const openApp = useCallback((nextUser) => {
    setUser(nextUser);
    setPage(firstPage(nextUser.role));
    setQrMealId(null);
    setLogoutError('');
    setView('app');
  }, []);

  const openPage = useCallback((pageId) => {
    setQrMealId(null);
    setLogoutError('');
    setPage(pageId);
  }, []);

  const showQr = useCallback((mealId) => {
    setQrMealId(mealId);
    setLogoutError('');
    setPage('qr');
  }, []);

  const handleUserChange = useCallback((nextUser) => {
    setUser((current) =>
      current !== null && nextUser?.id === current.id ? nextUser : current,
    );
  }, []);

  const runStartCheck = useCallback(async () => {
    checkCounter.current += 1;
    const checkId = checkCounter.current;
    setChecking(true);
    try {
      const me = await apiRequest('GET', '/api/auth/me');
      if (checkId === checkCounter.current) {
        openApp(me);
      }
    } catch (err) {
      if (checkId !== checkCounter.current) {
        return;
      }
      if (err.status === 401) {
        showLogin();
      } else {
        setStartError(err.message);
        setView('startError');
      }
    } finally {
      if (checkId === checkCounter.current) {
        setChecking(false);
      }
    }
  }, [openApp, showLogin]);

  useEffect(() => {
    setUnauthorizedHandler(showLogin);
    runStartCheck();
    return () => {
      setUnauthorizedHandler(null);
      checkCounter.current += 1;
    };
  }, [showLogin, runStartCheck]);

  async function handleLogout() {
    setLoggingOut(true);
    setLogoutError('');
    try {
      await apiRequest('POST', '/api/auth/logout');
      showLogin();
    } catch (err) {
      if (err.status !== 401) {
        setLogoutError(`You are still logged in. ${err.message}`);
      }
    } finally {
      setLoggingOut(false);
    }
  }

  if (view === 'starting') {
    return (
      <main className="card-page">
        <div className="card-stack">
          <div className="band-title">
            <h1 className="band-name">Kamar-Taj Refectory</h1>
            <p>Meals and check-in for the college mess.</p>
          </div>
          <section className="card">
            <p className="quiet">Loading…</p>
          </section>
        </div>
      </main>
    );
  }

  if (view === 'startError') {
    return (
      <main className="card-page">
        <div className="card-stack">
          <div className="band-title">
            <h1 className="band-name">Kamar-Taj Refectory</h1>
            <p>Meals and check-in for the college mess.</p>
          </div>
          <section className="card">
            <p className="message error" role="alert">
              {startError}
            </p>
            <button
              type="button"
              className="button-primary button-full"
              onClick={() => runStartCheck()}
              disabled={checking}
            >
              Retry
            </button>
          </section>
        </div>
      </main>
    );
  }

  if (view === 'login') {
    return <LoginPage onLogin={openApp} />;
  }

  const pages = PAGES_BY_ROLE[user.role] ?? [];

  return (
    <>
      <header className="app-header">
        <div className="app-header-bar">
          <span className="brand">Kamar-Taj Refectory</span>
          {pages.length > 0 && (
            <nav className="app-nav" aria-label="Pages">
              {pages.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className="nav-button"
                  aria-current={page === item.id ? 'page' : undefined}
                  onClick={() => openPage(item.id)}
                >
                  {item.label}
                </button>
              ))}
            </nav>
          )}
          <span className="app-user">
            {user.fullName} <span className="quiet">({user.role})</span>
          </span>
          <button
            type="button"
            className="button-secondary app-logout"
            onClick={handleLogout}
            disabled={loggingOut}
          >
            Log out
          </button>
        </div>
        {logoutError && (
          <p className="message error header-message" role="alert">
            {logoutError}
          </p>
        )}
      </header>
      {page === 'meals' && (
        <MyMealsPage user={user} onUserChange={handleUserChange} onShowQr={showQr} />
      )}
      {page === 'qr' && <MyQrPage initialMealId={qrMealId} />}
      {page === 'scanner' && <ScannerPage />}
      {page === 'admin-meals' && <AdminMealsPage />}
      {page === 'ledger' && <LedgerPage />}
    </>
  );
}
