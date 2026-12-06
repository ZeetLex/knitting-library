import React, { useRef, useState } from 'react';
import { ArrowLeft, BookOpen, CheckCircle2, Clock3, Pencil, Plus, Wrench } from 'lucide-react';
import { useApp } from '../utils/AppContext';
import { getLanguageLocale } from '../utils/translations';
import { projectDate } from '../utils/projectTime.mjs';
import { projectRequest } from '../utils/api';
import KnittingToolbar from '../components/KnittingToolbar';
import ProjectRecipePicker from '../components/ProjectRecipePicker';

export default function ProjectWorkspace({ project, elapsed, onBack, onEdit, onOpenRecipe, onChanged }) {
  const { t, language, user } = useApp();
  const toolsPreferenceKey = `knitting_project_tools_visible_${user.id}_${project.id}`;
  const [toolsVisible, setToolsVisible] = useState(() => {
    try { return localStorage.getItem(toolsPreferenceKey) !== 'false'; } catch { return true; }
  });
  const toggleTools = () => setToolsVisible(visible => {
    try { localStorage.setItem(toolsPreferenceKey, String(!visible)); } catch {}
    return !visible;
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [recipePicker, setRecipePicker] = useState(false);
  const flushTools = useRef(null);
  const openRecipePicker = async () => {
    setError('');
    try { await flushTools.current?.(); setRecipePicker(true); }
    catch (e) { setError(e.message); }
  };
  const openAttachedRecipe = async () => {
    setBusy(true); setError('');
    try { await flushTools.current?.(); onOpenRecipe(project); }
    catch (e) { setError(e.message); }
    finally { setBusy(false); }
  };
  const formatDate = value => value ? projectDate(value).toLocaleString(getLanguageLocale(language), { dateStyle: 'medium', timeStyle: 'short' }) : '—';
  const changeStatus = async () => {
    setBusy(true); setError('');
    try { onChanged(await projectRequest(`/${project.id}/${project.finished_at ? 'reopen' : 'finish'}`, 'POST')); }
    catch (e) { setError(e.message); }
    finally { setBusy(false); }
  };
  return <section className="project-workspace">
    <button className="project-workspace-back" onClick={onBack}><ArrowLeft size={18} />{t('projectsTitle')}</button>
    <header className="project-workspace-heading">
      <div><p>{t('startedBy')}: {project.username || t('unknownUser')}</p><h1>{project.name}</h1>
        <span className="project-status-label">{project.finished_at ? <CheckCircle2 size={16} /> : <Clock3 size={16} />}{t(project.finished_at ? 'projectFinished' : 'projectActive')}</span>
      </div>
      <div className="project-workspace-actions">
        <button className="project-tools-toggle" onClick={toggleTools} aria-expanded={toolsVisible} aria-controls={`project-tools-${project.id}`}><Wrench size={17} />{t(toolsVisible ? 'projectHideTools' : 'projectShowTools')}</button>
        {project.recipe && <button className="project-open-recipe" disabled={busy} onClick={openAttachedRecipe}><BookOpen size={18} />{t('projectOpenRecipe')}</button>}
        {project.can_edit && <button className="project-attach-recipe" onClick={openRecipePicker}><Plus size={17} />{t(project.recipe ? 'projectChangeRecipe' : 'projectAttachRecipe')}</button>}
        {project.can_edit && <>
        <button className="project-edit" onClick={onEdit}><Pencil size={17} />{t('edit')}</button>
        <button disabled={busy} onClick={changeStatus}>{t(project.finished_at ? 'reopenProjectSession' : 'finishProject')}</button>
        </>}
      </div>
    </header>
    {error && <p className="project-error" role="alert">{error}</p>}
    <dl className="project-workspace-stats">
      <div><dt>{t('startedAt')}</dt><dd>{formatDate(project.started_at)}</dd></div>
      <div><dt>{t('projectElapsed')}</dt><dd>{elapsed}</dd></div>
      {project.finished_at && <div><dt>{t('finishedAt')}</dt><dd>{formatDate(project.finished_at)}</dd></div>}
    </dl>
    <div className={`project-workspace-grid ${toolsVisible ? '' : 'project-workspace-grid--tools-hidden'}`}>
      <section className="project-workspace-tools" id={`project-tools-${project.id}`} hidden={!toolsVisible}>
        <p className="project-tools-hint">{t(project.recipe ? 'projectToolsRecipeHint' : 'projectToolsStandaloneHint')}</p>
        <KnittingToolbar key={project.recipe_id ? `recipe:${project.recipe_id}` : `project:${project.id}`}
          scope={project.recipe_id ? 'recipe' : 'project'} recipeId={project.recipe_id} projectId={project.id}
          t={t} title={t('projectTools')} notesPlaceholder={t('projectToolNotesPlaceholder')} flushRef={flushTools} embedded open />
      </section>
      <aside className="project-workspace-info">
        <section className="project-info-section">
          <h2>{t('projectDetails')}</h2>
          <dl className="project-workspace-details">
            {['size', 'designer', 'needle_sizes'].map(key => <div key={key}><dt>{t({ size: 'projectSize', designer: 'projectDesigner', needle_sizes: 'projectNeedles' }[key])}</dt><dd>{project[key] || '—'}</dd></div>)}
          </dl>
          <h3>{t('projectYarns')}</h3>
          {project.yarns.length ? <ul className="project-workspace-yarns">{project.yarns.map((yarn, index) => <li key={index}><strong>{yarn.name}</strong>{yarn.colour && <span>{yarn.colour}</span>}</li>)}</ul> : <p>—</p>}
          {!!project.tags.length && <div className="project-tags">{project.tags.map(tag => <span key={tag}>{tag}</span>)}</div>}
          <h3>{t('projectNotes')}</h3><p className="project-workspace-notes">{project.notes || '—'}</p>
        </section>
      </aside>
    </div>
    {recipePicker && <ProjectRecipePicker recipeId={project.recipe_id} onClose={() => setRecipePicker(false)}
      onSelect={async recipe => { await flushTools.current?.(); onChanged(await projectRequest(`/${project.id}/recipe`, 'PUT', { recipe_id: recipe?.id || null })); }} />}
  </section>;
}
