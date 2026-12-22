import React, { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowLeft, ArrowRight, BookOpen, Check, CheckCircle2, Play, Plus, Trash2, X } from 'lucide-react';
import { fetchInventory, fetchYarns, startProject, thumbnailUrl } from '../utils/api';
import { projectInputToIso, projectLocalInput } from '../utils/projectTime.mjs';
import { useApp } from '../utils/AppContext';
import './ProjectStarter.css';

const emptyYarn = { yarn_id: '', yarn_colour_id: '', name: '', colour: '', itemId: '', quantity: 1 };
const detailFields = [['size', 'projectSize'], ['needle_sizes', 'projectNeedles'], ['designer', 'projectDesigner', true]];

export default function ProjectStarter({ recipe, onStarted, onOpenProject, onClose }) {
  const { t } = useApp();
  const dialog = useRef(null);
  const heading = useRef(null);
  const savePending = useRef(false);
  const nextYarnKey = useRef(0);
  const [step, setStep] = useState(1);
  const [draft, setDraft] = useState(() => ({
    name: recipe.title, started_at: projectLocalInput(new Date().toISOString()),
    size: '', designer: recipe.designer || '', needle_sizes: '', tags: '', short_note: '',
  }));
  const [yarns, setYarns] = useState([]);
  const [supplies, setSupplies] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [startedId, setStartedId] = useState(null);
  const [hasCover, setHasCover] = useState(!!recipe.thumbnail_path);

  useEffect(() => {
    const element = dialog.current;
    element.showModal();
    return () => element.close();
  }, []);

  useEffect(() => {
    heading.current?.focus();
  }, [step, startedId]);

  useEffect(() => {
    if (step !== 2 || supplies) return undefined;
    let active = true;
    Promise.allSettled([fetchYarns(), fetchInventory({ type: 'yarn' })]).then(([catalogue, stock]) => {
      if (active) setSupplies({
        catalogue: catalogue.status === 'fulfilled' ? catalogue.value : [],
        stock: stock.status === 'fulfilled' ? stock.value : [],
        unavailable: catalogue.status === 'rejected' || stock.status === 'rejected',
      });
    });
    return () => { active = false; };
  }, [step, supplies]);

  const change = (key, value) => setDraft(previous => ({ ...previous, [key]: value }));
  const changeYarn = (key, changes) => setYarns(rows => rows.map(row => row.key === key ? { ...row, ...changes } : row));
  const save = async quick => {
    if (savePending.current) return;
    savePending.current = true;
    setError('');
    setBusy(true);
    try {
      const project = quick ? {} : {
        ...draft,
        started_at: projectInputToIso(draft.started_at),
        tags: draft.tags.split(',').map(tag => tag.trim()).filter(Boolean),
        yarns: yarns.map(({ yarn_id, yarn_colour_id, name, colour }) => ({ yarn_id, yarn_colour_id, name, colour })),
      };
      const stock = quick ? [] : yarns.flatMap(({ itemId, quantity }, index) => itemId
        ? [{ item_id: itemId, quantity: Number(quantity), yarn_index: index }]
        : []);
      const { started_project_id, ...updatedRecipe } = await startProject(recipe.id, project, stock);
      onStarted(updatedRecipe);
      setStartedId(started_project_id);
    } catch (error) {
      setError(error.message);
    } finally {
      savePending.current = false;
      setBusy(false);
    }
  };
  const submit = event => {
    event.preventDefault();
    if (step === 1) {
      if (!draft.name.trim()) {
        setError(t('projectStarterNameRequired'));
        return;
      }
      setError('');
      setStep(2);
    } else {
      save(false);
    }
  };

  return createPortal(<dialog ref={dialog} className="project-starter" aria-labelledby="project-starter-title"
    onCancel={event => { event.preventDefault(); if (!busy) onClose(); }}>
    <form onSubmit={submit} className="project-starter-form">
      <header className="project-starter-header">
        <h1 id="project-starter-title">{t(startedId ? 'projectStarterSuccess' : 'startProject')}</h1>
        <button type="button" className="project-starter-icon" aria-label={t('close')} onClick={onClose} disabled={busy}><X size={20} /></button>
      </header>
      <div className="project-starter-body" key={startedId ? 'done' : step}>
        <aside className="project-starter-recipe" aria-label={t('projectRecipeHeading')}>
          {hasCover
            ? <img src={thumbnailUrl(recipe.id, recipe.thumbnail_version)} alt="" onError={() => setHasCover(false)} />
            : <div className="project-starter-cover-placeholder"><BookOpen size={28} aria-hidden="true" /></div>}
          <div><span>{t('projectRecipeHeading')}</span><strong>{recipe.title}</strong></div>
        </aside>
        <div className="project-starter-content">
          {!startedId && <ol className="project-starter-steps">
            <li ref={step === 1 ? heading : null} tabIndex={-1} aria-current={step === 1 ? 'step' : undefined}>{t('projectDetails')}</li>
            <li ref={step === 2 ? heading : null} tabIndex={-1} aria-current={step === 2 ? 'step' : undefined}>{t('projectStarterMaterials')}</li>
          </ol>}
          {startedId && <div className="project-starter-success">
            <span className="project-starter-success-icon" aria-hidden="true"><CheckCircle2 size={30} /></span>
            <p ref={heading} tabIndex={-1}>{t('projectStarterReady')}</p>
          </div>}
          {error && <p role="alert" className="project-starter-error">{error}</p>}
          {!startedId && <fieldset className="project-starter-fields" disabled={busy}>
            {step === 1 ? <div className="project-starter-grid">
              <label className="is-wide">{t('projectName')}<input required maxLength={500} value={draft.name} onChange={event => change('name', event.target.value)} /></label>
              <label className="is-wide">{t('startedAt')}<input required type="datetime-local" value={draft.started_at} onChange={event => change('started_at', event.target.value)} /></label>
              {detailFields.map(([key, label, wide]) => <label key={key} className={wide ? 'is-wide' : undefined}>{t(label)}<input maxLength={500} value={draft[key]} onChange={event => change(key, event.target.value)} /></label>)}
            </div> : <>
              {supplies?.unavailable && <p role="status">{t('projectStarterSupplyUnavailable')}</p>}
              {yarns.map(row => <StarterYarn key={row.key} row={row} supplies={supplies} t={t}
                onChange={changes => changeYarn(row.key, changes)}
                onRemove={() => setYarns(rows => rows.filter(yarn => yarn.key !== row.key))} />)}
              <button className="project-starter-action project-starter-add" type="button" disabled={yarns.length >= 50}
                onClick={() => {
                  const newRow = { ...emptyYarn, key: nextYarnKey.current++ };
                  setYarns(rows => [...rows, newRow]);
                }}><Plus size={17} />{t('projectAddYarn')}</button>
              <label>{t('tags')}<input value={draft.tags} placeholder={t('projectTagsHint')} onChange={event => change('tags', event.target.value)} /></label>
              <label>{t('projectShortNote')}<textarea rows={3} value={draft.short_note} maxLength={500} onChange={event => change('short_note', event.target.value)} /></label>
            </>}
          </fieldset>}
        </div>
      </div>
      <footer className="project-starter-footer">
        {startedId ? <>
          <button className="project-starter-action" type="button" onClick={onClose}>{t('done')}</button>
          {onOpenProject && <button className="project-starter-action project-starter-action--primary" type="button"
            onClick={() => onOpenProject(startedId)}>{t('projectOpen')}<ArrowRight size={17} /></button>}
        </> : <>
          {step === 1
            ? <button className="project-starter-action" type="button" disabled={busy} onClick={() => save(true)}><Play size={16} />{t('projectStarterQuick')}</button>
            : <button className="project-starter-action" type="button" disabled={busy} onClick={() => { setError(''); setStep(1); }}><ArrowLeft size={17} />{t('navBack')}</button>}
          <button className="project-starter-action project-starter-action--primary" type="submit" disabled={busy}>
            {t(busy ? 'loading' : step === 1 ? 'projectStarterNext' : 'startProject')}
            {step === 1 ? <ArrowRight size={17} /> : <Check size={17} />}
          </button>
        </>}
      </footer>
    </form>
  </dialog>, document.body);
}

