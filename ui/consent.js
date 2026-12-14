import {startAuthentication,startRegistration} from '/passkey.js';

async function signin(method,path,payload){
  const r=await fetch('/auth/'+method+'/'+path,{method:'POST',headers:{'Content-Type':'application/json','X-Pochi':'1'},body:JSON.stringify(payload)});
  if(!r.ok)throw Error('Sign-in failed.');
  return r.json();
}
const buttons=document.querySelectorAll('#signin,#signup');
for(const button of buttons)button.onclick=async()=>{
  for(const b of buttons)b.disabled=true;
  const register=button.id==='signup';
  const method=register?'register':'login';
  try{
    const optionsJSON=await signin(method,'options',{});
    const start=register?startRegistration:startAuthentication;
    await signin(method,'verify',await start({optionsJSON}));
    location.replace(location.href);
  }catch{
    document.querySelector('#status').textContent='Passkey sign-in didn’t finish. Use Safari or Chrome and try again.';
    for(const b of buttons)b.disabled=false;
  }
};
