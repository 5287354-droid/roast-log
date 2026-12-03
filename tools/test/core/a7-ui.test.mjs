// A7: Playwright。見る用ページ（Pages 版）と機器版の「送る」「受け取る」、オフライン表示、控えのすすめ、容量、ファイル読み込み。
//   機器版 = sim サーバー（http://127.0.0.1:A）、見る用ページ = Node の静的サーバー（http://localhost:B/roast-log/app/）。
//   実行: node --test tools/test/core/a7-ui.test.mjs
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { startSim } from '../lib/sim-proc.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const require = createRequire(import.meta.url);
let chromium;
try { ({ chromium } = require('playwright')); } catch { ({ chromium } = require('/opt/node-tools/node_modules/playwright')); }
const FIX = JSON.parse(fs.readFileSync(path.join(root, 'tools/fixtures/real/drum-1ch-01.json'), 'utf8'));
const DAY = 86400000, NOW = Date.now();
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function waitFor(fn, label, ms = 10000) { const t0 = Date.now(); for (;;) { let v; try { v = await fn(); } catch { v = false; } if (v) return v; if (Date.now() - t0 > ms) throw new Error('timeout: ' + label); await sleep(50); } }

// ---------- 静的サーバー（見る用ページ）----------
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.png': 'image/png' };
function startViewerServer() {
  const reqs = [];
  const srv = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x'); reqs.push(u.pathname);
    const m = /^\/roast-log\/(app|recv)\/(.*)$/.exec(u.pathname);
    if (!m) { res.writeHead(404); res.end('no'); return; }
    const name = m[2] || 'index.html';
    // /recv/ には index.html だけ（docs/viewer の sw.js・manifest は置かない。本番の pages.yml と同じ）
    if (m[1] === 'recv' && name !== 'index.html') { res.writeHead(404); res.end('no'); return; }
    const file = name === 'index.html' ? path.join(root, 'app/index.html') : path.join(root, 'docs/viewer', path.basename(name));
    if (!fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404); res.end('no'); return; }
    let body = fs.readFileSync(file);
    if (name === 'sw.js') body = Buffer.from(body.toString('utf8').replaceAll('__BUILD__', 'test1'));
    res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-store' }); res.end(body);
  });
  return new Promise(ok => srv.listen(0, '127.0.0.1', () => {
    const port = srv.address().port;
    ok({ port, reqs, url: `http://localhost:${port}/roast-log/app/`, recvUrl: `http://localhost:${port}/roast-log/recv/`, origin: `http://localhost:${port}`,
      stop: () => new Promise(r => { srv.close(() => r()); srv.closeAllConnections?.(); }) });
  }));
}

let browser, sim, vsrv;
before(async () => { browser = await chromium.launch(); sim = await startSim(); vsrv = await startViewerServer(); });
after(async () => { await browser?.close(); await sim?.stop(); await vsrv?.stop(); });

// ---------- データ ----------
const rec = (id, o = {}) => ({ ...JSON.parse(JSON.stringify(FIX)), id, beanId: 'b1', beanName: 'エチオピア G1', origin: 'エチオピア', process: 'ウォッシュト', memo: '', startedAt: NOW - 5 * DAY, savedAt: NOW - 5 * DAY + 900000, ...o });
const deviceRoasts = () => [rec('x1', { memo: 'device-old', startedAt: NOW - 3 * DAY, savedAt: NOW - 3 * DAY + 900000 }), rec('x2', { memo: 'device-2', startedAt: NOW - 2 * DAY, savedAt: NOW - 2 * DAY + 900000 }), rec('x3', { memo: 'device-3', startedAt: NOW - 1 * DAY, savedAt: NOW - 1 * DAY + 900000 })];
const viewerRoasts = () => [rec('x1', { memo: 'viewer-new', startedAt: NOW - 3 * DAY, savedAt: NOW - 1000 })];
const beans = [{ id: 'b1', name: 'エチオピア G1', origin: 'エチオピア', process: 'ウォッシュト', shop: '', memo: '', createdAt: NOW - 9 * DAY }];
const settings = { conn: { type: 'sim', host: '' }, roasterType: 'drum', rorWindowAuto: 30, sim: { speed: 20, profile: 'drum', seed: 1, noise: 0.3, chargeAfter: 30 } };
const cacheOf = roasts => JSON.stringify({ roasts, beans, settings });

