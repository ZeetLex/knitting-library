/**
 * In-app guide for members and library administrators.
 *
 * Layout follows Settings: a sticky sidebar with the title, search and
 * contents on wide screens; on narrow screens the search sits on top and
 * each section is a collapsible card. Searching filters every section down
 * to the matching topics and highlights the words that matched.
 */

import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen, Boxes, ChevronDown, ChevronLeft, Compass, ExternalLink, Eye, FileText,
  FolderOpen, LifeBuoy, Link, Package, PenTool, Scissors, Search, SearchX, Settings,
  ShieldCheck, Sparkles, Upload, Wrench, X,
} from 'lucide-react';
import { useApp } from '../utils/AppContext';
import { highlightTerms, matchRanges, searchHelp } from '../utils/helpSearch.mjs';
import './HelpPage.css';

const OIDC_GUIDE_URL = 'https://github.com/ZeetLex/knitting-library/blob/beta/docs/oidc.md';
const ISSUES_URL = 'https://github.com/ZeetLex/knitting-library/issues';

// Each item is a translation key; items with a labelKey are topics, the
// first unlabelled item is the section's introduction.
function helpSections() {
  return [
    {
      id: 's1', icon: <Compass size={18} />, titleKey: 'helpS1Title',
      items: [
        { key: 'helpS1Intro' },
        { labelKey: 'helpLabelSignIn', key: 'helpS1SignIn' },
        { labelKey: 'helpLabelHomeDashboard', key: 'helpS1Home' },
        { labelKey: 'helpLabelNavigation', key: 'helpS1Nav' },
        { labelKey: 'helpLabelHomeShortcut', key: 'helpS1Logo' },
      ],
    },
    {
      id: 's-oidc', icon: <ShieldCheck size={18} />, titleKey: 'oidcTitle',
      items: [
        { key: 'helpOidcIntro' },
        { labelKey: 'oidcLink', key: 'helpOidcLink' },
        { labelKey: 'settingsAdministration', key: 'helpOidcAdmin', href: OIDC_GUIDE_URL, linkKey: 'helpOidcGuide' },
        { labelKey: 'oidcDisconnect', key: 'helpOidcDisconnect' },
      ],
    },
    {
      id: 's2', icon: <BookOpen size={18} />, titleKey: 'helpS2Title',
      items: [
        { key: 'helpS2Intro' },
        { labelKey: 'helpLabelAddingRecipes', key: 'helpS2Add' },
        { labelKey: 'helpLabelSearchFilters', key: 'helpS2Search' },
        { labelKey: 'helpLabelGridSizes', key: 'helpS2Grid' },
        { labelKey: 'categories', key: 'helpS2Categories' },
        { labelKey: 'tags', key: 'helpS2Tags' },
        { labelKey: 'selectionModeOn', key: 'helpLibrarySelection' },
      ],
    },
    {
      id: 's3', icon: <Eye size={18} />, titleKey: 'helpS3Title',
      items: [
        { key: 'helpS3Intro' },
        { labelKey: 'helpLabelPdfRecipes', key: 'helpS3PDF' },
        { labelKey: 'helpLabelImageRecipes', key: 'helpS3Images' },
        { labelKey: 'helpLabelDownload', key: 'helpS3Download' },
        { labelKey: 'helpLabelEditingDetails', key: 'helpS3Edit' },
        { labelKey: 'helpLabelMobileLayout', key: 'helpS3Mobile' },
      ],
    },
    {
      id: 's4', icon: <PenTool size={18} />, titleKey: 'helpS4Title',
      items: [
        { key: 'helpS4Intro' },
        { labelKey: 'helpLabelAnnotations', key: 'helpS4Annotate' },
        { labelKey: 'helpLabelRowCounter', key: 'helpS4RowCounter' },
        { labelKey: 'helpLabelIncreaseDecrease', key: 'helpS4IncreaseDecrease' },
        { labelKey: 'helpLabelSavedRows', key: 'helpS4SaveRow' },
        { labelKey: 'toolNotes', key: 'helpS4Notes' },
      ],
    },
    {
      id: 's5', icon: <FolderOpen size={18} />, titleKey: 'helpS5Title',
      items: [
        { key: 'helpS5Intro' },
        { labelKey: 'helpLabelStartingProject', key: 'helpS5Start' },
        { labelKey: 'helpLabelFinishing', key: 'helpS5Finish' },
        { labelKey: 'projectDetails', key: 'helpS5Details' },
        { labelKey: 'projectAttachRecipe', key: 'helpS5Attach' },
        { labelKey: 'projectProgress', key: 'helpS5Workspace' },
        { labelKey: 'projectMoreActions', key: 'helpProjectLifecycle' },
        { labelKey: 'helpLabelGridSizes', key: 'helpS5Layout' },
        { labelKey: 'helpLabelStatusFilter', key: 'helpS5Filter' },
      ],
    },
    {
      id: 's-project-tools', icon: <Wrench size={18} />, titleKey: 'projectTools',
      items: [
        { key: 'helpS5Tools' },
        { labelKey: 'toolCounterModeRounds', key: 'helpS4RowCounter' },
        { labelKey: 'toolNamedCounters', key: 'helpProjectNamedCounters' },
        { labelKey: 'toolSaveCheckpoint', key: 'helpProjectCheckpoints' },
        { labelKey: 'projectToolGoal', key: 'helpS5ToolLayout' },
        { labelKey: 'toolShape', key: 'helpS4IncreaseDecrease' },
        { labelKey: 'toolNotes', key: 'helpProjectToolNotes' },
      ],
    },
    {
      id: 's6', icon: <Package size={18} />, titleKey: 'helpS6Title',
      items: [
        { key: 'helpS6Intro' },
        { labelKey: 'helpLabelAddingYarn', key: 'helpS6Add' },
        { labelKey: 'helpLabelAutoFillUrl', key: 'helpS6URL' },
        { labelKey: 'helpLabelColourVariants', key: 'helpS6Colours' },
      ],
    },
    {
      id: 's7', icon: <Boxes size={18} />, titleKey: 'helpS7Title',
      items: [
        { key: 'helpS7Intro' },
        { labelKey: 'helpLabelAddingItems', key: 'helpS7Add' },
        { labelKey: 'helpLabelAdjustingStock', key: 'helpS7Adjust' },
        { labelKey: 'helpLabelLinkingProjects', key: 'helpS7Link' },
        { labelKey: 'helpLabelAdjustmentLog', key: 'helpS7Log' },
      ],
    },
    {
      id: 's8', icon: <Upload size={18} />, titleKey: 'helpS8Title',
      items: [
        { key: 'helpS8Intro' },
        { labelKey: 'helpLabelHowToImport', key: 'helpS8How' },
        { labelKey: 'helpLabelWizard', key: 'helpS8Wizard' },
      ],
    },
    {
      id: 's-drops', icon: <Link size={18} />, titleKey: 'dropsImportTitle',
      items: [
        { key: 'helpDropsImport' },
        { labelKey: 'dropsStage_ready', key: 'helpDropsReview' },
        { labelKey: 'workQueueTitle', key: 'helpDropsQueue' },
        { labelKey: 'dropsUseFiles', key: 'helpDropsFallback' },
      ],
    },
    {
      id: 's9', icon: <Scissors size={18} />, titleKey: 'helpS9Title',
      items: [
        { key: 'helpS9Intro' },
        { labelKey: 'helpLabelRotate', key: 'helpS9Rotate' },
        { labelKey: 'helpLabelPerspectiveCrop', key: 'helpS9Crop' },
        { labelKey: 'helpLabelReorderPages', key: 'helpS9Reorder' },
        { labelKey: 'adjustImage', key: 'helpImageAdjust' },
      ],
    },
    {
      id: 's10', icon: <FileText size={18} />, titleKey: 'helpS10TextTitle',
      items: [
        { key: 'helpS10TextIntro' },
        { labelKey: 'helpLabelTextVersionOpen', key: 'helpS10TextOpen' },
        { labelKey: 'helpLabelTextVersionCreate', key: 'helpS10TextCreate' },
        { labelKey: 'helpLabelTextVersionReview', key: 'helpS10TextReview' },
        { labelKey: 'ocrAIDetails', key: 'helpOCRReset' },
        { labelKey: 'helpLabelAISetup', key: 'helpS10TextAISetup' },
        { labelKey: 'helpLabelPromptLanguage', key: 'helpS10TextPrompt' },
      ],
    },
    {
      id: 's-guided-ai', icon: <Sparkles size={18} />, titleKey: 'helpGuidedTitle',
      items: [
        { key: 'helpGuidedIntro' },
        { labelKey: 'guidedAISettings', key: 'helpGuidedSetup' },
        { labelKey: 'guidedTask', key: 'helpAITasks' },
        { labelKey: 'helpLabelLocalAI', key: 'helpAILocal' },
        { labelKey: 'guidedAdvanced', key: 'helpAIAdvanced' },
        { labelKey: 'guidedTab', key: 'helpGuidedReading' },
        { labelKey: 'workQueueTitle', key: 'helpGuidedJobs' },
        { labelKey: 'helpLabelAIPrivacy', key: 'helpAIPrivacy' },
      ],
    },
    {
      id: 's11', icon: <Settings size={18} />, titleKey: 'helpS10Title',
      items: [
        { key: 'helpS10Intro' },
        { labelKey: 'appearance', key: 'helpS10Appearance' },
        { labelKey: 'language', key: 'helpS10Language' },
        { labelKey: 'currency', key: 'helpS10Currency' },
        { labelKey: 'password', key: 'helpS10Password' },
        { labelKey: 'helpLabelTwoFactorAuth', key: 'helpS10TwoFA' },
        { labelKey: 'statistics', key: 'helpS10Stats' },
        { labelKey: 'settingsAdministration', key: 'helpAdminSettings' },
      ],
    },
  ];
}

