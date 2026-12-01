// 統合テスト: 模擬 RTDB（短歌＋ポーカーの実ルールを評価）に複数の端末をつなぐ
// 実行: node --experimental-eventsource --test tests/integration.test.cjs
const test = require('node:test');
const assert = require('node:assert/strict');
const N = require('../src/net.js');
const E = require('../src/engine.js');
const { createMock } = require('./mock_rtdb.cjs');
const { combinedRules } = require('../tools/make_rules.cjs');

const PASS = 'ぽーかー試験の合言葉-0123456789';
let mock, base, fk, key, NOW = 1_000_000;

test.before(async () => {
  fk = await N.familyKey(PASS);
  key = await N.cardKey(PASS);
  mock = createMock(combinedRules(fk), { clock: () => NOW });
  base = 'http://127.0.0.1:' + (await mock.listen());
});
test.after(() => mock.close());

function client(pid, name) {
  const db = new N.DbClient(base, fk + '/poker');
  const c = { pid, name, db, cache: {} };
  db.listen(() => {}, () => {});
  return c;
}
async function waitFor(fn, label, ms = 4000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { const v = await fn(); if (v) return v; await new Promise((r) => setTimeout(r, 5)); }
  throw new Error('timeout: ' + label);
}
const serverPoker = () => { const t = mock.tree(); return t && t[fk] && t[fk].poker; };
const sig = (tree) => { const tb = tree && tree.current && tree.tables && N.parseTable(tree.current, tree.tables[tree.current]); return tb ? tb.hands.map((h) => h.acts.length).join(',') + (tb.ended ? 'E' : '') : String(tree && tree.current); };
const synced = (cs) => waitFor(() => cs.every((c) => sig(c.db.tree) === sig(serverPoker())), '同期');
const closeAll = (cs) => cs.forEach((c) => c.db.close());
async function startTable(cs, settings) {
  for (const c of cs) await N.Actions.presence(c.db, c.pid, c.name);
  await waitFor(() => cs.every((c) => c.db.ready), 'ready');
  const online = N.onlinePlayers(serverPoker(), NOW, 0);
  assert.equal(online.length, cs.length);
  const tid = await N.Actions.start(cs[0].db, serverPoker(), online, settings || {}, key, cs[0].pid);
  assert.ok(tid);
  await synced(cs);
  return tid;
}
async function clearAll(cs) {
  const t = serverPoker();
  if (t && t.current) await N.Actions.abort(cs[0].db, t.current);
  await waitFor(() => cs.every((c) => !c.db.tree || !c.db.tree.current), 'ロビー');
  for (const c of cs) await c.db.remove('presence/' + c.pid); // 次の試験のオンライン人数に混ざらないように
}

