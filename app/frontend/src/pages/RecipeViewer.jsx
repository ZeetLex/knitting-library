import GuidedPanel from '../guided/GuidedPanel';
import useGuidedStatus from '../guided/useGuidedStatus';
import React, { useState, useEffect, useLayoutEffect, useRef, useCallback } from 'react';
import { ListChecks, ArrowLeft, ChevronLeft, ChevronRight, ChevronUp, ChevronDown, ZoomIn, ZoomOut, Maximize2, Pencil, Trash2, Tag, FolderOpen, X, Image as LucideImage, Download, GripVertical, RotateCw, RotateCcw, Scissors, ImagePlus, SlidersHorizontal, FileText, Info, Sparkles, Save, Grid3X3, CheckCircle2, Clock3, Minus, Plus, Wrench } from 'lucide-react';
import { useApp } from '../utils/AppContext';
import { fetchRecipe, deleteRecipe, updateRecipe, pdfUrl, imageUrl, fetchPdfPages, convertPdf, convertImagesToPdf, pdfPageUrl, setThumbnail, thumbnailUrl, downloadUrl, rotateImage, deleteRecipeImage, cropImage, addImagesToRecipe, adjustImage, restoreOriginalImage, fetchTextVersion, fetchViewerProgress, saveViewerProgress as saveViewerProgressApi, saveTextVersion, createTextVersionJob, fetchReviewSession, fetchWorkQueue, saveReviewPage, pauseReviewSession, cancelReviewSession, completeReviewSession, createReviewDiagram, createReviewLegend, reviewAssetUrl } from '../utils/api';
import { clampIndex, createLatestPayloadThrottle, mergeLocalViewerPresentation, normalizeViewerResume, pdfPagesReadyForAnchor, pdfScrollTopForAnchor, readViewerResume, recipeViewAvailability, resolveRecipeSourceMode, resolveViewerResume, viewerResumeKey } from '../utils/viewerResume.mjs';
import { ImageAnnotationCanvas } from '../components/AnnotationCanvas';
import ProjectStatus from '../components/ProjectStatus';
import RecipeToolbar from '../components/RecipeToolbar';
import { readingViewSelection } from '../utils/recipeToolbar.mjs';
import KnittingToolbar from '../components/KnittingToolbar';
import CropModal from '../components/CropModal';
import ReorderModal from '../components/ReorderModal';
import ImageAdjustPanel from '../components/ImageAdjustPanel';
import RepairPdfModal from '../components/RepairPdfModal';
import RecipeReader, { RecipeTextEditor } from '../components/RecipeReader';
import TaxonomyField from '../components/TaxonomyManager';
import { getLanguageLocale } from '../utils/translations';
import './RecipeViewer.css';
import { projectDate } from '../utils/projectTime.mjs';

