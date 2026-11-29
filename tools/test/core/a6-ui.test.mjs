// A6: Playwright。豆ごとのベスト（登録・入れ替え・名前・並べ替え・外す・削除時の掃除）と、焙煎中の重ね表示・差・焙煎後の見比べ。
//   ローカル保存と claude.ai の db（モック）の両方。スクリーンショットは test-results/a6/。実行: node --test tools/test/core/a6-ui.test.mjs
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createModel } from '../../sim/roast-model.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const require = createRequire(import.meta.url);
let chromium;
try { ({ chromium } = require('playwright')); } catch { ({ chromium } = require('/opt/node-tools/node_modules/playwright')); }
const shots = path.join(root, 'test-results/a6'); fs.mkdirSync(shots, { recursive: true });
const HTML = fs.readFileSync(path.join(root, 'app/index.html'), 'utf8');
const APP = pathToFileURL(path.join(root, 'app/index.html')).href;
const URL_ = 'https://roast.example/';
let browser;
before(async () => { browser = await chromium.launch(); });
after(async () => { await browser?.close(); });
let _uq = 0; const uniq = () => `${Date.now().toString(36)}${(++_uq).toString(36)}${Math.random().toString(36).slice(2, 6)}`;   // 一時ファイル名を、並列実行でも重ならないように
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function waitFor(fn, label, ms = 8000) { const t0 = Date.now(); for (;;) { const v = await fn(); if (v) return v; if (Date.now() - t0 > ms) throw new Error('timeout: ' + label); await sleep(50); } }

// ---------- 試験データ ----------
const r1 = x => Math.round(x * 10) / 10;
// シミュレーターのモデルで schema 2 の記録を作る（投入 t=0、series は -30 から）。dropT を渡すとその秒で排出、なければ 1ハゼ終了の 70 秒後
function simRec({ id, beanId = 'b1', beanName = 'エチオピア G1', profile = 'drum', h = 0.003, seed = 1, startedAt, dropT = null, degree = '中煎り' }) {
  const m = createModel({ profile, seed, noise: 0.3, chargeAt: 40, outlierP: 0, h });
  const S = [];
  for (;;) { const s = m.step({ fire: 2, damper: 1 }); S.push(s); const tr = m.truth(); if (tr.chargeT != null) { const end = dropT != null ? tr.chargeT + dropT : tr.fc1eT != null ? tr.fc1eT + 70 : null; if (end != null && s.k >= end) break; } if (s.k > 3000) throw new Error('模擬が終わらない'); }
  const tr = m.truth(), c0 = tr.chargeT, dropK = S[S.length - 1].k, drop = dropK - c0;
  const rows = S.filter(s => s.k >= c0 - 30 && s.k <= dropK);
  const data = { c1: rows.map(s => Math.round(s.v[0] * 10)), c2: rows.map(s => Math.round(s.v[1] * 10)), c3: rows.map(s => Math.round(s.v[2] * 10)) };
  const fc1 = tr.fc1T != null ? tr.fc1T - c0 : null, tp = tr.tpT != null ? tr.tpT - c0 : null;
  const events = []; if (tp != null && profile === 'drum') events.push({ type: 'tp', t: tp, auto: true }); if (fc1 != null) events.push({ type: 'fc1', t: fc1 }); events.push({ type: 'drop', t: drop });
  const points = rows.filter(s => { const t = s.k - c0; return t >= 0 && t % 5 === 0; }).map(s => ({ t: s.k - c0, temp: r1(s.v[0]) })); points.push({ t: drop, temp: r1(rows[rows.length - 1].v[0]) });
  return { schema: 2, id, beanId, beanName, origin: 'エチオピア', process: 'ウォッシュト', greenWeight: 200, roastedWeight: 172, degree, roomTemp: 20, weather: null, interval: 30, initial: { fire: '強', damper: '1/4', rpm: '7' },
    startedAt, dropTime: drop, events, changes: [], memo: '', tasting: null, savedAt: startedAt + 900000, source: 'sim', device: { model: 'RL-SIM', fw: 'sim', amp: 'sim', id: 'sim' },
    channels: [{ key: 'c1', role: 'bt', name: '豆温度', color: '#C2410C', offset: 0 }, { key: 'c2', role: 'et', name: '排気', color: '#0F766E', offset: 0 }, { key: 'c3', role: 'amb', name: '外気温', color: '#6B7280', offset: 0 }],
    primary: 'c1', series: { dt: 1, start: -30, scale: 10, data }, gaps: [], roasterType: profile, rorConfig: { method: 'lsq', window: profile === 'tenami' ? 60 : 30, smooth: 5 }, points };
}
// 手入力（v1 形式。schema なし）の記録
function v1Rec({ id, beanId = 'b1', beanName = 'エチオピア G1', startedAt, scale = 1 }) {
  const pts = [[0, 195], [30, 150], [60, 118], [90, 103], [120, 112], [150, 128], [180, 142], [240, 163], [300, 178], [360, 189], [420, 196], [480, 203], [540, 208]].map(([t, v]) => ({ t, temp: r1(t === 0 ? v : v * scale) }));
  return { id, beanId, beanName, origin: 'エチオピア', process: 'ウォッシュト', greenWeight: 200, roastedWeight: 170, degree: '中浅煎り', roomTemp: 18, weather: '晴れ', interval: 30, initial: { fire: '中', damper: '1/2', rpm: '7' },
    startedAt, dropTime: 540, points: pts.map(p => ({ ...p, ror: null })), events: [{ type: 'fc1', t: 450 }, { type: 'drop', t: 540 }], changes: [], memo: '手入力', tasting: null, savedAt: startedAt + 700000 };
}
const D0 = new Date('2026-11-20T09:00:00+09:00').getTime();
const DAY = 86400000;
function worldDrum() {
  const roasts = [
    simRec({ id: 'r1', h: 0.0033, seed: 2, startedAt: D0 }),
    simRec({ id: 'r2', h: 0.0027, seed: 3, startedAt: D0 + DAY, degree: '中深煎り' }),
    v1Rec({ id: 'r3', startedAt: D0 + 2 * DAY }),
    simRec({ id: 'r4', h: 0.0030, seed: 4, startedAt: D0 + 3 * DAY }),
    { ...v1Rec({ id: 'r5', startedAt: D0 - 2 * DAY }), beanId: undefined, beanName: '豆なしの記録' },
  ];
  const beans = [{ id: 'b1', name: 'エチオピア G1', origin: 'エチオピア', process: 'ウォッシュト', shop: '焙煎所A', memo: '', createdAt: D0 - DAY, future: { keep: 1 } }];
  return { roasts, beans };
}
const settingsFor = (profile, extra = {}) => ({ conn: { type: 'sim', host: '' }, roasterType: profile, rorWindowAuto: profile === 'tenami' ? 60 : 30, sim: { speed: 20, profile, seed: 1, noise: 0.3, chargeAfter: 30 }, ...extra });

