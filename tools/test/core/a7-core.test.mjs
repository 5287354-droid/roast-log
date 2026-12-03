// A7: 見る用ページへ送る・ファイル読み込みのマージ（RoastCore.mergeRecords / recStamp / senderOriginOk）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const appSrc = fs.readFileSync(path.join(root, 'app/index.html'), 'utf8');
function loadCore() {
  const a = appSrc.indexOf('// @core-begin'), b = appSrc.indexOf('// @core-end');
  const ctx = { window: {} }; vm.createContext(ctx); vm.runInContext(appSrc.slice(a, b), ctx); return ctx.window.RoastCore;
}
const C = loadCore();
const J = x => JSON.parse(JSON.stringify(x));
const R = (id, over = {}) => ({ id, beanName: '豆', startedAt: 1000, savedAt: 2000, memo: '', ...over });

test('recStamp: updatedAt と savedAt の大きい方。無ければ startedAt、createdAt。ISO 文字列も数にする', () => {
  assert.equal(C.recStamp({ updatedAt: 5, savedAt: 9, startedAt: 1 }), 9);
  assert.equal(C.recStamp({ updatedAt: 12, savedAt: 9 }), 12);
  assert.equal(C.recStamp({ startedAt: 7 }), 7);
  assert.equal(C.recStamp({ createdAt: 3 }), 3);
  assert.equal(C.recStamp({ savedAt: '2026-01-01T00:00:00Z' }), Date.parse('2026-01-01T00:00:00Z'));
  assert.equal(C.recStamp({}), 0); assert.equal(C.recStamp(null), 0); assert.equal(C.recStamp({ savedAt: 'x' }), 0);
});

test('mergeRecords: 手元に無ければ追加、手元だけのものは残る', () => {
  const m = C.mergeRecords([R('a')], [R('b')]);
  assert.deepEqual(J(m.list.map(x => x.id)), ['a', 'b']);
  assert.deepEqual(J(m.added), ['b']); assert.deepEqual(J(m.updated), []);
});

test('mergeRecords: 新しい方で置換、古い方は捨てる', () => {
  const l = [R('a', { savedAt: 2000, memo: '手元' })];
  const m1 = C.mergeRecords(l, [R('a', { savedAt: 3000, memo: '新' })]);
  assert.equal(m1.list[0].memo, '新'); assert.deepEqual(J(m1.updated), ['a']);
  const m2 = C.mergeRecords(l, [R('a', { savedAt: 1500, memo: '古' })]);
  assert.equal(m2.list[0].memo, '手元'); assert.deepEqual(J(m2.same), ['a']); assert.deepEqual(J(m2.updated), []);
});

test('mergeRecords: 同じ時刻で中身が同じなら same、違えば conflicts（手元を残す）。キーの順は無関係', () => {
  const l = [{ id: 'a', savedAt: 5, x: 1, y: { p: 1, q: 2 } }];
  const m1 = C.mergeRecords(l, [{ y: { q: 2, p: 1 }, x: 1, savedAt: 5, id: 'a' }]);
  assert.deepEqual(J(m1.same), ['a']); assert.deepEqual(J(m1.conflicts), []);
  const m2 = C.mergeRecords(l, [{ id: 'a', savedAt: 5, x: 2 }]);
  assert.deepEqual(J(m2.conflicts), ['a']); assert.equal(m2.list[0].x, 1);
});

test('mergeRecords: updatedAt が savedAt より新しければそちらを使う', () => {
  const l = [R('a', { savedAt: 2000, updatedAt: 4000, memo: '手元' })];
  const m = C.mergeRecords(l, [R('a', { savedAt: 3000, memo: '来た' })]);
  assert.equal(m.list[0].memo, '手元'); assert.deepEqual(J(m.same), ['a']);
  const m2 = C.mergeRecords([R('a', { savedAt: 3000 })], [R('a', { savedAt: 1000, updatedAt: 4000, memo: '来た' })]);
  assert.equal(m2.list[0].memo, '来た');
});

test('mergeRecords: id の無いもの・オブジェクトでないものは skipped', () => {
  const m = C.mergeRecords([R('a')], [{ memo: 'id なし' }, null, 5, 'x', [], { id: '' }, R('b')]);
  assert.equal(m.skipped.length, 6); assert.deepEqual(J(m.list.map(x => x.id)), ['a', 'b']);
});