for (const nPlayers of [2, 3, 5]) test(nPlayers + '台で数ハンド: 全端末が同じ状態を計算し、時間切れ・配札は誰が書いてもよい', async () => {
  const cs = ['pa', 'pb', 'pc', 'pd', 'pe'].slice(0, nPlayers).map((p, k) => client(p, '人' + k));
  try {
    const tid = await startTable(cs, { chips: 1000, every: 5, limit: 30 });
    let seed = 7;
    const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x80000000; };
    let hands = 0, timeouts = 0, over = false;
    for (let step = 0; step < 400 && hands < 12; step++) {
      NOW += 2000;
      const views = await Promise.all(cs.map((c) => N.derive(c.db.tree, key, c.cache)));
      // 全端末が同じ結果
      for (const v of views) assert.deepEqual(v.st.stacks, views[0].st.stacks, '端末間で一致');
      const { table, st } = views[0];
      assert.equal(st.stacks.reduce((a, b) => a + b, 0) + (st.hand && !st.hand.done ? st.hand.total.reduce((a, b) => a + b, 0) : 0), 1000 * nPlayers);
      hands = st.results.length;
      if (st.over) { over = true; break; }
      // 休みになった人は（画面で「戻る」を押して）戻る。記録はいまのハンドの末尾へ
      const awayK = st.away.findIndex((x, k) => x && st.stacks[k] + (st.hand && !st.hand.done ? st.hand.total[k] : 0) > 0);
      if (awayK >= 0 && rnd() < 0.5) {
        const hNo = table.hands.length - 1;
        assert.equal(await N.Actions.act(cs[awayK].db, tid, hNo, table.hands[hNo].acts.length, { p: cs[awayK].pid, k: 'back' }), true);
        await synced(cs); continue;
      }
      // 誰が書いてもよい記録（配札・時間切れ）: 全員が同時に書こうとして、1つだけ残る
      const d = N.duty(table, st, NOW);
      if (d) {
        if (d.kind === 'deal') {
          const r = await Promise.all(cs.map((c) => N.Actions.deal(c.db, tid, d.h, st.n, key, c.pid)));
          assert.equal(r.filter(Boolean).length, 1, '配札は1つだけ');
        } else {
          const r = await Promise.all(cs.map((c) => N.Actions.act(c.db, tid, d.h, d.i, { p: c.pid, k: 'to', f: d.f })));
          assert.equal(r.filter(Boolean).length, 1, '時間切れは1つだけ');
          timeouts++;
        }
        await synced(cs); continue;
      }
      const H = st.hand;
      if (!H || H.done) continue;
      const me = cs[H.toAct];
      const o = E.options(st, H.toAct);
      const r = rnd();
      if (r < 0.08) { NOW += 31000; continue; } // 考えこんで時間切れ
      const a = r < 0.2 ? { k: 'f' } : r < 0.75 || !o.canRaise ? { k: 'c' } : { k: 'r', v: r < 0.95 ? o.minTo : o.maxTo };
      // 休み中なら先に back
      if (st.away[H.toAct]) continue;
      assert.equal(await N.Actions.act(me.db, tid, H.no, table.hands[H.no].acts.length, Object.assign({ p: me.pid }, a)), true);
      await synced(cs);
    }
    assert.ok(hands >= 3 || (over && hands >= 1), 'ハンドが進む（または優勝が決まる）: ' + hands);
    void timeouts;
  } finally { await clearAll(cs); closeAll(cs); }
});

test('ルール: 終了後は書けない・配札の無いハンドに行動は書けない・キーの形・中止後の遅い書き込み', async () => {
  const cs = [client('pa', 'はは'), client('pb', 'ちち')];
  try {
    const tid = await startTable(cs);
    const db = cs[0].db;
    // 配札の無いハンドへの行動
    await assert.rejects(db.put('tables/' + tid + '/hands/h1/a/a0', { p: 'pa', k: 'c', t: N.SERVER_TIME }), N.DeniedError);
    // キーの形
    await assert.rejects(db.put('tables/' + tid + '/hands/h0/a/x0', { p: 'pa', k: 'c', t: N.SERVER_TIME }), N.DeniedError);
    await assert.rejects(db.put('tables/' + tid + '/hands/zz/deal', { c: 'x', t: N.SERVER_TIME, by: 'pa' }), N.DeniedError);
    // 知らない種類・時刻の偽り
    await assert.rejects(db.put('tables/' + tid + '/hands/h0/a/a0', { p: 'pa', k: 'zz', t: N.SERVER_TIME }), N.DeniedError);
    await assert.rejects(db.put('tables/' + tid + '/hands/h0/a/a0', { p: 'pa', k: 'c', t: 5 }), N.DeniedError);
    // 正しい行動は1回だけ
    assert.equal(await N.Actions.act(db, tid, 0, 0, { p: 'pa', k: 'c' }), true);
    assert.equal(await N.Actions.act(cs[1].db, tid, 0, 0, { p: 'pb', k: 'c' }), false);
    // 消せない
    await assert.rejects(db.remove('tables/' + tid + '/hands/h0/a/a0'), N.DeniedError);
    // 終了後は書けない
    assert.equal(await N.Actions.end(db, tid, 'pa'), true);
    assert.equal(await N.Actions.end(db, tid, 'pa'), false, 'ended は1回だけ');
    assert.equal(await N.Actions.act(db, tid, 0, 1, { p: 'pb', k: 'c' }), false);
    assert.equal(await N.Actions.deal(db, tid, 1, 2, key, 'pa'), false);
    // 中止後の遅い書き込み
    const tid2 = tid;
    assert.equal(await N.Actions.abort(db, tid2), true);
    assert.equal(await N.Actions.act(db, tid2, 0, 5, { p: 'pb', k: 'c' }), false);
    assert.equal(serverPoker() && serverPoker().tables, undefined, 'テーブルは消える');
  } finally { await clearAll(cs); closeAll(cs); }
});

