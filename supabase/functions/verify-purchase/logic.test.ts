// 실행: node --experimental-strip-types logic.test.ts   또는   deno test logic.test.ts (deno 는 assert 만 쓰므로 그대로 동작)
import assert from 'node:assert/strict';
import { interpretPurchase, isProductId, packsFromProducts } from './logic.ts';

assert.ok(isProductId('pack_all') && isProductId('pack_church'));
assert.ok(!isProductId('pack_daily') && !isProductId('x') && !isProductId(undefined));

assert.deepEqual(packsFromProducts([]), []);
assert.deepEqual(packsFromProducts(['pack_work', 'pack_friends']), ['friends', 'work']);
assert.deepEqual(packsFromProducts(['pack_work', 'pack_all']), ['friends', 'work', 'family', 'church', 'couple']);

assert.deepEqual(interpretPurchase({ purchaseState: 2 }), { kind: 'pending' });
assert.deepEqual(interpretPurchase({ purchaseState: 1 }), { kind: 'invalid' });
assert.deepEqual(interpretPurchase({}), { kind: 'invalid' });
assert.deepEqual(
  interpretPurchase({ purchaseState: 0, acknowledgementState: 0, purchaseType: 0, orderId: 'GPA.1', purchaseTimeMillis: '1700000000000' }),
  { kind: 'ok', test: true, needsAck: true, orderId: 'GPA.1', purchaseTime: '2023-11-14T22:13:20.000Z' },
);
const normal = interpretPurchase({ purchaseState: 0, acknowledgementState: 1 });
assert.deepEqual(normal, { kind: 'ok', test: false, needsAck: false, orderId: null, purchaseTime: null });
console.log('logic.test.ts OK');