function StarterYarn({ row, supplies, t, onChange, onRemove }) {
  const labelId = useId();
  const catalogue = supplies?.catalogue || [];
  const yarn = catalogue.find(item => item.id === row.yarn_id);
  const matches = (supplies?.stock || []).filter(item => item.quantity > 0
    && item.yarn_id === row.yarn_id && (!row.yarn_colour_id || item.yarn_colour_id === row.yarn_colour_id));
  const selectedStock = matches.find(item => item.id === row.itemId);
  return <fieldset className="project-starter-yarn">
    <legend>{t('projectYarns')}</legend>
    <div className="project-starter-grid">
      <label className="is-wide"><span id={`${labelId}-source`}>{t('projectYarnSource')}</span>
        <select aria-labelledby={`${labelId}-source`} value={row.yarn_id} onChange={event => {
          const selectedYarn = catalogue.find(item => item.id === event.target.value);
          onChange({ ...emptyYarn, yarn_id: selectedYarn?.id || '', name: selectedYarn?.name || '' });
        }}>
          <option value="">{t('projectManualYarn')}</option>
          {catalogue.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select>
      </label>
      {!yarn && <label>{t('projectYarnName')}<input required maxLength={500} value={row.name} onChange={event => onChange({ name: event.target.value })} /></label>}
      <label><span id={`${labelId}-colour`}>{t('projectColour')}</span>{yarn ? (
        <select aria-labelledby={`${labelId}-colour`} value={row.yarn_colour_id} onChange={event => {
          const colour = yarn.colours?.find(item => item.id === event.target.value);
          onChange({ yarn_colour_id: colour?.id || '', colour: colour?.name || '', itemId: '', quantity: 1 });
        }}>
          <option value="">—</option>
          {yarn.colours?.map(colour => <option key={colour.id} value={colour.id}>{colour.name}</option>)}
        </select>
      ) : <input maxLength={500} value={row.colour} onChange={event => onChange({ colour: event.target.value })} />}</label>
      {matches.length > 0 && <label className="is-wide"><span id={`${labelId}-stock`}>{t('useFromInventory')}</span>
        <select aria-labelledby={`${labelId}-stock`} value={row.itemId} onChange={event => onChange({ itemId: event.target.value, quantity: 1 })}>
          <option value="">{t('noInventoryItem')}</option>
          {matches.map(item => <option key={item.id} value={item.id}>
            {item.name}{item.colour_name ? ` · ${item.colour_name}` : ''} · {item.quantity} {t('skeinCount')}
          </option>)}
        </select>
      </label>}
      {selectedStock && <label>{t('skeinsToUse')}<input type="number" required min={1} max={selectedStock.quantity}
        value={row.quantity} onChange={event => onChange({ quantity: event.target.value })} /></label>}
    </div>
    <button className="project-starter-icon" type="button" onClick={onRemove} aria-label={t('projectRemoveYarn')}><Trash2 size={17} /></button>
  </fieldset>;
}
