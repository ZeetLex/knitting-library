import React, { useEffect, useState } from 'react';
import { ArrowLeft, BookOpen, CalendarDays, CheckCircle2, Clock3, FolderOpen, Plus, Trash2, Upload } from 'lucide-react';
import { useApp } from '../utils/AppContext';
import { getLanguageLocale } from '../utils/translations';
import { fetchProjects, projectRequest, fetchRecipes, fetchYarns, thumbnailUrl } from '../utils/api';
import UploadModal from '../components/UploadModal';
import './ProjectsPage.css';
import { projectDate, projectLocalInput as localInput } from '../utils/projectTime.mjs';

function elapsed(project, t) {
  const minutes = Math.max(0, Math.floor(((project.finished_at ? projectDate(project.finished_at) : Date.now()) - projectDate(project.started_at)) / 60000));
  if (minutes < 60) return `${minutes} ${t('minutes')}`;
  if (minutes < 1440) return `${Math.floor(minutes / 60)} ${t('hours')}`;
  return `${Math.floor(minutes / 1440)} ${t('days')}`;
}

export function ProjectCard({ project, onOpen, onDetails }) {
  const { t, language } = useApp();
  const [brokenImage, setBrokenImage] = useState(false);
  return <article className="project-card">
    <button className="project-card-open" onClick={() => onOpen(project)}>
      <div className="project-cover">
        {project.recipe?.thumbnail_path && !brokenImage
          ? <img alt="" loading="lazy" src={thumbnailUrl(project.recipe.id, project.recipe.thumbnail_version)} onError={() => setBrokenImage(true)} />
          : <FolderOpen size={42} strokeWidth={1.2} />}
        <span className="project-owner">{project.username || t('unknownUser')}</span>
      </div>
      <div className="project-card-copy">
        <span className={`project-status-label ${project.finished_at ? 'is-finished' : ''}`}>{project.finished_at ? <CheckCircle2 size={14} /> : <Clock3 size={14} />}{t(project.finished_at ? 'projectFinished' : 'projectActive')}</span>
        <h2>{project.name}</h2>
        {project.recipe && <p className="project-recipe-title"><BookOpen size={14} />{project.recipe.title}</p>}
        <dl className="project-card-stats">
          <div><dt><CalendarDays size={14} />{t('startedAt')}</dt><dd>{projectDate(project.started_at).toLocaleDateString(getLanguageLocale(language))}</dd></div>
          <div><dt><Clock3 size={14} />{t('projectElapsed')}</dt><dd>{elapsed(project, t)}</dd></div>
        </dl>
        {(project.size || project.needle_sizes) && <p>{[project.size, project.needle_sizes].filter(Boolean).join(' · ')}</p>}
        {!!project.yarns.length && <p className="project-yarn-summary">{project.yarns.map(y => [y.name, y.colour].filter(Boolean).join(' / ')).join(' · ')}</p>}
        {!!project.tags.length && <div className="project-tags">{project.tags.map(tag => <span key={tag}>{tag}</span>)}</div>}
      </div>
    </button>
    <button className="project-details-link" onClick={() => onDetails(project)}>{t('projectDetails')} <ArrowLeft size={14} style={{ transform: 'rotate(180deg)' }} /></button>
  </article>;
}

