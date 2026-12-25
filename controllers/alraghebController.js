const provider = require('../services/alraghebApi');
const catalog = require('../services/alraghebCatalog.service');
const orders = require('../services/alraghebOrder.service');
const pricing = require('../services/alraghebPricing.service');
const operations = require('../services/providerOperations.service');

const decorateResult = async (snapshot, result, admin = false) => {
  const list = Array.isArray(result.data) ? result.data : result.data.products;
  const ids = new Set(list.map((p) => p.id));
  const decorated = await orders.decorateProducts(snapshot.products.filter((p) => ids.has(p.id)), admin, snapshot.stale, snapshot.categories);
  const values = list.map((p) => decorated.find((item) => item.id === p.id));
  if (Array.isArray(result.data)) result.data = values; else result.data.products = values;
  result.meta.purchase_enabled = pricing.enabled() && pricing.moneyReady() && (await operations.getSettings('alragheb')).purchaseEnabled;
  result.meta.currency = 'SYP';
  result.meta.rounding_policy = pricing.ROUNDING_POLICY;
  return result;
};

const sendError = (res, error) => res.status(error.status || 502).json({
  success: false,
  source: 'alragheb',
  code: error.status ? error.code : 'ALRAGHEB_UNAVAILABLE',
  message: error.status ? error.message : 'تعذر تحميل تطبيقات الدردشة، يرجى المحاولة لاحقًا',
});

const handler = (action) => async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  if (!provider.isCatalogEnabled()) {
    return sendError(res, provider.alraghebError('ALRAGHEB_DISABLED', 'خدمة تطبيقات الدردشة متوقفة مؤقتًا', 503));
  }
  try {
    return res.json({ success: true, source: 'alragheb', ...await action(req) });
  } catch (error) {
    return sendError(res, error);
  }
};

exports.getProfile = handler(async () => {
  const data = await provider.getProfile();
  if (!Object.hasOwn(data, 'balance')) throw provider.alraghebError('ALRAGHEB_INVALID_RESPONSE', 'تعذر قراءة بيانات حساب المزوّد');
  return { data: { balance: data.balance, email: data.email || '', currency: 'SYP' } };
});

exports.getProducts = handler(async (req) => {
  catalog.parseQuery(req.query);
  const snapshot = await catalog.getCatalog({ background: true });
  return decorateResult(snapshot, catalog.selectProducts(snapshot, req.query));
});

exports.getContent = handler(async (req) => {
  const id = catalog.integer(req.params.categoryId);
  if (!id) throw provider.alraghebError('INVALID_CATEGORY', 'معرّف التصنيف غير صالح', 400);
  catalog.parseQuery(req.query);
  const snapshot = await catalog.getCatalog({ background: true });
  return decorateResult(snapshot, catalog.selectContent(snapshot, id, req.query));
});

exports.getProduct = handler(async (req) => {
  const id = catalog.integer(req.params.productId);
  if (!id) throw provider.alraghebError('INVALID_PRODUCT', 'معرّف المنتج غير صالح', 400);
  const snapshot = await catalog.getCatalog({ background: true });
  const product = snapshot.products.find((item) => item.id === id);
  if (!product) throw provider.alraghebError('PRODUCT_NOT_FOUND', 'المنتج غير موجود ضمن تطبيقات الدردشة', 404);
  return {
    data: (await orders.decorateProducts([product], false, snapshot.stale))[0],
    meta: { synced_at: snapshot.synced_at, stale: Boolean(snapshot.stale), refreshing: Boolean(snapshot.refreshing), purchase_enabled: pricing.enabled() && pricing.moneyReady() && (await operations.getSettings('alragheb')).purchaseEnabled },
  };
});

exports.getAdminProducts = handler(async (req) => {
  catalog.parseQuery(req.query);
  const snapshot = await catalog.getCatalog({ background: true });
  const result = catalog.selectProducts(snapshot, req.query, { admin: true });
  result.meta.categories = snapshot.categories.map((category) => catalog.categorySummary(snapshot, category));
  return decorateResult(snapshot, result, true);
});

