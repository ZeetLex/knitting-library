// Real app/container with a synthetic model endpoint; never a production instance.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const base = process.env.GUIDED_QA_URL || 'http://127.0.0.1:5089';
assert(['localhost','127.0.0.1'].includes(new URL(base).hostname));
const artifacts = path.resolve(__dirname, '../../../qa-artifacts/guided');
fs.mkdirSync(artifacts, { recursive:true });
let browser, page;
(async () => {
  browser = await chromium.launch({ headless:true });
  page = await browser.newPage({ viewport:{width:1440,height:1000} });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('dialog', dialog => dialog.accept());
  await page.addLocatorHandler(page.locator('.ann-overlay'), async () => page.locator('.ann-dismiss-btn').click());
  await page.goto(base);
  const api = (url, method='GET', body) => page.evaluate(async ({url,method,body}) => {
    const csrf = document.cookie.split('; ').find(c => c.startsWith('knitting_csrf='))?.split('=')[1];
    const res = await fetch('/api'+url, {method,headers:{'Content-Type':'application/json',...(csrf?{'X-CSRF-Token':decodeURIComponent(csrf)}:{})},...(body ? {body:JSON.stringify(body)} : {})});
    const data = await res.json(); if (!res.ok) throw Error(res.status+': '+JSON.stringify(data)); return data;
  }, {url,method,body});
  const account = {username:'guided-qa',password:'DisposableGuidedQA-5089!'};
  const setup = await api('/setup/status');
  await api(setup.setup_required ? '/setup/admin' : '/auth/login', 'POST', account);
  await api('/auth/settings','PUT',{theme:'light'});
  await api('/admin/ai','PUT',{ai_enabled:'true',ai_provider:'openai_compatible',ai_model:'synthetic',ai_base_url:'http://127.0.0.1:18081/v1',ai_api_key:''});
  await api('/admin/ai/tasks','PUT',{guided_enabled:true,endpoint_type:'ollama',tasks:{guide:{context_tokens:65536},guide_vision:{context_tokens:65536}}});
  for (const test of ['connection','json','vision']) {
    const result = await api('/admin/ai/tasks/test','POST',{task:'guide',test});
    assert(result.response, test+' returned content');
  }
  await api('/admin/ai/tasks','PUT',{guided_enabled:true,endpoint_type:'lmstudio',tasks:{guide:{context_tokens:65536},guide_vision:{context_tokens:65536}}});
  assert((await api('/admin/ai/tasks/test','POST',{task:'guide',test:'json'})).response);
  const pdf = fs.readFileSync(path.join(artifacts,'pattern.pdf')).toString('base64');
  const recipe = await page.evaluate(async pdf => {
    const form = new FormData();
    form.append('title','Guided QA hat '+Date.now());
    form.append('files',new Blob([Uint8Array.from(atob(pdf),c=>c.charCodeAt(0))],{type:'application/pdf'}),'hat.pdf');
    const csrf = document.cookie.split('; ').find(c=>c.startsWith('knitting_csrf='))?.split('=')[1];
    const res = await fetch('/api/recipes',{method:'POST',headers:{'X-CSRF-Token':decodeURIComponent(csrf)},body:form});
    const data=await res.json(); if(!res.ok)throw Error(JSON.stringify(data)); return data;
  },pdf);
  await api('/auth/navigation-progress','PUT',{activeView:'recipes'});
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.waitForLoadState('networkidle');
  if (await page.locator('.viewer-back').count()) await page.locator('.viewer-back').click();
  await page.getByRole('button',{name:'Recipes',exact:true}).first().click();
  await page.getByText(recipe.title,{exact:true}).first().click();
  await page.getByRole('tab',{name:'Guided',exact:true}).click();
  await page.getByRole('button',{name:'Make a guided version',exact:true}).waitFor();
  await page.screenshot({animations:'disabled',path:path.join(artifacts,'empty-desktop.png')});
  await page.getByRole('button',{name:'Make a guided version',exact:true}).click();
  await page.getByRole('heading',{name:'Your size',exact:true}).waitFor({timeout:60000});
  assert(!/guided_[A-Za-z]/.test(await page.locator('.gp-panel').innerText()), 'No raw guide translation keys');
  await page.getByRole('radio',{name:'M',exact:true}).click();
  await page.getByText('Showing the numbers for size M.',{exact:false}).waitFor();
  assert((await page.locator('.gp-step').first().innerText()).includes('104'));
  await page.waitForFunction(async id => (await (await fetch(`/api/guided/recipes/${id}/preferences`)).json()).size==='m', recipe.id);
  await page.reload();
  await page.getByRole('radio',{name:'M',exact:true}).waitFor();
  assert.equal(await page.getByRole('radio',{name:'M',exact:true}).getAttribute('aria-checked'),'true');
  for(const [width,height] of [[320,844],[390,844],[844,390],[768,1024],[1440,1000]]) {
    await page.setViewportSize({width,height});
    await page.locator('.gp-guide').waitFor();
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),`Page fits ${width}x${height}`);
    assert(await page.locator('.gp-panel').evaluate(el=>el.scrollWidth<=el.clientWidth+1),`Guide fits ${width}x${height}`);
    assert(await page.getByRole('radio',{name:'M',exact:true}).evaluate(el=>{const r=el.getBoundingClientRect();return r.width>=44&&r.height>=44;}),'Size touch target');
    await page.screenshot({animations:'disabled',path:path.join(artifacts,`reader-${width}x${height}.png`)});
    if (width === 390) {
      await page.locator('.gp-panel').evaluate(el => el.scrollTop = 0);
      await page.locator('.gp-panel .recipe-reading-controls').getByRole('button',{name:'PDF',exact:true}).click();
      await page.locator('.pdf-pages-wrap .recipe-reading-controls').getByRole('button',{name:'Guided',exact:true}).click();
      await page.getByRole('radio',{name:'M',exact:true}).waitFor();
    }
  }
  await page.setViewportSize({width:1440,height:1000});
  await page.locator('[data-source-page]').first().click();
  await page.locator('.pdf-page-block[data-page-number="1"]').waitFor();
  await page.getByRole('tab',{name:'Guided',exact:true}).click();
  await api('/admin/ai/tasks','PUT',{guided_enabled:false});
  assert((await api(`/guided/recipes/${recipe.id}`)).guide, 'Saved guide remains readable when disabled');
  await api('/admin/ai/tasks','PUT',{guided_enabled:true});
  await page.evaluate(()=>document.documentElement.style.zoom='2');
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'200% zoom fits');
  await page.screenshot({animations:'disabled',path:path.join(artifacts,'reader-zoom.png')});
  await page.evaluate(()=>document.documentElement.style.zoom='');
  // Use app account settings for dark mode, rather than artificial CSS.
  await api('/auth/settings','PUT',{theme:'dark'});
  await page.evaluate(()=>{ document.documentElement.setAttribute('data-theme','dark'); document.body.classList.add('dark'); });
  await page.screenshot({animations:'disabled',path:path.join(artifacts,'reader-dark.png')});
  await page.getByRole('button',{name:'Settings',exact:true}).first().click();
  await page.locator('.settings-nav-btn').filter({hasText:'AI / Text recognition'}).click();
  await page.getByRole('heading',{name:'Guided knitting and AI tasks'}).waitFor();
  for(const width of [320,390,768,1440]) {
    await page.setViewportSize({width,height:1000});
    if (width < 768 && await page.locator('.settings-mobile-index').isVisible()) await page.locator('.settings-mobile-row').filter({hasText:'AI / Text recognition'}).click();
    await page.locator('.ai-task-settings').scrollIntoViewIfNeeded();
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),`Settings fit ${width}`);
    await page.screenshot({animations:'disabled',path:path.join(artifacts,`settings-${width}.png`)});
  }
  for (const [language, heading] of [['no','Din størrelse'],['de','Deine Größe'],['fr','Votre taille'],['es','Tu talla'],['hu','Az Ön mérete']]) {
    await api('/auth/settings','PUT',{language});
    await api('/auth/navigation-progress','PUT',{activeView:'recipes',recipeId:recipe.id,initialViewMode:'guided'});
    await page.reload();
    await page.getByRole('heading',{name:heading,exact:true}).waitFor();
    assert(!/guided_[A-Za-z]/.test(await page.locator('.gp-panel').innerText()), 'Translated guide has no raw keys: '+language);
    await page.screenshot({animations:'disabled',path:path.join(artifacts,`reader-${language}.png`)});
  }
  await api('/auth/settings','PUT',{language:'en'});
  assert(!/guided_[A-Za-z]/.test(await page.locator('body').innerText()), 'No raw translation keys');
  assert.deepEqual(errors,[],'No browser errors');
  console.log('Guided container/API/provider contracts, persisted size, responsive reader and settings passed');
})().catch(async error=>{console.error(error);if(page)await page.screenshot({animations:'disabled',path:path.join(artifacts,'failure.png'),fullPage:true});process.exitCode=1;}).finally(async()=>browser?.close());