// コンテキストを作る。seeds: {origin: {key: 文字列}} を、そのオリジンで一度だけ（sessionStorage の印で）入れる
async function mkCtx({ seeds = {}, viewport = { width: 390, height: 900 } } = {}) {
  const ctx = await browser.newContext({ viewport, acceptDownloads: true });
  await ctx.route(/fonts\.(googleapis|gstatic)\.com/, r => r.abort());
  await ctx.addInitScript(([vurl, rurl, seeds]) => {
    window.__RL_VIEWER_URL = vurl; window.__RL_RECV_URL = rurl;
    window.__RL_ALLOW_LOCAL_SENDER = true;   // 試験の送り元は http://127.0.0.1（本番では localhost 系は受け取らない）
    const s = seeds[location.origin];
    if (s && !localStorage.getItem('__seeded_once')) { Object.entries(s).forEach(([k, v]) => localStorage.setItem(k, v)); localStorage.setItem('__seeded_once', '1'); }
  }, [vsrv.url, vsrv.recvUrl, seeds]);
  return ctx;
}
async function openPage(ctx, url) {
  const page = await ctx.newPage(); const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push('console: ' + m.text()); });
  await page.goto(url); await page.waitForFunction(() => document.querySelector('#modeChip')?.textContent !== '読み込み中');
  return { page, errors };
}
const ls = (page, k) => page.evaluate(k => localStorage.getItem(k), k);
const memos = page => page.evaluate(() => window.__roastlog.S.roasts.map(r => r.id + ':' + r.memo).sort());
const toasts = page => page.$$eval('.toast', els => els.map(e => e.textContent));
const hasToast = (page, re) => waitFor(async () => (await toasts(page)).some(t => re.test(t)), 'toast ' + re);
async function gotoSettings(page) { await page.evaluate(() => window.__roastlog.show('settings')); await page.waitForSelector('#sendViewerBtn'); }
// 焙煎を始める（豆は登録済みのものがそのまま選ばれる）
async function startRoast(page) { await page.click('[data-action="new-roast"]'); await page.waitForSelector('#suGreen'); if (await page.isVisible('#suBeanName')) await page.fill('#suBeanName', '試験豆'); await page.fill('#suGreen', '200'); await page.click('[data-action="to-roast"]'); }
// 送る → 開いた見る用ページ（popup）を返す
async function clickSend(page) { const [pop] = await Promise.all([page.waitForEvent('popup'), page.click('#sendViewerBtn')]); return pop; }