test('mergeRecords: 入力の配列と記録を書き換えない。同じ入力を2回入れても変わらない（冪等）', () => {
  const l = [R('a', { savedAt: 1 }), R('c')], inc = [R('a', { savedAt: 9, memo: 'n' }), R('b')];
  const l0 = J(l), i0 = J(inc);
  const m = C.mergeRecords(l, inc);
  assert.deepEqual(J(l), l0); assert.deepEqual(J(inc), i0);
  const m2 = C.mergeRecords(m.list, inc);
  assert.deepEqual(J(m2.list), J(m.list)); assert.equal(m2.added.length + m2.updated.length + m2.conflicts.length, 0);
  assert.equal(m2.same.length, 2);
});

test('mergeRecords: 未知のフィールドは保たれる。配列でない入力は空として扱う', () => {
  const m = C.mergeRecords([], [R('a', { future: { z: [1, 2] } })]);
  assert.deepEqual(J(m.list[0].future), { z: [1, 2] });
  assert.deepEqual(J(C.mergeRecords(undefined, undefined).list), []);
  assert.deepEqual(J(C.mergeRecords([R('a')], null).list.map(x => x.id)), ['a']);
});

test('mergeRecords: 豆（updatedAt なし・createdAt だけ）でも動く', () => {
  const m = C.mergeRecords([{ id: 'b1', name: 'A', createdAt: 10 }], [{ id: 'b1', name: 'B', createdAt: 10, updatedAt: 20 }, { id: 'b2', name: 'C' }]);
  assert.equal(m.list.find(x => x.id === 'b1').name, 'B'); assert.deepEqual(J(m.added), ['b2']);
});

test('senderOriginOk: 機器・家の中のアドレスだけ', () => {
  for (const o of ['http://roast.local', 'http://roast-a1b2.local', 'http://192.168.4.1', 'http://10.0.0.5', 'http://172.20.1.1', 'http://172.16.0.1', 'http://172.31.9.9', 'http://roast.local:80', 'http://roast-zzzz.local', 'http://kitchen.local', 'http://my-roaster2.local']) assert.equal(C.senderOriginOk(o), true, o);
  for (const o of ['https://evil.example', 'http://roast.local.evil.com', 'http://172.32.0.1', 'http://172.15.0.1', 'null', 'https://roast.local', '', undefined, null, 'http://-bad.local', 'http://a_b.local', 'http://evil.com/http://roast.local', 'http://192.168.4.1.evil.com', 'http://roast.local/x', 'http://127.0.0.1', 'http://127.0.0.1:8787', 'http://localhost:8787', 'http://localhost']) assert.equal(C.senderOriginOk(o), false, String(o));
});

test('senderOriginOk: allowLocal === true のときだけ localhost・127.0.0.1 を許す（試験用）', () => {
  for (const o of ['http://127.0.0.1', 'http://127.0.0.1:8787', 'http://localhost:8787', 'http://localhost']) { assert.equal(C.senderOriginOk(o, true), true, o); assert.equal(C.senderOriginOk(o, false), false, o); assert.equal(C.senderOriginOk(o, 'yes'), false, o); }
  for (const o of ['https://localhost', 'http://localhost.evil.com', 'http://127.0.0.1.evil.com', 'http://localhost:80/x']) assert.equal(C.senderOriginOk(o, true), false, o);
  assert.equal(C.senderOriginOk('http://roast.local', true), true);
});

test('mergeRecords: 未来（now+1日より先）の時刻の incoming は手元を上書きせず conflicts', () => {
  const now = 10 * 86400000;
  const local = [R('a', { savedAt: now - 1000, memo: 'mine' })];
  const m = C.mergeRecords(local, [R('a', { savedAt: now + 2 * 86400000, memo: 'future' })], now);
  assert.equal(m.list[0].memo, 'mine'); assert.deepEqual(J(m.conflicts), ['a']); assert.deepEqual(J(m.updated), []);
  const m2 = C.mergeRecords(local, [R('a', { savedAt: now + 86400000 - 1, memo: 'soon' })], now);   // 1日以内の先は許す
  assert.equal(m2.list[0].memo, 'soon'); assert.deepEqual(J(m2.updated), ['a']);
  const m3 = C.mergeRecords(local, [R('a', { savedAt: now + 2 * 86400000, memo: 'future' })]);   // now 省略（実際の現在）でも、過去の手元は 2 日先で上書きされない
  assert.deepEqual(J(m3.conflicts), []);   // 実際の現在より遙かに過去の時刻なので通常の比較
});

test('mergeRecords: 未来の時刻の新しい記録は足さない（conflicts）', () => {
  const now = Date.UTC(2026, 11, 3);
  const r = C.mergeRecords([], [{ id: 'f', savedAt: now + 3 * 86400000 }, { id: 'g', savedAt: now }], now);
  assert.equal(JSON.stringify(r.added), '["g"]'); assert.equal(JSON.stringify(r.conflicts), '["f"]'); assert.equal(r.list.length, 1);
});
