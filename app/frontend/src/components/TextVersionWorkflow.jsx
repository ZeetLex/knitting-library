import React, { useEffect, useRef, useState } from 'react';
import { Sparkles, FileText, Check, Circle, Loader2, Pencil, Trash2, X, Save } from 'lucide-react';
import RecipeReader, { RecipeTextEditor } from './RecipeReader';
import { fetchReviewSession, fetchWorkQueue, createTextVersionJob, saveTextVersion, deleteTextVersion, cancelAIJob } from '../utils/api';
import { LiveIndicator } from '../guided/BuildProgress';
import { projectDate } from '../utils/projectTime.mjs';
import '../guided/GuidedPanel.css';
import './TextVersionWorkflow.css';

const ACTIVE = ['queued', 'running', 'awaiting_approval', 'blocked_auth', 'blocked_usage', 'interrupted'];

// Do not turn page counts into a misleading overall percentage: cleanup can be
// interleaved with scanning and not every provider runs the same stages.
export function ocrProgress(job) {
  const stage = job?.progress_stage || '';
  const match = stage.match(/_(\d+)_of_(\d+)$/);
  const cleanup = stage.includes('cleanup');
  return {
    step: job?.status === 'queued' ? -1 : stage === 'loading' ? 0 : stage === 'ready_to_review' ? 3 : cleanup ? 2 : 1,
    current: cleanup && match ? Number(match[1]) : Number(job?.completed_pages ?? job?.pages_sent ?? 0),
    total: Number(job?.total_pages || match?.[2] || 0),
    cleanup,
  };
}

function AIDialog({ t, version, busy, error, onDelete, onClose }) {
  const dialog = useRef(null);
  const [confirm, setConfirm] = useState(false);
  useEffect(() => { dialog.current.showModal(); }, []);
  const audit = version?.generation_audit;
  const rawProvider = audit?.provider || version?.provider;
  const provider = rawProvider === 'drops' ? 'DROPS Design' : rawProvider === 'openai_compatible' ? t('aiProviderOpenAICompatible') : ['manual', 'reviewed_ai_scan'].includes(rawProvider) ? '' : rawProvider;
  return <dialog ref={dialog} className="ocr-dialog" aria-labelledby="ocr-ai-title" onCancel={e => { e.preventDefault(); if (!busy) onClose(); }}
    onClick={e => { if (e.target === e.currentTarget && !busy) onClose(); }}>
    <div className="ocr-dialog-head"><h2 id="ocr-ai-title">{version?.provider === 'drops' ? <FileText size={22} /> : <Sparkles size={22} />}{t(version?.provider === 'drops' ? 'textVersion' : 'ocrAIDetails')}</h2><button className="btn-secondary" aria-label={t('close')} disabled={busy} onClick={onClose}><X size={20} /></button></div>
    <p>{t('ocrDetailsHint')}</p>
    <dl className="ocr-details">
      {(audit?.model || version.model) && <><dt>{t('ocrModel')}</dt><dd>{audit?.model || version.model}</dd></>}
      {provider && <><dt>{t('ocrProvider')}</dt><dd>{provider}</dd></>}
      {audit && <><dt>{t('aiPagesShort')}</dt><dd>{audit.pages_processed ?? '—'}</dd><dt>{t('generationTime')}</dt><dd>{Math.round(audit.duration_seconds || 0)} s</dd><dt>{t('generationProviderTokens')}</dt><dd>{audit.provider_total_tokens ?? '—'}</dd><dt>{t('generationEstimatedInput')}</dt><dd>{audit.estimated_input_tokens ?? '—'}</dd></>}
      {audit?.workflow && <><dt>{t('generationWorkflow')}</dt><dd>{audit.workflow}</dd></>}
      {audit?.output_words != null && <><dt>{t('generationOutputWords')}</dt><dd>{audit.output_words}</dd></>}
    </dl>
    {audit?.token_report_note && <p>{audit.token_report_note}</p>}
    {audit?.warnings?.map((warning, i) => <p key={i}>{warning}</p>)}
    <div className="ocr-delete"><h3>{t('ocrDeleteTitle')}</h3><p>{t('ocrDeleteHint')}</p>
      {confirm ? <><p className="ocr-warning">{t('ocrDeleteConfirm')}</p><div className="ocr-actions"><button className="btn-secondary" disabled={busy} onClick={() => setConfirm(false)}>{t('cancel')}</button><button className="btn-primary ocr-danger" disabled={busy} onClick={onDelete}><Trash2 size={16} />{busy ? t('loading') : t('ocrDeleteTitle')}</button></div></>
        : <button className="btn-secondary" onClick={() => setConfirm(true)}><Trash2 size={16} />{t('ocrDeleteTitle')}</button>}
    </div>
    {error && <p role="alert" className="status-error">{error}</p>}
  </dialog>;
}