// ============ (a)(b)(c) 送る・受け取る・2回目・オフライン ============
test('(a)(b)(c) 送る→確かめて受け取る→新しい方が残る／もう一度は追加0／サーバーを止めても見られる', async () => {
  const vs = await startViewerServer();   // このテスト専用（(c) で止めるため）
  const devOrigin = sim.url, vOrigin = vs.origin;
  const dev0 = cacheOf(deviceRoasts());
  const ctx = await mkCtx({ seeds: { [devOrigin]: { 'roastlog.cache': dev0 }, [vOrigin]: { 'roastlog.cache': cacheOf(viewerRoasts()) } } });
  await ctx.addInitScript(([u, r]) => { window.__RL_VIEWER_URL = u; window.__RL_RECV_URL = r; }, [vs.url, vs.recvUrl]);
  try {
    const { page, errors } = await openPage(ctx, sim.url + '/');
    assert.equal(await page.evaluate(() => window.__roastlog.S.roasts.length), 3);
    await gotoSettings(page);
    assert.equal(await page.isVisible('#sendViewerBtn'), true);
    assert.equal(await page.isDisabled('#sendViewerBtn'), false);
    const before = await ls(page, 'roastlog.cache');
    assert.equal(await ls(page, 'roastlog.backup'), null);
    const pop = await clickSend(page);
    const vErrors = []; pop.on('pageerror', e => vErrors.push(e.message));
    // 確かめシート（送り元のホスト名と件数が見える）
    await pop.waitForSelector('#recvSheet');
    const sheet = await pop.textContent('#recvSheet');
    assert.match(sheet, /127\.0\.0\.1/); assert.match(sheet, /焙煎 3 件/);
    assert.equal(await pop.isVisible('#recvSheet [data-r="1"]'), true); assert.equal(await pop.isVisible('#recvSheet [data-r="0"]'), true);
    assert.equal(await ls(pop, 'roastlog.backup'), null, '確かめる前は何も書かない');
    await pop.click('#recvSheet [data-r="1"]');
    // 見る用ページ: 3件で x1 は新しい方（viewer-new）
    await waitFor(async () => (await pop.evaluate(() => window.__roastlog.S.roasts.length)) === 3, '受け取り');
    assert.deepEqual(await memos(pop), ['x1:viewer-new', 'x2:device-2', 'x3:device-3']);
    const vc = JSON.parse(await ls(pop, 'roastlog.cache'));
    assert.deepEqual(vc.roasts.map(r => r.id + ':' + r.memo).sort(), ['x1:viewer-new', 'x2:device-2', 'x3:device-3'], '端末の保存にも入る');
    await hasToast(pop, /受け取りました|件受け取/);
    await hasToast(page, /見る用ページに送りました（新しく 2 件・更新 0 件）/);
    // 機器版: roastlog.cache は1文字も変わらない。roastlog.backup が書かれる
    assert.equal(await ls(page, 'roastlog.cache'), before, '機器版の記録は変わらない');
    const bk = JSON.parse(await ls(page, 'roastlog.backup')); assert.equal(bk.kind, 'viewer'); assert.ok(Math.abs(bk.at - Date.now()) < 60000);
    assert.equal(await page.evaluate(() => window.__roastlog.S.roasts.find(r => r.id === 'x1').memo), 'device-old');
    assert.deepEqual(errors, []); assert.deepEqual(vErrors, []);
    // 送った先は recv（ふつうのタブ）。受け取り後の案内が出る
    assert.match(new URL(pop.url()).pathname, /^\/roast-log\/recv\/$/);
    await pop.waitForSelector('#recvDoneNote');
    assert.match(await pop.textContent('#recvDoneNote'), /受け取りました。/);
    // 同じオリジンの /roast-log/app/ を開くと、受け取った記録が見える
    const appPg = await ctx.newPage(); await appPg.goto(vs.url);
    await appPg.waitForFunction(() => document.querySelector('#modeChip')?.textContent !== '読み込み中');
    assert.deepEqual(await memos(appPg), ['x1:viewer-new', 'x2:device-2', 'x3:device-3'], 'app で見える');
    await appPg.close();

    // (b) もう一度送る → 追加0
    const pop2 = await clickSend(page);
    await pop2.waitForSelector('#recvSheet'); await pop2.click('#recvSheet [data-r="1"]');
    await hasToast(pop2, /0 件受け取りました（新しく 0 件・更新 0 件）/);
    await hasToast(page, /見る用ページに送りました（新しく 0 件・更新 0 件）/);
    assert.deepEqual(await memos(pop2), ['x1:viewer-new', 'x2:device-2', 'x3:device-3']);
    assert.equal(await ls(page, 'roastlog.cache'), before);
    await pop2.close();

    // (c) SW が効いたら、静的サーバーを止めて再読み込み → 記録が見える
    const pop3 = await ctx.newPage(); await pop3.goto(vs.url);   // SW は app 側で登録する（recv では登録しない）
    await pop3.waitForFunction(() => document.querySelector('#modeChip')?.textContent !== '読み込み中');
    await waitFor(() => pop3.evaluate(() => !!navigator.serviceWorker.controller), 'SW controller 取得', 15000).catch(async () => { await pop3.reload(); await waitFor(() => pop3.evaluate(() => !!navigator.serviceWorker.controller), 'SW controller（再読み込み後）', 15000); });
    await vs.stop();
    const pop4 = pop3; await pop4.reload();
    await pop4.waitForFunction(() => document.querySelector('#modeChip')?.textContent !== '読み込み中');
    assert.match(await pop4.textContent('#modeChip'), /見る用ページ/);
    await waitFor(async () => (await pop4.$$('#list .card, #list .item, #list li, #list > *')).length >= 3 || /エチオピア/.test(await pop4.textContent('body')), '一覧');
    assert.deepEqual(await memos(pop4), ['x1:viewer-new', 'x2:device-2', 'x3:device-3'], 'オフラインでも記録が見える');
    assert.equal(await pop4.isVisible('#viewerNote'), true);
  } finally { await ctx.close(); await vs.stop().catch(() => {}); }
});

// ============ (d) opener なし ============
test('(d) opener なしで #recv= を開く → #recvNote が出て、何も足されない', async () => {
  const ctx = await mkCtx({ seeds: { [vsrv.origin]: { 'roastlog.cache': cacheOf(viewerRoasts()) } } });
  try {
    const { page, errors } = await openPage(ctx, vsrv.url + '#recv=abcdefgh12345678');
    await page.waitForSelector('#recvNote');
    assert.match(await page.textContent('#recvNote'), /送り元のページとつながっていません/);
    assert.equal(await page.isVisible('#recvSheet').catch(() => false), false);
    assert.deepEqual(await memos(page), ['x1:viewer-new']);
    assert.equal(await page.evaluate(() => location.hash), '', '#recv は消える');
    assert.deepEqual(errors, []);
  } finally { await ctx.close(); }
});