async function open({ world, settings = settingsFor('drum'), clock = false, viewport = { width: 390, height: 900 }, scheme = 'light', html = null, db = null } = {}) {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: 1, colorScheme: scheme, acceptDownloads: true });
  if (db) {
    await ctx.route('**/*', route => { const u = route.request().url(); if (u === URL_ || u.startsWith(URL_ + '?')) return route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: html || HTML }); return route.abort(); });
    await ctx.exposeFunction('__dbList', async col => [...db.docs].filter(([k]) => k.startsWith(col + '/')).map(([k, v]) => ({ id: k.slice(col.length + 1), json: v })));
    await ctx.exposeFunction('__dbGet', p => db.docs.has(p) ? db.docs.get(p) : null);
    await ctx.exposeFunction('__dbSet', (p, json) => { if (db.fail) return { err: 'network' }; db.docs.set(p, json); db.sets.push(p); return { ok: true }; });
    await ctx.exposeFunction('__dbDel', p => { if (db.fail) return { err: 'network' }; db.docs.delete(p); db.deletes.push(p); return { ok: true }; });
    await ctx.addInitScript(() => {
      const database = {
        collection: col => ({ get: async () => ({ docs: (await window.__dbList(col)).map(d => ({ id: d.id, data: () => JSON.parse(d.json) })) }) }),
        doc: p => ({
          get: async () => { const j = await window.__dbGet(p); return { exists: j != null, id: p.split('/').pop(), data: () => (j == null ? undefined : JSON.parse(j)) }; },
          set: async o => { const r = await window.__dbSet(p, JSON.stringify(o)); if (r.err) throw new Error(r.err); },
          delete: async () => { const r = await window.__dbDel(p); if (r.err) throw new Error(r.err); },
        }),
      };
      window.claude = { use: async n => (n === 'db' ? database : null) };
    });
  }
  if (world && !db) await ctx.addInitScript(([w, st]) => { if (!sessionStorage.getItem('__seeded')) { sessionStorage.setItem('__seeded', '1'); localStorage.setItem('roastlog.cache', JSON.stringify({ roasts: w.roasts, beans: w.beans, settings: st })); } }, [world, settings]);
  const page = await ctx.newPage(); const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push('console: ' + m.text()); });   // 外部フォントは取りに行かせない（route で止める）
  if (clock) await page.clock.install({ time: new Date('2026-11-29T09:00:00+09:00') });
  await page.goto(db ? URL_ : APP); await page.waitForFunction(() => document.querySelector('#modeChip')?.textContent !== '読み込み中');
  return { ctx, page, errors };
}
async function run(page, ms, step = 1000) { for (let t = 0; t < ms; t += step) await page.clock.runFor(Math.min(step, ms - t)); }
async function until(page, fn, label, maxMs = 120000, step = 500) { for (let t = 0; t < maxMs; t += step) { if (await page.evaluate(fn)) return t; await page.clock.runFor(step); } throw new Error('timeout: ' + label); }
const beanRefs = (page, id = 'b1') => page.evaluate(id => JSON.parse(JSON.stringify(window.__roastlog.S.beans.find(b => b.id === id).refs || null)), id);
const lsCache = page => page.evaluate(() => JSON.parse(localStorage.getItem('roastlog.cache')));
const openDetail = async (page, id) => { await page.evaluate(id => { window.__roastlog.S.detailId = id; window.__roastlog.show('detail'); }, id); await page.waitForSelector('#dBest'); };
const toastTexts = page => page.$$eval('.toast', els => els.map(e => e.textContent));

// ============ 登録・入れ替え・名前・並べ替え・外す・削除時の掃除（ローカル保存）============
test('ベストの登録: 名前は任意（空なら ベスト1〜3）。4 つ目は入れ替え先を選ぶ。豆の無い記録は登録できない', async () => {
  const { ctx, page, errors } = await open({ world: worldDrum() });
  // 豆が無い記録
  await openDetail(page, 'r5');
  assert.match(await page.textContent('#dBest'), /豆の登録がないため、ベストに登録できません/);
  assert.equal(await page.isDisabled('#dBest [data-action="best-add"]'), true);
  assert.equal((await lsCache(page)).beans[0].refs, undefined, '何も登録されない');
  // 1 つ目: 名前なし
  await openDetail(page, 'r1');
  await page.click('#dBest [data-action="best-add"]');
  assert.ok(await page.isVisible('#bestSheet'));
  assert.equal(await page.getAttribute('#bsName', 'maxlength'), '20');
  await page.click('#bestSheet [data-r="1"]');
  await waitFor(async () => (await beanRefs(page)) !== null, '保存');
  let refs = await beanRefs(page); assert.equal(refs.length, 1); assert.equal(refs[0].roastId, 'r1'); assert.equal(refs[0].label, '');
  assert.match(await page.textContent('#dBest'), /ベスト1（メイン）/);
  assert.match(await page.textContent('#dBest'), /1\/3/);
  assert.deepEqual((await lsCache(page)).beans[0].refs.map(x => x.roastId), ['r1'], '端末の保存にも入る');
  assert.deepEqual((await lsCache(page)).beans[0].future, { keep: 1 }, '未知の項目は残る');
  // 2 つ目: 名前つき（20 字まで）
  await openDetail(page, 'r2');
  await page.click('#dBest [data-action="best-add"]');
  await page.fill('#bsName', '甘くてなめらかな中深煎りのベストです、とても長い名前');
  assert.equal((await page.inputValue('#bsName')).length, 20, '入力は 20 字まで');
  await page.click('#bestSheet [data-r="1"]');
  await waitFor(async () => (await beanRefs(page)).length === 2, '2 つ目');
  refs = await beanRefs(page); assert.equal(Array.from(refs[1].label).length, 20);
  // 3 つ目（手入力の v1 記録）
  await openDetail(page, 'r3');
  await page.click('#dBest [data-action="best-add"]'); await page.fill('#bsName', '手入力のころ'); await page.click('#bestSheet [data-r="1"]');
  await waitFor(async () => (await beanRefs(page)).length === 3, '3 つ目');
  // 4 つ目: 入れ替え先を選ぶ。選ぶまで登録できない
  await openDetail(page, 'r4');
  assert.match(await page.textContent('#dBest'), /満杯/);
  await page.click('#dBest [data-action="best-add"]');
  assert.equal(await page.locator('#bestSheet input[name="bsRep"]').count(), 3);
  assert.equal(await page.isDisabled('#bsOk'), true, '入れ替え先を選ぶまで押せない');
  await page.screenshot({ path: path.join(shots, 'best-sheet-replace.png') });
  assert.equal((await beanRefs(page)).length, 3);
  await page.check('#bestSheet input[name="bsRep"][value="1"]');
  assert.equal(await page.isDisabled('#bsOk'), false);
  assert.equal(await page.getAttribute('#bsName', 'placeholder'), 'ベスト2');
  await page.click('#bestSheet [data-r="1"]');
  await waitFor(async () => (await beanRefs(page)).some(x => x.roastId === 'r4'), '入れ替え');
  refs = await beanRefs(page);
  assert.deepEqual(refs.map(x => x.roastId), ['r1', 'r4', 'r3'], '同じ位置に入る（r2 は外れる）');
  assert.ok((await toastTexts(page)).some(t => /入れ替えて登録/.test(t)));
  // シートの「やめる」は何もしない
  await openDetail(page, 'r2'); await page.click('#dBest [data-action="best-add"]'); await page.click('#bestSheet [data-r="0"]');
  assert.equal((await beanRefs(page)).length, 3);
  assert.deepEqual(errors, []); await ctx.close();
});

