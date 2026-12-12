// Creates and then removes a short-lived quote for the smallest available package.
// Does not invoke /games/order or the provider's newOrder endpoint.
require('dotenv').config({ quiet: true });
const assert = require('node:assert/strict');
const express = require('express');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const User = require('../models/User');
const Quote = require('../models/AlraghebPriceQuote');
const catalog = require('../services/alraghebCatalog.service');
const pricing = require('../services/alraghebPricing.service');

async function run() {
  let server;
  let quoteId;
  try {
    await mongoose.connect(process.env.MONGO_URI, { serverSelectionTimeoutMS: 15000 });
    const admin = await User.findOne({ role: 'admin' }).select('_id').lean();
    assert.ok(admin && process.env.JWT_SECRET);
    const snapshot = await catalog.gameCatalog.getCatalog({ force: true });
    const available = snapshot.products.filter((item) => item.available && item.product_type === 'package' &&
      item.params.length === 1 && item.quantity_rules.defaultQty === 1);
    const ranked = available.map((item) => ({ item,
      total: Number(pricing.calculate(item.provider_price, 1, 1).totalSyp) })).sort((a, b) => a.total - b.total);
    const candidate = ranked[0]?.item;
    assert.ok(candidate, 'No available package for quote test');
    const app = express();
    app.use(express.json());
    app.use('/api/alragheb', require('../routes/alraghebRoutes'));
    server = app.listen(0, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));
    const token = jwt.sign({ id: String(admin._id), role: 'admin' }, process.env.JWT_SECRET, { expiresIn: '5m' });
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/alragheb/games/quote`, {
      method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ product_id: candidate.id, qty: 1, params: { playerId: 'QUOTE-CHECK-NO-ORDER' } }),
    });
    const body = await response.json();
    assert.equal(response.status, 200, `Quote route returned ${response.status}: ${body.code || body.message || ''}`);
    assert.equal(body.data?.service_type, 'games');
    quoteId = body.data.quote_id;
    console.log(JSON.stringify({ passed: true, productId: candidate.id, productName: candidate.name,
      quotedSyp: body.data.total_amount_syp, providerOrderSent: false }));
  } finally {
    if (quoteId) await Quote.deleteOne({ _id: quoteId });
    if (server) await new Promise((resolve) => { server.closeAllConnections(); server.close(resolve); });
    await mongoose.disconnect();
  }
}

run().catch((error) => { console.error(error.message || error.code); process.exitCode = 1; });
