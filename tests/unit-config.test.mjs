import test from 'node:test';
import assert from 'node:assert/strict';
import {getMethodFactor, generateSuggestedMethods} from '../shared/unit-config.ts';
test('100-metre roll converts 15 metres to 0.15 rolls',()=>{assert.equal(15*getMethodFactor({unit:'roll',subUnitName:'metre',subUnitsPerUnit:100},'metre'),0.15)});
test('piece products need no weight conversion',()=>{assert.equal(getMethodFactor({unit:'piece'},'piece'),1);assert.equal(getMethodFactor({unit:'piece'},'kg'),null)});
test('cement bag conversion',()=>{assert.equal(getMethodFactor({unit:'bag',weightUnit:'kg',weightPerUnit:50},'kg'),0.02)});
test('base method is default with base price',()=>{const m=generateSuggestedMethods({unit:'piece'},2500,2000)[0];assert.equal(m.retailPrice,'2500.00');assert.equal(m.isDefault,true)});
