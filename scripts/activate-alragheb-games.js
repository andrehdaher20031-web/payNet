// Product configuration only. This script never creates a provider order.
const pricing = require('../services/alraghebPricing.service');

function activationConfig(product) {
  if (!product.available || !['amount', 'package', 'specificPackage'].includes(product.product_type)) return null;
  const fields = product.params.map((label) => {
    const text = label.trim().toLowerCase();
    if (/zone/.test(text)) return { key: 'zoneId', required: true };
    if (/user\s*id|player\s*id/.test(text)) return { key: 'playerId', required: true };
    return null;
  });
  if (fields.some((field) => !field) || new Set(fields.map((field) => field.key)).size !== fields.length) return null;
  return pricing.validateConfig({ purchaseEnabled: true, billingUnitQty: 1,
    markupPercent: '0', markupFixedSyp: '0', fieldSchema: fields, revision: 0,
    note: 'Owner-requested Alragheb games activation at current provider price with zero markup; field and quantity contract verified from live catalog.' }, product);
}

async function run(apply) {
  require('dotenv').config({ quiet: true });
  const mongoose = require('mongoose');
  const catalog = require('../services/alraghebCatalog.service');
  const Config = require('../models/AlraghebProductConfig');
  const Audit = require('../models/AlraghebConfigAudit');
  const orders = require('../services/alraghebOrder.service');
  try {
    await mongoose.connect(process.env.MONGO_URI, { serverSelectionTimeoutMS: 15000 });
    const snapshot = await catalog.gameCatalog.getCatalog({ force: true });
    if (snapshot.stale) throw Object.assign(new Error(), { code: 'STALE_CATALOG' });
    const proposals = [], review = [];
    for (const product of snapshot.products) {
      if (!product.available) continue;
      try {
        const config = activationConfig(product);
        if (config) proposals.push(config);
        else review.push({ productId: product.id, reason: 'FIELD_CONTRACT_NEEDS_REVIEW' });
      } catch (error) { review.push({ productId: product.id, reason: error.code || 'INVALID_CONFIG' }); }
    }
    let created = 0;
    if (apply) {
      if (!pricing.enabled() || !pricing.moneyReady()) throw Object.assign(new Error(), { code: 'PURCHASE_DISABLED' });
      await orders.checkDatabase();
      await Config.init(); await Audit.init();
      const session = await mongoose.startSession();
      try {
        await session.withTransaction(async () => {
          const existing = new Set((await Config.find({}).select('productId').session(session).lean()).map((row) => row.productId));
          const pending = proposals.filter((row) => !existing.has(row.productId));
          if (!pending.length) return;
          const inserted = await Config.insertMany(pending, { session });
          await Audit.insertMany(inserted.map((row) => ({ productId: row.productId, before: null, after: row.toObject() })), { session });
          created = pending.length;
        });
      } finally { await session.endSession(); }
    }
    const existing = new Set((await Config.find({}).select('productId').lean()).map((row) => row.productId));
    console.log(JSON.stringify({ applied: apply, gameProducts: snapshot.products.length,
      availableProducts: snapshot.products.filter((row) => row.available).length,
      supportedProducts: proposals.length, created, remainingNew: proposals.filter((row) => !existing.has(row.productId)).length,
      review }));
  } finally { await mongoose.disconnect(); }
}

if (require.main === module) {
  const args = process.argv.slice(2);
  if (args.some((arg) => arg !== '--apply') || args.length > 1) {
    console.error('Usage: node scripts/activate-alragheb-games.js [--apply]');
    process.exitCode = 1;
  } else run(args.includes('--apply')).catch((error) => { console.error(error.code || 'ACTIVATION_FAILED'); process.exitCode = 1; });
}

module.exports = { activationConfig };
