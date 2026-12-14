import { strict as assert } from 'node:assert';
import {mkdir} from 'node:fs/promises';
import {chromium,webkit} from 'playwright';
import {AxeBuilder} from '@axe-core/playwright';
import {Store} from '../src/store.ts';
import {Service} from '../src/service.ts';
import {serve} from '../src/server.ts';
import {memory,target,entry} from '../src/domain.ts';
import {localWorker} from './local-worker.mjs';

const failures=new Set();
const fixture='fictional-long-item-'.repeat(20);
const widths=[320,375,390,768,1024,1440];
const db=new Store(':memory:');
db.addTarget(target({engine:'draft',project:'checkout',alias:'long-project-name-with-letters-a',repo:'team/checkout'}));
db.save(memory({stance:'prefer',project:'personal',thought:'Checkout '+fixture,outcome:'Result: '+fixture,url:'https://x.com/demo/status/33'}));
db.add(entry({question:fixture,mode:'ask',source:'Fictional '+fixture}));
const model={provider:'ollama',name:'local-image-vision-fixture'};
const service=new Service(db,{models:[model],env:{},request:async (_url,init)=>{
  const body=JSON.parse(init.body);
  if(body.messages[1].content.includes('retry example'))return new Response(null,{status:429});
  return Response.json({message:{content:'The fictional experiment changed by twelve points. '+fixture}});
}});
const desktop=await serve(service,0);
const cloud=await localWorker();
const art=process.env.POCHI_UI_ARTIFACTS;
if(art)await mkdir(art,{recursive:true});
let stage='',checks=0;
async function inspect(page,label,axe=false){
  stage=label;
  await page.evaluate(async()=>{await document.fonts.ready;await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));});
  const problems=await page.evaluate(()=>{
    const issues=[];
    const width=document.documentElement.clientWidth;
    if(document.documentElement.scrollWidth>width+1)issues.push('document '+document.documentElement.scrollWidth+' > '+width);
    const visible=el=>el.getClientRects().length&&el.getBoundingClientRect().width>0&&!el.matches('.sr, [hidden]');
    const selector='dialog[open],.sheet-inner,.panel,.answer-card,.soft,.banner,.list-row,.row,.badge,.notice,.primary,.checkbox,.grid,.stack,.picker,#appbar,nav,details[open],.title-row,footer';
    const label=el=>el.id||el.getAttribute('class')||el.tagName;
    for(const card of document.querySelectorAll(selector)){
      if(!visible(card)||card.closest('dialog:not([open])'))continue;
      const box=card.getBoundingClientRect();
      if(box.left< -1||box.right>width+1)issues.push(label(card)+' outside viewport');
      if(card.scrollWidth>card.clientWidth+2)issues.push(label(card)+' contents too wide by '+(card.scrollWidth-card.clientWidth));
      for(const child of card.querySelectorAll('input,textarea,select,button,a,h1,h2,h3,img,p,pre,canvas,.badge,summary,.answer,.row,.icon')){
        if(!visible(child)||child.closest('dialog:not([open])')||child.closest('nav')&&card.id==='appbar')continue;
        const c=child.getBoundingClientRect();
        if(c.left<box.left-2||c.right>box.right+2)issues.push(label(child)+' outside '+label(card)+' by '+Math.round(Math.max(box.left-c.left,c.right-box.right)));
      }
    }
    for(const control of document.querySelectorAll('button,a,.btn')){
      if(!visible(control))continue;
      if(control.scrollWidth>control.clientWidth+2)issues.push('text overflows '+label(control));
    }
    return [...new Set(issues)];
  });
  for(const problem of problems)failures.add(label+': '+problem);
  if(axe){
    const result=await new AxeBuilder({page}).withTags(['wcag2a','wcag2aa','wcag21a','wcag21aa']).analyze();
    for(const v of result.violations)for(const n of v.nodes.slice(0,2))failures.add(label+' '+v.id+' '+n.target.join(' ')+' '+n.failureSummary?.slice(0,90));
  }
  checks++;
}
async function screen(page,name){
  if(art)await page.screenshot({path:art+'/'+name+'.png',fullPage:false});
}
try{
  for(const engine of [chromium,webkit]){
    const b=await engine.launch({headless:true});
    try{
      const context=await b.newContext({viewport:{width:390,height:844},hasTouch:true,isMobile:true});
      const p=await context.newPage();
      p.setDefaultTimeout(6000);
      p.on('pageerror',e=>failures.add(stage+': '+e.message.slice(0,140)));
      p.on('console',m=>{if(m.type()==='error'&&/Content Security Policy|refused to/i.test(m.text()))failures.add(stage+': '+m.text().slice(0,120));});
      for(const w of widths){
        const key=engine.name()+' '+w;
        const a11y=engine===chromium&&w===390;
        await p.setViewportSize({width:w,height:w===320?625:w>700?900:844});
        await p.goto(cloud.origin+'/');
        await p.locator('#welcome').waitFor();
        await inspect(p,key+' join',a11y);
        if(a11y||w===1440&&engine===chromium)await screen(p,'join-'+w);
        await p.locator('[data-do="demo"]').click();
        await p.locator('#photo img').waitFor();
        await inspect(p,key+' guest chart',a11y);
        if(a11y)await screen(p,'chart-390');
        await p.locator('#submit').click();
        await p.locator('#brief').waitFor();
        await inspect(p,key+' guest draft',a11y);
        if(a11y)await screen(p,'draft-390');
        assert.ok((await p.locator('#brief').innerText()).includes('54%'));
        await p.keyboard.press('Escape');
        await p.locator('#sheet').waitFor({state:'hidden'});
        await p.goto(desktop.origin+'/');
        await p.locator('#composer').waitFor();
        await inspect(p,key+' private composer',a11y);
        await p.locator('#toggle-source').click();
        await p.locator('#source').fill(fixture);
        await inspect(p,key+' source fields',a11y);
        await p.locator('#file').setInputFiles('extension/pochi.png');
        await p.locator('#crop[open]').waitFor();
        await p.locator('#crop summary').click();
        await inspect(p,key+' crop',a11y);
        await p.locator('#apply-crop').click();
        await p.locator('#question').fill('Ask about checkout '+fixture);
        await p.locator('#submit').click();
        await p.locator('.answer-card').waitFor();
        await inspect(p,key+' private answer',a11y);
        await p.locator('[data-do="review"]').click();
        await p.locator('#brief').waitFor();
        await inspect(p,key+' review',a11y);
        await p.locator('[data-close]').click();
        await p.locator('nav [data-page="memory"]').click();
        await p.locator('#search').waitFor();
        await inspect(p,key+' memory',a11y);
        await p.locator('[data-do="share-memory"]').click();
        await p.locator('#memory-share').waitFor();
        await inspect(p,key+' portable notes',a11y);
        await p.locator('[data-close]').click();
        await p.locator('[data-do="edit-note"]').first().click();
        await inspect(p,key+' note editor',a11y);
        await p.locator('[data-close]').click();
        await p.locator('nav [data-page="connect"]').click();
        await p.locator('[data-do="shortcut"]').waitFor();
        await inspect(p,key+' connections',a11y);
        await p.locator('[data-do="shortcut"]').click();
        await p.locator('#engine').selectOption('t3');
        await p.locator('#thread-type').selectOption('existing');
        await p.locator('details:has(#skill) summary').click();
        await inspect(p,key+' shortcut',a11y);
        await p.locator('[data-close]').click();
        await p.locator('nav [data-page="inbox"]').click();
        await p.locator('#search').waitFor();
        await inspect(p,key+' history',a11y);
        await p.locator('#search').fill('does not match any item');
        assert.ok((await p.locator('#list').innerText()).includes('Nothing matched'));
        if(w===375){
          await p.locator('nav [data-page="home"]').click();
          await p.locator('#question').fill('retry example');
          await p.locator('#submit').click();await p.locator('#panel .notice').waitFor();
          await inspect(p,key+' failure');
          await p.goto(cloud.origin+'/privacy');
          await inspect(p,key+' privacy');
        }
      }
      await context.close();
    } finally {await b.close();}
  }
  console.log(checks+' layout states checked in Chromium and WebKit at '+widths.join(', ')+' px. Includes nested controls, long text, upload, keyboard, error, guest and signed-out screens.');
  if(failures.size) {
    console.error([...failures].slice(0,25).join('\n'));
    throw Error(failures.size+' layout or accessibility findings');
  }
} finally {desktop.close();db.close();await cloud.close();}