// ============ (e) 許可されないオリジン ============
test('(e) 許可されないオリジンから送られても無視する（何も足されない・確かめシートも出ない）', async () => {
  const ctx = await mkCtx({ seeds: { [vsrv.origin]: { 'roastlog.cache': cacheOf(viewerRoasts()) } } });
  const EVIL = 'http://evil.example/';
  await ctx.route(EVIL + '**', route => route.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><title>evil</title><body>evil</body>' }));
  try {
    const evil = await ctx.newPage(); await evil.goto(EVIL);
    const nonce = 'evilnonce12345678';
    // 悪いページが、見る用ページを開き、ready を待たずに（または ready を見て）記録を送りつける
    const popP = evil.waitForEvent('popup');
    await evil.evaluate(([u, nonce, roasts]) => {
      const w = window.open(u + '#recv=' + nonce, '_blank');
      const send = () => { try { w.postMessage({ type: 'roastlog-sync', v: 1, nonce, roasts, beans: [], settings: null }, '*'); } catch {} };
      window.addEventListener('message', e => { if (e.data && e.data.type === 'roastlog-ready') send(); });
      let n = 0; const iv = setInterval(() => { send(); if (++n > 30) clearInterval(iv); }, 100);
    }, [vsrv.url, nonce, deviceRoasts()]);
    const pop = await popP; await pop.waitForLoadState();
    await pop.waitForFunction(() => document.querySelector('#modeChip')?.textContent !== '読み込み中');
    await sleep(3500);   // 送りつけが全部届くのを待つ（「何も起きない」ことの確認なので待つ）
    assert.equal(await pop.isVisible('#recvSheet').catch(() => false), false, '確かめシートは出ない');
    assert.deepEqual(await memos(pop), ['x1:viewer-new']);
    assert.deepEqual(JSON.parse(await ls(pop, 'roastlog.cache')).roasts.map(r => r.id), ['x1']);
    assert.equal(await ls(pop, 'roastlog.backup'), null);
  } finally { await ctx.close(); }
});

// ============ (e2) 悪いオリジンが recv を開いても同じ ============
test('(e2) 許可されないオリジンが recv を開いて送りつけても無視する', async () => {
  const ctx = await mkCtx({ seeds: { [vsrv.origin]: { 'roastlog.cache': cacheOf(viewerRoasts()) } } });
  const EVIL = 'http://evil.example/';
  await ctx.route(EVIL + '**', route => route.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><title>evil</title><body>evil</body>' }));
  try {
    const evil = await ctx.newPage(); await evil.goto(EVIL);
    const popP = evil.waitForEvent('popup');
    await evil.evaluate(([u, nonce, roasts]) => {
      const w = window.open(u + '#recv=' + nonce, '_blank');
      const send = () => { try { w.postMessage({ type: 'roastlog-sync', v: 1, nonce, roasts, beans: [], settings: null }, '*'); } catch {} };
      let n = 0; const iv = setInterval(() => { send(); if (++n > 30) clearInterval(iv); }, 100);
    }, [vsrv.recvUrl, 'evilnonce87654321', deviceRoasts()]);
    const pop = await popP; await pop.waitForLoadState();
    await pop.waitForFunction(() => document.querySelector('#modeChip')?.textContent !== '読み込み中');
    await sleep(3500);
    assert.equal(await pop.isVisible('#recvSheet').catch(() => false), false);
    assert.deepEqual(await memos(pop), ['x1:viewer-new']);
    assert.equal(await pop.$('#recvDoneNote'), null);
  } finally { await ctx.close(); }
});

// ============ recv: SW・manifest なし／案内／standalone ============
test('(recv) recv では SW を登録せず manifest link も無い。#recv なしで開くと案内（見る用ページを開く）。ホーム画面の案内は出ない', async () => {
  const ctx = await mkCtx({ seeds: { [vsrv.origin]: { 'roastlog.cache': cacheOf(viewerRoasts()) } } });
  try {
    const { page, errors } = await openPage(ctx, vsrv.recvUrl);
    await page.waitForSelector('#recvGuideNote');
    assert.match(await page.textContent('#recvGuideNote'), /ここは記録を受け取るための入り口です。記録は見る用ページで見てください/);
    const a = await page.$('#recvGuideNote a.btn.primary'); assert.ok(a);
    assert.equal((await a.textContent()).trim(), '見る用ページを開く');
    assert.equal(await a.getAttribute('href'), vsrv.url);
    assert.equal(await page.$('#viewerAndroidNote'), null); assert.equal(await page.$('#viewerIosNote'), null);
    await sleep(1000);
    assert.equal(await page.$('link[rel="manifest"]'), null); assert.equal(await page.$('link[rel="apple-touch-icon"]'), null);
    const regs = await page.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).map(r => r.scope));
    assert.ok(!regs.some(s => /recv/.test(s)), 'recv の SW: ' + regs.join(','));
    assert.deepEqual(errors, []);
  } finally { await ctx.close(); }
});

