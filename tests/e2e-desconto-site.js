/**
 * COMPRE PELO SITE + DESCONTO — MDN Presents (e garantia de que as outras lojas não mudam).
 *
 * Cobre:
 *   1. MDN liga "compra pelo site" com 10% → pedido abate 10% do subtotal
 *      (no total, na resposta do pedido e na mensagem do WhatsApp);
 *   2. % é salva e arredondada; 0% desliga; >90 é limitado a 90;
 *   3. salvar as formas de pagamento NÃO apaga a config (o PUT /settings
 *      antes sobrescrevia o objeto checkout inteiro);
 *   4. outra loja (Agel) pede compra_site e o servidor IGNORA:
 *      fica desligado, nada de desconto e o /settings devolve zerado;
 *   5. /api/menu expõe compra_site só para a MDN.
 *
 * Uso: node tests/e2e-desconto-site.js
 */
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const PORTA = process.env.PORTA_TESTE_DESC || '3993';
const BASE = `http://127.0.0.1:${PORTA}`;
const MASTER = 'master123';

let falhas = 0;
const ok = (cond, msg, extra = '') => {
  console.log(`${cond ? '✅' : '❌'} ${msg}${extra ? ` — ${extra}` : ''}`);
  if (!cond) falhas++;
};

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'desconto-'));
const env = {
  ...process.env,
  PORT: PORTA,
  DATA_DIR: tmp,
  DB_FILE: path.join(tmp, 'menu.db'),
  NODE_ENV: 'test',
  MASTER_PASSWORD: MASTER,
};

function cliente() {
  let cookie = '';
  const chamar = async (url, opts = {}) => {
    const res = await fetch(BASE + url, {
      ...opts,
      headers: {
        ...(opts.body ? { 'Content-Type': 'application/json' } : {}),
        ...(cookie ? { Cookie: cookie } : {}),
      },
    });
    for (const c of res.headers.getSetCookie ? res.headers.getSetCookie() : []) {
      const par = c.split(';')[0];
      const nome = par.split('=')[0];
      cookie = cookie
        .split('; ')
        .filter((x) => x && !x.startsWith(nome + '='))
        .concat(par)
        .join('; ');
    }
    const texto = await res.text();
    let json = null;
    try {
      json = JSON.parse(texto);
    } catch {}
    return { status: res.status, json, texto };
  };
  return chamar;
}

async function criarLoja(master, nome, slug, senha) {
  let r = await master('/api/master/stores', {
    method: 'POST',
    body: JSON.stringify({
      name: nome,
      slug,
      password: senha,
      whatsapp: '5548999999999',
      segment: 'catalogo',
      withSeedProducts: false,
    }),
  });
  return r;
}

async function produto(loja, dados) {
  const r = await loja(`/l/${dados.slug}/api/admin/products`, {
    method: 'POST',
    body: JSON.stringify({
      name: dados.nome,
      price_cents: dados.preco,
      category: 'Perfumes',
      active: true,
      in_stock: true,
    }),
  });
  return r.json;
}