test('豆の管理: ベスト一覧（名前・日付・焙煎度・総時間・1ハゼ）と、名前を変える・並べ替え・外す', async () => {
  const w = worldDrum(); w.beans[0].refs = [{ roastId: 'r1', label: '', addedAt: 1 }, { roastId: 'r2', label: '甘め', addedAt: 2 }, { roastId: 'r3', label: '', addedAt: 3 }];
  const { ctx, page, errors } = await open({ world: w });
  await page.click('[data-action="go"][data-to="beans"]');
  const items = page.locator('ul.bests li'); assert.equal(await items.count(), 3);
  const t0 = await items.nth(0).textContent();
  assert.match(t0, /ベスト1/); assert.match(t0, /メイン/); assert.match(t0, /2026\/11\/20/); assert.match(t0, /中煎り/); assert.match(t0, /総 \d+:\d\d/); assert.match(t0, /1ハゼ \d+:\d\d/);
  assert.match(await items.nth(1).textContent(), /甘め/); assert.match(await items.nth(1).textContent(), /中深煎り/);
  assert.match(await items.nth(2).textContent(), /中浅煎り/, '手入力の記録も');
  await page.screenshot({ path: path.join(shots, 'beans-bests.png'), fullPage: true });
  // 名前を変える
  await items.nth(0).locator('[data-action="best-rename"]').click();
  assert.equal(await page.inputValue('#isInput'), '');
  await page.fill('#isInput', '本命'); await page.click('#renameSheet [data-r="1"]');
  await waitFor(async () => (await beanRefs(page))[0].label === '本命', '名前');
  assert.match(await page.locator('ul.bests li').nth(0).textContent(), /本命/);
  // 並べ替え: 3 番目を 1 つ前へ → 2 番目、もう一度 → メイン
  await page.locator('ul.bests li').nth(2).locator('[data-action="best-up"]').click();
  await waitFor(async () => (await beanRefs(page))[1].roastId === 'r3', '並べ替え');
  await page.locator('ul.bests li').nth(1).locator('[data-action="best-up"]').click();
  await waitFor(async () => (await beanRefs(page))[0].roastId === 'r3', 'メイン');
  assert.deepEqual((await beanRefs(page)).map(x => x.roastId), ['r3', 'r1', 'r2']);
  assert.match(await page.locator('ul.bests li').nth(0).textContent(), /メイン/);
  assert.equal(await page.locator('ul.bests li').nth(0).locator('[data-action="best-up"]').isDisabled(), true, '先頭の「前へ」は押せない');
  assert.equal(await page.locator('ul.bests li').nth(2).locator('[data-action="best-down"]').isDisabled(), true);
  // 外す（確認つき）
  await page.locator('ul.bests li').nth(1).locator('[data-action="best-remove"]').click();
  await page.click('.overlay [data-r="0"]'); assert.equal((await beanRefs(page)).length, 3, 'やめれば残る');
  await page.locator('ul.bests li').nth(1).locator('[data-action="best-remove"]').click();
  await page.click('.overlay [data-r="1"]');
  await waitFor(async () => (await beanRefs(page)).length === 2, '外す');
  assert.deepEqual((await beanRefs(page)).map(x => x.roastId), ['r3', 'r2']);
  assert.ok(await page.locator('[data-view="home"]').count());   // 記録そのものは消えない
  assert.equal((await lsCache(page)).roasts.length, 5);
  // 豆の編集でも refs は消えない
  await page.click('[data-action="edit-bean"]'); await page.fill('#bShop', '焙煎所B'); await page.click('[data-action="save-bean"]');
  await waitFor(async () => (await lsCache(page)).beans[0].shop === '焙煎所B', '編集');
  assert.equal((await beanRefs(page)).length, 2);
  assert.deepEqual(errors, []); await ctx.close();
});

test('記録を削除すると、豆のベストからも外れる（確認に書く）', async () => {
  const w = worldDrum(); w.beans[0].refs = [{ roastId: 'r1', label: '', addedAt: 1 }, { roastId: 'r2', label: '', addedAt: 2 }];
  const { ctx, page, errors } = await open({ world: w });
  await openDetail(page, 'r1'); await page.click('[data-action="delete-roast"]');
  assert.match(await page.textContent('.overlay .sheet'), /ベスト1」に登録されているので、ベストからも外れます/);
  await page.click('.overlay [data-r="1"]');
  await waitFor(async () => (await lsCache(page)).roasts.length === 4, '削除');
  const b = (await lsCache(page)).beans[0];
  assert.deepEqual(b.refs.map(x => x.roastId), ['r2']); assert.deepEqual(b.future, { keep: 1 });
  // 豆の管理の表示も更新されている
  await page.evaluate(() => window.__roastlog.show('beans'));
  assert.equal(await page.locator('ul.bests li').count(), 1);
  assert.deepEqual(errors, []); await ctx.close();
});

// ============ 焙煎中の重ね表示 ============
async function setupToRoast(page, { pick = null } = {}) {
  await page.click('[data-action="new-roast"]');
  assert.equal(await page.inputValue('#suBean'), 'b1', '前回の豆が選ばれている');
  if (pick) await pick();
  await page.fill('#suGreen', '200');
  await page.click('[data-action="to-roast"]');
  await page.waitForSelector('[data-view="roast"]:not([hidden])');
}

