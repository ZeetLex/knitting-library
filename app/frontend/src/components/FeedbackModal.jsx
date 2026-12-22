/**
 * FeedbackModal
 *
 * Two modes:
 *  1. "submit" — shown after finishing a project. User rates 3 dimensions
 *     and can add notes before submitting.
 *  2. "view" — shown when clicking a finished session. Read-only display
 *     of all feedback left for that session (one entry per user).
 */
import React, { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { X, Star, CheckCircle, MessageCircleHeart } from 'lucide-react';
import { useApp } from '../utils/AppContext';
import { saveFeedback } from '../utils/api';
import './FeedbackModal.css';

const ratingsScale = [1, 2, 3, 4, 5, 6];

function RatingRow({ label, sublabel, value, onChange, readOnly }) {
  const name = useId();
  return (
    <div className="fb-rating-row">
      <div className="fb-rating-label-wrap">
        <span className="fb-rating-label">{label}</span>
        {sublabel && <span className="fb-rating-sub">{sublabel}</span>}
      </div>
      <div className="fb-stars" role={readOnly ? 'img' : 'radiogroup'}
        aria-label={readOnly ? `${label} ${value}/${ratingsScale.length}` : label}>
        {ratingsScale.map(n => {
          const icon = <Star size={20} fill={n <= value ? 'currentColor' : 'none'} aria-hidden="true" />;
          const className = `fb-star${n <= value ? ' fb-star--on' : ''}`;
          return readOnly ? <span className={className} key={n}>{icon}</span> : (
            <label className={className} key={n}>
              <input type="radio" name={name} value={n} checked={value === n}
                aria-label={String(n)} onChange={() => onChange(n)} />
              {icon}
            </label>
          );
        })}
      </div>
    </div>
  );
}

/* ── Submit mode ─────────────────────────────────────────────────────────── */
function SubmitFeedback({ onSubmit, onSkip, loading, error }) {
  const { t } = useApp();
  const notesId = useId();
  const [ratings, setRatings] = useState({ recipe: 0, difficulty: 0, result: 0 });
  const [notes, setNotes]     = useState('');

  const set = (key, val) => setRatings(r => ({ ...r, [key]: val }));
  const valid = ratings.recipe > 0 && ratings.difficulty > 0 && ratings.result > 0;

  return (
    <form className="fb-body" onSubmit={event => {
      event.preventDefault();
      if (valid && !loading) onSubmit({ ...ratings, notes });
    }}>
      <p className="fb-intro">{t('feedbackIntro')}</p>

      <fieldset className="fb-ratings" disabled={loading}>
        <RatingRow
          label={t('feedbackRateRecipe')}
          sublabel={t('feedbackRateRecipeSub')}
          value={ratings.recipe}
          onChange={v => set('recipe', v)}
        />
        <RatingRow
          label={t('feedbackRateDifficulty')}
          sublabel={t('feedbackRateDifficultySub')}
          value={ratings.difficulty}
          onChange={v => set('difficulty', v)}
        />
        <RatingRow
          label={t('feedbackRateResult')}
          sublabel={t('feedbackRateResultSub')}
          value={ratings.result}
          onChange={v => set('result', v)}
        />
      </fieldset>

      <div className="fb-notes-wrap">
        <label className="fb-notes-label" htmlFor={notesId}>{t('feedbackNotes')}</label>
        <textarea
          id={notesId}
          className="fb-notes"
          rows={4}
          placeholder={t('feedbackNotesPlaceholder')}
          value={notes}
          disabled={loading}
          onChange={e => setNotes(e.target.value)}
        />
      </div>

      {error && <p className="fb-error" role="alert">{error}</p>}
      <div className="fb-actions">
        <button type="button" className="fb-btn fb-btn--skip" onClick={onSkip} disabled={loading}>
          {t('feedbackSkip')}
        </button>
        <button
          className="fb-btn fb-btn--submit"
          type="submit"
          disabled={!valid || loading}
        >
          <CheckCircle size={16} />
          {t(loading ? 'saving' : 'feedbackSubmit')}
        </button>
      </div>
    </form>
  );
}

/* ── Score badge helper ────────────────────────────────────────────────────── */
function ScoreBadge({ r, d, res }) {
  const avg = ((r + d + res) / 3).toFixed(1);
  return <span className="fb-score-badge">{avg}/6</span>;
}

/* ── View mode ───────────────────────────────────────────────────────────── */
function ViewFeedback({ feedbackList }) {
  const { t } = useApp();
  if (!feedbackList || feedbackList.length === 0) {
    return <div className="fb-empty">
      <span className="fb-empty-icon" aria-hidden="true"><MessageCircleHeart size={26} /></span>
      <p>{t('feedbackNone')}</p>
    </div>;
  }
  return (
    <div className="fb-view-list">
      {feedbackList.map(fb => (
        <div key={fb.id} className="fb-view-entry">
          <div className="fb-view-header">
            <span className="fb-view-user">@{fb.username}</span>
            <ScoreBadge r={fb.rating_recipe} d={fb.rating_difficulty} res={fb.rating_result} />
          </div>
          <div className="fb-ratings fb-ratings--readonly">
            <RatingRow label={t('feedbackRateRecipe')}     value={fb.rating_recipe}     readOnly />
            <RatingRow label={t('feedbackRateDifficulty')} value={fb.rating_difficulty} readOnly />
            <RatingRow label={t('feedbackRateResult')}     value={fb.rating_result}     readOnly />
          </div>
          {fb.notes && (
            <div className="fb-view-notes">
              <span className="fb-view-notes-label">{t('feedbackNotes')}</span>
              <p className="fb-view-notes-text">{fb.notes}</p>
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

/* ── Main export ─────────────────────────────────────────────────────────── */
export default function FeedbackModal({ mode, feedbackList, recipeId, sessionId, onSaved, onClose }) {
  const { t } = useApp();
  const dialogRef = useRef(null);
  const titleRef = useRef(null);
  const titleId = useId();
  const saving = useRef(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    const dialog = dialogRef.current;
    dialog.showModal();
    // Start on the title so the close button is not highlighted on open.
    titleRef.current?.focus();
    return () => { dialog.close(); };
  }, []);

  const submit = async ({ recipe, difficulty, result, notes }) => {
    if (saving.current) return;
    saving.current = true;
    setLoading(true);
    setError('');
    try {
      const updatedRecipe = await saveFeedback(recipeId, {
        session_id: sessionId,
        rating_recipe: recipe,
        rating_difficulty: difficulty,
        rating_result: result,
        notes,
      });
      onSaved?.(updatedRecipe);
      onClose();
    } catch {
      setError(t('feedbackSaveError'));
    } finally {
      saving.current = false;
      setLoading(false);
    }
  };

  const modal = (
    <dialog className="fb-modal" ref={dialogRef} aria-labelledby={titleId}
      onCancel={event => {
        event.preventDefault();
        if (!saving.current) onClose();
      }}
      onClick={event => { if (event.target === event.currentTarget && !saving.current) onClose(); }}
    >
      <div className="fb-modal-header">
        <h2 className="fb-modal-title" id={titleId} ref={titleRef} tabIndex={-1}>
          {mode === 'submit' ? t('feedbackTitle') : t('feedbackViewTitle')}
        </h2>
        <button className="fb-close" onClick={onClose} disabled={loading} aria-label={t('close')}>
          <X size={20} aria-hidden="true" />
        </button>
      </div>
      {mode === 'submit'
        ? <SubmitFeedback onSubmit={submit} onSkip={onClose} loading={loading} error={error} />
        : <ViewFeedback feedbackList={feedbackList} />
      }
    </dialog>
  );

  return createPortal(modal, document.body);
}
