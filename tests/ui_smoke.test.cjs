// 画面コードの通し試験（ブラウザ無しで実行するため、最小限の DOM 代役を使う）
// public/index.html の script をそのまま 3 人分の独立した環境で動かし、
// 参加→ロビー→設定→開始→（ボタンで）行動→ハンドの結果→ここで終了→最終結果→ロビー、と進める。
// 他人の手札が DOM に出ないこと、実行時エラーが無いことを確かめる。見た目（CSS）は検査しない。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const N = require('../src/net.js');
const C = require('../src/cards.js');
const { createMock } = require('./mock_rtdb.cjs');
const { combinedRules } = require('../tools/make_rules.cjs');

// ---- DOM 代役（短歌の試験と同じもの） ----
class Text { constructor(t) { this.nodeType = 3; this.data = String(t); this.parent = null; } get textContent() { return this.data; } }
class El {
  constructor(tag) { this.nodeType = 1; this.tagName = tag.toUpperCase(); this.attrs = {}; this.children = []; this.parent = null; this.ls = {}; this.style = {}; this.value = ''; this.checked = false; this.disabled = false; this._cls = new Set(); }
  get className() { return [...this._cls].join(' '); }
  set className(v) { this._cls = new Set(String(v || '').split(/\s+/).filter(Boolean)); }
  get classList() { const s = this._cls; return { toggle: (c, on) => (on ?? !s.has(c)) ? s.add(c) : s.delete(c), add: (c) => s.add(c), contains: (c) => s.has(c) }; }
  get id() { return this.attrs.id; }
  set innerHTML(v) { this.children = []; this.html = String(v); }
  getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; }
  remove() { if (this.parent) this.parent.children = this.parent.children.filter((c) => c !== this); }
  replaceWith(x) { if (!this.parent) return; const p = this.parent; const i = p.children.indexOf(this); x.parent = p; p.children[i] = x; }
  setAttribute(k, v) { if (k === 'value') this.value = v; else if (k === 'disabled') this.disabled = true; else if (k === 'class') this.className = v; this.attrs[k] = String(v); }
  get textContent() { return this.children.map((c) => c.textContent).join(''); }
  set textContent(v) { this.replaceChildren(new Text(v)); }
  append(...xs) { for (const x of xs) { const n = (x == null || typeof x !== 'object') ? new Text(String(x)) : x; n.parent = this; this.children.push(n); } }
  replaceChildren(...xs) { this.children = []; this.append(...xs); }
  addEventListener(t, f) { (this.ls[t] = this.ls[t] || []).push(f); }
  fire(t, ev) { for (const f of this.ls[t] || []) f(Object.assign({ type: t, target: this, preventDefault() {}, isComposing: false }, ev)); }
  all() { const out = []; const rec = (n) => { for (const c of n.children) if (c.nodeType === 1) { out.push(c); rec(c); } }; rec(this); return out; }
}
const isLocalUrl = (u) => { const h = new URL(String(u)).hostname; return h === '127.0.0.1' || h === 'localhost'; };
const localOnlyFetch = (u, o) => { if (!isLocalUrl(u)) throw new Error('試験で外部に接続しようとしました: ' + u); return globalThis.fetch(u, o); };
class LocalOnlyEventSource extends globalThis.EventSource {
  constructor(u, o) { if (!isLocalUrl(u)) throw new Error('試験で外部に接続しようとしました: ' + u); super(u, o); }
}
function makeEnv(origin, errors, label) {
  const store = new Map();
  const body = new El('body');
  const appEl = new El('main'); appEl.attrs.id = 'app';
  const toastEl = new El('div'); toastEl.attrs.id = 'toast';
  body.append(appEl, toastEl);
  const timers = [];
  const u = new URL(origin);
  const loc = { hash: u.hash, search: u.search, pathname: u.pathname, origin: u.origin, hostname: u.hostname, href: u.href, reload() {} };
  const ctx = {
    console: { log() {}, warn() {}, error: (...a) => errors.push(label + ': ' + a.map((x) => (x && x.stack) || x).join(' ')) },
    document: {
      createElement: (t) => new El(t), createTextNode: (t) => new Text(t),
      getElementById: (id) => body.all().find((e) => e.id === id) || null,
      addEventListener() {}, visibilityState: 'visible',
    },
    localStorage: { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) },
    location: loc,
    history: { replaceState: () => { loc.hash = ''; } },
    navigator: {},
    confirm: () => true, prompt: () => {},
    setTimeout, clearTimeout,
    setInterval: (f, ms) => { const t = setInterval(f, ms); timers.push(t); return t; },
    URL, URLSearchParams, TextEncoder, TextDecoder, crypto: globalThis.crypto, atob, btoa, fetch: localOnlyFetch, EventSource: LocalOnlyEventSource,
    addEventListener() {},
  };
  ctx.window = ctx; ctx.globalThis = ctx;
  vm.createContext(ctx);
  return { ctx, appEl, toastEl, store, stop: () => timers.forEach(clearInterval) };
}