for (const type of ['drum', 'tenami']) {
  test(`焙煎中の重ね表示（${type}）: 準備でメインが既定 → 選び直し → 点線・凡例・差（温度と時間）→ 再読み込みで残る`, async () => {
    const w = worldDrum();
    if (type === 'tenami') { w.roasts = [simRec({ id: 'r1', profile: 'tenami', h: 0.0033, seed: 2, startedAt: D0 }), v1Rec({ id: 'r3', startedAt: D0 + 2 * DAY }), simRec({ id: 'r4', profile: 'tenami', h: 0.0028, seed: 4, startedAt: D0 + 3 * DAY })]; }
    w.beans[0].refs = [{ roastId: 'r1', label: '', addedAt: 1 }, { roastId: 'r3', label: '手入力', addedAt: 2 }];
    const { ctx, page, errors } = await open({ world: w, settings: settingsFor(type), clock: true });
    await page.click('[data-action="new-roast"]');
    // 準備: メインが既定で選ばれている
    assert.deepEqual(await page.evaluate(() => window.__roastlog.S.ovSel), ['r1']);
    assert.ok(await page.isChecked('#suOvBest input[data-ov="r1"]'));
    assert.equal(await page.isChecked('#suOvBest input[data-ov="r3"]'), false);
    assert.match(await page.textContent('#suOvBest'), /ベスト1/); assert.match(await page.textContent('#suOvBest'), /手入力/);
    assert.match(await page.textContent('#suOvBest input[data-ov="r1"] ~ .tag, #suOvBest .ov-row:first-child .tag'), /メイン/);
    // 2 つ目に手入力のベスト、その他の記録から 3 つ目、4 つ目は選べない
    await page.check('#suOvBest input[data-ov="r3"]');
    await page.evaluate(() => { document.querySelector('#suOvMore').open = true; });
    await page.check('#suOvOther input[data-ov="r4"]');
    assert.deepEqual(await page.evaluate(() => window.__roastlog.S.ovSel), ['r1', 'r3', 'r4']);
    assert.equal(await page.locator('#suOv input[type=checkbox][data-ov]:not(:checked)').evaluateAll(els => els.every(e => e.disabled)), true, '3 つ選んだら残りは選べない');
    await page.screenshot({ path: path.join(shots, `setup-overlay-${type}.png`), fullPage: true });
    // 外して 2 つ（メイン + 手入力）にする
    await page.uncheck('#suOvOther input[data-ov="r4"]');
    assert.deepEqual(await page.evaluate(() => window.__roastlog.S.ovSel), ['r1', 'r3']);
    // 豆を変えて戻すと、既定（メイン）に戻る
    await page.selectOption('#suBean', '__new'); assert.deepEqual(await page.evaluate(() => window.__roastlog.S.ovSel), []);
    await page.selectOption('#suBean', 'b1'); assert.deepEqual(await page.evaluate(() => window.__roastlog.S.ovSel), ['r1']);
    await page.check('#suOvBest input[data-ov="r3"]');
    await page.fill('#suGreen', '200'); await page.click('[data-action="to-roast"]');
    await page.waitForSelector('[data-view="roast"]:not([hidden])');
    // draft に保存される
    await waitFor(() => page.evaluate(() => !!localStorage.getItem('roastlog.draft')), '下書きの保存');
    assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem('roastlog.draft')).overlay), ['r1', 'r3']);
    assert.equal(await page.isVisible('#ovDiff'), false, '投入前は差を出さない');
    // 自動投入 → 時間が進む
    await until(page, () => !!window.__roastlog.S.draft.startedAt, '自動投入', 200000);
    const target = type === 'drum' ? 300 : 330;
    for (let i = 0; i < 600; i++) { const t = await page.evaluate(() => (window.__roastlog.S.live || {}).lastT); if (t >= target) break; await page.clock.runFor(1000); }
    // 差の表示
    await page.waitForSelector('#ovDiff:not([hidden])');
    const diff = await page.textContent('#ovDiff');
    assert.match(diff, /ベスト1より [+-]\d+\.\d℃/, diff);
    if (type === 'tenami') { // 手網は中点が自動で付かない: 中点を押すまでは温度差だけ（「早い・遅い」を出さない）
      assert.ok(!/早い|遅い|ほぼ同じ時刻/.test(diff), `中点前は温度差だけ: ${diff}`);
      assert.equal(await page.evaluate(() => window.__roastlog.S.draft.events.some(e => e.type === 'tp')), false);
      await page.click('[data-ev="tp"]'); await run(page, 2000);
      await page.waitForFunction(() => /早い|遅い|ほぼ同じ時刻/.test(document.querySelector('#ovDiff')?.textContent || ''));
    }
    const diff2 = await page.textContent('#ovDiff');
    assert.match(diff2, /（(\d+分)?\d+秒(早い|遅い)）|ほぼ同じ時刻/, `時間差: ${diff2}`);
    // 凡例: 重ねる記録の名前（2 つ）。タップで表示切替
    const legs = page.locator('#liveLegend .lg.ov'); assert.equal(await legs.count(), 2);
    assert.match(await legs.nth(0).textContent(), /ベスト1/); assert.match(await legs.nth(1).textContent(), /手入力/);
    await legs.nth(1).click();
    assert.ok(await page.locator('#liveLegend .lg.ov').nth(1).evaluate(e => e.classList.contains('off')), '隠せる');
    assert.ok(await page.evaluate(() => [...document.querySelectorAll('#liveLegend .lg.ov')].every(e => e.getAttribute('aria-pressed') !== null)));
    await page.locator('#liveLegend .lg.ov').nth(1).click();
    assert.equal(await page.locator('#liveLegend .lg.ov.off').count(), 0, '戻せる');
    // 点線がグラフに出ている（重ね色のピクセルがある）。排気（ET）の線は隠して数える（色が離れていることの確認も兼ねる）
    await page.click('#liveLegend [data-lg="c2"]');
    const px = await page.evaluate(() => { const cv = document.querySelector('#liveChart'), c = cv.getContext('2d'), d = c.getImageData(0, 0, cv.width, cv.height).data; const col = getComputedStyle(document.documentElement).getPropertyValue('--ov1').trim(); const n = parseInt(col.slice(1), 16), R = n >> 16, G = (n >> 8) & 255, B = n & 255; let k = 0; for (let i = 0; i < d.length; i += 4) if (Math.abs(d[i] - R) < 40 && Math.abs(d[i + 1] - G) < 40 && Math.abs(d[i + 2] - B) < 40 && d[i + 3] > 80) k++; return k; });
    assert.ok(px > 200, `重ねる線のピクセル ${px}`);
    await page.click('#liveLegend [data-lg="c2"]');
    await page.screenshot({ path: path.join(shots, `roasting-overlay-${type}.png`), fullPage: true });
    // 再読み込み → 続ける → 重ね表示が残る
    const pre = await page.evaluate(() => ({ ls: !!localStorage.getItem('roastlog.draft'), st: window.__roastlog.S.draft && window.__roastlog.S.draft.status, v: window.__roastlog.S.view }));
    await page.reload(); await page.waitForFunction(() => document.querySelector('#modeChip')?.textContent !== '読み込み中');
    assert.ok(await page.evaluate(() => !!window.__roastlog.S.draft), 'リロード後も下書きがある（前: ' + JSON.stringify(pre) + '）');
    assert.deepEqual(await page.evaluate(() => window.__roastlog.S.draft.overlay), ['r1', 'r3'], 'draft の選択が残る');
    await page.click('[data-action="resume"]'); await page.waitForSelector('[data-view="roast"]:not([hidden])');
    await run(page, 3000);
    assert.equal(await page.locator('#liveLegend .lg.ov').count(), 2);
    await page.waitForSelector('#ovDiff:not([hidden])');
    assert.match(await page.textContent('#ovDiff'), /ベスト1より/);
    assert.deepEqual(errors, []); await ctx.close();
  });
}

test('性能: 重ね 3 本（各 900 点超）＋焙煎 900 点で updateGauges は 1 回 2ms 未満。描画は min/max バケット', async () => {
  const w = worldDrum();
  w.roasts = [simRec({ id: 'r1', h: 0.0033, seed: 2, startedAt: D0, dropT: 940 }), simRec({ id: 'r2', h: 0.0027, seed: 3, startedAt: D0 + DAY, dropT: 940 }), simRec({ id: 'r4', h: 0.003, seed: 4, startedAt: D0 + 3 * DAY, dropT: 940 })];
  w.beans[0].refs = ['r1', 'r2', 'r4'].map((id, i) => ({ roastId: id, label: '', addedAt: i }));
  const { ctx, page, errors } = await open({ world: w, clock: true });
  assert.ok(w.roasts.every(r => r.series.data.c1.length > 950));
  await page.click('[data-action="new-roast"]');
  await page.check('#suOvBest input[data-ov="r2"]'); await page.check('#suOvBest input[data-ov="r4"]');
  assert.deepEqual(await page.evaluate(() => window.__roastlog.S.ovSel), ['r1', 'r2', 'r4']);
  await page.fill('#suGreen', '200'); await page.click('[data-action="to-roast"]');
  await until(page, () => !!window.__roastlog.S.draft.startedAt, '自動投入', 200000);
  for (let i = 0; i < 400; i++) { const t = await page.evaluate(() => (window.__roastlog.S.live || {}).lastT); if (t >= 905) break; await page.clock.runFor(1000); }
  await page.waitForSelector('#ovDiff:not([hidden])');
  const n = await page.evaluate(() => window.__roastlog.S.draft.series.data.c1.length); assert.ok(n >= 900, `焙煎の点 ${n}`);
  // 実時間の計測（page.clock は performance.now も止めるので、node 側の時計で 300 回ぶんをはかる）
  const t0 = process.hrtime.bigint();
  await page.evaluate(() => { for (let i = 0; i < 300; i++) window.__roastlog.updateGauges(); });
  const per = Number(process.hrtime.bigint() - t0) / 1e6 / 300;
  assert.ok(per < 2, `updateGauges 1 回 ${per.toFixed(3)}ms（重ね 3 本）`);
  // 描画もバケット方式: 1 回の drawChart が極端に遅くない
  const t1 = process.hrtime.bigint();
  await page.evaluate(() => { for (let i = 0; i < 30; i++) window.__roastlog.drawLive(true); });
  const perD = Number(process.hrtime.bigint() - t1) / 1e6 / 30;
  assert.ok(perD < 25, `drawLive 1 回 ${perD.toFixed(1)}ms`);
  console.log(`# 性能: updateGauges ${per.toFixed(3)}ms / drawLive ${perD.toFixed(1)}ms（重ね 3 本・焙煎 ${n} 点）`);
  assert.deepEqual(errors, []); await ctx.close();
});

