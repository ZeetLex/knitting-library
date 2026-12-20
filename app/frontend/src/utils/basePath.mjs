export const BASE_PATH = globalThis.document?.querySelector('meta[name="knitting-base-path"]')?.content || '';
export const API_BASE = appPath('/api');

export function appPath(path) {
  return BASE_PATH + path;
}