export default function RecipeViewer({ recipeId, selectedProjectId, projectBar, backLabel, initialViewMode = 'original', onBack, onDeleted, onTextJobQueued }) {
  const { t, language, user, theme } = useApp();
  const initialResume = readViewerResume(user, recipeId);
  const initialState = normalizeViewerResume(initialResume, initialViewMode);
  const [rawRecipe, setRecipe] = useState(null);
  const selectedSession = rawRecipe?.sessions?.find(s => s.id === selectedProjectId);
  const recipe = selectedSession ? { ...rawRecipe, selected_project_id: selectedProjectId,
    project_status: selectedSession.finished_at ? 'finished' : 'active',
    active_session_id: selectedSession.id, active_started_at: selectedSession.started_at,
    active_username: selectedSession.username,
  } : selectedProjectId && rawRecipe ? { ...rawRecipe, selected_project_id: selectedProjectId, project_status: 'none', active_session_id: null, active_started_at: null } : rawRecipe;
  const [loading, setLoading]       = useState(true);
  const [error, setError]           = useState(null);
  const [imageIndex, setImageIndex] = useState(() => initialState.imageIndex);
  const [zoom, setZoom]             = useState(() => initialState.zoom);
  const [fullscreen, setFullscreen] = useState(() => initialState.fullscreen);
  const [editing, setEditing]       = useState(false);
  const [deleteConfirm, setDeleteConfirm] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [desktopInfoOpen, setDesktopInfoOpen] = useState(true);
  const [pdfPages, setPdfPages]     = useState([]);
  const [converting, setConverting] = useState(false);
  const [convertingImages, setConvertingImages] = useState(false);
  const [sourceMode, setSourceMode] = useState(initialState.sourceMode);
  const [thumbSet, setThumbSet]         = useState(null);  // filename of last set thumbnail
  const [thumbCacheBust, setThumbCacheBust] = useState(null); // timestamp to force browser re-fetch
  const [reordering, setReordering]     = useState(false);
  const [imageVersions, setImageVersions] = useState({}); // { filename: timestamp } for cache-busting after rotate
  const [deleteImageConfirm, setDeleteImageConfirm] = useState(false);
  const [cropOpen, setCropOpen] = useState(false);
  const [adjustOpen, setAdjustOpen] = useState(false);
  const [addingImages, setAddingImages] = useState(false);
  const [viewMode, setViewMode] = useState(initialState.viewMode);
  // The page canvas owns the safe areas too, so Safari never samples wallpaper
  // above or below a document. Restore the chosen wallpaper when leaving it.
  useLayoutEffect(() => {
    const root = document.documentElement;
    const previous = root.getAttribute('data-recipe-surface');
    root.setAttribute('data-recipe-surface', viewMode === 'original' ? 'document' : 'text');
    return () => {
      if (previous == null) root.removeAttribute('data-recipe-surface');
      else root.setAttribute('data-recipe-surface', previous);
    };
  }, [viewMode]);
  useEffect(() => {
    const meta = document.querySelector('meta[name="theme-color"]');
    if (!meta) return undefined;
    const previous = meta.getAttribute('content');
    // Read after the app's theme effect has updated the root CSS variables.
    const frame = requestAnimationFrame(() => {
      meta.setAttribute('content', getComputedStyle(document.documentElement).backgroundColor);
    });
    return () => {
      cancelAnimationFrame(frame);
      if (previous == null) meta.removeAttribute('content');
      else meta.setAttribute('content', previous);
    };
  }, [viewMode, theme]);
  const [textVersion, setTextVersion] = useState(null);
  const [aiEnabled, setAiEnabled] = useState(false);
  const guidedStatus = useGuidedStatus();
  const hasGuided = !!(guidedStatus?.enabled || guidedStatus?.has_saved_guides);
  const { showText: showTextView } = recipeViewAvailability(viewMode, aiEnabled, !!textVersion?.exists, hasGuided);
  const [textLoading, setTextLoading] = useState(false);
  const [reviewSession, setReviewSession] = useState(null);
  const [reviewLoading, setReviewLoading] = useState(false);
  const addImagesInputRef = useRef(null);
  // Controls panel: open by default on desktop, closed on mobile
  const [controlsOpen, setControlsOpen] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 641 : true
  );
  // Mobile bottom sheet: null = closed, 'info' | 'actions' = open panel.
  // The global AppShell mobile nav dispatches events to open these panels.
  const [mobilePanel, setMobilePanel] = useState(null);
  const [toolOpen, setToolOpen] = useState(false);
  const [mobileImageEditing, setMobileImageEditing] = useState(false);
  const [mobileImagesVisible, setMobileImagesVisible] = useState(initialState.mobileImagesVisible);
  const [panelDragY, setPanelDragY] = useState(0);
  const panelDragStartY = useRef(null);
  const touchStartX = useRef(null);
  const pendingScrollY = useRef(initialState.scrollY);
  const pendingPdfScrollY = useRef(initialState.pdfScrollY);
  const pendingPdfAnchor = useRef(initialState.pdfAnchor);
  const pendingTextScrollY = useRef(initialState.textScrollY);
  const lastTextScrollYRef = useRef(initialState.textScrollY || 0);
  const restoredScrollRef = useRef(false);
  const restoredPdfScrollRef = useRef(false);
  const restoredTextScrollRef = useRef(false);
  const textPanelRef = useRef(null);
  const guidedSourcePage = useRef(null);
  const pdfPagesRef = useRef(null);
  const lastPdfScrollYRef = useRef(initialState.pdfScrollY || 0);
  const lastPdfAnchorRef = useRef(initialState.pdfAnchor);
  const serverProgressThrottleRef = useRef(null);
  const serverProgressThrottleKeyRef = useRef('');
  const progressRevisionRef = useRef(initialState.revision || 0);
  const viewerStateRef = useRef(null);
  viewerStateRef.current = { viewMode, sourceMode, imageIndex, zoom, mobileImagesVisible, fullscreen };

  useEffect(() => {
    const openPanel = (event) => {
      setPanelDragY(0);
      setMobileImageEditing(false);
      setToolOpen(false);
      setMobilePanel(prev => prev === event.detail ? null : event.detail);
    };
    const openTools = () => {
      setPanelDragY(0);
      setMobileImageEditing(false);
      setMobilePanel(null);
      setMobileImagesVisible(false);
      setToolOpen(true);
    };
    window.addEventListener('knitting-recipe-mobile-panel', openPanel);
    window.addEventListener('knitting-recipe-open-tools', openTools);
    return () => {
      window.removeEventListener('knitting-recipe-mobile-panel', openPanel);
      window.removeEventListener('knitting-recipe-open-tools', openTools);
    };
  }, []);

  useEffect(() => {
    const handleProjectAction = () => {
      if ((recipe?.project_status || 'none') === 'none') {
        window.dispatchEvent(new CustomEvent('knitting-recipe-start-project'));
        return;
      }
      setPanelDragY(0);
      setMobileImageEditing(false);
      setToolOpen(false);
      setMobileImagesVisible(false);
      setMobilePanel(panel => panel === 'info' ? null : 'info');
    };
    const handleImageToggle = () => {
      if (recipe?.file_type !== 'images' || (recipe.images || []).length <= 1) return;
      setMobileImageEditing(false);
      setToolOpen(false);
      setMobilePanel(null);
      setMobileImagesVisible(visible => !visible);
    };
    window.addEventListener('knitting-recipe-project-action', handleProjectAction);
    window.addEventListener('knitting-recipe-toggle-images', handleImageToggle);
    return () => {
      window.removeEventListener('knitting-recipe-project-action', handleProjectAction);
      window.removeEventListener('knitting-recipe-toggle-images', handleImageToggle);
    };
  }, [recipe?.project_status, recipe?.file_type, recipe?.images?.length]);

  const beginPanelDrag = (event) => {
    panelDragStartY.current = event.clientY;
    setPanelDragY(0);
    event.currentTarget.setPointerCapture?.(event.pointerId);
  };

  const movePanelDrag = (event) => {
    if (panelDragStartY.current == null) return;
    setPanelDragY(Math.max(0, event.clientY - panelDragStartY.current));
  };

  const endPanelDrag = () => {
    if (panelDragStartY.current == null) return;
    if (panelDragY > 70) setMobilePanel(null);
    setPanelDragY(0);
    panelDragStartY.current = null;
  };

  const applyPdfInvalidation = (result) => {
    if (!result?.pdf_invalidated) return;
    setPdfPages([]);
    setRecipe(current => ({ ...current, has_pdf: false, pdf_generated: false, preferred_source: 'images' }));
    setSourceMode('images');
  };

  const handleSetThumbnail = async (source, filename) => {
    try {
      const result = await setThumbnail(recipeId, source, filename);
      // Update the recipe's thumbnail_version in local state so the sidebar
      // cover preview re-fetches immediately without needing a page reload.
      if (result.thumbnail_version !== undefined) {
        setRecipe(r => ({ ...r, thumbnail_version: result.thumbnail_version }));
      }
      setThumbCacheBust(Date.now());
      setThumbSet(filename);
      setTimeout(() => setThumbSet(null), 2500);
    } catch (e) {
      alert('Could not update cover image.');
    }
  };

  const handleRotate = async (direction) => {
    const filename = recipe?.images?.[imageIndex];
    if (!filename) return;
    try {
      const result = await rotateImage(recipeId, filename, direction);
      // Bust the image cache for this file so the viewer reloads it
      setImageVersions(v => ({ ...v, [filename]: Date.now() }));
      // Update thumbnail_version if the thumbnail was regenerated
      if (result.thumbnail_version !== undefined) {
        setRecipe(r => ({ ...r, thumbnail_version: result.thumbnail_version }));
        setThumbCacheBust(Date.now());
      }
      applyPdfInvalidation(result);
    } catch (e) {
      alert('Could not rotate image.');
    }
  };

  const handleDeleteImage = async () => {
    const filename = recipe?.images?.[imageIndex];
    if (!filename) return;
    try {
      const result = await deleteRecipeImage(recipeId, filename);
      const newImages = recipe.images.filter(img => img !== filename);
      setRecipe(r => ({ ...r, images: newImages }));
      setImageIndex(i => Math.min(i, Math.max(0, newImages.length - 1)));
      setDeleteImageConfirm(false);
      if (result.thumbnail_version !== undefined) {
        setRecipe(r => ({ ...r, thumbnail_version: result.thumbnail_version }));
        setThumbCacheBust(Date.now());
      }
      applyPdfInvalidation(result);
    } catch (e) {
      alert('Could not delete image.');
      setDeleteImageConfirm(false);
    }
  };

  const handleCrop = async (points) => {
    const filename = recipe?.images?.[imageIndex];
    if (!filename) return;
    try {
      const result = await cropImage(recipeId, filename, points);
      setImageVersions(v => ({ ...v, [filename]: Date.now() }));
      setCropOpen(false);
      if (result.thumbnail_version !== undefined) {
        setRecipe(r => ({ ...r, thumbnail_version: result.thumbnail_version }));
        setThumbCacheBust(Date.now());
      }
      applyPdfInvalidation(result);
    } catch (e) {
      alert('Could not crop image.');
    }
  };

  const handleAdjust = async (adjustments) => {
    const filename = recipe?.images?.[imageIndex];
    if (!filename) return;
    const result = await adjustImage(recipeId, filename, adjustments);
    setImageVersions(v => ({ ...v, [filename]: Date.now() }));
    if (result.thumbnail_version !== undefined) {
      setRecipe(r => ({ ...r, thumbnail_version: result.thumbnail_version }));
      setThumbCacheBust(Date.now());
    }
    applyPdfInvalidation(result);
    setAdjustOpen(false);
  };

  const handleRestoreOriginal = async () => {
    const filename = recipe?.images?.[imageIndex];
    if (!filename) return;
    const result = await restoreOriginalImage(recipeId, filename);
    setImageVersions(v => ({ ...v, [filename]: Date.now() }));
    if (result.thumbnail_version !== undefined) {
      setRecipe(r => ({ ...r, thumbnail_version: result.thumbnail_version }));
      setThumbCacheBust(Date.now());
    }
    applyPdfInvalidation(result);
    setAdjustOpen(false);
  };

  const handleAddImages = async (e) => {
    const files = Array.from(e.target.files || []);
    if (!files.length) return;
    setAddingImages(true);
    try {
      const updated = await addImagesToRecipe(recipeId, files);
      setRecipe(updated);
      if (!updated.has_pdf) {
        setPdfPages([]);
        setSourceMode('images');
      }
    } catch (err) {
      alert(t('addImagesError'));
    } finally {
      setAddingImages(false);
      // Reset the input so the same file can be re-selected if needed
      if (addImagesInputRef.current) addImagesInputRef.current.value = '';
    }
  };

  // Shared by the inline "Rebuild PDF" button and the Repair PDF modal so the
  // post-conversion state sync (recipe, pages, scroll, source mode) can never
  // drift between the two entry points.
  const applyConversionResult = (result) => {
    setRecipe(result.recipe);
    setPdfPages(result.pages || []);
    pendingPdfScrollY.current = 0;
    lastPdfScrollYRef.current = 0;
    restoredPdfScrollRef.current = true;
    setSourceMode('pdf');
    setMobilePanel(null);
    setMobileImageEditing(false);
  };

  const handleConvertImagesToPdf = async () => {
    if (convertingImages || !(recipe?.images || []).length) return;
    setConvertingImages(true);
    try {
      const result = await convertImagesToPdf(recipeId);
      applyConversionResult(result);
    } catch (err) {
      alert(err.message || t('convertImagesPdfError'));
    } finally {
      setConvertingImages(false);
    }
  };

  const [repairOpen, setRepairOpen] = useState(false);

  // Edits inside the Repair PDF modal are applied to the server immediately —
  // there's no real "cancel". If the user closes without converting, resync
  // with the server so a stale has_pdf/pdfPages view is never shown.
  const handleRepairClose = async (didEdit) => {
    setRepairOpen(false);
    if (!didEdit) return;
    try {
      const fresh = await fetchRecipe(recipeId);
      setRecipe(fresh);
      if (fresh.has_pdf) {
        const pages = await fetchPdfPages(recipeId);
        setPdfPages(pages.pages || []);
      } else {
        setPdfPages([]);
        setSourceMode('images');
      }
    } catch (_) {
      // Best-effort resync — the next full reload will still catch up.
    }
  };

  useEffect(() => {
    let cancelled = false;
    const localSaved = readViewerResume(user, recipeId);
    const fallbackResume = normalizeViewerResume(localSaved, initialViewMode);
    pendingScrollY.current = fallbackResume.scrollY;
    pendingPdfScrollY.current = fallbackResume.pdfScrollY;
    pendingPdfAnchor.current = fallbackResume.pdfAnchor;
    pendingTextScrollY.current = fallbackResume.textScrollY;
    lastPdfScrollYRef.current = fallbackResume.pdfScrollY || 0;
    lastPdfAnchorRef.current = fallbackResume.pdfAnchor;
    lastTextScrollYRef.current = fallbackResume.textScrollY || 0;
    restoredScrollRef.current = false;
    restoredPdfScrollRef.current = false;
    restoredTextScrollRef.current = false;
    setLoading(true);
    setError(null);
    setMobileImageEditing(false);
    setMobilePanel(null);
    setMobileImagesVisible(fallbackResume.mobileImagesVisible);
    setViewMode(fallbackResume.viewMode);
    setSourceMode(fallbackResume.sourceMode);
    setImageIndex(fallbackResume.imageIndex);
    setZoom(fallbackResume.zoom);
    setFullscreen(fallbackResume.fullscreen && fallbackResume.viewMode === 'original');
    setTextVersion(null);
    setAiEnabled(false);
    setReviewSession(null);

    const load = async () => {
      try {
        const [r, serverSaved, text] = await Promise.all([
          fetchRecipe(recipeId),
          fetchViewerProgress(recipeId).catch(() => null),
          fetchTextVersion(recipeId).catch(() => ({ exists: false, ai_enabled: false })),
        ]);
        if (cancelled) return;
        const saved = mergeLocalViewerPresentation(resolveViewerResume(localSaved, serverSaved), localSaved);
        const resume = normalizeViewerResume(saved, initialViewMode);
        // A saved tab or queue link must not reopen a disabled AI view.
        resume.viewMode = resume.viewMode === 'guided' ? 'guided' : recipeViewAvailability(resume.viewMode, !!text.ai_enabled, !!text.exists, hasGuided).viewMode;
        setAiEnabled(!!text.ai_enabled);
        setTextVersion(text);
        pendingScrollY.current = resume.scrollY;
        pendingPdfScrollY.current = resume.pdfScrollY;
        pendingPdfAnchor.current = resume.pdfAnchor;
        pendingTextScrollY.current = resume.textScrollY;
        lastPdfScrollYRef.current = resume.pdfScrollY || 0;
        lastPdfAnchorRef.current = resume.pdfAnchor;
        lastTextScrollYRef.current = resume.textScrollY || 0;
        progressRevisionRef.current = Math.max(progressRevisionRef.current, resume.revision || 0);
        restoredScrollRef.current = false;
        restoredPdfScrollRef.current = false;
        restoredTextScrollRef.current = false;
        setMobileImagesVisible(resume.mobileImagesVisible);
        setViewMode(resume.viewMode);
        const resolvedSourceMode = resolveRecipeSourceMode(resume.sourceMode, r);
        setSourceMode(resolvedSourceMode);
        setFullscreen(resume.fullscreen && resume.viewMode === 'original' && (resolvedSourceMode === 'pdf' || resolvedSourceMode === 'images'));
        setImageIndex(resume.imageIndex);
        setZoom(resume.zoom);
        setRecipe(r);
        if (r.file_type === 'images') {
          setImageIndex(index => clampIndex(index, (r.images || []).length - 1));
        }
        if (r.has_pdf || r.file_type === 'pdf') {
          fetchPdfPages(recipeId).then(d => {
            const pages = d.pages || [];
            if (pages.length > 0) {
              setPdfPages(pages);
            } else {
              // Auto-convert on first view
              setConverting(true);
              convertPdf(recipeId)
                .then(d2 => setPdfPages(d2.pages || []))
                .catch(() => {})
                .finally(() => setConverting(false));
            }
          });
        }
      } catch (_) {
        if (!cancelled) setError('Could not load this recipe.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    load();
    return () => { cancelled = true; };
  }, [recipeId, initialViewMode, user]);

  useEffect(() => {
    if (loading || viewMode !== 'text' || !showTextView) return;
    let cancelled = false;
    setTextLoading(true);
    fetchTextVersion(recipeId)
      .then(text => { if (!cancelled) { setTextVersion(text); setAiEnabled(!!text.ai_enabled); } })
      .catch(() => {})
      .finally(() => { if (!cancelled) setTextLoading(false); });
    return () => { cancelled = true; };
  }, [recipeId, viewMode, loading, showTextView]);

  useEffect(() => {
    if (loading || !guidedStatus) return;
    const availableMode = recipeViewAvailability(viewMode, aiEnabled, !!textVersion?.exists, hasGuided).viewMode;
    if (availableMode !== viewMode) setViewMode(availableMode);
  }, [loading, aiEnabled, textVersion?.exists, viewMode, hasGuided, guidedStatus]);

  useEffect(() => {
    if (loading || !aiEnabled || viewMode !== 'review') return;
    setReviewLoading(true);
    fetchReviewSession(recipeId)
      .then(setReviewSession)
      .catch(() => setReviewSession({ exists: false, error: true }))
      .finally(() => setReviewLoading(false));
  }, [recipeId, viewMode, loading, aiEnabled]);

  const capturePdfAnchor = useCallback(() => {
    const container = pdfPagesRef.current;
    if (!container) return null;
    const pages = Array.from(container.querySelectorAll('.pdf-page-block'));
    if (pages.length === 0) return null;
    const containerRect = container.getBoundingClientRect();
    const focusY = containerRect.top + (container.clientHeight / 2);
    let bestIndex = 0;
    let bestDistance = Number.POSITIVE_INFINITY;
    pages.forEach((page, index) => {
      const pageRect = page.getBoundingClientRect();
      const top = pageRect.top;
      const height = Math.max(1, pageRect.height);
      const bottom = top + height;
      const distance = focusY < top ? top - focusY : (focusY > bottom ? focusY - bottom : 0);
      if (distance < bestDistance) {
        bestIndex = index;
        bestDistance = distance;
      }
    });
    const page = pages[bestIndex];
    const pageRect = page.getBoundingClientRect();
    const height = Math.max(1, pageRect.height);
    return {
      pageIndex: bestIndex,
      offsetRatio: Math.max(0, Math.min((focusY - pageRect.top) / height, 1)),
    };
  }, []);

  const saveViewerResume = useCallback((flushServer = false) => {
    const current = viewerStateRef.current;
    const revision = Math.max(Date.now(), progressRevisionRef.current + 1);
    progressRevisionRef.current = revision;
    const currentPdfAnchor = capturePdfAnchor() || lastPdfAnchorRef.current;
    if (currentPdfAnchor) lastPdfAnchorRef.current = currentPdfAnchor;
    const localProgress = {
      recipeId,
      viewMode: current.viewMode,
      sourceMode: current.sourceMode,
      imageIndex: current.imageIndex,
      zoom: current.zoom,
      scrollY: window.scrollY || 0,
      pdfScrollY: pdfPagesRef.current?.scrollTop ?? lastPdfScrollYRef.current ?? 0,
      textScrollY: textPanelRef.current?.scrollTop ?? lastTextScrollYRef.current ?? 0,
      mobileImagesVisible: current.mobileImagesVisible,
      fullscreen: current.fullscreen,
      pdfAnchor: currentPdfAnchor,
      revision,
      updatedAt: revision,
    };
    try {
      localStorage.setItem(viewerResumeKey(user, recipeId), JSON.stringify(localProgress));
    } catch (_) {}
    if (!user || !recipeId) return;
    const { fullscreen: _fullscreen, pdfAnchor: _pdfAnchor, ...serverProgress } = localProgress;
    const throttleKey = `${user.id || user.username || ''}:${recipeId}`;
    if (!serverProgressThrottleRef.current || serverProgressThrottleKeyRef.current !== throttleKey) {
      serverProgressThrottleRef.current?.cancel();
      serverProgressThrottleKeyRef.current = throttleKey;
      serverProgressThrottleRef.current = createLatestPayloadThrottle(
        (latestProgress, options) => {
          saveViewerProgressApi(recipeId, latestProgress, options).catch(() => {});
        },
      );
    }
    serverProgressThrottleRef.current.queue(serverProgress, { flush: flushServer });
  }, [user, recipeId, capturePdfAnchor]);

  useEffect(() => {
    if (!recipeId) return undefined;
    const saveOnPageHide = () => saveViewerResume(true);
    const saveOnVisibility = () => {
      if (document.visibilityState === 'hidden') saveViewerResume(true);
    };
    let scrollFrame = null;
    const saveOnScroll = () => {
      if (scrollFrame != null) return;
      scrollFrame = requestAnimationFrame(() => {
        scrollFrame = null;
        saveViewerResume();
      });
    };

    window.addEventListener('pagehide', saveOnPageHide);
    document.addEventListener('visibilitychange', saveOnVisibility);
    window.addEventListener('scroll', saveOnScroll, { passive: true });
    return () => {
      saveViewerResume(true);
      if (scrollFrame != null) cancelAnimationFrame(scrollFrame);
      serverProgressThrottleRef.current?.cancel();
      serverProgressThrottleRef.current = null;
      serverProgressThrottleKeyRef.current = '';
      window.removeEventListener('pagehide', saveOnPageHide);
      document.removeEventListener('visibilitychange', saveOnVisibility);
      window.removeEventListener('scroll', saveOnScroll);
    };
  }, [recipeId, saveViewerResume]);

  useEffect(() => {
    if (!recipeId || loading) return;
    if (pendingScrollY.current != null && !restoredScrollRef.current) return;
    if (viewMode === 'original' && sourceMode === 'pdf' && pendingPdfScrollY.current != null && !restoredPdfScrollRef.current) return;
    if (viewMode === 'text' && pendingTextScrollY.current != null && !restoredTextScrollRef.current) return;
    saveViewerResume();
  }, [recipeId, loading, viewMode, sourceMode, imageIndex, zoom, mobileImagesVisible, fullscreen, saveViewerResume]);

  useLayoutEffect(() => {
    const pdfActive = viewMode === 'original' && sourceMode === 'pdf';
    if (!pdfActive) return undefined;
    pendingPdfScrollY.current = lastPdfScrollYRef.current;
    restoredPdfScrollRef.current = false;
    return () => {
      if (pdfPagesRef.current) {
        lastPdfScrollYRef.current = pdfPagesRef.current.scrollTop;
      }
    };
  }, [recipeId, viewMode, sourceMode]);

  useEffect(() => {
    if (loading || restoredScrollRef.current || pendingScrollY.current == null) return;
    if (viewMode === 'text' && textLoading) return;
    if (viewMode === 'review' && reviewLoading) return;
    if (viewMode === 'original' && sourceMode === 'pdf' && pdfPages.length === 0 && !converting) return;

    const targetY = Math.max(0, pendingScrollY.current);
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        window.scrollTo(0, targetY);
        restoredScrollRef.current = true;
      });
    });
  }, [loading, viewMode, sourceMode, textLoading, reviewLoading, pdfPages.length, converting]);

  // PDF pages render as canvases that stay 0-height until their image finishes
  // loading (see ImageAnnotationCanvas), so scrollHeight right after pdfPages
  // populates is nowhere near the final page layout. Keep reasserting the
  // target scroll position as pages load in (via ResizeObserver) instead of
  // clamping once against a container that hasn't grown yet.
  useEffect(() => {
    if (loading || viewMode !== 'original' || sourceMode !== 'pdf' || pdfPages.length === 0 || restoredPdfScrollRef.current || pendingPdfScrollY.current == null) return;
    const targetY = Math.max(0, pendingPdfScrollY.current);
    const targetAnchor = pendingPdfAnchor.current;
    const container = pdfPagesRef.current;
    if (!container) return;

    let done = false;
    let settleTimer = null;
    let quietTimer = null;
    let initialFrame = null;
    let initialSettleFrame = null;
    let quietFrame = null;
    let quietSettleFrame = null;
    let layoutRevision = 0;

    const finish = () => {
      if (done) return;
      done = true;
      restoredPdfScrollRef.current = true;
      ro.disconnect();
      if (settleTimer != null) clearTimeout(settleTimer);
      if (quietTimer != null) clearTimeout(quietTimer);
      if (initialFrame != null) cancelAnimationFrame(initialFrame);
      if (initialSettleFrame != null) cancelAnimationFrame(initialSettleFrame);
      if (quietFrame != null) cancelAnimationFrame(quietFrame);
      if (quietSettleFrame != null) cancelAnimationFrame(quietSettleFrame);
      container.removeEventListener('wheel', onUserInteract);
      container.removeEventListener('touchstart', onUserInteract);
      lastPdfAnchorRef.current = capturePdfAnchor() || targetAnchor || lastPdfAnchorRef.current;
      saveViewerResume();
    };

    // If the user takes the wheel/touch before we've finished settling,
    // stop fighting them — respect wherever they scroll to.
    const onUserInteract = () => finish();

    const restoreAnchor = () => {
      if (done || !pdfPagesRef.current) return;
      const el = pdfPagesRef.current;
      const maxScroll = Math.max(0, el.scrollHeight - el.clientHeight);
      if (targetAnchor) {
        const pages = Array.from(el.querySelectorAll('.pdf-page-block'));
        const pageLayouts = pages.map(pageBlock => {
          const canvas = pageBlock.querySelector('.iac-canvas');
          const canvasRect = canvas?.getBoundingClientRect();
          const wrap = pageBlock.querySelector('.iac-wrap');
          return {
            isSized: Boolean(canvas?.style.width && canvas?.style.height),
            canvasWidth: canvasRect?.width,
            canvasHeight: canvasRect?.height,
            wrapWidth: wrap?.clientWidth,
          };
        });
        if (!pdfPagesReadyForAnchor(targetAnchor, pageLayouts)) return false;
        const page = pages[targetAnchor.pageIndex];
        const canvas = page?.querySelector('.iac-canvas');
        const wrap = page?.querySelector('.iac-wrap');
        if (!page || !canvas || !wrap) return false;
        const containerRect = el.getBoundingClientRect();
        const pageRect = page.getBoundingClientRect();
        const pageTop = el.scrollTop + pageRect.top - containerRect.top;
        const anchoredScrollTop = pdfScrollTopForAnchor(
          targetAnchor,
          pageTop,
          pageRect.height,
          el.clientHeight,
          maxScroll,
        );
        if (anchoredScrollTop == null) return false;
        el.scrollTop = anchoredScrollTop;
        lastPdfScrollYRef.current = el.scrollTop;
        return true;
      }
      el.scrollTop = Math.min(targetY, maxScroll);
      lastPdfScrollYRef.current = el.scrollTop;
      if (maxScroll >= targetY) finish();
      return true;
    };

    const applyScroll = () => {
      if (!restoreAnchor() || !targetAnchor || done) return;
      const revision = ++layoutRevision;
      if (quietTimer != null) clearTimeout(quietTimer);
      if (quietFrame != null) cancelAnimationFrame(quietFrame);
      if (quietSettleFrame != null) cancelAnimationFrame(quietSettleFrame);
      // ResizeObserver callbacks for the individual canvases are not reliably
      // delivered in one batch on iPad Safari. Keep the anchor in place until
      // the observed layout has been quiet, then confirm it across two paints.
      quietTimer = setTimeout(() => {
        quietTimer = null;
        quietFrame = requestAnimationFrame(() => {
          quietFrame = null;
          quietSettleFrame = requestAnimationFrame(() => {
            quietSettleFrame = null;
            if (revision !== layoutRevision || !restoreAnchor()) return;
            finish();
          });
        });
      }, 120);
    };

    const ro = new ResizeObserver(applyScroll);
    ro.observe(container);
    container.querySelectorAll('.pdf-page-block').forEach(page => ro.observe(page));
    container.addEventListener('wheel', onUserInteract, { passive: true });
    container.addEventListener('touchstart', onUserInteract, { passive: true });

    initialFrame = requestAnimationFrame(() => {
      initialFrame = null;
      initialSettleFrame = requestAnimationFrame(() => {
        initialSettleFrame = null;
        applyScroll();
      });
    });
    // Best-effort cutoff in case a page image never loads — keep whatever
    // clamped position we've reached rather than waiting forever.
    settleTimer = setTimeout(finish, 8000);

    return () => {
      done = true;
      ro.disconnect();
      if (settleTimer != null) clearTimeout(settleTimer);
      if (quietTimer != null) clearTimeout(quietTimer);
      if (initialFrame != null) cancelAnimationFrame(initialFrame);
      if (initialSettleFrame != null) cancelAnimationFrame(initialSettleFrame);
      if (quietFrame != null) cancelAnimationFrame(quietFrame);
      if (quietSettleFrame != null) cancelAnimationFrame(quietSettleFrame);
      container.removeEventListener('wheel', onUserInteract);
      container.removeEventListener('touchstart', onUserInteract);
    };
  }, [loading, viewMode, sourceMode, pdfPages.length, fullscreen, capturePdfAnchor, saveViewerResume]);

  useEffect(() => {
    if (loading || viewMode !== 'text' || textLoading || restoredTextScrollRef.current || pendingTextScrollY.current == null) return;
    const targetY = Math.max(0, pendingTextScrollY.current);
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        if (textPanelRef.current) {
          textPanelRef.current.scrollTop = Math.min(targetY, textPanelRef.current.scrollHeight);
          lastTextScrollYRef.current = textPanelRef.current.scrollTop;
        }
        restoredTextScrollRef.current = true;
      });
    });
  }, [loading, viewMode, textLoading, textVersion?.content_markdown]);

  const handleTextPanelScroll = useCallback(() => {
    if (viewMode !== 'text') return;
    if (pendingTextScrollY.current != null && !restoredTextScrollRef.current) return;
    lastTextScrollYRef.current = textPanelRef.current?.scrollTop || 0;
    saveViewerResume();
  }, [viewMode, saveViewerResume]);

  const handlePdfPanelScroll = useCallback(() => {
    if (viewMode !== 'original' || sourceMode !== 'pdf') return;
    if (pendingPdfScrollY.current != null && !restoredPdfScrollRef.current) return;
    lastPdfScrollYRef.current = pdfPagesRef.current?.scrollTop || 0;
    lastPdfAnchorRef.current = capturePdfAnchor() || lastPdfAnchorRef.current;
    saveViewerResume();
  }, [viewMode, sourceMode, capturePdfAnchor, saveViewerResume]);

  const updateFullscreen = useCallback((nextValue) => {
    const next = typeof nextValue === 'function' ? nextValue(fullscreen) : Boolean(nextValue);
    if (next === fullscreen) return;
    if (viewMode === 'original' && sourceMode === 'pdf') {
      const anchor = capturePdfAnchor();
      if (anchor) {
        pendingPdfAnchor.current = anchor;
        lastPdfAnchorRef.current = anchor;
      }
      pendingPdfScrollY.current = pdfPagesRef.current?.scrollTop ?? lastPdfScrollYRef.current;
      restoredPdfScrollRef.current = false;
    }
    setFullscreen(next);
  }, [fullscreen, viewMode, sourceMode, capturePdfAnchor]);

  const updateViewMode = useCallback((nextMode) => {
    if (nextMode !== 'original') updateFullscreen(false);
    setViewMode(nextMode);
  }, [updateFullscreen]);

  const handleKey = useCallback((e) => {
    if (e.key === 'Escape') updateFullscreen(false);
    if (!recipe || recipe.file_type !== 'images') return;
    if (e.key === 'ArrowLeft')  setImageIndex(i => Math.max(0, i - 1));
    if (e.key === 'ArrowRight') setImageIndex(i => Math.min(recipe.images.length - 1, i + 1));
  }, [recipe, updateFullscreen]);

  useEffect(() => {
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [handleKey]);

  const handleTouchStart = (e) => { touchStartX.current = e.touches[0].clientX; };
  const handleTouchEnd   = (e) => {
    if (touchStartX.current === null || !recipe) return;
    const delta = touchStartX.current - e.changedTouches[0].clientX;
    if (Math.abs(delta) > 50) {
      if (delta > 0) setImageIndex(i => Math.min(recipe.images.length - 1, i + 1));
      else           setImageIndex(i => Math.max(0, i - 1));
    }
    touchStartX.current = null;
  };

  const handleMobileThumbClick = (index, event) => {
    setImageIndex(index);
  };

  const formatStartedDate = (iso) => {
    if (!iso) return '';
    const date = projectDate(iso);
    if (Number.isNaN(date.getTime())) return '';
    return date.toLocaleString(getLanguageLocale(language), {
      day: 'numeric',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });
  };

  const isRecipeStarted = recipe?.project_status === 'active';
  const startedAtLabel = formatStartedDate(recipe?.active_started_at);

  useEffect(() => {
    window.dispatchEvent(new CustomEvent('knitting-recipe-mobile-state', {
      detail: {
        projectStatus: recipe?.project_status || 'none',
        hasImages: recipe?.file_type === 'images' && (recipe.images || []).length > 1,
        imagesVisible: mobileImagesVisible,
        toolOpen,
      },
    }));
    return () => {
      window.dispatchEvent(new CustomEvent('knitting-recipe-mobile-state', {
        detail: { projectStatus: 'none', hasImages: false, imagesVisible: false, toolOpen: false },
      }));
    };
  }, [recipe?.project_status, recipe?.file_type, recipe?.images?.length, mobileImagesVisible, toolOpen]);

  useEffect(() => {
    if (viewMode !== 'original' || guidedSourcePage.current == null) return;
    if (sourceMode === 'images') { guidedSourcePage.current = null; return; }
    const node = pdfPagesRef.current?.querySelector(`[data-page-number="${guidedSourcePage.current}"]`);
    if (!node) return;
    const timer = setTimeout(() => { node.scrollIntoView({ block: 'start' }); guidedSourcePage.current = null; }, 200);
    return () => clearTimeout(timer);
  }, [viewMode, sourceMode, pdfPages.length]);

  const handleDelete = async () => {
    try { await deleteRecipe(recipeId); onDeleted(); }
    catch (e) { alert('Failed to delete recipe.'); }
  };

  if (loading) return (
    <div className="viewer-loading">
      <div className="spinner" /><p>Loading…</p>
    </div>
  );

  if (error || !recipe) return (
    <div className="viewer-error">
      <p>{error || 'Recipe not found'}</p>
      <button className="btn-back" onClick={onBack}>← {t('backToLibrary')}</button>
    </div>
  );

  const readingToolbar = !fullscreen && viewMode !== 'review' ? (
    <RecipeToolbar recipe={recipe} showText={showTextView} showGuided={hasGuided}
      activeView={['text','guided'].includes(viewMode) ? viewMode : sourceMode || 'original'}
      onSelect={view => {
        const selection = readingViewSelection(view);
        updateViewMode(selection.viewMode);
        if (selection.sourceMode) setSourceMode(selection.sourceMode);
      }}
      onFullscreen={() => updateFullscreen(true)} t={t}
      suspended={!!mobilePanel || toolOpen || mobileImageEditing || editing || repairOpen || cropOpen || adjustOpen || reordering || deleteConfirm}
    />
  ) : null;

  return (
    <div className={`viewer ${viewMode === 'review' ? 'viewer--review-mode' : ''} ${viewMode === 'review' && reviewSession?.exists ? 'viewer--review-active' : ''} ${mobileImageEditing ? 'viewer--mobile-editing' : ''} ${mobileImagesVisible ? 'viewer--mobile-images-visible' : ''} ${mobilePanel ? 'viewer--mobile-panel-open' : ''} ${toolOpen ? 'viewer--tool-open' : ''} ${desktopInfoOpen && viewMode !== 'guided' ? '' : 'viewer--info-collapsed'}`}>
      {projectBar}
      <div className="viewer-topbar">
        <button className="viewer-back" onClick={onBack}>
          <ArrowLeft size={20} /><span>{backLabel || t('backToLibrary')}</span>
        </button>
        <div className="viewer-topbar-right">
          {isRecipeStarted && (
            <div className="recipe-started-badge" title={`${t('recipeStarted')}: ${startedAtLabel || t('projectActive')}`}>
              <CheckCircle2 size={15} />
              <span className="recipe-started-badge-main">{t('recipeStarted')}</span>
              {startedAtLabel && <span className="recipe-started-badge-date">{startedAtLabel}</span>}
            </div>
          )}
          <div className="viewer-actions">
            <button
              className="viewer-action-btn viewer-info-toggle"
              onClick={() => setDesktopInfoOpen(open => !open)}
              title={desktopInfoOpen ? t('hideInfo') : t('showInfo')}
              aria-label={desktopInfoOpen ? t('hideInfo') : t('showInfo')}
              aria-pressed={!desktopInfoOpen}
            >
              {desktopInfoOpen ? <ChevronRight size={18} /> : <ChevronLeft size={18} />}
            </button>
            <button
              className="viewer-action-btn"
              onClick={() => setToolOpen(true)}
              title={t('toolbarTitle')}
              aria-label={t('toolbarTitle')}
            >
              <Wrench size={18} />
            </button>
            <a
              className="viewer-action-btn"
              href={downloadUrl(recipeId)}
              download
              title={recipe?.has_pdf || recipe?.file_type === 'pdf' ? t('downloadPdf') : t('downloadImages')}
            >
              <Download size={18} />
            </a>
            <button className="viewer-action-btn" onClick={() => setEditing(true)} title={t('editRecipe')}>
              <Pencil size={18} />
            </button>
            <button className="viewer-action-btn danger" onClick={() => setDeleteConfirm(true)} title={t('deleteRecipe')}>
              <Trash2 size={18} />
            </button>
          </div>
        </div>
      </div>

      {(showTextView || hasGuided) && <div className="viewer-mode-tabs" role="tablist" aria-label={t('recipeViewTabs')}>
        <button
          className={`viewer-mode-tab ${viewMode === 'original' ? 'active' : ''}`}
          onClick={() => updateViewMode('original')}
          role="tab"
          aria-selected={viewMode === 'original'}
        >
          <LucideImage size={16} />
          <span>{t('originalView')}</span>
        </button>
        {showTextView && <>
        <button
          className={`viewer-mode-tab ${viewMode === 'text' ? 'active' : ''}`}
          onClick={() => updateViewMode('text')}
          role="tab"
          aria-selected={viewMode === 'text'}
        >
          <FileText size={16} />
          <span>{t('textVersion')}</span>
        </button>
        </>}
        {hasGuided && <button className={`viewer-mode-tab ${viewMode === 'guided' ? 'active' : ''}`} role="tab" aria-selected={viewMode === 'guided'} onClick={() => updateViewMode('guided')}><ListChecks size={16} /><span>{t('guidedTab')}</span></button>}
        {aiEnabled && <button
          className={`viewer-mode-tab viewer-mode-tab--review ${viewMode === 'review' ? 'active' : ''}`}
          onClick={() => updateViewMode('review')}
          role="tab"
          aria-selected={viewMode === 'review'}
        >
          <CheckCircle2 size={16} />
          <span>{t('reviewText')}</span>
        </button>}
      </div>}

      {viewMode === 'original' && recipe.file_type === 'images' && recipe.has_pdf && recipe.has_images && (
        <div className="viewer-source-tabs" role="group" aria-label={t('recipeSourceView')}>
          <button
            className={sourceMode === 'pdf' ? 'active' : ''}
            onClick={() => setSourceMode('pdf')}
            aria-pressed={sourceMode === 'pdf'}
          >
            <FileText size={15} /> {t('pdfView')}
          </button>
          <button
            className={sourceMode === 'images' ? 'active' : ''}
            onClick={() => setSourceMode('images')}
            aria-pressed={sourceMode === 'images'}
          >
            <LucideImage size={15} /> {t('imagesView')}
          </button>
        </div>
      )}

      <div className="viewer-body">
        <div className="viewer-content">
          {viewMode === 'guided' ? (<GuidedPanel readingToolbar={readingToolbar} recipeId={recipeId} recipe={recipe} onSourcePage={page => { guidedSourcePage.current = page; setImageIndex(Math.max(0, page - 1)); updateViewMode('original'); }} />) : viewMode === 'text' ? (
            <TextVersionPanel
              t={t}
              recipeId={recipeId}
              language={language}
              aiEnabled={aiEnabled}
              textVersion={textVersion}
              setTextVersion={setTextVersion}
              loading={textLoading}
              setLoading={setTextLoading}
              onTextJobQueued={onTextJobQueued}
              onReviewReady={(session) => {
                setReviewSession(session);
                updateViewMode('review');
              }}
              readingToolbar={readingToolbar}
              panelRef={textPanelRef}
              onPanelScroll={handleTextPanelScroll}
            />
          ) : viewMode === 'review' ? (
            <ReviewSessionPanel
              t={t}
              recipe={recipe}
              recipeId={recipeId}
              language={language}
              session={reviewSession}
              setSession={setReviewSession}
              loading={reviewLoading}
              setLoading={setReviewLoading}
              onTextJobQueued={onTextJobQueued}
              onCompleted={(textVersionResult) => {
                setTextVersion(textVersionResult || null);
                updateViewMode('text');
                onTextJobQueued?.();
              }}
            />
          ) : sourceMode === 'pdf' && (recipe.has_pdf || recipe.file_type === 'pdf') ? (
            <div className={`pdf-container ${fullscreen ? 'pdf-fullscreen' : ''}`}>
              <div className="pdf-controls">
                <button className="pdf-open-btn" onClick={() => updateFullscreen(value => !value)}>
                  <Maximize2 size={18} />
                  <span>{fullscreen ? t('exitFullscreen') : t('openFull')}</span>
                </button>
                {fullscreen && (
                  <button className="pdf-exit-btn" onClick={() => updateFullscreen(false)}>
                    <X size={18} />
                  </button>
                )}
                {/* Download original PDF */}
                <a href={pdfUrl(recipeId)} download className="pdf-download-btn">
                  ↓ PDF
                </a>
                {recipe.file_type === 'images' && (recipe.images || []).length > 0 && (
                  <button className="pdf-repair-btn" onClick={() => setRepairOpen(true)}>
                    <Wrench size={16} />
                    <span>{t('repairPdf')}</span>
                  </button>
                )}
              </div>

              <div className="pdf-pages-wrap" data-recipe-scroll ref={pdfPagesRef} onScroll={handlePdfPanelScroll}>
                {readingToolbar}
                {pdfPages.length > 0 ? (
                  // Render each page as an annotatable image
                  pdfPages.map((page, i) => (
                    <div key={page} data-page-number={i + 1} className="pdf-page-block">
                      <div className="pdf-page-number">
                        {t('pdfPage')} {i + 1}
                        <button
                          className={`set-cover-btn ${thumbSet === page ? 'set-cover-btn--done' : ''}`}
                          onClick={() => handleSetThumbnail('pdf_page', page)}
                          title="Use this page as the cover image"
                        >
                          <LucideImage size={13} />
                          <span>{thumbSet === page ? '✓ Cover set!' : 'Set as cover'}</span>
                        </button>
                      </div>
                      <ImageAnnotationCanvas
                        recipeId={recipeId}
                        pageKey={page}
                        src={pdfPageUrl(recipeId, page)}
                      />
                    </div>
                  ))
                ) : (
                  // Pages not generated yet — show convert button or spinner
                  <div className="pdf-convert-prompt">
                    {converting ? (
                      <div className="pdf-converting">
                        <div className="spinner" />
                        <p>{t('convertingPdf')}</p>
                      </div>
                    ) : (
                      <>
                        <p>{t('pdfNotConverted')}</p>
                        <button className="btn-primary" onClick={async () => {
                          setConverting(true);
                          try {
                            const d = await convertPdf(recipeId);
                            setPdfPages(d.pages || []);
                          } catch(e) { alert('Conversion failed'); }
                          finally { setConverting(false); }
                        }}>
                          {t('convertPdfBtn')}
                        </button>
                        <p className="pdf-convert-note">{t('pdfConvertNote')}</p>
                      </>
                    )}
                  </div>
                )}
              </div>
            </div>
          ) : (
            <div className={`image-viewer ${fullscreen ? 'fullscreen' : ''}`}
              onTouchStart={handleTouchStart} onTouchEnd={handleTouchEnd}>
              {fullscreen && (
                <button
                  className="fullscreen-exit-btn"
                  onClick={() => updateFullscreen(false)}
                  aria-label={t('exitFullscreen')}
                >
                  <ArrowLeft size={19} />
                  <span>{t('exitFullscreen')}</span>
                </button>
              )}
              {readingToolbar}
              <div className="image-viewer-main">
                {recipe.images.length > 0 ? (
                  <ImageAnnotationCanvas
                    recipeId={recipeId}
                    pageKey={recipe.images[imageIndex]}
                    src={imageUrl(recipeId, recipe.images[imageIndex], imageVersions[recipe.images[imageIndex]] || recipe.thumbnail_version)}
                    zoom={zoom}
                    fitToContainer
                  />
                ) : (
                  <div className="image-placeholder">{t('noImages')}</div>
                )}
              </div>

              {recipe.images.length > 1 && (
                <>
                  <button className="image-nav prev" onClick={() => setImageIndex(i => Math.max(0, i-1))}
                    disabled={imageIndex === 0}><ChevronLeft size={28} /></button>
                  <button className="image-nav next" onClick={() => setImageIndex(i => Math.min(recipe.images.length-1, i+1))}
                    disabled={imageIndex === recipe.images.length-1}><ChevronRight size={28} /></button>
                </>
              )}

              {/* ── Controls toggle handle ── */}
              <button
                className="controls-toggle"
                onClick={() => setControlsOpen(o => !o)}
                aria-label={controlsOpen ? 'Hide controls' : 'Show controls'}
              >
                <span className="controls-toggle-track" />
                {controlsOpen ? <ChevronDown size={13} /> : <ChevronUp size={13} />}
              </button>

              {/* ── Collapsible controls panel ── */}
              <div className={`image-controls-wrap ${controlsOpen ? 'controls-open' : ''}`}>
                <div className="image-controls">
                  <button onClick={() => setZoom(z => Math.max(0.5, z-0.25))}><ZoomOut size={16} /></button>
                  <button onClick={() => setZoom(1)}>{t('resetZoom')}</button>
                  <button onClick={() => setZoom(z => Math.min(4, z+0.25))}><ZoomIn size={16} /></button>
                  <button onClick={() => updateFullscreen(value => !value)}><Maximize2 size={16} /></button>
                  {fullscreen && <button onClick={() => updateFullscreen(false)}><X size={16} /></button>}
                  {recipe.images.length > 0 && (
                    <>
                      <button onClick={() => handleRotate('ccw')} title={t('rotateCCW')}>
                        <RotateCcw size={15} />
                      </button>
                      <button onClick={() => handleRotate('cw')} title={t('rotateCW')}>
                        <RotateCw size={15} />
                      </button>
                      <button onClick={() => setCropOpen(true)} title={t('cropImage')}>
                        <Scissors size={14} />
                        <span>{t('cropImage')}</span>
                      </button>
                      <button onClick={() => setAdjustOpen(true)} title={t('adjustImage')}>
                        <SlidersHorizontal size={14} />
                        <span>{t('adjustImage')}</span>
                      </button>
                      <button
                        className={`set-cover-btn ${thumbSet === recipe.images[imageIndex] ? 'set-cover-btn--done' : ''}`}
                        onClick={() => handleSetThumbnail('image', recipe.images[imageIndex])}
                        title="Use this image as the cover"
                      >
                        <LucideImage size={14} />
                        <span>{thumbSet === recipe.images[imageIndex] ? '✓ Cover set!' : 'Set as cover'}</span>
                      </button>
                      <button
                        className="delete-image-btn"
                        onClick={() => setDeleteImageConfirm(true)}
                        title={t('deleteImage')}
                      >
                        <Trash2 size={14} />
                        <span>{t('deleteImage')}</span>
                      </button>
                    </>
                  )}
                  {recipe.images.length > 1 && (
                    <button
                      className="reorder-trigger-btn"
                      onClick={() => setReordering(true)}
                      title={t('reorderImages')}
                    >
                      <GripVertical size={14} />
                      <span>{t('reorderImages')}</span>
                    </button>
                  )}
                  {/* ── Add images to this recipe ── */}
                  <button
                    className="add-images-btn"
                    onClick={() => addImagesInputRef.current?.click()}
                    title={t('addImages')}
                    disabled={addingImages}
                  >
                    <ImagePlus size={14} />
                    <span>{addingImages ? t('addingImages') : t('addImages')}</span>
                  </button>
                  {(!recipe.has_pdf || recipe.pdf_generated) && (
                    <button
                      className="convert-images-pdf-btn"
                      onClick={handleConvertImagesToPdf}
                      title={recipe.pdf_generated ? t('rebuildPdf') : t('convertImagesToPdf')}
                      disabled={convertingImages || recipe.images.length === 0}
                    >
                      <FileText size={14} />
                      <span>{convertingImages ? t('creatingPdf') : (recipe.pdf_generated ? t('rebuildPdf') : t('convertImagesToPdf'))}</span>
                    </button>
                  )}
                  <input
                    ref={addImagesInputRef}
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    multiple
                    style={{ display: 'none' }}
                    onChange={handleAddImages}
                  />
                </div>
              </div>

              {recipe.images.length > 1 && (
                <div className="image-indicator">
                  <span>{imageIndex + 1} / {recipe.images.length}</span>
                </div>
              )}

              {recipe.images.length > 1 && (
                <div className="image-strip">
                  {recipe.images.map((img, i) => (
                    <button key={img} className={`strip-thumb ${i === imageIndex ? 'active' : ''}`}
                      onClick={() => setImageIndex(i)}>
                      <img src={imageUrl(recipeId, img, imageVersions[img] || recipe.thumbnail_version)} alt={`${t('pdfPage')} ${i+1}`} loading="lazy" />
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        <aside className={`viewer-sidebar ${sidebarOpen ? 'sidebar-open' : ''}`}>
          {/* Mobile toggle handle */}
          <button
            className="sidebar-mobile-toggle"
            onClick={() => setSidebarOpen(o => !o)}
            aria-label="Toggle info panel"
          >
            <span className="sidebar-toggle-label">
              {sidebarOpen ? t('hideInfo') : t('showInfo')}
            </span>
            {sidebarOpen ? <ChevronDown size={16} /> : <ChevronUp size={16} />}
          </button>

          {/* Sidebar content — always visible on desktop, hidden on mobile (replaced by mobile tab bar) */}
          <div className="sidebar-content">
            <SidebarInfoContent
              recipe={recipe}
              recipeId={recipeId}
              thumbCacheBust={thumbCacheBust}
              thumbSet={thumbSet}
              onUpdated={updated => { setRecipe(updated); fetchRecipe(recipeId).then(setRecipe).catch(() => {}); }}
            />
          </div>{/* end sidebar-content */}
        </aside>
      </div>

      {editing && (
        <EditModal t={t} recipe={recipe}
          onClose={() => setEditing(false)}
          onSaved={(updated) => { setRecipe(updated); setEditing(false); }} />
      )}

      {reordering && (
        <ReorderModal
          t={t}
          recipeId={recipeId}
          images={recipe.images}
          onClose={() => setReordering(false)}
          onSaved={(newOrder, result) => {
            setRecipe(r => ({ ...r, images: newOrder }));
            applyPdfInvalidation(result);
            setImageIndex(0);
            setReordering(false);
          }}
        />
      )}

      {deleteConfirm && (
        <div className="modal-overlay" onClick={() => setDeleteConfirm(false)}>
          <div className="confirm-modal" onClick={e => e.stopPropagation()}>
            <h3>{t('deleteConfirmTitle')}</h3>
            <p>{t('deleteConfirmText')} <strong>{recipe.title}</strong> {t('deleteConfirmText2')}</p>
            <div className="confirm-actions">
              <button className="btn-secondary" onClick={() => setDeleteConfirm(false)}>{t('cancel')}</button>
              <button className="btn-danger" onClick={handleDelete}>{t('delete')}</button>
            </div>
          </div>
        </div>
      )}

      {deleteImageConfirm && (
        <div className="modal-overlay" onClick={() => setDeleteImageConfirm(false)}>
          <div className="confirm-modal" onClick={e => e.stopPropagation()}>
            <h3>{t('deleteImageConfirm')}</h3>
            <p>{t('deleteImageConfirmText')}</p>
            <div className="confirm-actions">
              <button className="btn-secondary" onClick={() => setDeleteImageConfirm(false)}>{t('cancel')}</button>
              <button className="btn-danger" onClick={handleDeleteImage}>{t('delete')}</button>
            </div>
          </div>
        </div>
      )}

      {/* ── Perspective crop modal ── */}
      {cropOpen && recipe?.file_type === 'images' && recipe.images.length > 0 && (
        <CropModal
          t={t}
          recipeId={recipeId}
          filename={recipe.images[imageIndex]}
          imageVersion={imageVersions[recipe.images[imageIndex]]}
          onClose={() => setCropOpen(false)}
          onCrop={handleCrop}
        />
      )}

      {adjustOpen && recipe?.file_type === 'images' && recipe.images.length > 0 && (
        <ImageAdjustPanel
          t={t}
          imageSrc={imageUrl(recipeId, recipe.images[imageIndex], imageVersions[recipe.images[imageIndex]] || recipe.thumbnail_version)}
          onClose={() => setAdjustOpen(false)}
          onApply={handleAdjust}
          onRestore={handleRestoreOriginal}
        />
      )}

      {repairOpen && recipe?.file_type === 'images' && (recipe.images || []).length > 0 && (
        <RepairPdfModal
          t={t}
          recipeId={recipeId}
          recipe={recipe}
          onClose={handleRepairClose}
          onConverted={(result) => { applyConversionResult(result); setRepairOpen(false); }}
        />
      )}

      <KnittingToolbar scope="recipe" recipeId={recipeId} t={t} open={toolOpen} onClose={() => setToolOpen(false)} />


      {!toolOpen && mobilePanel !== 'info' && (
        <ProjectStatus
          recipe={recipe}
          onUpdated={updated => { setRecipe(updated); fetchRecipe(recipeId).then(setRecipe).catch(() => {}); }}
          enableExternalControls
          controlsOnly
        />
      )}

      {/* ── Mobile Info panel ── */}
      <div
        className={`mobile-panel mobile-panel--info ${mobilePanel === 'info' ? 'mobile-panel--open' : ''}`}
        style={{ '--panel-drag-y': `${panelDragY}px` }}
      >
        <button
          className="mobile-panel-handle"
          onClick={() => setMobilePanel(null)}
          onPointerDown={beginPanelDrag}
          onPointerMove={movePanelDrag}
          onPointerUp={endPanelDrag}
          onPointerCancel={endPanelDrag}
          aria-label="Close panel"
        >
          <span className="mobile-panel-pill" />
        </button>
        <div className="mobile-panel-body">
          {recipe && (
            <SidebarInfoContent
              recipe={recipe}
              recipeId={recipeId}
              thumbCacheBust={thumbCacheBust}
              thumbSet={thumbSet}
              onUpdated={updated => { setRecipe(updated); fetchRecipe(recipeId).then(setRecipe).catch(() => {}); }}
              showCover={false}
              enableExternalProjectControls
            />
          )}
        </div>
      </div>

      {/* ── Mobile Actions panel ── */}
      <div
        className={`mobile-panel mobile-panel--actions ${mobilePanel === 'actions' ? 'mobile-panel--open' : ''}`}
        style={{ '--panel-drag-y': `${panelDragY}px` }}
      >
        <button
          className="mobile-panel-handle"
          onClick={() => setMobilePanel(null)}
          onPointerDown={beginPanelDrag}
          onPointerMove={movePanelDrag}
          onPointerUp={endPanelDrag}
          onPointerCancel={endPanelDrag}
          aria-label="Close panel"
        >
          <span className="mobile-panel-pill" />
        </button>
        <div className="mobile-panel-body">
          <div className="mobile-actions-section">
            <span className="mobile-actions-heading">{t('recipeActions') || 'Actions'}</span>
            <div className="mobile-action-list">
              <button
                className="mobile-action-row"
                onClick={() => { setMobilePanel('info'); }}
              >
                <Info size={19} />
                <span>{t('mobileTabInfo') || 'Info'}</span>
              </button>
              {aiEnabled && <button
                className="mobile-action-row"
                onClick={() => { updateViewMode('review'); setMobilePanel(null); }}
              >
                <CheckCircle2 size={19} />
                <span>{t('reviewOcrText') || t('reviewText') || 'Review AI scan'}</span>
              </button>}
              <a
                className="mobile-action-row"
                href={downloadUrl(recipeId)}
                download
                onClick={() => setMobilePanel(null)}
              >
                <Download size={19} />
                <span>{recipe?.has_pdf || recipe?.file_type === 'pdf' ? t('downloadPdf') : t('downloadImages')}</span>
              </a>
              {recipe.file_type === 'images' && recipe.has_pdf && recipe.images?.length > 0 && (
                <button className="mobile-action-row" onClick={() => { setRepairOpen(true); setMobilePanel(null); }}>
                  <Wrench size={19} /><span>{t('repairPdf')}</span>
                </button>
              )}
              <button className="mobile-action-row" onClick={() => { setEditing(true); setMobilePanel(null); }}>
                <Pencil size={19} />
                <span>{t('editRecipe')}</span>
              </button>
              <button className="mobile-action-row mobile-action-row--danger" onClick={() => { setDeleteConfirm(true); setMobilePanel(null); }}>
                <Trash2 size={19} />
                <span>{t('deleteRecipe')}</span>
              </button>
            </div>
          </div>

          {recipe.file_type === 'images' && (
            <div className="mobile-actions-section">
              <span className="mobile-actions-heading">{t('mobileTabImages') || 'Images'}</span>
              <div className="mobile-action-list">
                <button
                  className="mobile-action-row"
                  onClick={() => {
                    setMobilePanel(null);
                    setMobileImageEditing(true);
                  }}
                >
                  <LucideImage size={19} />
                  <span>{t('editImagesTitle') || 'Edit images'}</span>
                </button>
                {(!recipe.has_pdf || recipe.pdf_generated) && (
                  <button
                    className="mobile-action-row"
                    onClick={handleConvertImagesToPdf}
                    disabled={convertingImages || recipe.images.length === 0}
                  >
                    <FileText size={19} />
                    <span>{convertingImages ? t('creatingPdf') : (recipe.pdf_generated ? t('rebuildPdf') : t('convertImagesToPdf'))}</span>
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      {recipe.file_type === 'images' && sourceMode === 'images' && (
        <>
          {recipe.images.length > 1 && mobileImagesVisible && !mobileImageEditing && !fullscreen && (
            <div
              className="mobile-quick-strip mobile-quick-strip--bottom"
              aria-label="Recipe images"
            >
              {recipe.images.map((img, i) => (
                <button
                  key={img}
                  className={`mobile-quick-thumb ${i === imageIndex ? 'active' : ''}`}
                  onClick={(event) => handleMobileThumbClick(i, event)}
                  aria-label={`Page ${i + 1}`}
                >
                  <img src={imageUrl(recipeId, img, imageVersions[img] || recipe.thumbnail_version)} alt="" loading="lazy" />
                </button>
              ))}
            </div>
          )}

          <div className={`mobile-edit-tray ${mobileImageEditing ? 'mobile-edit-tray--open' : ''}`}>
            <div className="mobile-edit-tray-top">
              <span className="mobile-edit-tray-title">{t('editImagesTitle') || 'Edit images'}</span>
              <button className="mobile-edit-tray-done" onClick={() => setMobileImageEditing(false)}>
                {t('done') || 'Done'}
              </button>
            </div>
            {recipe.images.length > 1 && (
              <div className="mobile-edit-strip">
                {recipe.images.map((img, i) => (
                  <button
                    key={img}
                    className={`mobile-edit-thumb ${i === imageIndex ? 'active' : ''}`}
                    onClick={() => setImageIndex(i)}
                    aria-label={`Page ${i + 1}`}
                  >
                    <img src={imageUrl(recipeId, img, imageVersions[img] || recipe.thumbnail_version)} alt="" loading="lazy" />
                  </button>
                ))}
              </div>
            )}
            <div className="mobile-edit-actions">
              <button onClick={() => setZoom(z => Math.max(0.5, z - 0.25))} aria-label={t('zoomOut') || 'Zoom out'} title={t('zoomOut') || 'Zoom out'}>
                <ZoomOut size={18} />
              </button>
              <button onClick={() => setZoom(1)} aria-label={t('resetZoom') || 'Reset'} title={t('resetZoom') || 'Reset'}>
                <span>1x</span>
              </button>
              <button onClick={() => setZoom(z => Math.min(4, z + 0.25))} aria-label={t('zoomIn') || 'Zoom in'} title={t('zoomIn') || 'Zoom in'}>
                <ZoomIn size={18} />
              </button>
              <button onClick={() => updateFullscreen(value => !value)} aria-label={fullscreen ? t('exitFullscreen') : t('openFull')} title={fullscreen ? t('exitFullscreen') : t('openFull')}>
                <Maximize2 size={18} />
              </button>
              <button onClick={() => handleRotate('ccw')} disabled={recipe.images.length === 0} aria-label={t('rotateCCW')} title={t('rotateCCW')}>
                <RotateCcw size={18} />
              </button>
              <button onClick={() => handleRotate('cw')} disabled={recipe.images.length === 0} aria-label={t('rotateCW')} title={t('rotateCW')}>
                <RotateCw size={18} />
              </button>
              <button onClick={() => { setCropOpen(true); setMobileImageEditing(false); }} disabled={recipe.images.length === 0} aria-label={t('cropImage')} title={t('cropImage')}>
                <Scissors size={18} />
              </button>
              <button onClick={() => { setAdjustOpen(true); setMobileImageEditing(false); }} disabled={recipe.images.length === 0} aria-label={t('adjustImage')} title={t('adjustImage')}>
                <SlidersHorizontal size={18} />
              </button>
              <button onClick={() => handleSetThumbnail('image', recipe.images[imageIndex])} disabled={recipe.images.length === 0} aria-label="Set cover" title="Set cover">
                <LucideImage size={18} />
              </button>
              {recipe.images.length > 1 && (
                <button onClick={() => { setReordering(true); setMobileImageEditing(false); }} aria-label={t('reorderImages')} title={t('reorderImages')}>
                  <GripVertical size={18} />
                </button>
              )}
              <button onClick={() => addImagesInputRef.current?.click()} disabled={addingImages} aria-label={addingImages ? t('addingImages') : t('addImages')} title={addingImages ? t('addingImages') : t('addImages')}>
                <ImagePlus size={18} />
              </button>
              <button className="mobile-edit-action--danger" onClick={() => { setDeleteImageConfirm(true); setMobileImageEditing(false); }} disabled={recipe.images.length === 0} aria-label={t('deleteImage')} title={t('deleteImage')}>
                <Trash2 size={18} />
              </button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

function cleanReviewDraftText(text) {
  return String(text || '')
    .replace(/^```(?:markdown|md|text)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
}

function ReviewSessionPanel({ t, recipe, recipeId, language, session, setSession, loading, setLoading, onTextJobQueued, onCompleted }) {
  const [pageIndex, setPageIndex] = useState(0);
  const [draft, setDraft] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [assetMode, setAssetMode] = useState(null);
  const [mobileSplit, setMobileSplit] = useState(50);
  const [mobileImageZoom, setMobileImageZoom] = useState(1);
  const reviewBodyRef = useRef(null);

  const pages = session?.pages || [];
  const page = pages[Math.min(pageIndex, Math.max(0, pages.length - 1))];
  const sourceText = page?.source_text || page?.ocr_text || '';

  useEffect(() => {
    if (!page) { setDraft(''); return; }
    setDraft(cleanReviewDraftText(page.reviewed_text || page.source_text || page.ocr_text || ''));
  }, [page?.id]);

  const pageSrc = page ? reviewPageImageSrc(recipe, recipeId, page.page_key) : '';
  const resetToRaw = () => setDraft(cleanReviewDraftText(sourceText));

  const goPreviousPage = () => setPageIndex(i => Math.max(0, i - 1));
  const goNextPage = () => setPageIndex(i => Math.min(pages.length - 1, i + 1));

  const updateMobileSplit = (clientY) => {
    const body = reviewBodyRef.current;
    if (!body) return;
    const rect = body.getBoundingClientRect();
    const raw = ((clientY - rect.top) / rect.height) * 100;
    setMobileSplit(Math.min(100, Math.max(0, raw)));
  };

  const startMobileSplitDrag = (event) => {
    updateMobileSplit(event.clientY);
    event.currentTarget.setPointerCapture?.(event.pointerId);
  };

  const moveMobileSplitDrag = (event) => {
    if (!event.currentTarget.hasPointerCapture?.(event.pointerId)) return;
    updateMobileSplit(event.clientY);
  };

  const queueScan = async () => {
    setLoading(true); setError('');
    try {
      await createTextVersionJob(recipeId, language);
      onTextJobQueued?.();
      setSession({ exists: false, queued: true });
    } catch (e) {
      setError(e.message || t('textVersionGenerateError'));
    } finally {
      setLoading(false);
    }
  };

  const savePage = async (status = 'draft', moveNext = false) => {
    if (!session?.id || !page?.id) return null;
    setSaving(true); setError('');
    try {
      const updated = await saveReviewPage(session.id, page.id, draft, status);
      setSession(updated);
      if (moveNext && pageIndex < pages.length - 1) setPageIndex(i => i + 1);
      return updated;
    } catch (e) {
      setError(e.message || 'Failed to save page');
      return null;
    } finally {
      setSaving(false);
    }
  };

  const pause = async () => {
    if (!session?.id) return;
    await savePage('draft');
    await pauseReviewSession(session.id).catch(() => {});
    onTextJobQueued?.();
  };

  const cancel = async () => {
    if (!session?.id || !window.confirm(t('cancelReviewConfirm'))) return;
    setSaving(true);
    try {
      await cancelReviewSession(session.id);
      setSession({ exists: false });
      onTextJobQueued?.();
    } catch (e) {
      setError(e.message || 'Failed to cancel review');
    } finally {
      setSaving(false);
    }
  };

  const complete = async () => {
    if (!session?.id) return;
    await savePage('accepted');
    setSaving(true); setError('');
    try {
      await completeReviewSession(session.id);
      const text = await fetchTextVersion(recipeId).catch(() => null);
      onCompleted?.(text);
    } catch (e) {
      setError(e.message || 'Failed to complete review');
    } finally {
      setSaving(false);
    }
  };

  const approveCurrentPage = async () => {
    if (!session?.id || !page?.id || saving) return;
    if (pageIndex >= pages.length - 1) {
      await complete();
      return;
    }
    await savePage('accepted', true);
  };

  const saveAsset = async (payload) => {
    if (!session?.id || !page?.id) return;
    setSaving(true); setError('');
    try {
      const updated = assetMode === 'legend'
        ? await createReviewLegend(session.id, page.id, payload)
        : await createReviewDiagram(session.id, page.id, payload);
      setSession(updated);
      setAssetMode(null);
    } catch (e) {
      setError(e.message || 'Failed to save asset');
    } finally {
      setSaving(false);
    }
  };

  useEffect(() => {
    const reviewMode = !!session?.exists;
    window.dispatchEvent(new CustomEvent('knitting-recipe-mobile-state', {
      detail: { reviewMode, reviewSaving: saving },
    }));
  }, [session?.exists, saving]);

  useEffect(() => {
    return () => {
      window.dispatchEvent(new CustomEvent('knitting-recipe-mobile-state', {
        detail: { reviewMode: false, reviewSaving: false },
      }));
    };
  }, []);

  useEffect(() => {
    const approve = () => approveCurrentPage();
    const pauseReview = () => pause();
    const cancelReview = () => cancel();
    window.addEventListener('knitting-review-mobile-approve', approve);
    window.addEventListener('knitting-review-mobile-pause', pauseReview);
    window.addEventListener('knitting-review-mobile-cancel', cancelReview);
    return () => {
      window.removeEventListener('knitting-review-mobile-approve', approve);
      window.removeEventListener('knitting-review-mobile-pause', pauseReview);
      window.removeEventListener('knitting-review-mobile-cancel', cancelReview);
    };
  }, [session?.id, page?.id, draft, pageIndex, pages.length, saving]);

  if (loading) {
    return <div className="review-panel review-panel--empty"><div className="spinner" /><p>{t('loading')}</p></div>;
  }

  if (!session?.exists) {
    return (
      <div className="review-panel review-panel--empty">
        <Clock3 size={34} />
        <h2>{session?.queued ? t('reviewQueued') : t('reviewReadyEmpty')}</h2>
        <p>{session?.queued ? t('reviewQueuedHint') : t('reviewStartHint')}</p>
        {error && <p className="status-error">{error}</p>}
        {!session?.queued && (
          <button className="btn-primary btn-icon-label" onClick={queueScan} disabled={saving}>
            <Sparkles size={15} />{t('queueTextVersion') || 'Scan pages'}
          </button>
        )}
      </div>
    );
  }

  return (
    <div className="review-panel">
      <div className="review-topbar">
        <div>
          <h2>{t('reviewText')}</h2>
          <p>{pages.length ? `${pageIndex + 1} / ${pages.length} · ${session.accepted_count || 0} ${t('reviewPagesAccepted')}` : ''}</p>
        </div>
        <div className="review-actions">
          <button className="btn-secondary" onClick={cancel} disabled={saving}>{t('cancel') || 'Cancel'}</button>
          <button className="btn-secondary" onClick={pause} disabled={saving}>{t('doLater')}</button>
          <button className="btn-secondary btn-icon-label" onClick={() => setAssetMode('legend')} disabled={!page || saving}>
            <Scissors size={15} />{t('cropLegend')}
          </button>
          <button className="btn-primary btn-icon-label review-insert-diagram" onClick={() => setAssetMode('diagram')} disabled={!page || saving}>
            <Grid3X3 size={16} />{t('insertDiagram')}
          </button>
        </div>
      </div>
      {error && <p className="status-error">{error}</p>}
      {page && (
        <button
          className="review-mobile-diagram-btn"
          onClick={() => setAssetMode('diagram')}
          disabled={!page || saving}
          aria-label={t('insertDiagram')}
        >
          <Grid3X3 size={16} />
          <span>{t('insertDiagram')}</span>
        </button>
      )}
      {page && (
        <div
          className="review-body"
          ref={reviewBodyRef}
          style={{ '--review-mobile-image-size': `${mobileSplit}%` }}
        >
          <div className="review-page-side">
            <div className="review-page-image-label">
              <span>{pages.length ? `${t('pdfPage') || 'Page'} ${pageIndex + 1} / ${pages.length}` : t('pdfPage') || 'Page'}</span>
              <strong>{page.page_key}</strong>
            </div>
            <div className="review-mobile-zoom-controls" aria-label={t('zoom') || 'Zoom'}>
              <button
                type="button"
                onClick={() => setMobileImageZoom(z => Math.max(0.5, Math.round((z - 0.15) * 100) / 100))}
                disabled={mobileImageZoom <= 0.5}
                aria-label={t('zoomOut') || 'Zoom out'}
              >
                <ZoomOut size={16} />
              </button>
              <span>{Math.round(mobileImageZoom * 100)}%</span>
              <button
                type="button"
                onClick={() => setMobileImageZoom(z => Math.min(3, Math.round((z + 0.15) * 100) / 100))}
                disabled={mobileImageZoom >= 3}
                aria-label={t('zoomIn') || 'Zoom in'}
              >
                <ZoomIn size={16} />
              </button>
            </div>
            <img
              src={pageSrc}
              alt=""
              style={{ '--review-mobile-image-zoom': mobileImageZoom }}
            />
          </div>
          <div
            className="review-mobile-splitter"
            role="separator"
            aria-orientation="horizontal"
            aria-label={t('resize') || 'Resize panes'}
            onPointerDown={startMobileSplitDrag}
            onPointerMove={moveMobileSplitDrag}
          >
            <span />
          </div>
          <div className="review-text-side" data-recipe-editor-scope>
            <div className="review-page-nav">
              <button className="btn-secondary" data-recipe-leave onClick={goPreviousPage} disabled={pageIndex === 0 || saving}>
                <ChevronLeft size={15} />{t('previous') || 'Previous'}
              </button>
              <span>{page.page_key}</span>
              <button className="btn-secondary" data-recipe-leave onClick={goNextPage} disabled={pageIndex >= pages.length - 1 || saving}>
                {t('next') || 'Next'}<ChevronRight size={15} />
              </button>
            </div>
            <div className="review-source-pair">
              <details className="review-raw-ocr">
                <summary>
                  <span>{t('rawOcr') || 'AI scan'}</span>
                  <small>{page.page_key}</small>
                </summary>
                <pre>{cleanReviewDraftText(sourceText) || t('noTextDetected') || 'No text detected'}</pre>
              </details>
              <div className="review-suggestion-head">
                <div>
                  <span>{t('aiSuggestion') || 'AI suggestion'}</span>
                  <small>{pages.length ? `${t('pdfPage') || 'Page'} ${pageIndex + 1} / ${pages.length} · ${page.page_key}` : page.page_key}</small>
                </div>
                <button className="btn-secondary" onClick={resetToRaw} disabled={saving || !sourceText}>
                  <RotateCcw size={14} />{t('resetToRawOcr') || 'Reset to AI scan'}
                </button>
              </div>
            </div>
            <div data-recipe-editor-scope>
              <RecipeTextEditor className="review-textarea" value={draft} onChange={setDraft}
                navigationKey={page?.id} dirty={draft !== cleanReviewDraftText(page?.reviewed_text || page?.source_text || page?.ocr_text || '')} />
            </div>
            {(page.diagrams?.length > 0 || page.legends?.length > 0) && (
              <div className="review-assets">
                {page.diagrams?.map(item => <img key={item.id} src={reviewAssetUrl(recipeId, item.image_path)} alt={item.title} />)}
                {page.legends?.map(item => <img key={item.id} src={reviewAssetUrl(recipeId, item.image_path)} alt={item.title} />)}
              </div>
            )}
            <div className="review-bottom-actions">
              <button className="btn-secondary" onClick={() => savePage('draft')} disabled={saving}><Save size={15} />{t('saveChanges')}</button>
              <button className="btn-primary" onClick={() => savePage('accepted', true)} disabled={saving}>
                <CheckCircle2 size={15} />{pageIndex >= pages.length - 1 ? t('acceptPage') : t('acceptNext')}
              </button>
              <button className="btn-primary" onClick={complete} disabled={saving || !pages.length}>
                {t('completeReview')}
              </button>
            </div>
          </div>
        </div>
      )}
      {page && (
        <div className="review-mobile-page-nav" aria-label={t('pageNavigation') || 'Page navigation'}>
          <button data-recipe-leave onClick={goPreviousPage} disabled={pageIndex === 0 || saving} aria-label={t('previous') || 'Previous'}>
            <ChevronLeft size={18} />
          </button>
          <span>
            {pages.length ? `${t('pdfPage') || 'Page'} ${pageIndex + 1} / ${pages.length}` : t('pdfPage') || 'Page'}
            {page.page_key ? ` · ${page.page_key}` : ''}
          </span>
          <button data-recipe-leave onClick={goNextPage} disabled={pageIndex >= pages.length - 1 || saving} aria-label={t('next') || 'Next'}>
            <ChevronRight size={18} />
          </button>
        </div>
      )}
      {assetMode && page && (
        <ReviewAssetModal
          t={t}
          mode={assetMode}
          imageSrc={pageSrc}
          onClose={() => setAssetMode(null)}
          onSave={saveAsset}
        />
      )}
    </div>
  );
}

function reviewPageImageSrc(recipe, recipeId, pageKey) {
  if (!recipe || !pageKey) return '';
  return recipe.file_type === 'pdf' ? pdfPageUrl(recipeId, pageKey) : imageUrl(recipeId, pageKey, recipe.thumbnail_version);
}

function ReviewAssetModal({ t, mode, imageSrc, onClose, onSave }) {
  const imgRef = useRef(null);
  const interactionRef = useRef(null);
  const [controlsOpen, setControlsOpen] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth > 640 : true
  );
  const [natural, setNatural] = useState({ w: 1, h: 1 });
  const [points, setPoints] = useState({
    tl: { x: 20, y: 20 },
    tr: { x: 75, y: 20 },
    br: { x: 75, y: 58 },
    bl: { x: 20, y: 58 },
  });
  const [title, setTitle] = useState(mode === 'legend' ? t('legendDefaultTitle') : t('diagramDefaultTitle'));
  const [cols, setCols] = useState(10);
  const [rows, setRows] = useState(10);
  const [opacity, setOpacity] = useState(0.85);
  const [backgroundBlur, setBackgroundBlur] = useState(0);
  const [gridLineWidth, setGridLineWidth] = useState(1);

  const clampPoint = (point) => ({
    x: Math.max(0, Math.min(100, Number(point.x))),
    y: Math.max(0, Math.min(100, Number(point.y))),
  });

  const pointOrder = ['tl', 'tr', 'br', 'bl'];
  const bounds = pointOrder.reduce((acc, key) => ({
    minX: Math.min(acc.minX, points[key].x),
    maxX: Math.max(acc.maxX, points[key].x),
    minY: Math.min(acc.minY, points[key].y),
    maxY: Math.max(acc.maxY, points[key].y),
  }), { minX: 100, maxX: 0, minY: 100, maxY: 0 });

  const movePoints = (startPoints, dx, dy) => {
    const minX = Math.min(...pointOrder.map(key => startPoints[key].x));
    const maxX = Math.max(...pointOrder.map(key => startPoints[key].x));
    const minY = Math.min(...pointOrder.map(key => startPoints[key].y));
    const maxY = Math.max(...pointOrder.map(key => startPoints[key].y));
    const safeDx = Math.max(-minX, Math.min(100 - maxX, dx));
    const safeDy = Math.max(-minY, Math.min(100 - maxY, dy));
    setPoints(Object.fromEntries(pointOrder.map(key => [
      key,
      { x: startPoints[key].x + safeDx, y: startPoints[key].y + safeDy },
    ])));
  };

  const updatePoint = (key, point) => {
    setPoints(prev => ({ ...prev, [key]: clampPoint(point) }));
  };

  const pointToPercent = (event) => {
    const rect = imgRef.current?.getBoundingClientRect();
    if (!rect?.width || !rect?.height) return { x: 0, y: 0 };
    return {
      x: ((event.clientX - rect.left) / rect.width) * 100,
      y: ((event.clientY - rect.top) / rect.height) * 100,
    };
  };

  const startInteraction = (event, type, handle = '') => {
    event.preventDefault();
    event.stopPropagation();
    const startPoint = pointToPercent(event);
    const startPoints = JSON.parse(JSON.stringify(points));
    interactionRef.current = { type, handle, startPoint, startPoints };
    event.currentTarget.setPointerCapture?.(event.pointerId);
  };

  const moveInteraction = (event) => {
    const active = interactionRef.current;
    if (!active) return;
    event.preventDefault();
    const point = pointToPercent(event);
    const dx = point.x - active.startPoint.x;
    const dy = point.y - active.startPoint.y;
    if (active.type === 'move') {
      movePoints(active.startPoints, dx, dy);
    } else if (active.type === 'corner') {
      updatePoint(active.handle, {
        x: active.startPoints[active.handle].x + dx,
        y: active.startPoints[active.handle].y + dy,
      });
    }
  };

  const endInteraction = (event) => {
    interactionRef.current = null;
    event.currentTarget.releasePointerCapture?.(event.pointerId);
  };

  const resetSelection = () => {
    setPoints({
      tl: { x: 20, y: 20 },
      tr: { x: 75, y: 20 },
      br: { x: 75, y: 58 },
      bl: { x: 20, y: 58 },
    });
    setOpacity(0.85);
    setBackgroundBlur(0);
    setGridLineWidth(1);
  };

  const adjustCols = (delta) => setCols(value => Math.max(1, Math.min(200, value + delta)));
  const adjustRows = (delta) => setRows(value => Math.max(1, Math.min(200, value + delta)));

  const interpolate = (a, b, t) => ({
    x: a.x + (b.x - a.x) * t,
    y: a.y + (b.y - a.y) * t,
  });

  const pointToPixel = (point) => ({
    x: Math.round(natural.w * point.x / 100),
    y: Math.round(natural.h * point.y / 100),
  });

  const crop = {
    x: Math.round(natural.w * bounds.minX / 100),
    y: Math.round(natural.h * bounds.minY / 100),
    width: Math.round(natural.w * (bounds.maxX - bounds.minX) / 100),
    height: Math.round(natural.h * (bounds.maxY - bounds.minY) / 100),
    points: pointOrder.map(key => pointToPixel(points[key])),
  };

  const save = () => {
    onSave({
      title,
      crop,
      grid_columns: mode === 'diagram' ? cols : 0,
      grid_rows: mode === 'diagram' ? rows : 0,
      rotation: 0,
      grid_line_width: mode === 'diagram' ? gridLineWidth : 1,
    });
  };

  return (
    <div className="review-asset-overlay" onClick={onClose}>
      <div className="review-asset-modal" onClick={e => e.stopPropagation()}>
        <div className="review-asset-head">
          <div>
            <h3>{mode === 'legend' ? t('cropLegend') : t('insertDiagram')}</h3>
            <p>{mode === 'legend' ? t('cropLegendHint') : t('insertDiagramHint')}</p>
          </div>
          <div className="review-asset-head-actions">
            <button
              type="button"
              className={`review-asset-settings-toggle ${controlsOpen ? 'active' : ''}`}
              onClick={() => setControlsOpen(open => !open)}
              aria-label={t('settings')}
              title={t('settings')}
            >
              <SlidersHorizontal size={18} />
            </button>
            <button className="modal-close" onClick={onClose}><X size={20} /></button>
          </div>
        </div>
        <div className={`review-asset-body ${controlsOpen ? 'controls-open' : 'controls-closed'}`}>
          <div className="review-asset-preview">
            <div className="review-asset-canvas">
              <img
                ref={imgRef}
                src={imageSrc}
                alt=""
                onLoad={e => setNatural({ w: e.currentTarget.naturalWidth || 1, h: e.currentTarget.naturalHeight || 1 })}
                style={{ filter: mode === 'diagram' && backgroundBlur > 0 ? `blur(${backgroundBlur}px)` : undefined }}
              />
              <div
                className="review-crop-freeform"
                onPointerDown={e => startInteraction(e, 'move')}
                onPointerMove={moveInteraction}
                onPointerUp={endInteraction}
                onPointerCancel={endInteraction}
                style={{
                  opacity,
                }}
              >
                <svg className="review-crop-svg" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
                  <polygon
                    className={mode === 'diagram' ? 'review-crop-polygon review-crop-polygon--grid' : 'review-crop-polygon'}
                    points={pointOrder.map(key => `${points[key].x},${points[key].y}`).join(' ')}
                  />
                  {mode === 'diagram' && Array.from({ length: Math.max(0, cols - 1) }).map((_, index) => {
                    const tValue = (index + 1) / cols;
                    const top = interpolate(points.tl, points.tr, tValue);
                    const bottom = interpolate(points.bl, points.br, tValue);
                    return <line key={`col-${index}`} x1={top.x} y1={top.y} x2={bottom.x} y2={bottom.y} />;
                  })}
                  {mode === 'diagram' && Array.from({ length: Math.max(0, rows - 1) }).map((_, index) => {
                    const tValue = (index + 1) / rows;
                    const left = interpolate(points.tl, points.bl, tValue);
                    const right = interpolate(points.tr, points.br, tValue);
                    return <line key={`row-${index}`} x1={left.x} y1={left.y} x2={right.x} y2={right.y} />;
                  })}
                </svg>
                {pointOrder.map(handle => (
                  <button
                    type="button"
                    key={handle}
                    className="review-crop-point"
                    aria-label={`${t('cropResize')} ${handle}`}
                    onPointerDown={e => startInteraction(e, 'corner', handle)}
                    onPointerMove={moveInteraction}
                    onPointerUp={endInteraction}
                    onPointerCancel={endInteraction}
                    style={{
                      left: `${points[handle].x}%`,
                      top: `${points[handle].y}%`,
                    }}
                  />
                ))}
              </div>
              {mode === 'diagram' && (
                <div className="review-grid-quickbar" aria-label={t('diagramGridControls') || 'Grid controls'}>
                  <button type="button" onClick={() => adjustRows(-1)} disabled={rows <= 1} title={t('diagramRows')}><Minus size={13} /><span>{t('diagramRows')}</span></button>
                  <button type="button" onClick={() => adjustRows(1)} title={t('diagramRows')}><Plus size={13} /><span>{t('diagramRows')}</span></button>
                  <button type="button" onClick={() => adjustCols(-1)} disabled={cols <= 1} title={t('diagramColumns')}><Minus size={13} /><span>{t('diagramColumns')}</span></button>
                  <button type="button" onClick={() => adjustCols(1)} title={t('diagramColumns')}><Plus size={13} /><span>{t('diagramColumns')}</span></button>
                </div>
              )}
            </div>
          </div>
          <div className="review-asset-controls">
            <label className="review-control-field">{t('diagramTitle')}<input value={title} onChange={e => setTitle(e.target.value)} /></label>
            {mode === 'diagram' && (
              <>
                <div className="review-control-grid">
                  <label>{t('diagramColumns')}<input type="number" min="1" max="200" value={cols} onChange={e => setCols(Number(e.target.value) || 1)} /></label>
                  <label>{t('diagramRows')}<input type="number" min="1" max="200" value={rows} onChange={e => setRows(Number(e.target.value) || 1)} /></label>
                </div>
                <label>{t('diagramOverlay')}<input type="range" min="0.2" max="1" step="0.05" value={opacity} onChange={e => setOpacity(Number(e.target.value))} /></label>
                <label>{t('diagramBackgroundBlur')}<input type="range" min="0" max="8" step="0.5" value={backgroundBlur} onChange={e => setBackgroundBlur(Number(e.target.value))} /></label>
                <label>{t('diagramLineWidth')}<input type="range" min="1" max="8" step="1" value={gridLineWidth} onChange={e => setGridLineWidth(Number(e.target.value))} /></label>
              </>
            )}
            <p className="review-control-note">{t('cropResize')}: {t('diagramDragCorners') || 'Drag the four corners to fit the skewed diagram.'}</p>
            <button className="btn-secondary" type="button" onClick={resetSelection}>{t('resetSelection')}</button>
          </div>
        </div>
        <div className="review-asset-footer">
          <button className="btn-secondary" onClick={onClose}>{t('cancel')}</button>
          <button className="btn-primary" onClick={save}>{t('saveChanges')}</button>
        </div>
      </div>
    </div>
  );
}

function TextVersionPanel({ readingToolbar, t, recipeId, language, aiEnabled, textVersion, setTextVersion, loading, setLoading, onTextJobQueued, onReviewReady, panelRef, onPanelScroll }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [generationJob, setGenerationJob] = useState(null);
  const [readySession, setReadySession] = useState(null);

  useEffect(() => {
    setDraft(textVersion?.content_markdown || '');
    setEditing(false);
  }, [textVersion?.content_markdown]);

  const hasText = !!textVersion?.content_markdown;
  const jobStatus = generationJob?.status || '';
  const isGenerating = ['queued', 'running'].includes(jobStatus);
  const isWaitingForOwner = ['awaiting_approval', 'blocked_auth', 'blocked_usage', 'interrupted'].includes(jobStatus);
  const isReviewReady = !!readySession?.exists || jobStatus === 'ready_to_review';

  const refreshGenerationState = useCallback(async () => {
    if (!aiEnabled || hasText) {
      setGenerationJob(null);
      setReadySession(null);
      return;
    }
    const session = await fetchReviewSession(recipeId).catch(() => null);
    if (session?.exists) {
      setReadySession(session);
      setGenerationJob(prev => prev ? { ...prev, status: 'ready_to_review' } : { status: 'ready_to_review' });
      return;
    }
    const queue = await fetchWorkQueue().catch(() => null);
    const job = queue?.ai_jobs?.find(item => item.recipe_id === recipeId && ['queued', 'running', 'ready_to_review', 'awaiting_approval', 'blocked_auth', 'blocked_usage', 'interrupted'].includes(item.status));
    setGenerationJob(job || null);
    setReadySession(null);
  }, [aiEnabled, hasText, recipeId]);

  useEffect(() => {
    if (!aiEnabled || hasText) {
      setGenerationJob(null);
      setReadySession(null);
      return undefined;
    }
    let cancelled = false;
    const tick = async () => {
      if (cancelled) return;
      await refreshGenerationState();
    };
    tick();
    const timer = window.setInterval(tick, 3000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [aiEnabled, hasText, refreshGenerationState]);

  const generate = async () => {
    if (textVersion?.exists && !window.confirm(t('regenerateTextConfirm'))) return;
    setLoading(true); setError('');
    try {
      const result = await createTextVersionJob(recipeId, language);
      setGenerationJob(result?.job || { status: 'queued' });
      onTextJobQueued?.();
      await refreshGenerationState();
    } catch (e) {
      setError(e.message || t('textVersionGenerateError'));
    } finally {
      setLoading(false);
    }
  };

  const save = async () => {
    setSaving(true); setError('');
    try {
      const result = await saveTextVersion(recipeId, draft, language, textVersion?.format_version || 'gfm-v1');
      setTextVersion(result);
      setEditing(false);
    } catch (e) {
      setError(e.message || t('textVersionSaveError'));
    } finally {
      setSaving(false);
    }
  };

  const openReview = async () => {
    const session = readySession?.exists ? readySession : await fetchReviewSession(recipeId);
    if (session?.exists) {
      onReviewReady?.(session);
    }
  };

  if (loading) {
    return <div className="text-version-panel" data-recipe-scroll ref={panelRef} onScroll={onPanelScroll}>{readingToolbar}<div className="spinner" /><p>{t('loading')}</p></div>;
  }

  return (
    <div className="text-version-panel" data-recipe-scroll ref={panelRef} onScroll={onPanelScroll} data-recipe-editor-scope>
      {readingToolbar}
      {(!hasText || editing) && <div className="text-version-header">
        <div>
          <h2>{t('textVersion')}</h2>
          <p>{hasText ? t('textVersionReadyHint') : t('textVersionEmptyHint')}</p>
        </div>
        <div className="text-version-actions">
          {hasText && !editing && <button className="btn-secondary btn-icon-label" onClick={() => setEditing(true)}><Pencil size={15} />{t('edit')}</button>}
          {editing && <button className="btn-primary btn-icon-label" onClick={save} disabled={saving}><Save size={15} />{saving ? t('saving') : t('saveChanges')}</button>}
          {editing && <button className="btn-secondary" onClick={() => { setDraft(textVersion?.content_markdown || ''); setEditing(false); }}>{t('cancel')}</button>}
          {aiEnabled && <button className="btn-secondary btn-icon-label" onClick={generate} disabled={loading || saving}>
            <Sparkles size={15} />{textVersion?.requires_owner_approval ? t('chatgptRequestOcr') : hasText ? t('regenerateTextVersion') : (t('queueTextVersion') || t('createTextVersion'))}
          </button>}
        </div>
      </div>}
      {textVersion?.is_outdated && editing && <p className="text-version-warning">{t('textVersionOutdated')}</p>}
      {error && <p className="status-error">{error}</p>}
      {!hasText && (isGenerating || isReviewReady || isWaitingForOwner) ? (
        <div className="text-generation-state">
          <div className={`text-generation-state-icon ${isReviewReady ? 'text-generation-state-icon--ready' : ''}`}>
            {isReviewReady ? <CheckCircle2 size={34} /> : isWaitingForOwner ? <Clock3 size={34} /> : <div className="spinner" />}
          </div>
          <h3>{isReviewReady ? t('reviewReadyTitle') : isWaitingForOwner ? t(`aiJob_${jobStatus}`) : t('textGenerationWorkingTitle')}</h3>
          <p>{isReviewReady ? t('reviewReadyHint') : isWaitingForOwner ? t('chatgptApprovalHint') : t('textGenerationWorkingHint')}</p>
          <button
            className={`text-generation-review-btn ${isReviewReady ? 'text-generation-review-btn--ready' : ''}`}
            onClick={openReview}
            disabled={!isReviewReady}
          >
            <CheckCircle2 size={18} />
            {t('reviewText')}
          </button>
        </div>
      ) : null}
      {editing || !hasText ? (
        (isGenerating || isReviewReady || isWaitingForOwner) ? null : (
          <RecipeTextEditor className="text-version-editor" value={draft} onChange={setDraft}
            initialPreview={false} navigationKey={recipeId} dirty={draft !== (textVersion?.content_markdown || '')} />
        )
      ) : (
        <RecipeReader content={textVersion.content_markdown} formatVersion={textVersion.format_version} outdated={textVersion.is_outdated}
          documentControls={<>
            <p className="recipe-reader-hint">{t('textVersionReadyHint')}</p>
            {textVersion.is_outdated && <p className="text-version-warning">{t('textVersionOutdated')}</p>}
            <div className="recipe-reader-document-actions">
              <button className="btn-secondary btn-icon-label" onClick={() => setEditing(true)}><Pencil size={15} />{t('edit')}</button>
              {aiEnabled && <button className="btn-secondary btn-icon-label" onClick={generate} disabled={loading || saving}>
                <Sparkles size={15} />{textVersion.requires_owner_approval ? t('chatgptRequestOcr') : t('regenerateTextVersion')}
              </button>}
            </div>
            <GenerationAuditBar audit={textVersion.generation_audit} t={t} />
          </>}
          legacyView={<MarkdownView content={textVersion.content_markdown} />} />
      )}
    </div>
  );
}

function MarkdownView({ content }) {
  const lines = content.split(/\r?\n/);
  const elements = [];
  let code = null;
  lines.forEach((line, i) => {
    if (/^```/.test(line.trim())) {
      if (code) {
        elements.push(<pre key={`code-${i}`} className="markdown-code"><code>{code.lines.join('\n')}</code></pre>);
        code = null;
      } else {
        code = { lines: [] };
      }
      return;
    }
    if (code) {
      code.lines.push(line);
      return;
    }
    if (line.trim() === '---') { elements.push(<hr key={i} />); return; }
    if (!line.trim()) { elements.push(<br key={i} />); return; }
    if (line.startsWith('### ')) { elements.push(<h4 key={i}>{line.slice(4)}</h4>); return; }
    if (line.startsWith('## ')) { elements.push(<h3 key={i}>{line.slice(3)}</h3>); return; }
    if (line.startsWith('# ')) { elements.push(<h2 key={i}>{line.slice(2)}</h2>); return; }
    const img = line.match(/^!\[([^\]]*)\]\(([^)]+)\)$/);
    if (img) {
      const src = safeMarkdownImageSrc(img[2]);
      if (src) elements.push(<img key={i} className="markdown-image" src={src} alt={img[1]} />);
      return;
    }
    if (/^[-*]\s+/.test(line)) { elements.push(<p key={i} className="markdown-bullet">{line.replace(/^[-*]\s+/, '')}</p>); return; }
    if (/^_.*_$/.test(line.trim())) { elements.push(<p key={i} className="markdown-note">{line.trim().slice(1, -1)}</p>); return; }
    elements.push(<p key={i}>{line}</p>);
  });
  if (code) {
    elements.push(<pre key="code-final" className="markdown-code"><code>{code.lines.join('\n')}</code></pre>);
  }
  return (
    <div className="markdown-view">
      {elements}
    </div>
  );
}

function safeMarkdownImageSrc(rawSrc) {
  if (!rawSrc || /[\u0000-\u001f\u007f\s]/.test(rawSrc)) return '';
  try {
    const parsed = new URL(rawSrc, window.location.origin);
    if (parsed.origin !== window.location.origin) return '';
    if (!parsed.pathname.startsWith('/api/recipes/')) return '';
    return parsed.pathname + parsed.search + parsed.hash;
  } catch (_) {
    return '';
  }
}

function formatAuditNumber(value) {
  const n = Number(value || 0);
  return Number.isFinite(n) ? n.toLocaleString() : '0';
}

function formatAuditDuration(value) {
  const seconds = Math.max(0, Math.round(Number(value) || 0));
  if (seconds < 60) return `${seconds}s`;
  return `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
}

function GenerationAuditBar({ audit, t }) {
  if (!audit) return null;
  const providerTokens = audit.provider_total_tokens ?? 0;
  const estimated = audit.estimated_input_tokens ?? 0;
  const warnings = audit.warnings || [];
  return (
    <div className="text-generation-audit">
      <div className="tga-main">
        <span><strong>{t('generationWorkflow') || 'Workflow'}:</strong> {audit.workflow || audit.model || 'Text generation'}</span>
        <span>{t('aiPagesShort') || 'Pages'}: {formatAuditNumber(audit.pages_processed)}</span>
        <span>{t('generationTime') || 'Time'}: {formatAuditDuration(audit.duration_seconds)}</span>
        <span>{t('generationProviderTokens') || 'Provider tokens'}: {formatAuditNumber(providerTokens)}</span>
        <span>{t('generationEstimatedInput') || 'Estimated input'}: {formatAuditNumber(estimated)}</span>
        <span>{t('generationOutputWords') || 'Output words'}: {formatAuditNumber(audit.output_words)}</span>
      </div>
      {(audit.token_report_note || warnings.length > 0) && (
        <p>{audit.token_report_note || warnings[0]}</p>
      )}
    </div>
  );
}

/* ─── Sidebar info content — shared between desktop sidebar and mobile Info panel ── */
function SidebarInfoContent({ recipe, recipeId, thumbCacheBust, thumbSet, onUpdated, showCover = true, enableExternalProjectControls = false }) {
  const { t, language } = useApp();
  return (
    <>
      {showCover && (
        <div className="viewer-cover-wrap">
          <img
            key={thumbCacheBust || recipe.thumbnail_version || 'initial'}
            className="viewer-cover-thumb"
            src={thumbnailUrl(recipeId, thumbCacheBust || recipe.thumbnail_version)}
            alt="Cover"
          />
          {thumbSet && <div className="viewer-cover-badge">✓ Cover updated!</div>}
        </div>
      )}

      <h1 className="viewer-title">{recipe.title}</h1>
      {recipe.description && <p className="viewer-description">{recipe.description}</p>}

      <ProjectStatus recipe={recipe} onUpdated={onUpdated} enableExternalControls={enableExternalProjectControls} />

      {recipe.categories.length > 0 && (
        <div className="viewer-meta-group">
          <div className="viewer-meta-label"><FolderOpen size={14} /><span>{t('categories')}</span></div>
          <div className="viewer-meta-pills">
            {recipe.categories.map(cat => (
              <span key={cat} className="meta-pill category-pill">{cat}</span>
            ))}
          </div>
        </div>
      )}

      {recipe.tags.length > 0 && (
        <div className="viewer-meta-group">
          <div className="viewer-meta-label"><Tag size={14} /><span>{t('tags')}</span></div>
          <div className="viewer-meta-pills">
            {recipe.tags.map(tag => <span key={tag} className="meta-pill">{tag}</span>)}
          </div>
        </div>
      )}

      <p className="viewer-date">
        {t('added')} {new Date(recipe.created_date).toLocaleDateString(
          getLanguageLocale(language),
          { year: 'numeric', month: 'long', day: 'numeric' }
        )}
      </p>
    </>
  );
}

function EditModal({ t, recipe, onClose, onSaved }) {
  const [title, setTitle]           = useState(recipe.title);
  const [description, setDesc]      = useState(recipe.description || '');
  const [selCats, setSelCats]       = useState(recipe.categories);
  const [selTags, setSelTags]       = useState(recipe.tags);
  const [saving, setSaving]         = useState(false);

  const handleSave = async () => {
    if (!title.trim()) return alert(t('recipeNameLabel') + ' is required.');
    setSaving(true);
    try {
      const fd = new FormData();
      fd.append('title', title.trim());
      fd.append('description', description.trim());
      fd.append('categories', selCats.join(','));
      fd.append('tags', selTags.join(','));
      const updated = await updateRecipe(recipe.id, fd);
      onSaved(updated);
    } catch (e) {
      alert('Failed to save.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="modal-overlay modal-overlay--bottom-mobile" onClick={onClose}>
      <div className="edit-modal" onClick={e => e.stopPropagation()}>
        <div className="modal-header">
          <h3>{t('editRecipeTitle')}</h3>
          <button className="modal-close" onClick={onClose}><X size={20} /></button>
        </div>
        <div className="modal-body">
          <label className="form-label">{t('recipeNameLabel')} *</label>
          <input className="form-input" value={title} onChange={e => setTitle(e.target.value)}
            placeholder={t('recipeNamePlaceholder')} />

          <label className="form-label">{t('notesLabel')}</label>
          <textarea className="form-input form-textarea" value={description}
            onChange={e => setDesc(e.target.value)} placeholder={t('notesPlaceholder')} rows={3} />

          <TaxonomyField
            type="category"
            label={t('categoryLabel')}
            values={selCats}
            onChange={setSelCats}
          />

          <TaxonomyField
            type="tag"
            label={t('tagsLabel')}
            values={selTags}
            onChange={setSelTags}
          />
        </div>
        <div className="modal-footer">
          <button className="btn-secondary" onClick={onClose}>{t('cancel')}</button>
          <button className="btn-primary" onClick={handleSave} disabled={saving}>
            {saving ? t('saving') : t('saveChanges')}
          </button>
        </div>
      </div>
    </div>
  );
}
