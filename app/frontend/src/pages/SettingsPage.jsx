/**
 * SettingsPage.jsx
 * User settings (appearance, account) + admin panel (users, security, mail, AI,
 * recipe PDFs, data, logs, release notes). Admin sections are only rendered
 * when user.is_admin === true.
 *
 * Layout: one navigation list that is a sticky sidebar on wide containers and a
 * full-width index on narrow ones; each section is a header plus card groups
 * built from the primitives in components/settings/SettingsUI.
 */

import React, { useState, useEffect, useRef, useCallback } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  Sun, Moon, Lock, Users, Plus, Trash2, KeyRound, X,
  ChevronLeft, ChevronRight, ChevronDown, Download, LogOut, Terminal, Mail, ShieldCheck,
  RefreshCw, Send, CheckCircle2, XCircle, Smartphone, Megaphone, Palette,
  Pencil, AtSign, Bot, ExternalLink, Github, ImagePlus, RotateCcw, FileText,
  UserRound, Database, Info, Fingerprint,
} from 'lucide-react';
import { CURRENCIES, useApp } from '../utils/AppContext';
import { getLanguageLocale, LANGUAGE_OPTIONS } from '../utils/translations';
import {
  changePassword, fetchUsers, createUser, deleteUser, adminResetPassword, exportLibrary,
  fetchLogs, fetchMailSettings, saveMailSettings, testMail, testMailTemplate,
  fetch2FAStatus, adminReset2FA, setup2FA, verify2FASetup, disable2FA,
  listReleases, syncReleases,
  updateUserEmail, sendWelcomeMail, fetchAISettings, saveAISettings, fetchAIModels, testAISettings,
  saveBrandingTitle, uploadBrandingIcon, deleteBrandingIcon, resetBranding,
  fetchRecipeSettings, saveRecipeSettings,
  startPdfMigration, fetchPdfMigrationStatus, cancelPdfMigration,
  fetchFormattedPrompt,
} from '../utils/api';
import AITaskSettings from '../guided/AITaskSettings';
import TranscriptionControls, { supportsNoReasoning } from '../components/TranscriptionControls';
import ChatGPTConnectionPanel from '../components/ChatGPTConnectionPanel';
import { OidcAccountSettings, OidcAdminSettings } from '../components/OidcSettings';
import {
  SectionHeader, Card, Row, Switch, Segmented, Chips, Notice, StatusNotice, Pill, Field, LoadingBlock,
} from '../components/settings/SettingsUI';
import './SettingsPage.css';

