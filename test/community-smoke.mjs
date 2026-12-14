// Uses two disposable, browser-generated credentials, never a real user's password manager.
import {chromium} from 'playwright';
import {strict as assert} from 'node:assert';
import {localWorker} from './local-worker.mjs';
import {agentSmoke} from './agent-smoke.mjs';
import {fakeRouter,providerSmoke} from './provider-smoke.mjs';

const live=process.env.POCHI_TEST_SITE;
if(live&&!/^https:\/\/pochi-fetch\.[a-z0-9-]+\.workers\.dev$/.test(live))throw Error('Use the deployed Pochi test origin only.');
const fake=live?null:fakeRouter();
const site=live?null:await localWorker(fake.respond);
const origin=site?.origin||live;
const browser=await chromium.launch({headless:true});
const accounts=[];
let stage='boot';
const faults=[];
async function request(page,path,body) {
  return page.evaluate(async ({path,body})=>{
    const res=await fetch(path,{method:body?'POST':'GET',headers:{'X-Pochi':'1','Content-Type':'application/json'},body:body&&JSON.stringify(body)});
    return {status:res.status,body:await res.json().catch(()=>null)};
  },{path,body});
}
async function state(page){
  const res=await request(page,'/api/state');assert.equal(res.status,200);return res.body;
}
async function signup(width) {
  const context=await browser.newContext({viewport:{width,height:815},isMobile:true,hasTouch:true});
  await context.route('**/*',route=>route.request().url().startsWith(origin+'/')?route.continue():route.abort());
  const page=await context.newPage();
  page.on('pageerror',err=>faults.push(err.name));
  page.setDefaultTimeout(12_000);
  const cdp=await context.newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  await cdp.send('WebAuthn.addVirtualAuthenticator',{options:{
    protocol:'ctap2',transport:'internal',hasResidentKey:true,hasUserVerification:true,
    isUserVerified:true,automaticPresenceSimulation:true
  }});
  accounts.push(page);
  const t=performance.now();
  stage='open site';
  const home=await page.goto(origin+'/');
  assert.equal(home.status(),200);
  assert.ok(home.headers()['content-security-policy']?.includes("frame-ancestors 'none'"));
  stage='passkey registration';
  await page.locator('[data-do="register"]').first().click();
  await page.locator('dialog[open] [data-do="try-t3"]').waitFor();
  await page.locator('[data-do="try-t3"]').click();
  return {page,t};
}
async function erase(page) {
  if(!(await state(page)).user)return;
  assert.equal((await request(page,'/api/delete-account',{})).status,200);
  const after=await state(page);
  assert.equal(after.user,null);
  assert.equal(after.entries.length+after.notes.length+after.targets.length,0);
}
try {
  const {page:a,t}=await signup(375);
  stage='first draft';
  await a.locator('#question').fill('Test only: suggest one checkout experiment.');
  await a.locator('#submit').click();
  const first=await a.locator('#reviewed a[href^="https://app.t3.codes/new"]').getAttribute('href');
  assert.ok(new URL(first).searchParams.get('prompt').includes('one checkout experiment'));
  console.log('First T3 draft ready in '+((performance.now()-t)/1000).toFixed(1)+' s with automated input and a virtual passkey. No send.');
  await a.locator('[data-close]').click();
  stage='note and shortcut';
  await a.locator('[data-do="keep"]').click();
  await a.locator('#stance').selectOption('experiment');
  await a.locator('#thought').fill('Test shorter checkout with a visible summary.');
  await a.locator('#outcome').fill('A smaller form helped.');
  await a.locator('#note-form .primary').click();
  await a.locator('#panel [data-do="edit-note"]').waitFor();
  await a.locator('nav [data-page="connect"]').click();
  await a.locator('[data-do="shortcut"]').click();
  await a.locator('#alias').fill('checkout');
  await a.locator('#thread-type').selectOption('existing');
  await a.locator('#thread').fill('https://app.t3.codes/threads/demo/project-example');
  await a.locator('details:has(#skill) summary').click();
  await a.locator('#skill').fill('design-review');
  await a.locator('details:has(#space-name) summary').click();
  await a.locator('#space-name').fill('personal');
  await a.locator('#target .primary').click();
  await a.locator('#question').waitFor();
  stage='return to existing thread';
  await a.locator('#question').fill('#checkout What did we learn about checkout?');
  await a.locator('#submit').click();
  const link=await a.locator('#reviewed a[href^="https://app.t3.codes/demo/project-example"]').getAttribute('href');
  const prompt=new URL(link).searchParams.get('prompt');
  assert.ok(prompt.includes('design-review')&&prompt.includes('A smaller form helped.'));
  await a.locator('#send-notes').uncheck();
  await a.waitForFunction(()=>document.querySelector('#brief')&&!document.querySelector('#brief').textContent.includes('A smaller form helped.'));
  await a.locator('[data-close]').click();
  const saved=await state(a);
  assert.equal(saved.notes.length,1);assert.equal(saved.entries.length,2);assert.equal(saved.targets.length,1);
  stage='passkey sign out and sign back in';
  await a.locator('#account [data-do="session"]').click();
  await a.locator('[data-do="logout"]').click();
  await a.locator('#welcome').waitFor();
  assert.equal((await state(a)).user,null);
  await a.locator('#account [data-do="sign-in"]').click();
  await a.locator('#composer').waitFor();
  assert.ok((await state(a)).user.id===saved.user.id);
  const {page:b}=await signup(390);
  stage='independent accounts';
  const other=await state(b);
  assert.ok(other.user.id!==saved.user.id);
  assert.equal(other.notes.length+other.entries.length+other.targets.length,0);
  assert.equal((await request(b,'/api/preview',{id:saved.entries[0].id,alias:'t3-draft'})).status,404);
  assert.equal((await request(b,'/api/notes',{id:saved.notes[0].id,thought:'Other account'})).status,404);
  assert.equal((await request(b,'/api/dispatch',{})).status,404);
  assert.equal((await request(b,'/api/phone/open',{})).status,404);
  assert.equal((await request(b,'/api/shortcut',{alias:'local',engine:'t3'})).status,403);
  const stale=await b.evaluate(async owner=>{
    const r=await fetch('/api/notes',{method:'POST',headers:{'Content-Type':'application/json','X-Pochi':'1','X-Pochi-Account':owner},
      body:JSON.stringify({thought:'Stale private draft',stance:'note',project:'personal'})});
    return r.status;
  },saved.user.id);
  assert.equal(stale,409);
  assert.equal((await state(b)).notes.length,0);
  assert.equal((await request(b,'/api/compose',{requestId:crypto.randomUUID(),question:'Test',mode:'ask'})).status,409);
  assert.equal((await state(a)).notes[0].thought,saved.notes[0].thought);
  stage='AI consent handoff';
  const start=await request(a,'/link/start',{});
  assert.equal(start.status,200);
  const target=new URL(start.body.url);
  assert.ok(target.origin==='https://openrouter.ai'&&target.searchParams.get('callback_url')===origin+'/link/callback');
  assert.equal((await state(b)).connected,false);
  assert.equal((await request(a,'/link/disconnect',{})).status,200);
  if(site){
    stage='local simulated provider authorization and image analysis';
    await providerSmoke({page:a,other:b,fake,site,state});
  }
  stage='sign in an agent and return a reply';
  await agentSmoke({page:a,origin,request,state});
  stage='deletion';
  await erase(b);
  assert.equal((await state(a)).targets.length,2);
  await erase(a);
  assert.equal(faults.length,0);
  if(site) {
    const db=site.db;
    const remaining=await db.prepare("SELECT count(*) AS n FROM pochi WHERE k NOT LIKE 'limit:%' AND k NOT LIKE 'oauth:client:%'").first();
    assert.equal(remaining.n,0);
  }
  console.log((live?'Live':'Local')+' passkey signup and login, new and existing T3 drafts, skill, optional notes, isolated accounts, rejected desktop actions, provider handoff and deletion passed. No real model or coding agent called.');
} catch (error) {
  console.error('Failed during '+stage+': '+error.name+' '+String(error.message).split('\n')[0].slice(0,110));
  if(site)console.error('Local fixture step:',error.stack?.split('\n').find(line=>line.includes('smoke.mjs:'))?.match(/[\w-]+\.mjs:\d+:\d+/)?.[0],{issued:fake.issued,asks:fake.asked,blocked:fake.blocked});
  for(const page of accounts)console.error('Public error shown:',(await page.locator('#status,#form-status,#sheet-status').allTextContents().catch(()=>[])).join(' ').trim().slice(0,130));
  process.exitCode=1;
} finally {
  for(const page of accounts) {
    try {await erase(page);} catch {console.error('Check test account cleanup.');process.exitCode=1;}
  }
  await browser.close(); await site?.close();
}
