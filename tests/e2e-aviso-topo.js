/**
 * AVISO NO TOPO DO LINK — "aparece quando abrir o link".
 *
 * O selo ficava no .hero-chips, que a vitrine da MDN esconde
 * (body.mdn-visual .hero-chips{display:none}) — por isso ninguém via.
 * Agora o aviso tem bloco próprio no hero, com estilo garantido.
 *
 * Uso: node tests/e2e-aviso-topo.js
 */
const { spawn } = require('child_process');
const fs = require('fs'), os = require('os'), path = require('path');
const { JSDOM, VirtualConsole } = require('jsdom');

const ROOT = '/home/user/pratica-sabores';
const PORTA = '3988', BASE = `http://127.0.0.1:${PORTA}`, MASTER = 'master123';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aviso-'));
const env = { ...process.env, PORT: PORTA, DATA_DIR: tmp, DB_FILE: path.join(tmp, 'm.db'), NODE_ENV: 'test', MASTER_PASSWORD: MASTER };

let falhas = 0;
const ok = (c, m, extra = '') => { console.log(`${c ? '✅' : '❌'} ${m}${extra ? ` — ${extra}` : ''}`); if (!c) falhas++; };

(async () => {
  const srv = spawn(process.execPath, ['-r', path.join(ROOT, 'tests/_registrar-shim.js'), 'server.js'], { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = ''; srv.stdout.on('data', d => log += d); srv.stderr.on('data', d => log += d);
  try {
    let up = false;
    for (let i = 0; i < 80 && !up; i++) { try { if ((await fetch(BASE + '/healthz')).status < 500) up = true; } catch {} if (!up) await new Promise(r => setTimeout(r, 300)); }
    if (!up) throw new Error('sem servidor\n' + log.slice(-500));

    let r = await fetch(BASE + '/api/master/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: MASTER }) });
    const mck = r.headers.getSetCookie().map(c => c.split(';')[0]).join('; ');
    await fetch(BASE + '/api/master/stores', { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: mck }, body: JSON.stringify({ name: 'MDN Presents', slug: 'mdn-presents', password: 'mdn2026', whatsapp: '5548991389307', segment: 'catalogo', withSeedProducts: false }) });
    r = await fetch(BASE + '/l/mdn-presents/api/admin/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'mdn2026' }) });
    const ck = r.headers.getSetCookie().map(c => c.split(';')[0]).join('; ');

    // ---------- desligado: nada no topo ----------
    let html = await (await fetch(BASE + '/l/mdn-presents/')).text();
    ok(!/mdnDescontoAviso/.test(html), 'desconto desligado → sem aviso no topo');

    // ---------- liga 15% ----------
    await fetch(BASE + '/l/mdn-presents/api/admin/settings', {
      method: 'PUT', headers: { 'Content-Type': 'application/json', Cookie: ck },
      body: JSON.stringify({ checkout: { compra_site: { ativo: true, desconto_pct: 15 } } }),
    });

    html = await (await fetch(BASE + '/l/mdn-presents/')).text();
    ok(/id="mdnDescontoAviso"/.test(html), 'faixa de desconto presente no HTML do link');
    ok(/COMPRE PELO SITE E GANHE <b>15%<\/b> DE DESCONTO/.test(html), 'texto com a porcentagem certa', (html.match(/COMPRE PELO SITE[^<]*<b>[^<]*<\/b>[^<]*/) || [''])[0]);
    // a faixa tem que sair FORA do hero (o hero-card é flex + overflow:hidden,
    // então "de fora a fora" só funciona solta entre o </header> e o <main>)
    const posFaixa = html.indexOf('id="mdnDescontoAviso"');
    const posMain = html.search(/<main\b/i);
    const posHero = html.search(/class="hero-card"/);
    ok(posFaixa > -1 && posFaixa < posMain, 'faixa fica ACIMA do conteudo (antes do <main>)', `faixa@${posFaixa} main@${posMain}`);
    ok(posFaixa > -1 && (posHero === -1 || posFaixa < posHero), 'faixa fica acima do logo/hero (aparece ao abrir)', `faixa@${posFaixa} hero@${posHero}`);
    ok(/<\.mdn-faixa-desconto\{[^}]*display:block/.test(html.replace(/\s+/g, '')) || /display:block;width:100%/.test(html.replace(/\s+/g, '')), 'estilo inline de fora a fora (display:block + width:100%)');
    ok(/<style>/.test(html.slice(Math.max(0, posFaixa - 1200), posFaixa)), 'estilo vai inline junto da faixa (nao depende do CSS em cache)');

    // ---------- muda no painel → faixa muda sem deploy ----------
    await fetch(BASE + '/l/mdn-presents/api/admin/settings', {
      method: 'PUT', headers: { 'Content-Type': 'application/json', Cookie: ck },
      body: JSON.stringify({ checkout: { compra_site: { ativo: true, desconto_pct: 10 } } }),
    });
    const html10 = await (await fetch(BASE + '/l/mdn-presents/')).text();
    ok(/GANHE <b>10%<\/b> DE DESCONTO/.test(html10), 'mudou para 10% no painel → faixa mostra 10%');
    ok(!/GANHE <b>15%<\/b>/.test(html10), 'porcentagem antiga (15%) nao fica na faixa');

    await fetch(BASE + '/l/mdn-presents/api/admin/settings', {
      method: 'PUT', headers: { 'Content-Type': 'application/json', Cookie: ck },
      body: JSON.stringify({ checkout: { compra_site: { ativo: false, desconto_pct: 10 } } }),
    });
    const htmlOff = await (await fetch(BASE + '/l/mdn-presents/')).text();
    ok(!/mdnDescontoAviso/.test(htmlOff), 'desligou no painel → faixa desaparece');

    // religa 15% para os testes visuais abaixo
    await fetch(BASE + '/l/mdn-presents/api/admin/settings', {
      method: 'PUT', headers: { 'Content-Type': 'application/json', Cookie: ck },
      body: JSON.stringify({ checkout: { compra_site: { ativo: true, desconto_pct: 15 } } }),
    });

    // ---------- aparece na TELA (não pode estar escondido por CSS) ----------
    const vc = new VirtualConsole(); vc.on('jsdomError', () => {});
    const dom = new JSDOM(html, { url: BASE + '/l/mdn-presents/', runScripts: 'dangerously', virtualConsole: vc, pretendToBeVisual: true });
    const w = dom.window;
    w.scrollTo = () => {};
    w.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });
    w.navigator.serviceWorker = { register: () => Promise.resolve() };
    w.IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} };
    w.fetch = async () => ({ ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => ({ ok: true }), text: async () => '{}' });
    await new Promise(x => setTimeout(x, 200));

    const aviso = w.document.getElementById('mdnDescontoAviso');
    ok(!!aviso, 'elemento da faixa existe no DOM');
    ok(!!aviso && aviso.closest('.hero-card, .hero-chips') === null, 'faixa NAO esta dentro do hero (nao herda display:none dos chips)');
    const css = fs.readFileSync(path.join(ROOT, 'public/assets/mdn-store.css'), 'utf8');
    ok(!/\.mdn-faixa-desconto\{[^}]*display:none/.test(css) && !/mdn-desconto-aviso\{[^}]*display:none/.test(css), 'nenhuma regra do CSS esconde a faixa');

    // ---------- outra loja não recebe ----------
    await fetch(BASE + '/api/master/stores', { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: mck }, body: JSON.stringify({ name: 'Agel Doceria', slug: 'agel-doceria', password: 'agel2026', whatsapp: '5548999999999', segment: 'catalogo', withSeedProducts: false }) });
    const htmlAgel = await (await fetch(BASE + '/l/agel-doceria/')).text();
    ok(!/mdnDescontoAviso/.test(htmlAgel) && !/COMPRE PELO SITE E GANHE/.test(htmlAgel), 'outra loja não ganha a faixa');

    console.log(`\n${falhas ? `❌ ${falhas} falha(s)` : '✅ tudo certo'}`);
    process.exitCode = falhas ? 1 : 0;
  } catch (e) { console.error('❌ erro:', e.message); console.error(log.slice(-700)); process.exitCode = 1; }
  finally { srv.kill('SIGKILL'); try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {} }
})();
