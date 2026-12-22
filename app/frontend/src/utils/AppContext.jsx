/**
 * AppContext.js
 * Global state that every component in the app can read.
 * Stores: logged-in user, theme (light/dark), language, currency (NOK/USD/GBP/HUF/EUR), background
 *
 * Usage in any component:
 *   const { user, theme, language, currency, currencySymbol, t, login, logout } = useApp();
 */

import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import { isSupportedLanguage, useT } from './translations';
import { fetchBranding } from './api';
import { API_BASE, appPath } from './basePath.mjs';

const AppContext = createContext(null);
const DEFAULT_BRANDING = {
  title: 'Knitting Library',
  icon_url: appPath('/brand-logo.png'),
  favicon_url: appPath('/favicon-32.png'),
  apple_touch_icon_url: appPath('/apple-touch-icon.png'),
  has_custom_title: false,
  has_custom_icon: false,
  version: 'default',
};

// Map currency code → symbol
export const CURRENCY_SYMBOLS = { NOK: 'kr', USD: '$', GBP: '£', HUF: 'Ft', EUR: '€' };
export const CURRENCIES = [
  { code: 'NOK', label: 'kr — Norwegian Krone' },
  { code: 'USD', label: '$ — US Dollar' },
  { code: 'GBP', label: '£ — British Pound' },
  { code: 'HUF', label: 'Ft — Hungarian Forint' },
  { code: 'EUR', label: '€ — Euro' },
];

function normalizeBackground(background) {
  if (!background || background === 'default' || background === 'floral-light' || background === 'floral-dark') {
    return 'floral';
  }
  if (background === 'realistic-light' || background === 'realistic-dark') {
    return 'realistic';
  }
  return background;
}

function normalizeLanguage(language) {
  return isSupportedLanguage(language) ? language : 'en';
}

function clearResumeStorage() {
  try {
    Object.keys(localStorage)
      .filter(key => key.startsWith('knitting_app_resume_v1_') || key.startsWith('knitting_recipe_viewer_state_v1_'))
      .forEach(key => localStorage.removeItem(key));
  } catch (_) {}
}

