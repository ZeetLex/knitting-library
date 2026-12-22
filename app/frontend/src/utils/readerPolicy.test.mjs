import test from 'node:test';
import assert from 'node:assert/strict';
import { safeRecipeImageUrl, safeReaderUrl, readerHeadings, preserveInstructionNumbers, formatSelection } from './readerPolicy.mjs';

test('reader blocks external images, executable links and raw credential targets', () => {
  assert.equal(safeReaderUrl('https://external.test/track.png', true), '');
  assert.equal(safeReaderUrl('/api/admin/ai/chatgpt', true), '');
  assert.equal(safeReaderUrl('javascript:alert(1)'), '');
  assert.equal(safeReaderUrl('data:text/html,hello'), '');
  assert.equal(safeReaderUrl('java\nscript:alert(1)'), '');
  assert.equal(safeReaderUrl('/api/recipes/recipe/review-assets/chart.png', true), '/api/recipes/recipe/review-assets/chart.png');
  assert.equal(safeReaderUrl('#row-12'), '#row-12');
  assert.equal(safeReaderUrl('https://example.test/pattern'), 'https://example.test/pattern');
});

test('contents excludes fenced instructions and retains source line anchors', () => {
  assert.deepEqual(readerHeadings('# Body\n\n```\n# not a heading\n```\n## Sleeves'), [
    {line:1,depth:1,label:'Body'}, {line:6,depth:2,label:'Sleeves'},
  ]);
});

test('nonconsecutive instruction numbers are retained instead of renumbered', () => {
  const source='1. Knit\n3. Purl\n7. Bind off';
  const tree={type:'root',children:[{type:'list',ordered:true,children:[
    {type:'listItem',position:{start:{offset:0},end:{offset:7}}},
    {type:'listItem',position:{start:{offset:8},end:{offset:15}}},
    {type:'listItem',position:{start:{offset:16},end:{offset:27}}},
  ]}]};
  preserveInstructionNumbers()(tree,{value:source});
  assert.deepEqual(tree.children[0].children.map(item => item.data.hProperties.value),[1,3,7]);
});

test('formatting preserves size sequences, abbreviations and repeat markers', () => {
  const text='k2tog, *k1, p1*; 84 (92) 100 cm; A_1';
  assert.equal(formatSelection(text,0,text.length,'heading'),'## '+text);
  assert.equal(formatSelection(text,0,5,'bold'),'**k2tog**, *k1, p1*; 84 (92) 100 cm; A_1');
});

test('DROPS reader images are local authenticated assets with restricted filenames', () => {
  assert.equal(safeReaderUrl('/api/recipes/pattern/drops-assets/image-001.jpg', true), '/api/recipes/pattern/drops-assets/image-001.jpg');
  assert.equal(safeReaderUrl('/api/recipes/pattern/drops-assets/image-002.gif', true), '/api/recipes/pattern/drops-assets/image-002.gif');
  for (const url of ['https://images.garnstudio.com/photo.jpg', '/api/recipes/pattern/drops-assets/unsafe.svg', '/api/recipes/pattern/drops-assets/../../private']) assert.equal(safeReaderUrl(url, true), '');
});

test('recipe images resolve legacy and prefixed paths within a nested deployment', () => {
  const origin = 'https://server.test';
  const basePath = '/apps/knitting';
  const path = '/api/recipes/pattern/review-assets/chart.png?size=2#detail';
  for (const input of [path, basePath + path, origin + basePath + path]) {
    assert.equal(safeReaderUrl(input, true, origin, basePath), basePath + path);
    assert.equal(safeRecipeImageUrl(input, origin, { basePath, legacy: true }), basePath + path);
  }
  for (const input of ['https://other.test' + path, '/apps/knitting-other' + path, basePath + '/api/admin/branding']) {
    assert.equal(safeReaderUrl(input, true, origin, basePath), '');
    assert.equal(safeRecipeImageUrl(input, origin, { basePath, legacy: true }), '');
  }
});
