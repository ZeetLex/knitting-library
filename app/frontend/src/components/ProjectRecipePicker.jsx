import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { BookOpen, Check, Search, Upload, X } from 'lucide-react';
import { useApp } from '../utils/AppContext';
import { fetchRecipes } from '../utils/api';
import UploadModal from './UploadModal';
import './ProjectRecipePicker.css';

export default function ProjectRecipePicker({ recipeId, onSelect, onClose }) {
  const { t } = useApp();
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [result, setResult] = useState({ recipes: [], pages: 1 });
  const [chosen, setChosen] = useState(null);
  const [uploading, setUploading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const modalRef = useRef(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    const timer = setTimeout(() => fetchRecipes({ search, page, per_page: 30 }).then(data => {
      if (!cancelled) { setResult(data); setError(''); }
    }).catch(e => { if (!cancelled) setError(e.message); }).finally(() => { if (!cancelled) setLoading(false); }), 180);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [search, page, retry]);
  useEffect(() => {
    if (uploading) return undefined;
    const previousFocus = document.activeElement;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    modalRef.current?.querySelector('input')?.focus();
    const keydown = event => {
      if (event.key === 'Escape') { event.preventDefault(); onCloseRef.current(); }
      if (event.key !== 'Tab') return;
      const controls = [...(modalRef.current?.querySelectorAll('button:not(:disabled),input:not(:disabled)') || [])];
      const first = controls[0], last = controls[controls.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
      if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
    };
    document.addEventListener('keydown', keydown);
    return () => { document.body.style.overflow = previousOverflow; document.removeEventListener('keydown', keydown); previousFocus?.focus?.(); };
  }, [uploading]);
  const attach = async recipe => {
    setBusy(true); setError('');
    try { await onSelect(recipe); onClose(); }
    catch (e) { setError(e.message); }
    finally { setBusy(false); }
  };
  if (uploading) return createPortal(<UploadModal onClose={() => setUploading(false)} onSuccess={recipe => {
    setUploading(false); setChosen(recipe); attach(recipe);
  }} />, document.body);
  return createPortal(<div className="project-picker-overlay" onClick={event => { if (event.target === event.currentTarget && !busy) onClose(); }}>
    <section className="project-picker" ref={modalRef} role="dialog" aria-modal="true" aria-labelledby="project-picker-title">
      <header><h2 id="project-picker-title">{t('projectAttachRecipe')}</h2><button disabled={busy} onClick={onClose} aria-label={t('cancel')}><X size={20} /></button></header>
      <div className="project-picker-search"><Search size={18} /><input type="search" aria-label={t('search')} placeholder={`${t('search')}…`} value={search} onChange={e => { setSearch(e.target.value); setPage(1); }} /></div>
      <button className="project-picker-upload" disabled={busy} onClick={() => setUploading(true)}><Upload size={18} />{t('projectUploadRecipe')}</button>
      {error && <p className="project-picker-error" role="alert">{error} <button onClick={() => setRetry(value => value + 1)}>{t('projectRetry')}</button></p>}
      <div className="project-picker-results" aria-busy={loading}>
        {loading ? <p role="status">{t('loading')}</p> : result.recipes.map(recipe => <button disabled={busy} key={recipe.id} className="project-picker-recipe" aria-pressed={chosen?.id === recipe.id} onClick={() => setChosen(recipe)}>
          <BookOpen size={18} /><span>{recipe.title}</span>{(chosen?.id === recipe.id || (!chosen && recipeId === recipe.id)) && <Check size={18} />}
        </button>)}
        {!loading && !result.recipes.length && !error && <p>{t('projectPickerEmpty')}</p>}
      </div>
      {result.pages > 1 && <div className="project-picker-pagination"><button disabled={page <= 1 || busy} aria-label={t('projectPreviousPage')} onClick={() => setPage(value => value - 1)}>←</button><span>{page} / {result.pages}</span><button disabled={page >= result.pages || busy} aria-label={t('projectNextPage')} onClick={() => setPage(value => value + 1)}>→</button></div>}
      <footer>
        {recipeId && <button disabled={busy} onClick={() => attach(null)}>{t('projectDetachRecipe')}</button>}
        <button disabled={busy} onClick={onClose}>{t('cancel')}</button>
        <button className="project-picker-confirm" disabled={!chosen || busy} onClick={() => attach(chosen)}>{t('projectAttachRecipe')}</button>
      </footer>
    </section>
  </div>, document.body);
}