export function AppProvider({ children }) {
  const [user, setUser]               = useState(null);
  const [theme, setTheme]             = useState('light');
  const [colourTheme, setColourTheme] = useState('terracotta');
  const [background, setBackground]   = useState('floral');
  const [language, setLanguage]       = useState('en');
  useEffect(() => { document.documentElement.lang = language; }, [language]);
  const [currency, setCurrency]       = useState('NOK');
  const [loading, setLoading]         = useState(true);
  const [brandingLoading, setBrandingLoading] = useState(true);
  const [branding, setBranding]       = useState(DEFAULT_BRANDING);
  const [setupRequired, setSetupRequired] = useState(false);

  const t = useT(language);

  // Map the currency code to its symbol for convenient use in components
  const currencySymbol = CURRENCY_SYMBOLS[currency] || currency;

  // Apply light/dark mode to document root
  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
  }, [theme]);

  // Apply colour theme to document root
  useEffect(() => {
    document.documentElement.setAttribute('data-colour-theme', colourTheme);
  }, [colourTheme]);

  useEffect(() => {
    document.documentElement.setAttribute('data-background', background);
  }, [background]);

  const applyBranding = useCallback((next) => {
    setBranding({ ...DEFAULT_BRANDING, ...(next || {}) });
  }, []);

  const refreshBranding = useCallback(async () => {
    const next = await fetchBranding();
    applyBranding(next);
    return next;
  }, [applyBranding]);

  useEffect(() => {
    refreshBranding()
      .catch(() => applyBranding(DEFAULT_BRANDING))
      .finally(() => setBrandingLoading(false));
  }, [refreshBranding, applyBranding]);

  useEffect(() => {
    document.title = branding.title || DEFAULT_BRANDING.title;
    const updateLink = (id, rel, href, sizes) => {
      let link = document.getElementById(id);
      if (!link) {
        link = document.createElement('link');
        link.id = id;
        link.rel = rel;
        document.head.appendChild(link);
      }
      link.href = href;
      if (sizes) link.sizes = sizes;
    };
    updateLink('app-favicon', 'icon', branding.favicon_url, '32x32');
    updateLink('app-apple-touch-icon', 'apple-touch-icon', branding.apple_touch_icon_url, '180x180');
  }, [branding]);

  useEffect(() => {
    const token = localStorage.getItem('knitting_token');
    const headers = token ? { 'X-Session-Token': token } : {};
    fetch(`${API_BASE}/setup/status`, { credentials: 'include' })
      .then(r => r.ok ? r.json() : { setup_required: false })
      .then(status => {
        if (status.setup_required) {
          setSetupRequired(true);
          return undefined;
        }
        return fetch(`${API_BASE}/auth/me`, { headers, credentials: 'include' })
          .then(r => r.ok ? r.json() : null);
      })
      .then(userData => {
        if (userData === undefined) return;
        if (userData) {
          setUser(userData);
          setTheme(userData.theme || 'light');
          setColourTheme(userData.colour_theme || 'terracotta');
          setBackground(normalizeBackground(userData.background || 'default'));
          setLanguage(normalizeLanguage(userData.language));
          setCurrency(userData.currency || 'NOK');
        } else {
          localStorage.removeItem('knitting_token');
        }
      })
      .catch(() => localStorage.removeItem('knitting_token'))
      .finally(() => setLoading(false));
  }, []);

  const login = useCallback((userData, token) => {
    localStorage.removeItem('knitting_token');
    setSetupRequired(false);
    setUser(userData);
    setTheme(userData.theme || 'light');
    setColourTheme(userData.colour_theme || 'terracotta');
    setBackground(normalizeBackground(userData.background || 'default'));
    setLanguage(normalizeLanguage(userData.language));
    setCurrency(userData.currency || 'NOK');
  }, []);

  const logout = useCallback(async () => {
    const token = localStorage.getItem('knitting_token');
    const csrf = document.cookie.split('; ').find(row => row.startsWith('knitting_csrf='))?.split('=')[1] || '';
    const headers = {};
    if (token) headers['X-Session-Token'] = token;
    if (csrf) headers['X-CSRF-Token'] = decodeURIComponent(csrf);
    await fetch(`${API_BASE}/auth/logout`, { method: 'POST', headers, credentials: 'include' }).catch(() => {});
    localStorage.removeItem('knitting_token');
    clearResumeStorage();
    setUser(null);
    setTheme('light');
    setColourTheme('terracotta');
    setBackground('floral');
    setLanguage('en');
    setCurrency('NOK');
  }, []);

  const updateSettings = useCallback(async (newTheme, newLanguage, newCurrency, newColourTheme, newBackground) => {
    const token = localStorage.getItem('knitting_token');
    const csrf = document.cookie.split('; ').find(row => row.startsWith('knitting_csrf='))?.split('=')[1] || '';
    // Use current values as fallback if not provided
    const ct = newColourTheme || colourTheme;
    const bg = normalizeBackground(newBackground || background);
    try {
      const headers = { 'Content-Type': 'application/json' };
      if (token) headers['X-Session-Token'] = token;
      if (csrf) headers['X-CSRF-Token'] = decodeURIComponent(csrf);
      const nextLanguage = normalizeLanguage(newLanguage);
      await fetch(`${API_BASE}/auth/settings`, {
        method: 'PUT',
        headers,
        credentials: 'include',
        body: JSON.stringify({ theme: newTheme, language: nextLanguage, currency: newCurrency, colour_theme: ct, background: bg })
      });
      setTheme(newTheme);
      setLanguage(nextLanguage);
      setCurrency(newCurrency);
      setColourTheme(ct);
      setBackground(bg);
      setUser(u => ({ ...u, theme: newTheme, language: nextLanguage, currency: newCurrency, colour_theme: ct, background: bg }));
    } catch (e) {
      console.error('Failed to save settings', e);
    }
  }, [background, colourTheme]);

  const patchUser = useCallback((fields) => setUser(u => (u ? { ...u, ...fields } : u)), []);

  return (
    <AppContext.Provider value={{
      user, theme, colourTheme, background, language, currency, currencySymbol, t,
      branding, refreshBranding, applyBranding,
      loading: loading || brandingLoading, setupRequired, login, logout, updateSettings, patchUser
    }}>
      {children}
    </AppContext.Provider>
  );
}

export function useApp() {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used inside AppProvider');
  return ctx;
}
