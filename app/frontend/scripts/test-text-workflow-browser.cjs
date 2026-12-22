// Runs only against an explicitly disposable local app. Uses a synthetic model,
// never an account's live inference service or production pattern data.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const base = process.env.OCR_QA_URL || 'http://127.0.0.1:5098';
assert(['localhost', '127.0.0.1'].includes(new URL(base).hostname));
const artifacts = path.resolve(__dirname, '../../../qa-artifacts/ocr');
fs.mkdirSync(artifacts, { recursive: true });
let browser;
(async () => {
  browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('dialog', dialog => dialog.accept());
  await page.addLocatorHandler(page.locator('.ann-overlay'), async () => page.locator('.ann-dismiss-btn').click());
  await page.goto(base);
  const api = (url, method = 'GET', body) => page.evaluate(async ({ url, method, body }) => {
    const csrf = document.cookie.split('; ').find(c => c.startsWith('knitting_csrf='))?.split('=')[1];
    const res = await fetch('/api' + url, { method, headers: { 'Content-Type': 'application/json', ...(csrf ? { 'X-CSRF-Token': decodeURIComponent(csrf) } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
    const data = await res.json(); if (!res.ok) throw Error(res.status + ': ' + JSON.stringify(data)); return data;
  }, { url, method, body });
  const setup = await api('/setup/status');
  await api(setup.setup_required ? '/setup/admin' : '/auth/login', 'POST', { username: 'ocr-qa', password: 'DisposableOCR-QA-5098!' });
  await api('/auth/settings', 'PUT', { theme: 'light', language: 'en' });
  await api('/admin/ai', 'PUT', { ai_enabled: 'true', ai_provider: 'openai_compatible', ai_model: 'slow', ai_base_url: 'http://127.0.0.1:18081/v1', ai_api_key: '', ai_cleanup_enabled: 'true' });
  await api('/admin/ai/tasks', 'PUT', { guided_enabled: true, endpoint_type: 'generic' });
  const image = fs.readFileSync(path.join(__dirname, 'fixtures/ocr-pattern.png')).toString('base64');
  const recipe = await page.evaluate(async image => {
    const form = new FormData();
    form.append('title', 'OCR workflow QA ' + Date.now());
    for (let i = 1; i <= 2; i++) form.append('files', new Blob([Uint8Array.from(atob(image), c => c.charCodeAt(0))], { type: 'image/png' }), `page-${i}.png`);
    const csrf = document.cookie.split('; ').find(c => c.startsWith('knitting_csrf='))?.split('=')[1];
    const res = await fetch('/api/recipes', { method: 'POST', headers: { 'X-CSRF-Token': decodeURIComponent(csrf) }, body: form });
    const data = await res.json(); if (!res.ok) throw Error(JSON.stringify(data)); return data;
  }, image);
  await api('/auth/navigation-progress', 'PUT', { activeView: 'recipes' });
  await page.evaluate(() => localStorage.clear());
  await page.reload(); await page.waitForLoadState('networkidle');
  await page.getByRole('button', { name: 'Recipes', exact: true }).first().click();
  await page.getByText(recipe.title, { exact: true }).first().click();
  await page.getByRole('tab', { name: 'Text version', exact: true }).click();
  await page.getByRole('tab', { name: 'Guided', exact: true }).waitFor();
  assert.equal(await page.getByRole('tab', { name: 'Review', exact: true }).count(), 0);
  await page.locator('.ocr-intro').waitFor();
  const fit = async label => {
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), label + ' document fits');
    for (const selector of ['.ocr-panel', '.ocr-review', '.ocr-dialog[open]']) {
      const el = page.locator(selector);
      if (await el.count()) assert(await el.evaluate(e => e.scrollWidth <= e.clientWidth + 2), label + ' ' + selector + ' fits');
    }
  };
  const localeChecks = async (phase, selector) => {
    for (const language of ['en', 'no', 'de', 'fr', 'es', 'hu']) {
      for (const [theme, width] of [['light', 1440], ['dark', 390]]) {
        await api('/auth/settings', 'PUT', { language, theme });
        await page.setViewportSize({ width, height: 1000 });
        await page.reload(); await page.locator(selector).waitFor();
        await fit(`${phase} ${language} ${theme}`);
        assert(!await page.locator(selector).evaluate(el => /\bocr[A-Z]\w+/.test(el.innerText)), 'no untranslated workflow labels');
        await page.screenshot({ path: path.join(artifacts, `${phase}-${language}-${theme}.png`) });
      }
    }
    await api('/auth/settings', 'PUT', { language: 'en', theme: 'light' });
    await page.reload(); await page.locator(selector).waitFor();
  };
  for (const width of [1440, 768, 390, 320]) {
    await page.setViewportSize({ width, height: 1000 }); await fit('empty ' + width);
    await page.screenshot({ path: path.join(artifacts, `empty-${width}.png`) });
  }
  await localeChecks('empty', '.ocr-intro');
  console.log('Empty state verified in six languages and both themes.');
  await page.getByRole('button', { name: 'Create text version', exact: true }).click();
  await page.locator('.ocr-progress').waitFor();
  await page.screenshot({ path: path.join(artifacts, 'progress-mobile.png') });
  // Reload during work: the same background job is shown, never a new scan.
  await page.reload();
  await page.locator('.ocr-review').waitFor({ timeout: 60000 });
  const review = page.locator('.ocr-review');
  await localeChecks('review', '.ocr-review');
  await review.getByRole('button', { name: 'Review tools', exact: true }).click();
  await review.getByRole('button', { name: 'Insert diagram', exact: true }).click();
  await page.locator('.review-asset-modal').waitFor();
  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: 1000 });
    assert(await page.locator('.review-asset-modal').evaluate(el => el.scrollWidth <= el.clientWidth + 1), 'diagram tools fit ' + width);
    await page.screenshot({ path: path.join(artifacts, `diagram-tools-${width}.png`) });
  }
  await page.locator('.review-asset-head .modal-close').click();
  for (const width of [1440, 844, 768, 390, 320]) {
    await page.setViewportSize({ width, height: width === 844 ? 390 : 1000 });
    await fit('review ' + width);
    if (width < 900) {
      for (const name of ['Original', 'Compare', 'Text version']) {
        await page.locator('.ocr-review-switch').getByRole('button', { name, exact: true }).click();
        await fit(name + ' ' + width);
      }
    }
    await review.evaluate(el => { el.scrollTop = 0; });
    await page.screenshot({ path: path.join(artifacts, `review-${width}.png`) });
  }
  await page.setViewportSize({ width: 1440, height: 1000 });
  const editor = review.locator('textarea');
  await editor.fill('Corrected stitches: cast on 24.');
  // A failed page save must preserve the draft and prevent navigation/completion.
  await page.route('**/api/review-sessions/*/pages/*', route => route.request().method() === 'PUT'
    ? route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ detail: 'Synthetic save failure' }) }) : route.continue());
  await review.locator('.review-page-nav').getByRole('button', { name: /^next$/i }).click();
  await review.getByText('Synthetic save failure', { exact: true }).waitFor();
  assert.equal(await editor.inputValue(), 'Corrected stitches: cast on 24.');
  assert.equal((await api(`/recipes/${recipe.id}/review-session`)).current_page_order, 1);
  await page.unroute('**/api/review-sessions/*/pages/*');
  await review.locator('.review-page-nav').getByRole('button', { name: /^next$/i }).click();
  await page.waitForFunction(() => document.querySelector('.review-topbar p')?.textContent.startsWith('2 /'));
  await review.getByRole('button', { name: 'Do later', exact: true }).click();
  await page.locator('.ocr-paused').waitFor();
  await page.reload(); await page.locator('.ocr-paused').waitFor();
  assert((await page.locator('.review-topbar p').textContent()).startsWith('2 /'));
  await page.getByRole('button', { name: 'Continue reviewing', exact: true }).click();
  await review.getByRole('button', { name: 'Complete review', exact: true }).click();
  await page.locator('.ocr-dialog[open]').waitFor();
  await page.locator('.ocr-dialog').getByRole('button', { name: 'Complete review', exact: true }).click();
  await page.locator('.ocr-reader-head').getByRole('button', { name: 'AI', exact: true }).waitFor();
  assert((await api(`/recipes/${recipe.id}/text-version`)).content_markdown.includes('Corrected stitches: cast on 24.'));
  for (const width of [1440, 390, 320]) {
    await page.setViewportSize({ width, height: 1000 });
    await page.locator('.ocr-reader-head').getByRole('button', { name: 'AI', exact: true }).click();
    await fit('AI dialog ' + width);
    await page.screenshot({ path: path.join(artifacts, `ai-dialog-${width}.png`) });
    await page.keyboard.press('Escape');
  }
  // Saved text remains readable and deletable when generation is disabled.
  await api('/admin/ai', 'PUT', { ai_enabled: 'false' });
  await page.reload();
  await page.locator('.ocr-reader-head').getByRole('button', { name: 'AI', exact: true }).click();
  await page.locator('.ocr-dialog').getByRole('button', { name: 'Delete text version', exact: true }).click();
  await page.locator('.ocr-dialog').getByRole('button', { name: 'Delete text version', exact: true }).click();
  await page.locator('.ocr-intro').waitFor();
  assert.equal((await api(`/recipes/${recipe.id}/text-version`)).exists, false);
  assert.equal((await api(`/recipes/${recipe.id}/review-session`)).exists, false);
  assert.equal((await api(`/recipes/${recipe.id}`)).images.length, 2);
  await localeChecks('reset', '.ocr-intro');
  // Cancel real in-flight fixture work; no late review may reappear.
  await api('/admin/ai', 'PUT', { ai_enabled: 'true', ai_model: 'slow', ai_cleanup_enabled: 'false' });
  await page.reload();
  await page.getByRole('button', { name: 'Create text version', exact: true }).click();
  await page.locator('.ocr-progress').getByRole('button', { name: 'Stop', exact: true }).click();
  await page.locator('.ocr-progress').getByRole('button', { name: 'Stop', exact: true }).click();
  await page.locator('.ocr-intro').waitFor();
  await page.waitForTimeout(5000);
  assert.equal((await api(`/recipes/${recipe.id}/review-session`)).exists, false);
  // A provider failure is visible and can be retried after fixing settings.
  await api('/admin/ai', 'PUT', { ai_model: 'broken' });
  await page.getByRole('button', { name: 'Create text version', exact: true }).click();
  await page.locator('.ocr-intro [role="alert"]').waitFor({ timeout: 60000 });
  await page.screenshot({ path: path.join(artifacts, 'failed-mobile.png') });
  await api('/admin/ai', 'PUT', { ai_model: 'synthetic' });
  await page.getByRole('button', { name: 'Create text version', exact: true }).click();
  await page.locator('.ocr-review').waitFor({ timeout: 60000 });
  assert.equal(errors.length, 0, JSON.stringify(errors));
  console.log('OCR workflow browser checks passed: generation, refresh, responsive review, save failure, pause/resume, flexible finish, AI dialog and reset.');
  await api(`/recipes/${recipe.id}`, 'DELETE');
})().catch(e => { console.error(e); process.exitCode = 1; }).finally(async () => { await browser?.close(); });

