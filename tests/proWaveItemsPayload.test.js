const { test } = require('node:test');
const assert = require('node:assert/strict');
const { getItemsPayload, withItemsPayload } = require('../services/proWaveItemsPayload.service');

test('reads and replaces the documented direct get_items response', () => {
  const response = { status: 1, data: { items: [{ item_code: 'CARD-1', price_list_rate: 0.92 }], items_count: 1, hasnext: false } };
  const original = structuredClone(response);
  assert.deepEqual(getItemsPayload(response).items, original.data.items);
  const updated = withItemsPayload(response, { ...getItemsPayload(response), items: [{ item_code: 'CARD-1', price_list_rate: 0.92, price_syp: 10000 }] });
  assert.equal(updated.data.items[0].price_syp, 10000);
  assert.deepEqual(response, original);
  assert.equal(updated.status, 1);
});

test('reads and replaces the legacy message.data get_items response', () => {
  const response = { message: { status: 1, data: { items: [{ item_code: 'CARD-2' }], items_count: 1 } } };
  const updated = withItemsPayload(response, { ...getItemsPayload(response), items: [] });
  assert.deepEqual(updated.message.data.items, []);
  assert.deepEqual(response.message.data.items, [{ item_code: 'CARD-2' }]);
  assert.equal(updated.message.status, 1);
});

test('rejects responses without an items array', () => {
  assert.equal(getItemsPayload({ status: 0, description: 'Failure', data: {} }), null);
});
