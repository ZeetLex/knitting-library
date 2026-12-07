// Real API + production UI against a disposable, isolated local container.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const base = process.env.PROJECTS_QA_URL || 'http://127.0.0.1:5088';
assert(['127.0.0.1', 'localhost'].includes(new URL(base).hostname), 'Use an isolated local test instance');
const output = path.resolve(__dirname, '../../../qa-artifacts');
fs.mkdirSync(output, { recursive: true });
let browser, page;
(async () => {
  browser = await chromium.launch({ headless: true });
  page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  await page.addLocatorHandler(page.locator('.ann-overlay'), async () => { await page.locator('.ann-dismiss-btn').click(); });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(base);
  const api = (url, method = 'GET', body) => page.evaluate(async ({ url, method, body }) => {
    const csrf = document.cookie.split('; ').find(c => c.startsWith('knitting_csrf='))?.split('=')[1];
    const response = await fetch(`/api${url}`, { method, headers: { 'Content-Type': 'application/json', ...(csrf ? { 'X-CSRF-Token': decodeURIComponent(csrf) } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
    const data = await response.json();
    if (!response.ok) throw Error(`${response.status}: ${JSON.stringify(data)}`);
    return data;
  }, { url, method, body });
  const account = { username: 'projects-qa', password: 'DisposableProjectsQA-5088!' };
  const setup = await api('/setup/status');
  await api(setup.setup_required ? '/setup/admin' : '/auth/login', 'POST', account);
  for (const p of (await api('/projects')).projects) await api(`/projects/${p.id}`, 'DELETE');
  for (const r of (await api('/recipes?search=Qa%20pattern')).recipes) if (r.title.startsWith('Qa pattern')) await api(`/recipes/${r.id}`, 'DELETE');
  await api('/auth/navigation-progress', 'PUT', { activeView: 'home' });
  await page.reload();
  await page.waitForLoadState('networkidle');
  await page.getByRole('button', { name: 'Projects', exact: true }).first().click();
  await page.locator('.collection-toolbar-heading .collection-primary-action').click();
  await page.getByLabel('Project name', { exact: true }).fill('QA winter cardigan');
  await page.getByLabel('Size', { exact: true }).fill('M');
  await page.getByLabel('Designer', { exact: true }).fill('QA designer');
  await page.getByLabel('Needle sizes', { exact: true }).fill('3.5 mm, 4 mm');
  await page.getByRole('button', { name: 'Add yarn', exact: true }).click();
  await page.getByLabel('Yarn name', { exact: true }).fill('Merino');
  await page.getByLabel('Colour', { exact: true }).fill('Forest green');
  await page.getByRole('button', { name: 'Add yarn', exact: true }).click();
  await page.getByLabel('Yarn name', { exact: true }).nth(1).fill('Silk');
  await page.getByLabel('Colour', { exact: true }).nth(1).fill('Cream');
  await page.getByLabel('Project notes', { exact: true }).fill('Two yarns held together. Check sleeve length.');
  await page.getByPlaceholder('Separate tags with commas').fill('gift, winter');
  await page.locator('.project-form-actions button[type=submit]').click();
  await page.getByRole('heading', { name: 'QA winter cardigan', exact: true }).waitFor();
  const saved = (await api('/projects')).projects.find(p => p.name === 'QA winter cardigan');
  assert.equal(saved.yarns.length, 2);
  assert.equal(saved.recipe_id, null);
  await page.getByRole('button', { name: 'Finish project', exact: true }).click();
  await page.getByRole('button', { name: /Reopen/ }).waitFor();
  await page.getByRole('button', { name: /Reopen/ }).click();
  await page.getByRole('button', { name: 'Finish project', exact: true }).waitFor();
  await page.locator('.kt-panel--embedded .kt-counter-number').waitFor();
  await page.locator('.kt-panel--embedded .kt-counter-side').last().click();
  await page.locator('.kt-panel--embedded .kt-counter-side').last().click();
  await page.locator('.kt-panel--embedded').getByRole('tab', { name: 'Notes', exact: true }).click();
  await page.locator('.kt-panel--embedded .kt-note-sheet').fill('Count sleeve decreases here');
  const deadline = Date.now() + 10000;
  while ((await api(`/projects/${saved.id}/knitting-tools`)).data?.noteSheet !== 'Count sleeve decreases here') {
    assert(Date.now() < deadline, 'Standalone tools autosave');
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  assert.equal((await api(`/projects/${saved.id}/knitting-tools`)).data.currentRow, 2);
  await page.reload();
  await page.waitForFunction(() => document.querySelector('.kt-panel--embedded .kt-counter-number')?.textContent === '2');
  assert.equal(await page.locator('.kt-panel--embedded .kt-counter-number').textContent(), '2');
  await page.locator('.project-tools-toggle').click();
  assert(await page.locator('.project-workspace-tools').isHidden());
  assert.equal(await page.locator('.project-tools-toggle').getAttribute('aria-expanded'), 'false');
  assert.equal((await api(`/projects/${saved.id}/knitting-tools`)).data.currentRow, 2);
  await page.reload();
  await page.getByRole('button', { name: 'Show tools', exact: true }).waitFor();
  assert(await page.locator('.project-workspace-tools').isHidden());
  await page.screenshot({ path: path.join(output, 'projects-tools-hidden.png'), fullPage: true, animations: 'disabled' });
  await page.locator('.project-tools-toggle').click();
  await page.waitForFunction(() => document.querySelector('.kt-panel--embedded .kt-counter-number')?.textContent === '2');
  await page.screenshot({ path: path.join(output, 'projects-desktop-overview.png'), fullPage: true, animations: 'disabled' });
  // Attach a new image recipe through the real upload/editor workflow.
  const image = await page.evaluate(() => {
    const canvas = document.createElement('canvas'); canvas.width = 600; canvas.height = 800;
    const ctx = canvas.getContext('2d'); ctx.fillStyle = '#faf5ed'; ctx.fillRect(0, 0, 600, 800);
    ctx.fillStyle = '#343043'; ctx.font = '32px serif'; ctx.fillText('QA cardigan pattern', 40, 70);
    ctx.font = '20px sans-serif'; ctx.fillText('Cast on 80 stitches.', 40, 130);
    ctx.fillText('Work in stocking stitch.', 40, 170);
    return canvas.toDataURL('image/png').split(',')[1];
  });
  await page.locator('.project-attach-recipe').click();
  await page.locator('.project-picker-upload').click();
  await page.locator('#file-input').setInputFiles({ name: `qa-pattern-${Date.now()}.png`, mimeType: 'image/png', buffer: Buffer.from(image, 'base64') });
  await page.getByRole('button', { name: 'Add to Library', exact: true }).click();
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  await page.locator('.upload-modal').waitFor({ state: 'detached' });
  await page.locator('.project-open-recipe').waitFor();
  const linked = await api(`/projects/${saved.id}`);
  assert.equal(linked.id, saved.id); assert.equal(linked.started_at, saved.started_at);
  assert.equal(linked.yarns.length, 2); assert(linked.recipe_id);
  assert.equal((await api(`/recipes/${linked.recipe_id}/knitting-tools`)).data.currentRow, 2);
  await api('/projects', 'POST', { name: 'QA repeat cardigan', recipe_id: linked.recipe_id });
  await page.locator('.project-open-recipe').click();
  await page.locator('.recipe-project-bar select').waitFor();
  await page.waitForFunction(id => document.querySelector('.recipe-project-bar select')?.value === id, saved.id);
  assert.equal(await page.locator('.recipe-project-bar select').inputValue(), saved.id);
  // Finishing the selected project must leave its duplicate active.
  await page.locator('.ps-btn--finish').first().click();
  await page.locator('.fb-btn--skip').click();
  await page.locator('.fb-overlay').waitFor({ state: 'detached' });
  assert.equal((await api(`/projects/${saved.id}`)).status, 'finished');
  assert((await api('/projects')).projects.some(p => p.name === 'QA repeat cardigan' && p.status === 'active'));
  await api(`/projects/${saved.id}/reopen`, 'POST');
  await page.screenshot({ path: path.join(output, 'projects-linked-desktop.png'), fullPage: true, animations: 'disabled' });
  await page.setViewportSize({ width: 390, height: 844 });
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'Recipe context fits mobile');
  await page.waitForFunction(() => { const viewer = document.querySelector('.viewer')?.getBoundingClientRect(); return viewer && viewer.bottom <= innerHeight + 1; });
  await page.screenshot({ path: path.join(output, 'projects-linked-mobile.png'), fullPage: true, animations: 'disabled' });
  await api(`/recipes/${linked.recipe_id}/knitting-tools`, 'PUT', { data: { currentRow: 49, noteSheet: 'Shared recipe progress' } });
  await page.reload();
  await page.locator('.mobile-nav-back').click();
  await page.locator('.project-workspace').waitFor();
  await page.waitForFunction(() => document.querySelector('.kt-panel--embedded .kt-counter-number')?.textContent === '49');
  // The compact popup can detach and reattach without losing shared tool progress.
  await page.locator('.project-attach-recipe').click();
  await page.getByRole('button', { name: 'Detach recipe', exact: true }).click();
  await page.locator('.project-picker').waitFor({ state: 'detached' });
  await page.waitForFunction(() => document.querySelector('.kt-panel--embedded .kt-counter-number')?.textContent === '49');
  assert.equal((await api(`/projects/${saved.id}`)).recipe_id, null);
  await page.locator('.project-attach-recipe').click();
  await page.locator('.project-picker-recipe').first().click();
  await page.locator('.project-picker-confirm').click();
  await page.locator('.project-picker').waitFor({ state: 'detached' });
  assert.equal((await api(`/projects/${saved.id}/knitting-tools`)).data.currentRow, 49);

  await page.setViewportSize({ width: 1440, height: 1000 });

  await page.locator('.project-workspace-back').click();
  for (let i = 0; i < 3; i++) await api('/projects', 'POST', { name: ['Socks', 'QA summer shawl with a very long project title that should never make the card taller', 'QA finished mittens'][i], started_at: '2026-01-01T12:00:00Z', finished_at: i === 2 ? new Date().toISOString() : null, yarns: [{ name: 'Wool', colour: 'Blue' }], tags: ['handmade'] });
  await page.reload();
  await page.locator('.projects-grid').waitFor();
  await page.screenshot({ path: path.join(output, 'projects-desktop.png'), fullPage: true, animations: 'disabled' });
  const fallback = page.locator('.projects-grid img[data-project-fallback=true]').first();
  await fallback.scrollIntoViewIfNeeded();
  await page.waitForFunction(() => [...document.querySelectorAll('.projects-grid img[data-project-fallback]')].some(img => img.complete && img.naturalWidth > 0));
  assert((await fallback.getAttribute('src')).endsWith('/images/project-placeholder.jpg'));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator('.collection-view-switcher').getByRole('button', { name: 'Small', exact: true }).click();
  await page.evaluate(() => window.scrollTo(0, 0));
  assert.equal(await page.locator('.projects-grid').evaluate(el => getComputedStyle(el).gridTemplateColumns.split(' ').length), 2);
  assert(await page.locator('.project-card').evaluateAll(cards => cards.slice(0, 4).every(card => card.getBoundingClientRect().height < 260)), 'Four compact cards fit in two rows');
  await page.screenshot({ path: path.join(output, 'projects-compact-reference-mobile.png'), fullPage: true, animations: 'disabled' });
  // Missing recipe thumbnails also use the supplied default rather than broken images.
  const thumbnails = '**/api/recipes/*/thumbnail*';
  await page.route(thumbnails, route => route.fulfill({ status: 404 }));
  await page.reload();
  await page.locator('.projects-grid').waitFor();
  await page.waitForFunction(() => [...document.querySelectorAll('.projects-grid .project-card')].filter(card => card.querySelector('.project-details-link svg.lucide-book-open')).every(card => card.querySelector('img')?.dataset.projectFallback === 'true'));
  await page.unroute(thumbnails);
  await page.reload();
  await page.locator('.projects-grid').waitFor();
  await page.setViewportSize({ width: 1440, height: 1000 });

  const toolbarMetrics = () => page.locator('.collection-toolbar').evaluate(toolbar => {
    const style = selector => { const element = toolbar.querySelector(selector), css = getComputedStyle(element); return {
      background: css.backgroundColor, color: css.color, fontSize: css.fontSize, fontFamily: css.fontFamily,
      fontWeight: css.fontWeight, borderRadius: css.borderRadius, paddingLeft: css.paddingLeft,
      height: selector === '.collection-search' ? element.getBoundingClientRect().height : undefined,
    }; };
    return { heading: style('h1'), search: style('.collection-search'), input: style('.collection-search-input'), background: getComputedStyle(toolbar).backgroundColor };
  });
  for (const width of [320, 390, 768, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    const projectsMetrics = await toolbarMetrics();
    await page.getByRole('button', { name: 'Recipes', exact: true }).first().click();
    await page.locator('.library .collection-toolbar').waitFor();
    await page.locator('.library .recipe-card-skeleton').first().waitFor({ state: 'detached' });
    assert.deepEqual(await toolbarMetrics(), projectsMetrics, `Projects toolbar matches Recipes at ${width}`);
    if (width === 390 || width === 1440) await page.screenshot({ path: path.join(output, `recipes-reference-${width}.png`), fullPage: true, animations: 'disabled' });
    await page.getByRole('button', { name: 'Inventory', exact: true }).first().click();
    await page.locator('.inv-page .collection-toolbar').waitFor();
    assert.deepEqual(await toolbarMetrics(), projectsMetrics, `Projects toolbar matches Inventory at ${width}`);
    await page.getByRole('button', { name: 'Projects', exact: true }).first().click();
    await page.locator('.projects-grid').waitFor();
  }

  for (const width of [320, 390, 430, 768, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `No overflow at ${width}`);
    if (width < 900) {
      const nav = page.locator('.mobile-nav');
      assert.equal(await nav.locator('.mobile-nav-item-main').count(), 5);
      assert(await nav.locator('.mobile-nav-item-main').evaluateAll(buttons => buttons.every(b => b.getBoundingClientRect().width >= 44 && b.getBoundingClientRect().height >= 44)));
      if (width === 390) await page.screenshot({ path: path.join(output, 'projects-mobile.png'), fullPage: true, animations: 'disabled' });
    }
    for (const [size, label, columns] of [['small', 'Small', 3], ['medium', 'Medium', 2], ['large', 'Large', 1]]) {
      await page.locator('.collection-view-switcher').getByRole('button', { name: label, exact: true }).click();
      assert.equal(await page.locator('.projects-grid').evaluate(el => getComputedStyle(el).gridTemplateColumns.split(' ').length), (width <= 640 && size === 'small' ? 2 : columns), `${size} columns at ${width}`);
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${size} cards fit at ${width}`);
      assert(await page.locator('.projects-grid .project-card').evaluateAll(cards => cards.every(card => Math.abs(card.querySelector('.project-cover').getBoundingClientRect().top - card.getBoundingClientRect().top) <= 2)), 'Card covers align at the top');
      assert(await page.locator('.projects-grid .project-card').evaluateAll(cards => {
        const heights = cards.map(card => card.getBoundingClientRect().height);
        return Math.max(...heights) - Math.min(...heights) < 1;
      }), `Long/short titles and attached/standalone cards share one height for ${size} at ${width}`);
      assert(await page.locator('.projects-grid .project-card h2').evaluateAll(titles => titles.every(title => title.clientHeight <= parseFloat(getComputedStyle(title).lineHeight) * 2 + 1)), 'Titles are limited to two lines');

      if (width === 390 || width === 1440) await page.screenshot({ path: path.join(output, `projects-size-${size}-${width}.png`), fullPage: true, animations: 'disabled' });
    }
    await page.reload();
    await page.locator('.projects-grid').waitFor();
    assert.equal(await page.locator('.collection-view-switcher').getByRole('button', { name: 'Large', exact: true }).getAttribute('aria-pressed'), 'true');
    await page.locator('.project-card-open').first().click();
    await page.locator('.project-workspace').waitFor();
    assert.equal(await page.locator('.viewer').count(), 0, 'Card opens project workspace, even with a recipe');
    await page.locator('.kt-panel--embedded .kt-counter-number').waitFor();
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `No workspace overflow at ${width}`);
    if (width === 390) await page.screenshot({ path: path.join(output, 'projects-mobile-overview.png'), fullPage: true, animations: 'disabled' });
    await page.locator('.project-tools-toggle').click();
    assert(await page.locator('.project-workspace-tools').isHidden());
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'Hidden tools layout fits');
    await page.locator('.project-tools-toggle').click();
    assert(await page.locator('.project-workspace-tools').isVisible());

    await page.locator('.project-attach-recipe').click();
    await page.locator('.project-picker').waitFor();
    await page.locator('.project-picker-results[aria-busy=false]').waitFor();
    assert(await page.locator('.project-picker').evaluate(el => el.scrollWidth <= el.clientWidth), 'Attachment popup fits');
    if (width === 320) await page.screenshot({ path: path.join(output, 'projects-mobile-picker.png'), fullPage: true, animations: 'disabled' });
    await page.keyboard.press('Escape');
    await page.locator('.project-picker').waitFor({ state: 'detached' });
    await page.locator('.project-workspace-back').click();
    await page.locator('.projects-grid').waitFor();
    // Compact phone cards open projects; the recipe shortcut remains on desktop.
    if (width > 640) {
      await page.locator('.project-details-link').filter({ has: page.locator('svg.lucide-book-open') }).first().click();
      await page.locator('.viewer').waitFor();
      await page.locator(width >= 900 ? '.viewer-back' : '.mobile-nav-back').click();
      await page.locator('.projects-grid').waitFor();
    }


  }
  await page.setViewportSize({ width: 390, height: 900 });
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  const compact = page.locator('.collection-compact-search.visible');
  await compact.waitFor();
  await page.waitForFunction(() => { const bar = document.querySelector('.collection-compact-search.visible'); return bar && getComputedStyle(bar).opacity === '1'; });
  assert(await compact.locator('.collection-compact-search-inner').evaluate(el => el.scrollWidth <= el.clientWidth));
  await page.screenshot({ path: path.join(output, 'projects-mobile-compact.png'), fullPage: true, animations: 'disabled' });
  await compact.locator('.collection-primary-action').click();
  await page.getByLabel('Project name', { exact: true }).waitFor();
  await page.locator('.project-back').click();
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.locator('.projects-grid').waitFor();
  await page.getByLabel('Status', { exact: true }).selectOption('finished');
  await page.getByRole('heading', { name: 'QA finished mittens', exact: true }).waitFor();
  await page.getByLabel('Status', { exact: true }).selectOption('all');
  await page.locator('.collection-search-input').fill('winter');
  assert.equal(await page.locator('.project-card').count(), 1);
  await page.reload();
  await page.locator('.collection-search-input').waitFor();
  assert.equal(await page.locator('.collection-search-input').inputValue(), 'winter');
  await page.locator('.collection-search-input').fill('');
  for (const theme of ['dark', 'light']) {
    await api('/auth/settings', 'PUT', { theme, language: 'de', currency: 'NOK', colour_theme: 'terracotta', background: 'default' });
    await page.reload();
    await page.locator('.projects-grid').waitFor();
    await page.setViewportSize({ width: 320, height: 844 });
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'German labels fit');
    await page.screenshot({ path: path.join(output, `projects-${theme}-de.png`), fullPage: true, animations: 'disabled' });
  }
  await api('/auth/settings', 'PUT', { theme: 'light', language: 'en', currency: 'NOK', colour_theme: 'terracotta', background: 'floral' });
  // Failed loads must not autosave an empty state over saved recipe progress.
  await api('/auth/navigation-progress', 'PUT', { activeView: 'projects', projectId: saved.id });
  const toolsRoute = `**/api/recipes/${linked.recipe_id}/knitting-tools`;
  await page.route(toolsRoute, route => route.request().method() === 'GET' ? route.fulfill({ status: 503, json: { detail: 'Injected load failure' } }) : route.continue());
  await page.reload();
  await page.locator('.kt-panel--embedded .kt-error').waitFor();
  assert.equal((await api(`/projects/${saved.id}/knitting-tools`)).data.currentRow, 49);
  await page.unroute(toolsRoute);
  await page.locator('.kt-panel--embedded .kt-error button').click();
  await page.waitForFunction(() => document.querySelector('.kt-panel--embedded .kt-counter-number')?.textContent === '49');
  const secondAccount = { username: 'projects-qa-reader', password: 'DisposableProjectsReader-5088!' };
  if (!(await api('/admin/users')).some(u => u.username === secondAccount.username)) await api('/admin/users', 'POST', secondAccount);
  await api('/auth/logout', 'POST');
  await api('/auth/login', 'POST', secondAccount);
  await api('/projects', 'POST', { name: 'QA household duplicate', recipe_id: linked.recipe_id });
  assert((await api('/projects')).projects.some(p => p.id === saved.id && !p.can_edit));
  await assert.rejects(() => api(`/projects/${saved.id}`, 'PUT', { name: 'Forbidden' }), /403/);
  await api('/auth/navigation-progress', 'PUT', { activeView: 'projects', projectId: saved.id });
  await page.reload();
  await page.locator('.project-workspace').waitFor();
  assert.equal(await page.locator('.project-edit').count(), 0);
  assert.equal(await page.locator('.project-attach-recipe').count(), 0);
  assert.equal(await page.locator('.project-delete').count(), 0);
  assert.deepEqual(errors, []);
  console.log('PASS matching Projects/Recipes/Inventory toolbars, compact two-column mobile cards, supplied image fallback, card sizes and tool visibility persistence, compact mobile search/add, authenticated Projects creation, multiple yarns, finish/reopen, attachment popup, standalone/shared tools, project-first navigation and Back destinations, duplicates, filters, restoration, mobile/desktop, and translated light/dark layouts');
})().catch(async error => { console.error(error); if (page) { await page.screenshot({ path: path.join(output, 'projects-failure.png'), fullPage: true, animations: 'disabled' }); console.error((await page.locator('body').innerText()).slice(0, 2500)); } process.exitCode = 1; }).finally(async () => { await browser?.close(); });
