/**
 * SELO NO LINK — o caso que o dono relatou.
 *
 * "Salvo no painel mas o link não mostra o desconto."
 *
 * Blinda contra o motivo real: o celular rodando um menu.js ANTIGO em cache.
 * O selo passa a vir no HTML do servidor, então aparece de qualquer jeito.
 *
 * Uso: node tests/e2e-selo-no-link.js
 */
const { spawn } = require('child_process');
const fs=require('fs'), os=require('os'), path=require('path');
const { JSDOM, VirtualConsole } = require('jsdom');
const ROOT='/home/user/pratica-sabores', PORTA='3989', BASE=`http://127.0.0.1:${PORTA}`, MASTER='master123';
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'selo-'));
const env={...process.env,PORT:PORTA,DATA_DIR:tmp,DB_FILE:path.join(tmp,'m.db'),NODE_ENV:'test',MASTER_PASSWORD:MASTER};

function pagina(html, url, menuJs) {
  const vc=new VirtualConsole(); vc.on('jsdomError',()=>{});
  const dom=new JSDOM(html.replace(/<script[^>]*src="[^"]*"[^>]*><\/script>/g,''),{url,runScripts:'dangerously',virtualConsole:vc,pretendToBeVisual:true});
  const w=dom.window;
  w.scrollTo=()=>{}; w.alert=()=>{};
  w.IntersectionObserver=class{observe(){}unobserve(){}disconnect(){}};
  w.matchMedia=()=>({matches:false,addEventListener(){},removeEventListener(){},addListener(){},removeListener(){}});
  w.navigator.serviceWorker={register:()=>Promise.resolve()};
  w.fetch=async(u,o={})=>{const f=String(u).startsWith('http')?String(u):new URL(String(u),url).href;
    const r=await fetch(f,{...o}); const t=await r.text();
    return {ok:r.ok,status:r.status,headers:{get:h=>r.headers.get(h)},json:async()=>JSON.parse(t),text:async()=>t}};
  if (menuJs) w.eval(menuJs);
  return w;
}

(async()=>{
  const srv=spawn(process.execPath,['-r',path.join(ROOT,'tests/_registrar-shim.js'),'server.js'],{cwd:ROOT,env,stdio:['ignore','pipe','pipe']});
  let log=''; srv.stdout.on('data',d=>log+=d); srv.stderr.on('data',d=>log+=d);
  try{
    let up=false;
    for(let i=0;i<80&&!up;i++){try{if((await fetch(BASE+'/healthz')).status<500)up=true}catch{} if(!up)await new Promise(r=>setTimeout(r,300))}
    if(!up)throw new Error('sem servidor');
    let r=await fetch(BASE+'/api/master/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({password:MASTER})});
    const mck=r.headers.getSetCookie().map(c=>c.split(';')[0]).join('; ');
    await fetch(BASE+'/api/master/stores',{method:'POST',headers:{'Content-Type':'application/json',Cookie:mck},body:JSON.stringify({name:'MDN Presents',slug:'mdn-presents',password:'mdn2026',whatsapp:'5548991389307',segment:'catalogo',withSeedProducts:false})});
    r=await fetch(BASE+'/l/mdn-presents/api/admin/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({password:'mdn2026'})});
    const ck=r.headers.getSetCookie().map(c=>c.split(';')[0]).join('; ');
    // salva 15%
    await fetch(BASE+'/l/mdn-presents/api/admin/settings',{method:'PUT',headers:{'Content-Type':'application/json',Cookie:ck},body:JSON.stringify({checkout:{compra_site:{ativo:true,desconto_pct:15}}})});

    const html=await (await fetch(BASE+'/l/mdn-presents/')).text();
    const url=BASE+'/l/mdn-presents/';

    // [A] HTML cru: o selo já vem do servidor?
    const temNoHtml = /id="seloCompreSite"[^>]*>✦ Compre pelo site e ganhe 15% de desconto/.test(html);
    console.log((temNoHtml?'✅':'❌')+' [SERVIDOR] selo no HTML cru (sem JS):', temNoHtml);

    // [B] SEM carregar menu.js (celular com cache velho)
    const w1=pagina(html,url,null);
    await new Promise(x=>setTimeout(x,300));
    const t1=w1.document.getElementById('heroChips').textContent.replace(/\s+/g,' ').trim();
    console.log((/15% de desconto/.test(t1)?'✅':'❌')+' [JS ANTIGO/ausente] selo visível:', t1.slice(0,60));

    // [C] COM menu.js atual
    const w2=pagina(html,url,fs.readFileSync(path.join(ROOT,'public/assets/menu.js'),'utf8'));
    await new Promise(x=>setTimeout(x,1200));
    const t2=w2.document.getElementById('heroChips').textContent.replace(/\s+/g,' ').trim();
    console.log((/15% de desconto/.test(t2)?'✅':'❌')+' [JS NOVO] selo visível:', t2.slice(0,60));
    process.exitCode = (temNoHtml && /15%/.test(t1) && /15%/.test(t2)) ? 0 : 1;
  }catch(e){console.error('ERRO:',e.message);console.error(log.slice(-600));process.exitCode=1}
  finally{srv.kill('SIGKILL');try{fs.rmSync(tmp,{recursive:true,force:true})}catch{}
    setTimeout(()=>process.exit(process.exitCode||0),300);}
})();
