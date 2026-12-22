/**
 * LoginPage.js
 * Step 1: username + password.
 * Step 2 (if 2FA enabled): 6-digit TOTP code.
 * Step 3 (optional): forgot password flow.
 */

import React, { useState, useRef, useEffect } from 'react';
import { useApp } from '../utils/AppContext';
import { API_BASE } from '../utils/basePath.mjs';
import { verify2FAChallenge, forgotPassword, fetchOidcStatus, verifyOidcTotp } from '../utils/api';
import AppBrand from '../components/AppBrand';
import './LoginPage.css';

const OIDC_MESSAGES = new Map([
  ['unlinked', 'oidcUnlinked'],
  ['username_invalid', 'oidcUsernameInvalid'],
  ['username_taken', 'oidcUsernameTaken'],
]);

export default function LoginPage({ oidcResult, clearOidcResult }) {
  const { login, t } = useApp();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError]       = useState('');
  const [loading, setLoading]   = useState(false);
  const [sso, setSSO] = useState(null);

  // 2FA challenge state
  const [challenge, setChallenge] = useState(oidcResult === 'totp' ? 'oidc' : null);
  const [totpCode, setTotpCode]   = useState('');
  const totpRef = useRef(null);

  // Forgot password state
  const [showForgot, setShowForgot]     = useState(false);
  const [forgotInput, setForgotInput]   = useState('');
  const [forgotSent, setForgotSent]     = useState(false);
  const [forgotLoading, setForgotLoading] = useState(false);
  const [forgotError, setForgotError]   = useState('');

  useEffect(() => {
    if (challenge && totpRef.current) totpRef.current.focus();
  }, [challenge]);

  useEffect(() => {
    fetchOidcStatus().then(setSSO).catch(() => {});
  }, []);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!username || !password) return;
    setError('');
    setLoading(true);
    try {
      const res = await fetch(`${API_BASE}/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ username, password }),
      });
      if (!res.ok) {
        setError('Incorrect username or password');
        setLoading(false);
        return;
      }
      const data = await res.json();
      if (oidcResult) clearOidcResult();
      if (data.needs_2fa) {
        setChallenge(data.challenge_token);
        setLoading(false);
        return;
      }
      login(data.user, data.token);
    } catch {
      setError('Could not connect to the server. Is it running?');
      setLoading(false);
    }
  };

  const handleTOTP = async (e) => {
    e.preventDefault();
    if (totpCode.length !== 6) return;
    setError('');
    setLoading(true);
    try {
      const data = challenge === 'oidc'
        ? await verifyOidcTotp(totpCode)
        : await verify2FAChallenge(challenge, totpCode);
      if (oidcResult) clearOidcResult();
      login(data.user, data.token);
    } catch (err) {
      setError(err.message || 'Invalid code');
      setTotpCode('');
      setLoading(false);
    }
  };

  const handleForgot = async (e) => {
    e.preventDefault();
    if (!forgotInput.trim()) return;
    setForgotLoading(true); setForgotError('');
    try {
      await forgotPassword(forgotInput.trim());
      setForgotSent(true);
    } catch (err) {
      setForgotError(err.message || 'Something went wrong');
    } finally {
      setForgotLoading(false);
    }
  };

  // ── Forgot password step ────────────────────────────────────────────────────
  if (showForgot) {
    return (
      <div className="login-page">
        <div className="login-card">
          <div className="login-logo">
            <AppBrand variant="login" />
          </div>
          <p className="login-subtitle">{t('forgotPassword')}</p>
          {forgotSent ? (
            <>
              <p className="login-forgot-sent">{t('forgotPasswordSent')}</p>
              <button className="login-back-link" onClick={() => { setShowForgot(false); setForgotSent(false); setForgotInput(''); }}>
                ← {t('forgotPasswordBack')}
              </button>
            </>
          ) : (
            <form className="login-form" onSubmit={handleForgot}>
              <p className="login-2fa-hint">{t('forgotPasswordDesc')}</p>
              <div className="login-field">
                <label htmlFor="forgot-input">Username or email</label>
                <input
                  id="forgot-input"
                  type="text"
                  value={forgotInput}
                  onChange={e => setForgotInput(e.target.value)}
                  placeholder="username or email@example.com"
                  autoFocus
                  disabled={forgotLoading}
                />
              </div>
              {forgotError && <p className="login-error">{forgotError}</p>}
              <button type="submit" className="login-btn" disabled={forgotLoading || !forgotInput.trim()}>
                {forgotLoading ? 'Sending…' : t('forgotPasswordSubmit')}
              </button>
              <button type="button" className="login-back-link" onClick={() => { setShowForgot(false); setForgotError(''); setForgotInput(''); }}>
                ← {t('forgotPasswordBack')}
              </button>
            </form>
          )}
        </div>
      </div>
    );
  }

  // ── 2FA step ───────────────────────────────────────────────────────────────
  if (challenge) {
    return (
      <div className="login-page">
        <div className="login-card">
          <div className="login-logo">
            <AppBrand variant="login" />
          </div>
          <p className="login-subtitle">Two-factor authentication</p>
          <p className="login-2fa-hint">
            Open your authenticator app and enter the 6-digit code.
          </p>
          <form className="login-form" onSubmit={handleTOTP}>
            <div className="login-field">
              <label htmlFor="totp">Authentication code</label>
              <input
                id="totp"
                ref={totpRef}
                type="text"
                inputMode="numeric"
                pattern="[0-9]{6}"
                maxLength={6}
                value={totpCode}
                onChange={e => setTotpCode(e.target.value.replace(/\D/g, ''))}
                placeholder="000000"
                autoComplete="one-time-code"
                disabled={loading}
                className="login-totp-input"
              />
            </div>
            {error && <p className="login-error">{error}</p>}
            <button
              type="submit"
              className="login-btn"
              disabled={loading || totpCode.length !== 6}
            >
              {loading ? 'Verifying…' : 'Verify'}
            </button>
            <button
              type="button"
              className="login-back-link"
              onClick={() => {
                if (oidcResult) clearOidcResult();
                setChallenge(null);
                setTotpCode('');
                setError('');
              }}
            >
              ← Back to login
            </button>
          </form>
        </div>
      </div>
    );
  }

  // ── Password step ──────────────────────────────────────────────────────────
  return (
    <div className="login-page">
      <div className="login-card">
        <div className="login-logo">
          <AppBrand variant="login" />
        </div>
        <p className="login-subtitle">Sign in to your library</p>
        <form className="login-form" onSubmit={handleSubmit}>
          <div className="login-field">
            <label htmlFor="username">Username</label>
            <input
              id="username"
              type="text"
              value={username}
              onChange={e => setUsername(e.target.value)}
              placeholder="Enter your username"
              autoFocus
              autoComplete="username"
              disabled={loading}
            />
          </div>
          <div className="login-field">
            <label htmlFor="password">Password</label>
            <input
              id="password"
              type="password"
              value={password}
              onChange={e => setPassword(e.target.value)}
              placeholder="Enter your password"
              autoComplete="current-password"
              disabled={loading}
            />
          </div>
          {(error || oidcResult) && (
            <p className="login-error" role="alert">
              {error || t(OIDC_MESSAGES.get(oidcResult) || 'oidcSignInFailed')}
            </p>
          )}
          <button
            type="submit"
            className="login-btn"
            disabled={loading || !username || !password}
          >
            {loading ? 'Signing in…' : 'Sign In'}
          </button>
          {sso?.enabled && (
            <button type="button" className="btn-secondary login-sso"
              onClick={() => window.location.assign(`${API_BASE}/auth/oidc/start`)}>
              {sso.label ? t('oidcSignInWith').replace('{PROVIDER}', sso.label) : t('oidcSignIn')}
            </button>
          )}
          <button type="button" className="login-back-link" onClick={() => { setShowForgot(true); setError(''); }}>
            {t('forgotPassword')}
          </button>
        </form>
      </div>
    </div>
  );
}
