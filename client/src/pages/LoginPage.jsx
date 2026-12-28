import { useRef, useState } from 'react';
import { apiRequest } from '../api.js';

export function LoginPage({ onLogin }) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const passwordRef = useRef(null);

  async function handleSubmit(event) {
    event.preventDefault();
    setSubmitting(true);
    setError('');
    try {
      const user = await apiRequest('POST', '/api/auth/login', { username, password });
      onLogin(user);
    } catch (err) {
      setError(err.message);
      if (err.status === 401) {
        setPassword('');
        setShowPassword(false);
        passwordRef.current?.focus();
      }
      setSubmitting(false);
    }
  }

  return (
    <main className="card-page">
      <div className="card-stack">
        <div className="band-title">
          <h1 className="band-name">Kamar-Taj Refectory</h1>
          <p>Meals and check-in for the college mess.</p>
        </div>
        <section className="card">
          <h2 className="card-heading">Welcome</h2>
          <form className="form" onSubmit={handleSubmit}>
            <div className="field">
              <label htmlFor="login-username">Username</label>
              <input
                id="login-username"
                type="text"
                autoComplete="username"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                autoFocus
                value={username}
                onChange={(event) => setUsername(event.target.value)}
              />
            </div>
            <div className="field">
              <label htmlFor="login-password">Password</label>
              <div className="password-field">
                <input
                  id="login-password"
                  ref={passwordRef}
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="current-password"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                />
                <button
                  type="button"
                  className="toggle-button"
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  aria-controls="login-password"
                  onClick={() => setShowPassword((shown) => !shown)}
                >
                  {showPassword ? 'Hide' : 'Show'}
                </button>
              </div>
            </div>
            <button
              type="submit"
              className="button-primary button-full login-submit"
              disabled={submitting}
            >
              {submitting ? 'Logging in…' : 'Log in'}
            </button>
            {error && (
              <p className="message error" role="alert">
                {error}
              </p>
            )}
          </form>
          <p className="quiet card-footer">Forgot your password? Ask the mess office.</p>
        </section>
      </div>
    </main>
  );
}
