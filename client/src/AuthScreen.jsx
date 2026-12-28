import { useCallback, useMemo, useState } from 'react';

function evaluatePassword(pw) {
  const lengthOk = pw.length >= 8;
  const hasLower = /[a-z]/.test(pw);
  const hasUpper = /[A-Z]/.test(pw);
  const hasNumber = /\d/.test(pw);
  const hasSymbol = /[^A-Za-z0-9]/.test(pw);
  const variety = [hasLower, hasUpper, hasNumber, hasSymbol].filter(Boolean).length;
  const score = !pw ? 0 : !lengthOk ? 1 : variety >= 3 && pw.length >= 10 ? 3 : variety >= 2 ? 2 : 1;
  const label = score === 0 ? '' : score === 1 ? 'Weak' : score === 2 ? 'Fair' : 'Strong';
  return { lengthOk, hasNumberOrSymbol: hasNumber || hasSymbol, score, label };
}

const IconEye = ({ open }) => (
  <svg
    width="16"
    height="16"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.5"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    {open ? (
      <>
        <path d="M1 12s4-7 11-7 11 7 11 7-4 7-11 7-11-7-11-7z" />
        <circle cx="12" cy="12" r="3" />
      </>
    ) : (
      <>
        <path d="M17.94 17.94A10.94 10.94 0 0 1 12 19c-7 0-11-7-11-7a21.77 21.77 0 0 1 5.06-5.94" />
        <path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 7 11 7a21.85 21.85 0 0 1-2.16 3.19" />
        <path d="M14.12 14.12a3 3 0 1 1-4.24-4.24" />
        <line x1="1" y1="1" x2="23" y2="23" />
      </>
    )}
  </svg>
);

export function AuthSkeleton() {
  return (
    <div className="auth-page" aria-busy="true" aria-label="Loading workspace">
      <div className="auth-card auth-skeleton">
        <div className="skel-line skel-title" />
        <div className="skel-box skel-tabs" />
        <div className="skel-box skel-input" />
        <div className="skel-box skel-input" />
        <div className="skel-box skel-btn" />
      </div>
    </div>
  );
}

