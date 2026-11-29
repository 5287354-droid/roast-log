// A6: 豆ごとのベスト（refs）と重ね表示の計算。差の計算・時間差の探索・refs の上限と入れ替え・削除時の掃除・見比べの表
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

// ---- 合成の焙煎曲線: 投入 200℃ → 中点 90℃（90 秒）→ 上昇（600 秒で約 205℃）----
const curve = t => t <= 90 ? 200 - 110 * (t / 90) : 90 + 125 * (1 - Math.exp(-(t - 90) / 260));
function dense(f, drop = 600, shift = 0, extra = {}) {
  const data = []; for (let t = -30; t <= drop; t++) data.push(Math.round(f(t + shift) * 10));
  return C.normalizeRecord({ schema: 2, id: 'x' + Math.random(), channels: [{ key: 'c1', role: 'bt', name: '豆温度', color: '#C2410C' }], primary: 'c1', series: { dt: 1, start: -30, scale: 10, data: { c1: data } }, dropTime: drop, events: [{ type: 'tp', t: 90 }, { type: 'drop', t: drop }], ...extra });
}
const sparse = pts => C.normalizeRecord({ id: 'v1', points: pts, dropTime: pts[pts.length - 1].t, events: [{ type: 'drop', t: pts[pts.length - 1].t }] }); // schema なし = v1

test('refsClean: 重複・不正を除き、3 つまで。名前は 20 字まで。未知の項目は残す', () => {
  const long = 'あ'.repeat(25);
  const out = C.refsClean([{ roastId: 'a', label: ' 浅め ', addedAt: 5, memo: 'keep' }, { roastId: 'a', label: 'dup' }, null, { label: 'no id' }, { roastId: 'b', label: long }, { roastId: 'c' }, { roastId: 'd' }, 'x']);
  assert.deepEqual(J(out.map(x => x.roastId)), ['a', 'b', 'c']);
  assert.equal(out[0].label, '浅め'); assert.equal(out[0].memo, 'keep');
  assert.equal(Array.from(out[1].label).length, 20);
  assert.equal(out[2].label, ''); assert.equal(out[2].addedAt, 0);
  assert.deepEqual(J(C.refsClean(undefined)), []); assert.deepEqual(J(C.refsClean('x')), []);
});

test('refLabel: 名前が空なら「ベスト{位置}」。並べ替えると位置の名前も動く', () => {
  assert.equal(C.refLabel({ label: '' }, 0), 'ベスト1');
  assert.equal(C.refLabel({ label: '' }, 2), 'ベスト3');
  assert.equal(C.refLabel({ label: '甘い' }, 2), '甘い');
});

test('refsAdd: 3 つまで。4 つ目は入れ替え先が要る。重複・範囲外は断る。入力は変えない', () => {
  let refs = [];
  for (const id of ['a', 'b', 'c']) { const r = C.refsAdd(refs, id, '', 1); assert.ok(r.ok); refs = r.refs; }
  assert.deepEqual(J(refs.map(x => x.roastId)), ['a', 'b', 'c']);
  const full = C.refsAdd(refs, 'd', 'D', 2); assert.equal(full.ok, false); assert.equal(full.reason, 'full'); assert.equal(full.refs.length, 3);
  assert.equal(C.refsAdd(refs, 'a', 'x', 2).reason, 'dup');
  assert.equal(C.refsAdd(refs, 'd', 'x', 2, 3).reason, 'badIndex');
  assert.equal(C.refsAdd(refs, 'd', 'x', 2, -1).reason, 'badIndex');
  const before = JSON.stringify(refs);
  const rep = C.refsAdd(refs, 'd', 'ねらい目', 9, 1);
  assert.ok(rep.ok); assert.equal(rep.replaced.roastId, 'b');
  assert.deepEqual(J(rep.refs.map(x => x.roastId)), ['a', 'd', 'c'], '同じ位置に入る');
  assert.equal(rep.refs[1].label, 'ねらい目'); assert.equal(rep.refs[1].addedAt, 9);
  assert.equal(JSON.stringify(refs), before, '入力は変わらない');
  // 満杯でなくても、位置を指定すれば入れ替えになる
  assert.equal(C.refsAdd([{ roastId: 'a' }], 'z', '', 1, 0).refs[0].roastId, 'z');
  // 名前は 20 字まで
  assert.equal(Array.from(C.refsAdd([], 'q', 'x'.repeat(30), 1).refs[0].label).length, 20);
});

