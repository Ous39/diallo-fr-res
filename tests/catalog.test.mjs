import { initialSalesMethod } from '../shared/guest-order.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import { filterCatalog, stockStatus } from '../shared/catalog.ts';

const base = { name: 'Câble rouge', sku: 'FIL-01', category: 'cables', isActive: true, currentStock: 2, lowStockThreshold: 2 };
const products = [base, { ...base, currentStock: 0 }, { ...base, isActive: false }, { ...base, currentStock: 3, category: 'tools' }];

test('catalogue separates out-of-stock, low and archived at stock boundaries', () => {
  assert.deepEqual(products.map(stockStatus), ['low', 'out', 'archived', 'available']);
  assert.equal(stockStatus({ ...base, currentStock: 0.01 }), 'low');
  assert.equal(stockStatus({ ...base, currentStock: -1 }), 'out');
  assert.equal(stockStatus({ ...base, lowStockThreshold: 0 }), 'available');
  assert.deepEqual(filterCatalog(products, '', 'all', 'active').matches, [products[0], products[1], products[3]]);
});

test('category and accent-insensitive search update counts and results together', () => {
  const result = filterCatalog(products, ' CABLE ', 'cables', 'archived');
  assert.deepEqual(result.counts, { active: 2, low: 1, out: 1, archived: 1 });
  assert.deepEqual(result.matches, [products[2]]);
  assert.deepEqual(filterCatalog(products, 'fil-01', 'all', 'out').matches, [products[1]]);
  assert.deepEqual(filterCatalog(products, 'absent', 'all', 'low').matches, []);
});

test('opened packages use an available smaller unit when the default unit is too large', () => {
  const metre = { factor: '0.010000' };
  const roll = { factor: '1', isDefault: true };
  const methods = [{ factor: '0.005' }, metre, roll];
  assert.equal(initialSalesMethod(methods, 1), roll);
  assert.equal(initialSalesMethod(methods, 0.75), metre);
  assert.equal(initialSalesMethod(methods, 0), roll);
  assert.equal(initialSalesMethod([], 1), undefined);
});
