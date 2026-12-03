// A7: 見る用ページの配布ファイル（docs/viewer）と pages.yml、index.html の固定 manifest が無いこと
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const rd = p => fs.readFileSync(path.join(root, p), 'utf8');
const sw = rd('docs/viewer/sw.js');

test('sw.js: precache の全ファイルが docs/viewer にある。キャッシュ名に __BUILD__', () => {
  const m = /PRECACHE\s*=\s*(\[[^\]]*\])/.exec(sw); assert.ok(m, 'PRECACHE が見つからない');
  const list = JSON.parse(m[1].replace(/'/g, '"')); assert.ok(list.length >= 4);
  for (const f of list) { if (f === './') continue; assert.ok(fs.existsSync(path.join(root, 'docs/viewer', f)), f + ' が無い'); }
  assert.match(sw, /roastlog-viewer-__BUILD__/);
  assert.match(sw, /startsWith\('roastlog-viewer-'\)/);
});

test('manifest: scope と start_url が ./、アイコンが実在し PNG として正しい', () => {
  const mf = JSON.parse(rd('docs/viewer/manifest.webmanifest'));
  assert.equal(mf.scope, './'); assert.equal(mf.start_url, './'); assert.equal(mf.display, 'standalone'); assert.equal(mf.lang, 'ja');
  assert.ok(mf.name && mf.short_name && mf.theme_color);
  for (const i of mf.icons) assert.ok(fs.existsSync(path.join(root, 'docs/viewer', i.src)), i.src);
  for (const n of [192, 512]) {
    const b = fs.readFileSync(path.join(root, `docs/viewer/icon-${n}.png`));
    assert.equal(b.subarray(1, 4).toString(), 'PNG'); assert.equal(b.readUInt32BE(16), n); assert.equal(b.readUInt32BE(20), n);
  }
});

test('app/index.html: 固定の manifest link が無い（JS が見る用ページのときだけ足す）。SW の scope は ./', () => {
  const html = rd('app/index.html');
  assert.ok(!/<link[^>]+rel=["']?manifest/i.test(html), '固定の <link rel="manifest"> がある');
  assert.match(html, /register\('sw\.js', \{ scope: '\.\/' \}\)/);
});

test('pages.yml: app/ に index.html と docs/viewer をコピーし、cmp で同一を確かめ、__BUILD__ を置き換える', () => {
  const y = rd('.github/workflows/pages.yml');
  assert.match(y, /mkdir -p _site\/app/); assert.match(y, /cp app\/index\.html _site\/app\//);
  assert.match(y, /cp docs\/viewer\/\* _site\/app\//); assert.match(y, /cmp app\/index\.html _site\/app\/index\.html/);
  assert.match(y, /sed -i .*__BUILD__.*_site\/app\/sw\.js/);
});

test('pages.yml: recv/ に app/index.html を置き、cmp で同一を確かめる。docs/viewer は recv に置かない', () => {
  const y = rd('.github/workflows/pages.yml');
  assert.match(y, /mkdir -p _site\/recv/); assert.match(y, /cp app\/index\.html _site\/recv\//);
  assert.match(y, /cmp app\/index\.html _site\/recv\/index\.html/);
  assert.ok(!/_site\/recv\/?\s*$/m.test(y.split('\n').filter(l => /docs\/viewer/.test(l) && /_site\/recv/.test(l)).join('\n')) && !y.split('\n').some(l => /docs\/viewer/.test(l) && /_site\/recv/.test(l)), 'docs/viewer を recv に置いている');
});