export default function AuthScreen({ api, onAuthenticated, IconLogo, registrationEnabled = true }) {
  const [mode, setMode] = useState('login');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  const isRegister = registrationEnabled && mode === 'register';
  const pwStrength = useMemo(() => evaluatePassword(password), [password]);
  const mismatch = isRegister && confirmPassword.length > 0 && password !== confirmPassword;

  const switchMode = useCallback(next => {
    setMode(next);
    setError('');
    setConfirmPassword('');
    setShowPassword(false);
  }, []);

  const handleSubmit = useCallback(async e => {
    e.preventDefault();
    if (submitting) return;
    const cleanEmail = email.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      setError('Enter a valid email address');
      return;
    }
    if (isRegister && password.length < 8) {
      setError('Password must be at least 8 characters');
      return;
    }
    if (isRegister && password !== confirmPassword) {
      setError('Passwords do not match');
      return;
    }

    setError('');
    setSubmitting(true);
    try {
      const data = await api(isRegister ? '/auth/register' : '/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(isRegister ? { name: name.trim(), email: cleanEmail, password } : { email: cleanEmail, password }),
      });
      onAuthenticated(data.user);
    } catch (err) {
      setError(err.message);
    } finally {
      setSubmitting(false);
    }
  }, [api, confirmPassword, email, isRegister, name, onAuthenticated, password, submitting]);

  const panelId = isRegister ? 'auth-panel-register' : 'auth-panel-login';
  const tabId = isRegister ? 'auth-tab-register' : 'auth-tab-login';

  return (
    <div className="auth-page">
      <div className="auth-card">
        <div className="brand">
          <span className="brand-mark"><IconLogo /></span>
          <div className="brand-text">
            <h1>Grounded</h1>
            <span className="brand-sub">Docs, Repos &amp; Interviews</span>
          </div>
        </div>

        {registrationEnabled && (
          <div className="source-tabs" role="tablist" aria-label="Authentication mode">
            <button
              id="auth-tab-login"
              type="button"
              role="tab"
              aria-selected={!isRegister}
              aria-controls="auth-panel-login"
              className={`source-tab ${!isRegister ? 'active' : ''}`}
              onClick={() => switchMode('login')}
            >
              Sign in
            </button>
            <button
              id="auth-tab-register"
              type="button"
              role="tab"
              aria-selected={isRegister}
              aria-controls="auth-panel-register"
              className={`source-tab ${isRegister ? 'active' : ''}`}
              onClick={() => switchMode('register')}
            >
              Create account
            </button>
          </div>
        )}

        <form
          id={panelId}
          role="tabpanel"
          aria-labelledby={tabId}
          className="auth-form"
          onSubmit={handleSubmit}
          noValidate
        >
          {isRegister && (
            <label className="field-group" htmlFor="auth-name">
              <span className="field-label">Name (optional)</span>
              <input
                id="auth-name"
                type="text"
                className="field-input"
                autoComplete="name"
                maxLength={80}
                value={name}
                onChange={e => setName(e.target.value)}
                disabled={submitting}
              />
            </label>
          )}

          <label className="field-group" htmlFor="auth-email">
            <span className="field-label">Email</span>
            <input
              id="auth-email"
              type="email"
              className="field-input"
              autoComplete="email"
              autoFocus
              required
              aria-invalid={Boolean(error && /email/i.test(error))}
              value={email}
              onChange={e => setEmail(e.target.value)}
              disabled={submitting}
            />
          </label>

          <div className="field-group">
            <label className="field-label" htmlFor="auth-password">Password</label>
            <div className="pw-wrap">
              <input
                id="auth-password"
                type={showPassword ? 'text' : 'password'}
                className="field-input pw-input"
                autoComplete={isRegister ? 'new-password' : 'current-password'}
                required
                minLength={isRegister ? 8 : undefined}
                maxLength={200}
                aria-invalid={Boolean(error && /password/i.test(error))}
                aria-describedby={isRegister ? 'auth-pw-rules' : undefined}
                value={password}
                onChange={e => setPassword(e.target.value)}
                disabled={submitting}
              />
              <button
                type="button"
                className="pw-toggle"
                onClick={() => setShowPassword(v => !v)}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                aria-pressed={showPassword}
                disabled={submitting}
              >
                <IconEye open={showPassword} />
              </button>
            </div>
            {isRegister && (
              <div id="auth-pw-rules" className="pw-meta">
                <div className="pw-bar" aria-hidden="true">
                  {[1, 2, 3].map(step => (
                    <span
                      key={step}
                      className={`pw-seg ${pwStrength.score >= step ? `s-${pwStrength.score}` : ''}`}
                    />
                  ))}
                </div>
                <div className="pw-rules-row">
                  <span className={`field-hint ${pwStrength.lengthOk ? 'ok-text' : ''}`}>8+ characters</span>
                  <span className={`field-hint ${pwStrength.hasNumberOrSymbol ? 'ok-text' : ''}`}>Number or symbol</span>
                  {pwStrength.label && (
                    <span className={`field-hint pw-label s-${pwStrength.score}`}>{pwStrength.label}</span>
                  )}
                </div>
              </div>
            )}
          </div>

          {isRegister && (
            <label className="field-group" htmlFor="auth-confirm-password">
              <span className="field-label">Confirm password</span>
              <input
                id="auth-confirm-password"
                type={showPassword ? 'text' : 'password'}
                className="field-input"
                autoComplete="new-password"
                required
                maxLength={200}
                aria-invalid={mismatch}
                value={confirmPassword}
                onChange={e => setConfirmPassword(e.target.value)}
                disabled={submitting}
              />
              {mismatch && <span className="field-hint err-text">Passwords do not match</span>}
            </label>
          )}

          {error && (
            <div className="error-banner auth-error" role="alert">
              <span>{error}</span>
            </div>
          )}

          <button
            type="submit"
            className="btn-primary btn-block auth-submit"
            disabled={submitting || mismatch}
          >
            {submitting
              ? isRegister ? 'Creating account' : 'Signing in'
              : isRegister ? 'Create account' : 'Sign in'}
          </button>
        </form>

        <p className="auth-note">
          Each account uses an isolated library with httpOnly hashed sessions (7-day expiry)
        </p>
      </div>
    </div>
  );
}
