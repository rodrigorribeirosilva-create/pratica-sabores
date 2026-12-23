/**
 * Endereço curto de cada loja (ex.: paulistamarmitas.rohelari.com.br).
 *
 * O dono da plataforma digita só o subdomínio no painel master. O endereço
 * antigo (/l/<slug>) continua valendo sempre.
 *
 * Os links só passam a sair com o endereço curto DEPOIS que ele foi conferido
 * (abre mesmo nesta plataforma). O domínio tem um registro curinga que manda
 * qualquer subdomínio sem registro próprio para outro sistema: sem conferir, o
 * cliente receberia o link de outra empresa.
 */
const crypto = require('crypto');
const { getSetting, setSetting, listStores } = require('./db');

const DOMINIO_BASE = (process.env.DOMINIO_BASE || 'rohelari.com.br').trim().toLowerCase();
const DESTINO = 'loja-digital.onrender.com';
/** Endereço da plataforma: é o que sai nos links, mesmo aberta pelo endereço antigo do Render. */
const SITE = 'https://digital.rohelari.com.br';
const CHAVE = 'endereco';
/** Identifica este servidor no /healthz: é assim que a conferência sabe que chegou aqui. */
const INSTANCIA = crypto.randomUUID();
const RESERVADOS = ['www', 'admin', 'master', 'api', 'mail', 'ftp', 'smtp', 'painel', 'digital'];

function limpar(d) {
  return String(d || '')
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/[/?#].*$/, '')
    .replace(/^www\./, '')
    .replace(/\.+$/, '');
}

/** "Paulista Marmitas" → paulistamarmitas.rohelari.com.br · "loja.com.br" → loja.com.br */
function normalizar(texto) {
  const t = limpar(texto);
  if (!t) return '';
  const sufixo = `.${DOMINIO_BASE}`;
  const proprio = t.includes('.') && !t.endsWith(sufixo);
  if (proprio) {
    if (t === DOMINIO_BASE || t.endsWith('.onrender.com') || !/^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/.test(t)) {
      throw new Error('Esse endereço não pode ser usado. Digite só o nome, por exemplo: paulistamarmitas');
    }
    return t;
  }
  const sub = (t.endsWith(sufixo) ? t.slice(0, -sufixo.length) : t)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, '');
  if (!/^[a-z0-9]([a-z0-9-]{0,48}[a-z0-9])?$/.test(sub)) {
    throw new Error('Use só letras, números e hífen. Exemplo: paulistamarmitas');
  }
  if (RESERVADOS.includes(sub)) throw new Error(`"${sub}" é reservado. Escolha outro nome.`);
  return sub + sufixo;
}

function ler(storeId) {
  const e = getSetting(storeId, CHAVE, null);
  if (e) return { dominio: limpar(e.dominio), ok: !!e.ok, conferido_em: e.conferido_em || '' };
  // cadastro antigo, feito direto pela API
  const b = getSetting(storeId, 'business', {}) || {};
  return { dominio: limpar(b.dominio), ok: false, conferido_em: '' };
}

function gravar(storeId, dados) {
  setSetting(storeId, CHAVE, dados);
  if (typeof global.__psLimparCacheDominios === 'function') global.__psLimparCacheDominios();
}

function exigirSemRepeticao(storeId, dominio) {
  if (!dominio) return;
  const outra = listStores().find((s) => Number(s.id) !== Number(storeId) && ler(s.id).dominio === dominio);
  if (outra) throw new Error(`Esse endereço já é da loja ${outra.name}.`);
}

function salvar(storeId, texto) {
  const dominio = normalizar(texto);
  const atual = ler(storeId);
  exigirSemRepeticao(storeId, dominio);
  if (dominio !== atual.dominio || !dominio) gravar(storeId, { dominio, ok: false, conferido_em: '' });
  return ler(storeId);
}

/** Abre o endereço pela internet e vê se quem responde é ESTE servidor. */
async function conferir(storeId) {
  const { dominio } = ler(storeId);
  if (!dominio) return { ...ler(storeId), motivo: 'sem_endereco' };
  let motivo = '';
  try {
    const r = await fetch(`https://${dominio}/healthz?c=${Date.now()}`, {
      redirect: 'manual',
      signal: AbortSignal.timeout(10000),
    });
    const corpo = await r.json().catch(() => ({}));
    if (corpo.instancia !== INSTANCIA) motivo = 'outro_site';
  } catch {
    motivo = 'nao_abre';
  }
  // o endereço pode ter sido trocado enquanto a conferência rodava;
  // só grava quando a situação muda (cada gravação gera um backup na nuvem)
  const agora = ler(storeId);
  if (agora.dominio === dominio && agora.ok !== !motivo) gravar(storeId, { dominio, ok: !motivo, conferido_em: new Date().toISOString() });
  return { ...ler(storeId), motivo };
}

async function identidade(dominio) {
  const r = await fetch(`https://${dominio}/manifest.json?c=${Date.now()}`, { redirect: 'manual', signal: AbortSignal.timeout(10000) });
  const m = r.ok ? await r.json().catch(() => null) : null;
  return m && m.name ? { nome: String(m.name), chave: `${m.name}|${m.start_url || ''}` } : null;
}

/**
 * Não deixa pegar o endereço de um cliente da outra plataforma. Lá, um nome
 * livre responde com a identificação genérica; um nome usado, com a da empresa.
 * `estrito`: na dúvida, recusa (é o caso quando o DNS vai mudar sozinho).
 */
async function exigirLivre(dominio, estrito) {
  let alvo = null;
  let livre = null;
  try {
    const saude = await fetch(`https://${dominio}/healthz?c=${Date.now()}`, { redirect: 'manual', signal: AbortSignal.timeout(10000) });
    if (((await saude.json().catch(() => ({}))) || {}).instancia) return; // já é daqui
    const sorteado = `livre-${crypto.randomBytes(5).toString('hex')}.${DOMINIO_BASE}`;
    [alvo, livre] = await Promise.all([identidade(dominio), identidade(sorteado)]);
  } catch {
    /* sem resposta: trata abaixo */
  }
  if (alvo && livre && alvo.chave === livre.chave) return;
  if (alvo && livre) throw Object.assign(new Error(`Esse endereço já é usado por ${alvo.nome}. Escolha outro nome.`), { amigavel: true });
  if (estrito) throw Object.assign(new Error('Não consegui confirmar se esse nome está livre. Tente de novo em instantes.'), { amigavel: true });
}

/** Início dos links que vão para o cliente (sem barra no fim). */
function base(req) {
  if (process.env.PUBLIC_URL) return process.env.PUBLIC_URL.replace(/\/$/, '');
  return req.hostname === DESTINO ? SITE : `${req.protocol}://${req.get('host')}`;
}

/** Origem dos links da loja: "https://endereço-curto" se já conferido; senão, a informada. */
function origem(storeId, padrao) {
  const e = ler(storeId);
  return e.dominio && e.ok ? `https://${e.dominio}` : padrao;
}

/** Link da loja, sem barra no fim. */
function linkLoja(store, padrao) {
  const e = ler(store.id);
  return e.dominio && e.ok ? `https://${e.dominio}` : `${padrao}/l/${store.slug}`;
}

function linkPorSlug(slug, padrao) {
  const st = listStores().find((s) => s.slug === slug);
  return st ? linkLoja(st, padrao) : `${padrao}/l/${slug}`;
}

module.exports = { DOMINIO_BASE, DESTINO, SITE, base, INSTANCIA, normalizar, ler, salvar, conferir, exigirLivre, exigirSemRepeticao, origem, linkLoja, linkPorSlug };
