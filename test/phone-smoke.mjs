// Run only on your own active test session, before giving the QR to a person.
// This consumes a new invite, tests a real tunnel, then disconnects just its own device.
import { webkit } from 'playwright';
import jsQR from 'jsqr';
import assert from 'node:assert/strict';

const origin = 'http://127.0.0.1:' + (process.env.POCHI_PORT || '4317');
const local = async (action,input={})=>{
  const res = await fetch(origin+'/api/phone/'+action,{method:'POST',headers:{'X-Pochi':'1',origin,'content-type':'application/json'},body:JSON.stringify(input)});
  assert.equal(res.status,200);
  return res.json();
};
let phase='status';
const browser = await webkit.launch({headless:true});
try {
  const status=await local('status');
  assert.equal(status.devices,0);
  assert.ok(status.url?.endsWith('.trycloudflare.com') && status.expires > Date.now());
  phase='public gate';
  const session=await browser.newContext({isMobile:true,hasTouch:true,viewport:{width:390,height:844}});
  const phone=await session.newPage();
  phone.setDefaultTimeout(15_000);
  await phone.goto(status.url);
  await phone.locator('#pair-form').waitFor();
  const post=(path,obj={})=>phone.evaluate(async ([path,obj])=>{
    const res=await fetch(path,{method:'POST',headers:{'X-Pochi':'1','content-type':'application/json'},body:JSON.stringify(obj)});
    return res.status;
  },[path,obj]);
  assert.equal(await post('/api/phone/invite'),401);
  phase='read QR on desktop';
  const desktop=await browser.newPage();
  await desktop.goto(origin+'/phone');
  const pixels=await desktop.locator('.qr').evaluate(async img=>{
    await img.decode(); const c=document.createElement('canvas');
    c.width=img.naturalWidth;c.height=img.naturalHeight;
    const ctx=c.getContext('2d');ctx.drawImage(img,0,0);
    return {pixels:Array.from(ctx.getImageData(0,0,c.width,c.height).data),width:c.width,height:c.height};
  });
  const scanned=jsQR(new Uint8ClampedArray(pixels.pixels),pixels.width,pixels.height)?.data;
  assert.ok(scanned?.startsWith(status.url+'/#pair='));
  await desktop.close();
  phase='pair';
  // Camera opens a fresh navigation rather than changing an existing hash.
  await phone.goto('about:blank');
  await phone.goto(scanned);
  await phone.locator('#composer').waitFor();
  assert.ok(!phone.url().includes('#'));
  phase='one use and no desktop settings';
  assert.equal(await post('/api/pair',{code:scanned.split('#pair=')[1]}),401);
  assert.equal(await post('/api/phone/invite'),403);
  assert.equal(await post('/api/shortcut'),403);
  assert.equal(await post('/api/sync'),403);
  assert.equal((await local('status')).devices,1);
  phase='mobile draft';
  await phone.locator('#destination').selectOption('t3-draft');
  await phone.locator('#question').fill('Example only: compare two checkout layouts.');
  const response=phone.waitForResponse(r=>r.url()===status.url+'/api/compose');
  await phone.locator('#submit').click();
  const entry=await (await response).json();
  assert.ok(entry.id);
  try {
    const link=await phone.locator('#reviewed a').getAttribute('href');
    assert.ok(link.startsWith('https://app.t3.codes/new?')&&new URL(link).searchParams.get('prompt').includes('Example only:'));
  } finally {
    assert.equal(await post('/api/delete',{id:entry.id}),200);
  }
  phase='disconnect';
  assert.equal(await post('/api/disconnect'),200);
  assert.equal(await post('/api/notes'),401);
  assert.equal((await local('status')).devices,0);
  console.log('Secure QR scan, phone pairing, one-use gate, desktop isolation, mobile T3 draft, cleanup and disconnect passed (headless WebKit). No agent started.');
} catch {
  console.error('Phone check failed at '+phase+'. Connection details omitted to protect the pairing code.');
  process.exitCode=1;
} finally { await browser.close(); }
