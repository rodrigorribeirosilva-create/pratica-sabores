# Compre pelo site com desconto — MDN Presents

Guia rápido do recurso que dá desconto para quem fecha o pedido **pelo site** em vez de
pedir no WhatsApp. Foi feito para a **MDN Presents** e só aparece no painel dela.

---

## 1. Onde fica no painel

Painel → aba **Pagamentos** → card **“Compre pelo site · desconto”**
(logo acima do cartão “Cartão de crédito online (Mercado Pago)”).

O card tem:

- **liga/desliga** — “Aceitar compra pelo site com desconto”;
- **campo de porcentagem** — o desconto que você quer dar (ex.: `10`);
- **atalhos** — `5%`, `10%`, `15%`, `20%` (clique e o campo já preenche);
- **prévia** — mostra na hora como o cliente vê o desconto em cima de R$ 100,00;
- **Salvar desconto**.

> Só a MDN Presents vê esse card. Nas outras lojas ele fica escondido — e mesmo que
> alguém tente mandar a configuração, o servidor ignora.

## 2. Como o cliente vê

Com o desconto ligado (ex.: 10%):

| Onde | O que aparece |
|---|---|
| Topo da loja | selo `✦ Compre pelo site e ganhe 10% de desconto` |
| Carrinho | `Subtotal R$ 200,00` · `Desconto (10% comprando pelo site) − R$ 20,00` · `Total R$ 180,00` |
| Checkout (resumo) | mesma linha de desconto, já abatida do total |
| WhatsApp da loja | `Subtotal: R$ 200,00` / `Desconto (10% comprando pelo site): -R$ 20,00` / `*Total: R$ 180,00*` |

Regras:

- O desconto é **porcentagem sobre o subtotal** dos itens (arredonda para baixo, a favor do cliente).
- **Entrega grátis** continua sendo calculada pelo valor **cheio** do subtotal —
  o desconto não tira o cliente da faixa de frete grátis.
- A **taxa de entrega** não recebe desconto; ela é somada depois.
- **0%** ou desligado = tudo funciona como antes.
- O limite é **90%**.

## 3. O que fica guardado

O pedido guarda o **subtotal cheio** (preço de tabela) e o **total já com desconto** —
assim o histórico não perde a informação de quanto o cliente economizou.
A resposta do pedido também traz `desconto_cents` e `desconto_pct`.

## 3.1. Se o card não aparecer no celular

O painel do celular guardava o código antigo em cache (o service worker servia
`/assets/admin.js` primeiro do cache). Por isso o card foi movido para **dentro do
HTML do painel**, que nunca é cacheado:

- o card funciona **mesmo com o `admin.js` velho** no aparelho;
- o `?v=` dos arquivos agora é **hash do conteúdo** — quando publicamos, o
  navegador baixa a versão nova sozinha;
- o painel **se recarrega uma vez** quando percebe versão nova;
- a página do painel e os JS do painel passaram a vir **sempre da rede** no
  service worker (`ps-shell-v6`).

Se ainda assim no celular dele o card não aparecer: **fechar e abrir o painel**
(ou puxar para atualizar) resolve — o HTML vem novo do servidor.

## 4. Onde está no código

| Arquivo | O que faz |
|---|---|
| `src/routes.public.js` | `configCompraSite()` / `calcularDesconto()`; abate no `POST /api/orders`; expõe `compra_site` no `/api/menu` |
| `src/routes.admin.js` | `GET/PUT /api/admin/settings` — `checkout.compra_site` (mesclado, nunca sobrescreve `modo`); bloqueado fora da MDN |
| `src/helpers.js` | linha de desconto na mensagem do WhatsApp |
| `public/admin.html` | card `#panelCompraSite` + **script inline** (carrega config, prévia em R$, atalhos e salva). Fica no HTML de propósito: imune ao cache do `/assets` |
| `public/sw.js` | `ps-shell-v6`: painel e JS do painel sempre da rede |
| `server.js` | `trocarVersaoDosAssets()` — troca `?v=2` fixo pelo hash do arquivo |
| `public/assets/menu.js` | `state.compraSite`, `descontoDoSite()`, `totals()`, `linhaDescontoHtml()`, selo no topo |

## 5. Testes

```bash
node tests/e2e-desconto-site.js   # servidor: MDN com 10%/15%, 0% desliga, 90% limite,
                                  # salvar pagamentos preserva, outras lojas ignoram
node tests/ui-desconto-site.js    # painel (só MDN vê o card, atalhos, prévia, payload)
                                  # e vitrine (selo, carrinho, checkout com desconto)
```