test('RoR の重ね表示は設定で切り替え（初期はオフ）。設定は保存され、バックアップに入る', async () => {
  const w = worldDrum(); w.beans[0].refs = [{ roastId: 'r1', label: '', addedAt: 1 }];
  const { ctx, page, errors } = await open({ world: w, clock: true });
  await page.click('[data-action="go"][data-to="settings"]');
  assert.equal(await page.isChecked('#sOvRor'), false, '初期はオフ');
  await page.check('#sOvRor'); await page.click('[data-action="save-settings"]');
  await waitFor(async () => (await lsCache(page)).settings.overlayRor === true, '保存');
  await page.click('[data-action="go"][data-to="home"]:visible');
  await page.click('[data-action="new-roast"]'); await page.fill('#suGreen', '200'); await page.click('[data-action="to-roast"]');
  await until(page, () => !!window.__roastlog.S.draft.startedAt, '投入', 200000);
  for (let i = 0; i < 300; i++) { const t = await page.evaluate(() => (window.__roastlog.S.live || {}).lastT); if (t >= 240) break; await page.clock.runFor(1000); }
  // RoR の点線（--ov1 のうすい線）が描かれる: オフのときよりピクセルが増える
  const count = () => page.evaluate(() => { const cv = document.querySelector('#liveChart'), c = cv.getContext('2d'), d = c.getImageData(0, 0, cv.width, cv.height).data; const col = getComputedStyle(document.documentElement).getPropertyValue('--ov1').trim(); const n = parseInt(col.slice(1), 16), R = n >> 16, G = (n >> 8) & 255, B = n & 255; let k = 0; for (let i = 0; i < d.length; i += 4) if (Math.abs(d[i] - R) < 60 && Math.abs(d[i + 1] - G) < 60 && Math.abs(d[i + 2] - B) < 60 && d[i + 3] > 40) k++; return k; });
  const withRor = await count();
  await page.evaluate(() => { window.__roastlog.S.settings.overlayRor = false; window.__roastlog.drawLive(true); });
  const without = await count();
  assert.ok(withRor > without + 30, `RoR あり ${withRor} / なし ${without}`);
  assert.deepEqual(errors, []); await ctx.close();
});

// ============ 焙煎後の見比べ ============
test('詳細の「ベストと比べる」: 点線のグラフと、差の表（総時間・中点・1ハゼ・発達・排出温度）', async () => {
  const w = worldDrum(); w.beans[0].refs = [{ roastId: 'r1', label: '', addedAt: 1 }, { roastId: 'r2', label: '甘め', addedAt: 2 }, { roastId: 'r3', label: '', addedAt: 3 }];
  const { ctx, page, errors } = await open({ world: w });
  await openDetail(page, 'r4');
  assert.equal(await page.isVisible('#dCmp'), false);
  await page.click('[data-action="best-compare"]');
  await page.waitForSelector('#cmpTable');
  const head = await page.textContent('#cmpTable thead'); assert.match(head, /この記録/); assert.match(head, /ベスト1/); assert.match(head, /甘め/); assert.match(head, /ベスト3/);
  const rows = await page.$$eval('#cmpTable tbody tr', trs => trs.map(t => ({ k: t.dataset.k, cells: [...t.querySelectorAll('td')].map(td => td.textContent.trim()) })));
  assert.deepEqual(rows.map(r => r.k), ['total', 'tp', 'fc', 'fcTemp', 'dev', 'dtr', 'dropTemp']);
  // 表の差が、ページが計算した stats と同じ
  const exp = await page.evaluate(() => { const R = window.__roastlog.S.roasts; const f = id => { const r = R.find(x => x.id === id); return { total: r.dropTime, fc: r.events.find(e => e.type === 'fc1').t }; }; return { a: f('r4'), b: f('r1') }; });
  const total = rows.find(r => r.k === 'total'); const d = exp.a.total - exp.b.total;
  const fm = s => `${Math.floor(Math.abs(s) / 60)}:${String(Math.abs(s) % 60).padStart(2, '0')}`;
  assert.match(total.cells[1], new RegExp(fm(exp.a.total))); assert.match(total.cells[2], new RegExp(fm(exp.b.total)));
  assert.match(total.cells[2], d === 0 ? /差 ±0/ : new RegExp('差 ' + (d > 0 ? '\\+' : '-') + fm(d)), `総時間の差 ${total.cells[2]} (期待 ${d})`);
  assert.ok(rows.every(r => r.cells.length === 5));
  assert.match(rows.find(r => r.k === 'dtr').cells[1], /%/); assert.match(rows.find(r => r.k === 'dropTemp').cells[1], /℃/);
  assert.match(rows.find(r => r.k === 'tp').cells[4], /1:30/, '手入力のベストは谷の最小点を中点とみなす');
  // 凡例とグラフ
  assert.equal(await page.locator('#detailLegend .lg.ov').count(), 3);
  await page.locator('#detailLegend .lg.ov').nth(2).click(); assert.ok(await page.locator('#detailLegend .lg.ov').nth(2).evaluate(e => e.classList.contains('off')));
  await page.locator('#detailLegend .lg.ov').nth(2).click();
  // カーソルに重ねる記録の値
  const box = await page.locator('#detailChart').boundingBox(); await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.5);
  assert.match(await page.textContent('#detailCursor'), /ベスト1 [\d.]+℃/);
  await page.evaluate(() => window.scrollTo(0, 0)); await page.waitForTimeout(100);
  await page.screenshot({ path: path.join(shots, 'detail-compare-drum.png'), fullPage: true });
  // もう一度押すと元に戻る
  await page.click('[data-action="best-compare"]'); assert.equal(await page.isVisible('#dCmp'), false); assert.equal(await page.locator('#detailLegend .lg.ov').count(), 0);
  // ベスト自身の詳細: 自分以外のベストと比べる。ベストが他に無ければ案内
  await openDetail(page, 'r1'); await page.click('[data-action="best-compare"]'); assert.equal(await page.locator('#cmpTable thead th').count(), 4, 'この記録 + ほか 2 つ + 項目名');
  await openDetail(page, 'r5'); assert.equal(await page.locator('[data-action="best-compare"]').count(), 0);
  assert.deepEqual(errors, []); await ctx.close();
});

test('ベストが 1 つだけの豆: 自分がそのベストなら比べる相手がない旨を出す', async () => {
  const w = worldDrum(); w.beans[0].refs = [{ roastId: 'r1', label: '', addedAt: 1 }];
  const { ctx, page, errors } = await open({ world: w });
  await openDetail(page, 'r1'); assert.match(await page.textContent('#dBest'), /比べられるベストがありません/);
  assert.equal(await page.locator('[data-action="best-compare"]').count(), 0);
  assert.deepEqual(errors, []); await ctx.close();
});

