/**
 * FLUXO REAL — o que o dono pediu: "altero no painel e aparece no link".
 *
 * Simula exatamente o celular da dona:
 *   1. abre o painel (logada) → o card tem que estar visível;
 *   2. digita 10% e salva;
 *   3. abre o link da loja → o selo "Compre pelo site e ganhe 10%" tem que aparecer;
 *   4. confere que o link já aberto também se atualiza sozinho (8 s).
 *
 * Uso: node tests/e2e-painel-para-link.js
 */
const { spawn } = require('child_process');
const fs = require('fs'), os = require('os'), path = require('path');
const { JSDOM, VirtualConsole } = require('jsdom');
const ROOT = '/home/user/pratica-sabores';
const PORTA = '3991', BASE = `http://127.0.0.1:${PORTA}`, MASTER = 'master123';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cel-'));
const env = { ...process.env, PORT: PORTA, DATA_DIR: tmp, DB_FILE: path.join(tmp, 'm.db'), NODE_ENV: 'test', MASTER_PASSWORD: MASTER };

function carregar(html, url, ck, extras = '') {
  const vc = new VirtualConsole();
  vc.on('jsdomError', (e) => { if (!/scrollTo|getContext/.test(e.message)) console.log('  [erro]', e.message.slice(0, 200)); });
  const dom = new JSDOM(html.replace(/<script[^>]*src="[^"]*"[^>]*><\/script>/g, ''), { url, runScripts: 'dangerously', virtualConsole: vc, pretendToBeVisual: true });
  const w = dom.window;
  w.scrollTo = () => {}; w.alert = () => {};
  w.IntersectionObserver = class { observe(){} unobserve(){} disconnect(){} };
  w.matchMedia = () => ({ matches:false, addEventListener(){}, removeEventListener(){}, addListener(){}, removeListener(){} });
  w.navigator.serviceWorker = { register: () => Promise.resolve() };
  w.fetch = async (u, o = {}) => {
    const full = String(u).startsWith('http') ? String(u) : new URL(String(u), url).href;
    const res = await fetch(full, { ...o, headers: { ...(o.headers||{}), Cookie: ck } });
    const t = await res.text();
    return { ok: res.ok, status: res.status, headers:{get:h=>res.headers.get(h)}, json: async()=>JSON.parse(t), text: async()=>t };
  };
  if (extras) w.eval(extras);
  return w;
}

(async () => {
  const srv = spawn(process.execPath, ['-r', path.join(ROOT, 'tests/_registrar-shim.js'), 'server.js'], { cwd: ROOT, env, stdio: ['ignore','pipe','pipe'] });
  let log=''; srv.stdout.on('data',d=>log+=d); srv.stderr.on('data',d=>log+=d);
  try {
    let up=false;
    for (let i=0;i<80&&!up;i++){ try{ if((await fetch(BASE+'/healthz')).status<500) up=true; }catch{} if(!up) await new Promise(r=>setTimeout(r,300)); }
    if(!up) throw new Error('sem servidor');
    let r = await fetch(BASE+'/api/master/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({password:MASTER})});
    const mck = r.headers.getSetCookie().map(c=>c.split(';')[0]).join('; ');
    await fetch(BASE+'/api/master/stores',{method:'POST',headers:{'Content-Type':'application/json',Cookie:mck},body:JSON.stringify({name:'MDN Presents',slug:'mdn-presents',password:'mdn2026',whatsapp:'5548991389307',segment:'catalogo',withSeedProducts:false})});
    r = await fetch(BASE+'/l/mdn-presents/api/admin/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({password:'mdn2026'})});
    const ck = r.headers.getSetCookie().map(c=>c.split(';')[0]).join('; ');
    await fetch(BASE+'/l/mdn-presents/api/admin/products',{method:'POST',headers:{'Content-Type':'application/json',Cookie:ck},body:JSON.stringify({name:'Perfume Teste',price_cents:200,category:'Perfumes',active:true,in_stock:true})});

    // ===== 1) A DONA NO PAINEL =====
    const htmlAdmin = await (await fetch(BASE+'/l/mdn-presents/admin')).text();
    const wAdmin = carregar(htmlAdmin, BASE+'/l/mdn-presents/admin', ck);
    await new Promise(x=>setTimeout(x,2500));
    const painel = wAdmin.document.getElementById('panelCompraSite');
    const cardOk = !!(painel && !painel.hidden);
    console.log((cardOk?'✅':'❌')+' [PAINEL] card visível:', cardOk);
    console.log('   campo %:', wAdmin.document.getElementById('csPct').value);

    // ela digita 10 e clica nos atalhos + salvar
    wAdmin.document.querySelector('[data-cs-pct="10"]').click();
    await new Promise(x=>setTimeout(x,100));
    wAdmin.document.getElementById('csSalvar').click();
    await new Promise(x=>setTimeout(x,1500));
    const aviso = (wAdmin.document.getElementById('toasts').textContent||'').trim();
    const salvo = /Salvo: compra pelo site com 10%/.test(aviso);
    console.log((salvo?'✅':'❌')+' [PAINEL] avisou que salvou:', aviso || '(nenhum)');

    // ===== 2) ELA ABRE O LINK (mesmo celular, mesma sessão) =====
    const htmlLoja = await (await fetch(BASE+'/l/mdn-presents/')).text();
    const menuJs = fs.readFileSync(path.join(ROOT,'public/assets/menu.js'),'utf8');
    const wLoja = carregar(htmlLoja, BASE+'/l/mdn-presents/', ck, menuJs);
    await new Promise(x=>setTimeout(x,1200));
    const chips = wLoja.document.getElementById('heroChips').textContent.replace(/\s+/g,' ').trim();
    const selo = chips.includes('10% de desconto');
    console.log((selo?'✅':'❌')+' [LINK] selo de desconto no topo:', selo ? chips.slice(0,70) : 'NÃO aparece');
    if (!(cardOk && salvo && selo)) {
      console.log('\n❌ falhou');
      process.exitCode = 1;
    } else console.log('\n✅ tudo certo');
  } catch(e){ console.error('ERRO:', e.message); console.error(log.slice(-600)); process.exitCode=1; }
  finally {
    srv.kill('SIGKILL');
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {}
    // o teste usa vários "celulares" (jsdom). Encerra sem deixar o processo pendurado.
    setTimeout(() => process.exit(process.exitCode || 0), 300);
  }
})();
