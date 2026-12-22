import assert from 'node:assert/strict';
import test from 'node:test';
import { foldText, highlightTerms, matchRanges, matchesAll, queryTerms, searchHelp } from './helpSearch.mjs';

const SECTIONS = [
  {
    id: 'tools',
    title: 'Annotations & Knitting Tools',
    items: [
      { key: 'a', label: 'Row counter', text: 'Use + and − to change the current row.' },
      { key: 'b', label: 'Notes', text: 'One large recipe note sheet.' },
    ],
  },
  {
    id: 'settings',
    title: 'Settings',
    items: [
      { key: 'c', label: 'Appearance', text: 'Pick a colour theme and background.' },
      { key: 'd', label: 'Language', text: 'Choose the interface language.' },
    ],
  },
];

test('folding ignores case and accents but keeps positions', () => {
  const { folded, map } = foldText('Café ÆØÅ');
  assert.equal(folded, 'cafe æøa');
  assert.equal(map.length, folded.length + 1);
  assert.equal(map[3], 3);
});

test('query terms split on whitespace and drop empties', () => {
  assert.deepEqual(queryTerms('  Row   Counter '), ['row', 'counter']);
  assert.deepEqual(queryTerms('   '), []);
});

test('every term must appear across the texts', () => {
  assert.equal(matchesAll(['row', 'notes'], ['Row counter', 'Notes']), true);
  assert.equal(matchesAll(['row', 'yarn'], ['Row counter', 'Notes']), false);
});

test('an empty query returns every section without a total', () => {
  const result = searchHelp(SECTIONS, ' ');
  assert.equal(result.sections, SECTIONS);
  assert.equal(result.total, null);
});

test('matching topics are kept and counted', () => {
  const result = searchHelp(SECTIONS, 'counter');
  assert.deepEqual(result.sections.map(section => section.id), ['tools']);
  assert.deepEqual(result.sections[0].items.map(item => item.key), ['a']);
  assert.equal(result.total, 1);
});

test('a matching section title keeps the whole section', () => {
  const result = searchHelp(SECTIONS, 'settings');
  assert.equal(result.sections[0].items.length, 2);
  assert.equal(result.total, 2);
});

test('terms can combine the section title and a topic', () => {
  const result = searchHelp(SECTIONS, 'settings colour');
  assert.deepEqual(result.sections[0].items.map(item => item.key), ['c']);
});

test('sections with a heading match come before passing mentions', () => {
  const sections = [
    { id: 'first', title: 'Projects', items: [{ key: 'x', label: 'Details', text: 'Keep notes about yarn here.' }] },
    { id: 'second', title: 'Tools', items: [{ key: 'y', label: 'Notes', text: 'One large note sheet.' }] },
  ];
  assert.deepEqual(searchHelp(sections, 'notes').sections.map(section => section.id), ['second', 'first']);
  assert.deepEqual(searchHelp(sections, 'yarn').sections.map(section => section.id), ['first']);
});

test('ties keep the guide order', () => {
  const result = searchHelp(SECTIONS, 'the');
  assert.deepEqual(result.sections.map(section => section.id), ['tools', 'settings']);
});

test('no match returns an empty list', () => {
  assert.deepEqual(searchHelp(SECTIONS, 'crochet').sections, []);
});

test('highlight ranges map back to the original text and merge overlaps', () => {
  assert.deepEqual(matchRanges('Café latte', ['cafe']), [[0, 4]]);
  assert.deepEqual(matchRanges('row rows', ['row']), [[0, 3], [4, 7]]);
  assert.deepEqual(matchRanges('counter', ['count', 'ounter']), [[0, 7]]);
  assert.deepEqual(matchRanges('', ['row']), []);
});

test('short words are only highlighted when nothing longer was typed', () => {
  assert.deepEqual(highlightTerms(['sikkerhet', 'og', 'pålogging']), ['sikkerhet', 'pålogging']);
  assert.deepEqual(highlightTerms(['ai']), ['ai']);
});