// 実際に焙煎して保存 → 詳細で見比べ（ドラム）
test('通し: 登録 → 準備で既定選択 → 焙煎しながら差 → 保存 → 詳細で見比べ', async () => {
  const w = worldDrum(); w.beans[0].refs = [{ roastId: 'r1', label: 'いつもの', addedAt: 1 }];
  const { ctx, page, errors } = await open({ world: w, clock: true });
  await setupToRoast(page);
  assert.deepEqual(await page.evaluate(() => window.__roastlog.S.draft.overlay), ['r1']);
  await until(page, () => !!window.__roastlog.S.draft.startedAt, '自動投入', 200000);
  await until(page, () => window.__roastlog.Sources.active.truth().fc1T != null, '1ハゼ', 800000, 1000);
  await run(page, 2000);
  await page.waitForSelector('#ovDiff:not([hidden])'); assert.match(await page.textContent('#ovDiff'), /いつものより [+-]\d+\.\d℃/);
  await page.click('[data-ev="fc1"]');
  await until(page, () => { const t = window.__roastlog.Sources.active.truth(); return t.fc1eT != null && t.now - t.fc1eT > 70; }, '1ハゼ終了後', 400000, 1000);
  await page.click('[data-ev="drop"]'); await page.click('.overlay [data-r="1"]');
  await page.waitForSelector('[data-view="finish"]:not([hidden])');
  await page.fill('#fRoasted', '172'); await page.click('[data-action="save-finish"]');
  await page.waitForSelector('[data-view="detail"]:not([hidden])'); await run(page, 500);
  const rec = await page.evaluate(() => JSON.parse(localStorage.getItem('roastlog.cache')).roasts.find(r => r.source === 'sim' && r.startedAt > 1.78e12));
  assert.ok(rec, '保存された'); assert.equal('overlay' in rec, false, '重ね表示の選択は記録に入れない');
  await page.click('[data-action="best-add"]'); await page.fill('#bsName', '2回目'); await page.click('#bestSheet [data-r="1"]');
  await waitFor(async () => (await beanRefs(page)).length === 2, '登録');
  await page.waitForSelector('[data-action="best-compare"]'); await page.click('[data-action="best-compare"]');
  await page.waitForSelector('#cmpTable');
  assert.match(await page.textContent('#cmpTable thead'), /いつもの/);
  assert.equal(await page.locator('#detailLegend .lg.ov').count(), 1, '自分以外のベスト 1 つ');
  assert.deepEqual(errors, []); await ctx.close();
});

// ============ claude.ai の db（モック）============
const makeDb = (initial = {}) => ({ docs: new Map(Object.entries(initial).map(([k, v]) => [k, JSON.stringify(v)])), sets: [], deletes: [], fail: false });
const dbDoc = (db, p) => (db.docs.has(p) ? JSON.parse(db.docs.get(p)) : null);
const dbWorld = () => { const w = worldDrum(); const i = { 'config/app': settingsFor('drum') }; w.roasts.forEach(r => { i['roasts/' + r.id] = r; }); w.beans.forEach(b => { i['beans/' + b.id] = b; }); return i; };

test('claude.ai の db: 登録・名前・並べ替え・外す・記録の削除が db の豆の文書に保存され、再読み込みで残る', async () => {
  const db = makeDb(dbWorld());
  let { ctx, page, errors } = await open({ db });
  await openDetail(page, 'r1'); await page.click('[data-action="best-add"]'); await page.fill('#bsName', 'メイン豆'); await page.click('#bestSheet [data-r="1"]');
  await waitFor(() => dbDoc(db, 'beans/b1').refs?.length === 1, 'db に保存');
  assert.deepEqual(dbDoc(db, 'beans/b1').refs.map(x => [x.roastId, x.label]), [['r1', 'メイン豆']]);
  assert.deepEqual(dbDoc(db, 'beans/b1').future, { keep: 1 }, 'db の未知の項目も残る');
  await openDetail(page, 'r2'); await page.click('[data-action="best-add"]'); await page.click('#bestSheet [data-r="1"]');
  await openDetail(page, 'r3'); await page.click('[data-action="best-add"]'); await page.click('#bestSheet [data-r="1"]');
  await waitFor(() => dbDoc(db, 'beans/b1').refs?.length === 3, '3 つ');
  await ctx.close();
  // 再読み込み（新しい画面・端末の保存なし）→ db から refs が戻る
  ({ ctx, page, errors } = await open({ db }));
  const refs = await beanRefs(page); assert.deepEqual(refs.map(x => x.roastId), ['r1', 'r2', 'r3']);
  await page.click('[data-action="go"][data-to="beans"]'); assert.equal(await page.locator('ul.bests li').count(), 3);
  assert.match(await page.locator('ul.bests li').nth(0).textContent(), /メイン豆/);
  // 並べ替え・外す
  await page.locator('ul.bests li').nth(2).locator('[data-action="best-up"]').click();
  await waitFor(() => dbDoc(db, 'beans/b1').refs[1].roastId === 'r3', '並べ替えが db に');
  await page.locator('ul.bests li').nth(0).locator('[data-action="best-remove"]').click(); await page.click('.overlay [data-r="1"]');
  await waitFor(() => dbDoc(db, 'beans/b1').refs.length === 2, '外すが db に');
  // 記録を削除 → 豆の文書からも外れる
  await openDetail(page, 'r3'); await page.click('[data-action="delete-roast"]'); await page.click('.overlay [data-r="1"]');
  await waitFor(() => !db.docs.has('roasts/r3'), '記録の削除');
  await waitFor(() => dbDoc(db, 'beans/b1').refs.every(x => x.roastId !== 'r3'), '豆の文書から掃除');
  assert.deepEqual(dbDoc(db, 'beans/b1').refs.map(x => x.roastId), ['r2']);
  assert.deepEqual(errors, []); await ctx.close();
  // もう一度読み込んで、準備画面の既定がメイン
  ({ ctx, page, errors } = await open({ db, settings: settingsFor('drum') }));
  await page.click('[data-action="new-roast"]');
  assert.deepEqual(await page.evaluate(() => window.__roastlog.S.ovSel), ['r2']);
  assert.deepEqual(errors, []); await ctx.close();
});

test('claude.ai の db: 送れなかったときは送信待ち（pending）に積み、読み込めていない間は保存しない（A4/A5 の安全装置）', async () => {
  const db = makeDb(dbWorld());
  let { ctx, page, errors } = await open({ db });
  db.fail = true;
  await openDetail(page, 'r1'); await page.click('[data-action="best-add"]'); await page.click('#bestSheet [data-r="1"]');
  await waitFor(async () => (await toastTexts(page)).some(t => /claude\.ai に送れませんでした/.test(t)), '失敗の表示');
  assert.equal(dbDoc(db, 'beans/b1').refs, undefined, 'db は変わらない');
  assert.deepEqual((await page.evaluate(() => JSON.parse(localStorage.getItem('roastlog.pending')))).filter(p => p.col === 'beans').map(p => p.id), ['b1'], '送信待ち');
  db.fail = false; await page.evaluate(() => window.__roastlog.Store.flush());
  await waitFor(() => dbDoc(db, 'beans/b1').refs?.length === 1, '戻ったら送る');
  // 読み込めていない状態では登録を断る
  await page.evaluate(() => { window.__roastlog.S.loadFrom = 'cache'; });
  const before = db.docs.get('beans/b1');
  await openDetail(page, 'r2'); await page.click('[data-action="best-add"]');
  assert.equal(await page.locator('#bestSheet').count(), 0, '読み込めていない間は登録のシートも出さない');
  await sleep(300);
  assert.equal(db.docs.get('beans/b1'), before, '読み込めていない間は書かない');
  assert.ok((await toastTexts(page)).some(t => /読み込めるまで保存できません/.test(t)));
  assert.deepEqual(errors, []); await ctx.close();
});

