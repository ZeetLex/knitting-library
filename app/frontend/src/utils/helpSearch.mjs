/**
 * Search helpers for the in-app Help & Guide.
 *
 * Matching ignores case and accents (so "fargetema" finds "Fargetema" and
 * "cafe" finds "café"), and every word in the query must appear somewhere in
 * a topic, its label or its section title.
 */

const COMBINING_MARKS = /[\u0300-\u036f]/g;

/**
 * Fold text for matching and keep a map from each folded character back to
 * its position in the original string, so matches can be highlighted there.
 */
export function foldText(text) {
  let folded = '';
  const map = [];
  let index = 0;
  for (const char of String(text ?? '')) {
    const piece = char.toLowerCase().normalize('NFD').replace(COMBINING_MARKS, '');
    for (let i = 0; i < piece.length; i += 1) {
      folded += piece[i];
      map.push(index);
    }
    index += char.length;
  }
  map.push(index);
  return { folded, map };
}

export function queryTerms(query) {
  return foldText(query).folded.split(/\s+/).filter(Boolean);
}

/**
 * Terms worth highlighting: very short words such as "og" or "of" would light
 * up most of the page, so they are skipped when the query has longer words.
 */
export function highlightTerms(terms) {
  const meaningful = terms.filter(term => term.length > 2);
  return meaningful.length ? meaningful : terms;
}

/** True when every term appears in at least one of the given texts. */
export function matchesAll(terms, texts) {
  if (!terms.length) return true;
  const haystack = texts.map(text => foldText(text).folded).join('\n');
  return terms.every(term => haystack.includes(term));
}

/**
 * Character ranges [start, end) in the original text that match any term,
 * merged and sorted so they can be wrapped in <mark> elements.
 */
export function matchRanges(text, terms) {
  if (!text || !terms.length) return [];
  const { folded, map } = foldText(text);
  const ranges = [];
  for (const term of terms) {
    let from = folded.indexOf(term);
    while (from !== -1) {
      ranges.push([map[from], map[from + term.length]]);
      from = folded.indexOf(term, from + term.length);
    }
  }
  ranges.sort((a, b) => a[0] - b[0] || b[1] - a[1]);
  const merged = [];
  for (const range of ranges) {
    const last = merged[merged.length - 1];
    if (last && range[0] <= last[1]) last[1] = Math.max(last[1], range[1]);
    else merged.push([...range]);
  }
  return merged;
}

// Terms found in a heading say more about relevance than a passing mention.
const WEIGHT = { title: 3, label: 3, text: 1 };

function score(terms, { title = '', label = '', text = '' }) {
  const fields = { title: foldText(title).folded, label: foldText(label).folded, text: foldText(text).folded };
  return terms.reduce((sum, term) => sum + Object.entries(fields)
    .reduce((best, [name, value]) => (value.includes(term) ? Math.max(best, WEIGHT[name]) : best), 0), 0);
}

/**
 * Filter translated help sections.
 * Each section is { id, title, items: [{ key, label, text }] }.
 * A section whose title matches the whole query keeps all its items;
 * otherwise only the items that match are kept. Sections are ordered by
 * their best match, keeping the guide's own order for ties.
 */
export function searchHelp(sections, query) {
  const terms = queryTerms(query);
  if (!terms.length) return { terms, sections, total: null };
  const results = [];
  let total = 0;
  sections.forEach((section, order) => {
    const titleMatches = matchesAll(terms, [section.title]);
    const items = titleMatches
      ? section.items
      : section.items.filter(item => matchesAll(terms, [section.title, item.label, item.text]));
    if (!items.length) return;
    const best = Math.max(...items.map(item => score(terms, { title: section.title, label: item.label, text: item.text })));
    results.push({ section: { ...section, items }, best, order });
    total += items.length;
  });
  results.sort((a, b) => b.best - a.best || a.order - b.order);
  return { terms, sections: results.map(result => result.section), total };
}
