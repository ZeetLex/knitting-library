// Runs real CRUD against a disposable local instance. Never point this at user data.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const base = process.env.PROJECTS_QA_URL || 'http://127.0.0.1:5096';
const output = path.resolve('../../qa-artifacts');
fs.mkdirSync(output, { recursive: true });
let browser, page;
(async () => {
  browser = await chromium.launch({ headless: true });
  page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.addLocatorHandler(page.locator('.ann-overlay'), async () => page.locator('.ann-dismiss-btn').click());
  await page.goto(base);
  const api = (url, method = 'GET', body) => page.evaluate(async ({url,method,body}) => {
    const csrf = document.cookie.split('; ').find(c => c.startsWith('knitting_csrf='))?.split('=')[1];
    const r = await fetch('/api' + url, { method, headers: {'Content-Type':'application/json', ...(csrf ? {'X-CSRF-Token':decodeURIComponent(csrf)} : {})}, ...(body ? {body:JSON.stringify(body)} : {}) });
    const data = await r.json(); if(!r.ok) throw Error(r.status+': '+JSON.stringify(data)); return data;
  }, {url,method,body});
  const account = {username:'projects-qa',password:'DisposableProjectsQA-5088!'};
  const setup = await api('/setup/status');
  await api(setup.setup_required ? '/setup/admin' : '/auth/login','POST',account);
  await api('/auth/settings','PUT',{theme:'light',language:'en',currency:'NOK',colour_theme:'terracotta',background:'floral'});
  for(const p of (await api('/projects')).projects) await api('/projects/'+p.id,'DELETE');
  for(const r of (await api('/recipes?search=Qa%20pattern')).recipes) if(r.title.startsWith('Qa pattern')) await api('/recipes/'+r.id,'DELETE');
  const project = await api('/projects','POST',{name:'Cloud Sweater NORSK',size:'M',designer:'PetiteKnit',needle_sizes:'4.0 mm and 4.5 mm',yarns:[{name:'Sandnes Garn – Peer Gynt',colour:'Natural'}],tags:['Sweater','Adult'],short_note:'Working on the back. Everything is going to plan.',notes:'Full project notes.',progress_percent:55});
  const open = async id => {
    await api('/auth/navigation-progress','PUT',{activeView:'projects',projectId:id});
    await page.reload(); await page.locator('.project-workspace').waitFor();
  };
  const read = () => api('/projects/'+project.id);
  const poll = async (fn, check) => { for(let i=0;i<60;i++){const value=await fn();if(check(value))return value;await new Promise(r=>setTimeout(r,100));}throw Error('Persistence timeout'); };
  await open(project.id);
  assert.equal(await page.locator('.project-progress-display strong').textContent(),'55%');
  await page.getByRole('tab',{name:'Project notes',exact:true}).click();
  await page.getByRole('textbox',{name:'Project notes',exact:true}).fill('Updated full notes');
  await page.route('**/api/projects/' + project.id, route => route.request().method() === 'PUT' ? route.fulfill({status:500,contentType:'application/json',body:JSON.stringify({detail:'Temporary test save failure'})}) : route.continue());
  await page.locator('#project-panel-notes').getByRole('button',{name:/^Save(?: changes)?$/,exact:true}).click();
  await page.getByRole('alert').filter({hasText:'Temporary test save failure'}).waitFor();
  assert.equal(await page.getByRole('textbox',{name:'Project notes',exact:true}).inputValue(),'Updated full notes');
  assert.equal((await read()).notes,'Full project notes.');
  await page.unroute('**/api/projects/' + project.id);
  await page.locator('#project-panel-notes').getByRole('button',{name:/^Save(?: changes)?$/,exact:true}).click();
  await poll(read,p=>p.notes==='Updated full notes');
  await page.getByRole('tab',{name:'Project details',exact:true}).click();
  await page.getByRole('button',{name:'Edit: Progress',exact:true}).click();
  await page.getByRole('spinbutton',{name:'Progress',exact:true}).fill('63');
  await page.locator('.project-progress-editor').getByRole('button',{name:/^Save(?: changes)?$/,exact:true}).click();
  await poll(read,p=>p.progress_percent===63);
  await page.locator('.project-short-note-panel').getByRole('button',{name:'Edit',exact:true}).click();
  await page.getByRole('textbox',{name:'Short project note',exact:true}).fill('Sleeves next.');
  await page.locator('.project-short-note-panel').getByRole('button',{name:/^Save(?: changes)?$/,exact:true}).click();
  await poll(read,p=>p.short_note==='Sleeves next.');
  await page.getByRole('button',{name:'Add tag',exact:true}).click();
  await page.getByRole('textbox',{name:'Add tag',exact:true}).fill('Gift');
  await page.locator('.project-tag-editor').getByRole('button',{name:/^Save(?: changes)?$/,exact:true}).click();
  await poll(read,p=>p.tags.includes('Gift'));
  await page.getByRole('button',{name:'Remove tag: Gift',exact:true}).click();
  await poll(read,p=>!p.tags.includes('Gift'));
  await page.getByRole('button',{name:'Finish project',exact:true}).click();
  await poll(read,p=>p.progress_percent===100&&p.finished_at);
  await page.getByRole('button',{name:/Reopen project/}).click();
  await poll(read,p=>!p.finished_at);
  await page.getByRole('tab',{name:'Project tools',exact:true}).click();
  await page.locator('.kt-panel--embedded .kt-counter-side').last().click();
  await page.locator('.kt-panel--embedded .kt-counter-side').last().click();
  await page.getByRole('tab',{name:'Project details',exact:true}).click();
  assert(await page.locator('.kt-panel--embedded').isHidden());
  await page.getByRole('tab',{name:'Project tools',exact:true}).click();
  assert.equal(await page.locator('.kt-panel--embedded .kt-counter-number').textContent(),'2');
  await poll(()=>api('/projects/'+project.id+'/knitting-tools'),r=>r.data.currentRow===2);
  const tools=page.locator('.kt-panel--project-workspace');
  assert(await tools.isVisible());
  await tools.locator('.kt-counter-center').click();
  assert.equal(await tools.locator('.kt-completed-box span').textContent(),'1');
  await tools.getByRole('button',{name:'Goal / milestone',exact:true}).click();
  await tools.getByLabel('Target completed rounds',{exact:true}).fill('30');
  await tools.locator('.kt-project-goal-form').getByRole('button',{name:/^Save(?: changes)?$/,exact:true}).click();
  await poll(()=>api('/projects/'+project.id+'/knitting-tools'),r=>r.data.roundGoal===30);
  await tools.locator('.kt-btn--save').click();
  await page.locator('.kt-modal-input').first().fill('Body checkpoint');
  await page.locator('.kt-modal-footer .kt-btn--accent').click();
  await tools.locator('.kt-save-card').waitFor();
  for(const label of ['Body','Sleeves']){
    await tools.getByRole('button',{name:'New counter',exact:true}).click();
    await page.locator('.kt-modal-input').fill(label);
    await page.locator('.kt-modal-footer .kt-btn--accent').click();
  }
  const named=tools.locator('.kt-project-saved-counter').first();
  await named.locator('summary').click();
  await named.locator('.kt-counter-row-step').last().click();
  await poll(()=>api('/projects/'+project.id+'/knitting-tools'),r=>r.data.counters?.[0]?.value===1);
  await named.locator('summary').click();
  await tools.locator('.kt-project-shortcut').last().click();
  await tools.locator('.kt-note-sheet').fill('Knitting the back. Everything is going to plan.');
  await tools.locator('.kt-project-shortcut').first().click();
  await tools.locator('.kt-field input').last().fill('96');
  await poll(()=>api('/projects/'+project.id+'/knitting-tools'),r=>Number(r.data.calculator.target)===96);
  await tools.locator('.kt-tabs .kt-tab').first().click();
  await tools.locator('.kt-counter-side').last().click();
  await tools.locator('.kt-counter-side').last().click();
  for(const width of [320,390,430,768,1024,1440]){
    await page.setViewportSize({width,height:1000});
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'Project tools overflow '+width);
    const main=await tools.locator('.kt-project-main').boundingBox(), library=await tools.locator('.kt-project-library').boundingBox();
    if(width===1440) assert(library.x>=main.x+main.width,'Saved counters use desktop column');
    if(width<=1024) assert(library.y>=main.y+main.height,'Saved counters stack on smaller screens');
    if(width===390||width===1440)await page.screenshot({path:path.join(output,'project-tools-'+width+'.png'),fullPage:true});
  }
  await page.setViewportSize({width:1440,height:1000});

  await page.getByRole('tab',{name:'Project details',exact:true}).click();
  // Real recipe upload and linking.
  await page.locator('.project-recipe-empty').getByRole('button',{name:'Attach a recipe',exact:true}).click();
  await page.locator('.project-picker-upload').click();
  await page.locator('#file-input').setInputFiles({name:'qa-pattern.jpg',mimeType:'image/jpeg',buffer:fs.readFileSync('public/images/project-placeholder.jpg')});
  await page.getByRole('button',{name:'Add to Library',exact:true}).click();
  await page.getByRole('button',{name:'Done',exact:true}).click();
  await page.locator('.project-picker').waitFor({state:'detached'});
  const linked = await poll(read,p=>p.recipe_id);
  assert.equal((await api('/recipes/'+linked.recipe_id+'/knitting-tools')).data.currentRow,2);
  // Existing recipe tools win and follow tabbed project tools.
  await api('/recipes/'+linked.recipe_id+'/knitting-tools','PUT',{data:{...(await api('/recipes/'+linked.recipe_id+'/knitting-tools')).data,currentRow:49,noteSheet:'Shared tool notes'}});
  await open(project.id);
  await page.getByRole('tab',{name:'Project tools',exact:true}).click();
  await page.waitForFunction(()=>document.querySelector('.kt-panel--embedded .kt-counter-number')?.textContent==='49');
  await page.getByRole('tab',{name:'Project details',exact:true}).click();
  await page.locator('.project-recipe-preview').click();
  await page.locator('.recipe-project-bar').waitFor();
  assert.equal(await page.locator('.kt-panel--project-workspace').count(),0,'Recipe tools do not use project presentation');
  assert(await page.locator('.viewer-header .recipe-project-bar').isVisible());
  assert((await page.locator('.viewer-header').boundingBox()).height<=80);
  await page.locator('.viewer-actions button').nth(1).click();
  const recipeTools=page.locator('.kt-panel--open:not(.kt-panel--embedded)');
  await recipeTools.waitFor();
  assert(!((await recipeTools.getAttribute('class')).includes('kt-panel--project-workspace')));
  assert.equal(await recipeTools.locator('.kt-project-layout').count(),0);
  await recipeTools.locator('.kt-close').click();
  await page.locator('.viewer-back').click();
  await page.locator('.project-workspace').waitFor();
  // Copy carries setup, resets work, and shares attached recipe tools.
  await page.getByRole('button',{name:'Copy',exact:true}).click();
  await page.getByRole('heading',{name:'Copy of Cloud Sweater NORSK',exact:true}).waitFor();
  const copy=(await api('/projects')).projects.find(p=>p.name==='Copy of Cloud Sweater NORSK');
  assert.equal(copy.progress_percent,0);assert.equal(copy.short_note,'');assert.equal(copy.notes,'');
  assert.equal((await api('/projects/'+copy.id+'/knitting-tools')).data.currentRow,49);
  await page.getByRole('button',{name:'Archive',exact:true}).click();
  await poll(()=>api('/projects/'+copy.id),p=>p.archived_at);
  await page.locator('.project-workspace-back').click();
  await page.locator('.projects-grid').waitFor();
  assert(!await page.locator('.project-card').filter({hasText:copy.name}).count());
  await page.getByRole('combobox',{name:'Status',exact:true}).selectOption('archived');
  await page.locator('.project-card-open').filter({hasText:copy.name}).click();
  await page.getByRole('button',{name:'Restore',exact:true}).click();
  await poll(()=>api('/projects/'+copy.id),p=>!p.archived_at);
  // Standalone fallback and responsive comparisons.
  const standalone=await api('/projects','POST',{name:'A very long standalone cable cardigan project title to exercise wrapping',size:'XL',tags:['Gift'],yarns:[{name:'Wool'}]});
  await api('/projects/'+project.id,'PUT',{progress_percent:55});
  for(const width of [320,390,430,768,900,1024,1440]){
    await page.setViewportSize({width,height:1000});
    await open(project.id);
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'workspace overflow '+width);
    const image=page.locator('.project-hero-cover');await image.waitFor();
    await page.waitForFunction(()=>document.querySelector('.project-hero-cover')?.naturalWidth>0);
    if(width===390||width===1440)await page.screenshot({path:path.join(output,'workspace-redesign-'+width+'.png'),fullPage:true});
    await api('/auth/navigation-progress','PUT',{activeView:'home'});await page.reload();
    await page.locator('.home-project-card:visible').first().waitFor();
    const cards=page.locator('.home-project-card:visible');
    for(const card of await cards.all()){
      const box=await card.boundingBox();assert.equal(Math.round(box.height),width<=640?74:104);
      const img=card.locator('img');await img.scrollIntoViewIfNeeded();
      await poll(()=>img.evaluate(i=>i.complete&&i.naturalWidth>0),Boolean);
      assert(!/\bIMG\b/.test(await card.textContent()),'No IMG placeholder');
    }
    if(width===390||width===1440)await page.screenshot({path:path.join(output,'home-redesign-'+width+'.png'),fullPage:true});
    if(width===390||width===1440){
      const attachedCard=page.locator('.home-project-card:visible').filter({has:page.getByText(project.name,{exact:true})});
      await attachedCard.click();
      const chooser=page.getByRole('dialog',{name:project.name,exact:true});
      await chooser.waitFor();
      assert((await chooser.boundingBox()).width<=380);
      await page.screenshot({path:path.join(output,'home-project-chooser-'+width+'.png'),fullPage:true});
      await page.keyboard.press('Escape');
      await chooser.waitFor({state:'detached'});
      assert(await attachedCard.evaluate(el=>el===document.activeElement),'Chooser restores focus');
      await attachedCard.click();
      await page.mouse.click(1,1);
      await chooser.waitFor({state:'detached'});
      await attachedCard.click();
      await page.keyboard.press('Tab');
      assert(await page.evaluate(()=>!!document.activeElement.closest('dialog')),'Focus stays inside chooser');
      await chooser.getByRole('button',{name:'Open project',exact:true}).click();
      await page.locator('.project-workspace').waitFor();
      await page.locator('.project-workspace-back').click();
      await attachedCard.waitFor();
      await attachedCard.click();
      await chooser.getByRole('button',{name:'Open recipe',exact:true}).click();
      await page.locator('.recipe-project-bar select').waitFor();
      assert.equal(await page.locator('.recipe-project-bar select').inputValue(),project.id);
      await page.locator(width>=900?'.viewer-back':'.mobile-nav-back').click();
      await attachedCard.waitFor();
    }
    await cards.filter({hasText:standalone.name}).first().click();
    await page.locator('.project-workspace').waitFor();
    assert((await page.locator('.project-hero-cover').getAttribute('src')).includes('project-placeholder'));
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'Long title overflow '+width);
    await page.locator('.project-workspace-back').click();
    await page.locator('.home-project-card:visible').first().waitFor();
  }
  await open(standalone.id);
  await page.getByRole('tab',{name:'Project notes',exact:true}).click();
  await page.getByRole('textbox',{name:'Project notes',exact:true}).fill('Unsaved');
  page.once('dialog',d=>d.dismiss());
  await page.locator('.project-workspace-back').click();
  assert(await page.locator('.project-workspace').isVisible());
  await page.locator('#project-panel-notes').getByRole('button',{name:'Cancel',exact:true}).click();
  await page.setViewportSize({width:390,height:844});
  for(const theme of ['dark','light']){
    await api('/auth/settings','PUT',{theme,language:'de',currency:'NOK',colour_theme:'terracotta',background:'floral'});
    await open(project.id);
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    await page.screenshot({path:path.join(output,'workspace-redesign-'+theme+'-de.png'),fullPage:true});
  }
  await api('/auth/settings','PUT',{theme:'light',language:'en',currency:'NOK',colour_theme:'terracotta',background:'floral'});
  await api('/auth/navigation-progress','PUT',{activeView:'projects',projectId:null});
  await page.reload();
  await page.locator('.collection-view-btn').first().waitFor();
  await page.getByRole('combobox',{name:'Status',exact:true}).selectOption('all');
  for(const width of [320,390,430,768,1440]){
    await page.setViewportSize({width,height:1000});
    if(width<900){
      const filters=await page.locator('.projects-filter-select').all();
      const sizes=await page.locator('.collection-view-switcher').boundingBox();
      for(const filter of filters){
        const box=await filter.boundingBox();
        assert(Math.abs(box.y+box.height/2-(sizes.y+sizes.height/2))<2,'Filters and card sizes share one row');
        assert(box.height>=44,'Filter touch target');
      }
      if(width===390)await page.screenshot({path:path.join(output,'projects-compact-header-390.png'),fullPage:true});
    }
    for(const size of ['Small cards','Medium cards','Large cards']){
      const index=['Small cards','Medium cards','Large cards'].indexOf(size);
      await page.locator('.collection-view-btn').nth(index).click();
      const heights=await page.locator('.project-card').evaluateAll(cards=>cards.map(c=>Math.round(c.getBoundingClientRect().height)));
      assert(heights.length>=3 && heights.every(h=>h===heights[0]),'Equal Project card heights');
      assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    }
  }
  const reader={username:'projects-qa-reader',password:'DisposableProjectsReader-5088!'};
  if(!(await api('/admin/users')).some(u=>u.username===reader.username)) await api('/admin/users','POST',reader);
  await api('/auth/logout','POST');
  await api('/auth/login','POST',reader);
  await open(project.id);
  assert.equal(await page.locator('.project-hero-actions').getByRole('button',{name:'Edit',exact:true}).count(),0);
  assert.equal(await page.getByRole('button',{name:'Archive',exact:true}).count(),0);
  assert.equal(await page.locator('.project-progress-panel').getByRole('button').count(),0);
  await page.getByRole('tab',{name:'Project notes',exact:true}).click();
  assert.equal(await page.locator('#project-panel-notes textarea').count(),0);
  await page.getByRole('tab',{name:'Project tools',exact:true}).click();
  await page.locator('.kt-panel--embedded .kt-counter-side').last().click();
  await poll(()=>api('/projects/'+project.id+'/knitting-tools'),r=>r.data.currentRow===1);
  assert.deepEqual(errors,[]);
  console.log('Project tabs, notes, progress, tools, upload/link, copy, archive/restore, Home images/heights/navigation and responsive themes passed.');
  await browser.close();
})().catch(async error=>{console.error(error);if(page)await page.screenshot({path:path.join(output,'projects-failure.png'),fullPage:true}).catch(()=>{});if(browser)await browser.close();process.exit(1)});