test('current が中身の消えたテーブルを指して残っていても始められる・古いテーブルは次の開始で消える', async () => {
  const cs = [client('pa', 'はは'), client('pb', 'ちち')];
  try {
    const t1 = await startTable(cs);
    await cs[0].db.remove('tables/' + t1); // current だけ残る
    await waitFor(() => serverPoker().current === t1 && !serverPoker().tables, 'current だけ残る');
    const t2 = await N.Actions.start(cs[0].db, serverPoker(), N.onlinePlayers(serverPoker(), NOW, 0), {}, key, 'pa');
    assert.ok(t2 && t2 !== t1);
    assert.equal(serverPoker().current, t2);
    // 終わったテーブルからロビーへ（current だけ消す）→ 次の開始で古いテーブルが消える
    assert.equal(await N.Actions.end(cs[0].db, t2, 'pa'), true);
    assert.equal(await N.Actions.toLobby(cs[1].db, t2), true);
    assert.ok(serverPoker().tables[t2], '最終結果を見ている人のためにテーブルは残す');
    const t3 = await N.Actions.start(cs[0].db, serverPoker(), N.onlinePlayers(serverPoker(), NOW, 0), {}, key, 'pa');
    assert.deepEqual(Object.keys(serverPoker().tables), [t3]);
    assert.equal(await N.Actions.toLobby(cs[1].db, t2), false, '古い tid では戻さない');
  } finally { await clearAll(cs); closeAll(cs); }
});

test('配札は全端末で同じに読め、合言葉が違えば読めない・版の違うテーブルは書かない', async () => {
  const cs = [client('pa', 'はは'), client('pb', 'ちち')];
  try {
    await startTable(cs);
    const [a, b] = await Promise.all(cs.map((c) => N.derive(c.db.tree, key, c.cache)));
    assert.deepEqual(a.st.hand.cards, b.st.hand.cards);
    assert.equal(a.st.hand.cards.length, 9);
    const wrong = await N.cardKey('ちがう合言葉-0123456789');
    const w = await N.derive(cs[0].db.tree, wrong, {});
    assert.equal(w.st.stopped, 'bad', '読めない配札で止まる');
    const raw = JSON.parse(JSON.stringify(cs[0].db.tree));
    raw.tables[raw.current].meta.ver = 999;
    assert.equal((await N.derive(raw, key, {})).verMismatch, true);
    // 記録のキーの並びが違っても同じ（数値順で読む）
    const t = raw.tables[raw.current];
    t.meta.ver = E.ENGINE_VER;
    t.hands.h0.a = { a10: { p: 'x', k: 'c', t: 1 }, a1: { p: 'pb', k: 'c', t: 3 }, a0: { p: 'pa', k: 'c', t: 2 } };
    const tb = N.parseTable(raw.current, t);
    assert.deepEqual(tb.hands[0].acts.map((x) => x.t), [2, 3], '欠番（a2）で止まる');
  } finally { await clearAll(cs); closeAll(cs); }
});

