import test from 'node:test';
import assert from 'node:assert/strict';
import { calculateBalances, isExactShareTotal, settleBalances, splitEqual, toPaise } from '../src/splitter.js';
import { buildUpiLink, isValidUpiId } from '../src/upi.js';

const members = [
  { id: 'a', name: 'Asha' },
  { id: 'b', name: 'Bilal' },
  { id: 'c', name: 'Chen' },
];

test('splits whole rupees equally', () => {
  assert.deepEqual(splitEqual(9000, ['a', 'b', 'c']), { a: 3000, b: 3000, c: 3000 });
});

test('distributes leftover paise deterministically', () => {
  assert.deepEqual(splitEqual(1000, ['a', 'b', 'c']), { a: 334, b: 333, c: 333 });
});

test('converts decimal rupee values to integer paise', () => {
  assert.equal(toPaise('10.29'), 1029);
  assert.equal(toPaise(0.1 + 0.2), 30);
  assert.throws(() => toPaise('-1'), /non-negative/);
});

test('calculates paid-minus-share net balances', () => {
  const expense = { paidBy: 'a', amountCents: 1000, shares: { a: 334, b: 333, c: 333 } };
  assert.deepEqual(calculateBalances(members, [expense]).map(({ id, balanceCents }) => [id, balanceCents]), [
    ['a', 666], ['b', -333], ['c', -333],
  ]);
});

test('returns no transfers when every balance is zero', () => {
  assert.deepEqual(settleBalances(members.map((member) => ({ ...member, balanceCents: 0 }))), []);
});

test('settles a three-person bill with exact paise amounts', () => {
  const balances = calculateBalances(members, [{
    paidBy: 'a', amountCents: 1000, shares: { a: 334, b: 333, c: 333 },
  }]);
  const transfers = settleBalances(balances);
  assert.equal(transfers.length, 2);
  assert.deepEqual(transfers.map(({ fromId, toId, amountCents }) => [fromId, toId, amountCents]), [
    ['b', 'a', 333], ['c', 'a', 333],
  ]);
});

test('checks that custom shares equal the expense total', () => {
  assert.equal(isExactShareTotal(1500, [{ amountCents: 500 }, { amountCents: 1000 }]), true);
  assert.equal(isExactShareTotal(1500, [{ amountCents: 500 }, { amountCents: 999 }]), false);
});

test('validates UPI IDs and builds an encoded payment URI', () => {
  assert.equal(isValidUpiId('asha.khan-1@okaxis'), true);
  assert.equal(isValidUpiId('not a UPI ID'), false);
  const uri = buildUpiLink({ upiId: 'asha@okaxis', payeeName: 'Asha Khan', amountCents: 12550, note: 'Trip dinner' });
  assert.match(uri, /^upi:\/\/pay\?/);
  const params = new URLSearchParams(uri.split('?')[1]);
  assert.equal(params.get('pa'), 'asha@okaxis');
  assert.equal(params.get('pn'), 'Asha Khan');
  assert.equal(params.get('am'), '125.50');
  assert.equal(params.get('cu'), 'INR');
  assert.equal(params.get('tn'), 'Trip dinner');
});
