const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const jwt = require('jsonwebtoken');
const User = require('../models/User');
const Config = require('../models/AlraghebProductConfig');
const catalog = require('../services/alraghebCatalog.service');
const orders = require('../services/alraghebOrder.service');
const pricing = require('../services/alraghebPricing.service');
const operations = require('../services/providerOperations.service');

test('game routes show only configured available Alragheb offers and enforce cardPlay', async (t) => {
  process.env.JWT_SECRET = 'alragheb-game-routes-test-secret';
  process.env.ALRAGHEB_PURCHASE_ENABLED = 'true';
  process.env.ALRAGHEB_ROUNDING_POLICY = 'syp_2dp';
  delete process.env.ALRAGHEB_CATALOG_ENABLED;
  const userId = '507f1f77bcf86cd799439011';
  const disabledId = '507f1f77bcf86cd799439012';
  const adminId = '507f1f77bcf86cd799439013';
  const products = [63, 65, 66, 67].map((id) => catalog.normalizeProduct({
    id, parent_id: 30, name: `PUBG ${id} UC`, product_type: 'package',
    available: id !== 66, params: ['Player ID'], qty_values: null,
    price: '200', base_price: '200',
  }, 30));
  const configs = [63, 65, 66].map((id) => ({ productId: id, purchaseEnabled: id !== 65,
    contractHash: pricing.contractHash(products.find((item) => item.id === id)),
    billingUnitQty: 1, markupPercent: '0', markupFixedSyp: '0',
    fieldSchema: [{ key: 'playerId', label: 'Player ID', required: true }] }));
  t.mock.method(User, 'findById', (id) => ({ select: () => ({ lean: async () => ({
    _id: id, role: String(id) === adminId ? 'admin' : 'user',
    card: { cardPlay: String(id) !== disabledId },
  }) }) }));
  t.mock.method(Config, 'find', (query) => ({ lean: async () => configs.filter((item) =>
    (query.purchaseEnabled === undefined || item.purchaseEnabled === query.purchaseEnabled) &&
    (!query.productId?.$in || query.productId.$in.includes(item.productId))) }));
  t.mock.method(catalog.gameCatalog, 'getCatalog', async () => ({
    synced_at: new Date().toISOString(), products,
    categories: [{ id: 2, parent_id: 0, name: 'Games' },
      { id: 3, parent_id: 2, name: 'PUBG GLOBAL' },
      { id: 30, parent_id: 3, name: 'PUBG ROBOT' }],
  }));
  t.mock.method(orders, 'decorateProducts', async (items, admin, stale) => items.map((item) => ({
    ...catalog.serializeProduct(item, admin),
    ...pricing.decorate(item, configs.find((config) => config.productId === item.id), stale),
  })));
  t.mock.method(operations, 'getSettings', async () => ({ purchaseEnabled: true }));
  const app = express();
  app.use('/api/alragheb', require('../routes/alraghebRoutes'));
  app.use('/api/admin/alragheb', require('../routes/alraghebAdminRoutes'));
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  t.after(() => new Promise((resolve) => { server.closeAllConnections(); server.close(resolve); }));
  const base = `http://127.0.0.1:${server.address().port}`;
  const get = (path, id) => fetch(base + path, { headers: id ? {
    Authorization: `Bearer ${jwt.sign({ id, role: id === adminId ? 'admin' : 'user' }, process.env.JWT_SECRET)}`,
  } : {} });

  assert.equal((await get('/api/alragheb/games/products')).status, 401);
  assert.equal((await get('/api/alragheb/games/products', disabledId)).status, 403);
  assert.equal((await get('/api/admin/alragheb/games/products', userId)).status, 403);
  const listing = await (await get('/api/alragheb/games/products', userId)).json();
  assert.deepEqual(listing.data.map((item) => item.id), [63]);
  assert.equal(listing.data[0].game, 'PUBG GLOBAL');
  assert.equal(listing.data[0].pricing_preview.total_amount_syp, '200.00');
  assert.equal(Object.hasOwn(listing.data[0], 'provider_price'), false);
  assert.equal((await (await get('/api/alragheb/games/content/2?scope=all', userId)).json()).meta.total, 1);
  assert.equal((await get('/api/alragheb/games/products/65', userId)).status, 404);
  assert.equal((await (await get('/api/admin/alragheb/games/products', adminId)).json()).meta.total, 4);
});
