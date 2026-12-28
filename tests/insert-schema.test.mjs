import test from 'node:test';
import assert from 'node:assert/strict';
import * as schema from '../shared/schema.ts';

test('insert schemas exclude database identifiers, including legacy serial IDs', () => {
  for (const [name, value] of Object.entries(schema)) {
    if (name.startsWith('insert') && name.endsWith('Schema')) {
      assert.ok(value.shape, name);
      assert.equal('id' in value.shape, false, name);
    }
  }
  assert.ok(schema.insertProductSchema.shape.sku);
  assert.ok(schema.insertSaleItemSchema.shape.saleId);
  assert.equal('approvedBy' in schema.insertExpenseSchema.shape, false);
});