const html = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8');
const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((x) => x[1]);
async function until(fn, label, ms = 5000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { const v = fn(); if (v) return v; await new Promise((r) => setTimeout(r, 15)); }
  throw new Error('timeout: ' + label);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const btn = (env, re) => env.appEl.all().find((e) => e.tagName === 'BUTTON' && re.test(e.textContent) && !e.disabled);
const has = (env, re) => re.test(env.appEl.textContent);
const noJunk = (users, where) => users.forEach((u) => assert.ok(!/null|undefined|NaN/.test(u.appEl.textContent), where + ': ' + u.name + ' の画面に null/undefined/NaN: ' + u.appEl.textContent.slice(0, 300)));
/** 画面に出ている表のカード（aria-label が ♠A など） */
const inRanks = (e) => { for (let p = e.parent; p; p = p.parent) if (p.className === 'ranks') return true; return false; }; // 役の一覧表の見本は除く
const shownCards = (env) => env.appEl.all().filter((e) => e.attrs['aria-label'] && /^[♠♥♦♣]/.test(e.attrs['aria-label']) && !inRanks(e)).map((e) => e.attrs['aria-label']);

test('画面: 3人で 参加→設定→開始→行動→結果→ここで終了→最終結果→ロビー', async () => {
  const PASS = 'ui-poker-pass-0123456789';
  const fk = await N.familyKey(PASS);
  const key = await N.cardKey(PASS);
  const mock = createMock(combinedRules(fk));
  const dbPort = await mock.listen();
  const db = encodeURIComponent('http://127.0.0.1:' + dbPort);
  const errors = [];
  const users = ['はは', 'ちち', 'むすめ'].map((name) => {
    const env = makeEnv('http://127.0.0.1:8080/?db=' + db + '#' + encodeURIComponent(PASS), errors, name);
    env.name = name;
    for (const s of scripts) vm.runInContext(s, env.ctx, { filename: 'index.html' });
    return env;
  });
  const onUnhandled = (e) => errors.push('unhandled: ' + (e && e.stack || e));
  process.on('unhandledRejection', onUnhandled);
  const poker = () => mock.tree()[fk].poker;
  try {
    for (const [k, u] of users.entries()) {
      assert.ok(has(u, /参加する/));
      u.appEl.all().find((e) => e.tagName === 'INPUT').value = u.name;
      u.appEl.all().filter((e) => e.tagName === 'BUTTON' && e.parent && e.parent.className === 'icons')[k].fire('click');
      btn(u, /参加する/).fire('click');
    }
    await until(() => users.every((u) => btn(u, /3人ではじめる/)), 'ロビーに3人');
    const home = users[0].appEl.all().find((e) => e.tagName === 'A' && e.className === 'home');
    assert.equal(home.getAttribute('href'), '/');
    noJunk(users, 'ロビー');
    // 設定の共有
    btn(users[1], /^2,000$/).fire('click');
    await until(() => users.every((u) => { const b = btn(u, /^2,000$/); return b && b.classList.contains('on'); }), '設定の共有');
    btn(users[2], /^30秒$/).fire('click');
    await until(() => users.every((u) => { const b = btn(u, /^30秒$/); return b && b.classList.contains('on'); }), '設定の共有2');
    // 役の一覧
    btn(users[0], /役の一覧/).fire('click');
    assert.ok(has(users[0], /ロイヤルストレートフラッシュ/));
    btn(users[0], /3人ではじめる/).fire('click');
    await until(() => users.every((u) => has(u, /ポット/)), 'テーブル');
    noJunk(users, 'テーブル');

    // 他人の手札が出ていない（自分の2枚だけ）
    const t = poker(); const tb = N.parseTable(t.current, t.tables[t.current]);
    const cards = await N.decryptDeal(key, tb.hands[0].deal.c);
    const seatOf = (u) => tb.meta.players.indexOf(u.ctx.localStorage.getItem('tu.pid'));
    for (const u of users) {
      const i = seatOf(u);
      const mine = [C.cardStr(cards[2 * i]), C.cardStr(cards[2 * i + 1])];
      const vis = shownCards(u);
      assert.deepEqual(vis.slice().sort(), mine.slice().sort(), u.name + ' に見えるのは自分の2枚だけ: ' + vis);
      assert.ok(has(u, /いま：/), '今の役');
    }
    assert.equal(tb.meta.chips, 2000);
    assert.equal(tb.meta.limit, 30);

    // ボタン操作で1ハンド: 手番の人が「コール/チェック」を押し続ける（ショーダウンまで）
    const turnUser = () => users.find((u) => btn(u, /^(チェック|コール)/));
    // 最初の人はレイズ（½ポット→「○○ にレイズ」）
    const first = await until(turnUser, '最初の手番');
    btn(first, /½ポット/).fire('click');
    const rb = await until(() => btn(first, / にレイズ$/), 'レイズのボタン');
    const before0 = JSON.stringify(poker().tables);
    rb.fire('click');
    await until(() => JSON.stringify(poker().tables) !== before0, 'レイズが書かれる');
    await sleep(250);
    const lastAct = () => { const p = poker(); const tb2 = N.parseTable(p.current, p.tables[p.current]); const a = tb2.hands[0].acts; return a[a.length - 1]; };
    assert.equal(lastAct().k, 'r');
    assert.ok(lastAct().v > 40, 'BB(40) より上にレイズ: ' + lastAct().v);
    for (let k = 0; k < 20; k++) {
      const u = await until(() => turnUser() || users.some((x) => has(x, /の勝ち/)) && 'done', '手番');
      if (u === 'done') break;
      const before = JSON.stringify(poker().tables);
      btn(u, /^(チェック|コール)/).fire('click');
      await until(() => JSON.stringify(poker().tables) !== before, '行動が書かれる');
      await sleep(250); // 全員の画面に届くのを待つ（古い画面のボタンを押さないように）
    }
    await until(() => users.every((u) => has(u, /の勝ち/)), 'ハンドの結果');
    noJunk(users, '結果');
    // ショーダウンでは残った人の手札が全員に見える
    assert.ok(shownCards(users[0]).length >= 5 + 2 * 3 - 0, '場札5枚＋全員の手札');
    // 次のハンドが自動で配られる（休みでない人がいれば）…6〜9秒待つのは長いので、ここで終了を試す
    btn(users[2], /ここで終了/).fire('click');
    await until(() => users.every((u) => has(u, /ここで終了　結果/)), '最終結果');
    assert.ok(has(users[0], /1位/));
    noJunk(users, '最終結果');
    btn(users[1], /ロビーに戻る/).fire('click');
    await until(() => users.every((u) => btn(u, /3人ではじめる/)), 'ロビーに戻る');

    // 持ち時間「なし（ゆっくり）」に切り替えて、もう一度始めて、中止ボタンで戻る（仕様 §9）
    btn(users[1], /^なし（ゆっくり）$/).fire('click');
    await until(() => users.every((u) => { const b = btn(u, /^なし（ゆっくり）$/); return b && b.classList.contains('on') && !btn(u, /^30秒$/).classList.contains('on'); }), '時間制限なしの共有');
    assert.equal(poker().settings.limit, 0);
    btn(users[0], /3人ではじめる/).fire('click');
    await until(() => users.every((u) => has(u, /ポット/)), '2回目');
    const tid2 = poker().current;
    assert.equal(poker().tables[tid2].meta.limit, 0, 'meta に時間制限なし');
    await until(() => users.every((u) => has(u, /の番（時間制限なし）/)), '時間制限なしの表示');
    assert.ok(users.every((u) => !has(u, /残り \d+ 秒/)), '残り秒を出さない');
    assert.ok(users.every((u) => !u.appEl.all().some((e) => e.className === 'tbar')), '残り時間の帯を出さない');
    noJunk(users, '時間制限なしのテーブル');
    btn(users[1], /ゲームを中止/).fire('click');
    await until(() => users.every((u) => btn(u, /3人ではじめる/)), '中止でロビー');
    await until(() => !poker().current && !(poker().tables && poker().tables[tid2]), '中止したテーブルは消える');
    // 時間制限ありに戻せる
    btn(users[2], /^60秒$/).fire('click');
    await until(() => users.every((u) => { const b = btn(u, /^60秒$/); return b && b.classList.contains('on'); }), '時間制限ありに戻す');
    assert.equal(poker().settings.limit, 60);
  } finally {
    process.off('unhandledRejection', onUnhandled);
    users.forEach((u) => u.stop());
    await mock.close();
  }
  assert.deepEqual(errors, [], '実行時エラー');
  for (const u of users) assert.ok(!/エラー/.test(u.toastEl.textContent), 'エラー表示なし: ' + u.toastEl.textContent);
});
