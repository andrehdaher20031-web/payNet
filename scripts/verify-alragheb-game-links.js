// Read-only bulk audit. The provider rate-limits individual product requests.
require('dotenv').config({ quiet: true });
const fs = require('node:fs');
const path = require('node:path');
const provider = require('../services/alraghebApi');
const catalog = require('../services/alraghebCatalog.service');

const csv = (value) => `"${String(value ?? '').replaceAll('"', '""')}"`;

async function run() {
  const snapshot = await catalog.gameCatalog.getCatalog({ force: true });
  if (snapshot.stale) throw new Error('STALE_CATALOG');
  const categoryIds = new Set(snapshot.categories.map((item) => item.id));
  const rows = snapshot.products.map((product) => ({ id: product.id, categoryId: product.category_id,
    name: product.name, available: product.available, price: product.provider_price,
    status: categoryIds.has(product.category_id) && product.provider_price !== null ? 'catalog_verified' : 'incomplete',
    url: `${provider.ALRAGHEB_BASE_URL}/client/api/products?products_id=${product.id}` }));
  const failed = rows.filter((row) => row.status !== 'catalog_verified');
  const report = path.resolve(__dirname, '../reports/alragheb-game-link-check-2026-12-12.csv');
  fs.mkdirSync(path.dirname(report), { recursive: true });
  fs.writeFileSync(report, [
    ['id', 'category_id', 'product', 'available', 'provider_price', 'catalog_status', 'individual_api_url'].map(csv).join(','),
    ...rows.map((row) => [row.id, row.categoryId, row.name, row.available, row.price, row.status, row.url].map(csv).join(',')),
  ].join('\n'), 'utf8');
  console.log(JSON.stringify({ categories: snapshot.categories.length, products: rows.length,
    catalogVerified: rows.length - failed.length, failed: failed.map((row) => row.id),
    individualRequests: 0, report }));
  if (failed.length) process.exitCode = 1;
}

run().catch((error) => { console.error(error.code || error.message); process.exitCode = 1; });