test('refsRemove / refsRename / refsMove（1番目＝メイン）', () => {
  const refs = ['a', 'b', 'c'].map(id => ({ roastId: id, label: '', addedAt: 1 }));
  assert.deepEqual(J(C.refsRemove(refs, 'b').map(x => x.roastId)), ['a', 'c']);
  assert.equal(C.refsRename(refs, 'c', ' 深め ').find(x => x.roastId === 'c').label, '深め');
  assert.deepEqual(J(C.refsMove(refs, 'c', -1).map(x => x.roastId)), ['a', 'c', 'b']);
  assert.deepEqual(J(C.refsMove(refs, 'c', -1).concat()).length, 3);
  assert.deepEqual(J(C.refsMove(C.refsMove(refs, 'c', -1), 'c', -1).map(x => x.roastId)), ['c', 'a', 'b'], 'メインにできる');
  assert.deepEqual(J(C.refsMove(refs, 'a', -1).map(x => x.roastId)), ['a', 'b', 'c'], '先頭は動かない');
  assert.deepEqual(J(C.refsMove(refs, 'c', 1).map(x => x.roastId)), ['a', 'b', 'c'], '末尾は動かない');
  assert.deepEqual(J(C.refsMove(refs, 'zz', 1).map(x => x.roastId)), ['a', 'b', 'c']);
});

test('refsPurge: 記録を削除したら、すべての豆の refs から外す。ほかの項目（未知のものも）は残る', () => {
  const beans = [
    { id: 'b1', name: 'A', refs: [{ roastId: 'r1', label: '', addedAt: 1 }, { roastId: 'r2', label: 'x', addedAt: 1 }], shop: 'S', future: { k: 1 } },
    { id: 'b2', name: 'B' }, { id: 'b3', name: 'C', refs: [{ roastId: 'r9', label: '', addedAt: 1 }] }, { id: 'b4', name: 'D', refs: [{ roastId: 'r1', label: '', addedAt: 1 }] }];
  const changed = C.refsPurge(beans, 'r1');
  assert.deepEqual(J(changed.map(b => b.id)), ['b1', 'b4']);
  assert.deepEqual(J(beans[0].refs.map(x => x.roastId)), ['r2']); assert.deepEqual(J(beans[3].refs), []);
  assert.equal(beans[0].shop, 'S'); assert.deepEqual(J(beans[0].future), { k: 1 });
  assert.equal(beans[1].refs, undefined, 'refs の無い豆に refs を作らない'); assert.equal(beans[2].refs.length, 1);
  assert.deepEqual(J(C.refsPurge(beans, 'nope')), []);
});

test('interpAt: 自動測定・手入力（sparse）・v1 の記録を折れ線で補間する。範囲外は null', () => {
  const d = dense(curve);
  assert.ok(Math.abs(C.interpAt(d, 'c1', 0) - 200) < 0.06);
  assert.ok(Math.abs(C.interpAt(d, 'c1', 45.5) - curve(45.5)) < 0.1);
  assert.equal(C.interpAt(d, 'c1', -5) !== null, true, '投入前の値もある（-30 から）');
  assert.equal(C.interpAt(d, 'c1', 601), null, '排出のあとは null');
  assert.equal(C.interpAt(d, 'nope', 10), null);
  const s = sparse([{ t: 0, temp: 200 }, { t: 60, temp: 140 }, { t: 120, temp: 100 }, { t: 240, temp: 160 }]);
  assert.equal(s.sparse, true);
  assert.equal(C.interpAt(s, s.primary, 30), 170, '直線で補間（階段にしない）');
  assert.equal(C.interpAt(s, s.primary, 180), 130);
  assert.equal(C.interpAt(s, s.primary, 240), 160);
  assert.equal(C.interpAt(s, s.primary, 250), null);
  assert.equal(C.interpAt(s, s.primary, -1), null);
});

