/**
 * UI — "Compre pelo site · desconto" (MDN Presents), jsdom.
 *
 * A) PAINEL: o card só aparece na MDN; atalhos de %, prévia em R$ e o payload
 *    enviado ao salvar. Em outra loja o card fica escondido.
 * B) VITRINE: selo no topo, linha de desconto no carrinho e no checkout e o
 *    total já com o desconto (10% de R$ 200,00 = R$ 180,00).
 *
 * Uso: node tests/ui-desconto-site.js
 */
const fs = require('fs');
const path = require('path');
const { JSDOM, VirtualConsole } = require('jsdom');

const ROOT = path.join(__dirname, '..');
const MENU_MDN = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures/menu-mdn.json'), 'utf8'));

let falhas = 0;
const ok = (cond, msg, extra = '') => {
  console.log(`${cond ? '✅' : '❌'} ${msg}${extra ? ` — ${extra}` : ''}`);
  if (!cond) falhas++;
};
const txt = (n) => (n ? n.textContent.replace(/\s+/g, ' ').trim() : '');

function novaPagina(html, url) {
  const vc = new VirtualConsole();
  vc.on('jsdomError', (e) => {
    if (!/Could not parse CSS|Not implemented/.test(e.message)) console.log('jsdom:', e.message.slice(0, 160));
  });
  const dom = new JSDOM(html, { url, runScripts: 'dangerously', virtualConsole: vc, pretendToBeVisual: true });
  dom.window.matchMedia = () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
  });
  dom.window.navigator.serviceWorker = { register: () => Promise.resolve() };
  return dom.window;
}

const respostaJson = (obj, status = 200) =>
  Promise.resolve({
    ok: status < 400,
    status,
    headers: { get: () => 'application/json' },
    json: async () => JSON.parse(JSON.stringify(obj)),
    text: async () => JSON.stringify(obj),
  });

