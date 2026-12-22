import React, { useState, useCallback, useEffect, useRef } from 'react';
import { AppProvider, useApp } from './utils/AppContext';
import LoginPage from './pages/LoginPage';
import SetupPage from './pages/SetupPage';
import HomePage from './pages/HomePage';
import ProjectsPage from './pages/ProjectsPage';
import Library from './pages/Library';
import RecipeViewer from './pages/RecipeViewer';
import YarnLibrary from './pages/YarnLibrary';
import YarnViewer from './pages/YarnViewer';
import InventoryPage from './pages/InventoryPage';
import SettingsPage from './pages/SettingsPage';
import StatisticsPage from './pages/StatisticsPage';
import HelpPage from './pages/HelpPage';
import YarnUploadModal from './components/YarnUploadModal';
import ImportWizard from './components/ImportWizard';
import AppShell from './components/AppShell';
import AnnouncementModal from './components/AnnouncementModal';
import KnittingToolbar from './components/KnittingToolbar';
import WorkQueueDock from './components/WorkQueueDock';
import { getImportQueue, fetchPendingReleases, dismissRelease, fetchLatestRelease, fetchWorkQueue, cancelAIJob, dismissAIJob, fetchNavigationProgress, saveNavigationProgress } from './utils/api';
import './App.css';

const APP_RESUME_PREFIX = 'knitting_app_resume_v1';

function appResumeKey(user) {
  return `${APP_RESUME_PREFIX}_${user?.id || user?.username || 'guest'}`;
}

function saveAppResume(user, data) {
  if (!user || !data?.activeView) return;
  try {
    localStorage.setItem(appResumeKey(user), JSON.stringify({ ...data, updatedAt: Date.now() }));
  } catch (_) {}
}

function readAppResume(user) {
  if (!user) return null;
  try {
    const raw = localStorage.getItem(appResumeKey(user));
    return raw ? JSON.parse(raw) : null;
  } catch (_) {
    return null;
  }
}

