import React, { useEffect, useState } from 'react';
import { ArrowLeft, BookOpen, CalendarDays, CheckCircle2, Clock3, FolderOpen, Grid2X2, LayoutGrid, Plus, Square, Trash2 } from 'lucide-react';
import { useApp } from '../utils/AppContext';
import { getLanguageLocale } from '../utils/translations';
import { fetchProjects, projectRequest, fetchYarns, thumbnailUrl } from '../utils/api';
import ProjectRecipePicker from '../components/ProjectRecipePicker';
import CollectionToolbar from '../components/CollectionToolbar';
import ProjectWorkspace from './ProjectWorkspace';
import './ProjectsPage.css';
import { projectDate, projectLocalInput as localInput } from '../utils/projectTime.mjs';

function elapsed(project, t) {
  const minutes = Math.max(0, Math.floor(((project.finished_at ? projectDate(project.finished_at) : Date.now()) - projectDate(project.started_at)) / 60000));
  if (minutes < 60) return `${minutes} ${t('minutes')}`;
  if (minutes < 1440) return `${Math.floor(minutes / 60)} ${t('hours')}`;
  return `${Math.floor(minutes / 1440)} ${t('days')}`;
}

export function ProjectCard({ project, onOpen, onOpenRecipe }) {
  const { t, language } = useApp();
  const [brokenImage, setBrokenImage] = useState(false);
  useEffect(() => setBrokenImage(false), [project.recipe?.id, project.recipe?.thumbnail_version]);
  const useDefaultCover = !project.recipe?.thumbnail_path || brokenImage;
  return <article className="project-card">
    <button className="project-card-open" onClick={() => onOpen(project)}>
      <div className="project-cover">
        <img alt="" loading="lazy" data-project-fallback={useDefaultCover || undefined}
          src={useDefaultCover ? '/images/project-placeholder.jpg' : thumbnailUrl(project.recipe.id, project.recipe.thumbnail_version)}
          onError={() => setBrokenImage(true)} />
        <span className="project-owner">{project.username || t('unknownUser')}</span>
        {!project.recipe && <span className="project-no-recipe"><BookOpen size={14} />{t('projectNoRecipe')}</span>}
      </div>
      <div className="project-card-copy">
        <div className="project-card-title-row">
          <h2 title={project.name}>{project.name}</h2>
          <span className={`project-status-label ${project.finished_at ? 'is-finished' : ''}`}>{project.finished_at ? <CheckCircle2 size={13} /> : <Clock3 size={13} />}{t(project.finished_at ? 'projectFinished' : 'projectActive')}</span>
        </div>
        <dl className="project-card-stats">
          <div><dt className="project-card-sr-only">{t('startedAt')}</dt><dd><CalendarDays size={14} aria-hidden="true" />{projectDate(project.started_at).toLocaleDateString(getLanguageLocale(language))}</dd></div>
          <div><dt className="project-card-sr-only">{t('projectElapsed')}</dt><dd><Clock3 size={14} aria-hidden="true" />{elapsed(project, t)}</dd></div>
        </dl>
      </div>
    </button>
    <button className="project-details-link" onClick={() => project.recipe && onOpenRecipe ? onOpenRecipe(project) : onOpen(project)}>
      {project.recipe && onOpenRecipe ? <BookOpen size={15} /> : <FolderOpen size={15} />}
      {t(project.recipe && onOpenRecipe ? 'projectOpenRecipe' : 'projectOpen')}
    </button>
  </article>;
}