// Wide layout (sidebar + contents) starts at this page width and is applied
// with the .hp-layout--wide class in HelpPage.css.
const WIDE_LAYOUT = 760;

function Highlight({ text, terms }) {
  const ranges = matchRanges(text, terms);
  if (!ranges.length) return text;
  const parts = [];
  let cursor = 0;
  ranges.forEach(([start, end], index) => {
    if (start > cursor) parts.push(text.slice(cursor, start));
    parts.push(<mark key={index}>{text.slice(start, end)}</mark>);
    cursor = end;
  });
  if (cursor < text.length) parts.push(text.slice(cursor));
  return parts;
}

const fill = (template, values) => Object.entries(values)
  .reduce((text, [name, value]) => text.replace(`{${name}}`, value), template);

export default function HelpPage({ onBack }) {
  const { t } = useApp();
  const pageRef = useRef(null);
  const searchRef = useRef(null);
  const sectionRefs = useRef({});
  const [query, setQuery] = useState('');
  const [wide, setWide] = useState(true);
  const [expandedIds, setExpandedIds] = useState(null);
  const [activeId, setActiveId] = useState(null);

  // Translate once per language so search runs over the visible text.
  const sections = useMemo(() => helpSections().map(section => ({
    ...section,
    title: t(section.titleKey),
    items: section.items.map((item, index) => ({
      ...item,
      id: `${section.id}-${index}`,
      label: item.labelKey ? t(item.labelKey) : '',
      text: t(item.key),
      link: item.linkKey ? t(item.linkKey) : '',
    })),
  })), [t]);

  const search = useMemo(() => searchHelp(sections, query), [sections, query]);
  const searching = search.total !== null;
  const marks = useMemo(() => highlightTerms(search.terms), [search.terms]);

  // Pick the layout from the page's own width: wide screens start with every
  // section open, narrow screens start with a compact list of sections.
  useLayoutEffect(() => {
    const node = pageRef.current;
    if (!node) return undefined;
    const update = () => {
      const isWide = node.clientWidth >= WIDE_LAYOUT;
      setWide(isWide);
      setExpandedIds(prev => prev ?? new Set(isWide ? helpSections().map(section => section.id) : []));
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  // "/" focuses the search box, like many documentation sites.
  useEffect(() => {
    const onKey = (event) => {
      if (event.key !== '/' || event.ctrlKey || event.metaKey || event.altKey) return;
      const target = event.target;
      if (target instanceof HTMLElement && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName))) return;
      event.preventDefault();
      searchRef.current?.focus();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Highlight the contents entry for the section being read.
  useEffect(() => {
    if (!wide) return undefined;
    const observer = new IntersectionObserver(entries => {
      entries.forEach(entry => { if (entry.isIntersecting) setActiveId(entry.target.dataset.sectionId); });
    }, { rootMargin: '-15% 0px -70% 0px', threshold: 0 });
    Object.values(sectionRefs.current).forEach(node => { if (node) observer.observe(node); });
    return () => observer.disconnect();
  }, [wide, search.sections]);

  const isExpanded = (id) => searching || Boolean(expandedIds?.has(id));

  const toggleSection = (id) => {
    if (searching) return;
    setExpandedIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  };

  const goToSection = (id) => {
    setActiveId(id);
    if (!searching) setExpandedIds(prev => new Set(prev).add(id));
    requestAnimationFrame(() => {
      sectionRefs.current[id]?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  };

  const clearSearch = () => {
    setQuery('');
    searchRef.current?.focus();
  };

  const resultLabel = search.total === 1
    ? t('helpSearchResultsOne')
    : fill(t('helpSearchResults'), { COUNT: search.total ?? 0 });

  return (
    <div className="help-page" ref={pageRef}>
      <div className={`hp-layout ${wide ? 'hp-layout--wide' : ''}`}>
        {!wide && (
          <header className="hp-topbar">
            <button type="button" className="hp-topbar-back" onClick={onBack}>
              <ChevronLeft size={20} />
              <span>{t('backToLibrary')}</span>
            </button>
            <h1 className="hp-topbar-title">{t('helpTitle')}</h1>
          </header>
        )}

        <aside className="hp-sidebar">
          <div className="hp-head">
            {wide && (
              <button type="button" className="hp-back-link" onClick={onBack}>
                <ChevronLeft size={16} />{t('backToLibrary')}
              </button>
            )}
            {wide && <h1 className="hp-title">{t('helpTitle')}</h1>}
            <p className="hp-intro">{t('helpIntro')}</p>
            <form className="hp-search" role="search" onSubmit={event => event.preventDefault()}>
              <Search size={17} className="hp-search-icon" aria-hidden="true" />
              <input
                ref={searchRef}
                type="search"
                className="hp-search-input"
                value={query}
                onChange={event => setQuery(event.target.value)}
                onKeyDown={event => { if (event.key === 'Escape' && query) { event.preventDefault(); setQuery(''); } }}
                placeholder={t('helpSearchLabel')}
                aria-label={t('helpSearchLabel')}
                aria-describedby="hp-search-status"
                autoComplete="off"
                spellCheck="false"
                enterKeyHint="search"
              />
              {query && (
                <button type="button" className="hp-search-clear" onClick={clearSearch} aria-label={t('helpSearchClear')}>
                  <X size={16} />
                </button>
              )}
              {wide && !query && <kbd className="hp-search-key" aria-hidden="true">/</kbd>}
            </form>
          </div>

          {wide && search.sections.length > 0 && (
            <nav className="hp-toc" aria-label={t('helpTocTitle')}>
              <p className="hp-toc-label">{t('helpTocTitle')}</p>
              <ul>
                {search.sections.map(section => (
                  <li key={section.id}>
                    <button
                      type="button"
                      className={`hp-toc-item ${activeId === section.id ? 'is-active' : ''}`}
                      aria-current={activeId === section.id ? 'location' : undefined}
                      onClick={() => goToSection(section.id)}
                    >
                      <span className="hp-toc-icon">{section.icon}</span>
                      <span className="hp-toc-text">{section.title}</span>
                      {searching && <span className="hp-toc-count">{section.items.length}</span>}
                    </button>
                  </li>
                ))}
              </ul>
            </nav>
          )}
        </aside>

        <main className="hp-main">
          <p id="hp-search-status" className={`hp-status ${searching ? '' : 'hp-visually-hidden'}`} aria-live="polite">
            {searching && (search.total ? resultLabel : fill(t('helpSearchNoResults'), { QUERY: query.trim() }))}
          </p>

          {searching && !search.total && (
            <div className="hp-empty">
              <span className="hp-empty-icon" aria-hidden="true"><SearchX size={22} /></span>
              <p>{t('helpSearchNoResultsHint')}</p>
              <button type="button" className="hp-pill-btn" onClick={clearSearch}>{t('helpSearchClear')}</button>
            </div>
          )}

          {search.sections.map(section => {
            const expanded = isExpanded(section.id);
            const topics = section.items.filter(item => item.label).length;
            return (
              <section
                key={section.id}
                id={section.id}
                className={`hp-section ${expanded ? 'is-open' : ''}`}
                data-section-id={section.id}
                ref={node => { sectionRefs.current[section.id] = node; }}
                aria-labelledby={`${section.id}-title`}
              >
                <h2 className="hp-section-heading">
                  <button
                    type="button"
                    className="hp-section-toggle"
                    onClick={() => toggleSection(section.id)}
                    aria-expanded={expanded}
                    aria-controls={`${section.id}-body`}
                    aria-disabled={searching || undefined}
                  >
                    <span className="hp-section-icon" aria-hidden="true">{section.icon}</span>
                    <span id={`${section.id}-title`} className="hp-section-title">
                      <Highlight text={section.title} terms={marks} />
                    </span>
                    <span className={`hp-count ${searching ? 'hp-count--match' : ''}`}>
                      {searching ? section.items.length : fill(t('helpTopicCount'), { COUNT: topics })}
                    </span>
                    {!searching && <ChevronDown size={18} className="hp-section-chevron" aria-hidden="true" />}
                  </button>
                </h2>

                <div id={`${section.id}-body`} className="hp-section-body" hidden={!expanded}>
                  {section.items.map(item => (item.label ? (
                    <div key={item.id} className="hp-topic">
                      <h3 className="hp-topic-title"><Highlight text={item.label} terms={marks} /></h3>
                      <p className="hp-topic-text"><Highlight text={item.text} terms={marks} /></p>
                      {item.href && (
                        <a className="hp-link" href={item.href} target="_blank" rel="noopener noreferrer">
                          {item.link}<ExternalLink size={14} aria-hidden="true" />
                        </a>
                      )}
                    </div>
                  ) : (
                    <p key={item.id} className="hp-lede"><Highlight text={item.text} terms={marks} /></p>
                  )))}
                </div>
              </section>
            );
          })}

          <a className="hp-support" href={ISSUES_URL} target="_blank" rel="noopener noreferrer">
            <span className="hp-support-icon" aria-hidden="true"><LifeBuoy size={20} /></span>
            <span className="hp-support-copy">
              <strong>{t('helpStillStuck')}</strong>
              <span>{t('helpStillStuckSub')}</span>
            </span>
            <ExternalLink size={16} className="hp-support-arrow" aria-hidden="true" />
          </a>
        </main>
      </div>
    </div>
  );
}