test('(recv) app では Android のホーム画面の案内が出る。アプリとして開いている（standalone）と出ない', async () => {
  const UA = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36';
  const mk = async standalone => {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 900 }, userAgent: UA });
    await ctx.route(/fonts\.(googleapis|gstatic)\.com/, r => r.abort());
    await ctx.addInitScript(([v, r, st]) => {
      window.__RL_VIEWER_URL = v; window.__RL_RECV_URL = r;
      if (st) { const orig = window.matchMedia.bind(window); window.matchMedia = q => /display-mode:\s*standalone/.test(q) ? { matches: true, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, onchange: null } : orig(q); }
    }, [vsrv.url, vsrv.recvUrl, standalone]);
    return ctx;
  };
  const c1 = await mk(false);
  try {
    const { page } = await openPage(c1, vsrv.url);
    await page.waitForSelector('#viewerAndroidNote');
  } finally { await c1.close(); }
  const c2 = await mk(true);
  try {
    const { page } = await openPage(c2, vsrv.url); await sleep(300);
    assert.equal(await page.$('#viewerAndroidNote'), null, 'standalone では出さない');
    assert.equal(await page.isVisible('#viewerNote'), true);
  } finally { await c2.close(); }
});

// ============ (f) 焙煎中は送れない ============
test('(f) 焙煎中（draft あり）は送るボタンが disabled で、押しても開かない', async () => {
  const ctx = await mkCtx({ seeds: { [sim.url]: { 'roastlog.cache': cacheOf(deviceRoasts()) } } });
  try {
    const { page, errors } = await openPage(ctx, sim.url + '/');
    await startRoast(page);
    await waitFor(() => page.evaluate(() => !!window.__roastlog.S.draft), '焙煎の開始（draft）');
    await page.evaluate(() => window.__roastlog.show('settings'));
    await page.waitForSelector('#sendViewerBtn');
    assert.equal(await page.isDisabled('#sendViewerBtn'), true);
    let opened = false; ctx.on('page', () => { opened = true; });
    await page.evaluate(() => document.querySelector('#sendViewerBtn').click());   // disabled でも押せたとしても
    await page.evaluate(() => document.querySelector('[data-action="send-viewer"]').dispatchEvent(new MouseEvent('click', { bubbles: true })));
    await sleep(500);
    assert.equal(opened, false, '新しいタブは開かない');
    assert.equal(await ls(page, 'roastlog.backup'), null);
    assert.deepEqual(errors, []);
  } finally { await ctx.close(); }
});