test('時間切れ・配札の「書くべきもの」', () => {
  const table = { meta: { limit: 30 }, hands: [{ acts: [] }], ended: null };
  const st = { over: false, stopped: null, needDeal: false, hand: { no: 0, done: false, toAct: 1, turnStart: 1000 }, pids: ['pa', 'pb'], results: [] };
  assert.equal(N.duty(table, st, 31000 + N.TO_GRACE - 1), null);
  assert.deepEqual(N.duty(table, st, 31000 + N.TO_GRACE), { kind: 'to', h: 0, i: 0, f: 'pb', deadline: 31000 });
  const st2 = { over: false, stopped: null, needDeal: true, allAway: false, doneAt: 5000, handNo: 1, results: [{ showdown: true }] };
  assert.equal(N.duty(table, st2, 5000 + N.PAUSE_SHOWDOWN - 1), null);
  assert.equal(N.duty(table, st2, 5000 + N.PAUSE_SHOWDOWN).kind, 'deal');
  assert.equal(N.duty(table, Object.assign({}, st2, { allAway: true }), 1e9), null, '全員休みなら配らない');
  assert.equal(N.duty(Object.assign({}, table, { ended: { t: 1 } }), st2, 1e9), null);
});

test('開始の片付けは古いテーブルだけ（ほかの人が作っている途中のテーブルは消さない）', async () => {
  const cs = [client('pa', 'はは'), client('pb', 'ちち')];
  try {
    for (const c of cs) await N.Actions.presence(c.db, c.pid, c.name);
    await waitFor(() => cs.every((c) => c.db.ready), 'ready');
    await cs[1].db.put('tables/fresh1/meta', { players: ['pa', 'pb'], names: { pa: 'はは' }, chips: 1000, every: 8, limit: 60, button0: 0, ver: E.ENGINE_VER, createdAt: N.SERVER_TIME });
    const tid = await N.Actions.start(cs[0].db, serverPoker(), N.onlinePlayers(serverPoker(), NOW, 0), {}, key, 'pa', NOW);
    assert.ok(tid);
    assert.ok(serverPoker().tables.fresh1, '作ったばかりのテーブルは残す');
    await cs[0].db.remove('tables/fresh1');
  } finally { await clearAll(cs); closeAll(cs); }
});

test('ルール: meta の形・余計なキーは拒否', async () => {
  const cs = [client('pa', 'はは')];
  try {
    const db = cs[0].db;
    const good = { players: ['pa', 'pb'], names: { pa: 'はは' }, chips: 1000, every: 8, limit: 60, button0: 1, ver: 1, createdAt: N.SERVER_TIME };
    await assert.rejects(db.put('tables/x1/meta', Object.assign({}, good, { button0: 7 })), N.DeniedError);
    await assert.rejects(db.put('tables/x1/meta', Object.assign({}, good, { players: ['pa'] })), N.DeniedError);
    await assert.rejects(db.put('tables/x1/meta', Object.assign({}, good, { createdAt: 5 })), N.DeniedError);
    await assert.rejects(db.put('tables/x1/junk', { a: 1 }), N.DeniedError);
    await assert.rejects(db.put('junk', 1), N.DeniedError);
    await db.put('tables/x1/meta', good);
    await db.remove('tables/x1');
  } finally { closeAll(cs); }
});