export default function TextVersionWorkflow({ t, recipeId, language, aiEnabled, textVersion, setTextVersion, loading, readingToolbar,
  session, setSession, renderReview, renderLegacy, onTextJobQueued, panelRef, onPanelScroll }) {
  const [job, setJob] = useState(null);
  const [checked, setChecked] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const [showAI, setShowAI] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [lastOkAt, setLastOkAt] = useState(0);
  const [failures, setFailures] = useState(0);
  const [now, setNow] = useState(Date.now());
  const [refresh, setRefresh] = useState(0);
  const [justFinished, setJustFinished] = useState(false);
  const hadReview = useRef(false);
  const sessionRef = useRef(session);
  sessionRef.current = session;
  const hasText = !!textVersion?.exists && !!textVersion?.content_markdown;
  useEffect(() => {
    if (hadReview.current && !session?.exists && hasText) setJustFinished(true);
    hadReview.current = !!session?.exists;
  }, [session?.exists, hasText]);
  useEffect(() => { setDraft(textVersion?.content_markdown || ''); }, [textVersion?.content_markdown]);
  useEffect(() => {
    let alive = true;
    let ticking = false;
    let timer;
    const tick = async () => {
      if (ticking || !alive) return;
      ticking = true;
      let delay = 3000;
      try {
        const review = await fetchReviewSession(recipeId);
        const queue = await fetchWorkQueue();
        if (!alive) return;
        if (review.exists && review.id !== sessionRef.current?.id) setSession(review);
        if (!review.exists && sessionRef.current?.exists) setSession({ exists: false, id: sessionRef.current.id });
        const currentJob = queue.ai_jobs?.find(item => item.recipe_id === recipeId && !item.dismissed && item.status !== 'finished') || null;
        setJob(currentJob);
        delay = ACTIVE.includes(currentJob?.status) ? 3000 : hasText ? 30000 : 15000;
        setLastOkAt(Date.now()); setFailures(0); setChecked(true);
      } catch (e) { if (alive) { setFailures(n => n + 1); setChecked(true); } }
      ticking = false;
      if (alive) timer = setTimeout(tick, document.hidden ? Math.max(15000, delay) : delay);
    };
    tick();
    const wake = () => { clearTimeout(timer); timer = setTimeout(tick, 0); };
    window.addEventListener('pageshow', wake);
    document.addEventListener('visibilitychange', wake);
    return () => { alive = false; clearTimeout(timer); window.removeEventListener('pageshow', wake); document.removeEventListener('visibilitychange', wake); };
  }, [recipeId, refresh, setSession, hasText]);
  useEffect(() => { const timer = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(timer); }, []);

  const generate = async () => {
    setBusy(true); setError('');
    try { const result = await createTextVersionJob(recipeId, language); setJob(result.job); setStopping(false); onTextJobQueued?.(); setRefresh(n => n + 1); }
    catch (e) { setError(e.message); } finally { setBusy(false); }
  };
  const stop = async () => {
    setBusy(true); setError('');
    try { await cancelAIJob(job.id); setStopping(false); setRefresh(n => n + 1); onTextJobQueued?.(); }
    catch (e) { setError(e.message); } finally { setBusy(false); }
  };
  const save = async () => {
    setBusy(true); setError('');
    try { setTextVersion(await saveTextVersion(recipeId, draft, language, textVersion.format_version)); setEditing(false); }
    catch (e) { setError(e.message); } finally { setBusy(false); }
  };
  const reset = async () => {
    setBusy(true); setError('');
    try { await deleteTextVersion(recipeId); setTextVersion({ exists: false }); setSession({ exists: false }); setJob(null); setShowAI(false); setEditing(false); setJustFinished(false); setDraft(''); setRefresh(n => n + 1); onTextJobQueued?.(); }
    catch (e) { setError(e.message); } finally { setBusy(false); }
  };

  if (session?.exists) return renderReview();
  const active = ACTIVE.includes(job?.status);
  const progress = ocrProgress(job);
  const started = job?.started_at || job?.created_at;
  const elapsed = started ? Math.max(0, Math.floor((now - projectDate(started).getTime()) / 1000)) : 0;
  const stages = ['ocrPrepare', 'ocrReadPages', 'ocrCleanup', 'ocrPrepareReview'];
  return <div className="text-version-panel ocr-panel" data-recipe-scroll ref={panelRef} onScroll={onPanelScroll} data-recipe-editor-scope>
    {readingToolbar}
    <div className="ocr-inner">
      {(loading || (!checked && !hasText)) ? <div className="gp-card ocr-loading"><Loader2 className="gp-spin" /><p>{t('loading')}</p></div> : <>
      {error && !showAI && <p role="alert" className="status-error">{error}</p>}
      {failures > 0 && <div role="status" className="ocr-notice"><p>{t('ocrConnectionError')}</p><button className="btn-secondary" onClick={() => setRefresh(n => n + 1)}>{t('ocrRetry')}</button></div>}
      {hasText ? <>
        {justFinished && <p role="status" className="ocr-notice"><Check size={18} />{t('textVersionReadyHint')}</p>}
        <div className="ocr-reader-head"><h2>{t('textVersion')}</h2><div className="ocr-actions"><button className="btn-secondary" onClick={() => { setShowAI(true); setError(''); }}>{textVersion.provider === 'drops' ? <FileText size={16} /> : <Sparkles size={16} />}{textVersion.provider === 'drops' ? 'DROPS' : 'AI'}</button>{!editing && <button className="btn-secondary" onClick={() => setEditing(true)}><Pencil size={16} />{t('edit')}</button>}</div></div>
        {editing ? <><RecipeTextEditor initialPreview={false} className="text-version-editor" value={draft} onChange={setDraft} navigationKey={recipeId} dirty={draft !== textVersion.content_markdown} /><div className="ocr-actions"><button className="btn-secondary" disabled={busy} onClick={() => { setDraft(textVersion.content_markdown); setEditing(false); }}>{t('cancel')}</button><button className="btn-primary" disabled={busy} onClick={save}><Save size={16} />{busy ? t('saving') : t('saveChanges')}</button></div></>
          : <RecipeReader content={textVersion.content_markdown} formatVersion={textVersion.format_version} legacyView={renderLegacy?.()} outdated={textVersion.is_outdated} documentControls={<><p>{t('textVersionReadyHint')}</p>{textVersion.is_outdated && <p className="text-version-warning">{t('textVersionOutdated')}</p>}<div className="recipe-reader-document-actions"><button className="btn-secondary" onClick={() => setEditing(true)}><Pencil size={16} />{t('edit')}</button></div></>} />}
      </> : active ? <section className="gp-card ocr-progress" aria-labelledby="ocr-progress-title">
        <div className="ocr-reader-head"><h2 id="ocr-progress-title">{t('ocrWorkingTitle')}</h2>{lastOkAt > 0 && <LiveIndicator lastOkAt={lastOkAt} failures={failures} />}</div>
        {['queued', 'running'].includes(job.status) ? <>
          <div className="ocr-indeterminate" role="progressbar" aria-label={t('ocrWorkingTitle')}><span /></div>
          <div className="ocr-progress-summary"><strong>{t(job.status === 'queued' ? 'aiJob_queued' : stages[progress.step] || 'ocrPrepare')}</strong><span>{t('ocrElapsed')}: {Math.floor(elapsed / 60)}:{String(elapsed % 60).padStart(2, '0')}</span></div>
          {progress.total > 0 && <p>{t(progress.cleanup ? 'ocrCleaningPage' : 'ocrPagesRead').replace('{current}', progress.current).replace('{total}', progress.total)}</p>}
          <ol className="ocr-stages">{stages.map((stage, index) => <li key={stage} className={index === progress.step ? 'is-current' : ''}>{index < progress.step ? <Check size={22} /> : index === progress.step ? <Loader2 className="gp-spin" size={22} /> : <Circle size={18} />}<span>{t(stage)}{index === 2 && <small>{t('ocrWhenConfigured')}</small>}</span></li>)}</ol>
          <p>{t('ocrBackgroundHint')}</p>
          {stopping ? <div className="ocr-notice"><p>{t('ocrStopConfirm')}</p><div className="ocr-actions"><button className="btn-secondary" disabled={busy} onClick={() => setStopping(false)}>{t('cancel')}</button><button className="btn-primary" disabled={busy} onClick={stop}>{t('ocrStop')}</button></div></div> : <button className="btn-secondary" disabled={busy} onClick={() => setStopping(true)}>{t('ocrStop')}</button>}
        </> : <><h3>{t(`aiJob_${job.status}`)}</h3><p>{t('chatgptApprovalHint')}</p><p>{t('ocrQueueActionsHint')}</p>{job.error && <p className="ocr-warning">{job.error}</p>}</>}
      </section> : <section className="gp-card ocr-intro" aria-labelledby="ocr-intro-title">
        <span className="ocr-hero-icon"><FileText size={32} /></span><h2 id="ocr-intro-title">{t('ocrIntroTitle')}</h2><p className="ocr-lead">{t('ocrIntroDescription')}</p>
        <ol className="ocr-benefits">{['ocrIntroRead', 'ocrIntroReview', 'ocrIntroSave'].map((key, index) => <li key={key}><span>{index + 1}</span><p>{t(key)}</p></li>)}</ol>
        {job?.status === 'failed' && <div role="alert" className="ocr-notice"><strong>{t('aiJob_failed')}</strong><p>{job.error || t('textVersionGenerateError')}</p></div>}
        {job?.status === 'cancelled' && <p>{t('aiJob_cancelled')}</p>}
        {aiEnabled ? <button className="btn-primary ocr-start" disabled={busy || failures > 0} onClick={generate}><Sparkles size={20} />{busy ? t('loading') : t(textVersion?.requires_owner_approval ? 'chatgptRequestOcr' : 'createTextVersion')}</button> : <p className="ocr-notice">{t('ocrEnableAI')}</p>}
        <p className="ocr-footnote">{t('ocrAccuracyHint')}</p>
      </section>}
      </>}
    </div>
    {showAI && <AIDialog t={t} version={textVersion} busy={busy} error={error} onDelete={reset} onClose={() => setShowAI(false)} />}
  </div>;
}