function ProjectEditor({ project, onSaved, onBack, onOpenRecipe, initialRecipeId, onDeleted }) {
  const { t } = useApp();
  const [draft, setDraft] = useState(() => ({ name: '', size: '', designer: '', needle_sizes: '', notes: '', tags: [], yarns: [], recipe_id: initialRecipeId || null, started_at: new Date().toISOString(), finished_at: null, ...project }));
  const [tagsText, setTagsText] = useState(draft.tags.join(', '));
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [recipePicker, setRecipePicker] = useState(false);
  const [yarns, setYarns] = useState([]);
  useEffect(() => { if (project) { setDraft(project); setTagsText(project.tags.join(', ')); } }, [project]);
  const editable = !project || project.can_edit;
  const change = (key, value) => setDraft(d => ({ ...d, [key]: value }));
  useEffect(() => {
    fetchYarns().then(setYarns).catch(e => setError(e.message));
  }, []);
  const run = async action => { setBusy(true); setError(''); try { await action(); } catch (e) { setError(e.message); } finally { setBusy(false); } };
  const payload = () => ({ ...draft, tags: tagsText.split(',').map(v => v.trim()).filter(Boolean) });
  const save = e => { e.preventDefault(); run(async () => onSaved(await projectRequest(project ? `/${project.id}` : '', project ? 'PUT' : 'POST', payload()))); };
  const lifecycle = finished => run(async () => onSaved(await projectRequest(`/${project.id}`, 'PUT', { ...payload(), finished_at: finished ? new Date().toISOString() : null })));
  const yarnChange = (index, value) => change('yarns', draft.yarns.map((y, i) => i === index ? value : y));
  return <section className="project-overview">
    <button className="project-back" onClick={onBack}><ArrowLeft size={18} />{project ? t('navBack') : t('projectsTitle')}</button>
    <header className="projects-heading"><div><p className="projects-kicker">{project?.username || t('projectStandalone')}</p><h1>{project ? project.name : t('projectNew')}</h1></div></header>
    {error && <p role="alert" className="project-error">{error}</p>}
    {project && <p className="project-duration"><Clock3 size={17} />{t('projectElapsed')}: {elapsed(project, t)}</p>}
    <form onSubmit={save}>
      <fieldset disabled={!editable || busy}>
        <div className="project-form-grid">
          <label>{t('projectName')}<input required maxLength={500} value={draft.name} onChange={e => change('name', e.target.value)} /></label>
          <label>{t('startedAt')}<input required type="datetime-local" value={localInput(draft.started_at)} onChange={e => change('started_at', e.target.value ? new Date(e.target.value).toISOString() : '')} /></label>
          <label>{t('finishedAt')}<input type="datetime-local" min={localInput(draft.started_at)} value={localInput(draft.finished_at)} onChange={e => change('finished_at', e.target.value ? new Date(e.target.value).toISOString() : null)} /></label>
          {['size', 'designer', 'needle_sizes'].map(key => <label key={key}>{t({ size: 'projectSize', designer: 'projectDesigner', needle_sizes: 'projectNeedles' }[key])}<input maxLength={500} value={draft[key]} onChange={e => change(key, e.target.value)} /></label>)}
        </div>
        <section className="project-form-section"><h2>{t('projectYarns')}</h2>
          {draft.yarns.map((yarn, i) => <div className="project-yarn-row" key={i}>
            <label>{t('projectYarnSource')}<select value={yarn.yarn_id || ''} onChange={e => { const y = yarns.find(item => item.id === e.target.value); yarnChange(i, { yarn_id: y?.id || null, yarn_colour_id: null, name: y?.name || '', colour: '' }); }}><option value="">{t('projectManualYarn')}</option>{yarns.map(y => <option key={y.id} value={y.id}>{y.name}</option>)}</select></label>
            <label>{t('projectYarnName')}<input required readOnly={!!yarn.yarn_id} value={yarn.name} onChange={e => yarnChange(i, { ...yarn, name: e.target.value })} /></label>
            <label>{t('projectColour')}{yarn.yarn_id ? <select value={yarn.yarn_colour_id || ''} onChange={e => { const c = yarns.find(y => y.id === yarn.yarn_id)?.colours?.find(c => c.id === e.target.value); yarnChange(i, { ...yarn, yarn_colour_id: c?.id || null, colour: c?.name || '' }); }}><option value="">—</option>{(yarns.find(y => y.id === yarn.yarn_id)?.colours || []).map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select> : <input value={yarn.colour} onChange={e => yarnChange(i, { ...yarn, colour: e.target.value })} />}</label>
            <button type="button" aria-label={t('projectRemoveYarn')} onClick={() => change('yarns', draft.yarns.filter((_, index) => index !== i))}><Trash2 size={18} /></button>
          </div>)}
          <button type="button" onClick={() => change('yarns', [...draft.yarns, { name: '', colour: '' }])}><Plus size={16} />{t('projectAddYarn')}</button>
        </section>
        <label>{t('tags')}<input value={tagsText} placeholder={t('projectTagsHint')} onChange={e => setTagsText(e.target.value)} /></label>
        <label>{t('projectShortNote')}<textarea rows={2} maxLength={500} value={draft.short_note || ''} onChange={e => change('short_note', e.target.value)} /></label>
        <label>{t('projectNotes')}<textarea rows={5} maxLength={20000} value={draft.notes} onChange={e => change('notes', e.target.value)} /></label>
        <div className="project-editor-recipe-actions">
          <button type="button" onClick={() => setRecipePicker(true)}><BookOpen size={16} />{t(draft.recipe_id ? 'projectChangeRecipe' : 'projectAttachRecipe')}</button>
          {draft.recipe?.title && <span>{draft.recipe.title}</span>}
        </div>
        {editable && <div className="project-form-actions"><button className="btn-primary" type="submit">{busy ? t('loading') : t('save')}</button>{project && <button type="button" onClick={() => lifecycle(!draft.finished_at)}>{t(draft.finished_at ? 'reopenProjectSession' : 'finishProject')}</button>}</div>}
      </fieldset>
    </form>
    {project?.recipe && <button className="project-open-recipe" onClick={() => onOpenRecipe(project)}><BookOpen size={17} />{project.recipe.title}</button>}
    {project && editable && <button className="project-delete" disabled={busy} onClick={() => { if (window.confirm(t('deleteProjectSessionConfirm'))) run(async () => { await projectRequest(`/${project.id}`, 'DELETE'); (onDeleted || onBack)(); }); }}><Trash2 size={16} />{t('delete')}</button>}
    {recipePicker && <ProjectRecipePicker recipeId={draft.recipe_id} onClose={() => setRecipePicker(false)} onSelect={recipe => setDraft(value => ({ ...value, recipe_id: recipe?.id || null, recipe }))} />}
  </section>;
}

export default function ProjectsPage({ projectId, onSelect, onOpenRecipe, initialRecipeId, backLabel }) {
  const { t, user } = useApp();
  const [editing, setEditing] = useState(false);
  useEffect(() => setEditing(false), [projectId]);
  const [projects, setProjects] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const viewStorageKey = `knitting_projects_card_size_${user.id}`;
  const [cardSize, setCardSize] = useState(() => {
    try { const saved = localStorage.getItem(viewStorageKey); if (['small', 'medium', 'large'].includes(saved)) return saved; } catch {}
    return 'small';
  });
  const changeCardSize = size => {
    setCardSize(size);
    try { localStorage.setItem(viewStorageKey, size); } catch {}
  };
  const storageKey = `knitting_projects_filters_${user.id}`;
  const [filters, setFilters] = useState(() => { try { return JSON.parse(sessionStorage.getItem(storageKey)) || { status: 'active', owner: '', search: '' }; } catch { return { status: 'active', owner: '', search: '' }; } });
  const load = () => { setLoading(true); setError(''); fetchProjects().then(data => setProjects(data.projects)).catch(e => setError(e.message)).finally(() => setLoading(false)); };
  useEffect(load, []);
  useEffect(() => { try { sessionStorage.setItem(storageKey, JSON.stringify(filters)); } catch {} }, [filters, storageKey]);
  useEffect(() => { const timer = setInterval(() => setProjects(p => [...p]), 60000); return () => clearInterval(timer); }, []);
  const filter = (key, value) => setFilters(f => ({ ...f, [key]: value }));
  const matching = projects.filter(p => (!filters.owner || p.user_id === filters.owner) && `${p.name} ${p.recipe?.title || ''} ${p.tags.join(' ')}`.toLocaleLowerCase().includes(filters.search.toLocaleLowerCase()));
  const visible = matching.filter(p => filters.status === 'archived' ? !!p.archived_at : !p.archived_at && (filters.status === 'all' || p.status === filters.status));
  const selected = projects.find(p => p.id === projectId);
  const open = project => onSelect(project.id);
  const backToList = () => { setEditing(false); onSelect(null); load(); };
  const saved = project => { setProjects(items => [project, ...items.filter(item => item.id !== project.id)]); setEditing(false); onSelect(project.id); };
  return <div className="projects-page">
    {projectId ? loading ? <p role="status">{t('loading')}</p> : projectId === 'new' || selected ?
      projectId === 'new' || editing ? <ProjectEditor key={projectId} project={selected} initialRecipeId={initialRecipeId}
        onBack={selected ? () => setEditing(false) : backToList} onDeleted={backToList} onOpenRecipe={onOpenRecipe} onSaved={saved} /> :
      <ProjectWorkspace key={selected.id} project={selected} elapsed={elapsed(selected, t)} onBack={backToList} backLabel={backLabel}
        onEdit={() => setEditing(true)} onOpenRecipe={onOpenRecipe} onCopied={saved} onDeleted={backToList}
        onChanged={project => setProjects(items => items.map(item => item.id === project.id ? project : item))} />
      : <><p role="alert">{error || t('projectMissing')}</p><button onClick={backToList}>{t('projectsTitle')}</button></> : <>
      <CollectionToolbar
        title={t('projectsTitle')}
        subtitle={t('projectIntro')}
        primaryAction={{ label: t('projectNew'), icon: <Plus size={20} />, onClick: () => onSelect('new') }}
        searchValue={filters.search}
        onSearchChange={value => filter('search', value)}
        placeholder={`${t('search')}…`}
        searchLabel={t('search')}
        middleControls={<>
          <select className="collection-sort-btn projects-filter-select" aria-label={t('status')}
            value={filters.status} onChange={e => filter('status', e.target.value)}>
            {['active', 'finished', 'all', 'archived'].map(status => <option key={status} value={status}>
              {t({ active: 'projectActive', finished: 'projectFinished', all: 'projectAll', archived: 'projectArchived' }[status])}
            </option>)}
          </select>
          <select className="collection-sort-btn projects-filter-select" aria-label={t('startedBy')}
            value={filters.owner} onChange={e => filter('owner', e.target.value)}>
            <option value="">{t('projectAllUsers')}</option>
            {[...new Map(projects.map(project => [project.user_id || '', project.username])).entries()]
              .filter(([id]) => id).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
          </select>
        </>}
        viewOptions={[
          { key: 'small', label: t('gridSmall'), icon: <Grid2X2 size={18} /> },
          { key: 'medium', label: t('gridMedium'), icon: <LayoutGrid size={18} /> },
          { key: 'large', label: t('gridLarge'), icon: <Square size={18} /> },
        ]}
        viewValue={cardSize}
        onViewChange={changeCardSize}
        compactSearch
      />
      <div className="projects-counts" aria-live="polite">
        <span><strong>{matching.filter(project => !project.archived_at && !project.finished_at).length}</strong> {t('projectActive')}</span>
        <span><strong>{matching.filter(project => !project.archived_at && project.finished_at).length}</strong> {t('projectFinished')}</span>
      </div>
      {error && <p className="project-error" role="alert">{error} <button onClick={load}>{t('projectRetry')}</button></p>}
      {loading ? <p role="status">{t('loading')}</p> : !visible.length && !error ? <div className="projects-empty"><FolderOpen size={40} /><h2>{t('projectEmpty')}</h2><p>{t('projectEmptyHint')}</p><button onClick={() => onSelect('new')}>{t('projectNew')}</button></div> : <div className={`projects-grid projects-grid--${cardSize}`}>{visible.map(p => <ProjectCard key={p.id} project={p} onOpen={open} onOpenRecipe={project => onOpenRecipe(project, true)} />)}</div>}
    </>}
  </div>;
}

export function RecipeProjectBar({ recipeId, projectId, onSelect, onDetails, onNew }) {
  const { t } = useApp();
  const [projects, setProjects] = useState([]);
  const [error, setError] = useState('');
  useEffect(() => { let cancelled = false; fetchProjects().then(data => { if (!cancelled) setProjects(data.projects.filter(p => p.recipe_id === recipeId && !p.archived_at)); }).catch(e => { if (!cancelled) setError(e.message); }); return () => { cancelled = true; }; }, [recipeId, projectId]);
  return <div className="recipe-project-bar"><label><span className="recipe-project-label">{t('projectDetails')}</span><select value={projectId || ''} onChange={e => onSelect(e.target.value || null)}><option value="">{t('projectChooseProject')}</option>{projects.map(p => <option key={p.id} value={p.id}>{p.username} · {p.name} · {t(p.finished_at ? 'projectFinished' : 'projectActive')} · {localInput(p.started_at).replace('T', ' ')}</option>)}</select></label>{projectId && <button onClick={onDetails}>{t('projectOpen')}</button>}<button onClick={onNew} title={t('projectNew')} aria-label={t('projectNew')}><Plus size={16} /><span className="recipe-project-new-label">{t('projectNew')}</span></button>{error && <p role="alert">{error}</p>}</div>;
}
