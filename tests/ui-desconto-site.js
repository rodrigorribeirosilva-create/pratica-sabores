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
  console.log('\n— PAINEL MDN (card inline, SEM admin.js = simula cache velho) —');
  const adminHtml = fs.readFileSync(path.join(ROOT, 'public/admin.html'), 'utf8');
  const adminJs = fs.readFileSync(path.join(ROOT, 'public/assets/admin.js'), 'utf8');
  ok(!/renderCompraSite|panelCompraSite/.test(adminJs), 'card NÃO depende do admin.js (imune a cache velho)');
  ok(/panelCompraSite/.test(adminHtml), 'card está no HTML do painel');

  const enviados = [];

  async function abrirPainel(slug, compraSite) {
    // sem <script src>: só o inline do HTML roda
    const html = adminHtml.replace(/<script[^>]*src="[^"]*"[^>]*><\/script>/g, '');
    const w = novaPagina(html, `https://loja.test/l/${slug}/admin`);
    w.scrollTo = () => {};
    w.Intl = Intl;
    w.fetch = async (url, opts = {}) => {
      const u = String(url);
      const metodo = (opts.method || 'GET').toUpperCase();
      if (/\/api\/admin\/settings/.test(u) && metodo === 'PUT') {
        enviados.push(JSON.parse(opts.body || '{}'));
        return respostaJson({ ok: true });
      }
      if (/\/api\/admin\/settings/.test(u))
        return respostaJson({ store: { slug, name: 'MDN Presents' }, compra_site: compraSite });
      return respostaJson({ ok: true });
    };
    await new Promise((r) => setTimeout(r, 350));
    return w;
  }

  let w = await abrirPainel('mdn-presents', { ativo: false, desconto_pct: 10 });
  const $ = (sel) => w.document.querySelector(sel);
  const ev = (node, tipo) => node.dispatchEvent(new w.Event(tipo, { bubbles: true }));
  const clicar = async (node) => {
    node.dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 80));
  };

  ok(!!$('#panelCompraSite'), 'card existe no painel');
  ok(!$('#panelCompraSite').hidden, 'card VISÍVEL na MDN Presents');
  ok(!!$('#csAtivo') && !!$('#csPct'), 'tem liga/desliga e campo de %');

  await clicar($('[data-cs-pct="10"]'));
  ok($('#csPct').value === '10', 'atalho 10% preenche o campo', $('#csPct').value);
  ok($('#csAtivo').checked, 'atalho já liga o desconto');
  const prev = txt($('#csPreview'));
  ok(/Desconto \(10%\).*R\$ 10,00/.test(prev), 'prévia mostra o desconto em R$ (10% de R$ 100)', prev.slice(0, 110));
  ok(/Total R\$ 90,00/.test(prev), 'prévia mostra o total (R$ 90,00)', prev.slice(0, 140));

  await clicar($('[data-cs-pct="5"]'));
  ok(/Desconto \(5%\)/.test(txt($('#csPreview'))), 'trocar para 5% atualiza a prévia');

  await clicar($('[data-cs-pct="15"]'));
  await clicar($('#csSalvar'));
  await new Promise((r) => setTimeout(r, 250));
  const salvo = enviados[enviados.length - 1];
  ok(!!salvo && salvo.checkout && salvo.checkout.compra_site, 'enviou checkout.compra_site');
  ok(salvo.checkout.compra_site.ativo === true, 'payload: ativo = true', JSON.stringify(salvo.checkout.compra_site));
  ok(Number(salvo.checkout.compra_site.desconto_pct) === 15, 'payload: 15%', JSON.stringify(salvo.checkout.compra_site));
  ok(/Salvo: compra pelo site com 15%/.test(txt(w.document.getElementById('toasts'))), 'avisa que salvou');

  $('#csAtivo').checked = false;
  ev($('#csAtivo'), 'change');
  await clicar($('#csSalvar'));
  await new Promise((r) => setTimeout(r, 250));
  ok(enviados[enviados.length - 1].checkout.compra_site.ativo === false, 'desligar envia ativo = false');

  /* ---- quem esconde nas outras lojas é o SERVIDOR (ver e2e-desconto-site) ---- */
  console.log('\n— decisão de mostrar/esconder —');
  ok(!/<div class="panel" id="panelCompraSite" hidden>/.test(adminHtml), 'HTML neutro: o card já nasce visível');
  ok(/store\.slug !== 'mdn-presents'/.test(fs.readFileSync(path.join(ROOT, 'server.js'), 'utf8')), 'servidor esconde o card fora da MDN (sem depender de JS)');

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
  // faixa de economia + frete grátis calculado pelo valor CHEIO (não o descontado)
  ok(/Você está economizando R\$ 2,90 comprando pelo site/.test(carrinho), 'faixa "você está economizando" no carrinho');
  {
    // preço alto: 1 un a R$ 249,90 com 15% e frete grátis acima de R$ 500
    const alto = JSON.parse(JSON.stringify(MENU_MDN));
    alto.products = [{ id: 901, name: 'Perfume caro', description: '', price_cents: 24990, image_url: '', category: 'Perfumes', sort_order: 1, in_stock: 1, opcoes: null }];
    alto.categories = ['Perfumes'];
    alto.delivery = { fee_cents: 0, free_above_cents: 50000, pickup_enabled: true, periods: [], periods_note: '' };
    alto.compra_site = { ativo: true, desconto_pct: 15 };
    const wa = novaPagina(menuHtml, 'https://loja.test/l/mdn-presents');
    wa.IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} };
    wa.fetch = async (u) => (/\/api\/menu/.test(String(u)) ? respostaJson(alto) : respostaJson({ ok: true }));
    wa.localStorage.setItem('ps_cart_v2_mdn-presents', JSON.stringify({ 901: 1 }));
    wa.eval(menuJs);
    await new Promise((r) => setTimeout(r, 400));
    wa.document.getElementById('cartBarBtn').click();
    await new Promise((r) => setTimeout(r, 150));
    const t2 = txt(wa.document.getElementById('drawerBody')).replace(/\u00a0/g, ' ');
    ok(/Desconto \(15% comprando pelo site\)\s*−\s*R\$ 37,49/.test(t2), 'caso do print: desconto de R$ 37,49', (t2.match(/Desconto[^E]*/) || [''])[0]);
    ok(/Total\s*R\$ 212,41/.test(t2), 'caso do print: total R$ 212,41', (t2.match(/Total[^💚]*/) || [''])[0]);
    ok(/Você está economizando R\$ 37,49/.test(t2), 'caso do print: faixa de economia');
    ok(
      /Faltam R\$ 250,10/.test(t2),
      'frete grátis olha o valor CHEIO (R$ 250,10, não R$ 287,59)',
      (t2.match(/Faltam[^.]*\./) || t2.match(/ganhou entrega grátis/) || [''])[0]
    );
  }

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