// ============ (g) 見る用ページは /api/info を要求しない ============
test('(g) 見る用ページは /api/info を要求しない', async () => {
  const vs = await startViewerServer();
  const ctx = await mkCtx({ seeds: { [vs.origin]: { 'roastlog.cache': cacheOf(viewerRoasts()) } } });
  await ctx.addInitScript(([u, r]) => { window.__RL_VIEWER_URL = u; window.__RL_RECV_URL = r; }, [vs.url, vs.recvUrl]);
  const seen = []; ctx.on('request', r => seen.push(r.url()));
  try {
    const { page } = await openPage(ctx, vs.url);
    await sleep(3200);   // /api/info の待ちは 2.5 秒。それより長く見張る
    assert.ok(!seen.some(u => /\/api\//.test(u)), 'API 要求なし: ' + seen.filter(u => /\/api\//.test(u)).join(','));
    assert.ok(!vs.reqs.some(p => /\/api\//.test(p)), 'サーバーにも来ていない');
    assert.match(await page.textContent('#modeChip'), /見る用ページ/);
  } finally { await ctx.close(); await vs.stop(); }
});

// ============ (h) 控えのすすめ・容量 ============
test('(h) 控えのすすめ: 31日前なら出る／あとでで消える／焙煎中は出ない。見る用ページには出ない', async () => {
  const roasts = deviceRoasts();
  const ctx = await mkCtx({ seeds: { [sim.url]: { 'roastlog.cache': cacheOf(roasts), 'roastlog.backup': JSON.stringify({ at: Date.now() - 31 * DAY, kind: 'file' }) } } });
  try {
    const { page, errors } = await openPage(ctx, sim.url + '/');
    await page.waitForSelector('#backupNote');
    assert.match(await page.textContent('#backupNote'), /最後に記録を書き出して（または見る用ページへ送って）から 3[01] 日たちました/);
    for (const a of ['backup-export', 'send-viewer', 'backup-snooze']) assert.equal(await page.isVisible(`#backupNote [data-action="${a}"]`), true, a);
    await page.click('#backupNote [data-action="backup-snooze"]');
    await waitFor(async () => !(await page.$('#backupNote')), 'あとでで消える');
    const sn = +(await ls(page, 'roastlog.backupSnooze')); assert.ok(sn > Date.now() + 6 * DAY && sn < Date.now() + 8 * DAY, '7日後');
    await page.reload(); await page.waitForFunction(() => document.querySelector('#modeChip')?.textContent !== '読み込み中');
    assert.equal(await page.$('#backupNote'), null, 'リロードしても出ない');
    // あとでを外せば出る → 焙煎中は出ない
    await page.evaluate(() => { localStorage.removeItem('roastlog.backupSnooze'); window.__roastlog.show('home'); });
    await page.waitForSelector('#backupNote');
    await startRoast(page);
    await waitFor(() => page.evaluate(() => !!window.__roastlog.S.draft), 'draft');
    await page.evaluate(() => window.__roastlog.show('home'));
    await waitFor(async () => !(await page.$('#backupNote')), '焙煎中は出ない');
    assert.deepEqual(errors, []);
  } finally { await ctx.close(); }
});

test('(h) 控えのすすめ: 一度も控えていなくて記録3件で出る／最近控えたなら出ない', async () => {
  const c1 = await mkCtx({ seeds: { [sim.url]: { 'roastlog.cache': cacheOf(deviceRoasts()) } } });
  try {
    const { page } = await openPage(c1, sim.url + '/');
    await page.waitForSelector('#backupNote'); assert.match(await page.textContent('#backupNote'), /まだ一度も、記録をファイルに書き出したり見る用ページへ送ったりしていません/);
  } finally { await c1.close(); }
  const c2 = await mkCtx({ seeds: { [sim.url]: { 'roastlog.cache': cacheOf(deviceRoasts()), 'roastlog.backup': JSON.stringify({ at: Date.now() - 29 * DAY, kind: 'file' }) } } });
  try {
    const { page } = await openPage(c2, sim.url + '/'); await sleep(300);
    assert.equal(await page.$('#backupNote'), null);
  } finally { await c2.close(); }
  const c3 = await mkCtx({ seeds: { [vsrv.origin]: { 'roastlog.cache': cacheOf(deviceRoasts()), 'roastlog.backup': JSON.stringify({ at: Date.now() - 40 * DAY, kind: 'viewer' }) } } });
  try {
    const { page } = await openPage(c3, vsrv.url); await sleep(300);
    assert.equal(await page.$('#backupNote'), null, '見る用ページには控えのすすめを出さない');
    assert.match(await page.textContent('#viewerNote'), /最後に受け取ったのは 40 日前/);
  } finally { await c3.close(); }
});

test('(h) 容量: roastlog.cache が 2,000,000 字を超えたら #capNote。超えなければ出ない', async () => {
  const big = JSON.parse(cacheOf(deviceRoasts())); big.roasts[0].memo = 'x'.repeat(2100000);
  const text = JSON.stringify(big); assert.ok(text.length > 2000000);
  const c1 = await mkCtx({ seeds: { [sim.url]: { 'roastlog.cache': text, 'roastlog.backup': JSON.stringify({ at: Date.now(), kind: 'file' }) } } });
  try {
    const { page, errors } = await openPage(c1, sim.url + '/');
    await page.waitForSelector('#capNote');
    assert.match(await page.textContent('#capNote'), /残り少なくなっています（約 8\d%）/);
    assert.equal(await page.$('#backupNote'), null, '控えたばかりなので控えのすすめは出ない');
    assert.deepEqual(errors, []);
  } finally { await c1.close(); }
  const small = JSON.parse(cacheOf(deviceRoasts())); small.roasts[0].memo = 'x'.repeat(1800000);
  const c2 = await mkCtx({ seeds: { [sim.url]: { 'roastlog.cache': JSON.stringify(small), 'roastlog.backup': JSON.stringify({ at: Date.now(), kind: 'file' }) } } });
  try {
    const { page } = await openPage(c2, sim.url + '/'); await sleep(300);
    assert.equal(await page.$('#capNote'), null);
  } finally { await c2.close(); }
});

// ============ (i) ファイル読み込み: 古いバックアップが新しい記録を上書きしない ============
test('(i) ファイル読み込み: 古いバックアップは新しい記録を上書きせず、無い記録だけ足す。2回読んでも増えない', async () => {
  const cur = [rec('x1', { memo: 'current-new', savedAt: NOW - 1000 }), rec('x2', { memo: 'device-2', startedAt: NOW - 2 * DAY, savedAt: NOW - 2 * DAY + 900000 })];
  const ctx = await mkCtx({ seeds: { [sim.url]: { 'roastlog.cache': cacheOf(cur), 'roastlog.backup': JSON.stringify({ at: Date.now(), kind: 'file' }) } } });
  const old = { version: 2, roasts: [rec('x1', { memo: 'backup-old', savedAt: NOW - 9 * DAY }), rec('x9', { memo: 'backup-only', startedAt: NOW - 8 * DAY, savedAt: NOW - 8 * DAY + 900000 })], beans };
  const file = { name: 'backup.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(old)) };
  try {
    const { page, errors } = await openPage(ctx, sim.url + '/');
    await gotoSettings(page);
    for (let i = 0; i < 2; i++) {
      await page.setInputFiles('#importFile', file);
      await page.waitForSelector('.overlay [data-r="1"]'); await page.click('.overlay [data-r="1"]');
      await waitFor(async () => !(await page.$('.overlay')), 'シートが閉じる');
      await waitFor(async () => (await memos(page)).length === 3, '読み込み');
    }
    assert.deepEqual(await memos(page), ['x1:current-new', 'x2:device-2', 'x9:backup-only']);
    assert.deepEqual(JSON.parse(await ls(page, 'roastlog.cache')).roasts.map(r => r.id + ':' + r.memo).sort(), ['x1:current-new', 'x2:device-2', 'x9:backup-only']);
    assert.deepEqual(errors, []);
  } finally { await ctx.close(); }
});

// ============ (j) やめる ============
test('(j) 確かめシートで「やめる」→ 何も足されず、機器版に roastlog.backup が書かれない', async () => {
  const ctx = await mkCtx({ seeds: { [sim.url]: { 'roastlog.cache': cacheOf(deviceRoasts()) }, [vsrv.origin]: { 'roastlog.cache': cacheOf(viewerRoasts()) } } });
  try {
    const { page, errors } = await openPage(ctx, sim.url + '/');
    await gotoSettings(page);
    const before = await ls(page, 'roastlog.cache');
    const pop = await clickSend(page);
    await pop.waitForSelector('#recvSheet'); await pop.click('#recvSheet [data-r="0"]');
    await waitFor(async () => !(await pop.$('#recvSheet')), 'シートが閉じる');
    await sleep(1000);   // 「何も起きない」ことの確認
    assert.deepEqual(await memos(pop), ['x1:viewer-new']);
    assert.equal(await ls(pop, 'roastlog.backup'), null);
    assert.equal(await ls(page, 'roastlog.backup'), null, '機器版に控えの印を付けない');
    assert.equal(await ls(page, 'roastlog.cache'), before);
    await hasToast(page, /受け取りをやめました/);
    assert.ok(!(await toasts(page)).some(t => /送りました/.test(t)), '送りました、と出さない');
    assert.equal(await page.$('#sendViewerBtn:disabled'), null);
    assert.deepEqual(errors, []);
  } finally { await ctx.close(); }
});

// ============ 見る用ページの時間切れ ============
test('見る用ページ: ready を送ってもデータが来ないと、時間切れで #recvNote が変わる', async () => {
  const ctx = await mkCtx({ seeds: { [vsrv.origin]: { 'roastlog.cache': cacheOf(viewerRoasts()) } } });
  await ctx.addInitScript(() => { window.__RL_RECV_TIMEOUT_MS = 1200; });
  const FAKE = 'http://fake-opener.example/';
  await ctx.route(FAKE + '**', route => route.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><title>fake</title><body>fake</body>' }));
  try {
    const fake = await ctx.newPage(); await fake.goto(FAKE);
    const popP = fake.waitForEvent('popup');
    await fake.evaluate(u => { window.open(u + '#recv=timeoutnonce1234', '_blank'); }, vsrv.url);   // ready には返事をしない（データを送らない）
    const pop = await popP; await pop.waitForLoadState();
    await pop.waitForFunction(() => document.querySelector('#modeChip')?.textContent !== '読み込み中');
    await pop.waitForSelector('#recvNote');
    assert.match(await pop.textContent('#recvNote'), /受け取りを待っています/);
    await waitFor(async () => /受け取れませんでした。もう一度、機器のページで『見る用ページへ送る』を押してください/.test(await pop.textContent('#recvNote')), '時間切れの文言');
    assert.deepEqual(await memos(pop), ['x1:viewer-new']);
    assert.match(await pop.textContent('#viewerNote'), /機器のページで消した記録は、ここでは消えません/);
  } finally { await ctx.close(); }
});

// ============ 容量の注意の「あとで」 ============
test('容量の注意: あとでで30日出ない（roastlog.capSnooze）。claude.ai 版（window.claude あり）では出ない', async () => {
  const big = JSON.parse(cacheOf(deviceRoasts())); big.roasts[0].memo = 'x'.repeat(2100000);
  const text = JSON.stringify(big);
  const c1 = await mkCtx({ seeds: { [sim.url]: { 'roastlog.cache': text, 'roastlog.backup': JSON.stringify({ at: Date.now(), kind: 'file' }) } } });
  try {
    const { page, errors } = await openPage(c1, sim.url + '/');
    await page.waitForSelector('#capNote [data-action="cap-snooze"]');
    await page.click('#capNote [data-action="cap-snooze"]');
    await waitFor(async () => !(await page.$('#capNote')), 'あとでで消える');
    const sn = +(await ls(page, 'roastlog.capSnooze')); assert.ok(sn > Date.now() + 29 * DAY && sn < Date.now() + 31 * DAY, '30日後');
    await page.reload(); await page.waitForFunction(() => document.querySelector('#modeChip')?.textContent !== '読み込み中');
    await sleep(300); assert.equal(await page.$('#capNote'), null, 'リロードしても出ない');
    assert.deepEqual(errors, []);
  } finally { await c1.close(); }
  const c2 = await mkCtx({ seeds: { [sim.url]: { 'roastlog.cache': text } } });
  await c2.addInitScript(() => { window.claude = { complete: async () => '' }; });
  try {
    const { page } = await openPage(c2, sim.url + '/'); await sleep(500);
    assert.equal(await page.$('#capNote'), null, 'window.claude があれば容量の注意は出ない');
    assert.equal(await page.$('#backupNote'), null, 'window.claude があれば書き出しのすすめも出ない');
  } finally { await c2.close(); }
});

test('監察8-1: app を開いたまま recv で受け取ると、app の画面にも記録と設定が入り、app で保存しても受け取った設定が消えない', async () => {
  const devOrigin = sim.url;
  const devSettings = { ...settings, roasterType: 'tenami' };
  const ctx = await mkCtx({ seeds: { [devOrigin]: { 'roastlog.cache': JSON.stringify({ roasts: deviceRoasts(), beans, settings: devSettings }) } } });
  try {
    const { page: app } = await openPage(ctx, vsrv.url);   // 見る用ページ（設定はまだ無い）
    assert.equal(await app.evaluate(() => window.__roastlog.S.roasts.length), 0);
    const { page } = await openPage(ctx, sim.url + '/');
    await gotoSettings(page);
    const pop = await clickSend(page);
    await pop.waitForSelector('#recvSheet'); await pop.click('#recvSheet [data-r="1"]');
    await waitFor(async () => (await app.evaluate(() => window.__roastlog.S.roasts.length)) === 3, 'app に記録が入る');
    assert.equal(await app.evaluate(() => window.__roastlog.S.settings.roasterType), 'tenami', 'app に設定も入る');
    // app で保存しても、受け取った設定が古いメモリで上書きされない
    await app.evaluate(() => window.__roastlog.Store.writeCache());
    assert.equal(JSON.parse(await ls(app, 'roastlog.cache')).settings.roasterType, 'tenami');
  } finally { await ctx.close(); }
});