// ============ 書き出し・読み込み ============
test('JSON の書き出し・読み込みで refs が保たれる。CSV にもベストの列。v1 の豆（refs なし）にも足せる', async () => {
  const w = worldDrum(); w.beans[0].refs = [{ roastId: 'r1', label: '本命', addedAt: 1, note: 'x' }, { roastId: 'r2', label: '', addedAt: 2 }];
  w.beans.push({ id: 'b9', name: 'v1 の豆', origin: '', process: '', shop: '', memo: '', createdAt: 1 });   // refs なし（v1 の豆）
  let { ctx, page, errors } = await open({ world: w });
  const [dl] = await Promise.all([page.waitForEvent('download'), page.evaluate(() => document.querySelector('[data-action="export-json"]') ? 0 : 0).then(async () => { await page.click('[data-action="go"][data-to="settings"]'); await page.click('[data-action="export-json"]'); })]);
  const file = path.join(shots, `_export-${process.pid}-${uniq()}.json`); await dl.saveAs(file);
  const data = JSON.parse(fs.readFileSync(file, 'utf8')); fs.unlinkSync(file);
  assert.equal(data.version, 2); assert.deepEqual(data.beans.find(b => b.id === 'b1').refs.map(x => [x.roastId, x.label, x.note]), [['r1', '本命', 'x'], ['r2', '', undefined]]);
  assert.equal(data.beans.find(b => b.id === 'b9').refs, undefined);
  // CSV
  const csvOne = await page.evaluate(() => 0);
  const [dl2] = await Promise.all([page.waitForEvent('download'), page.click('[data-action="csv-all"]')]);
  const f2 = path.join(shots, `_all-${process.pid}-${uniq()}.csv`); await dl2.saveAs(f2); const csv = fs.readFileSync(f2, 'utf8'); fs.unlinkSync(f2);
  assert.match(csv.split('\r\n')[0], /ベスト$/); const lines = csv.split('\r\n'); assert.ok(lines.some(l => /ベスト1：本命$/.test(l)), '名前つき'); assert.ok(lines.some(l => /ベスト2$/.test(l)), '名前なしは位置');
  await openDetail(page, 'r1');
  const [dl3] = await Promise.all([page.waitForEvent('download'), page.click('[data-action="csv-one"]')]);
  const f3 = path.join(shots, `_one-${process.pid}-${uniq()}.csv`); await dl3.saveAs(f3); assert.match(fs.readFileSync(f3, 'utf8'), /ベスト,ベスト1：本命/); fs.unlinkSync(f3);
  await ctx.close();
  // 空の端末に読み込む
  ({ ctx, page, errors } = await open({ world: { roasts: [], beans: [] } }));
  const imp = path.join(shots, `_import-${process.pid}-${uniq()}.json`); fs.writeFileSync(imp, JSON.stringify(data));
  await page.click('[data-action="go"][data-to="settings"]'); await page.setInputFiles('#importFile', imp);
  await page.click('.overlay [data-r="1"]'); await waitFor(async () => (await lsCache(page)).beans.length === 2, '読み込み'); fs.unlinkSync(imp);
  let refs = (await lsCache(page)).beans.find(b => b.id === 'b1').refs;
  assert.deepEqual(refs.map(x => [x.roastId, x.label, x.note]), [['r1', '本命', 'x'], ['r2', '', undefined]], 'refs（未知の項目も）が戻る');
  assert.deepEqual(errors, []); await ctx.close();
  // 壊れた refs は読み込みで整える（重複・4 つ目以降・不正）
  ({ ctx, page, errors } = await open({ world: { roasts: [], beans: [] } }));
  const bad = { ...data, beans: [{ ...data.beans[0], refs: [{ roastId: 'r1', label: 'a'.repeat(40) }, { roastId: 'r1' }, null, { roastId: 'r2' }, { roastId: 'r3' }, { roastId: 'r4' }] }] };
  const imp2 = path.join(shots, `_import2-${process.pid}-${uniq()}.json`); fs.writeFileSync(imp2, JSON.stringify(bad));
  await page.click('[data-action="go"][data-to="settings"]'); await page.setInputFiles('#importFile', imp2); await page.click('.overlay [data-r="1"]');
  await waitFor(async () => (await lsCache(page)).beans.length === 1, '読み込み 2'); fs.unlinkSync(imp2);
  refs = (await lsCache(page)).beans[0].refs; assert.deepEqual(refs.map(x => x.roastId), ['r1', 'r2', 'r3']); assert.equal(refs[0].label.length, 20);
  // v1 の豆（refs なし）にも足せる: 記録を入れてから登録
  assert.deepEqual(errors, []); await ctx.close();
});

test('v1 の豆（refs なし・未知の項目あり）にも登録でき、ほかの項目は保たれる。v1 の記録も重ねられる', async () => {
  const w = { roasts: [v1Rec({ id: 'v1a', startedAt: D0 }), v1Rec({ id: 'v1b', startedAt: D0 + DAY, scale: 1.04 })], beans: [{ id: 'b1', name: 'エチオピア G1', origin: 'エチオピア', process: '', shop: '店', memo: 'メモ', createdAt: 5, color: 'green' }] };
  const { ctx, page, errors } = await open({ world: w });
  await openDetail(page, 'v1a'); await page.click('[data-action="best-add"]'); await page.click('#bestSheet [data-r="1"]');
  await waitFor(async () => (await beanRefs(page)) !== null, '保存');
  const b = (await lsCache(page)).beans[0]; assert.equal(b.color, 'green'); assert.equal(b.shop, '店'); assert.equal(b.memo, 'メモ'); assert.equal(b.refs.length, 1);
  await openDetail(page, 'v1b'); await page.click('[data-action="best-compare"]'); await page.waitForSelector('#cmpTable');
  const r = await page.$$eval('#cmpTable tbody tr', trs => trs.map(t => [t.dataset.k, t.textContent]));
  assert.ok(r.find(x => x[0] === 'fc')[1].includes('7:30'), '手入力の 1ハゼ 7:30 を読む');
  assert.deepEqual(errors, []); await ctx.close();
});

test('ダークテーマでも重ねる線が見える（色はトークン）', async () => {
  const w = worldDrum(); w.beans[0].refs = [{ roastId: 'r1', label: '', addedAt: 1 }, { roastId: 'r2', label: '', addedAt: 2 }, { roastId: 'r3', label: '', addedAt: 3 }];
  const { ctx, page, errors } = await open({ world: w, scheme: 'dark' });
  await openDetail(page, 'r4'); await page.click('[data-action="best-compare"]'); await page.waitForSelector('#cmpTable');
  const cols = await page.evaluate(() => ['--ov1', '--ov2', '--ov3', '--surface'].map(v => getComputedStyle(document.documentElement).getPropertyValue(v).trim()));
  const lum = h => { const n = parseInt(h.slice(1), 16), c = [n >> 16, (n >> 8) & 255, n & 255].map(x => { x /= 255; return x <= .03928 ? x / 12.92 : ((x + .055) / 1.055) ** 2.4; }); return .2126 * c[0] + .7152 * c[1] + .0722 * c[2]; };
  const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + .05) / (y + .05); };
  for (let i = 0; i < 3; i++) assert.ok(ratio(cols[i], cols[3]) >= 4.5, `ダークの ${cols[i]} のコントラスト ${ratio(cols[i], cols[3]).toFixed(1)}`);
  await page.evaluate(() => window.scrollTo(0, 0)); await page.screenshot({ path: path.join(shots, 'detail-compare-dark.png'), fullPage: true });
  assert.deepEqual(errors, []); await ctx.close();
  // ライト
  const L = await open({ world: w }); await openDetail(L.page, 'r4');
  const lc = await L.page.evaluate(() => ['--ov1', '--ov2', '--ov3', '--surface'].map(v => getComputedStyle(document.documentElement).getPropertyValue(v).trim()));
  for (let i = 0; i < 3; i++) assert.ok(ratio(lc[i], lc[3]) >= 3, `ライトの ${lc[i]} のコントラスト ${ratio(lc[i], lc[3]).toFixed(1)}`);
  await L.ctx.close();
});

