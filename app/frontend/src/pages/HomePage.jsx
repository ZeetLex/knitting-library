import React, { useCallback, useEffect, useMemo, useState, useRef } from 'react';
import {
  Activity, BookOpen, CheckCircle, Dice5,
  FolderOpen, Github, Package, Play, Sparkles, Star, X, ChevronRight,
} from 'lucide-react';
import { useApp } from '../utils/AppContext';
import { fetchRecipes, fetchStats, thumbnailUrl } from '../utils/api';
import { getLanguageLocale } from '../utils/translations';
import AppBrand from '../components/AppBrand';
import './HomePage.css';
import { projectDate } from '../utils/projectTime.mjs';
import { fetchProjects } from '../utils/api';

function fmtDate(iso, language) {
  if (!iso) return '';
  return new Date(iso).toLocaleDateString(getLanguageLocale(language), {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

function StatBubble({ icon, value, label }) {
  return (
    <div className="home-stat">
      <div className="home-stat-icon">{icon}</div>
      <strong>{value ?? '0'}</strong>
      <span>{label}</span>
    </div>
  );
}

function MiniRecipeCard({ recipe, mode, onOpen }) {
  const { t, language } = useApp();
  const [imgError, setImgError] = useState(false);
  const status = recipe.project_status || 'none';
  const showRating = mode === 'finished';
  const hasRating = recipe.avg_score != null;

  return (
    <button className={`home-recipe-card home-recipe-card--${mode}`} onClick={() => onOpen(recipe.id)}>
      <div className="home-recipe-thumb">
        {recipe.thumbnail_path && !imgError ? (
          <img
            src={thumbnailUrl(recipe.id, recipe.thumbnail_version)}
            alt={recipe.title}
            loading="lazy"
            onError={() => setImgError(true)}
          />
        ) : (
          <span>{recipe.file_type === 'pdf' ? 'PDF' : 'IMG'}</span>
        )}
      </div>
      <div className="home-recipe-copy">
        <div className="home-recipe-meta-row">
          <span className="home-recipe-kicker">
            {mode === 'active' && <><Play size={12} /> {t('projectActive')}</>}
            {mode === 'finished' && <><CheckCircle size={12} /> {t('projectFinished')}</>}
            {mode === 'discover' && <><Sparkles size={12} /> {status === 'none' ? t('projectNone') : t('navInspiration')}</>}
          </span>
          {showRating && (
            <span className={`home-recipe-score ${hasRating ? '' : 'home-recipe-score--empty'}`}>
              <Star size={12} fill={hasRating ? 'currentColor' : 'none'} />
              {hasRating ? recipe.avg_score : t('projectNotRated')}
            </span>
          )}
        </div>
        <strong>{recipe.title}</strong>
        {recipe.categories?.length > 0 && <span>{recipe.categories.slice(0, 2).join(' · ')}</span>}
        {status === 'active' && <span>{t('startedBy')}: {recipe.active_username || t('unknownUser')}</span>}
        {recipe.active_started_at && <span>{t('startedAt')}: {fmtDate(recipe.active_started_at, language)}</span>}
        {status === 'finished' && <span>{t('finishedBy')}: {recipe.finished_username || t('unknownUser')}</span>}
        {recipe.finished_at && <span>{t('finishedAt')}: {fmtDate(recipe.finished_at, language)}</span>}
      </div>
    </button>
  );
}

function HomeProjectCard({ project, onOpen }) {
  const { t, language } = useApp();
  const [broken, setBroken] = useState(false);
  useEffect(() => setBroken(false), [project.recipe?.id, project.recipe?.thumbnail_version]);
  return <button className="home-recipe-card home-project-card" aria-haspopup={!project.finished_at && project.recipe ? 'dialog' : undefined} onClick={() => onOpen(project)}>
    <div className="home-recipe-thumb"><img alt="" loading="lazy"
      src={project.recipe?.thumbnail_path && !broken ? thumbnailUrl(project.recipe.id, project.recipe.thumbnail_version) : '/images/project-placeholder.jpg'}
      onError={() => setBroken(true)} /></div>
    <div className="home-recipe-copy">
      <div className="home-recipe-meta-row"><span className="home-recipe-kicker">{project.finished_at ? <CheckCircle size={12} /> : <Play size={12} />}{t(project.finished_at ? 'projectFinished' : 'projectActive')}</span></div>
      <strong title={project.name}>{project.name}</strong>
      <span>{t('startedBy')}: {project.username || t('unknownUser')}</span>
      <span>{t(project.finished_at ? 'finishedAt' : 'startedAt')}: {projectDate(project.finished_at || project.started_at).toLocaleDateString(getLanguageLocale(language))}</span>
    </div>
  </button>;
}

function HomeProjectChooser({ project, onClose, onProject, onRecipe, t }) {
  const dialogRef = useRef(null);
  useEffect(() => {
    const dialog = dialogRef.current;
    const previousOverflow = document.body.style.overflow;
    const previousFocus = document.activeElement;
    document.body.style.overflow = 'hidden';
    dialog.showModal();
    dialog.querySelector('.home-project-chooser-actions button:last-child')?.focus();
    return () => {
      dialog.close();
      document.body.style.overflow = previousOverflow;
      if (previousFocus?.isConnected) previousFocus.focus({ preventScroll: true });
    };
  }, []);
  const dismissBackdrop = event => {
    if (event.target !== event.currentTarget) return;
    const rect = event.currentTarget.getBoundingClientRect();
    if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) onClose();
  };
  const keepFocusInside = event => {
    if (event.key !== 'Tab') return;
    const controls = [...event.currentTarget.querySelectorAll('button:not(:disabled)')];
    const first = controls[0], last = controls[controls.length - 1];
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
    if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
  };
  return <dialog ref={dialogRef} className="home-project-chooser" aria-labelledby="home-project-chooser-title"
    onKeyDown={keepFocusInside} onCancel={e => { e.preventDefault(); onClose(); }} onClick={dismissBackdrop}>
    <button className="home-project-chooser-close" onClick={onClose} aria-label={t('cancel')}><X size={19} /></button>
    <p>{t('homeProjectChooseView')}</p>
    <h2 id="home-project-chooser-title">{project.name}</h2>
    <div className="home-project-chooser-actions">
      <button onClick={onRecipe}><BookOpen size={23} /><span>{t('projectOpenRecipe')}</span><ChevronRight size={19} /></button>
      <button onClick={onProject}><FolderOpen size={23} /><span>{t('projectOpen')}</span><ChevronRight size={19} /></button>
    </div>
  </dialog>;
}

function MobileLatestRelease({ release }) {
  const { t } = useApp();
  if (!release) return null;
  const title = release.title || release.name || release.tag_name || t('githubReleaseNotes');
  const url = release.html_url || 'https://github.com/ZeetLex/knitting-library/releases';
  return (
    <a className="home-latest-release" href={url} target="_blank" rel="noreferrer">
      <Github size={15} />
      <span>{release.prerelease ? t('releasePrerelease') : t('latestRelease')}</span>
      <strong>{title}</strong>
    </a>
  );
}

function HomeProjectPanel({ onOpenProject, panelKey, panel, loading, onOpenRecipe, onNavigate, onAddRecipe, onShuffle, t }) {
  const action = panelKey === 'active' ? () => onNavigate('projects') : panelKey === 'discover' ? onShuffle : onAddRecipe;
  const actionLabel = panelKey === 'active' ? t('homeBrowseRecipes') : panelKey === 'discover' ? t('homeShuffle') : t('addRecipe');

  return (
    <section className={`home-project-column home-project-column--${panel.mode}`}>
      <div className="home-column-top">
        <div>
          <p className="home-section-kicker">{panel.title}</p>
          <h2>{panel.title}</h2>
        </div>
        {panelKey === 'discover' && (
          <button className="home-column-icon-btn" onClick={onShuffle} title={t('homeShuffle')} aria-label={t('homeShuffle')}>
            <Dice5 size={17} />
          </button>
        )}
      </div>

      <div className="home-column-list">
        {loading ? (
          Array.from({ length: 3 }).map((_, i) => <div key={i} className="home-card-skeleton skeleton" />)
        ) : panel.items.length > 0 ? (
          panel.items.slice(0, 6).map(recipe => recipe.started_at ? (
            <HomeProjectCard key={recipe.id} project={recipe} onOpen={onOpenProject} />
          ) : (
            <MiniRecipeCard
              key={recipe.id}
              recipe={recipe}
              mode={panel.mode}
              onOpen={onOpenRecipe}
            />
          ))
        ) : (
          <div className="home-empty home-empty--column">
            <FolderOpen size={28} />
            <p>{panel.empty}</p>
            <button onClick={action}>{actionLabel}</button>
          </div>
        )}
      </div>
    </section>
  );
}

export default function HomePage({ onOpenProject, onOpenRecipe, onNavigate, onAddRecipe, latestRelease, workQueueDock }) {
  const { t } = useApp();
  const [stats, setStats] = useState(null);
  const [active, setActive] = useState([]);
  const [finished, setFinished] = useState([]);
  const [randomPool, setRandomPool] = useState([]);
  const [loading, setLoading] = useState(true);
  const [panel, setPanel] = useState('active');
  const [randomSeed, setRandomSeed] = useState(0);
  const [choosingProject, setChoosingProject] = useState(null);
  const openHomeProject = project => {
    if (!project.finished_at && project.recipe) setChoosingProject(project);
    else onOpenProject(project);
  };

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [statsData, activeData, recipesData] = await Promise.all([
        fetchStats().catch(() => null),
        fetchProjects(),
        fetchRecipes({ per_page: 80 }).catch(() => ({ recipes: [] })),
      ]);
      setStats(statsData);
      setActive(activeData.projects.filter(p => !p.archived_at && !p.finished_at));
      setFinished(activeData.projects.filter(p => !p.archived_at && p.finished_at));
      setRandomPool(recipesData.recipes || []);
    } catch (error) {
      console.error(error);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const discoverRecipes = useMemo(() => {
    const unfinished = randomPool.filter(r => (r.project_status || 'none') !== 'finished');
    const fallback = randomPool.filter(r => (r.project_status || 'none') === 'finished');
    const source = unfinished.length >= 3 ? unfinished : [...unfinished, ...fallback];
    return [...source]
      .sort((a, b) => {
        const av = Math.sin((a.id || '').split('').reduce((sum, ch) => sum + ch.charCodeAt(0), randomSeed));
        const bv = Math.sin((b.id || '').split('').reduce((sum, ch) => sum + ch.charCodeAt(0), randomSeed + 9));
        return av - bv;
      })
      .slice(0, 10);
  }, [randomPool, randomSeed]);

  const panels = {
    active: { title: t('homeActiveProjects'), items: active, empty: t('homeNoActive'), mode: 'active' },
    finished: { title: t('homeFinishedProjects'), items: finished, empty: t('homeNoFinished'), mode: 'finished' },
    discover: { title: t('homeDiscover'), items: discoverRecipes, empty: t('homeNoDiscover'), mode: 'discover' },
  };
  const current = panels[panel];
  const shuffleDiscover = () => setRandomSeed(s => s + 1);

  return (
    <div className="home-page">
      <section className="home-hero">
        <MobileLatestRelease release={latestRelease} />
        <div className="home-brand-hero">
          <AppBrand variant="home" />
        </div>
        <div className="home-botanical home-botanical--desktop" aria-hidden="true">
          <span className="home-stem home-stem--one" />
          <span className="home-stem home-stem--two" />
          <span className="home-leaf home-leaf--one" />
          <span className="home-leaf home-leaf--two" />
          <span className="home-leaf home-leaf--three" />
          <span className="home-bloom home-bloom--one" />
          <span className="home-bloom home-bloom--two" />
        </div>
      </section>

      <section className="home-stats" aria-label={t('statistics')}>
        <StatBubble icon={<BookOpen size={22} />} value={stats?.recipes} label={t('statsRecipes')} />
        <StatBubble icon={<Activity size={22} />} value={stats?.active_projects} label={t('statsActive')} />
        <StatBubble icon={<Package size={22} />} value={stats?.inventory_items} label={t('statsInventory')} />
        <StatBubble icon={<CheckCircle size={22} />} value={stats?.finished_projects} label={t('statsFinished')} />
      </section>

      {workQueueDock}

      <section className="home-projects">
        <div className="home-slider-top">
          <div>
            <p className="home-section-kicker">{t('homeToday')}</p>
            <h1>{current.title}</h1>
          </div>
          {panel === 'discover' && (
            <button className="home-shuffle" onClick={shuffleDiscover}>
              <Dice5 size={17} />
              <span>{t('homeShuffle')}</span>
            </button>
          )}
        </div>

        <div className="home-segmented" role="tablist" aria-label={t('homeProjectViews')}>
          {Object.keys(panels).map(key => (
            <button
              key={key}
              className={panel === key ? 'active' : ''}
              onClick={() => setPanel(key)}
            >
              {panels[key].title}
            </button>
          ))}
        </div>

        <div className="home-card-strip">
          {loading ? (
            Array.from({ length: 3 }).map((_, i) => <div key={i} className="home-card-skeleton skeleton" />)
          ) : current.items.length > 0 ? (
            current.items.map(recipe => recipe.started_at ? <HomeProjectCard key={recipe.id} project={recipe} onOpen={openHomeProject} /> : (
              <MiniRecipeCard
                key={recipe.id}
                recipe={recipe}
                mode={current.mode}
                onOpen={onOpenRecipe}
              />
            ))
          ) : (
            <div className="home-empty">
              <FolderOpen size={30} />
              <p>{current.empty}</p>
              <button onClick={panel === 'active' ? () => onNavigate('projects') : onAddRecipe}>
                {panel === 'active' ? t('homeBrowseRecipes') : t('addRecipe')}
              </button>
            </div>
          )}
        </div>

        <div className="home-project-columns">
          {Object.entries(panels).map(([key, projectPanel]) => (
            <HomeProjectPanel
              key={key}
              panelKey={key}
              panel={projectPanel}
              onOpenProject={openHomeProject}
              loading={loading}
              onOpenRecipe={onOpenRecipe}
              onNavigate={onNavigate}
              onAddRecipe={onAddRecipe}
              onShuffle={shuffleDiscover}
              t={t}
            />
          ))}
        </div>
      </section>
      {choosingProject && <HomeProjectChooser project={choosingProject} t={t} onClose={() => setChoosingProject(null)}
        onProject={() => { setChoosingProject(null); onOpenProject(choosingProject); }}
        onRecipe={() => { setChoosingProject(null); onOpenRecipe(choosingProject.recipe.id, 'original', choosingProject, { view: 'home', projectId: null }); }} />}
    </div>
  );
}