let nextRefreshAt = 0;
exports.refreshCatalog = handler(async () => {
  if (Date.now() < nextRefreshAt) {
    throw provider.alraghebError('REFRESH_COOLDOWN', 'يمكن تحديث الكتالوج مرة كل 30 ثانية', 429);
  }
  nextRefreshAt = Date.now() + 30000;
  const snapshot = await catalog.getCatalog({ force: true });
  return { data: { total: snapshot.products.length, synced_at: snapshot.synced_at } };
});

// Financial/history routes remain available when catalog browsing is disabled.
const purchaseHandler = (action) => async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  try {
    const result = await action(req);
    res.status(['pending', 'unknown', 'manual_review'].includes(result.data?.status) ? 202 : 200).json({ success: true, source: 'alragheb', ...result });
  } catch (error) { sendError(res, error); }
};
exports.quote = purchaseHandler(async (req) => ({ data: await orders.createQuote(req.user.id, req.body || {}) }));
exports.order = purchaseHandler(async (req) => ({ data: await orders.submit(req.user.id, req.body || {}) }));
exports.orderList = purchaseHandler((req) => orders.listOrders(req.user.id, req.query));
exports.orderDetail = purchaseHandler(async (req) => ({ data: await orders.getOrder(req.user.id, req.params.id) }));
exports.saveConfig = purchaseHandler(async (req) => ({ data: await orders.saveConfig(req.user.id, req.params.productId, req.body || {}) }));
exports.previewMarkup = purchaseHandler(async (req) => ({ data: await orders.previewMarkup(req.user.id, req.body || {}) }));
exports.applyMarkup = purchaseHandler(async (req) => ({ data: await orders.applyMarkup(req.user.id, req.body || {}) }));
exports.pricingRules = purchaseHandler(async () => ({ data: await orders.listPricingRules() }));
exports.savePricingRule = purchaseHandler(async (req) => ({ data: await orders.savePricingRule(req.user.id, req.params.categoryId, req.body || {}) }));
exports.adminOrderList = purchaseHandler((req) => orders.listOrders(req.user.id, req.query, true));
exports.summary = purchaseHandler(async () => ({ data: await orders.summary() }));
exports.checkOrder = purchaseHandler(async (req) => {
  return { data: await orders.checkTransaction(req.params.id, { actorId: req.user.id, isAdmin: true }) };
});
exports.ruleHistory = purchaseHandler(async (req) => {
  const id = catalog.integer(req.params.categoryId);
  if (!id) throw provider.alraghebError('INVALID_CATEGORY', 'معرّف التصنيف غير صالح', 400);
  return { data: await require('../models/AlraghebPricingRuleAudit').find({ categoryId: id }).sort({ createdAt: -1 }).limit(50).populate('actor', 'name email').lean() };
});
exports.configHistory = purchaseHandler(async (req) => {
  const id = catalog.integer(req.params.productId);
  if (!id) throw provider.alraghebError('INVALID_PRODUCT', 'معرّف المنتج غير صالح', 400);
  return { data: await require('../models/AlraghebConfigAudit').find({ productId: id }).sort({ createdAt: -1 }).limit(20).lean() };
});

