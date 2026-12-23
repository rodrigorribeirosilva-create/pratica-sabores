/**
 * Liga o endereço curto sozinho: o dono digita o nome no painel master e o
 * servidor cadastra o domínio no Render e cria o registro no Cloudflare.
 *
 * Só funciona com as duas chaves nas variáveis de ambiente do Render:
 *   RENDER_API_KEY        chave da conta do Render
 *   CLOUDFLARE_API_TOKEN  token do Cloudflare (Zone:Read e DNS:Edit só no domínio)
 * RENDER_SERVICE_ID o próprio Render preenche. Sem as chaves, o painel continua
 * mostrando o passo a passo manual.
 *
 * O domínio é compartilhado com outra plataforma: um nome que já tem dono NUNCA
 * é tomado daqui, e só apagamos registros que apontam para este serviço.
 */
const endereco = require('./endereco');

const RENDER = 'https://api.render.com/v1';
const CLOUDFLARE = 'https://api.cloudflare.com/client/v4';
const INTERVALO = Number(process.env.ENDERECO_INTERVALO_MS) || 15000;
const LIMITE = Number(process.env.ENDERECO_LIMITE_MS) || 20 * 60 * 1000;

const chaves = () => ({
  render: String(process.env.RENDER_API_KEY || '').trim(),
  servico: String(process.env.RENDER_SERVICE_ID || '').trim(),
  cloudflare: String(process.env.CLOUDFLARE_API_TOKEN || '').trim(),
});
const ativo = () => Object.values(chaves()).every(Boolean);
const daBase = (d) => String(d || '').endsWith(`.${endereco.DOMINIO_BASE}`);

/** storeId → { dominio, etapa: 'ligando' | 'aguardando' | 'erro', erro } */
const tarefas = new Map();
const espera = (ms) => new Promise((r) => setTimeout(r, ms).unref());
const falha = (msg) => Object.assign(new Error(msg), { amigavel: true });

async function chamar(url, chave, metodo = 'GET', corpo) {
  const r = await fetch(url, {
    method: metodo,
    headers: { Authorization: `Bearer ${chave}`, Accept: 'application/json', ...(corpo ? { 'Content-Type': 'application/json' } : {}) },
    body: corpo ? JSON.stringify(corpo) : undefined,
    signal: AbortSignal.timeout(20000),
  });
  return { status: r.status, ok: r.ok, dados: await r.json().catch(() => ({})) };
}
const render = (caminho, metodo, corpo) => {
  const c = chaves();
  return chamar(`${RENDER}/services/${encodeURIComponent(c.servico)}/custom-domains${caminho}`, c.render, metodo, corpo);
};
const cloudflare = (caminho, metodo, corpo) => chamar(`${CLOUDFLARE}${caminho}`, chaves().cloudflare, metodo, corpo);

async function zona() {
  const r = await cloudflare(`/zones?name=${encodeURIComponent(endereco.DOMINIO_BASE)}`);
  const id = r.ok && r.dados.result && r.dados.result[0] && r.dados.result[0].id;
  if (!id) throw falha(`A chave do Cloudflare não tem acesso ao domínio ${endereco.DOMINIO_BASE}. Confira a CLOUDFLARE_API_TOKEN no Render.`);
  return id;
}

/** Registros com esse nome exato (o curinga não aparece aqui). */
async function registros(idZona, dominio) {
  const r = await cloudflare(`/zones/${idZona}/dns_records?name=${encodeURIComponent(dominio)}`);
  if (!r.ok || !Array.isArray(r.dados.result)) throw falha('Não consegui ler os registros do Cloudflare. Tente de novo em instantes.');
  return r.dados.result;
}
const nosso = (reg) => reg.type === 'CNAME' && String(reg.content).toLowerCase().replace(/\.$/, '') === endereco.DESTINO;