test('crossTime: 中点以降で、温度に最初に届いた時刻。投入後すぐの下がり途中では探さない', () => {
  const ref = dense(curve);
  const tc = C.crossTime(ref, 'c1', 190, 90);
  assert.ok(Math.abs(curve(tc) - 190) < 0.3, `届いた時刻 ${tc} の温度 ${curve(tc)}`);
  assert.ok(tc > 90 + 100, '中点のあと（投入直後の 190℃ 通過 t≈9 ではない）');
  const early = C.crossTime(ref, 'c1', 190, 0); assert.equal(early, null, 'from=0 の時点（200℃）で既に 190℃ 以上なら探さない');
  assert.equal(C.crossTime(ref, 'c1', 100, 90) > 90, true);
  assert.equal(C.crossTime(ref, 'c1', 95, 90) > 90, true);
  assert.equal(C.crossTime(ref, 'c1', 300, 90), null, '届かなければ null');
  assert.equal(C.crossTime(ref, 'c1', 80, 90), null, 'from の時点で既に超えている（中点より低い温度）なら null');
  // 補間: sparse
  const s = sparse([{ t: 0, temp: 200 }, { t: 60, temp: 100 }, { t: 120, temp: 120 }, { t: 240, temp: 180 }]);
  assert.equal(C.crossTime(s, s.primary, 150, 60), 180, '(120→240 で 120→180: 150 は 180 秒)');
});

test('overlayDiff: 同じ経過時間での温度差と、今の温度に重ねる記録が達した時刻との差（負＝早い）', () => {
  const ref = dense(curve), fast = dense(curve, 600, 12); // fast(t) = curve(t+12): 12 秒先を行く
  const R = { m: ref, tp: 90 };
  for (const t of [200, 300, 400, 500]) {
    const f = C.overlayDiff(curve(t + 12), t, R);
    assert.ok(f.dTemp > 0, '温度は高い');
    assert.ok(Math.abs(f.dTime + 12) < 1.2, `t=${t}: 時間差 ${f.dTime}（12 秒早い）`);
    assert.ok(Math.abs(f.dTemp - (curve(t + 12) - curve(t))) < 0.2);
  }
  const slow = C.overlayDiff(curve(300 - 20), 300, R);
  assert.ok(slow.dTemp < 0 && Math.abs(slow.dTime - 20) < 1.2, `遅い: ${slow.dTime}`);
  const same = C.overlayDiff(curve(300), 300, R); assert.ok(Math.abs(same.dTemp) < 0.1 && Math.abs(same.dTime) < 1);
  // 投入前は何も返さない。中点より前は温度差だけ
  const pre = C.overlayDiff(150, -3, R); assert.equal(pre.dTemp, null); assert.equal(pre.dTime, null);
  const beforeTp = C.overlayDiff(150, 60, R); assert.ok(beforeTp.dTemp != null); assert.equal(beforeTp.dTime, null, '中点前は温度差だけ');
  // 重ねる記録の排出のあと
  const end = C.overlayDiff(200, 700, R); assert.equal(end.refEnd, true); assert.equal(end.dTemp, null);
  // 届かない温度（重ねる記録より高い）は時間差なし
  const hot = C.overlayDiff(300, 300, R); assert.ok(hot.dTemp > 0); assert.equal(hot.dTime, null);
  // null の入力
  assert.equal(C.overlayDiff(null, 100, R).dTemp, null); assert.equal(C.overlayDiff(100, null, R).dTemp, null); assert.equal(C.overlayDiff(100, 100, null).dTemp, null);
  // 中点が無い（手網）記録は、投入以降で探す
  const mono = dense(t => 25 + 180 * (1 - Math.exp(-Math.max(0, t) / 250)), 600, 0, { events: [{ type: 'drop', t: 600 }] });
  const nt = C.overlayDiff(25 + 180 * (1 - Math.exp(-(250 + 10) / 250)), 250, { m: mono, tp: null });
  assert.ok(Math.abs(nt.dTime + 10) < 1.2, `TP なし: ${nt.dTime}`);
});