// ============ 監察第 6 回の直し ============
const rectsOf = (page, sel) => page.evaluate(sel => { const cv = document.querySelector(sel); return { labels: cv._ovLabels || [], occ: cv._ovOcc || [], w: cv.clientWidth, h: cv.clientHeight, geo: cv._geo }; }, sel);
const hit = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
function assertNoOverlap(info, expectN, label) {
  assert.equal(info.labels.length, expectN, `${label}: 記号の数 ${info.labels.length}`);
  info.labels.forEach((a, i) => {
    assert.ok(a.h >= 11, `${label}: 文字は 11px 以上（枠の高さ ${a.h}）`);
    assert.ok(a.x >= 0 && a.x + a.w <= info.w && a.y >= info.geo.T && a.y + a.h <= info.h - info.geo.B, `${label}: 枠の中 ${JSON.stringify(a)}`);
    info.labels.slice(i + 1).forEach(b => assert.ok(!hit(a, b), `${label}: 記号どうしが重なる ${JSON.stringify([a, b])}`));
    info.occ.forEach(o => assert.ok(!hit(a, o), `${label}: この記録の文字と重なる ${JSON.stringify([a, o])}`));
  });
}

test('A4-2: ベストの印の記号（1ハ・排）は、印どうし・この記録のイベントの文字と重ならない（ライト・ダーク、x が同じ最悪の場合も）', async () => {
  const w = worldDrum();
  const base = w.roasts.find(r => r.id === 'r1');
  // r1 と同じ時刻に 1ハゼ・排出がある記録を 2 つ足す（x が完全に同じ 6 つの印）
  w.roasts.push({ ...JSON.parse(JSON.stringify(base)), id: 'r1b', startedAt: D0 + 5 * DAY }, { ...JSON.parse(JSON.stringify(base)), id: 'r1c', startedAt: D0 + 6 * DAY });
  w.beans[0].refs = ['r1', 'r1b', 'r1c'].map((id, i) => ({ roastId: id, label: '', addedAt: i }));
  for (const scheme of ['light', 'dark']) {
    const { ctx, page, errors } = await open({ world: w, scheme });
    await openDetail(page, 'r4'); await page.click('[data-action="best-compare"]'); await page.waitForSelector('#cmpTable');
    await page.waitForTimeout(100);
    assertNoOverlap(await rectsOf(page, '#detailChart'), 6, `詳細(${scheme})`);
    assert.deepEqual(errors, []); await ctx.close();
  }
  // ふつうの 3 つ（時刻がずれたベスト）でも
  const w2 = worldDrum(); w2.beans[0].refs = [{ roastId: 'r1', label: '', addedAt: 1 }, { roastId: 'r2', label: '', addedAt: 2 }, { roastId: 'r3', label: '', addedAt: 3 }];
  const { ctx, page, errors } = await open({ world: w2 });
  await openDetail(page, 'r4'); await page.click('[data-action="best-compare"]'); await page.waitForSelector('#cmpTable'); await page.waitForTimeout(100);
  assertNoOverlap(await rectsOf(page, '#detailChart'), 6, '詳細(3 つ)');
  // 印は短い記号だけ（名前は凡例）
  assert.match(await page.textContent('#detailLegend'), /ベスト1/);
  assert.deepEqual(errors, []); await ctx.close();
});

test('A4-4: 見比べの表の項目名は短い（1ハゼ・1ハゼ℃）', async () => {
  const w = worldDrum(); w.beans[0].refs = [{ roastId: 'r1', label: '', addedAt: 1 }, { roastId: 'r2', label: '', addedAt: 2 }];
  const { ctx, page, errors } = await open({ world: w });
  await openDetail(page, 'r4'); await page.click('[data-action="best-compare"]'); await page.waitForSelector('#cmpTable');
  const names = await page.$$eval('#cmpTable tbody tr td:first-child', tds => tds.map(t => t.textContent.trim()));
  assert.deepEqual(names, ['総時間', '中点', '1ハゼ', '1ハゼ℃', '発達時間', '発達比率', '排出温度']);
  assert.ok(await page.$$eval('#cmpTable tbody tr td:first-child', tds => tds.every(t => { const r = document.createRange(); r.selectNodeContents(t); return new Set([...r.getClientRects()].map(x => Math.round(x.top))).size === 1; })), '項目名が 2 行に折れない');
  assert.deepEqual(errors, []); await ctx.close();
});

test('A2-2: 主チャンネルがちがう記録（排気）との比較は、温度の差を出さず、凡例に役割を出す（詳細と焙煎中）', async () => {
  const w = worldDrum(); const et = w.roasts.find(r => r.id === 'r1'); et.primary = 'c2';   // r1 は排気（ET）が主チャンネル
  w.beans[0].refs = [{ roastId: 'r1', label: '', addedAt: 1 }, { roastId: 'r2', label: '', addedAt: 2 }];
  let { ctx, page, errors } = await open({ world: w });
  await openDetail(page, 'r4'); await page.click('[data-action="best-compare"]'); await page.waitForSelector('#cmpTable');
  const row = k => page.$$eval(`#cmpTable tbody tr[data-k="${k}"] td`, tds => tds.map(t => t.textContent.trim()));
  const ft = await row('fcTemp'), dt = await row('dropTemp'), tot = await row('total');
  assert.match(ft[2], /\d+\.\d℃/, '値は出す'); assert.match(ft[2], /差 —$/, `温度の差は空: ${ft[2]}`); assert.match(dt[2], /差 —$/, `温度の差は空: ${dt[2]}`);
  assert.match(ft[3], /差 [+-±]/, 'ふつうの記録(r2)の差は出る'); assert.match(tot[2], /差 [+-±]/, '時間の差は出る');
  assert.match(await page.textContent('#cmpRoleNote'), /排気の記録のため、温度の差は出しません/);
  assert.match(await page.textContent('#detailLegend .lg.ov >> nth=0'), /ベスト1（排気）/); assert.ok(!/（排気）/.test(await page.textContent('#detailLegend .lg.ov >> nth=1')));
  assert.deepEqual(errors, []); await ctx.close();
  // 焙煎中
  ({ ctx, page, errors } = await open({ world: w, clock: true }));
  await page.click('[data-action="new-roast"]'); await page.fill('#suGreen', '200'); await page.click('[data-action="to-roast"]');
  await until(page, () => !!window.__roastlog.S.draft.startedAt, '自動投入', 200000);
  for (let i = 0; i < 400; i++) { const t = await page.evaluate(() => (window.__roastlog.S.live || {}).lastT); if (t >= 240) break; await page.clock.runFor(1000); }
  await page.waitForSelector('#ovDiff:not([hidden])');
  const text = await page.textContent('#ovDiff'); assert.match(text, /（排気の記録のため差は出しません）/); assert.ok(!/[+-]\d+\.\d℃|早い|遅い/.test(text), text);
  assert.match(await page.textContent('#liveLegend .lg.ov'), /（排気）/);
  assert.deepEqual(errors, []); await ctx.close();
});

test('A1: ベストの保存がどこにもできなかったら、画面の豆の refs も元に戻す。通信だけ失敗なら端末の保存を残す', async () => {
  const w = worldDrum(); w.beans[0].refs = [{ roastId: 'r1', label: '本命', addedAt: 1 }];
  const { ctx, page, errors } = await open({ world: w });
  await page.evaluate(() => { const St = window.__roastlog.Store; St.put = async () => { St.lastErr = 'nowhere'; return false; }; });
  await openDetail(page, 'r1'); await page.click('[data-action="best-rename"]');
  await page.fill('#renameSheet input', '別名'); await page.click('#renameSheet [data-r="1"]');
  await waitFor(async () => (await toastTexts(page)).some(t => /保存されていません/.test(t)), '保存できなかった表示');
  assert.deepEqual((await beanRefs(page)).map(x => x.label), ['本命'], '画面の豆は元の名前のまま');
  // 外すも同じ
  await openDetail(page, 'r1'); await page.click('[data-action="best-remove"]'); await page.click('.overlay [data-r="1"]');
  await sleep(300); assert.equal((await beanRefs(page)).length, 1, '外した状態に残らない');
  assert.deepEqual(errors, []); await ctx.close();
});