export default function SettingsPage({ onBack, oidcResult }) {
  const { user, t } = useApp();
  const [activeSection, setActiveSection] = useState(oidcResult ? 'account' : 'appearance');
  const [sectionOpen, setSectionOpen] = useState(Boolean(oidcResult));
  const mainRef = useRef(null);

  const groups = [
    {
      id: 'personal',
      label: t('settingsPersonal'),
      items: [
        { id: 'appearance', icon: <Palette size={18} />, label: t('appearance'), sub: t('settingsAppearanceSub') },
        { id: 'account', icon: <UserRound size={18} />, label: t('account'), sub: t('settingsAccountSub') },
      ],
    },
    ...(user?.is_admin ? [{
      id: 'admin',
      label: t('settingsAdministration'),
      items: [
        { id: 'users', icon: <Users size={18} />, label: t('userManagement'), sub: t('settingsUsersSub') },
        { id: 'twofa', icon: <ShieldCheck size={18} />, label: t('settingsSecurity'), sub: t('settingsSecuritySub'), description: t('settingsSecuritySub') },
        { id: 'mail', icon: <Mail size={18} />, label: t('adminMail'), sub: t('settingsMailSub'), description: t('mailDesc') },
        { id: 'ai', icon: <Bot size={18} />, label: t('adminAI'), sub: t('settingsAISub'), description: t('aiDesc') },
        { id: 'recipes', icon: <FileText size={18} />, label: t('adminRecipes'), sub: t('settingsRecipesSub'), description: t('adminRecipesDesc') },
        { id: 'data', icon: <Database size={18} />, label: t('dataSection'), sub: t('settingsDataSub') },
        { id: 'logs', icon: <Terminal size={18} />, label: t('adminLogs'), sub: t('settingsLogsSub') },
        { id: 'announcements', icon: <Megaphone size={18} />, label: t('updateNotes'), sub: t('settingsAnnouncementsSub'), description: t('githubReleaseNotesSub') },
      ],
    }] : []),
  ];
  const allItems = groups.flatMap(group => group.items);
  const activeItem = allItems.find(item => item.id === activeSection) || allItems[0];

  const openSection = (id) => {
    setActiveSection(id);
    setSectionOpen(true);
    // On narrow screens the section replaces the index; start it at the top.
    requestAnimationFrame(() => {
      if (mainRef.current && mainRef.current.getBoundingClientRect().top < 0) {
        mainRef.current.scrollIntoView({ block: 'start' });
      }
    });
  };
  const handleTopBack = () => {
    if (sectionOpen) {
      setSectionOpen(false);
      return;
    }
    onBack();
  };

  const sectionProps = { item: activeItem };

  return (
    <div className={`settings-page ${sectionOpen ? 'settings-page--section-open' : ''}`}>
      <div className="st-layout">
        <header className="st-topbar">
          <button type="button" className="st-topbar-back" onClick={handleTopBack}>
            <ChevronLeft size={20} />
            <span>{sectionOpen ? t('settings') : t('backToLibrary')}</span>
          </button>
          <h1 className="st-topbar-title">{sectionOpen ? activeItem?.label : t('settings')}</h1>
        </header>

        <aside className="st-sidebar">
          <div className="st-sidebar-head">
            <button type="button" className="st-back-link" onClick={onBack}>
              <ChevronLeft size={16} />{t('backToLibrary')}
            </button>
            <h1 className="st-page-title">{t('settings')}</h1>
            <p className="st-page-sub">{t('settingsSubtitle')}</p>
          </div>
          <div className="st-identity">
            <span className="st-avatar" aria-hidden="true">{user?.username?.[0]?.toUpperCase()}</span>
            <span className="st-identity-copy">
              <strong>{user?.username}</strong>
              <small>{user?.is_admin ? t('admin') : t('member')}</small>
            </span>
          </div>
          <nav className="st-nav" aria-label={t('settings')}>
            {groups.map(group => (
              <div key={group.id} className="st-nav-group">
                {(groups.length > 1) && <p className="st-nav-label">{group.label}</p>}
                <ul>
                  {group.items.map(item => (
                    <li key={item.id}>
                      <button
                        type="button"
                        className={`st-nav-item ${activeSection === item.id ? 'is-active' : ''}`}
                        aria-current={activeSection === item.id ? 'page' : undefined}
                        onClick={() => openSection(item.id)}
                      >
                        <span className="st-nav-icon">{item.icon}</span>
                        <span className="st-nav-text">
                          <span>{item.label}</span>
                          <small>{item.sub}</small>
                        </span>
                        <ChevronRight className="st-nav-chevron" size={18} aria-hidden="true" />
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </nav>
        </aside>

        <main className="st-main" ref={mainRef} aria-label={activeItem?.label}>
          {activeSection === 'appearance' && <AppearanceSection {...sectionProps} />}
          {activeSection === 'account' && <AccountSection {...sectionProps} oidcResult={oidcResult} />}
          {user?.is_admin && activeSection === 'data' && <DataSection {...sectionProps} />}
          {user?.is_admin && activeSection === 'users' && <UsersSection {...sectionProps} />}
          {user?.is_admin && activeSection === 'logs' && <LogsSection {...sectionProps} />}
          {user?.is_admin && activeSection === 'mail' && <MailSection {...sectionProps} />}
          {user?.is_admin && activeSection === 'ai' && <AISection {...sectionProps} />}
          {user?.is_admin && activeSection === 'recipes' && <RecipesSection {...sectionProps} />}
          {user?.is_admin && activeSection === 'twofa' && <SecuritySection {...sectionProps} />}
          {user?.is_admin && activeSection === 'announcements' && <AnnouncementsSection {...sectionProps} />}
        </main>
      </div>
    </div>
  );
}

function SectionShell({ item, actions, meta, children }) {
  return (
    <div className="st-section">
      <SectionHeader icon={item?.icon} title={item?.label} description={item?.description || item?.sub} meta={meta} actions={actions} />
      {children}
    </div>
  );
}

const loadingLabel = (t) => `${t('loading')}…`;

/* ─── Appearance Section ──────────────────────────────────────────────────── */

const COLOUR_THEMES = [
  { id: 'terracotta', labelKey: 'themeTerracotta', bg: '#f5f0e8', card: '#ffffff', accent: '#c4714a', bgDark: '#1c1410', cardDark: '#221810', accentDark: '#d4876a', flowerColour: '#c4714a', flowerColourDark: '#d4876a' },
  { id: 'rose',       labelKey: 'themeRose',       bg: '#fdf5f6', card: '#ffffff', accent: '#c2637a', bgDark: '#1e1216', cardDark: '#241418', accentDark: '#e08898', flowerColour: '#c2637a', flowerColourDark: '#e08898' },
  { id: 'lavender',   labelKey: 'themeLavender',   bg: '#f7f4fc', card: '#ffffff', accent: '#8b6cae', bgDark: '#16121e', cardDark: '#1c1626', accentDark: '#b094d4', flowerColour: '#8b6cae', flowerColourDark: '#b094d4' },
  { id: 'sage',       labelKey: 'themeSage',       bg: '#f4f7f3', card: '#ffffff', accent: '#5a8c6a', bgDark: '#111a13', cardDark: '#152018', accentDark: '#7aaa8a', flowerColour: '#5a8c6a', flowerColourDark: '#7aaa8a' },
  { id: 'berry',      labelKey: 'themeBerry',      bg: '#fcf4fa', card: '#ffffff', accent: '#8e3a6e', bgDark: '#1a1020', cardDark: '#201226', accentDark: '#c874a8', flowerColour: '#8e3a6e', flowerColourDark: '#c874a8' },
  { id: 'ocean',      labelKey: 'themeOcean',      bg: '#e8f5f5', card: '#ffffff', accent: '#2d6a6a', bgDark: '#0e2a2a', cardDark: '#0e1f1f', accentDark: '#6eb0b0', flowerColour: '#2d6a6a', flowerColourDark: '#6eb0b0' },
  { id: 'willow',     labelKey: 'themeWillow',     bg: '#f4f6f0', card: '#ffffff', accent: '#6b7a4a', bgDark: '#11160e', cardDark: '#121910', accentDark: '#96a868', flowerColour: '#6b7a4a', flowerColourDark: '#96a868' },
];

const BACKGROUNDS = [
  { id: 'floral', labelKey: 'backgroundFloral', subKey: 'backgroundFloralSub' },
  { id: 'realistic', labelKey: 'backgroundRealistic', subKey: 'backgroundRealisticSub' },
  { id: 'plain-white', labelKey: 'backgroundPlainWhite', subKey: 'backgroundPlainWhiteSub' },
  { id: 'cotton', labelKey: 'backgroundCotton', subKey: 'backgroundCottonSub' },
  { id: 'soft-paper', labelKey: 'backgroundSoftPaper', subKey: 'backgroundSoftPaperSub' },
  { id: 'warm-linen', labelKey: 'backgroundWarmLinen', subKey: 'backgroundWarmLinenSub' },
];

function normalizeBackgroundId(id) {
  if (id === 'default' || id === 'floral-light' || id === 'floral-dark') return 'floral';
  if (id === 'realistic-light' || id === 'realistic-dark') return 'realistic';
  return id;
}

function ThemeSwatch({ themeData, label, isSelected, isDark, onClick }) {
  const bg     = isDark ? themeData.bgDark     : themeData.bg;
  const card   = isDark ? themeData.cardDark   : themeData.card;
  const accent = isDark ? themeData.accentDark : themeData.accent;
  const fc     = isDark ? themeData.flowerColourDark : themeData.flowerColour;

  return (
    <button
      type="button"
      role="radio"
      aria-checked={isSelected}
      className={`theme-swatch ${isSelected ? 'selected' : ''}`}
      onClick={onClick}
      style={{ '--swatch-accent': accent }}
    >
      <span className="swatch-preview" style={{ background: bg }}>
        <span className="swatch-header" style={{ background: card, borderBottom: `1px solid ${accent}22` }}>
          <span className="swatch-dot" style={{ background: accent }} />
          <span className="swatch-line short" style={{ background: accent + '55' }} />
        </span>
        <span className="swatch-grid">
          {[0, 1, 2, 3].map(i => (
            <span key={i} className="swatch-card" style={{ background: card, boxShadow: `0 1px 4px ${accent}22` }}>
              {i === 0 && (
                <svg viewBox="0 0 20 20" width="14" height="14" style={{ margin: '2px auto', display: 'block' }} aria-hidden="true">
                  <circle cx="10" cy="10" r="3" fill={fc} opacity="0.9" />
                  <circle cx="10" cy="4"  r="2.5" fill={fc} opacity="0.55" />
                  <circle cx="10" cy="16" r="2.5" fill={fc} opacity="0.55" />
                  <circle cx="4"  cy="10" r="2.5" fill={fc} opacity="0.55" />
                  <circle cx="16" cy="10" r="2.5" fill={fc} opacity="0.55" />
                </svg>
              )}
              <span className="swatch-line" style={{ background: accent + '33', marginTop: i === 0 ? 2 : 6 }} />
              <span className="swatch-line short" style={{ background: accent + '22' }} />
            </span>
          ))}
        </span>
        <span className="swatch-accent-bar" style={{ background: accent }} />
      </span>
      {isSelected && (
        <span className="swatch-check" style={{ background: accent }} aria-hidden="true">
          <svg viewBox="0 0 12 12" width="10" height="10">
            <polyline points="2,6 5,9 10,3" fill="none" stroke="#fff" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </span>
      )}
      <span className="swatch-label">{label}</span>
    </button>
  );
}

function BackgroundSwatch({ backgroundData, isSelected, onClick }) {
  const { t } = useApp();
  return (
    <button
      type="button"
      role="radio"
      aria-checked={isSelected}
      className={`background-swatch background-swatch--${backgroundData.id} ${isSelected ? 'selected' : ''}`}
      onClick={onClick}
    >
      <span className="background-swatch-preview">
        {isSelected && <span className="background-swatch-check"><CheckCircle2 size={18} /></span>}
      </span>
      <span className="background-swatch-copy">
        <strong>{t(backgroundData.labelKey)}</strong>
        <small>{t(backgroundData.subKey)}</small>
      </span>
    </button>
  );
}

const BRANDING_CROP_SIZE = 280;
const BRANDING_MIN_IMAGE_DIMENSION = 64;
const BRANDING_MAX_IMAGE_DIMENSION = 4096;

async function createSafeBrandingPreview(file) {
  const bitmap = await createImageBitmap(file);
  try {
    if (
      Math.min(bitmap.width, bitmap.height) < BRANDING_MIN_IMAGE_DIMENSION
      || Math.max(bitmap.width, bitmap.height) > BRANDING_MAX_IMAGE_DIMENSION
    ) {
      throw new Error('Invalid branding image dimensions');
    }

    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Canvas is unavailable');
    context.drawImage(bitmap, 0, 0);

    return await new Promise((resolve, reject) => {
      canvas.toBlob(
        blob => blob ? resolve(blob) : reject(new Error('Could not encode branding image')),
        'image/png'
      );
    });
  } finally {
    bitmap.close();
  }
}

function IconCropModal({ sourceUrl, onCancel, onSave, saving }) {
  const { t } = useApp();
  const imageRef = useRef(null);
  const dragRef = useRef(null);
  const [zoom, setZoom] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [naturalSize, setNaturalSize] = useState({ width: 1, height: 1 });

  const geometry = React.useMemo(() => {
    const baseScale = Math.max(
      BRANDING_CROP_SIZE / naturalSize.width,
      BRANDING_CROP_SIZE / naturalSize.height
    );
    const scale = baseScale * zoom;
    const width = naturalSize.width * scale;
    const height = naturalSize.height * scale;
    const maxX = Math.max(0, (width - BRANDING_CROP_SIZE) / 2);
    const maxY = Math.max(0, (height - BRANDING_CROP_SIZE) / 2);
    return {
      scale,
      width,
      height,
      x: Math.max(-maxX, Math.min(maxX, offset.x)),
      y: Math.max(-maxY, Math.min(maxY, offset.y)),
    };
  }, [naturalSize, offset, zoom]);

  const startDrag = (event) => {
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = { x: event.clientX, y: event.clientY, offset: { x: geometry.x, y: geometry.y } };
  };
  const moveDrag = (event) => {
    if (!dragRef.current) return;
    setOffset({
      x: dragRef.current.offset.x + event.clientX - dragRef.current.x,
      y: dragRef.current.offset.y + event.clientY - dragRef.current.y,
    });
  };
  const endDrag = () => { dragRef.current = null; };

  const createCrop = async () => {
    const image = imageRef.current;
    if (!image) return;
    const sourceSize = BRANDING_CROP_SIZE / geometry.scale;
    const sourceX = (naturalSize.width - sourceSize) / 2 - geometry.x / geometry.scale;
    const sourceY = (naturalSize.height - sourceSize) / 2 - geometry.y / geometry.scale;
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 512;
    const context = canvas.getContext('2d');
    context.clearRect(0, 0, 512, 512);
    context.drawImage(image, sourceX, sourceY, sourceSize, sourceSize, 0, 0, 512, 512);
    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
    if (blob) onSave(blob);
  };

  return (
    <div className="branding-crop-overlay" role="dialog" aria-modal="true" aria-labelledby="branding-crop-title">
      <div className="branding-crop-modal">
        <div className="branding-crop-heading">
          <h4 id="branding-crop-title">{t('brandingCropTitle')}</h4>
          <button type="button" className="modal-close" onClick={onCancel} aria-label={t('cancel')}><X size={18} /></button>
        </div>
        <p className="settings-row-sub">{t('brandingCropSub')}</p>
        <div
          className="branding-crop-frame"
          onPointerDown={startDrag}
          onPointerMove={moveDrag}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
        >
          <img
            ref={imageRef}
            src={sourceUrl}
            alt=""
            draggable="false"
            onLoad={event => setNaturalSize({
              width: event.currentTarget.naturalWidth,
              height: event.currentTarget.naturalHeight,
            })}
            style={{
              width: geometry.width,
              height: geometry.height,
              transform: `translate(calc(-50% + ${geometry.x}px), calc(-50% + ${geometry.y}px))`,
            }}
          />
        </div>
        <label className="branding-zoom">
          <span>{t('brandingZoom')}</span>
          <input
            type="range"
            min="1"
            max="3"
            step="0.01"
            value={zoom}
            onChange={event => setZoom(Number(event.target.value))}
          />
        </label>
        <div className="branding-actions branding-actions--end">
          <button type="button" className="btn-secondary" onClick={onCancel} disabled={saving}>{t('cancel')}</button>
          <button type="button" className="btn-primary" onClick={createCrop} disabled={saving}>
            {saving ? t('brandingSaving') : t('brandingUseIcon')}
          </button>
        </div>
      </div>
    </div>
  );
}

function BrandingSettings() {
  const { branding, applyBranding, t } = useApp();
  const fileRef = useRef(null);
  const fileSelectionRef = useRef(0);
  const [title, setTitle] = useState(branding.title);
  const [cropUrl, setCropUrl] = useState('');
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState('');

  useEffect(() => setTitle(branding.title), [branding.title]);
  useEffect(() => () => { if (cropUrl) URL.revokeObjectURL(cropUrl); }, [cropUrl]);

  const run = async (operation, successKey) => {
    setSaving(true);
    setStatus('');
    try {
      const next = await operation();
      applyBranding(next);
      setStatus(successKey);
      return true;
    } catch (error) {
      setStatus(`error:${error.message}`);
      return false;
    } finally {
      setSaving(false);
    }
  };

  const chooseFile = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      setStatus(`error:${t('brandingImageTypeError')}`);
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setStatus(`error:${t('brandingImageSizeError')}`);
      return;
    }

    const selectionId = ++fileSelectionRef.current;
    try {
      // Decode and re-encode the upload before it reaches an <img> src. This
      // prevents attacker-controlled file bytes from being interpreted as HTML.
      const previewBlob = await createSafeBrandingPreview(file);
      if (selectionId !== fileSelectionRef.current) return;
      const objectUrl = URL.createObjectURL(previewBlob);
      if (cropUrl) URL.revokeObjectURL(cropUrl);
      setCropUrl(objectUrl);
      setStatus('');
    } catch {
      if (selectionId === fileSelectionRef.current) {
        setStatus(`error:${t('brandingImageTypeError')}`);
      }
    }
  };

  const saveIcon = async (blob) => {
    const ok = await run(() => uploadBrandingIcon(blob), 'iconSaved');
    if (ok) {
      URL.revokeObjectURL(cropUrl);
      setCropUrl('');
    }
  };

  const titleChanged = title.trim() && title.trim() !== branding.title;

  return (
    <Card
      id="branding"
      title={t('brandingTitle')}
      description={t('brandingSub')}
      actions={(branding.has_custom_title || branding.has_custom_icon) && (
        <button type="button" className="st-link-btn" disabled={saving} onClick={() => run(resetBranding, 'brandingReset')}>
          <RotateCcw size={14} />{t('brandingResetAll')}
        </button>
      )}
    >
      <div className="branding-layout">
        <div className="branding-icon-tile">
          <img src={branding.icon_url} alt={t('brandingIconPreview')} />
        </div>
        <div className="branding-fields">
          <Field label={t('brandingAppTitle')} htmlFor="branding-title">
            <div className="st-inline-form">
              <input
                id="branding-title"
                className="form-input"
                value={title}
                maxLength={60}
                onChange={event => setTitle(event.target.value)}
              />
              <button
                type="button"
                className="btn-primary"
                disabled={saving || !titleChanged}
                onClick={() => run(() => saveBrandingTitle(title), 'titleSaved')}
              >
                {saving ? t('brandingSaving') : t('save')}
              </button>
              {branding.has_custom_title && (
                <button
                  type="button"
                  className="btn-secondary"
                  disabled={saving}
                  onClick={() => run(() => saveBrandingTitle(''), 'titleReset')}
                >
                  {t('reset')}
                </button>
              )}
            </div>
          </Field>
          <div className="branding-icon-row">
            <div className="st-row-text">
              <span className="st-row-label">{t('brandingAppIcon')}</span>
              <span className="st-row-desc">{t('brandingIconSub')}</span>
            </div>
            <div className="branding-actions">
              <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={chooseFile} />
              <button type="button" className="btn-secondary btn-icon-label" onClick={() => fileRef.current?.click()} disabled={saving}>
                <ImagePlus size={16} /> {t('brandingChooseImage')}
              </button>
              {branding.has_custom_icon && (
                <button type="button" className="btn-secondary btn-icon-label" onClick={() => run(deleteBrandingIcon, 'iconReset')} disabled={saving}>
                  <RotateCcw size={16} /> {t('reset')}
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
      {status && !status.startsWith('error:') && <Notice tone="success">{t(status)}</Notice>}
      {status.startsWith('error:') && <Notice tone="error">{status.slice(6)}</Notice>}

      {cropUrl && (
        <IconCropModal
          sourceUrl={cropUrl}
          saving={saving}
          onCancel={() => { URL.revokeObjectURL(cropUrl); setCropUrl(''); }}
          onSave={saveIcon}
        />
      )}
    </Card>
  );
}

function AppearanceSection({ item }) {
  const { user, theme, colourTheme, background, language, currency, t, updateSettings } = useApp();
  const normalizedBackground = normalizeBackgroundId(background);
  const saveTheme = (nextColourTheme) => updateSettings(theme, language, currency, nextColourTheme, background);
  const saveBackground = (nextBackground) => updateSettings(theme, language, currency, colourTheme, nextBackground);
  const saveMode = (mode) => updateSettings(mode, language, currency, colourTheme, background);

  return (
    <SectionShell item={item}>
      {user?.is_admin && <BrandingSettings />}

      <Card
        id="colour-theme"
        title={t('colourTheme')}
        description={t('colourThemeSub')}
        actions={(
          <Segmented
            label={t('settingsAppearanceMode')}
            value={theme === 'dark' ? 'dark' : 'light'}
            onChange={saveMode}
            options={[
              { value: 'light', label: t('lightMode'), icon: <Sun size={15} /> },
              { value: 'dark', label: t('darkMode'), icon: <Moon size={15} /> },
            ]}
          />
        )}
      >
        <div className="theme-swatch-grid" role="radiogroup" aria-label={t('colourTheme')}>
          {COLOUR_THEMES.map(ct => (
            <ThemeSwatch
              key={ct.id}
              themeData={ct}
              label={t(ct.labelKey)}
              isSelected={colourTheme === ct.id}
              isDark={theme === 'dark'}
              onClick={() => saveTheme(ct.id)}
            />
          ))}
        </div>
      </Card>

      <Card id="background" title={t('backgroundSection')} description={t('backgroundSectionSub')}>
        <div className="background-swatch-grid" role="radiogroup" aria-label={t('backgroundSection')}>
          {BACKGROUNDS.map(bg => (
            <BackgroundSwatch
              key={bg.id}
              backgroundData={bg}
              isSelected={normalizedBackground === bg.id}
              onClick={() => saveBackground(bg.id)}
            />
          ))}
        </div>
      </Card>

      <Card id="language-region" title={t('settingsLanguageRegion')} description={t('settingsLanguageRegionSub')}>
        <Row label={t('language')} stacked>
          <Chips
            label={t('language')}
            value={language}
            onChange={code => updateSettings(theme, code, currency, colourTheme, background)}
            options={LANGUAGE_OPTIONS.map(option => ({
              value: option.code,
              label: option.nativeName,
              prefix: option.flag,
            }))}
          />
        </Row>
        <Row label={t('currency')} description={t('currencySub')} stacked>
          <Chips
            label={t('currency')}
            value={currency}
            onChange={code => updateSettings(theme, language, code, colourTheme, background)}
            options={CURRENCIES.map(c => ({
              value: c.code,
              label: c.code,
              prefix: c.label.split(' — ')[0],
            }))}
          />
        </Row>
      </Card>
    </SectionShell>
  );
}

/* ─── Account Section ─────────────────────────────────────────────────────── */
function AccountSection({ item, oidcResult }) {
  const { user, t, logout, patchUser } = useApp();
  const hasLocalPassword = user?.has_local_password !== false;
  const twoFAKnown = typeof user?.totp_enabled === 'boolean';
  const twoFAOn = Boolean(user?.totp_enabled);
  const [oldPw, setOldPw]       = useState('');
  const [newPw, setNewPw]       = useState('');
  const [confirmPw, setConfirmPw] = useState('');
  const [status, setStatus]     = useState(null);
  const [saving, setSaving]     = useState(false);

  // 2FA self-service state
  const [totpSetup, setTotpSetup] = useState(null);  // { secret, qr_code }
  const [totpCode, setTotpCode]   = useState('');
  const [totpStatus, setTotpStatus] = useState(null);
  const [totpBusy, setTotpBusy]   = useState(false);
  const [disablePw, setDisablePw] = useState('');
  const [showDisable, setShowDisable] = useState(false);

  const handlePasswordSubmit = async (event) => {
    event?.preventDefault();
    if (!oldPw || !newPw || !confirmPw) return;
    if (newPw !== confirmPw) { setStatus('error:' + t('passwordMismatch')); return; }
    if (newPw.length < 4)   { setStatus('error:' + t('passwordTooShort')); return; }
    setSaving(true); setStatus(null);
    try {
      await changePassword(oldPw, newPw);
      setStatus('success');
      setOldPw(''); setNewPw(''); setConfirmPw('');
    } catch (e) { setStatus('error:' + e.message); }
    finally { setSaving(false); }
  };

  const handleSetup2FA = async () => {
    setTotpStatus(null);
    setTotpBusy(true);
    try {
      const data = await setup2FA();
      setTotpSetup(data);
      setTotpCode('');
    } catch (e) { setTotpStatus('error:' + e.message); }
    finally { setTotpBusy(false); }
  };

  const handleVerify2FA = async (event) => {
    event?.preventDefault();
    setTotpStatus(null);
    setTotpBusy(true);
    try {
      await verify2FASetup(totpCode);
      setTotpStatus('success');
      setTotpSetup(null);
      patchUser?.({ totp_enabled: true });
    } catch (e) { setTotpStatus('error:' + e.message); setTotpCode(''); }
    finally { setTotpBusy(false); }
  };

  const handleDisable2FA = async (event) => {
    event?.preventDefault();
    setTotpBusy(true);
    try {
      await disable2FA(disablePw);
      setShowDisable(false);
      setDisablePw('');
      setTotpStatus('disabled');
      patchUser?.({ totp_enabled: false });
    } catch (e) { setTotpStatus('error:' + e.message); }
    finally { setTotpBusy(false); }
  };

  const showSetupButton = !totpSetup && !showDisable && (!twoFAKnown || !twoFAOn);
  const showDisableButton = !totpSetup && !showDisable && hasLocalPassword && (!twoFAKnown || twoFAOn);

  return (
    <SectionShell item={item}>
      <section className="st-card st-profile-card">
        <span className="st-avatar st-avatar--lg" aria-hidden="true">{user?.username?.[0]?.toUpperCase()}</span>
        <div className="st-profile-copy">
          <p className="st-profile-eyebrow">{t('settingsSignedIn')}</p>
          <h3>{user?.username}</h3>
          <Pill tone={user?.is_admin ? 'accent' : 'neutral'}>{user?.is_admin ? t('admin') : t('member')}</Pill>
        </div>
        <button type="button" className="btn-secondary btn-icon-label st-logout" onClick={logout}>
          <LogOut size={16} />{t('logout')}
        </button>
      </section>

      <Card id="password" icon={<Lock size={18} />} title={t('changePassword')} description={hasLocalPassword ? t('changePasswordSub') : undefined}>
        {hasLocalPassword ? (
          <form className="st-form" onSubmit={handlePasswordSubmit}>
            <div className="st-form-grid">
              <Field label={t('currentPassword')} htmlFor="pw-current" span="full">
                <input id="pw-current" type="password" className="form-input" value={oldPw} onChange={e => setOldPw(e.target.value)} autoComplete="current-password" />
              </Field>
              <Field label={t('newPassword')} htmlFor="pw-new">
                <input id="pw-new" type="password" className="form-input" value={newPw} onChange={e => setNewPw(e.target.value)} autoComplete="new-password" />
              </Field>
              <Field label={t('confirmNewPassword')} htmlFor="pw-confirm">
                <input id="pw-confirm" type="password" className="form-input" value={confirmPw} onChange={e => setConfirmPw(e.target.value)} autoComplete="new-password" />
              </Field>
            </div>
            <StatusNotice status={status} success={t('passwordChanged')} />
            <div className="st-actions">
              <button type="submit" className="btn-primary" disabled={saving || !oldPw || !newPw || !confirmPw}>
                {saving ? t('saving') : t('savePassword')}
              </button>
            </div>
          </form>
        ) : <Notice tone="info" live={false}>{t('oidcPasswordless')}</Notice>}
      </Card>

      <Card
        id="account-2fa"
        icon={<Smartphone size={18} />}
        title={t('twoFA')}
        description={t('twoFAAccountSub')}
        actions={twoFAKnown && (
          <Pill tone={twoFAOn ? 'success' : 'neutral'} icon={twoFAOn ? <CheckCircle2 size={13} /> : <XCircle size={13} />}>
            {twoFAOn ? t('twoFAActive') : t('twoFANotSet')}
          </Pill>
        )}
      >
        {totpStatus === 'success' && <Notice tone="success">{t('twoFAEnabled')}</Notice>}
        {totpStatus === 'disabled' && <Notice tone="success">{t('twoFADisabled')}</Notice>}
        {totpStatus?.startsWith('error:') && <Notice tone="error">{totpStatus.slice(6)}</Notice>}

        {(showSetupButton || showDisableButton) && (
          <div className="st-actions st-actions--start">
            {showSetupButton && (
              <button type="button" className="btn-primary btn-icon-label" onClick={handleSetup2FA} disabled={totpBusy}>
                <Smartphone size={16} /> {t('setup2FA')}
              </button>
            )}
            {showDisableButton && (
              <button type="button" className="btn-ghost-danger" onClick={() => setShowDisable(true)}>
                {t('disable2FA')}
              </button>
            )}
          </div>
        )}

        {totpSetup && (
          <form className="st-inset totp-setup" onSubmit={handleVerify2FA}>
            <div className="totp-qr-wrap">
              <img src={totpSetup.qr_code} alt="QR" className="totp-qr" />
            </div>
            <div className="totp-steps">
              <p className="totp-instructions">{t('twoFAScanQR')}</p>
              <p className="totp-secret-label">{t('twoFAManualCode')}</p>
              <code className="totp-secret">{totpSetup.secret}</code>
              <Field label={t('twoFAEnterCode')} htmlFor="totp-code">
                <input id="totp-code" className="form-input totp-verify-input" type="text" inputMode="numeric"
                  autoComplete="one-time-code" maxLength={6} value={totpCode}
                  onChange={e => setTotpCode(e.target.value.replace(/\D/g, ''))}
                  placeholder="000000" />
              </Field>
              <div className="st-actions">
                <button type="button" className="btn-secondary" onClick={() => setTotpSetup(null)}>{t('cancel')}</button>
                <button type="submit" className="btn-primary" disabled={totpCode.length !== 6 || totpBusy}>
                  {t('twoFAConfirm')}
                </button>
              </div>
            </div>
          </form>
        )}

        {showDisable && (
          <form className="st-inset" onSubmit={handleDisable2FA}>
            <p className="totp-instructions">{t('twoFADisableConfirm')}</p>
            <Field label={t('currentPassword')} htmlFor="totp-disable-pw">
              <input id="totp-disable-pw" className="form-input" type="password" value={disablePw}
                autoComplete="current-password" onChange={e => setDisablePw(e.target.value)} autoFocus />
            </Field>
            <div className="st-actions">
              <button type="button" className="btn-secondary" onClick={() => setShowDisable(false)}>{t('cancel')}</button>
              <button type="submit" className="btn-danger" disabled={!disablePw || totpBusy}>
                {t('disable2FA')}
              </button>
            </div>
          </form>
        )}
      </Card>

      <OidcAccountSettings result={oidcResult} hasLocalPassword={hasLocalPassword} />
    </SectionShell>
  );
}

/* ─── Users Section (Admin) ───────────────────────────────────────────────── */
function UsersSection({ item }) {
  const { user, t } = useApp();
  const [users, setUsers]         = useState([]);
  const [showAdd, setShowAdd]     = useState(false);
  const [resetUser, setResetUser] = useState(null);
  const [editEmailUser, setEditEmailUser] = useState(null);
  const [loading, setLoading]     = useState(true);
  const [error, setError]         = useState('');

  const load = () => {
    setLoading(true);
    fetchUsers().then(setUsers).catch(e => setError(e.message)).finally(() => setLoading(false));
  };
  useEffect(() => { load(); }, []);

  const handleDelete = async (uid, uname) => {
    if (!window.confirm(`${t('confirmDelete')} "${uname}"?`)) return;
    setError('');
    try { await deleteUser(uid); setUsers(prev => prev.filter(u => u.id !== uid)); }
    catch (e) { setError(e.message); }
  };

  return (
    <SectionShell
      item={item}
      actions={(
        <button type="button" className="btn-primary btn-icon-label" onClick={() => setShowAdd(true)}>
          <Plus size={16} /> {t('addUser')}
        </button>
      )}
    >
      <Notice tone="error">{error}</Notice>
      <Card className="st-card--list">
        {loading ? <LoadingBlock label={loadingLabel(t)} /> : (
          <ul className="st-list">
            {users.map(u => {
              const isSelf = u.id === user.id;
              return (
                <li key={u.id} className="st-list-row">
                  <span className="st-avatar" aria-hidden="true">{u.username[0].toUpperCase()}</span>
                  <div className="st-list-main">
                    <div className="st-list-title">
                      <strong>{u.username}</strong>
                      <Pill tone={u.is_admin ? 'accent' : 'neutral'}>{u.is_admin ? t('admin') : t('member')}</Pill>
                      {isSelf && <Pill tone="ink">{t('settingsYou')}</Pill>}
                    </div>
                    {u.email
                      ? <span className="st-list-sub" title={u.email}>{u.email}</span>
                      : (
                        <button type="button" className="st-link-btn st-list-sub" onClick={() => setEditEmailUser(u)}>
                          <AtSign size={13} />{t('userAddEmail')}
                        </button>
                      )}
                  </div>
                  <div className="st-list-actions">
                    <button type="button" className="icon-btn" title={u.email ? t('userEditEmail') : t('userAddEmail')}
                      aria-label={`${u.email ? t('userEditEmail') : t('userAddEmail')}: ${u.username}`} onClick={() => setEditEmailUser(u)}>
                      <AtSign size={16} />
                    </button>
                    <button type="button" className="icon-btn" title={t('resetPassword')}
                      aria-label={`${t('resetPassword')}: ${u.username}`} onClick={() => setResetUser(u)}>
                      <KeyRound size={16} />
                    </button>
                    {!isSelf && (
                      <button type="button" className="icon-btn danger" title={t('delete')}
                        aria-label={`${t('delete')}: ${u.username}`} onClick={() => handleDelete(u.id, u.username)}>
                        <Trash2 size={16} />
                      </button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </Card>
      {showAdd && (
        <AddUserModal
          t={t}
          onClose={() => setShowAdd(false)}
          onAdded={() => { setShowAdd(false); load(); }}
        />
      )}
      {resetUser    && <ResetPasswordModal t={t} targetUser={resetUser} onClose={() => setResetUser(null)} />}
      {editEmailUser && (
        <EditEmailModal
          t={t}
          targetUser={editEmailUser}
          onClose={() => setEditEmailUser(null)}
          onSaved={(uid, email) => {
            setUsers(prev => prev.map(u => u.id === uid ? { ...u, email } : u));
            setEditEmailUser(null);
          }}
        />
      )}
    </SectionShell>
  );
}

/* ─── Logs Section (Admin) ────────────────────────────────────────────────── */
const LOG_SOURCES = [
  { value: 'all', labelKey: 'logSourceAll' },
  { value: 'uvicorn', labelKey: 'logSourceApi' },
  { value: 'supervisord', labelKey: 'logSourceSystem' },
  { value: 'auth', labelKey: 'logSourceAuth' },
  { value: 'ai', labelKey: 'logSourceAi' },
  { value: 'user_actions', labelKey: 'userActions' },
];

function LogsSection({ item }) {
  const { t } = useApp();
  const [lines, setLines]         = useState([]);
  const [loading, setLoading]     = useState(true);
  const [error, setError]         = useState('');
  const [autoRefresh, setAutoRefresh] = useState(false);
  const [source, setSource]       = useState('all');
  const viewerRef  = useRef(null);
  const stickToBottom = useRef(true);
  const intervalRef = useRef(null);

  const loadLogs = useCallback(async () => {
    try {
      const data = await fetchLogs(300, source);
      setLines(data.lines || []);
      setError('');
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }, [source]);

  useEffect(() => { setLoading(true); stickToBottom.current = true; loadLogs(); }, [loadLogs]);

  useEffect(() => {
    if (autoRefresh) {
      intervalRef.current = setInterval(loadLogs, 3000);
    } else {
      clearInterval(intervalRef.current);
    }
    return () => clearInterval(intervalRef.current);
  }, [autoRefresh, loadLogs]);

  // Follow new output only inside the viewer, and only while the reader is at
  // the bottom; never scroll the whole page.
  useEffect(() => {
    const viewer = viewerRef.current;
    if (viewer && stickToBottom.current) viewer.scrollTop = viewer.scrollHeight;
  }, [lines]);

  const onViewerScroll = () => {
    const viewer = viewerRef.current;
    if (!viewer) return;
    stickToBottom.current = viewer.scrollHeight - viewer.scrollTop - viewer.clientHeight < 40;
  };

  const getLineClass = (line) => {
    const l = line.toLowerCase();
    if (l.includes('auth_fail') || l.includes(' 4') || l.includes(' 5') || l.includes('error') || l.includes('failed') || l.includes('exception')) return 'log-line--error';
    if (l.includes('auth_ok') || l.includes('user_action') || l.includes('200') || l.includes('started') || l.includes('success')) return 'log-line--ok';
    if (l.includes('warn') || l.includes('warning') || l.includes('429')) return 'log-line--warn';
    return '';
  };

  return (
    <SectionShell
      item={item}
      actions={(
        <div className="st-inline-controls">
          <label className="st-switch-label">
            <Switch checked={autoRefresh} onChange={setAutoRefresh} label={t('autoRefresh')} />
            <span aria-hidden="true">{t('autoRefresh')}</span>
          </label>
          <button type="button" className="btn-secondary btn-icon-label" onClick={loadLogs}>
            <RefreshCw size={15} />{t('refresh')}
          </button>
        </div>
      )}
    >
      <Card className="st-card--flush">
        <div className="st-log-toolbar">
          <Segmented
            size="sm"
            label={t('adminLogs')}
            value={source}
            onChange={setSource}
            options={LOG_SOURCES.map(s => ({ value: s.value, label: t(s.labelKey) }))}
          />
          <span className="st-log-count">{loading ? '' : `${lines.length}`}</span>
        </div>
        <Notice tone="error">{error}</Notice>
        <div className="log-viewer" ref={viewerRef} onScroll={onViewerScroll} tabIndex={0} aria-label={t('logsViewerLabel')}>
          {loading ? (
            <p className="log-loading">{loadingLabel(t)}</p>
          ) : lines.length === 0 ? (
            <p className="log-loading">{t('noLogs')}</p>
          ) : (
            lines.map((line, i) => (
              <div key={i} className={`log-line ${getLineClass(line)}`}>{line}</div>
            ))
          )}
        </div>
      </Card>
    </SectionShell>
  );
}

/* ─── Mail default templates (mirrors backend _DEFAULT_* constants) ──────── */
const defaultForgotSubject = (t) => t('defaultForgotSubject');
const defaultForgotBody = (t) => t('defaultForgotBody');
const defaultWelcomeSubject = (t) => t('defaultWelcomeSubject');
const defaultWelcomeBody = (t) => t('defaultWelcomeBody');

/* ─── Mail Section (Admin) ────────────────────────────────────────────────── */
function MailSection({ item }) {
  const { t } = useApp();
  const [cfg, setCfg]         = useState({ mail_host: '', mail_port: '587', mail_username: '', mail_password: '', mail_from: '', mail_security: 'starttls', mail_enabled: 'false', mail_announcements_enabled: 'false', mail_tmpl_forgot_subject: '', mail_tmpl_forgot_body: '', mail_tmpl_welcome_subject: '', mail_tmpl_welcome_body: '' });
  const [managed, setManaged] = useState([]);
  const [configError, setConfigError] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving]   = useState(false);
  const [testTo, setTestTo]   = useState('');
  const [testing, setTesting] = useState(false);
  const [status, setStatus]   = useState(null);
  const [testStatus, setTestStatus] = useState(null);
  const [templateStatus, setTemplateStatus] = useState(null);
  const [templateModal, setTemplateModal] = useState(null); // null | 'forgot' | 'welcome'

  useEffect(() => {
    fetchMailSettings()
      .then(data => {
        const { environment_managed = [], configuration_error = '', ...settings } = data;
        setManaged(environment_managed);
        setConfigError(configuration_error);
        setCfg(prev => ({ ...prev, ...settings }));
      })
      .catch(e => setStatus('error:' + e.message))
      .finally(() => setLoading(false));
  }, []);

  const handleSave = async (event) => {
    event?.preventDefault();
    setSaving(true); setStatus(null);
    try {
      const payload = Object.fromEntries(Object.entries(cfg).filter(([key]) => !managed.includes(key) && key !== 'mail_tls'));
      await saveMailSettings(payload);
      setConfigError('');
      setStatus('saved');
    } catch (e) { setStatus('error:' + e.message); }
    finally { setSaving(false); }
  };

  const handleTest = async (event) => {
    event?.preventDefault();
    if (!testTo) return;
    setTesting(true); setTestStatus(null);
    try {
      await testMail(testTo);
      setTestStatus('ok');
    } catch (e) { setTestStatus('error:' + e.message); }
    finally { setTesting(false); }
  };

  const f = (key, val) => setCfg(prev => ({ ...prev, [key]: val }));
  const isManaged = (key) => managed.includes(key);

  const handleTemplateSave = (subjectKey, bodyKey, subject, body) => {
    setCfg(prev => ({ ...prev, [subjectKey]: subject, [bodyKey]: body }));
    setTemplateModal(null);
    setTemplateStatus(null);
    // Save to backend immediately
    saveMailSettings({ [subjectKey]: subject, [bodyKey]: body })
      .then(() => setTemplateStatus('saved'))
      .catch(e => setTemplateStatus('error:' + e.message));
  };

  if (loading) return <SectionShell item={item}><LoadingBlock label={loadingLabel(t)} /></SectionShell>;

  const mailOn = cfg.mail_enabled === 'true';

  return (
    <SectionShell item={item}>
      {managed.length > 0 && <Notice tone="info" live={false}>{t('mailManagedEnvironment')}</Notice>}
      {configError && <Notice tone="error">{configError}</Notice>}

      <Card id="mail-status" title={t('mailEnable')} description={t('mailEnableSub')}
        actions={<Switch checked={mailOn} disabled={isManaged('mail_enabled')} label={t('mailEnable')} onChange={on => f('mail_enabled', on ? 'true' : 'false')} />}
      />

      <form onSubmit={handleSave}>
        <Card
          id="mail-server"
          title={t('mailConnectionTitle')}
          description={t('mailConnectionSub')}
          footer={(
            <>
              <StatusNotice status={status === 'saved' ? 'saved' : status} success={t('saved')} />
              <button type="submit" className="btn-primary" disabled={saving}>
                {saving ? t('saving') : t('saveSettings')}
              </button>
            </>
          )}
        >
          <div className="st-form-grid st-form-grid--mail">
            <Field label={t('mailHost')} htmlFor="mail-host" span="wide">
              <input id="mail-host" className="form-input" value={cfg.mail_host} disabled={isManaged('mail_host')} onChange={e => f('mail_host', e.target.value)} placeholder="smtp.gmail.com" />
            </Field>
            <Field label={t('mailPort')} htmlFor="mail-port">
              <input id="mail-port" className="form-input" type="number" value={cfg.mail_port} disabled={isManaged('mail_port')} onChange={e => f('mail_port', e.target.value)} placeholder="587" />
            </Field>
            <Field label={t('mailUsername')} htmlFor="mail-username" span="half">
              <input id="mail-username" className="form-input" value={cfg.mail_username} disabled={isManaged('mail_username')} onChange={e => f('mail_username', e.target.value)} placeholder="you@gmail.com" autoComplete="off" />
            </Field>
            <Field label={t('mailPassword')} htmlFor="mail-password" span="half">
              <input id="mail-password" className="form-input" type="password" value={cfg.mail_password} disabled={isManaged('mail_password')} onChange={e => f('mail_password', e.target.value)} autoComplete="new-password" />
            </Field>
            <Field label={t('mailFrom')} htmlFor="mail-from" span="half">
              <input id="mail-from" className="form-input" value={cfg.mail_from} disabled={isManaged('mail_from')} onChange={e => f('mail_from', e.target.value)} placeholder="Knitting Library <you@gmail.com>" />
            </Field>
            <Field label={t('mailSecurity')} htmlFor="mail-security" span="half">
              <select id="mail-security" className="form-input" value={cfg.mail_security} disabled={isManaged('mail_security')} onChange={e => f('mail_security', e.target.value)}>
                <option value="none">{t('mailSecurityNone')}</option>
                <option value="starttls">{t('mailSecurityStarttls')}</option>
                <option value="ssl">{t('mailSecuritySsl')}</option>
              </select>
            </Field>
          </div>
        </Card>
      </form>

      <Card id="mail-test" icon={<Send size={18} />} title={t('mailTestTitle')} description={t('mailTestSub')}>
        <form className="st-inline-form" onSubmit={handleTest}>
          <input className="form-input" value={testTo} onChange={e => setTestTo(e.target.value)}
            placeholder={t('mailTestPlaceholder')} type="email" aria-label={t('mailTestPlaceholder')} />
          <button type="submit" className="btn-secondary btn-icon-label" disabled={testing || !testTo}>
            <Send size={15} /> {testing ? t('sending') : t('sendTestEmail')}
          </button>
        </form>
        <StatusNotice status={testStatus} success={t('mailTestOk')} />
      </Card>

      <Card id="mail-templates" title={t('emailTemplates')} description={t('emailTemplatesSub')} className="st-card--list">
        <ul className="st-list">
          {[
            { id: 'forgot', label: t('forgotPasswordEmail'), sub: t('forgotPasswordEmailSub') },
            { id: 'welcome', label: t('welcomeEmail'), sub: t('welcomeEmailSub') },
          ].map(template => (
            <li key={template.id} className="st-list-row">
              <span className="st-list-icon" aria-hidden="true"><Mail size={17} /></span>
              <div className="st-list-main">
                <div className="st-list-title"><strong>{template.label}</strong></div>
                <span className="st-list-sub st-list-sub--wrap">
                  {template.sub} <code>{'{USERNAME}'}</code> {t('and')} <code>{'{PASSWORD}'}</code>.
                </span>
              </div>
              <div className="st-list-actions">
                <button type="button" className="btn-secondary btn-icon-label" onClick={() => setTemplateModal(template.id)}>
                  <Pencil size={14} /> {t('edit')}
                </button>
              </div>
            </li>
          ))}
        </ul>
        {templateStatus && <div className="st-card-pad"><StatusNotice status={templateStatus} success={t('saved')} /></div>}
      </Card>

      {templateModal === 'forgot' && (
        <TemplateEditorModal
          t={t}
          title={t('forgotPasswordEmail')}
          subjectKey="mail_tmpl_forgot_subject"
          bodyKey="mail_tmpl_forgot_body"
          subject={cfg.mail_tmpl_forgot_subject || defaultForgotSubject(t)}
          body={cfg.mail_tmpl_forgot_body || defaultForgotBody(t)}
          requiredTokens={['{USERNAME}', '{PASSWORD}']}
          availableTokens={['{USERNAME}', '{PASSWORD}']}
          onClose={() => setTemplateModal(null)}
          onSave={handleTemplateSave}
        />
      )}
      {templateModal === 'welcome' && (
        <TemplateEditorModal
          t={t}
          title={t('welcomeEmail')}
          subjectKey="mail_tmpl_welcome_subject"
          bodyKey="mail_tmpl_welcome_body"
          subject={cfg.mail_tmpl_welcome_subject || defaultWelcomeSubject(t)}
          body={cfg.mail_tmpl_welcome_body || defaultWelcomeBody(t)}
          requiredTokens={['{USERNAME}', '{PASSWORD}']}
          availableTokens={['{USERNAME}', '{PASSWORD}', '{APP_URL}']}
          onClose={() => setTemplateModal(null)}
          onSave={handleTemplateSave}
        />
      )}
    </SectionShell>
  );
}

/* ─── AI Text Recognition Section (Admin) ─────────────────────────────────── */
function AISection({ item }) {
  const { t, language } = useApp();
  const [formattedPrompt, setFormattedPrompt] = useState('');
  useEffect(() => {
    let cancelled = false;
    fetchFormattedPrompt(language).then(value => { if (!cancelled) setFormattedPrompt(value); }).catch(() => {});
    return () => { cancelled = true; };
  }, [language]);
  const providerPresets = [
    {
      id: 'openai',
      title: t('aiPresetOpenAI'),
      description: t('aiPresetOpenAISub'),
      baseUrl: 'https://api.openai.com/v1',
      model: 'gpt-4o-mini',
    },
    {
      id: 'ollama',
      title: t('aiPresetOllama'),
      description: t('aiPresetOllamaSub'),
      baseUrl: 'http://host.docker.internal:11434/v1',
      model: '',
    },
    {
      id: 'lmstudio',
      title: t('aiPresetLMStudio'),
      description: t('aiPresetLMStudioSub'),
      baseUrl: 'http://host.docker.internal:1234/v1',
      model: '',
    },
  ];
  const [cfg, setCfg] = useState({
    ai_enabled: 'false',
    ai_provider: 'openai_compatible',
    ai_base_url: 'http://host.docker.internal:11434/v1',
    ai_model: '',
    ai_chatgpt_model: '',
    ai_chatgpt_mode: 'formatted',
    ai_chatgpt_reasoning: 'low',
    ai_chatgpt_detail: 'original',
    ai_chatgpt_concurrency: '2',
    ai_api_key: '',
    ai_timeout: '600',
    ai_max_pages: '8',
    ai_max_output_tokens: '32768',
    ai_scan_temperature: '0.02',
    ai_cleanup_temperature: '0.05',
    ai_prompt_mode: 'default',
    ai_custom_prompt: '',
    ai_cleanup_enabled: 'false',
    ai_cleanup_custom_prompt: '',
  });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [models, setModels] = useState([]);
  const [modelsLoading, setModelsLoading] = useState(false);
  const [modelStatus, setModelStatus] = useState('');
  const [status, setStatus] = useState(null);

  useEffect(() => {
    fetchAISettings()
      .then(data => setCfg(prev => ({ ...prev, ...data })))
      .catch(e => setStatus('error:' + e.message))
      .finally(() => setLoading(false));
  }, []);

  const f = (key, value) => setCfg(prev => ({ ...prev, [key]: value }));

  const applyProviderPreset = (preset) => {
    setCfg(prev => ({
      ...prev,
      ai_provider: 'openai_compatible',
      ai_base_url: preset.baseUrl,
      ai_model: preset.model || prev.ai_model,
    }));
    setModels([]);
    setModelStatus('');
  };

  const loadModels = useCallback(async (nextCfg) => {
    if (!nextCfg.ai_base_url) {
      setModels([]);
      return;
    }
    setModelsLoading(true);
    setModelStatus('');
    try {
      const result = await fetchAIModels(nextCfg);
      setModels(result.models || []);
      setModelStatus((result.models || []).length ? 'loaded' : 'empty');
    } catch (e) {
      setModels([]);
      setModelStatus('error:' + e.message);
    } finally {
      setModelsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (loading || !cfg.ai_base_url || cfg.ai_provider === 'chatgpt_subscription') return;
    const timer = setTimeout(() => loadModels(cfg), 650);
    return () => clearTimeout(timer);
  }, [cfg.ai_base_url, cfg.ai_api_key, cfg.ai_provider, loading, loadModels]);

  const handleSave = async () => {
    setSaving(true); setStatus(null);
    try {
      await saveAISettings(cfg);
      setStatus('saved');
    } catch (e) { setStatus('error:' + e.message); }
    finally { setSaving(false); }
  };

  const handleTest = async () => {
    setTesting(true); setStatus(null);
    try {
      const result = await testAISettings(cfg);
      setStatus('test_ok:' + (result.response || 'OK'));
    } catch (e) { setStatus('error:' + e.message); }
    finally { setTesting(false); }
  };

  if (loading) return <SectionShell item={item}><LoadingBlock label={loadingLabel(t)} /></SectionShell>;

  const isChatGPT = cfg.ai_provider === 'chatgpt_subscription';
  const limitsFields = (
    <div className="st-form-grid st-form-grid--compact">
      <Field label={t('aiTimeout')} htmlFor="ai-timeout">
        <input id="ai-timeout" className="form-input" type="number" min="60" max="1800" value={cfg.ai_timeout} onChange={e => f('ai_timeout', e.target.value)} />
      </Field>
      <Field label={t('aiMaxPages')} htmlFor="ai-max-pages">
        <input id="ai-max-pages" className="form-input" type="number" min="1" max="30" value={cfg.ai_max_pages} onChange={e => f('ai_max_pages', e.target.value)} />
      </Field>
    </div>
  );

  return (
    <SectionShell item={item}>
      <div className="st-stack">
        <Card id="ai-status" title={t('aiEnable')} description={t('aiEnableSub')}
          actions={<Switch checked={cfg.ai_enabled === 'true'} label={t('aiEnable')} onChange={on => f('ai_enabled', on ? 'true' : 'false')} />}
        />

        <Card id="ai-connection" title={t('aiConnection')} description={t('aiConnectionSub')}>
          <Segmented
            label={t('aiProvider')}
            value={isChatGPT ? 'chatgpt_subscription' : 'openai_compatible'}
            onChange={value => f('ai_provider', value)}
            options={[
              { value: 'openai_compatible', label: t('chatgptOtherProvider') },
              { value: 'chatgpt_subscription', label: t('chatgptPlan') },
            ]}
          />

          {isChatGPT ? (
            <>
              <ChatGPTConnectionPanel model={cfg.ai_chatgpt_model} onModelChange={value => {
                setCfg(prev => ({ ...prev, ai_chatgpt_model: value, ai_chatgpt_reasoning: prev.ai_chatgpt_reasoning === 'none' && !supportsNoReasoning(value) ? 'low' : prev.ai_chatgpt_reasoning }));
              }} />
              <TranscriptionControls cfg={cfg} onChange={f} />
            </>
          ) : (
            <>
              <div className="ai-provider-grid" role="radiogroup" aria-label={t('aiProvider')}>
                {providerPresets.map(preset => (
                  <button
                    key={preset.id}
                    type="button"
                    role="radio"
                    aria-checked={cfg.ai_base_url === preset.baseUrl}
                    className={`ai-provider-card ${cfg.ai_base_url === preset.baseUrl ? 'active' : ''}`}
                    onClick={() => applyProviderPreset(preset)}
                  >
                    <span>{preset.title}</span>
                    <small>{preset.description}</small>
                  </button>
                ))}
              </div>

              <div className="st-form-grid">
                <Field label={t('aiBaseUrl')} htmlFor="ai-base-url" hint={t('aiBaseUrlHint')} span="full">
                  <input id="ai-base-url" className="form-input" value={cfg.ai_base_url} onChange={e => f('ai_base_url', e.target.value)} placeholder="https://api.openai.com/v1" />
                </Field>
                <Field label={t('aiModel')} htmlFor="ai-model" span="half"
                  hint={modelStatus === 'loaded' ? t('modelsLoaded').replace('{COUNT}', String(models.length)) : modelStatus === 'empty' ? t('noModelsFound') : undefined}>
                  <div className="ai-model-row">
                    {models.length > 0 ? (
                      <select id="ai-model" className="form-input" value={cfg.ai_model} onChange={e => f('ai_model', e.target.value)}>
                        {!cfg.ai_model && <option value="">{t('selectModel')}</option>}
                        {cfg.ai_model && !models.includes(cfg.ai_model) && <option value={cfg.ai_model}>{cfg.ai_model}</option>}
                        {models.map(model => <option key={model} value={model}>{model}</option>)}
                      </select>
                    ) : (
                      <input id="ai-model" className="form-input" value={cfg.ai_model} onChange={e => f('ai_model', e.target.value)} placeholder="gpt-4o-mini, llava, qwen2.5-vl" />
                    )}
                    <button type="button" className="btn-secondary ai-model-refresh" onClick={() => loadModels(cfg)} disabled={modelsLoading || !cfg.ai_base_url} title={t('refreshModels')} aria-label={t('refreshModels')}>
                      <RefreshCw size={15} className={modelsLoading ? 'spin-icon' : ''} />
                    </button>
                  </div>
                  {modelStatus?.startsWith('error:') && <Notice tone="error">{modelStatus.slice(6)}</Notice>}
                </Field>
                <Field label={t('aiApiKey')} htmlFor="ai-api-key" hint={t('aiApiKeyHint')} span="half">
                  <input id="ai-api-key" className="form-input" type="password" value={cfg.ai_api_key} onChange={e => f('ai_api_key', e.target.value)} autoComplete="new-password" placeholder={t('optional')} />
                </Field>
              </div>
            </>
          )}
        </Card>

        <Card id="ai-limits" title={t('aiLimits')} description={t('aiLimitsSub')}>
          {limitsFields}
        </Card>

        {!isChatGPT && (
          <Card id="ai-generation" title={t('aiGenerationSettings')} description={t('aiGenerationSettingsSub')}>
            <div className="st-form-grid st-form-grid--thirds">
              <Field label={t('aiMaxOutputTokens')} htmlFor="ai-max-tokens">
                <input id="ai-max-tokens" className="form-input" type="number" min="64" max="131072" step="64" value={cfg.ai_max_output_tokens} onChange={e => f('ai_max_output_tokens', e.target.value)} />
              </Field>
              <Field label={t('aiScanTemperature')} htmlFor="ai-scan-temp">
                <input id="ai-scan-temp" className="form-input" type="number" min="0" max="2" step="0.01" value={cfg.ai_scan_temperature} onChange={e => f('ai_scan_temperature', e.target.value)} />
              </Field>
              <Field label={t('aiCleanupTemperature')} htmlFor="ai-cleanup-temp">
                <input id="ai-cleanup-temp" className="form-input" type="number" min="0" max="2" step="0.01" value={cfg.ai_cleanup_temperature} onChange={e => f('ai_cleanup_temperature', e.target.value)} />
              </Field>
            </div>
            <p className="st-field-hint">{t('aiGenerationSettingsHint')}</p>
          </Card>
        )}

        <Card
          id="ai-prompt"
          title={t('aiPrompt')}
          description={t('aiPromptModeSub')}
          actions={(
            <Segmented
              size="sm"
              label={t('aiPrompt')}
              value={cfg.ai_prompt_mode === 'custom' ? 'custom' : 'default'}
              onChange={value => f('ai_prompt_mode', value)}
              options={[{ value: 'default', label: t('default') }, { value: 'custom', label: t('custom') }]}
            />
          )}
        >
          <Field
            label={cfg.ai_prompt_mode === 'custom' ? t('aiCustomPrompt') : t('aiDefaultPromptPreview')}
            htmlFor="ai-prompt-text"
            hint={cfg.ai_prompt_mode === 'custom' ? t('aiCustomPromptHint') : t('aiDefaultPromptHint').replace('{LANGUAGE}', language)}
          >
            <textarea
              id="ai-prompt-text"
              className="form-input form-textarea ai-prompt-textarea"
              value={cfg.ai_prompt_mode === 'custom' ? cfg.ai_custom_prompt : isChatGPT && cfg.ai_chatgpt_mode !== 'legacy' ? formattedPrompt : t('defaultOcrPrompt')}
              onChange={e => f('ai_custom_prompt', e.target.value)}
              readOnly={cfg.ai_prompt_mode !== 'custom'}
              rows={7}
            />
          </Field>
        </Card>

        {(!isChatGPT || cfg.ai_chatgpt_mode === 'legacy') && (
          <Card
            id="ai-cleanup"
            title={t('aiCleanupWorkflow')}
            description={t('aiCleanupWorkflowSub')}
            actions={<Switch checked={cfg.ai_cleanup_enabled === 'true'} label={t('aiCleanupWorkflow')} onChange={on => f('ai_cleanup_enabled', on ? 'true' : 'false')} />}
          >
            <Field
              label={t('aiCleanupPrompt')}
              htmlFor="ai-cleanup-text"
              hint={cfg.ai_cleanup_enabled === 'true' ? t('aiCleanupPromptHint') : t('aiCleanupDisabledHint')}
            >
              <textarea
                id="ai-cleanup-text"
                className="form-input form-textarea ai-prompt-textarea"
                value={cfg.ai_cleanup_enabled === 'true' ? cfg.ai_cleanup_custom_prompt : t('defaultAiCleanupPrompt')}
                onChange={e => f('ai_cleanup_custom_prompt', e.target.value)}
                placeholder={t('defaultAiCleanupPrompt')}
                readOnly={cfg.ai_cleanup_enabled !== 'true'}
                rows={7}
              />
            </Field>
          </Card>
        )}

        <div className="st-savebar">
          <div className="st-savebar-status">
            {status === 'saved' && <Notice tone="success">{t('saved')}</Notice>}
            {status?.startsWith('test_ok:') && <Notice tone="success">{t('aiTestOk')} {status.slice(8)}</Notice>}
            {status?.startsWith('error:') && <Notice tone="error">{status.slice(6)}</Notice>}
          </div>
          <button type="button" className="btn-secondary btn-icon-label" onClick={handleTest} disabled={testing || (isChatGPT ? !cfg.ai_chatgpt_model : (!cfg.ai_base_url || !cfg.ai_model))}>
            <Send size={15} /> {testing ? t('testing') : t('testConnection')}
          </button>
          <button type="button" className="btn-primary" onClick={handleSave} disabled={saving}>{saving ? t('saving') : t('saveSettings')}</button>
        </div>
      </div>

      <AITaskSettings />
    </SectionShell>
  );
}

/* ─── Security Section (Admin: 2FA status + single sign-on) ───────────────── */
function SecuritySection({ item }) {
  const { t } = useApp();
  const [users, setUsers]   = useState([]);
  const [loading, setLoading] = useState(true);
  const [resetting, setResetting] = useState(null);
  const [error, setError] = useState('');

  const load = () => {
    setLoading(true);
    fetch2FAStatus().then(setUsers).catch(e => setError(e.message)).finally(() => setLoading(false));
  };
  useEffect(() => { load(); }, []);

  const handleReset = async (uid, uname) => {
    if (!window.confirm(t('reset2FAConfirm').replace('{USERNAME}', uname))) return;
    setResetting(uid);
    setError('');
    try {
      await adminReset2FA(uid);
      load();
    } catch (e) { setError(e.message); }
    finally { setResetting(null); }
  };

  const enabledCount = users.filter(u => u.totp_enabled).length;

  return (
    <SectionShell item={item}>
      <Card
        id="security-2fa"
        icon={<Fingerprint size={18} />}
        title={t('twoFA')}
        description={t('twoFAAdminDesc')}
        className="st-card--list"
        actions={!loading && <Pill tone="neutral">{enabledCount}/{users.length}</Pill>}
      >
        <Notice tone="error">{error}</Notice>
        {loading ? <LoadingBlock label={loadingLabel(t)} /> : (
          <ul className="st-list">
            {users.map(u => (
              <li key={u.id} className="st-list-row">
                <span className="st-avatar" aria-hidden="true">{u.username[0].toUpperCase()}</span>
                <div className="st-list-main">
                  <div className="st-list-title">
                    <strong>{u.username}</strong>
                    <Pill tone={u.totp_enabled ? 'success' : 'neutral'} icon={u.totp_enabled ? <CheckCircle2 size={13} /> : <XCircle size={13} />}>
                      {u.totp_enabled ? t('twoFAActive') : t('twoFANotSet')}
                    </Pill>
                  </div>
                </div>
                <div className="st-list-actions">
                  {u.totp_enabled && (
                    <button type="button" className="btn-ghost-danger btn-icon-label" disabled={resetting === u.id}
                      onClick={() => handleReset(u.id, u.username)}>
                      <RotateCcw size={14} />{t('reset2FA')}
                    </button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>
      <OidcAdminSettings />
    </SectionShell>
  );
}

/* ─── GitHub Releases Section (Admin) ───────────────────────────────────── */
const releaseMarkdownComponents = {
  a: ({ node, ...props }) => <a {...props} target="_blank" rel="noreferrer noopener" />,
  img: () => null,
};

function AnnouncementsSection({ item }) {
  const { t, language } = useApp();
  const [releaseData, setReleaseData] = useState({ items: [] });
  const [loading, setLoading]         = useState(true);
  const [syncing, setSyncing]         = useState(false);
  const [error, setError]             = useState('');

  const load = () => {
    setLoading(true);
    setError('');
    return listReleases()
      .then(setReleaseData)
      .catch(e => setError(e.message || t('releaseLoadError')))
      .finally(() => setLoading(false));
  };
  useEffect(() => { load(); }, []);

  const formatDate = (iso) => {
    try { return new Date(iso).toLocaleDateString(getLanguageLocale(language), { year: 'numeric', month: 'short', day: 'numeric' }); } catch { return iso; }
  };

  const handleSync = async () => {
    setSyncing(true);
    setError('');
    try {
      await syncReleases();
      await load();
    } catch (e) {
      setError(e.message || t('releaseSyncError'));
    } finally {
      setSyncing(false);
    }
  };

  return (
    <SectionShell
      item={item}
      actions={(
        <button type="button" className="btn-secondary btn-icon-label" onClick={handleSync} disabled={syncing}>
          <RefreshCw size={15} className={syncing ? 'spin-icon' : ''} />
          {syncing ? t('syncingReleases') : t('syncReleases')}
        </button>
      )}
      meta={releaseData.last_sync_at && (
        <><Info size={14} aria-hidden="true" />{t('lastSynced')}: {formatDate(releaseData.last_sync_at)}</>
      )}
    >
      <Notice tone="error">{error || releaseData.last_sync_error}</Notice>

      {loading ? (
        <LoadingBlock label={loadingLabel(t)} />
      ) : !releaseData.items?.length ? (
        <Card><p className="st-empty">{t('noGithubReleases')}</p></Card>
      ) : (
        <div className="release-list">
          {releaseData.items.map((release, index) => (
            <details key={release.id} className="st-card release-card" open={index === 0}>
              <summary className="release-summary">
                <span className="st-list-icon" aria-hidden="true"><Github size={17} /></span>
                <span className="release-summary-copy">
                  <strong>{release.title || release.name || release.tag_name}</strong>
                  <small>{release.tag_name} · {formatDate(release.published_at || release.created_at)}</small>
                </span>
                {index === 0 && <Pill tone="ink">{t('releaseLatest')}</Pill>}
                {release.prerelease && <Pill tone="accent">{t('releasePrerelease')}</Pill>}
                <ChevronDown className="release-chevron" size={18} aria-hidden="true" />
              </summary>
              <div className="release-body">
                {release.body && (
                  <div className="release-markdown">
                    <ReactMarkdown skipHtml remarkPlugins={[remarkGfm]} components={releaseMarkdownComponents}>
                      {release.body}
                    </ReactMarkdown>
                  </div>
                )}
                {release.html_url && (
                  <a className="release-link" href={release.html_url} target="_blank" rel="noreferrer noopener">
                    <ExternalLink size={14} /> {t('openOnGitHub')}
                  </a>
                )}
              </div>
            </details>
          ))}
        </div>
      )}
    </SectionShell>
  );
}

/* ─── Recipes Section (Admin: PDF settings + bulk migration) ─────────────── */
function RecipesSection({ item }) {
  const { t } = useApp();
  const [cfg, setCfg]       = useState({ recipes_auto_convert_to_pdf: 'false' });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving]   = useState(false);
  const [status, setStatus]   = useState(null);
  const [job, setJob]         = useState(null);
  const [jobError, setJobError] = useState('');
  const [starting, setStarting] = useState(false);
  const pollRef = useRef(null);

  useEffect(() => {
    fetchRecipeSettings()
      .then(data => setCfg(prev => ({ ...prev, ...data })))
      .catch(e => setStatus('error:' + e.message))
      .finally(() => setLoading(false));
  }, []);

  // The only option here is a switch, so it saves as soon as it changes.
  const toggleAutoConvert = async (on) => {
    const previous = cfg;
    const next = { ...cfg, recipes_auto_convert_to_pdf: on ? 'true' : 'false' };
    setCfg(next);
    setSaving(true); setStatus(null);
    try {
      await saveRecipeSettings(next);
      setStatus('saved');
    } catch (e) {
      setCfg(previous);
      setStatus('error:' + e.message);
    } finally { setSaving(false); }
  };

  const loadJobStatus = useCallback(async () => {
    try {
      const result = await fetchPdfMigrationStatus();
      setJob(result.job || null);
    } catch (e) {
      setJobError(e.message || t('migrationStatusError'));
    }
  }, [t]);

  useEffect(() => { loadJobStatus(); }, [loadJobStatus]);

  useEffect(() => {
    if (job?.status !== 'running') {
      if (pollRef.current) { clearInterval(pollRef.current); pollRef.current = null; }
      return;
    }
    if (pollRef.current) return undefined;
    pollRef.current = setInterval(loadJobStatus, 2000);
    return () => {
      if (pollRef.current) { clearInterval(pollRef.current); pollRef.current = null; }
    };
  }, [job?.status, loadJobStatus]);

  const handleStartMigration = async () => {
    setStarting(true); setJobError('');
    try {
      const result = await startPdfMigration();
      setJob(result.job || result);
    } catch (e) {
      setJobError(e.message || t('migrationStartError'));
    } finally {
      setStarting(false);
    }
  };

  const handleCancelMigration = async () => {
    try {
      await cancelPdfMigration();
      await loadJobStatus();
    } catch (e) {
      setJobError(e.message || t('migrationCancelError'));
    }
  };

  const running = job?.status === 'running';
  let results = [];
  try { results = JSON.parse(job?.results_json || '[]'); } catch { /* ignore malformed results */ }

  if (loading) return <SectionShell item={item}><LoadingBlock label={loadingLabel(t)} /></SectionShell>;

  const percent = job?.total ? Math.round((job.processed / job.total) * 100) : 0;

  return (
    <SectionShell item={item}>
      <Card
        id="recipes-auto"
        title={t('autoConvertToPdf')}
        description={t('autoConvertToPdfSub')}
        actions={<Switch checked={cfg.recipes_auto_convert_to_pdf === 'true'} disabled={saving} label={t('autoConvertToPdf')} onChange={toggleAutoConvert} />}
      >
        {status ? <StatusNotice status={status} success={t('saved')} /> : null}
      </Card>

      <Card
        id="recipes-migrate"
        icon={<RotateCcw size={18} />}
        title={t('migratePdfTitle')}
        description={t('migratePdfSub')}
        actions={running ? (
          <button type="button" className="btn-secondary btn-icon-label" onClick={handleCancelMigration}>
            <XCircle size={15} /> {t('cancelMigration')}
          </button>
        ) : (
          <button type="button" className="btn-primary btn-icon-label" onClick={handleStartMigration} disabled={starting}>
            <RotateCcw size={15} className={starting ? 'spin-icon' : ''} />
            {starting ? t('startingMigration') : t('migratePdfButton')}
          </button>
        )}
      >
        <Notice tone="info" live={false}>{t('migratePdfCaveat')}</Notice>
        <Notice tone="error">{jobError}</Notice>

        {job && (
          <div className="st-inset migration-status">
            {running && (
              <>
                <div className="migration-progress-head">
                  <span>{t('migrationProgress')}: {job.processed}/{job.total}{job.current_recipe_title ? ` — ${job.current_recipe_title}` : ''}</span>
                  <strong>{percent}%</strong>
                </div>
                <div className="migration-progress-bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}>
                  <div className="migration-progress-fill" style={{ width: `${percent}%` }} />
                </div>
              </>
            )}
            {!running && job.status && job.status !== 'interrupted' && (
              <>
                <p className="migration-finished">{t('migrationFinished')}</p>
                <dl className="migration-stats">
                  <div><dt>{t('migrationConverted')}</dt><dd>{job.converted}</dd></div>
                  <div><dt>{t('migrationSkipped')}</dt><dd>{(job.skipped_up_to_date || 0) + (job.skipped_manual_pdf || 0)}</dd></div>
                  <div><dt>{t('migrationFailed')}</dt><dd className={job.failed ? 'is-bad' : ''}>{job.failed}</dd></div>
                </dl>
              </>
            )}
            {!running && job.status === 'interrupted' && (
              <Notice tone="error">{t('migrationInterrupted')}</Notice>
            )}
            {results.length > 0 && (
              <ul className="migration-results-list">
                {results.map((r, i) => (
                  <li key={`${r.recipe_id}-${i}`}>
                    <strong>{r.title || r.recipe_id}</strong> — {r.outcome === 'manual_pdf' ? t('migrationSkippedManualPdf') : (r.detail || t('migrationFailedGeneric'))}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </Card>
    </SectionShell>
  );
}

/* ─── Add User Modal ──────────────────────────────────────────────────────── */
function AddUserModal({ t, onClose, onAdded }) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [email, setEmail]       = useState('');
  const [isAdmin, setIsAdmin]   = useState(false);
  const [error, setError]       = useState('');
  const [saving, setSaving]     = useState(false);
  const [createdUser, setCreatedUser] = useState(null); // {id, username, email, password} after create

  const handleCreate = async (event) => {
    event?.preventDefault();
    if (!username || !password) return;
    setSaving(true); setError('');
    try {
      const result = await createUser({ username, password, email, is_admin: isAdmin });
      if (email.trim()) {
        // Show welcome mail prompt before closing
        setCreatedUser({ ...result, password });
      } else {
        onAdded();
      }
    } catch (e) { setError(e.message); setSaving(false); }
  };

  if (createdUser) {
    return (
      <WelcomeMailModal
        t={t}
        user={createdUser}
        onDone={onAdded}
      />
    );
  }

  return (
    <div className="modal-overlay modal-overlay--bottom-mobile" onClick={onClose}>
      <form className="settings-modal" role="dialog" aria-modal="true" aria-labelledby="add-user-title" onClick={e => e.stopPropagation()} onSubmit={handleCreate}>
        <div className="modal-header"><h3 id="add-user-title">{t('addUser')}</h3><button type="button" className="modal-close" onClick={onClose} aria-label={t('cancel')}><X size={20} /></button></div>
        <div className="modal-body">
          <div className="form-field"><label className="form-label" htmlFor="new-user-name">{t('username')}</label><input id="new-user-name" className="form-input" value={username} onChange={e => setUsername(e.target.value)} autoComplete="off" autoFocus /></div>
          <div className="form-field"><label className="form-label" htmlFor="new-user-pw">{t('password')}</label><input id="new-user-pw" className="form-input" type="password" value={password} onChange={e => setPassword(e.target.value)} autoComplete="new-password" /></div>
          <div className="form-field">
            <label className="form-label" htmlFor="new-user-email">{t('email')} <span className="form-label-optional">({t('optional')})</span></label>
            <input id="new-user-email" className="form-input" type="email" value={email} onChange={e => setEmail(e.target.value)} placeholder="user@example.com" />
          </div>
          <Row label={t('isAdmin')}>
            <Switch checked={isAdmin} onChange={setIsAdmin} label={t('isAdmin')} />
          </Row>
          {error && <Notice tone="error">{error}</Notice>}
        </div>
        <div className="modal-footer">
          <button type="button" className="btn-secondary" onClick={onClose}>{t('cancel')}</button>
          <button type="submit" className="btn-primary" disabled={saving || !username || !password}>{saving ? t('saving') : t('createUser')}</button>
        </div>
      </form>
    </div>
  );
}

/* ─── Welcome Mail Modal ──────────────────────────────────────────────────── */
function WelcomeMailModal({ t, user, onDone }) {
  const [sending, setSending] = useState(false);
  const [status, setStatus]   = useState(null); // 'ok' | 'error:...'

  const handleSend = async () => {
    setSending(true);
    try {
      await sendWelcomeMail(user.id, user.password);
      setStatus('ok');
    } catch (e) {
      setStatus('error:' + e.message);
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="modal-overlay modal-overlay--bottom-mobile">
      <div className="settings-modal" role="dialog" aria-modal="true" aria-labelledby="welcome-mail-title" onClick={e => e.stopPropagation()}>
        <div className="modal-header">
          <h3 id="welcome-mail-title">{t('userCreated')}</h3>
        </div>
        <div className="modal-body">
          <p className="modal-hint">
            {t('userCreatedMessage').replace('{USERNAME}', user.username)}
            {user.email && <> {t('sendWelcomeEmailPrompt').replace('{EMAIL}', user.email)}</>}
          </p>
          <StatusNotice status={status === 'ok' ? 'ok' : status} success={t('welcomeEmailSent')} />
        </div>
        <div className="modal-footer">
          {!status && <button type="button" className="btn-secondary" onClick={onDone}>{t('skip')}</button>}
          {!status && (
            <button type="button" className="btn-primary btn-icon-label" onClick={handleSend} disabled={sending}>
              <Mail size={15} />
              {sending ? t('sending') : t('sendWelcomeEmail')}
            </button>
          )}
          {status && <button type="button" className="btn-primary" onClick={onDone}>{t('done')}</button>}
        </div>
      </div>
    </div>
  );
}

/* ─── Edit Email Modal ────────────────────────────────────────────────────── */
function EditEmailModal({ t, targetUser, onClose, onSaved }) {
  const [email, setEmail]   = useState(targetUser.email || '');
  const [saving, setSaving] = useState(false);
  const [error, setError]   = useState('');

  const handleSave = async (event) => {
    event?.preventDefault();
    setSaving(true); setError('');
    try {
      await updateUserEmail(targetUser.id, email.trim());
      onSaved(targetUser.id, email.trim());
    } catch (e) { setError(e.message); setSaving(false); }
  };

  return (
    <div className="modal-overlay modal-overlay--bottom-mobile" onClick={onClose}>
      <form className="settings-modal" role="dialog" aria-modal="true" aria-labelledby="edit-email-title" onClick={e => e.stopPropagation()} onSubmit={handleSave}>
        <div className="modal-header">
          <h3 id="edit-email-title">{t('email')} — {targetUser.username}</h3>
          <button type="button" className="modal-close" onClick={onClose} aria-label={t('cancel')}><X size={20} /></button>
        </div>
        <div className="modal-body">
          <div className="form-field">
            <label className="form-label" htmlFor="edit-email-input">{t('emailAddress')} <span className="form-label-optional">({t('leaveBlankToRemove')})</span></label>
            <input id="edit-email-input" className="form-input" type="email" value={email} onChange={e => setEmail(e.target.value)} autoFocus placeholder="user@example.com" />
          </div>
          {error && <Notice tone="error">{error}</Notice>}
        </div>
        <div className="modal-footer">
          <button type="button" className="btn-secondary" onClick={onClose}>{t('cancel')}</button>
          <button type="submit" className="btn-primary" disabled={saving}>{saving ? t('saving') : t('saveEmail')}</button>
        </div>
      </form>
    </div>
  );
}

/* ─── Template Editor Modal ──────────────────────────────────────────────── */
function TemplateEditorModal({ t, title, subjectKey, bodyKey, subject, body, requiredTokens, availableTokens, onClose, onSave }) {
  const [subj, setSubj]     = useState(subject || '');
  const [bodyText, setBody] = useState(body || '');
  const [testTo, setTestTo] = useState('');
  const [testing, setTesting] = useState(false);
  const [testStatus, setTestStatus] = useState(null);
  const [error, setError]   = useState('');

  const validate = () => {
    for (const tok of requiredTokens) {
      if (!subj.includes(tok) && !bodyText.includes(tok)) {
        return t('requiredTokenMissing').replace('{TOKEN}', tok);
      }
    }
    return '';
  };

  const handleSave = () => {
    const err = validate();
    if (err) { setError(err); return; }
    onSave(subjectKey, bodyKey, subj, bodyText);
  };

  const handleTest = async () => {
    if (!testTo) return;
    setTesting(true); setTestStatus(null);
    try {
      await testMailTemplate(testTo, subj, bodyText);
      setTestStatus('ok');
    } catch (e) { setTestStatus('error:' + e.message); }
    finally { setTesting(false); }
  };

  const insertToken = (tok) => {
    setBody(prev => prev + tok);
  };

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="settings-modal settings-modal--wide" role="dialog" aria-modal="true" aria-labelledby="template-editor-title" onClick={e => e.stopPropagation()}>
        <div className="modal-header">
          <h3 id="template-editor-title">{title}</h3>
          <button type="button" className="modal-close" onClick={onClose} aria-label={t('cancel')}><X size={20} /></button>
        </div>
        <div className="modal-body">
          <div className="form-field">
            <label className="form-label" htmlFor="template-subject">{t('emailSubject')}</label>
            <input id="template-subject" className="form-input" value={subj} onChange={e => { setSubj(e.target.value); setError(''); }} placeholder={t('emailSubjectPlaceholder')} />
          </div>
          <div className="form-field">
            <label className="form-label" htmlFor="template-body">{t('emailBody')}</label>
            <textarea
              id="template-body"
              className="form-input form-textarea"
              value={bodyText}
              onChange={e => { setBody(e.target.value); setError(''); }}
              rows={10}
              placeholder={t('emailBodyPlaceholder')}
            />
          </div>
          <div className="template-tokens">
            <span className="template-tokens-label">{t('insertToken')}</span>
            {availableTokens.map(tok => (
              <button key={tok} className={`token-chip ${requiredTokens.includes(tok) ? 'token-chip--required' : ''}`} onClick={() => insertToken(tok)} type="button">
                {tok}
              </button>
            ))}
            <span className="template-tokens-hint">{t('requiredTokensHint')}</span>
          </div>
          {error && <Notice tone="error">{error}</Notice>}

          <div className="st-inset">
            <p className="st-field-hint">{t('templateTestHint')}</p>
            <div className="st-inline-form">
              <input className="form-input" value={testTo} onChange={e => setTestTo(e.target.value)} placeholder="test@example.com" type="email" aria-label={t('mailTestPlaceholder')} />
              <button type="button" className="btn-secondary btn-icon-label" onClick={handleTest} disabled={testing || !testTo}>
                <Send size={15} /> {testing ? t('sending') : t('sendTestEmail')}
              </button>
            </div>
            <StatusNotice status={testStatus} success={t('mailTestOk')} />
          </div>
        </div>
        <div className="modal-footer">
          <button type="button" className="btn-secondary" onClick={onClose}>{t('cancel')}</button>
          <button type="button" className="btn-primary" onClick={handleSave}>{t('saveTemplate')}</button>
        </div>
      </div>
    </div>
  );
}

/* ─── Reset Password Modal ────────────────────────────────────────────────── */
function ResetPasswordModal({ t, targetUser, onClose }) {
  const [newPw, setNewPw] = useState('');
  const [done, setDone]   = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError]   = useState('');

  const handleReset = async (event) => {
    event?.preventDefault();
    if (newPw.length < 4) { setError(t('passwordTooShort')); return; }
    setSaving(true); setError('');
    try { await adminResetPassword(targetUser.id, newPw); setDone(true); }
    catch (e) { setError(e.message); setSaving(false); }
  };

  return (
    <div className="modal-overlay modal-overlay--bottom-mobile" onClick={onClose}>
      <form className="settings-modal" role="dialog" aria-modal="true" aria-labelledby="reset-pw-title" onClick={e => e.stopPropagation()} onSubmit={handleReset}>
        <div className="modal-header"><h3 id="reset-pw-title">{t('resetPassword')}</h3><button type="button" className="modal-close" onClick={onClose} aria-label={t('cancel')}><X size={20} /></button></div>
        <div className="modal-body">
          {done ? <Notice tone="success">{t('passwordChanged')}</Notice> : (
            <><p className="modal-hint">{t('newUserPassword')}: <strong>{targetUser.username}</strong></p>
              <div className="form-field"><label className="form-label" htmlFor="reset-pw-input">{t('newPassword')}</label><input id="reset-pw-input" className="form-input" type="password" autoComplete="new-password" value={newPw} onChange={e => setNewPw(e.target.value)} autoFocus /></div>
              {error && <Notice tone="error">{error}</Notice>}</>
          )}
        </div>
        <div className="modal-footer">
          <button type="button" className={done ? 'btn-primary' : 'btn-secondary'} onClick={onClose}>{done ? t('done') : t('cancel')}</button>
          {!done && <button type="submit" className="btn-primary" disabled={saving || !newPw}>{saving ? t('saving') : t('savePassword')}</button>}
        </div>
      </form>
    </div>
  );
}

/* ─── Data Section ────────────────────────────────────────────────────────── */
function DataSection({ item }) {
  const { t } = useApp();
  const [exporting, setExporting] = useState(false);
  const [error, setError]         = useState('');

  const handleExport = async () => {
    setExporting(true); setError('');
    try { await exportLibrary(); }
    catch (e) { setError(e.message || 'Export failed'); }
    finally { setExporting(false); }
  };

  return (
    <SectionShell item={item}>
      <Card
        id="data-export"
        icon={<Download size={18} />}
        title={t('exportTitle')}
        description={t('exportDescription')}
        actions={(
          <button type="button" className="btn-primary btn-icon-label" onClick={handleExport} disabled={exporting}>
            <Download size={16} />
            {exporting ? t('exporting') : t('exportBtn')}
          </button>
        )}
      >
        {error ? <Notice tone="error">{error}</Notice> : null}
      </Card>
    </SectionShell>
  );
}
