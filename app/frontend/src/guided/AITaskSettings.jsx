import { ListChecks } from 'lucide-react';
import React, { useEffect, useState } from 'react';
import { useApp } from '../utils/AppContext';
import { request, guidedAction } from './api';
import { forgetGuidedStatus } from './useGuidedStatus';
import './GuidedPanel.css';

const TASKS = ['scan', 'cleanup', 'guide', 'guide_vision'];
const KINDS = ['generic', 'openai', 'openrouter', 'lmstudio', 'ollama'];

export default function AITaskSettings() {
  const { t } = useApp();
  const [settings, setSettings] = useState(null);
  const [task, setTask] = useState('guide');
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const [info, setInfo] = useState(null);
  useEffect(() => { request('/admin/ai/tasks').then(setSettings).catch(e => setStatus(e.message)); }, []);
  if (!settings) return <section className="st-card ai-task-settings"><div className="st-card-body"><p role="status" className="st-field-hint">{status || `${t('loading')}…`}</p></div></section>;
  const override = settings.tasks[task] || {};
  const effective = settings.effective[task];
  const field = (key, value) => {
    const next = { ...override };
    if (key === 'api_key' && value === null) next[key] = '';
    else if (value === '') delete next[key]; else next[key] = value;
    setSettings(s => ({ ...s, tasks: { ...s.tasks, [task]: next } }));
    setInfo(null);
  };
  const save = async () => {
    const result = await request('/admin/ai/tasks', { method: 'PUT', body: settings });
    setSettings(result); forgetGuidedStatus(); return result;
  };
  const run = async (test) => {
    setBusy(true); setStatus('');
    try {
      await save();
      if (!test) setStatus(t('saved'));
      else {
        const result = await request('/admin/ai/tasks/test', { method: 'POST', body: { task, test }, timeout: 1810000 });
        setInfo(result);
        setStatus(result.response || (result.capabilities.available ? t('guidedConnected') : t('guidedUnknownCapabilities')));
      }
    } catch (e) { setStatus(e.message); }
    finally { setBusy(false); }
  };
  return <section className="st-card ai-task-settings" aria-labelledby="guided-ai-title">
    <header className="st-card-head"><div className="st-card-titles"><div className="st-card-copy">
      <h3 id="guided-ai-title">{t('guidedAISettings')}</h3>
      <p>{t('guidedAIHelp')}</p>
    </div></div></header>
    <div className="st-card-body">
    <label className="guided-toggle"><input type="checkbox" checked={settings.guided_enabled}
      onChange={e => setSettings(s => ({ ...s, guided_enabled: e.target.checked }))} />{t('guidedEnable')}</label>
    <label className="form-field">{t('guidedEndpointType')}<select className="form-input" value={settings.endpoint_type}
      onChange={e => setSettings(s => ({ ...s, endpoint_type: e.target.value }))}>
      {KINDS.map(kind => <option key={kind} value={kind}>{kind === 'generic' ? t('guidedGeneric') : kind === 'lmstudio' ? 'LM Studio' : kind === 'ollama' ? 'Ollama' : kind === 'openrouter' ? 'OpenRouter' : 'OpenAI'}</option>)}
    </select></label>
    <label className="form-field">{t('guidedTask')}<select className="form-input" value={task} onChange={e => { setTask(e.target.value); setInfo(null); setStatus(''); }}>
      {TASKS.map(name => <option key={name} value={name}>{t(`guidedTask_${name}`)}</option>)}
    </select></label>
    <p className="guided-effective">{t('guidedEffective')}: {effective.provider === 'chatgpt_subscription' ? 'ChatGPT' : effective.base_url} · {effective.model || t('guidedNoModel')}</p>
    <p className="settings-row-sub">{t('guidedInheritance')}</p>
    <div className="guided-fields">
      {['guide','guide_vision'].includes(task) && <label className="form-field">{t('guidedProvider')}<select className="form-input" value={override.provider || ''} onChange={e => field('provider', e.target.value)}>
        <option value="">{t('guidedInherit')}</option><option value="openai_compatible">API</option><option value="chatgpt_subscription">ChatGPT</option>
      </select></label>}
      <label className="form-field">{t('guidedEndpointType')}<select className="form-input" value={override.kind || ''} onChange={e => field('kind', e.target.value)}>
        <option value="">{t('guidedInherit')}</option>{KINDS.map(k => <option key={k}>{k}</option>)}
      </select></label>
      <label className="form-field">{t('guidedEndpoint')}<input className="form-input" type="url" value={override.base_url || ''} onChange={e => field('base_url', e.target.value)} placeholder={t('guidedInherit')} /></label>
      <label className="form-field">{t('guidedModel')}<input className="form-input" value={override.model || ''} onChange={e => field('model', e.target.value)} placeholder={t('guidedInherit')} list="guided-models" /></label>
      <datalist id="guided-models">{info?.capabilities?.models?.map(m => <option key={m} value={m} />)}</datalist>
      <label className="form-field">{t('guidedOptionalKey')}<input className="form-input" type="password" disabled={override.api_key === ''} autoComplete="off" value={override.api_key || ''} onChange={e => field('api_key', e.target.value)} placeholder={t('guidedInherit')} /></label>
    </div>
    <label className="guided-toggle"><input type="checkbox" checked={override.api_key === ''} onChange={e => field('api_key', e.target.checked ? null : '')} />{t('guidedKeyless')}</label>
    <details><summary>{t('guidedAdvanced')}</summary><div className="guided-fields">
      {['timeout', 'max_tokens', 'context_tokens', 'concurrency', 'temperature'].map(key => <label key={key} className="form-field">{t(`guidedOption_${key}`)}
        <input className="form-input" type="number" step={key === 'temperature' ? '.01' : '1'} value={override[key] === 'default' ? '' : override[key] ?? ''} onChange={e => field(key, e.target.value === '' ? '' : Number(e.target.value))} placeholder={t('guidedInherit')} /></label>)}
      <label className="guided-toggle"><input type="checkbox" checked={override.temperature === 'default'} onChange={e => field('temperature', e.target.checked ? 'default' : '')} />{t('guidedOption_temperature')}: {t('guidedModelDefault')}</label>
      <label className="form-field">{t('guidedFormat')}<select className="form-input" value={override.format || 'auto'} onChange={e => field('format', e.target.value)}>
        {['auto', 'schema', 'json', 'prompt'].map(x => <option key={x} value={x}>{t(`guidedFormat_${x}`)}</option>)}
      </select></label>
      <label className="form-field">{t('guidedThinking')}<select className="form-input" value={override.reasoning || 'default'} onChange={e => field('reasoning', e.target.value)}>
        <option value="default">{t('guidedModelDefault')}</option>
        {[...new Set([...(info?.capabilities?.reasoning || []).map(x => x === true ? 'on' : x === false ? 'off' : x), ...(override.reasoning && override.reasoning !== 'default' ? [override.reasoning] : [])])].map(x => <option key={x}>{x}</option>)}
        {effective.provider === 'chatgpt_subscription' && ['none','low','medium'].map(x => <option key={x}>{x}</option>)}
      </select></label>
      <label className="form-field">{t('guidedVision')}<select className="form-input" value={override.vision || 'auto'} onChange={e => field('vision', e.target.value)}>
        {['auto', 'yes', 'no'].map(x => <option key={x} value={x}>{t(`guidedVision_${x}`)}</option>)}
      </select></label>
    </div><p className="settings-row-sub">{t('guidedAdvancedHelp')}</p></details>
    <div className="guided-actions">
      <button type="button" className="btn-primary" disabled={busy} onClick={() => run()}>{t('saveSettings')}</button>
      {['capabilities', 'connection', 'json', 'vision'].map(test => <button key={test} type="button" className="btn-secondary" disabled={busy} onClick={() => run(test)}>{t(`guidedTest_${test}`)}</button>)}
    </div>
    {busy && <p role="status">{t('testing')}</p>}
    {status && <p className="guided-diagnostic" role="status">{status}</p>}
    {info?.capabilities && <p className="settings-row-sub">{t('guidedVision')}: {info.capabilities.vision == null ? t('guidedUnknown') : t(info.capabilities.vision ? 'guidedVision_yes' : 'guidedVision_no')} · {t('guidedOption_context_tokens')}: {info.capabilities.context_tokens || t('guidedUnknown')}{info.mode ? ` · ${info.mode}` : ''}</p>}
    </div>
  </section>;
}

