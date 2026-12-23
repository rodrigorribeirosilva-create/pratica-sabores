'use strict';
/**
 * Paulista Marmitas — ocupa o endereço que era da Patroas Lanches
 * (/l/comida-marmitas-lanches-doces). Vale só para esse slug.
 *
 * A troca roda UMA vez por banco (marca em store_settings). Depois disso o que
 * o dono mudar no painel é dele: reiniciar o servidor não desfaz nada.
 *
 * Exceção: se a versão antiga do sistema ligar de novo (rollback), ela apaga os
 * produtos, recria os lanches e devolve o contato da Patroas. Aí isso é reposto.
 */
const SLUG = 'comida-marmitas-lanches-doces';
const MARCA = 'paulista_catalogo_v1';
const COPIA = 'copia_patroas_lanches';

const NEGOCIO = {
  name: 'Paulista Marmitas',
  tagline: 'Comida caseira do interior',
  about:
    'Marmitas e encomendas de tortas, maionese, salpicão e assados. Consulte opções e valores e faça seu pedido pelo WhatsApp.',
  whatsapp: '5548988576850',
  instagram: '',
  email: '',
  address: '',
  cover_url: '',
  logo_url: '/img/paulista-marmitas/logo.png',
  watermark_url: '',
  hero_chamada: '',
  ramo: '',
  tipo: 'cardapio',
  perfil_agenda: '',
  theme_color: '#c4141d',
  accent_color: '#f7dc00',
};

const FOTO = (nome) => `/img/paulista-marmitas/${nome}.jpg`;

/* price_cents 0 = "Valor sob consulta": nenhum preço foi informado. */
const PRODUTOS = [
  { name: 'Marmitas', description: 'Comida caseira do interior. Consulte as opções e os valores pelo WhatsApp.', category: 'Marmitas', image_url: FOTO('marmitas') },
  { name: 'Tortas', description: 'Sob encomenda.', category: 'Encomendas', image_url: FOTO('tortas') },
  { name: 'Maionese', description: 'Sob encomenda.', category: 'Encomendas', image_url: FOTO('maionese') },
  { name: 'Salpicão', description: 'Sob encomenda.', category: 'Encomendas', image_url: FOTO('salpicao') },
  { name: 'Assados', description: 'Sob encomenda.', category: 'Encomendas', image_url: FOTO('assados') },
];

function trocarProdutos(db, lojaId) {
  db.prepare('DELETE FROM products WHERE store_id = ?').run(lojaId);
  const ins = db.prepare(
    `INSERT INTO products (store_id, name, description, price_cents, image_url, category, sort_order)
     VALUES (?, ?, ?, 0, ?, ?, ?)`
  );
  PRODUTOS.forEach((p, i) => ins.run(lojaId, p.name, p.description, p.image_url, p.category, i + 1));
}

function aplicar({ db, getSetting, setSetting }) {
  const loja = db.prepare('SELECT * FROM stores WHERE slug = ?').get(SLUG);
  if (!loja) return false;

  if (getSetting(loja.id, MARCA, null)) {
    const voltouLanche = db
      .prepare("SELECT 1 FROM products WHERE store_id = ? AND name = 'Dog salsicha' AND image_url LIKE '/img/patroas-lanches/%'")
      .get(loja.id);
    if (!voltouLanche) return false;
    db.transaction(() => {
      trocarProdutos(db, loja.id);
      db.prepare('UPDATE stores SET name = ? WHERE id = ?').run(NEGOCIO.name, loja.id);
      const b = getSetting(loja.id, 'business', {});
      if (/patroas/i.test(b.instagram || '')) b.instagram = '';
      if (/patroas/i.test(b.email || '')) b.email = '';
      setSetting(loja.id, 'business', b);
    })();
    console.log(`[db] produtos da Paulista Marmitas repostos (loja ${loja.id})`);
    return true;
  }

  db.transaction(() => {
    // cópia do que havia antes, para poder voltar atrás
    setSetting(loja.id, COPIA, {
      em: new Date().toISOString(),
      nome: loja.name,
      business: getSetting(loja.id, 'business', {}),
      delivery: getSetting(loja.id, 'delivery', {}),
      payments: getSetting(loja.id, 'payments', []),
      produtos: db.prepare('SELECT * FROM products WHERE store_id = ? ORDER BY id').all(loja.id),
    });

    db.prepare('UPDATE stores SET name = ? WHERE id = ?').run(NEGOCIO.name, loja.id);
    setSetting(loja.id, 'business', { ...NEGOCIO });

    // Horários da Patroas saem; os da Paulista não foram informados.
    setSetting(loja.id, 'delivery', {
      ...getSetting(loja.id, 'delivery', {}),
      fee_cents: 0,
      free_above_cents: 0,
      accepting_orders: true,
      periods: [],
      periods_note: 'Não cobramos taxa de entrega em Canasvieiras e Cachoeira do Bom Jesus',
    });

    // Só "aceitamos cartões" foi informado; o dono liga as outras formas no painel.
    setSetting(
      loja.id,
      'payments',
      (getSetting(loja.id, 'payments', []) || []).map((p) => ({ ...p, active: p.id === 'cartao', key: '', pay_url: '' }))
    );

    trocarProdutos(db, loja.id);
    setSetting(loja.id, MARCA, { em: new Date().toISOString() });
  })();

  console.log(`[db] catálogo da Paulista Marmitas aplicado (loja ${loja.id})`);
  return true;
}

/* ---------------------- pedido com valor a combinar ----------------------
 * Item sem preço entra no pedido com a marca `a_combinar`. A entrega só é
 * grátis nos bairros do cartão; nos outros, o 1º item leva `taxa_a_combinar`.
 * As marcas ficam no próprio pedido: pedidos das outras lojas não têm nenhuma
 * e continuam sendo mostrados como sempre. */
const semAcento = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const entregaGratis = (bairro) => /canasvieira|cachoeira/.test(semAcento(bairro));

function marcarPendencias(itens, { fulfillment, neighborhood, taxaCents }) {
  for (const i of itens) if (!i.price_cents) i.a_combinar = true;
  if (fulfillment === 'delivery' && !taxaCents && !entregaGratis(neighborhood)) itens[0].taxa_a_combinar = true;
}

/** Textos dos valores do pedido; devolve null quando não há nada a combinar. */
function valoresACombinar(itens, pedido, brl) {
  const faltaItem = (itens || []).some((i) => i.a_combinar);
  const faltaTaxa = (itens || []).some((i) => i.taxa_a_combinar);
  if (!faltaItem && !faltaTaxa) return null;
  const texto = (cents) => (cents > 0 ? `${brl(cents)} + a combinar` : 'A combinar');
  return {
    subtotal: faltaItem ? texto(pedido.subtotal_cents) : brl(pedido.subtotal_cents),
    entrega: faltaTaxa ? 'A combinar' : '',
    total: texto(pedido.total_cents),
  };
}

module.exports = { SLUG, aplicar, entregaGratis, marcarPendencias, valoresACombinar };
