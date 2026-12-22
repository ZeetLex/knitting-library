// The existing database stores UTC timestamps without a timezone suffix.
export function projectDate(value) {
  return new Date(/[zZ]|[+-]\d\d:\d\d$/.test(value) ? value : `${value}Z`);
}

export function projectLocalInput(value) {
  if (!value) return '';
  const date = projectDate(value);
  if (Number.isNaN(date.getTime())) return '';
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

export function projectInputToIso(value) {
  return value ? new Date(value).toISOString() : '';
}
