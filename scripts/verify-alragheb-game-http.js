// Exercises local authenticated HTTP routes against the last complete provider snapshot.
// Does not create quotes or provider orders.
require('dotenv').config({ quiet: true });
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const express = require('express');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const User = require('../models/User');
const Config = require('../models/AlraghebProductConfig');
const Snapshot = require('../models/AlraghebCatalogSnapshot');
const snapshotStore = require('../services/alraghebCatalogSnapshot.service');
const catalog = require('../services/alraghebCatalog.service');
const pricing = require('../services/alraghebPricing.service');

async function run() {
  let server;
  try {
    await mongoose.connect(process.env.MONGO_URI, { serverSelectionTimeoutMS: 15000 });
    const admin = await User.findOne({ role: 'admin' }).select('_id').lean();
    assert.ok(admin && process.env.JWT_SECRET, 'Admin account and JWT secret are required');
    const saved = await Snapshot.findById(snapshotStore.namespace('games')).lean();
    assert.ok(saved?.products?.length && saved?.categories?.length, 'Complete game snapshot is required');
    const snapshot = { products: saved.products, categories: saved.categories, synced_at: saved.synced_at };
    const configs = await Config.find({ productId: { $in: snapshot.products.map((item) => item.id) } }).lean();
    const configById = new Map(configs.map((item) => [item.productId, item]));
    const visibleIds = new Set(snapshot.products.filter((item) => item.available &&
      configById.get(item.id)?.purchaseEnabled &&
      configById.get(item.id)?.contractHash === pricing.contractHash(item)).map((item) => item.id));
    // Pin the provider snapshot so the route audit is deterministic and does not hit the live rate limit.
    catalog.gameCatalog.getCatalog = async () => snapshot;
    const app = express();
    app.use(express.json());
    app.use('/api/alragheb', require('../routes/alraghebRoutes'));
    app.use('/api/admin/alragheb', require('../routes/alraghebAdminRoutes'));
    app.use('/api/prowave', require('../routes/proWave'));
    app.use('/api/productonline', require('../routes/productOnline'));
    server = app.listen(0, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));
    const base = `http://127.0.0.1:${server.address().port}`;
    const token = jwt.sign({ id: String(admin._id), role: 'admin' }, process.env.JWT_SECRET, { expiresIn: '5m' });
    const headers = { Authorization: `Bearer ${token}` };
    const get = async (path, options = {}) => {
      const response = await fetch(base + path, { headers, ...options });
      const body = await response.json();
      return { status: response.status, body };
    };
    const paths = [
      '/api/alragheb/games/products?limit=100',
      '/api/alragheb/games/content/2?scope=all&limit=100',
      '/api/alragheb/games/products/63',
      '/api/alragheb/games/products/3',
      '/api/alragheb/games/products/969',
      '/api/alragheb/games/orders',
      '/api/admin/alragheb/games/products?limit=100',
      '/api/prowave/direct-topup/catalog',
      '/api/productonline/get-product-online?name=PUBG',
    ];
    const results = [];
    let customerCount;
    for (const path of paths) {
      const response = await get(path);
      results.push({ path, status: response.status, count: response.body.meta?.total ?? null,
        code: response.body.code || null });
      assert.equal(response.status, path.includes('/prowave/') || path.includes('/productonline/') ? 410 : 200, path);
      if (path.includes('/games/products?')) {
        customerCount = response.body.meta.total;
        assert.ok(customerCount > 0);
      }
      if (path.includes('/admin/alragheb/games/products?')) assert.equal(response.body.meta.total, snapshot.products.length);
      if (path.includes('/games/content/2')) assert.equal(response.body.meta.total, customerCount);
      if (path.includes('/games/products/63')) {
        assert.equal(response.body.data.service_type, 'games');
        assert.equal(Object.hasOwn(response.body.data, 'provider_price'), false);
      }
    }
    const retired = await get('/api/prowave/direct-topup/request', { method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' }, body: '{}' });
    assert.equal(retired.status, 410);
    results.push({ path: '/api/prowave/direct-topup/request', status: retired.status, code: retired.body.code });
    const productChecks = [];
    for (const product of snapshot.products) {
      const response = await get(`/api/alragheb/games/products/${product.id}`);
      const expected = visibleIds.has(product.id) ? 200 : 404;
      assert.equal(response.status, expected, `Product ${product.id}`);
      productChecks.push({ id: product.id, categoryId: product.category_id, expected, status: response.status });
    }
    for (const category of snapshot.categories) {
      const response = await get(`/api/alragheb/games/content/${category.id}?scope=all`);
      assert.equal(response.status, 200, `Category ${category.id}`);
    }
    const report = path.resolve(__dirname, '../reports/alragheb-game-http-check-2026-12-12.csv');
    fs.writeFileSync(report, ['id,category_id,expected_http_status,actual_http_status',
      ...productChecks.map((item) => `${item.id},${item.categoryId},${item.expected},${item.status}`)].join('\n'), 'utf8');
    console.log(JSON.stringify({ passed: true, snapshotAt: snapshot.synced_at,
      productLinksChecked: productChecks.length, visible: visibleIds.size,
      hidden: productChecks.length - visibleIds.size, categoryLinksChecked: snapshot.categories.length,
      sampleRoutes: results, report }));
  } finally {
    if (server) await new Promise((resolve) => { server.closeAllConnections(); server.close(resolve); });
    await mongoose.disconnect();
  }
}

run().catch((error) => { console.error(error.message || error.code); process.exitCode = 1; });