function AppInner() {
  const { user, loading, setupRequired, t } = useApp();
  const [oidcResult, setOidcResult] = useState(() => new URLSearchParams(window.location.search).get('oidc'));
  const oidcLinkResult = ['linked', 'link_error', 'link_conflict'].includes(oidcResult) ? oidcResult : null;
  const clearOidcResult = () => {
    const url = new URL(window.location.href);
    url.searchParams.delete('oidc');
    window.history.replaceState(window.history.state, '', url);
    setOidcResult(null);
  };
  const [projectId, setProjectId] = useState(null);
  const [returnProjectId, setReturnProjectId] = useState(null);
  const [returnView, setReturnView] = useState('recipes');
  const [projectOrigin, setProjectOrigin] = useState(() => {
    try { return sessionStorage.getItem('knitting_project_origin') || 'projects'; } catch { return 'projects'; }
  });
  useEffect(() => { try { sessionStorage.setItem('knitting_project_origin', projectOrigin); } catch {} }, [projectOrigin]);
  const [activeView, setActiveView]           = useState('home');
  const [viewingRecipeId, setViewingRecipeId] = useState(null);
  const [viewingYarnId, setViewingYarnId]     = useState(null);
  const [yarnUploadOpen, setYarnUploadOpen]   = useState(false);
  const [importOpen, setImportOpen]           = useState(false);
  const [importCount, setImportCount]         = useState(0);
  const [showSettings, setShowSettings]       = useState(false);
  const [showStats, setShowStats]             = useState(false);
  const [showHelp, setShowHelp]               = useState(false);
  const [refreshKey, setRefreshKey]           = useState(0);
  const [yarnRefreshKey, setYarnRefreshKey]   = useState(0);
  const [inventoryAddRequest, setInventoryAddRequest] = useState(null);
  const [inventoryRefreshKey, setInventoryRefreshKey] = useState(0);
  const [workQueue, setWorkQueue]         = useState(null);
  const [recipeInitialView, setRecipeInitialView] = useState('original');
  const [globalToolsOpen, setGlobalToolsOpen] = useState(false);
  const resumeCheckedRef = useRef(false);

  const checkImport = useCallback(() => {
    getImportQueue().then(r => setImportCount(r.count || 0)).catch(() => {});
  }, []);

  const refreshWorkQueue = useCallback(() => {
    if (!user) return;
    fetchWorkQueue()
      .then(data => {
        setWorkQueue(data);
        setImportCount(data?.imports?.count || 0);
      })
      .catch(() => {});
  }, [user]);

  const persistAppLocation = useCallback((data) => {
    if (!user || !data?.activeView) return;
    const payload = {
      activeView: data.activeView,
      recipeId: data.recipeId || '',
      initialViewMode: data.initialViewMode || 'original',
      yarnId: data.yarnId || '',
      projectId: data.projectId || '',
      returnView: data.returnView || 'recipes',
      returnProjectId: data.returnProjectId || '',
    };
    saveAppResume(user, payload);
    saveNavigationProgress(payload).catch(() => {});
  }, [user]);

  // ── GitHub release notes ──────────────────────────────────────────────────
  const [pendingReleases, setPendingReleases] = useState([]);
  const [latestRelease, setLatestRelease] = useState(null);

  const handleDismissReleases = useCallback(async () => {
    for (const release of pendingReleases) {
      await dismissRelease(release.id).catch(() => {});
    }
    setPendingReleases([]);
  }, [pendingReleases]);

  // Only poll import queue once user is confirmed logged in.
  useEffect(() => { if (user) { checkImport(); refreshWorkQueue(); } }, [user, checkImport, refreshWorkQueue]);

  useEffect(() => {
    if (!user) {
      setWorkQueue(null);
      return undefined;
    }
    const timer = setInterval(refreshWorkQueue, 3000);
    return () => clearInterval(timer);
  }, [user, refreshWorkQueue]);

  // Fetch cached release notes once the user logs in
  useEffect(() => {
    if (user) {
      const loadReleases = () => {
        fetchPendingReleases()
          .then(data => setPendingReleases(data || []))
          .catch(() => {});
        fetchLatestRelease()
          .then(data => setLatestRelease(data?.release || null))
          .catch(() => {});
      };
      loadReleases();
      const retry = setTimeout(loadReleases, 8000);
      const timer = setInterval(loadReleases, 15 * 60 * 1000);
      return () => {
        clearTimeout(retry);
        clearInterval(timer);
      };
    } else {
      setPendingReleases([]);
      setLatestRelease(null);
    }
    return undefined;
  }, [user]);

  const handleNavigate = (view) => {
    if (oidcLinkResult) clearOidcResult();
    setProjectId(null);
    setReturnView('recipes');
    setActiveView(view);
    setViewingRecipeId(null);
    setViewingYarnId(null);
    setRecipeInitialView('original');
    setShowStats(false);
    setShowSettings(false);
    setShowHelp(false);
    persistAppLocation({ activeView: view });
  };

  const navigateApp = async (view) => {
    const request = new CustomEvent('project-navigation-request', { cancelable: true, detail: { pending: [] } });
    if (!window.dispatchEvent(request)) return;
    try { await Promise.all(request.detail.pending); } catch { return; }
    if (view === 'projects') setProjectOrigin('projects');
    if (view === 'settings') {
      setShowSettings(true);
      setShowStats(false);
      setShowHelp(false);
      setViewingRecipeId(null);
      setViewingYarnId(null);
      persistAppLocation({ activeView: 'settings' });
      return;
    }
    if (view === 'stats') {
      setShowStats(true);
      setShowSettings(false);
      setShowHelp(false);
      setViewingRecipeId(null);
      setViewingYarnId(null);
      persistAppLocation({ activeView: 'stats' });
      return;
    }
    if (view === 'help') {
      setShowHelp(true);
      setShowSettings(false);
      setShowStats(false);
      setViewingRecipeId(null);
      setViewingYarnId(null);
      persistAppLocation({ activeView: 'help' });
      return;
    }
    handleNavigate(view);
  };

  const openRecipe = (id, initialView = 'original', project = null, origin = null) => {
    const destination = origin || { view: project ? 'projects' : 'recipes', projectId: project?.id || null };
    setReturnProjectId(destination.projectId || null);
    setProjectId(project?.id || null);
    setReturnView(destination.view);
    setActiveView('recipes');
    setGlobalToolsOpen(false);
    setShowSettings(false);
    setShowStats(false);
    setShowHelp(false);
    setRecipeInitialView(initialView);
    setViewingRecipeId(id);
    persistAppLocation({ activeView: 'recipes', recipeId: id, initialViewMode: initialView, projectId: project?.id, returnView: destination.view, returnProjectId: destination.projectId });
  };

  const selectProject = (id) => {
    setProjectId(id); setActiveView('projects'); setViewingRecipeId(null);
    persistAppLocation({ activeView: 'projects', projectId: id });
  };
  const backFromRecipe = () => {
    setViewingRecipeId(null); setActiveView(returnView);
    setProjectId(returnView === 'projects' ? returnProjectId : null);
    persistAppLocation({ activeView: returnView, projectId: returnView === 'projects' ? returnProjectId : null });
  };

  const openYarn = (id) => {
    setActiveView('yarnDatabase');
    setViewingYarnId(id);
    persistAppLocation({ activeView: 'yarnDatabase', yarnId: id });
  };

  const handleImportRecipe = () => {
    setActiveView('recipes');
    setViewingRecipeId(null);
    setRecipeInitialView('original');
    setImportOpen(true);
    persistAppLocation({ activeView: 'recipes' });
  };

  const handleImportFolder = () => {
    handleImportRecipe();
  };

  const handleAddYarn = () => {
    setActiveView('inventory');
    setViewingYarnId(null);
    setYarnUploadOpen(true);
    persistAppLocation({ activeView: 'inventory' });
  };

  const handleAddTool = () => {
    setActiveView('inventory');
    setViewingRecipeId(null);
    setViewingYarnId(null);
    setShowSettings(false);
    setShowStats(false);
    setShowHelp(false);
    setInventoryAddRequest({ type: 'tool', nonce: Date.now() });
    persistAppLocation({ activeView: 'inventory' });
  };

  useEffect(() => {
    if (!user) {
      resumeCheckedRef.current = false;
      return;
    }
    if (resumeCheckedRef.current) return;
    resumeCheckedRef.current = true;
    if (oidcLinkResult) {
      setShowSettings(true);
      return;
    }
    let cancelled = false;
    const applySaved = (saved) => {
      if (!saved?.activeView || cancelled) return;
      setShowSettings(saved.activeView === 'settings');
      setShowStats(saved.activeView === 'stats');
      setShowHelp(saved.activeView === 'help');
      if (saved.activeView === 'settings' || saved.activeView === 'stats' || saved.activeView === 'help') {
        setViewingRecipeId(null);
        setViewingYarnId(null);
        return;
      }
      setProjectId(saved.projectId || null);
      setReturnView(saved.returnView || 'recipes');
      setReturnProjectId(saved.returnProjectId === undefined ? saved.projectId || null : saved.returnProjectId || null);
      setActiveView(saved.activeView);
      setViewingRecipeId(saved.activeView === 'recipes' && saved.recipeId ? saved.recipeId : null);
      setViewingYarnId(saved.activeView === 'yarnDatabase' && saved.yarnId ? saved.yarnId : null);
      setRecipeInitialView(saved.initialViewMode || 'original');
    };
    fetchNavigationProgress()
      .then(saved => applySaved(saved?.exists ? saved : readAppResume(user)))
      .catch(() => applySaved(readAppResume(user)));
    return () => { cancelled = true; };
  }, [user, oidcLinkResult]);

  // Mounted as the second child of every `.app` branch (with a stable key) so the
  // settings/stats/help early returns reconcile it to the same instance instead of
  // remounting — the panel must survive navigation with its state intact.
  const globalToolsPanel = (
    <KnittingToolbar
      key="global-tools"
      scope="global"
      t={t}
      open={globalToolsOpen}
      onClose={() => setGlobalToolsOpen(false)}
    />
  );

  if (loading) return (
    <div style={{ display:'flex', alignItems:'center', justifyContent:'center', height:'100vh', background:'var(--bg-primary)' }}>
      <div style={{ width:36, height:36, border:'3px solid var(--border)', borderTopColor:'var(--terracotta)', borderRadius:'50%', animation:'spin 0.8s linear infinite' }} />
    </div>
  );

  if (setupRequired) return <SetupPage />;
  if (!user) return <LoginPage oidcResult={oidcResult} clearOidcResult={clearOidcResult} />;

  if (showSettings) return (
    <div className="app">
      <AppShell
        activeView="settings"
        latestRelease={latestRelease}
        onNavigate={navigateApp}
        onAddRecipe={handleImportRecipe}
        onImportFolder={handleImportFolder}
        onImportRecipe={handleImportRecipe}
        onAddYarn={handleAddYarn}
        onAddTool={handleAddTool}
        queue={workQueue}
        onOpenImport={() => setImportOpen(true)}
        onOpenRecipe={(id, initialView = 'text') => openRecipe(id, initialView)}
        onCancelAI={async (id) => { await cancelAIJob(id).catch(() => {}); refreshWorkQueue(); }}
        onDismissAI={async (id) => { await dismissAIJob(id).catch(() => {}); refreshWorkQueue(); }}
        onOpenTools={() => setGlobalToolsOpen(true)}
        toolsOpen={globalToolsOpen}
      >
        <SettingsPage oidcResult={oidcLinkResult} onBack={() => {
          if (oidcLinkResult) clearOidcResult();
          setShowSettings(false);
        }} />
      </AppShell>
      {globalToolsPanel}
      {pendingReleases.length > 0 && (
        <AnnouncementModal
          announcements={pendingReleases}
          onDismiss={handleDismissReleases}
        />
      )}
    </div>
  );

  if (showStats) return (
    <div className="app">
      <AppShell
        activeView="stats"
        latestRelease={latestRelease}
        onNavigate={navigateApp}
        onAddRecipe={handleImportRecipe}
        onImportFolder={handleImportFolder}
        onImportRecipe={handleImportRecipe}
        onAddYarn={handleAddYarn}
        onAddTool={handleAddTool}
        queue={workQueue}
        onOpenImport={() => setImportOpen(true)}
        onOpenRecipe={(id, initialView = 'text') => openRecipe(id, initialView)}
        onCancelAI={async (id) => { await cancelAIJob(id).catch(() => {}); refreshWorkQueue(); }}
        onDismissAI={async (id) => { await dismissAIJob(id).catch(() => {}); refreshWorkQueue(); }}
        onOpenTools={() => setGlobalToolsOpen(true)}
        toolsOpen={globalToolsOpen}
      >
        <StatisticsPage />
      </AppShell>
      {globalToolsPanel}
    </div>
  );

  if (showHelp) return (
    <div className="app">
      <AppShell
        activeView="help"
        latestRelease={latestRelease}
        onNavigate={navigateApp}
        onAddRecipe={handleImportRecipe}
        onImportFolder={handleImportFolder}
        onImportRecipe={handleImportRecipe}
        onAddYarn={handleAddYarn}
        onAddTool={handleAddTool}
        queue={workQueue}
        onOpenImport={() => setImportOpen(true)}
        onOpenRecipe={(id, initialView = 'text') => openRecipe(id, initialView)}
        onCancelAI={async (id) => { await cancelAIJob(id).catch(() => {}); refreshWorkQueue(); }}
        onDismissAI={async (id) => { await dismissAIJob(id).catch(() => {}); refreshWorkQueue(); }}
        onOpenTools={() => setGlobalToolsOpen(true)}
        toolsOpen={globalToolsOpen}
      >
        <HelpPage onBack={() => setShowHelp(false)} />
      </AppShell>
      {globalToolsPanel}
    </div>
  );

  return (
    <div className="app">
      <AppShell
        activeView={activeView}
        latestRelease={latestRelease}
        recipeMode={activeView === 'recipes' && Boolean(viewingRecipeId)}
        onNavigate={navigateApp}
        onAddRecipe={handleImportRecipe}
        onImportFolder={handleImportFolder}
        onImportRecipe={handleImportRecipe}
        onAddYarn={handleAddYarn}
        onAddTool={handleAddTool}
        onRecipeBack={backFromRecipe}
        recipeBackLabel={returnView === 'projects' ? t('projectsTitle') : returnView === 'home' ? t('navHome') : t('backToLibrary')}
        queue={workQueue}
        onOpenImport={() => setImportOpen(true)}
        onOpenRecipe={(id, initialView = 'text') => openRecipe(id, initialView)}
        onCancelAI={async (id) => { await cancelAIJob(id).catch(() => {}); refreshWorkQueue(); }}
        onDismissAI={async (id) => { await dismissAIJob(id).catch(() => {}); refreshWorkQueue(); }}
        onOpenTools={() => setGlobalToolsOpen(true)}
        toolsOpen={globalToolsOpen}
      >

        {activeView === 'home' && (
          <HomePage
            onOpenRecipe={openRecipe}
            onOpenProject={p => { setProjectOrigin('home'); selectProject(p.id); }}
            onNavigate={navigateApp}
            onAddRecipe={handleImportRecipe}
            latestRelease={latestRelease}
            workQueueDock={(
              <WorkQueueDock
                queue={workQueue}
                variant="mobile"
                onOpenImport={() => setImportOpen(true)}
                onOpenRecipe={(id, initialView = 'text') => openRecipe(id, initialView)}
                onCancelAI={async (id) => { await cancelAIJob(id).catch(() => {}); refreshWorkQueue(); }}
                onDismissAI={async (id) => { await dismissAIJob(id).catch(() => {}); refreshWorkQueue(); }}
              />
            )}
          />
        )}

        {/* ── Recipes ── */}
        {activeView === 'projects' && <ProjectsPage projectId={projectId} backLabel={projectOrigin === 'home' ? t('navHome') : t('projectsTitle')} onSelect={id => { if (!id && projectOrigin === 'home') navigateApp('home'); else selectProject(id); }} onOpenRecipe={(p, fromList = false) => openRecipe(p.recipe.id, 'original', p, { view: 'projects', projectId: fromList ? null : p.id })} />}
        {activeView === 'recipes' && (
          viewingRecipeId ? (
            <RecipeViewer
              selectedProjectId={projectId}
              recipeId={viewingRecipeId}
              backLabel={returnView === 'projects' ? t('projectsTitle') : returnView === 'home' ? t('navHome') : t('backToLibrary')}
              initialViewMode={recipeInitialView}
              onBack={backFromRecipe}
              onOpenProject={id => { setProjectOrigin('projects'); selectProject(id); }}
              onDeleted={() => { setViewingRecipeId(null); setRefreshKey(k => k + 1); persistAppLocation({ activeView: 'recipes' }); }}
              onTextJobQueued={refreshWorkQueue}
            />
          ) : (
            <Library
              refreshKey={refreshKey}
              onRecipeClick={(id) => openRecipe(id, 'original')}
              onUploadClick={handleImportRecipe}
            />
          )
        )}

        {/* ── Inventory ── */}
        {activeView === 'inventory' && (
          <InventoryPage
            onRequestAddYarn={handleAddYarn}
            addRequest={inventoryAddRequest}
            refreshKey={inventoryRefreshKey}
            onYarnClick={openYarn}
          />
        )}

        {/* ── Yarn/thread detail, opened from the merged Inventory ── */}
        {activeView === 'yarnDatabase' && (
          viewingYarnId ? (
            <YarnViewer
              yarnId={viewingYarnId}
              onBack={() => { setActiveView('inventory'); setViewingYarnId(null); persistAppLocation({ activeView: 'inventory' }); }}
              onDeleted={() => {
                setActiveView('inventory');
                setViewingYarnId(null);
                setYarnRefreshKey(k => k + 1);
                setInventoryRefreshKey(k => k + 1);
                persistAppLocation({ activeView: 'inventory' });
              }}
            />
          ) : (
            <YarnLibrary
              key={yarnRefreshKey}
              onYarnClick={openYarn}
            />
          )
        )}

      </AppShell>
      {globalToolsPanel}

      {yarnUploadOpen && (
        <YarnUploadModal
          allowStockQuantity
          onClose={() => setYarnUploadOpen(false)}
          onSuccess={() => {
            setYarnUploadOpen(false);
            setYarnRefreshKey(k => k + 1);
            setInventoryRefreshKey(k => k + 1);
            setActiveView('inventory');
          }}
        />
      )}
      {importOpen && (
        <ImportWizard
          onClose={() => { setImportOpen(false); checkImport(); refreshWorkQueue(); }}
          onRecipeAdded={() => { setRefreshKey(k => k + 1); checkImport(); refreshWorkQueue(); }}
        />
      )}

      {/* Announcement popup — shown once per push to all users */}
      {pendingReleases.length > 0 && (
        <AnnouncementModal
          announcements={pendingReleases}
          onDismiss={handleDismissReleases}
        />
      )}
    </div>
  );
}

export default function App() {
  return <AppProvider><AppInner /></AppProvider>;
}