const gameName = (snapshot, categoryId) => {
  let category = snapshot.categories.find((item) => item.id === categoryId);
  while (category && category.parent_id !== catalog.GAMES_ROOT_ID && category.parent_id !== 0) {
    category = snapshot.categories.find((item) => item.id === category.parent_id);
  }
  return category?.name || '';
};
const customerGameSnapshot = async () => {
  const snapshot = await catalog.gameCatalog.getCatalog({ background: true });
  const Config = require('../models/AlraghebProductConfig');
  const configs = await Config.find({ purchaseEnabled: true,
    productId: { $in: snapshot.products.filter((item) => item.available).map((item) => item.id) } }).lean();
  const byId = new Map(configs.map((item) => [item.productId, item]));
  return { ...snapshot, products: snapshot.products.filter((item) => item.available &&
    byId.get(item.id)?.contractHash === pricing.contractHash(item)) };
};
const gameProducts = async (snapshot, result, admin = false) => {
  const list = Array.isArray(result.data) ? result.data : result.data.products;
  const ids = new Set(list.map((item) => item.id));
  const decorated = await orders.decorateProducts(snapshot.products.filter((item) => ids.has(item.id)), admin, snapshot.stale, snapshot.categories);
  const values = list.map((item) => {
    const product = decorated.find((entry) => entry.id === item.id);
    return { ...product, game: gameName(snapshot, product.category_id), service_type: 'games' };
  });
  if (Array.isArray(result.data)) result.data = values;
  else result.data.products = values;
  result.meta.purchase_enabled = pricing.enabled() && pricing.moneyReady() && (await operations.getSettings('alragheb')).purchaseEnabled;
  result.meta.currency = 'SYP';
  result.meta.rounding_policy = pricing.ROUNDING_POLICY;
  return result;
};

exports.getGameProducts = handler(async (req) => {
  const query = { ...req.query, available: 'true' };
  catalog.parseQuery(query);
  const snapshot = await customerGameSnapshot();
  return gameProducts(snapshot, catalog.selectProducts(snapshot, query));
});
exports.getGameContent = handler(async (req) => {
  const id = catalog.integer(req.params.categoryId);
  if (!id) throw provider.alraghebError('INVALID_CATEGORY', 'معرّف التصنيف غير صالح', 400);
  const query = { ...req.query, available: 'true' };
  catalog.parseQuery(query);
  const snapshot = await customerGameSnapshot();
  return gameProducts(snapshot, catalog.selectContent(snapshot, id, query));
});
exports.getGameProduct = handler(async (req) => {
  const id = catalog.integer(req.params.productId);
  if (!id) throw provider.alraghebError('INVALID_PRODUCT', 'معرّف المنتج غير صالح', 400);
  const snapshot = await customerGameSnapshot();
  const product = snapshot.products.find((item) => item.id === id && item.available);
  if (!product) throw provider.alraghebError('PRODUCT_NOT_FOUND', 'منتج اللعبة غير متاح', 404);
  const [value] = await orders.decorateProducts([product], false, snapshot.stale);
  return { data: { ...value, game: gameName(snapshot, product.category_id), service_type: 'games' },
    meta: { synced_at: snapshot.synced_at, stale: Boolean(snapshot.stale), refreshing: Boolean(snapshot.refreshing) } };
});
exports.gameQuote = purchaseHandler(async (req) => ({ data: await orders.createQuote(req.user.id, req.body || {}, 'games') }));
exports.gameOrder = purchaseHandler(async (req) => ({ data: await orders.submit(req.user.id, req.body || {}, 'games') }));
exports.gameOrderList = purchaseHandler((req) => orders.listOrders(req.user.id, req.query, false, 'games'));
exports.gameOrderDetail = purchaseHandler(async (req) => ({ data: await orders.getOrder(req.user.id, req.params.id, false, 'games') }));
exports.getAdminGameProducts = handler(async (req) => {
  catalog.parseQuery(req.query);
  const snapshot = await catalog.gameCatalog.getCatalog({ background: true });
  const result = catalog.selectProducts(snapshot, req.query, { admin: true });
  result.meta.categories = snapshot.categories.map((category) => catalog.categorySummary(snapshot, category));
  return gameProducts(snapshot, result, true);
});
exports.saveGameConfig = purchaseHandler(async (req) => ({ data: await orders.saveConfig(req.user.id, req.params.productId, req.body || {}, 'games') }));
exports.refreshGameCatalog = handler(async () => {
  const snapshot = await catalog.gameCatalog.getCatalog({ force: true });
  return { data: { total: snapshot.products.length, synced_at: snapshot.synced_at } };
});