(async () => {
  /* ============================ A) PAINEL ============================ */
  console.log('\n— PAINEL (MDN Presents) —');
  const enviados = [];
  const adminHtml = fs
    .readFileSync(path.join(ROOT, 'public/admin.html'), 'utf8')
    .replace(/<script[^>]*src="[^"]*"[^>]*><\/script>/g, '');
  const adminJs = fs.readFileSync(path.join(ROOT, 'public/assets/admin.js'), 'utf8');

  let w = novaPagina(adminHtml, 'https://loja.test/l/mdn-presents/admin');
  w.alert = () => {};
  w.fetch = async (url, opts = {}) => {
    const u = String(url);
    const metodo = (opts.method || 'GET').toUpperCase();
    if (/\/api\/admin\/session/.test(u)) return respostaJson({ logged: true, role: 'admin' });
    if (/\/api\/menu/.test(u))
      return respostaJson({ store: { slug: 'mdn-presents', segment: 'catalogo' }, business: { name: 'MDN Presents' }, products: [] });
    if (/\/api\/admin\/settings/.test(u) && metodo === 'PUT') {
      enviados.push(JSON.parse(opts.body || '{}'));
      return respostaJson({ ok: true });
    }
    if (/\/api\/admin\/settings/.test(u))
      return respostaJson({
        store: { slug: 'mdn-presents', name: 'MDN Presents' },
        business: {},
        delivery: {},
        payments: [],
        checkout: { modo: 'todos' },
        compra_site: { ativo: false, desconto_pct: 10 },
        mercadopago: {},
      });
    if (/\/api\/admin\/products/.test(u)) return respostaJson([]);
    if (/\/api\/admin\/orders/.test(u)) return respostaJson([]);
    return respostaJson({ ok: true });
  };
  w.eval(adminJs);
  await new Promise((r) => setTimeout(r, 400));

  const $ = (sel) => w.document.querySelector(sel);
  const ev = (node, tipo) => node.dispatchEvent(new w.Event(tipo, { bubbles: true }));
  const clicar = async (node) => {
    node.dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 60));
  };

  ok(!!$('#panelCompraSite'), 'card "Compre pelo site · desconto" existe no painel');
  ok(!$('#panelCompraSite').hidden, 'card VISÍVEL na MDN Presents');
  ok(!!$('#csAtivo') && !!$('#csPct'), 'tem liga/desliga e campo de %');

  // atalhos
  await clicar($('[data-cs-pct="10"]'));
  ok($('#csPct').value === '10', 'atalho 10% preenche o campo', $('#csPct').value);
  ok($('#csAtivo').checked, 'atalho já liga o desconto');
  const prev = txt($('#csPreview'));
  ok(/Desconto \(10%\).*R\$ 10,00/.test(prev), 'prévia mostra o desconto em R$ (10% de R$ 100)', prev.slice(0, 120));
  ok(/Total R\$ 90,00/.test(prev), 'prévia mostra o total (R$ 90,00)', prev.slice(0, 160));

  await clicar($('[data-cs-pct="5"]'));
  ok(/Desconto \(5%\)/.test(txt($('#csPreview'))), 'trocar para 5% atualiza a prévia');

  await clicar($('[data-cs-pct="15"]'));
  await clicar($('#csSalvar'));
  const salvo = enviados[enviados.length - 1];
  ok(!!salvo && salvo.checkout && salvo.checkout.compra_site, 'enviou checkout.compra_site');
  ok(salvo.checkout.compra_site.ativo === true, 'payload: ativo = true', JSON.stringify(salvo.checkout.compra_site));
  ok(Number(salvo.checkout.compra_site.desconto_pct) === 15, 'payload: 15%', JSON.stringify(salvo.checkout.compra_site));

  $('#csAtivo').checked = false;
  ev($('#csAtivo'), 'change');
  await clicar($('#csSalvar'));
  const salvo2 = enviados[enviados.length - 1];
  ok(salvo2.checkout.compra_site.ativo === false, 'desligar envia ativo = false', JSON.stringify(salvo2.checkout.compra_site));

  /* ---- outra loja: card escondido ---- */
  console.log('\n— PAINEL (outra loja) —');
  const w2 = novaPagina(adminHtml, 'https://loja.test/l/agel-doceria/admin');
  w2.alert = () => {};
  w2.fetch = async (url, opts = {}) => {
    const u = String(url);
    if (/\/api\/admin\/session/.test(u)) return respostaJson({ logged: true, role: 'admin' });
    if (/\/api\/menu/.test(u)) return respostaJson({ store: { slug: 'agel-doceria', segment: 'food' }, business: { name: 'Agel Doceria' }, products: [] });
    if (/\/api\/admin\/settings/.test(u))
      return respostaJson({ store: { slug: 'agel-doceria', name: 'Agel Doceria' }, business: {}, delivery: {}, payments: [], compra_site: { ativo: false, desconto_pct: 0 }, mercadopago: {} });
    if (/\/api\/admin\/(products|orders)/.test(u)) return respostaJson([]);
    return respostaJson({ ok: true });
  };
  w2.eval(adminJs);
  await new Promise((r) => setTimeout(r, 400));
  const painelAgel = w2.document.getElementById('panelCompraSite');
  ok(!!painelAgel && painelAgel.hidden === true, 'Agel: card de desconto ESCONDIDO', painelAgel ? String(painelAgel.hidden) : 'sem card');

  /* ============================ B) VITRINE ============================ */
  console.log('\n— VITRINE (MDN com 10%) —');
  const menuHtml = fs.readFileSync(path.join(ROOT, 'public/index.html'), 'utf8').replace(/<script[^>]+src="\/assets\/menu\.js"[^>]*><\/script>/, '');
  const menuJs = fs.readFileSync(path.join(ROOT, 'public/assets/menu.js'), 'utf8');

  const wm = novaPagina(menuHtml.replace('<html lang="pt-BR">', '<html lang="pt-BR">'), 'https://loja.test/l/mdn-presents');
  wm.IntersectionObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  wm.fetch = async (url) => {
    const u = String(url);
    if (/\/api\/menu/.test(u)) return respostaJson(MENU_MDN);
    return respostaJson({ ok: true });
  };
  wm.eval(menuJs);
  await new Promise((r) => setTimeout(r, 250));

  const chips = txt(wm.document.getElementById('heroChips'));
  ok(/Compre pelo site e ganhe 10% de desconto/.test(chips), 'selo no topo anuncia o desconto', chips.slice(0, 120));

  // adiciona a caixa de 9 (R$ 29,00) direto no carrinho clicando na montagem
  const btn = wm.document.querySelector('[data-montar="203"]');
  ok(!!btn, 'produto de teste aparece no cardápio');
  btn.dispatchEvent(new wm.MouseEvent('click', { bubbles: true }));
  await new Promise((r) => setTimeout(r, 80));
  const chip = wm.document.querySelector('[data-montar-inc="0::Brigadeiro"]');
  chip.dispatchEvent(new wm.MouseEvent('click', { bubbles: true }));
  await new Promise((r) => setTimeout(r, 80));
  wm.document.getElementById('montarAdd').dispatchEvent(new wm.MouseEvent('click', { bubbles: true }));
  await new Promise((r) => setTimeout(r, 120));

  const carrinho = txt(wm.document.getElementById('drawerBody')).replace(/\u00a0/g, ' ');
  ok(/Desconto \(10% comprando pelo site\)/.test(carrinho), 'carrinho mostra a linha de desconto (10%)', carrinho.slice(-220));
  // 29,00 - 10% = 26,10
  ok(/− R\$ 2,90/.test(carrinho), 'desconto de R$ 2,90 em cima de R$ 29,00');
  ok(/Total\s*R\$ 26,10/.test(carrinho), 'total do carrinho R$ 26,10', (carrinho.match(/Total\s*R\$[^A-Z]*/) || [''])[0]);
  ok(/Subtotal\s*R\$ 29,00/.test(carrinho), 'subtotal cheio R$ 29,00 continua visível');

  // vai para o checkout e confere o resumo
  const go = wm.document.querySelector('[data-go-checkout]');
  go.dispatchEvent(new wm.MouseEvent('click', { bubbles: true }));
  await new Promise((r) => setTimeout(r, 150));
  const checkout = txt(wm.document.getElementById('drawerBody')).replace(/\u00a0/g, ' ');
  ok(/Desconto \(10% comprando pelo site\)/.test(checkout), 'checkout mostra a linha de desconto', checkout.slice(-260));
  ok(/R\$ 26,10/.test(checkout), 'checkout com total R$ 26,10');

  console.log(`\n${falhas ? `❌ ${falhas} falha(s)` : '✅ tudo certo'}`);
  process.exit(falhas ? 1 : 0);
})().catch((e) => {
  console.error('❌ erro:', e.message, e.stack && e.stack.split('\n')[1]);
  process.exit(1);
});
