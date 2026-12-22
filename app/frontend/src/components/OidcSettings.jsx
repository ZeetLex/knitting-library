import React, { useEffect, useState } from 'react';
import { Check, Copy, KeySquare } from 'lucide-react';
import { useApp } from '../utils/AppContext';
import { Card, Field, LoadingBlock, Notice, Pill, Row, Switch } from './settings/SettingsUI';
import {
  fetchOidcAccount, fetchOidcAdmin, linkOidcAccount, saveOidcSettings, setOidcEnabled, unlinkOidcAccount,
} from '../utils/api';

const PROVIDER_FIELDS = [
  { name: 'issuer', label: 'oidcIssuer', type: 'url' },
  { name: 'app_url', label: 'oidcAppUrl', type: 'url' },
  { name: 'client_id', label: 'oidcClientId' },
  { name: 'client_secret', label: 'oidcClientSecret', type: 'password' },
  { name: 'label', label: 'oidcProviderLabel' },
];

export function OidcAdminSettings() {
  const { t } = useApp();
  const [settings, setSettings] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState({});
  const [saved, setSaved] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    fetchOidcAdmin().then(setSettings).catch(err => setError(err.message));
  }, []);

  async function toggle() {
    setError('');
    setSaved(false);
    setBusy(true);
    try {
      setSettings(await setOidcEnabled(!settings.enabled));
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function save(event) {
    event.preventDefault();
    const changes = Object.fromEntries(Object.entries(draft).filter(([field, value]) =>
      value !== (settings[field] ?? '') && (field !== 'client_secret' || value.trim())));
    if (!Object.keys(changes).length) return;
    if (settings.configured && ('issuer' in changes || 'client_id' in changes)
        && !window.confirm(t('oidcProviderChange'))) return;
    setError('');
    setSaved(false);
    setBusy(true);
    try {
      setSettings(await saveOidcSettings(changes));
      setDraft({});
      setSaved(true);
    } catch (err) {
      setError(err.message);
    } finally {
      setDraft(current => {
        const { client_secret, ...remaining } = current;
        return remaining;
      });
      setBusy(false);
    }
  }

  const managed = settings?.environment_managed || [];
  const update = (field, value) => {
    setSaved(false);
    setDraft(current => ({ ...current, [field]: value }));
  };
  const copyCallback = async () => {
    try {
      await navigator.clipboard.writeText(settings.redirect_uri);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      document.getElementById('oidc-callback')?.select();
    }
  };
  const dirty = Object.entries(draft).some(([field, value]) => value !== (settings?.[field] ?? ''));

  const autoCreate = draft.auto_create ?? settings?.auto_create;
  return (
    <form onSubmit={save}>
      <Card
        id="oidc-admin"
        icon={<KeySquare size={18} />}
        title={t('oidcTitle')}
        description={settings ? t(settings.enabled ? 'oidcEnabled' : 'oidcDisabled') : undefined}
        actions={settings && (
          <Pill tone={settings.enabled ? 'success' : 'neutral'}>{t(settings.enabled ? 'statusActive' : 'statusOff')}</Pill>
        )}
        footer={settings && (
          <>
            <button type="button" className="btn-secondary" disabled={busy || !settings.configured || (dirty && !settings.enabled)} onClick={toggle}>
              {t(settings.enabled ? 'oidcDisable' : 'oidcEnable')}
            </button>
            <button type="submit" className="btn-primary" disabled={busy || !dirty}>{t('oidcSaveSettings')}</button>
          </>
        )}
      >
        <Notice tone="error">{error}</Notice>
        {!settings && !error && <LoadingBlock label={`${t('loading')}…`} />}
        {saved && <Notice tone="success">{t('oidcSettingsSaved')}</Notice>}
        {settings && (
          <>
            {!!managed.length && <Notice tone="info" live={false}>{t('oidcEnvironmentManaged')}</Notice>}
            {settings.invalid_auto_create && <Notice tone="error">{t('oidcInvalidAutoCreate')}</Notice>}
            <div className="st-form-grid">
              {PROVIDER_FIELDS.map(({ name, label, type }) => (
                <Field key={name} label={t(label)} htmlFor={`oidc-${name}`} span={name === 'issuer' || name === 'app_url' ? 'full' : 'half'}>
                  <input className="form-input" id={`oidc-${name}`} type={type || 'text'}
                    value={draft[name] ?? settings[name] ?? ''} onChange={event => update(name, event.target.value)}
                    disabled={busy || managed.includes(name)} autoComplete={type === 'password' ? 'new-password' : 'off'}
                    placeholder={type === 'password' && settings.client_secret_configured ? t('oidcSecretSet') : undefined} />
                </Field>
              ))}
              <Field label={t('oidcAuthMethod')} htmlFor="oidc-auth-method" span="half">
                <select className="form-input" id="oidc-auth-method" value={draft.auth_method ?? settings.auth_method}
                  onChange={event => update('auth_method', event.target.value)} disabled={busy || managed.includes('auth_method')}>
                  {!['client_secret_basic', 'client_secret_post'].includes(settings.auth_method)
                    && <option value={settings.auth_method}>{settings.auth_method}</option>}
                  <option value="client_secret_basic">client_secret_basic</option>
                  <option value="client_secret_post">client_secret_post</option>
                </select>
              </Field>
              <Field label={t('oidcCallback')} htmlFor="oidc-callback" span="full">
                <div className="ai-model-row">
                  <input className="form-input st-mono" id="oidc-callback" value={settings.redirect_uri || ''} readOnly />
                  <button type="button" className="btn-secondary btn-icon-label" disabled={!settings.redirect_uri} onClick={copyCallback}>
                    {copied ? <Check size={15} /> : <Copy size={15} />}{t(copied ? 'copiedToClipboard' : 'copyToClipboard')}
                  </button>
                </div>
              </Field>
            </div>
            <Row label={t('oidcAutoCreate')} description={<span id="oidc-auto-create-help">{t('oidcAutoCreateHelp')}</span>}>
              <Switch checked={Boolean(autoCreate)} onChange={value => update('auto_create', value)}
                disabled={busy || managed.includes('auto_create')} label={t('oidcAutoCreate')} describedBy="oidc-auto-create-help" />
            </Row>
          </>
        )}
      </Card>
    </form>
  );
}

export function OidcAccountSettings({ result, hasLocalPassword }) {
  const { t } = useApp();
  const [account, setAccount] = useState(null);
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState(result);

  useEffect(() => {
    fetchOidcAccount().then(setAccount).catch(err => setError(err.message));
  }, []);

  async function link(event) {
    event.preventDefault();
    setError('');
    setNotice(null);
    setBusy(true);
    try {
      const result = await linkOidcAccount(password);
      window.location.assign(result.url);
    } catch (err) {
      setError(err.message);
      setBusy(false);
    } finally {
      setPassword('');
    }
  }

  async function unlink() {
    if (!window.confirm(t('oidcDisconnectConfirm'))) return;
    setError('');
    setNotice(null);
    setBusy(true);
    try {
      await unlinkOidcAccount();
      setAccount({ ...account, linked: false, active_link: false });
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  if (!notice && !error && !account?.enabled && !account?.linked) return null;
  return (
    <Card
      id="oidc-account"
      icon={<KeySquare size={18} />}
      title={t('oidcTitle')}
      actions={account?.linked && <Pill tone={account.active_link ? 'success' : 'neutral'}>{t(account.active_link ? 'statusActive' : 'statusOff')}</Pill>}
    >
      {notice === 'linked' && <Notice tone="success">{t('oidcLinked')}</Notice>}
      {(error || notice === 'link_error' || notice === 'link_conflict') && (
        <Notice tone="error">{error || t(notice === 'link_conflict' ? 'oidcLinkConflict' : 'oidcLinkFailed')}</Notice>
      )}
      {account?.linked ? (
        <>
          {notice !== 'linked' && (
            <p className="st-field-hint">{t(account.active_link ? 'oidcLinked' : 'oidcInactiveLink')}</p>
          )}
          {hasLocalPassword && (
            <div className="st-actions st-actions--start">
              <button type="button" className="btn-secondary" disabled={busy} onClick={unlink}>
                {t('oidcDisconnect')}
              </button>
            </div>
          )}
        </>
      ) : account?.enabled && hasLocalPassword && (
        <form className="st-form" onSubmit={link}>
          <p className="st-field-hint">
            {account.label ? t('oidcLinkProvider').replace('{PROVIDER}', account.label) : t('oidcLinkDesc')}
          </p>
          <div className="st-inline-form">
            <input className="form-input" id="oidc-link-password" type="password" autoComplete="current-password"
              aria-label={t('currentPassword')} placeholder={t('currentPassword')}
              value={password} onChange={e => setPassword(e.target.value)} required disabled={busy} />
            <button type="submit" className="btn-secondary" disabled={busy || !password}>
              {t('oidcLink')}
            </button>
          </div>
        </form>
      )}
    </Card>
  );
}
