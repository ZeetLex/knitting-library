/**
 * SettingsUI.jsx
 * Small layout primitives shared by every settings section, so cards, rows,
 * switches and notices look the same across the page and its sub-components.
 */
import React from 'react';
import { AlertCircle, CheckCircle2, Info } from 'lucide-react';

export function SectionHeader({ icon, title, description, meta, actions }) {
  return (
    <header className="st-section-head">
      {icon && <span className="st-section-icon" aria-hidden="true">{icon}</span>}
      <div className="st-section-copy">
        <h2 className="st-section-title">{title}</h2>
        {description && <p className="st-section-desc">{description}</p>}
        {meta && <p className="st-section-meta">{meta}</p>}
      </div>
      {actions && <div className="st-section-actions">{actions}</div>}
    </header>
  );
}

export function Card({ title, description, icon, actions, footer, children, className = '', id }) {
  const hasHead = title || actions;
  return (
    <section className={`st-card ${className}`} aria-labelledby={title && id ? `${id}-title` : undefined}>
      {hasHead && (
        <header className="st-card-head">
          <div className="st-card-titles">
            {icon && <span className="st-card-icon" aria-hidden="true">{icon}</span>}
            <div className="st-card-copy">
              {title && <h3 id={id ? `${id}-title` : undefined}>{title}</h3>}
              {description && <p>{description}</p>}
            </div>
          </div>
          {actions && <div className="st-card-actions">{actions}</div>}
        </header>
      )}
      {children !== undefined && children !== null && children !== false && (
        <div className="st-card-body">{children}</div>
      )}
      {footer && <footer className="st-card-foot">{footer}</footer>}
    </section>
  );
}

export function Row({ label, description, children, htmlFor, stacked = false }) {
  const LabelTag = htmlFor ? 'label' : 'span';
  return (
    <div className={`st-row ${stacked ? 'st-row--stacked' : ''}`}>
      <div className="st-row-text">
        <LabelTag className="st-row-label" htmlFor={htmlFor}>{label}</LabelTag>
        {description && <span className="st-row-desc">{description}</span>}
      </div>
      {children && <div className="st-row-control">{children}</div>}
    </div>
  );
}

export function Switch({ checked, onChange, disabled, label, describedBy, icon }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={Boolean(checked)}
      aria-label={label}
      aria-describedby={describedBy}
      className={`st-switch ${checked ? 'is-on' : ''}`}
      disabled={disabled}
      onClick={() => onChange(!checked)}
    >
      <span className="st-switch-knob">{icon}</span>
    </button>
  );
}

export function Segmented({ options, value, onChange, label, size = 'md', disabled }) {
  return (
    <div className={`st-segmented st-segmented--${size}`} role="radiogroup" aria-label={label}>
      {options.map(option => (
        <button
          key={option.value}
          type="button"
          role="radio"
          aria-checked={value === option.value}
          className={value === option.value ? 'is-active' : ''}
          disabled={disabled}
          onClick={() => onChange(option.value)}
        >
          {option.icon}
          <span>{option.label}</span>
        </button>
      ))}
    </div>
  );
}

export function Chips({ options, value, onChange, label }) {
  return (
    <div className="st-chips" role="radiogroup" aria-label={label}>
      {options.map(option => (
        <button
          key={option.value}
          type="button"
          role="radio"
          aria-checked={value === option.value}
          className={`st-chip ${value === option.value ? 'is-active' : ''}`}
          onClick={() => onChange(option.value)}
        >
          {option.prefix && <span className="st-chip-prefix">{option.prefix}</span>}
          <span>{option.label}</span>
        </button>
      ))}
    </div>
  );
}

const NOTICE_ICONS = { success: CheckCircle2, error: AlertCircle, info: Info };

export function Notice({ tone = 'info', children, live = true }) {
  if (!children) return null;
  const Icon = NOTICE_ICONS[tone] || Info;
  const role = !live ? undefined : tone === 'error' ? 'alert' : 'status';
  return (
    <p className={`st-notice st-notice--${tone}`} role={role}>
      <Icon size={16} aria-hidden="true" />
      <span>{children}</span>
    </p>
  );
}

/** Renders a "status string" convention used across sections: 'error:<msg>' or a success message. */
export function StatusNotice({ status, success }) {
  if (!status) return null;
  if (status.startsWith('error:')) return <Notice tone="error">{status.slice(6)}</Notice>;
  return <Notice tone="success">{success ?? status}</Notice>;
}

export function Pill({ tone = 'neutral', children, icon }) {
  return <span className={`st-pill st-pill--${tone}`}>{icon}{children}</span>;
}

export function Field({ label, htmlFor, hint, children, span, optional }) {
  return (
    <div className={`form-field st-field ${span ? `st-field--span-${span}` : ''}`}>
      {label && (
        <label className="form-label" htmlFor={htmlFor}>
          {label}{optional && <span className="form-label-optional"> ({optional})</span>}
        </label>
      )}
      {children}
      {hint && <p className="st-field-hint">{hint}</p>}
    </div>
  );
}

export function LoadingBlock({ label }) {
  return (
    <div className="st-loading" role="status">
      <span className="st-spinner" aria-hidden="true" />
      <span>{label}</span>
    </div>
  );
}
