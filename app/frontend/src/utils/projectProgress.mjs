/**
 * Progress shown on project cards. A milestone set in the round counter wins;
 * otherwise the manual progress percentage from the project details is used.
 */
export function projectProgress(project) {
  const milestone = project?.milestone;
  if (milestone && Number(milestone.target) > 0) {
    const target = Number(milestone.target);
    const current = Math.max(0, Number(milestone.current) || 0);
    return {
      kind: 'milestone',
      metric: milestone.metric === 'row' ? 'row' : 'rounds',
      current,
      target,
      ratio: Math.min(1, current / target),
      reached: current >= target,
    };
  }
  const percent = Math.min(100, Math.max(0, Number(project?.progress_percent) || 0));
  return { kind: 'percent', metric: null, current: percent, target: 100, ratio: percent / 100, reached: false };
}

/** Translation key for the measure a card's progress counts. */
export function progressLabelKey(progress) {
  if (progress.kind !== 'milestone') return 'projectProgress';
  return progress.metric === 'row' ? 'toolCurrentRow' : 'toolCompletedRounds';
}

/** Whole numbers without decimals, others with at most one. */
export function formatCount(value, locale) {
  return Number(value).toLocaleString(locale, { maximumFractionDigits: Number.isInteger(value) ? 0 : 1 });
}
