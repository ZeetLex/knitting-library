// Guided reader strings use the application's locale dictionaries.
import { useT } from '../utils/translations';
export function ft(key, vars) {
  let text = useT(typeof document === 'undefined' ? 'en' : document.documentElement.lang)(`guided_${key}`);
  if (vars) text = text.replace(/\{(\w+)\}/g, (match, name) => vars[name] != null ? String(vars[name]) : match);
  return text;
}
export function ftParts(key, vars) {
  return ft(key).split(/(\{\w+\})/).filter(Boolean).map(part => {
    const m = part.match(/^\{(\w+)\}$/);
    return m && vars && vars[m[1]] != null ? vars[m[1]] : part;
  });
}
