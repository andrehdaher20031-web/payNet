// Read-only deployment check. No wallet debit or provider order is created.
require('dotenv').config({ quiet: true });
const mongoose = require('mongoose');
const catalog = require('../services/alraghebCatalog.service');
const orders = require('../services/alraghebOrder.service');
const Config = require('../models/AlraghebProductConfig');

async function run() {
  try {
    await mongoose.connect(process.env.MONGO_URI, { serverSelectionTimeoutMS: 15000 });
    const snapshot = await catalog.gameCatalog.getCatalog({ force: true });
    if (snapshot.stale) throw new Error('Games catalog is stale');
    const available = snapshot.products.filter((item) => item.available);
    const visible = await orders.decorateProducts(available, false, snapshot.stale, snapshot.categories);
    const enabled = await Config.find({ productId: { $in: available.map((item) => item.id) }, purchaseEnabled: true })
      .select('productId markupPercent markupFixedSyp').lean();
    const nonzeroMarkup = enabled.filter((item) => Number(item.markupPercent) !== 0 || Number(item.markupFixedSyp) !== 0);
    const result = { catalogProducts: snapshot.products.length, availableProducts: available.length,
      enabledProducts: enabled.length, purchasableProducts: visible.filter((item) => item.purchasable).length,
      nonzeroMarkup: nonzeroMarkup.length };
    console.log(JSON.stringify(result));
    if (result.availableProducts !== result.enabledProducts ||
        result.availableProducts !== result.purchasableProducts || result.nonzeroMarkup) process.exitCode = 1;
  } finally { await mongoose.disconnect(); }
}

run().catch((error) => { console.error(error.code || error.message); process.exitCode = 1; });
