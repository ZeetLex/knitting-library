import React, { useEffect, useRef, useState } from 'react';
import { Link, Check, Circle, Loader2, ExternalLink, FileText } from 'lucide-react';
import { createDropsImport, latestDropsImport, fetchDropsImport, cancelDropsImport, getImportQueue } from '../utils/api';
import './DropsImportPanel.css';

const STAGES = ['page', 'print', 'pictures', 'pdf', 'preview', 'ready'];
const ERRORS = { unsafe_resource: 'invalid_pattern', invalid_response: 'invalid_pattern', invalid_image: 'invalid_pattern', renderer_failed: 'renderer', renderer_unavailable: 'renderer', rate_limited: 'blocked', request_failed: 'unavailable' };
export default function DropsImportPanel({ t, onReady, onFiles }) {
  const [url, setUrl] = useState('');
  const [job, setJob] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [checking, setChecking] = useState(true);
  const announced = useRef(null);
  const readyCallback = useRef(onReady);
  readyCallback.current = onReady;
  const active = ['queued', 'running'].includes(job?.status);
  useEffect(() => {
    let alive = true;
    latestDropsImport().then(result => { if (alive && result.job) { setJob(result.job); setUrl(result.job.source_url); } })
      .catch(() => { if (alive) setError({ code: 'request_failed' }); })
      .finally(() => { if (alive) setChecking(false); });
    return () => { alive = false; };
  }, []);
  const review = async () => {
    try { const queue = await getImportQueue(); if (!queue.items?.length) throw new Error(); readyCallback.current(queue.items); }
    catch (_) { announced.current = null; setError({ code: 'request_failed' }); }
  };
  useEffect(() => { if (job?.status === 'ready' && announced.current !== job.id) { announced.current = job.id; review(); } }, [job?.status, job?.id]);
  useEffect(() => {
    if (!active || !job?.id) return undefined;
    let alive = true, timer;
    const tick = async () => {
      try { const result = await fetchDropsImport(job.id); if (alive) { setJob(result.job); setError(null); } }
      catch (_) { if (alive) setError({ code: 'request_failed' }); }
      if (alive) timer = setTimeout(tick, document.hidden ? 6000 : 1500);
    };
    tick(); return () => { alive = false; clearTimeout(timer); };
  }, [active, job?.id]);
  const start = async event => {
    event.preventDefault(); setBusy(true); setError(null);
    try { const result = await createDropsImport(url.trim()); if (result.existing_staged) await review(); else { announced.current = null; setJob(result.job); } }
    catch (e) { setError({ code: e.code || 'request_failed', title: e.existingTitle }); }
    finally { setBusy(false); }
  };
  const stop = async () => {
    setBusy(true);
    try { const result = await cancelDropsImport(job.id); setJob(result.job); setError(null); }
    catch (_) { setError({ code: 'request_failed' }); } finally { setBusy(false); }
  };
  const errorCode = error?.code || (job?.status === 'failed' ? job.error_code : '');
  const errorLabel = errorCode ? t('dropsError_' + (ERRORS[errorCode] || errorCode)) : '';
  return <section className="drops-import" aria-labelledby="drops-import-title">
    <div className="drops-import-intro"><span className="drops-import-icon"><Link size={26} /></span><h2 id="drops-import-title">{t('dropsImportTitle')}</h2><p>{t('dropsImportIntro')}</p></div>
    {checking ? <p role="status">{t('loading')}</p> : <>
      <form onSubmit={start} className="drops-import-form"><label htmlFor="drops-pattern-url">{t('dropsLinkLabel')}</label>
        <div><input id="drops-pattern-url" type="text" inputMode="url" autoComplete="url" value={url} onChange={e => setUrl(e.target.value)} disabled={active || busy} placeholder="https://www.garnstudio.com/pattern.php?id=…&cid=…" />
          <button className="iw-btn-primary" type="submit" disabled={active || busy || !url.trim()}><Link size={17} />{busy ? t('loading') : t('dropsFetch')}</button></div>
        <p className="drops-import-hint">{t('dropsLanguageHint')}</p>
      </form>
      {active && <div className="drops-import-progress" role="status" aria-live="polite"><h3>{t('dropsWorking')}</h3><p>{t('dropsStage_' + job.stage)}</p>
        {job.total_assets > 0 && <p>{job.completed_assets} / {job.total_assets} {t('dropsPictures')}</p>}
        <ol>{STAGES.map((stage, i) => <li key={stage} className={job.stage === stage ? 'current' : ''}>{i < STAGES.indexOf(job.stage) ? <Check size={20} /> : job.stage === stage ? <Loader2 size={20} className="iw-spin" /> : <Circle size={17} />}<span>{t('dropsStage_' + stage)}</span></li>)}</ol>
        <p>{t('dropsBackground')}</p><button className="iw-btn-secondary" onClick={stop} disabled={busy}>{t('ocrStop')}</button>
      </div>}
      {job?.status === 'cancelled' && <p role="status">{t('dropsCancelled')}</p>}
      {errorCode && <div className="drops-import-error" role="alert"><strong>{errorLabel === 'dropsError_' + errorCode ? t('dropsError_import_failed') : errorLabel}</strong>{error?.title && <p>{error.title}</p>}
        {!active && <><p>{t('dropsManualHint')}</p><div className="drops-import-actions">{job?.source_url && <a href={job.source_url} target="_blank" rel="noopener noreferrer"><ExternalLink size={16} />{t('dropsOpenSource')}</a>}<button className="iw-btn-secondary" onClick={onFiles}><FileText size={16} />{t('dropsUseFiles')}</button>{job?.status === 'failed' && <button className="iw-btn-secondary" onClick={stop} disabled={busy}>{t('dropsDismiss')}</button>}</div></>}
      </div>}
      {job?.status === 'ready' && <button className="iw-btn-primary" onClick={review}>{t('dropsStage_ready')}</button>}
    </>}
  </section>;
}