test('overlayDiff: 手入力（sparse）・v1 の記録も重ねられる（補間）', () => {
  const v1 = sparse([{ t: 0, temp: 190 }, { t: 90, temp: 100 }, { t: 240, temp: 150 }, { t: 480, temp: 190 }, { t: 600, temp: 205 }]);
  const f = C.overlayDiff(160, 300, { m: v1, tp: 90 });
  // 300 秒の重ね: 240→480 の直線 150→190 で 300 秒は 160
  assert.ok(Math.abs(f.refTemp - 160) < 1e-9); assert.ok(Math.abs(f.dTemp) < 1e-9);
  assert.ok(Math.abs(f.dTime) < 1e-6);
  const g = C.overlayDiff(170, 300, { m: v1, tp: 90 }); assert.ok(Math.abs(g.dTemp - 10) < 1e-9); assert.ok(Math.abs(g.dTime - (300 - 360)) < 1e-6, `${g.dTime}`);
  // 自動測定の今 × sparse の重ね、のように型が混ざっても同じ関数で動く
  assert.equal(C.overlayDiff(100, 700, { m: v1, tp: 90 }).refEnd, true);
});

test('compareRows: 見比べの表（総時間・中点・1ハゼの時刻と温度・発達時間・発達比率・排出温度）の差は「この記録 − ベスト」', () => {
  const a = { total: 600, tp: 90, fc: 480, fcTemp: 196.4, dev: 120, dtr: 20, dropTemp: 208.2 };
  const b = { total: 612, tp: 85, fc: 500, fcTemp: 195.1, dev: 112, dtr: 18.3, dropTemp: 209 };
  const c = { total: 600, tp: null, fc: null, fcTemp: null, dev: null, dtr: null, dropTemp: 208.2 };
  const rows = C.compareRows(a, [b, c]); const by = k => rows.find(r => r.key === k);
  assert.deepEqual(J(rows.map(r => r.key)), ['total', 'tp', 'fc', 'fcTemp', 'dev', 'dtr', 'dropTemp']);
  assert.deepEqual(J(by('total').diffs), [null, -12, 0]); assert.deepEqual(J(by('total').vals), [600, 612, 600]);
  assert.deepEqual(J(by('tp').diffs), [null, 5, null]);
  assert.deepEqual(J(by('fc').diffs), [null, -20, null]);
  assert.equal(by('fcTemp').diffs[1], 1.3); assert.equal(by('dtr').diffs[1], 1.7); assert.equal(by('dropTemp').diffs[1], -0.8);
  assert.equal(by('dtr').kind, 'pct'); assert.equal(by('dropTemp').kind, 'temp'); assert.equal(by('dev').kind, 'time');
  assert.equal(C.compareRows(a, []).length, 7);
});

test('性能: 重ね 3 本（各 900 点超）でも、差の計算 1 回は 2ms 未満（毎秒 4 回呼ばれる）', () => {
  const refs = [0, 7, -9].map(s => ({ m: dense(curve, 900, s), tp: 90 }));
  let sink = 0; const t0 = performance.now(); const N = 2000;
  for (let i = 0; i < N; i++) { const t = 100 + (i % 700); for (const r of refs) { const f = C.overlayDiff(curve(t + 3), t, r); sink += f.dTemp + (f.dTime || 0); } }
  const per = (performance.now() - t0) / N;   // 3 本ぶん
  assert.ok(per < 2, `3 本ぶん 1 回 ${per.toFixed(3)}ms`);
  assert.ok(Number.isFinite(sink));
});