test('時間制限なし（limit 0、仕様 §9）: 当番は to を書かない・配札の間は今まで通り', () => {
  const table = { meta: { limit: 0 }, hands: [{ acts: [] }], ended: null };
  const st = { over: false, stopped: null, needDeal: false, hand: { no: 0, done: false, toAct: 1, turnStart: 1000 }, pids: ['pa', 'pb'], results: [] };
  assert.equal(N.duty(table, st, 1000 + 99 * 3600e3), null, '99時間たっても時間切れを書かない');
  const st2 = { over: false, stopped: null, needDeal: true, allAway: false, doneAt: 5000, handNo: 1, results: [{ showdown: false }] };
  assert.equal(N.duty(table, st2, 5000 + N.PAUSE_FOLD - 1), null);
  assert.equal(N.duty(table, st2, 5000 + N.PAUSE_FOLD).kind, 'deal', 'ハンドの間の自動の間は時間で進む');
  const st3 = Object.assign({}, st2, { results: [{ showdown: true }] });
  assert.equal(N.duty(table, st3, 5000 + N.PAUSE_SHOWDOWN - 1), null);
  assert.equal(N.duty(table, st3, 5000 + N.PAUSE_SHOWDOWN).kind, 'deal');
  assert.deepEqual(N.cleanSettings({ limit: 0 }), { chips: 1000, every: 8, limit: 0 });
  assert.equal(N.cleanSettings({ limit: 45 }).limit, 60, '知らない値は既定');
  assert.equal(N.cleanSettings({ limit: '0' }).limit, 60);
  assert.equal(N.cleanSettings({}).limit, 60, '既定は 60 のまま');
});

test('ルール: 時間制限なし（limit 0）は通り、ほかの値は拒否。limit 0 で始めて to を書いても効かない・中止で戻れる', async () => {
  const cs = [client('pa', 'はは'), client('pb', 'ちち')];
  try {
    const db = cs[0].db;
    for (const bad of [45, -1, '0', 0.5, true]) {
      await assert.rejects(db.put('settings', { chips: 1000, every: 8, limit: bad }), N.DeniedError, 'settings.limit ' + JSON.stringify(bad));
    }
    await db.put('settings', { chips: 1000, every: 8, limit: 60 });
    await N.Actions.patchSettings(db, { chips: 1000, every: 8, limit: 60 }, { limit: 0 });
    assert.deepEqual(serverPoker().settings, { chips: 1000, every: 8, limit: 0 });
    await assert.rejects(db.patch('settings', { limit: 15 }), N.DeniedError);
    const good = { players: ['pa', 'pb'], names: { pa: 'はは' }, chips: 1000, every: 8, limit: 0, button0: 1, ver: E.ENGINE_VER, createdAt: N.SERVER_TIME };
    for (const bad of [45, -1, '0', null]) {
      const m = Object.assign({}, good, { limit: bad }); if (bad === null) delete m.limit;
      await assert.rejects(db.put('tables/x2/meta', m), N.DeniedError, 'meta.limit ' + JSON.stringify(bad));
    }
    await db.put('tables/x2/meta', good);
    await db.remove('tables/x2');
    await db.remove('settings'); // 後の試験に残さない
    // limit 0 で始める
    const tid = await startTable(cs, { chips: 1000, every: 8, limit: 0 });
    let v = await N.derive(cs[0].db.tree, key, cs[0].cache);
    assert.equal(v.table.meta.limit, 0);
    assert.equal(v.table.meta.ver, E.ENGINE_VER);
    const who = v.st.pids[v.st.hand.toAct];
    assert.equal(N.duty(v.table, v.st, NOW + 99 * 3600e3), null, '当番は to を書かない');
    NOW += 10 * 3600e3;
    assert.equal(await N.Actions.act(cs[1].db, tid, 0, 0, { p: 'pb', k: 'to', f: who }), true, '記録は書ける（ルールは形だけ見る）');
    await synced(cs);
    v = await N.derive(cs[0].db.tree, key, cs[0].cache);
    assert.equal(v.st.pids[v.st.hand.toAct], who, '10時間後の to は効かない');
    assert.deepEqual(v.st.away, [false, false]);
    // 抜けた人がいて止まっても、中止でロビーに戻れる
    assert.equal(await N.Actions.abort(cs[1].db, tid), true);
    await waitFor(() => !serverPoker().current && !serverPoker().tables, '中止でロビー');
  } finally { await clearAll(cs); closeAll(cs); }
});
