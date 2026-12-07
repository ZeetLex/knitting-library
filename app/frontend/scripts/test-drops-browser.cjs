// Disposable local app only. Set DROPS_QA_LIVE=1 for the live source integration.
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const live=process.env.DROPS_QA_LIVE==='1';
const base=process.env.DROPS_QA_URL||'http://127.0.0.1:5099';
assert(['localhost','127.0.0.1'].includes(new URL(base).hostname));
const out=path.resolve(__dirname,'../../../qa-artifacts/drops-import/'+(live?'live':'fixture'));fs.mkdirSync(out,{recursive:true});
let browser,page;
(async()=>{
  browser=await chromium.launch();page=await browser.newPage({viewport:{width:1440,height:1000}});page.setDefaultTimeout(15000);
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.addLocatorHandler(page.locator('.ann-overlay'),async()=>page.locator('.ann-dismiss-btn').click());
  await page.goto(base);
  const api=(url,method='GET',body)=>page.evaluate(async({url,method,body})=>{
    const csrf=document.cookie.split('; ').find(c=>c.startsWith('knitting_csrf='))?.split('=')[1];
    const r=await fetch('/api'+url,{method,headers:{'Content-Type':'application/json',...(csrf?{'X-CSRF-Token':decodeURIComponent(csrf)}:{})},...(body?{body:JSON.stringify(body)}:{})});
    const data=await r.json();if(!r.ok)throw Error(r.status+': '+JSON.stringify(data));return data;
  },{url,method,body});
  const setup=await api('/setup/status');
  await api(setup.setup_required?'/setup/admin':'/auth/login','POST',{username:live?'drops-qa':'drops-ui-qa',password:live?'DisposableDrops-QA-5098!':'DisposableDrops-UI-5099!'});
  await api('/auth/settings','PUT',{language:'en',theme:'light'});
  if(live)await api('/recipes/merry-lace-collar-live-drops-qa','DELETE').catch(()=>{});
  await api('/auth/navigation-progress','PUT',{activeView:'recipes'});await page.evaluate(()=>localStorage.clear());await page.reload();
  const open=async()=>{await page.locator('.desktop-add-btn').click();await page.locator('.add-menu').getByRole('button',{name:/Import recipe/}).click();await page.locator('.iw-modal').waitFor()};
  await open();await page.getByRole('tab',{name:'DROPS',exact:true}).click();
  await page.getByLabel('DROPS pattern link',{exact:true}).fill('https://example.com/pattern.php?id=1');
  await page.getByRole('button',{name:'Get pattern',exact:true}).click();
  await page.getByRole('alert').filter({hasText:'Paste a link'}).waitFor();
  const fit=async label=>{assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),label+' document');assert(await page.locator('.iw-modal').evaluate(el=>el.scrollWidth<=el.clientWidth+1),label+' modal')};
  for(const width of [1440,768,390,320]){await page.setViewportSize({width,height:width===320?568:1000});await fit('link '+width);await page.screenshot({path:path.join(out,`link-${width}.png`)})}
  await page.setViewportSize({width:1440,height:1000});
  const url=live?'https://www.garnstudio.com/pattern.php?id=12987&cid=1':'https://www.garnstudio.com/pattern.php?id=9001&cid=1';
  await page.getByLabel('DROPS pattern link',{exact:true}).fill(url);await page.getByRole('button',{name:'Get pattern',exact:true}).click();
  await page.locator('.drops-import-progress').waitFor();await page.screenshot({path:path.join(out,'progress-desktop.png')});
  // Close and resume the same durable job, never creating another request.
  await page.locator('.iw-close').click();await open();
  await page.locator('.iw-input').first().waitFor({timeout:180000});
  assert((await page.locator('.iw-input').first().inputValue()).includes(live?'Merry Lace Collar':'Test pattern'));
  for(const width of [1440,768,390,320]){await page.setViewportSize({width,height:width===320?568:1000});await fit('review '+width);await page.screenshot({path:path.join(out,`review-${width}.png`)})}
  await page.setViewportSize({width:1440,height:1000});
  const title='DROPS UI QA '+Date.now();await page.locator('.iw-input').first().fill(title);
  await page.route('**/api/import/confirm/*',route=>route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({detail:'Synthetic confirmation failure'})}));
  await page.getByRole('button',{name:'Save & next',exact:true}).click();await page.getByRole('alert').filter({hasText:'Synthetic confirmation failure'}).waitFor();
  assert.equal(await page.locator('.iw-input').first().inputValue(),title);
  await page.unroute('**/api/import/confirm/*');await page.getByRole('button',{name:'Save & next',exact:true}).click();
  await page.getByText('All done!',{exact:true}).waitFor();await page.locator('.iw-close').click();
  const recipe=(await api('/recipes?search='+encodeURIComponent(title))).recipes.find(r=>r.title===title);assert(recipe);
  const text=(await api('/recipes/'+recipe.id+'/text-version')).content_markdown;assert(text.includes('drops-assets/'));assert(!text.includes('onerror='));
  await page.getByText(title,{exact:true}).first().click();
  await page.getByRole('tab',{name:'Text version',exact:true}).click();
  const importedImage=page.locator('.recipe-markdown img').first();await importedImage.waitFor();await importedImage.scrollIntoViewIfNeeded();
  await page.waitForFunction(()=>{const image=document.querySelector('.recipe-markdown img');return image?.complete&&image.naturalWidth>0});
  assert(await page.locator('.recipe-markdown img').count()>=2,'Imported pictures and diagrams render in the text reader');
  await page.locator('.ocr-reader-head').getByRole('button',{name:'DROPS',exact:true}).click();
  await page.locator('.ocr-dialog').getByText('DROPS Design',{exact:true}).waitFor();await page.keyboard.press('Escape');
  await page.locator('.viewer-back').click();
  await open();await page.getByRole('tab',{name:'DROPS',exact:true}).click();await page.getByLabel('DROPS pattern link',{exact:true}).fill(url);await page.getByRole('button',{name:'Get pattern',exact:true}).click();
  await page.getByRole('alert').filter({hasText:'already in your library'}).waitFor();
  if(!live){
    await page.getByLabel('DROPS pattern link',{exact:true}).fill('https://www.garnstudio.com/pattern.php?id=9002&cid=1');await page.getByRole('button',{name:'Get pattern',exact:true}).click();
    await page.getByRole('alert').filter({hasText:'human check'}).waitFor();
    await page.getByRole('button',{name:'Import a saved PDF',exact:true}).click();await page.getByRole('tab',{name:'Files',exact:true}).waitFor();assert.equal(await page.getByRole('tab',{name:'Files',exact:true}).getAttribute('aria-selected'),'true');
  }
  await page.locator('.iw-close').click();
  // Translated introduction/error controls in every supported language and theme.
  for(const language of ['en','no','de','fr','es','hu'])for(const theme of ['light','dark']){
    await api('/auth/settings','PUT',{language,theme});await page.reload();await page.locator('.desktop-add-btn').click();await page.locator('.add-menu-item').first().click();await page.getByRole('tab',{name:'DROPS',exact:true}).click();await page.locator('.drops-import').waitFor();
    await page.setViewportSize({width:390,height:844});await fit(language+' '+theme);assert(!/drops(?:Import|Stage|Error)_/.test(await page.locator('.drops-import').innerText()));await page.screenshot({path:path.join(out,`${language}-${theme}.png`)});
    await page.locator('.iw-close').click();await page.setViewportSize({width:1440,height:1000});
  }
  assert.deepEqual(errors,[]);console.log('PASS '+(live?'LIVE ':'')+'DROPS wizard: URL validation, durable resume, review, failed-save recovery, PDF/text/asset save, duplicate detection, responsive layouts and six languages/themes.');
  await api('/recipes/'+recipe.id,'DELETE');
})().catch(async e=>{console.error(e);if(page)await page.screenshot({path:path.join(out,'failure.png')}).catch(()=>{});process.exitCode=1}).finally(async()=>{await browser?.close()});
