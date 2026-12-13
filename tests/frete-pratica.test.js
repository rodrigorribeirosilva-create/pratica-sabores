'use strict';
// Integração local: node -r ./tests/_registrar-shim.js tests/frete-pratica.test.js
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'frete-pratica-'));
process.env.DATA_DIR = dir;
process.env.UPLOAD_DIR = path.join(dir, 'uploads');
process.env.ADMIN_PASSWORD = 'teste-local';
const express = require('express');
const db = require('../src/db');
const outra = db.createStore({ name: 'Outra loja', slug: 'outra-loja', password: 'teste-local' });
const app = express();
app.use(express.json());
app.use('/:slug', (req, res, next) => { req.store = db.getStoreBySlug(req.params.slug); next(); }, require('../src/routes.admin'));
app.use('/public/:slug', (req, res, next) => { req.store = db.getStoreBySlug(req.params.slug); next(); }, require('../src/routes.public'));
const server = app.listen(0, '127.0.0.1', async () => {
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    async function login(slug) {
      const r = await fetch(`${base}/${slug}/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: 'teste-local' }) });
      assert.equal(r.status, 200);
      return r.headers.get('set-cookie').split(';')[0];
    }
    const cookie = await login('pratica-sabores');
    const otherCookie = await login('outra-loja');
    async function request(slug, session, method, body) {
      const r = await fetch(`${base}/${slug}/settings`, { method, headers: { cookie: session, 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
      assert.equal(r.status, 200, await r.clone().text());
      return r.json();
    }
    const otherBefore = db.getSetting(outra.id, 'delivery', {});
    for (const [input, cents] of [['10', 1000], ['100', 10000], ['15', 1500], ['15,50', 1550], ['0', 0], ['1.500,25', 150025]]) {
      await request('pratica-sabores', cookie, 'PUT', { delivery: { fee_cents: input, free_above_cents: '100', pickup_enabled: false, accepting_orders: true, periods: [{ id: 't', label: 'Tarde', active: true }], periods_note: 'Teste' } });
      let delivery = (await request('pratica-sabores', cookie, 'GET')).delivery;
      assert.equal(delivery.fee_cents, cents, input);
      const menu = await (await fetch(`${base}/public/pratica-sabores/menu`)).json();
      assert.equal(menu.delivery.fee_cents, cents);
      assert.equal((delivery.fee_cents / 100).toFixed(2).replace('.', ','), (cents / 100).toFixed(2).replace('.', ','));
      // Mesmo payload reenviado pelo botão abrir/fechar pedidos.
      for (const accepting of [false, true, false]) {
        await request('pratica-sabores', cookie, 'PUT', { delivery: { ...delivery, accepting_orders: accepting } });
        delivery = (await request('pratica-sabores', cookie, 'GET')).delivery;
        assert.equal(delivery.fee_cents, cents);
        assert.equal(delivery.free_above_cents, 10000);
        assert.equal(delivery.periods[0].label, 'Tarde');
        assert.equal(delivery.pickup_enabled, false);
      }
      await request('pratica-sabores', cookie, 'PUT', { delivery: { accepting_orders: true } });
      delivery = (await request('pratica-sabores', cookie, 'GET')).delivery;
      assert.equal(delivery.fee_cents, cents);
      assert.equal(delivery.free_above_cents, 10000);
      assert.equal(delivery.periods_note, 'Teste');
    }
    assert.deepEqual((await request('outra-loja', otherCookie, 'GET')).delivery, otherBefore);
    console.log('Frete: valores, alternância de pedidos, preservação e isolamento OK');
  } catch (err) { console.error(err); process.exitCode = 1; }
  finally { server.close(); db.db._raw?.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});
