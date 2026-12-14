const $ = id => document.getElementById(id);
const modal = $('crop');
const canvas = $('crop-image');
const ctx = canvas.getContext('2d');
const edges = ['Left','Right','Top','Bottom'];
let img, rect, start, committed;
for (const edge of edges) {
  const label = document.createElement('label');
  label.textContent = edge;
  const input = document.createElement('input');
  input.type = 'range'; input.min = 0; input.max = 1000; input.id='edge-' + edge;
  input.oninput=()=>{
    const [a,b] = edge==='Left'||edge==='Right'?['Left','Right']:['Top','Bottom'];
    const val=Number(input.value)/1000;
    rect[edge] = edge===a ? Math.min(rect[b]-.005,val) : Math.max(rect[a]+.005,val);
    draw();
  };
  label.append(input); $('crop-inputs').append(label);
}
const full = () => ({Left:0,Right:1,Top:0,Bottom:1});
function draw() {
  const w=canvas.width, h=canvas.height;
  ctx.drawImage(img,0,0,w,h);
  const left=rect.Left*w, top=rect.Top*h, width=(rect.Right-rect.Left)*w, height=(rect.Bottom-rect.Top)*h;
  ctx.fillStyle='rgba(22,22,21,.56)';
  ctx.beginPath(); ctx.rect(0,0,w,h); ctx.rect(left,top,width,height); ctx.fill('evenodd');
  // A light keyline keeps the selection visible over both dark and light screenshots.
  const line=Math.max(2,w/250);
  ctx.strokeStyle='#fff'; ctx.lineWidth=line*2;
  ctx.strokeRect(left,top,width,height);
  ctx.strokeStyle='#b20c27'; ctx.lineWidth=line;
  ctx.strokeRect(left,top,width,height);
  for(const edge of edges) $('edge-'+edge).value=Math.round(rect[edge]*1000);
}
function point(ev) {
  const r=canvas.getBoundingClientRect();
  const limit = x=>Math.max(0,Math.min(1,x));
  return [limit((ev.clientX-r.left)/r.width),limit((ev.clientY-r.top)/r.height)];
}
canvas.onpointerdown=ev=>{
  if(!ev.isPrimary) return;
  canvas.setPointerCapture(ev.pointerId);
  start=point(ev);
};
canvas.onpointermove=ev=>{
  if(!start || !ev.isPrimary) return;
  const [x,y]=point(ev);
  rect={Left:Math.min(start[0],x),Right:Math.max(start[0],x),Top:Math.min(start[1],y),Bottom:Math.max(start[1],y)};
  draw();
};
canvas.onpointerup=canvas.onpointercancel=()=>{start=null;};
$('reset-crop').onclick=()=>{rect=full();draw();};
$('close-crop').onclick=()=>modal.close();
modal.onclose=()=>{img=start=null;canvas.width=canvas.height=1;};
export function asJpeg(image, area=full()) {
  const x=image.naturalWidth*area.Left,y=image.naturalHeight*area.Top;
  const w=image.naturalWidth*area.Right-x,h=image.naturalHeight*area.Bottom-y;
  if(w<16||h<16)throw Error('Choose a larger area.');
  const scale=Math.min(1,1800/Math.max(w,h));
  const out=document.createElement('canvas');
  out.width=Math.round(w*scale);out.height=Math.round(h*scale);
  const c=out.getContext('2d');
  c.fillStyle='white';c.fillRect(0,0,out.width,out.height);
  c.drawImage(image,x,y,w,h,0,0,out.width,out.height);
  const url=out.toDataURL('image/jpeg',.91);
  if(url.length>4194304||!url.startsWith('data:image/jpeg;'))throw Error('Choose a smaller area.');
  return url;
}
$('apply-crop').onclick=()=>{
  try {
    const url=asJpeg(img,rect);
    modal.close();
    committed(url);
  } catch(e) { $('crop-alert').textContent=e.message; }
};
export async function crop(input, callback) {
  let source;
  if (typeof input==='string') {
    if (!/^data:image\/(?:jpeg|png);base64,/.test(input) || input.length > 5_000_000) throw Error('Invalid screen capture.');
    source=input;
  } else {
    if (!input || input.size > 18*1024*1024 || !/^image\/(jpeg|png|webp|heic|heif|avif)$/i.test(input.type)) throw Error('Choose a screenshot or photo up to 18 MB.');
    source=URL.createObjectURL(input);
  }
  const next=new Image();
  next.src=source;
  try { await next.decode(); }
  catch { throw Error('This browser could not read that image. Try a PNG or JPEG screenshot.'); }
  finally { if(source.startsWith('blob:')) URL.revokeObjectURL(source); }
  img=next; committed=callback;
  const scale=Math.min(1,1800/Math.max(img.naturalWidth,img.naturalHeight));
  canvas.width=Math.round(img.naturalWidth*scale); canvas.height=Math.round(img.naturalHeight*scale);
  rect=typeof input==='string'?{Left:.19,Right:.81,Top:.08,Bottom:.9}:full();
  $('crop-alert').textContent='';
  draw();
  modal.showModal();
}
