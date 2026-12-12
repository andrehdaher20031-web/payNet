const test = require('node:test');
const assert = require('node:assert/strict');
const { isGameItem, hideGameCategories } = require('../services/gameProductClassification.service');

test('known ProWave game groups are removed while other digital cards remain', () => {
  for (const item_group of ['PUBG Cards', 'Free Fire Cards', 'Fortnite USA Cards',
    'Valorant Turkey', 'Roblox USA Cards', 'League Of Legends USA', 'Epic Games KSA']) {
    assert.equal(isGameItem({ item_group }), true, item_group);
  }
  assert.equal(isGameItem({ item_group: 'Steam USA Cards' }), false);
  assert.equal(isGameItem({ item_group: 'Google Play KSA cards' }), false);
  assert.deepEqual(hideGameCategories({ data: [{ name: 'PUBG Cards' }, { name: 'Steam USA Cards' }] }),
    { data: [{ name: 'Steam USA Cards' }] });
  assert.deepEqual(hideGameCategories({ categories: { 'Valorant Turkey': [], 'Steam USA Cards': [] } }),
    { categories: { 'Steam USA Cards': [] } });
});
