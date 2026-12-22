import React, { useRef, useState, useEffect } from 'react';
import { ArrowLeft, BookOpen, Check, Clock3, Pencil, Plus, Wrench, MoreHorizontal, Copy, Archive, CalendarDays, Shirt, Tag, User, Layers, FileText, BarChart3, Trash2 } from 'lucide-react';
import { useApp } from '../utils/AppContext';
import { appPath } from '../utils/basePath.mjs';
import { getLanguageLocale } from '../utils/translations';
import { projectDate } from '../utils/projectTime.mjs';
import { projectRequest, thumbnailUrl } from '../utils/api';
import KnittingToolbar from '../components/KnittingToolbar';
import ProjectRecipePicker from '../components/ProjectRecipePicker';
import './ProjectTools.css';

function Cover({ recipe, ...props }) {
  const [broken, setBroken] = useState(false);
  useEffect(() => setBroken(false), [recipe?.id, recipe?.thumbnail_version]);
  return <img {...props} alt="" src={recipe?.thumbnail_path && !broken ? thumbnailUrl(recipe.id, recipe.thumbnail_version) : appPath('/images/project-placeholder.jpg')} onError={() => setBroken(true)} />;
}

export default function ProjectWorkspace({ project, elapsed, onBack, onEdit, onOpenRecipe, onChanged, onCopied, onDeleted, backLabel }) {
  const { t, language } = useApp();
  const [tab, setTab] = useState('details');
  const [toolsOpened, setToolsOpened] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [recipePicker, setRecipePicker] = useState(false);
  const [menu, setMenu] = useState(false);
  const [progressEditing, setProgressEditing] = useState(false);
  const [progress, setProgress] = useState(project.progress_percent ?? 0);
  const [notes, setNotes] = useState(project.notes || '');
  const [shortNote, setShortNote] = useState(project.short_note || '');
  const [shortEditing, setShortEditing] = useState(false);
  const [tagInput, setTagInput] = useState(null);
  const flushTools = useRef(null);
  const navigationApproved = useRef(false);
  const dirty = notes !== (project.notes || '') || shortNote !== (project.short_note || '') || Number(progress) !== (project.progress_percent ?? 0);
  useEffect(() => {
    const warn = e => { if (dirty) { e.preventDefault(); e.returnValue = ''; } };
    const navigate = e => {
      if (dirty && !navigationApproved.current && !window.confirm(t('projectUnsavedConfirm'))) { e.preventDefault(); return; }
      e.detail.pending.push(Promise.resolve(flushTools.current?.()).catch(error => { setError(error.message); throw error; }));
    };
    window.addEventListener('project-navigation-request', navigate);
    window.addEventListener('beforeunload', warn);
    return () => { window.removeEventListener('beforeunload', warn); window.removeEventListener('project-navigation-request', navigate); };
  }, [dirty, t]);
  const run = async action => {
    setBusy(true); setError('');
    try { await action(); } catch (e) { setError(e.message); } finally { setBusy(false); }
  };
  const safeLeave = action => run(async () => {
    if (dirty && !window.confirm(t('projectUnsavedConfirm'))) return;
    await flushTools.current?.();
    navigationApproved.current = true;
    try { await action(); } finally { navigationApproved.current = false; }
  });
  const save = fields => run(async () => {
    const updated = await projectRequest('/' + project.id, 'PUT', fields);
    onChanged(updated);
    if ('progress_percent' in fields) { setProgress(updated.progress_percent); setProgressEditing(false); }
    if ('notes' in fields) setNotes(updated.notes);
    if ('short_note' in fields) { setShortNote(updated.short_note); setShortEditing(false); }
  });
  const changeStatus = () => run(async () => {
    await flushTools.current?.();
    const updated = await projectRequest('/' + project.id + (project.finished_at ? '/reopen' : '/finish'), 'POST');
    setProgress(updated.progress_percent); onChanged(updated);
  });
  const formatDate = value => projectDate(value).toLocaleDateString(getLanguageLocale(language));
  const activateTab = key => { setTab(key); if (key === 'tools') setToolsOpened(true); };
  const tabs = [['details', Layers, 'projectDetails'], ['notes', FileText, 'projectNotes'], ['tools', Wrench, 'projectTools']];
  const tagSave = tags => save({ tags });
  return <section className="project-workspace project-workspace--redesigned">
    <button className="project-workspace-back" onClick={() => safeLeave(onBack)}><ArrowLeft size={18} />{backLabel || t('projectsTitle')}</button>
    <header className="project-hero">
      <Cover className="project-hero-cover" recipe={project.recipe} />
      <div className="project-hero-copy">
        <p className="project-owner-line"><User size={15} aria-hidden="true" /><span>{t('startedBy')}: <strong>{project.username || t('unknownUser')}</strong></span></p>
        <h1>{project.name}</h1>
        <span className="project-hero-status"><Clock3 size={19} />{t(project.archived_at ? 'projectArchived' : project.finished_at ? 'projectFinished' : 'projectActive')}</span>
        <div className="project-hero-actions">
          {project.can_edit && <button disabled={busy} onClick={() => safeLeave(onEdit)}><Pencil size={18} />{t('edit')}</button>}
          <button disabled={busy} onClick={() => safeLeave(() => run(async () => {
            const copy = await projectRequest('/' + project.id + '/copy', 'POST', { name: t('projectCopyName').replace('{name}', project.name).slice(0, 500) });
            onCopied(copy);
          }))}><Copy size={18} />{t('projectCopy')}</button>
          {project.can_edit && <>
            <button disabled={busy} onClick={() => run(async () => {
              onChanged(await projectRequest('/' + project.id + (project.archived_at ? '/restore' : '/archive'), 'POST'));
            })}><Archive size={18} />{t(project.archived_at ? 'projectRestore' : 'projectArchive')}</button>
            <button className="project-primary-action" disabled={busy} onClick={changeStatus}><Check size={18} />{t(project.finished_at ? 'reopenProjectSession' : 'finishProject')}</button>
          </>}
        </div>
      </div>
      {project.can_edit && <details className="project-overflow" onKeyDown={e => { if (e.key === 'Escape') { setMenu(false); e.currentTarget.querySelector('summary')?.focus(); } }} open={menu} onToggle={e => setMenu(e.currentTarget.open)}>
        <summary aria-label={t('projectMoreActions')}><MoreHorizontal size={22} /></summary>
        <div className="project-overflow-menu">
          <button disabled={busy} onClick={() => run(async () => { await flushTools.current?.(); setMenu(false); setRecipePicker(true); })}><BookOpen size={17} />{t(project.recipe ? 'projectChangeRecipe' : 'projectAttachRecipe')}</button>
          {project.recipe && <button disabled={busy} onClick={() => run(async () => { await flushTools.current?.(); onChanged(await projectRequest('/' + project.id + '/recipe', 'PUT', { recipe_id: null })); setMenu(false); })}>{t('projectDetachRecipe')}</button>}
          <button disabled={busy} onClick={() => run(async () => {
            if (!window.confirm(t('deleteProjectSessionConfirm'))) return;
            await flushTools.current?.(); await projectRequest('/' + project.id, 'DELETE'); onDeleted();
          })}><Trash2 size={17} />{t('delete')}</button>
        </div>
      </details>}
    </header>
    {error && <p className="project-error" role="alert">{error}</p>}
    {busy && <p role="status" className="project-save-status">{t('saving')}</p>}
    <section className="project-summary" aria-label={t('projectDetails')}>
      <dl className="project-summary-stats">
        <div><CalendarDays size={24} /><dt>{t('startedAt')}</dt><dd>{formatDate(project.started_at)}</dd></div>
        <div><Clock3 size={24} /><dt>{t('projectElapsed')}</dt><dd>{elapsed}</dd></div>
        <div><Shirt size={24} /><dt>{t('projectSize')}</dt><dd>{project.size || '—'}</dd></div>
        {project.finished_at && <div><Check size={24} /><dt>{t('finishedAt')}</dt><dd>{formatDate(project.finished_at)}</dd></div>}
      </dl>
      <dl className="project-summary-metadata">
        <div><BookOpen size={20} /><dt>{t('projectYarns')}</dt><dd>{project.yarns.length ? project.yarns.map((y,i) => <span key={i}>{y.name}{y.colour ? ' · ' + y.colour : ''}</span>) : '—'}</dd></div>
        <div><User size={20} /><dt>{t('projectDesigner')}</dt><dd>{project.designer || '—'}</dd></div>
        <div><Wrench size={20} /><dt>{t('projectNeedles')}</dt><dd>{project.needle_sizes || '—'}</dd></div>
        <div><Tag size={20} /><dt>{t('tags')}</dt><dd className="project-tag-editor">
          <div className="project-tag-scroll" role="region" aria-label={t('tags')} tabIndex={0}>
            {project.tags.map(tag => <span className="project-tag-chip" key={tag}><span className="project-tag-text" title={tag}>{tag}</span>{project.can_edit && <button disabled={busy} aria-label={t('projectRemoveTag') + ': ' + tag} onClick={() => tagSave(project.tags.filter(v => v !== tag))}>×</button>}</span>)}
            {project.can_edit && <button className="project-tag-add" aria-label={t('projectAddTag')} onClick={() => setTagInput('')}><Plus size={17} /></button>}
          </div>
          {project.can_edit && tagInput !== null && <form onSubmit={e => { e.preventDefault(); const value = tagInput.trim(); if (value) { tagSave([...new Set([...project.tags, value])]); setTagInput(null); } }}>
            <input autoFocus aria-label={t('projectAddTag')} maxLength={100} value={tagInput} onChange={e => setTagInput(e.target.value)} /><button disabled={busy || !tagInput.trim()}>{t('save')}</button><button type="button" onClick={() => setTagInput(null)}>{t('cancel')}</button>
          </form>}
        </dd></div>
      </dl>
    </section>
    <div className="project-tabs" role="tablist" aria-label={t('projectDetails')}>
      {tabs.map(([key,Icon,label]) => <button key={key} id={'project-tab-' + key} role="tab" aria-selected={tab === key} aria-controls={'project-panel-' + key} tabIndex={tab === key ? 0 : -1} onKeyDown={e => {
        const index = tabs.findIndex(([value]) => value === key);
        const next = e.key === 'ArrowRight' ? (index + 1) % 3 : e.key === 'ArrowLeft' ? (index + 2) % 3 : e.key === 'Home' ? 0 : e.key === 'End' ? 2 : null;
        if (next !== null) { e.preventDefault(); activateTab(tabs[next][0]); document.getElementById('project-tab-' + tabs[next][0])?.focus(); }
      }} onClick={() => activateTab(key)}><Icon size={23} /><span>{t(label)}</span></button>)}
    </div>
    <div id="project-panel-details" role="tabpanel" aria-labelledby="project-tab-details" hidden={tab !== 'details'} className="project-details-panels">
      <section className="project-surface project-recipe-panel">
        <h2><BookOpen size={25} />{t('projectRecipeHeading')}</h2>
        {project.recipe ? <><button className="project-recipe-preview" disabled={busy} onClick={() => safeLeave(() => onOpenRecipe(project))}>
          <Cover recipe={project.recipe} /><span><strong>{project.recipe.title}</strong><small>{project.recipe.file_type === 'pdf' ? 'PDF' : t('projectImageFormat')}</small></span><ArrowLeft className="project-recipe-arrow" size={20} />
        </button><button className="project-enter-recipe" disabled={busy} onClick={() => safeLeave(() => onOpenRecipe(project))}><BookOpen size={20} />{t('projectOpenRecipe')}<ArrowLeft className="project-enter-arrow" size={20} /></button></> : <div className="project-recipe-empty"><p>{t('projectNoRecipe')}</p>{project.can_edit && <button onClick={() => setRecipePicker(true)}><Plus size={18} />{t('projectAttachRecipe')}</button>}</div>}
      </section>
      <section className="project-surface project-progress-panel">
        <h2><BarChart3 size={25} />{t('projectProgress')}{project.can_edit && !progressEditing && <button aria-label={t('edit') + ': ' + t('projectProgress')} onClick={() => setProgressEditing(true)}><Pencil size={16} /></button>}</h2>
        <div className="project-progress-display"><progress max="100" value={Number(progress)} aria-label={t('projectProgress')} /><strong>{progress}%</strong></div>
        {project.can_edit && progressEditing && <form className="project-progress-editor" onSubmit={e => { e.preventDefault(); save({ progress_percent: Number(progress) }); }}>
          <input aria-label={t('projectProgressSlider')} type="range" min="0" max="100" step="1" value={progress} onChange={e => setProgress(e.target.value)} />
          <input aria-label={t('projectProgress')} type="number" required min="0" max="100" step="1" value={progress} onChange={e => setProgress(e.target.value)} />
          <button disabled={busy || progress === '' || Number(progress) === project.progress_percent}>{t('save')}</button><button type="button" disabled={busy} onClick={() => { setProgress(project.progress_percent ?? 0); setProgressEditing(false); }}>{t('cancel')}</button>
        </form>}
      </section>
      <section className="project-surface project-short-note-panel">
        <h2><FileText size={25} />{t('projectShortNote')}{project.can_edit && !shortEditing && <button aria-label={t('edit')} onClick={() => setShortEditing(true)}><Pencil size={16} /></button>}</h2>
        <p className="project-note-hint">{t('projectShortNoteHint')}</p>
        {shortEditing ? <form onSubmit={e => { e.preventDefault(); save({ short_note: shortNote }); }}>
          <textarea autoFocus aria-label={t('projectShortNote')} maxLength={500} rows={3} value={shortNote} onChange={e => setShortNote(e.target.value)} />
          <div className="project-note-actions"><button disabled={busy}>{t('save')}</button><button type="button" disabled={busy} onClick={() => { setShortNote(project.short_note || ''); setShortEditing(false); }}>{t('cancel')}</button></div>
        </form> : <p className="project-note-text">{project.short_note || '—'}</p>}
      </section>
    </div>
    <section id="project-panel-notes" role="tabpanel" aria-labelledby="project-tab-notes" hidden={tab !== 'notes'} className="project-surface">
      <h2><FileText size={25} />{t('projectNotes')}</h2>
      <p className="project-note-hint">{t('projectNotesHint')}</p>
      {project.can_edit ? <form onSubmit={e => { e.preventDefault(); save({ notes }); }}>
        <textarea aria-label={t('projectNotes')} maxLength={20000} rows={10} value={notes} onChange={e => setNotes(e.target.value)} />
        <div className="project-note-actions"><button disabled={busy || notes === project.notes}>{t('save')}</button><button type="button" disabled={busy} onClick={() => setNotes(project.notes || '')}>{t('cancel')}</button></div>
      </form> : <p className="project-note-text">{project.notes || '—'}</p>}
    </section>
    <section id="project-panel-tools" role="tabpanel" aria-labelledby="project-tab-tools" hidden={tab !== 'tools'} className="project-tools-panel">
      {toolsOpened && <>
      <KnittingToolbar key={project.recipe_id ? 'recipe:' + project.recipe_id : 'project:' + project.id} scope={project.recipe_id ? 'recipe' : 'project'} recipeId={project.recipe_id} projectId={project.id} t={t} title={t('projectTools')} flushRef={flushTools} variant="project-workspace" description={t(project.recipe ? 'projectToolsRecipeHint' : 'projectToolsStandaloneHint')} embedded open /></>}
    </section>
    {recipePicker && <ProjectRecipePicker recipeId={project.recipe_id} onClose={() => setRecipePicker(false)} onSelect={async recipe => {
      await flushTools.current?.(); onChanged(await projectRequest('/' + project.id + '/recipe', 'PUT', { recipe_id: recipe?.id || null }));
    }} />}
  </section>;
}