function ProjectEditor({ project, onSaved, onBack, onOpenRecipe, initialRecipeId }) {
  const { t } = useApp();
  const [draft, setDraft] = useState(() => ({ name: '', size: '', designer: '', needle_sizes: '', notes: '', tags: [], yarns: [], recipe_id: initialRecipeId || null, started_at: new Date().toISOString(), finished_at: null, ...project }));
  const [tagsText, setTagsText] = useState(draft.tags.join(', '));
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [upload, setUpload] = useState(false);
  const [uploaded, setUploaded] = useState(null);
  const [recipeSearch, setRecipeSearch] = useState('');
  const [recipes, setRecipes] = useState([]);
  const [yarns, setYarns] = useState([]);
  useEffect(() => { if (project) { setDraft(project); setTagsText(project.tags.join(', ')); } }, [project]);
  const editable = !project || project.can_edit;
  const change = (key, value) => setDraft(d => ({ ...d, [key]: value }));
  useEffect(() => {
    fetchYarns().then(setYarns).catch(e => setError(e.message));
  }, []);
  useEffect(() => {
    let cancelled = false;
    const timer = setTimeout(() => fetchRecipes({ search: recipeSearch, per_page: 60 }).then(data => { if (!cancelled) setRecipes(data.recipes); }).catch(e => { if (!cancelled) setError(e.message); }), 200);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [recipeSearch]);
  const run = async action => { setBusy(true); setError(''); try { await action(); } catch (e) { setError(e.message); } finally { setBusy(false); } };
  const payload = () => ({ ...draft, tags: tagsText.split(',').map(v => v.trim()).filter(Boolean) });
  const save = e => { e.preventDefault(); run(async () => onSaved(await projectRequest(project ? `/${project.id}` : '', project ? 'PUT' : 'POST', payload()))); };
  const lifecycle = finished => run(async () => onSaved(await projectRequest(`/${project.id}`, 'PUT', { ...payload(), finished_at: finished ? new Date().toISOString() : null })));
  const attachUploaded = recipe => run(async () => {
    const result = await projectRequest(`/${project.id}`, 'PUT', { ...payload(), recipe_id: recipe.id });
    setUploaded(null); onSaved(result);
  });
  const yarnChange = (index, value) => change('yarns', draft.yarns.map((y, i) => i === index ? value : y));
  return <section className="project-overview">
    <button className="project-back" onClick={onBack}><ArrowLeft size={18} />{t('projectsTitle')}</button>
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
        <label>{t('projectNotes')}<textarea rows={5} maxLength={20000} value={draft.notes} onChange={e => change('notes', e.target.value)} /></label>
        <section className="project-form-section"><h2>{t('tabRecipes')}</h2>
          <label>{t('search')}<input type="search" value={recipeSearch} onChange={e => setRecipeSearch(e.target.value)} /></label>
          <label>{t('projectChooseRecipe')}<select aria-label={t('projectChooseRecipe')} value={draft.recipe_id || ''} onChange={e => change('recipe_id', e.target.value || null)}><option value="">{t('projectNoRecipe')}</option>{draft.recipe_id && !recipes.some(r => r.id === draft.recipe_id) && <option value={draft.recipe_id}>{project?.recipe?.title || draft.recipe_id}</option>}{recipes.map(r => <option key={r.id} value={r.id}>{r.title}</option>)}</select></label>
          {project && <button type="button" onClick={() => setUpload(true)}><Upload size={16} />{t('projectUploadRecipe')}</button>}
          {!project && <p>{t('projectUploadAfterSave')}</p>}
        </section>
        {editable && <div className="project-form-actions"><button className="btn-primary" type="submit">{busy ? t('loading') : t('save')}</button>{project && <button type="button" onClick={() => lifecycle(!draft.finished_at)}>{t(draft.finished_at ? 'reopenProjectSession' : 'finishProject')}</button>}</div>}
      </fieldset>
    </form>
    {project?.recipe && <button className="project-open-recipe" onClick={() => onOpenRecipe(project)}><BookOpen size={17} />{project.recipe.title}</button>}
    {uploaded && <button disabled={busy} onClick={() => attachUploaded(uploaded)}>{t('projectRetryAttach')}: {uploaded.title}</button>}
    {project && editable && <button className="project-delete" disabled={busy} onClick={() => { if (window.confirm(t('deleteProjectSessionConfirm'))) run(async () => { await projectRequest(`/${project.id}`, 'DELETE'); onBack(); }); }}><Trash2 size={16} />{t('delete')}</button>}
    {upload && <UploadModal onClose={() => setUpload(false)} onSuccess={recipe => { setUpload(false); setUploaded(recipe); attachUploaded(recipe); }} />}
  </section>;
}

export default function ProjectsPage({ projectId, onSelect, onOpenRecipe, initialRecipeId }) {
  const { t, user } = useApp();
  const [projects, setProjects] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const storageKey = `knitting_projects_filters_${user.id}`;
  const [filters, setFilters] = useState(() => { try { return JSON.parse(sessionStorage.getItem(storageKey)) || { status: 'active', owner: '', search: '' }; } catch { return { status: 'active', owner: '', search: '' }; } });
  const load = () => { setLoading(true); setError(''); fetchProjects().then(data => setProjects(data.projects)).catch(e => setError(e.message)).finally(() => setLoading(false)); };
  useEffect(load, []);
  useEffect(() => { try { sessionStorage.setItem(storageKey, JSON.stringify(filters)); } catch {} }, [filters, storageKey]);
  useEffect(() => { const timer = setInterval(() => setProjects(p => [...p]), 60000); return () => clearInterval(timer); }, []);
  const filter = (key, value) => setFilters(f => ({ ...f, [key]: value }));
  const matching = projects.filter(p => (!filters.owner || p.user_id === filters.owner) && `${p.name} ${p.recipe?.title || ''} ${p.tags.join(' ')}`.toLocaleLowerCase().includes(filters.search.toLocaleLowerCase()));
  const visible = matching.filter(p => filters.status === 'all' || p.status === filters.status);
  const selected = projects.find(p => p.id === projectId);
  const open = p => p.recipe ? onOpenRecipe(p) : onSelect(p.id);
  return <main className="projects-page">
    {projectId ? loading ? <p role="status">{t('loading')}</p> : projectId === 'new' || selected ? <ProjectEditor key={projectId} project={selected} initialRecipeId={initialRecipeId} onBack={() => { onSelect(null); load(); }} onOpenRecipe={onOpenRecipe} onSaved={p => { setProjects(items => [p, ...items.filter(item => item.id !== p.id)]); onSelect(p.id); }} /> : <><p role="alert">{error || t('projectMissing')}</p><button onClick={() => onSelect(null)}>{t('projectsTitle')}</button></> : <>
      <header className="projects-heading"><div><p className="projects-kicker">{t('projectHousehold')}</p><h1>{t('projectsTitle')}</h1><p>{t('projectIntro')}</p></div><button className="btn-primary" onClick={() => onSelect('new')}><Plus size={18} />{t('projectNew')}</button></header>
      <div className="projects-counts"><span><strong>{matching.filter(p => !p.finished_at).length}</strong> {t('projectActive')}</span><span><strong>{matching.filter(p => p.finished_at).length}</strong> {t('projectFinished')}</span></div>
      <div className="projects-filters"><label>{t('search')}<input type="search" value={filters.search} onChange={e => filter('search', e.target.value)} /></label><label>{t('status')}<select aria-label={t('status')} value={filters.status} onChange={e => filter('status', e.target.value)}>{['active', 'finished', 'all'].map(s => <option key={s} value={s}>{t({ active: 'projectActive', finished: 'projectFinished', all: 'projectAll' }[s])}</option>)}</select></label><label>{t('startedBy')}<select aria-label={t('startedBy')} value={filters.owner} onChange={e => filter('owner', e.target.value)}><option value="">{t('projectAllUsers')}</option>{[...new Map(projects.map(p => [p.user_id || '', p.username])).entries()].filter(([id]) => id).map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select></label></div>
      {error && <p className="project-error" role="alert">{error} <button onClick={load}>{t('projectRetry')}</button></p>}
      {loading ? <p role="status">{t('loading')}</p> : !visible.length && !error ? <div className="projects-empty"><FolderOpen size={40} /><h2>{t('projectEmpty')}</h2><p>{t('projectEmptyHint')}</p><button onClick={() => onSelect('new')}>{t('projectNew')}</button></div> : <div className="projects-grid">{visible.map(p => <ProjectCard key={p.id} project={p} onOpen={open} onDetails={p => onSelect(p.id)} />)}</div>}
    </>}
  </main>;
}

export function RecipeProjectBar({ recipeId, projectId, onSelect, onDetails, onNew }) {
  const { t } = useApp();
  const [projects, setProjects] = useState([]);
  const [error, setError] = useState('');
  useEffect(() => { let cancelled = false; fetchProjects().then(data => { if (!cancelled) setProjects(data.projects.filter(p => p.recipe_id === recipeId)); }).catch(e => { if (!cancelled) setError(e.message); }); return () => { cancelled = true; }; }, [recipeId, projectId]);
  return <div className="recipe-project-bar"><label>{t('projectDetails')}<select value={projectId || ''} onChange={e => onSelect(e.target.value || null)}><option value="">{t('projectChooseProject')}</option>{projects.map(p => <option key={p.id} value={p.id}>{p.username} · {p.name} · {t(p.finished_at ? 'projectFinished' : 'projectActive')} · {localInput(p.started_at).replace('T', ' ')}</option>)}</select></label>{projectId && <button onClick={onDetails}>{t('projectDetails')}</button>}<button onClick={onNew}><Plus size={16} />{t('projectNew')}</button>{error && <p role="alert">{error}</p>}</div>;
}