export function GuidedQueue({ jobs, onOpenRecipe }) {
  const { t } = useApp();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(null);
  const act = async (job, action) => {
    if (action === 'approve' && !window.confirm(t('guidedApprovalConfirm'))) return;
    setBusy(job.id); setError('');
    try { await guidedAction(job.id, action); }
    catch (e) { setError(e.message); }
    finally { setBusy(null); }
  };
  return <>{error && <p role="alert" className="status-error">{error}</p>}{jobs.map(job => <div className="wq-card" key={job.id}>
    <span className="wq-icon"><ListChecks size={16} /></span>
    <div className="wq-main"><button type="button" className="guided-queue-open" onClick={() => onOpenRecipe?.(job.recipe_id, 'guided')}>
      <strong>{job.recipe_title}</strong><span>{t('guidedTab')} · {t(`guidedJob_${job.status}`)}</span>
      {job.last_event?.stage && <span>{t(`guided_stage_${job.last_event.stage}`)}</span>}
    </button>
    {job.can_approve && <button type="button" className="btn-secondary" disabled={busy === job.id} onClick={() => act(job, 'approve')}>{t('guidedApprove')}</button>}</div>
    {job.can_manage && <button type="button" className="wq-card-action" disabled={busy === job.id} onClick={() => act(job, ['queued','running','awaiting_approval'].includes(job.status) ? 'cancel' : 'dismiss')} aria-label={t(['queued','running','awaiting_approval'].includes(job.status) ? 'cancel' : 'dismiss')}>×</button>}
  </div>)}</>;
}