(async () => {
  const srv = spawn(process.execPath, ['-r', path.join(ROOT, 'tests/_registrar-shim.js'), 'server.js'], {
    cwd: ROOT,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  srv.stdout.on('data', (d) => (log += d));
  srv.stderr.on('data', (d) => (log += d));

  try {
    let subiu = false;
    for (let i = 0; i < 70 && !subiu; i++) {
      try {
        const r = await fetch(`${BASE}/healthz`);
        if (r.status < 500) subiu = true;
      } catch {}
      if (!subiu) await new Promise((r) => setTimeout(r, 400));
    }
    if (!subiu) throw new Error('servidor não subiu: ' + log.slice(-1200));
    console.log(`servidor de teste em ${BASE} (banco ${tmp})\n`);

    const master = cliente();
    ok((await master('/api/master/login', { method: 'POST', body: JSON.stringify({ password: MASTER }) })).status < 400, 'login master');

    // ---------- MDN ----------
    console.log('\n— MDN PRESENTS —');
    let r = await criarLoja(master, 'MDN Presents', 'mdn-presents', 'mdn2026');
    ok(r.status < 400, 'loja MDN criada', `HTTP ${r.status} ${r.texto.slice(0, 100)}`);
    const mdn = cliente();
    ok((await mdn('/l/mdn-presents/api/admin/login', { method: 'POST', body: JSON.stringify({ password: 'mdn2026' }) })).status < 400, 'login da MDN');

    const perf = await produto(mdn, { slug: 'mdn-presents', nome: 'Perfume Essence 100ml', preco: 200 });
    ok(!!perf && perf.id, 'produto de R$ 200,00 criado', perf && String(perf.price_cents));

    // antes de ligar: menu mostra desligado
    let menu = await (await fetch(`${BASE}/l/mdn-presents/api/menu`)).json();
    ok(menu.compra_site && menu.compra_site.ativo === false, '/api/menu: compra_site desligado no começo', JSON.stringify(menu.compra_site));

    // liga 10%
    r = await mdn('/l/mdn-presents/api/admin/settings', {
      method: 'PUT',
      body: JSON.stringify({ checkout: { compra_site: { ativo: true, desconto_pct: 10 } } }),
    });
    ok(r.status < 400, 'salvou compra pelo site com 10%', `HTTP ${r.status} ${r.texto.slice(0, 120)}`);

    let cfg = await (await mdn('/l/mdn-presents/api/admin/settings')).json;
    ok(cfg.compra_site && cfg.compra_site.ativo === true && cfg.compra_site.desconto_pct === 10, 'GET /settings devolve ativo + 10%', JSON.stringify(cfg.compra_site));

    menu = await (await fetch(`${BASE}/l/mdn-presents/api/menu`)).json();
    ok(menu.compra_site.ativo === true && menu.compra_site.desconto_pct === 10, '/api/menu: ligado com 10%', JSON.stringify(menu.compra_site));

    // pedido de 1 x R$ 200,00 → desconto 10% = R$ 20,00
    const pedir = async (lojaSlug, itemId, qtd = 1) =>
      fetch(`${BASE}/l/${lojaSlug}/api/orders`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          customer_name: 'Cliente Teste',
          phone: '48999999999',
          fulfillment: 'pickup',
          payment_method: 'Pix',
          items: [{ id: itemId, qty: qtd }],
        }),
      });

    let resp = await pedir('mdn-presents', perf.id, 1);
    let corpo = await resp.json().catch(() => ({}));
    ok(resp.status < 400, 'pedido feito', `HTTP ${resp.status} ${JSON.stringify(corpo).slice(0, 160)}`);
    const o = corpo.order || {};
    ok(Number(o.subtotal_cents) === 20000, 'subtotal cheio R$ 200,00 na resposta', String(o.subtotal_cents));
    ok(Number(o.desconto_cents) === 2000, 'desconto de 10% = R$ 20,00', String(o.desconto_cents));
    ok(Number(o.desconto_pct) === 10, 'porcentagem devolvida (10)', String(o.desconto_pct));
    ok(Number(o.total_cents) === 18000, 'total R$ 180,00', String(o.total_cents));
    const msg = decodeURIComponent((corpo.whatsapp_url || '').split('text=')[1] || '');
    ok(/Desconto \(10% comprando pelo site\).*20,00/.test(msg.replace(/\s+/g, ' ')), 'mensagem do WhatsApp avisa o desconto', (msg.replace(/\u00a0/g, ' ').match(/Desconto[^\n]*/) || [''])[0]);
    const msgNorm = msg.replace(/\u00a0/g, ' ');
    ok(/\*Total: R\$ 180,00\*/.test(msgNorm), 'mensagem com total R$ 180,00', (msgNorm.match(/Total:[^\n]*/) || [''])[0]);

    // pedido salvo no painel tem o valor com desconto
    const lista = await (await mdn('/l/mdn-presents/api/admin/orders')).json;
    const salvo = (Array.isArray(lista) ? lista : []).find((x) => x.code === o.code) || {};
    ok(Number(salvo.total_cents) === 18000, 'pedido salvo no painel com R$ 180,00', String(salvo.total_cents));
    ok(Number(salvo.subtotal_cents) === 20000, 'subtotal salvo cheio (histórico de preço)', String(salvo.subtotal_cents));

    // arredondamento: 15% de R$ 200,00 = R$ 30,00
    await mdn('/l/mdn-presents/api/admin/settings', { method: 'PUT', body: JSON.stringify({ checkout: { compra_site: { ativo: true, desconto_pct: 15 } } }) });
    resp = await pedir('mdn-presents', perf.id, 1);
    corpo = await resp.json().catch(() => ({}));
    ok(Number(corpo.order.desconto_cents) === 3000 && Number(corpo.order.total_cents) === 17000, '15% → R$ 30,00 de desconto / total R$ 170,00', `${corpo.order.desconto_cents}/${corpo.order.total_cents}`);

    // frete grátis continua olhando o valor CHEIO do subtotal
    await mdn('/l/mdn-presents/api/admin/settings', {
      method: 'PUT',
      body: JSON.stringify({
        checkout: { compra_site: { ativo: true, desconto_pct: 10 } },
        delivery: { fee_cents: 15, free_above_cents: 200, periods: [{ label: 'Hoje, 18h às 20h' }] },
      }),
    });
    resp = await fetch(`${BASE}/l/mdn-presents/api/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        customer_name: 'Cliente Teste',
        phone: '48999999999',
        fulfillment: 'delivery',
        address: 'Rua das Flores, 10',
        neighborhood: 'Centro',
        period: 'Hoje, 18h às 20h',
        payment_method: 'Pix',
        items: [{ id: perf.id, qty: 1 }],
      }),
    });
    corpo = await resp.json().catch(() => ({}));
    ok(Number(corpo.order.fee_cents) === 0, 'entrega grátis mantida (subtotal cheio R$ 200 ≥ R$ 200)', JSON.stringify(corpo.order && corpo.order.fee_cents));
    ok(Number(corpo.order.total_cents) === 18000, 'total R$ 180,00 com desconto e frete grátis', String(corpo.order.total_cents));

    // salvar pagamentos NÃO pode apagar a config
    const cfgAntes = (await (await mdn('/l/mdn-presents/api/admin/settings')).json).compra_site;
    await mdn('/l/mdn-presents/api/admin/settings', {
      method: 'PUT',
      body: JSON.stringify({ payments: [{ id: 'pix', label: 'Pix', active: true, instructions: 'Chave teste' }] }),
    });
    const cfgDepois = (await (await mdn('/l/mdn-presents/api/admin/settings')).json).compra_site;
    ok(cfgDepois.ativo === cfgAntes.ativo && cfgDepois.desconto_pct === cfgAntes.desconto_pct, 'salvar pagamentos preserva o desconto', JSON.stringify(cfgDepois));

    // limites
    await mdn('/l/mdn-presents/api/admin/settings', { method: 'PUT', body: JSON.stringify({ checkout: { compra_site: { ativo: true, desconto_pct: 500 } } }) });
    cfg = await (await mdn('/l/mdn-presents/api/admin/settings')).json;
    ok(cfg.compra_site.desconto_pct === 90, 'porcentagem limitada a 90%', String(cfg.compra_site.desconto_pct));

    await mdn('/l/mdn-presents/api/admin/settings', { method: 'PUT', body: JSON.stringify({ checkout: { compra_site: { ativo: true, desconto_pct: 0 } } }) });
    cfg = await (await mdn('/l/mdn-presents/api/admin/settings')).json;
    ok(cfg.compra_site.ativo === false, '0% desliga o desconto', JSON.stringify(cfg.compra_site));

    // desligado: pedido volta ao preço cheio
    resp = await pedir('mdn-presents', perf.id, 1);
    corpo = await resp.json().catch(() => ({}));
    ok(Number(corpo.order.total_cents) === 20000 && Number(corpo.order.desconto_cents) === 0, 'desligado: total cheio R$ 200,00', `${corpo.order.total_cents}/${corpo.order.desconto_cents}`);

    // card visível no HTML do painel da MDN (sem depender de JS/sessão)
    const htmlMdn = await (await fetch(`${BASE}/l/mdn-presents/admin`)).text();
    ok(
      /<div class="panel" id="panelCompraSite">/.test(htmlMdn),
      'painel da MDN já vem com o card VISÍVEL no HTML (sem JS)',
      (htmlMdn.match(/<div class="panel" id="panelCompraSite"[^>]*>/) || [''])[0]
    );

    // ---------- OUTRA LOJA ----------
    console.log('\n— OUTRA LOJA (Agel Doceria) —');
    r = await criarLoja(master, 'Agel Doceria', 'agel-doceria', 'agel2026');
    ok(r.status < 400, 'loja Agel criada', `HTTP ${r.status}`);
    const agel = cliente();
    await agel('/l/agel-doceria/api/admin/login', { method: 'POST', body: JSON.stringify({ password: 'agel2026' }) });

    // tenta ligar 50% — deve ser ignorado
    r = await agel('/l/agel-doceria/api/admin/settings', {
      method: 'PUT',
      body: JSON.stringify({ checkout: { compra_site: { ativo: true, desconto_pct: 50 } } }),
    });
    ok(r.status < 400, 'pedido de config aceito (sem erro)', `HTTP ${r.status}`);
    const cfgAgel = await (await agel('/l/agel-doceria/api/admin/settings')).json;
    ok(cfgAgel.compra_site && cfgAgel.compra_site.ativo === false && cfgAgel.compra_site.desconto_pct === 0, 'Agel: compra pelo site continua DESLIGADO', JSON.stringify(cfgAgel.compra_site));

    let menuAgel = await (await fetch(`${BASE}/l/agel-doceria/api/menu`)).json();
    ok(menuAgel.compra_site && menuAgel.compra_site.ativo === false, 'Agel: /api/menu sem desconto', JSON.stringify(menuAgel.compra_site));

    const htmlAgel = await (await fetch(`${BASE}/l/agel-doceria/admin`)).text();
    ok(
      /<div class="panel" id="panelCompraSite" hidden>/.test(htmlAgel),
      'painel da Agel vem com o card ESCONDIDO pelo servidor',
      (htmlAgel.match(/<div class="panel" id="panelCompraSite"[^>]*>/) || [''])[0]
    );

    const prodAgel = await produto(agel, { slug: 'agel-doceria', nome: 'Caixa de docinhos', preco: 50 });
    resp = await pedir('agel-doceria', prodAgel.id, 1);
    corpo = await resp.json().catch(() => ({}));
    ok(Number(corpo.order.total_cents) === 5000, 'Agel: total cheio R$ 50,00 (sem desconto)', String(corpo.order.total_cents));
    ok(Number(corpo.order.desconto_cents) === 0, 'Agel: nenhum desconto aplicado', String(corpo.order.desconto_cents));

    console.log(`\n${falhas ? `❌ ${falhas} falha(s)` : '✅ tudo certo'}`);
    process.exitCode = falhas ? 1 : 0;
  } catch (e) {
    console.error('❌ erro no teste:', e.message);
    console.error(log.slice(-1500));
    process.exitCode = 1;
  } finally {
    srv.kill('SIGKILL');
    try {
      fs.rmSync(tmp, { recursive: true, force: true });
    } catch {}
  }
})();