async function cadastrarNoRender(dominio) {
  const r = await render('', 'POST', { name: dominio });
  if (r.ok) return;
  // já cadastrado neste mesmo serviço (tentativa anterior): segue
  const existente = await render(`/${encodeURIComponent(dominio)}`);
  if (existente.ok) return;
  if (r.status === 401 || r.status === 403) throw falha('O Render recusou a chave. Confira a RENDER_API_KEY e a permissão dela para domínios.');
  if (r.status === 402) throw falha('O Render pede um cartão cadastrado para incluir mais um domínio.');
  if (r.status === 409) throw falha('Esse endereço já está cadastrado em outro serviço do Render. Escolha outro nome.');
  throw falha('O Render não aceitou esse endereço agora. Tente de novo em instantes.');
}

async function preparar(dominio) {
  const idZona = await zona();
  const lista = await registros(idZona, dominio);
  if (lista.some((x) => !nosso(x) && ['A', 'AAAA', 'CNAME'].includes(x.type))) {
    throw falha('Esse endereço já é usado por outro site seu. Escolha outro nome.');
  }
  const jaExiste = lista.some(nosso);
  if (!jaExiste) await endereco.exigirLivre(dominio, true);
  // Render primeiro: se ele recusar, nada muda no Cloudflare
  await cadastrarNoRender(dominio);
  if (!jaExiste) {
    const r = await cloudflare(`/zones/${idZona}/dns_records`, 'POST', {
      type: 'CNAME', name: dominio, content: endereco.DESTINO, proxied: false, ttl: 1, comment: 'Criado pelo painel master (loja-digital)',
    });
    if (!r.ok) throw falha('O Cloudflare não deixou criar o registro. A chave precisa da permissão DNS › Edit.');
  }
}

async function executar(storeId, tarefa) {
  const valendo = () => tarefas.get(storeId) === tarefa && endereco.ler(storeId).dominio === tarefa.dominio;
  try {
    await preparar(tarefa.dominio);
    if (!valendo()) return;
    tarefa.etapa = 'aguardando';
    const fim = Date.now() + LIMITE;
    for (let volta = 0; Date.now() < fim; volta++) {
      if (volta % 4 === 0) await render(`/${encodeURIComponent(tarefa.dominio)}/verify`, 'POST').catch(() => {});
      await espera(INTERVALO);
      if (!valendo()) return;
      if ((await endereco.conferir(storeId)).ok) {
        tarefas.delete(storeId);
        console.log(`[endereco] ${tarefa.dominio} no ar`);
        return;
      }
    }
    throw falha('O endereço foi criado, mas ainda não abriu. Toque em "Tentar de novo".');
  } catch (err) {
    console.error('[endereco]', tarefa.dominio, err.message);
    tarefa.etapa = 'erro';
    tarefa.erro = err.amigavel ? err.message : 'Não consegui falar com o Render ou o Cloudflare. Toque em "Tentar de novo".';
  }
}

/** Começa em segundo plano; o painel acompanha pela situação. */
function ligar(storeId) {
  const { dominio, ok } = endereco.ler(storeId);
  if (!ativo() || !daBase(dominio) || ok) return;
  const atual = tarefas.get(storeId);
  if (atual && atual.dominio === dominio && atual.etapa !== 'erro') return;
  const tarefa = { dominio, etapa: 'ligando', erro: '' };
  tarefas.set(storeId, tarefa);
  executar(storeId, tarefa);
}

/** Desfaz o endereço antigo quando a loja troca, remove ou é excluída. */
async function desligar(dominio) {
  if (!ativo() || !daBase(dominio)) return;
  try {
    const idZona = await zona();
    for (const reg of (await registros(idZona, dominio)).filter(nosso)) {
      await cloudflare(`/zones/${idZona}/dns_records/${reg.id}`, 'DELETE');
    }
    await render(`/${encodeURIComponent(dominio)}`, 'DELETE');
  } catch (err) {
    console.error('[endereco] ao desligar', dominio, err.message);
  }
}

function situacao(storeId) {
  const t = tarefas.get(storeId);
  const vale = t && t.dominio === endereco.ler(storeId).dominio;
  return { automatico: ativo(), etapa: vale ? t.etapa : '', erro: vale ? t.erro : '' };
}

/** Ao subir: continua o que ficou pela metade (inclusive o que foi salvo antes das chaves). */
function retomar() {
  if (!ativo()) return;
  for (const s of require('./db').listStores()) ligar(s.id);
}

module.exports = { ativo, daBase, ligar, desligar, situacao, retomar };
