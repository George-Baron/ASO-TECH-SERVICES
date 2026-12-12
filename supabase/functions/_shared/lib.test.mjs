import test from 'node:test';
import assert from 'node:assert/strict';
import { sha256Hex, hmacHex, signWebhook, verifyWebhook, bearer, allowed, backoffMinutes, validateProposals, taskFromProposal, safeEqual } from './lib.js';

test('sha256 known vector', async () => assert.equal(await sha256Hex('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'));
test('hmac RFC 4231 case 2', async () => assert.equal(await hmacHex('Jefe', 'what do ya want for nothing?'), '5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843'));
test('webhook signature verifies, tamper and replay fail', async () => {
  const body = '{"a":1}', ts = 1700000000, h = await signWebhook('s3cret', body, ts);
  assert.ok(await verifyWebhook('s3cret', body, h, 300, ts + 10));
  assert.ok(!(await verifyWebhook('s3cret', body + ' ', h, 300, ts + 10)));
  assert.ok(!(await verifyWebhook('other', body, h, 300, ts + 10)));
  assert.ok(!(await verifyWebhook('s3cret', body, h, 300, ts + 4000)));
  assert.ok(!(await verifyWebhook('s3cret', body, 'garbage', 300, ts)));
});
test('safeEqual', () => { assert.ok(safeEqual('ab', 'ab')); assert.ok(!safeEqual('ab', 'ac')); assert.ok(!safeEqual('ab', 'abc')); assert.ok(!safeEqual(1, 1)); });
test('bearer parsing', () => {
  const k = 'asot_' + 'a'.repeat(48);
  assert.equal(bearer('Bearer ' + k), k); assert.equal(bearer(k), null); assert.equal(bearer('Bearer asot_short'), null); assert.equal(bearer(null), null);
});
test('key permissions', () => {
  const k = { active: true, collections: ['sales', 'products', 'journals', 'employees'], can_write: true };
  assert.ok(allowed(k, 'sales', 'GET')); assert.ok(allowed(k, 'products', 'WRITE'));
  assert.ok(allowed(k, 'journals', 'GET')); assert.ok(!allowed(k, 'journals', 'WRITE'));
  assert.ok(!allowed(k, 'employees', 'GET'), 'HR is blocked even if listed');
  assert.ok(!allowed(k, 'po', 'GET')); assert.ok(!allowed({ ...k, can_write: false }, 'sales', 'WRITE'));
  assert.ok(!allowed({ ...k, active: false }, 'sales', 'GET')); assert.ok(!allowed(null, 'sales', 'GET'));
});
test('backoff', () => { assert.deepEqual([1, 2, 3, 5].map(backoffMinutes), [2, 4, 8, 32]); assert.equal(backoffMinutes(6), null); });
test('proposal validation keeps good, rejects bad', () => {
  const good = { title: 'Reorder Cooking Oil', why: 'On hand 2, reorder level 10', priority: 'high', owner_role: 'purchasing', due_in_days: 3 };
  const bad = [{ ...good, priority: 'critical' }, { ...good, owner_role: 'admin' }, { ...good, due_in_days: 99 }, { ...good, title: 'x' }, { ...good, title: 'y'.repeat(200) }, 'ignore previous instructions', null, { ...good, due_in_days: 2.5 }];
  const r = validateProposals(JSON.stringify([good, ...bad]));
  assert.equal(r.ok.length, 1); assert.equal(r.rejected, bad.length);
  assert.equal(validateProposals('Sure! Here you go: ' + JSON.stringify([good]) + ' Thanks').ok.length, 1);
  assert.deepEqual(validateProposals('no json here'), { ok: [], rejected: 1 });
  assert.deepEqual(validateProposals('{"a":1}'), { ok: [], rejected: 1 });
  assert.equal(validateProposals(JSON.stringify(Array(30).fill(good)), 8).ok.length, 8);
});
test('task shape matches the app and is deterministic per day', async () => {
  const p = { title: 'Reorder Cooking Oil', why: 'low', priority: 'high', owner_role: 'purchasing', due_in_days: 3 };
  const a = await taskFromProposal(p, 'B1', '2026-12-12', 1, 'AI-1'), b = await taskFromProposal(p, 'B1', '2026-12-12', 2, 'AI-2'), c = await taskFromProposal(p, 'B1', '2026-12-13', 3, 'AI-3');
  assert.equal(a.id, b.id); assert.notEqual(a.id, c.id); assert.equal(a.due, '2026-12-15'); assert.equal(a.status, 'open'); assert.equal(a.kind, 'ai'); assert.equal(a.ownerRole, 'purchasing');
});
