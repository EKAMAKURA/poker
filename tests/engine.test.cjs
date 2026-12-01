// 進行の再生の検査
const test = require('node:test');
const assert = require('node:assert/strict');
const E = require('../src/engine.js');

const R = { 2: 2, 3: 3, 4: 4, 5: 5, 6: 6, 7: 7, 8: 8, 9: 9, T: 10, J: 11, Q: 12, K: 13, A: 14 };
const SU = { s: 0, h: 1, d: 2, c: 3 };
const cc = (str) => str.split(' ').map((x) => (R[x[0]] - 2) * 4 + SU[x[1]]);
const P = ['pa', 'pb', 'pc', 'pd', 'pe'];
const meta = (n, o) => Object.assign({ players: P.slice(0, n), chips: 1000, every: 8, limit: 60, button0: 0 }, o);
/** holes: 座席順 ['As Ad', 'Kc Kd', …]、board: '2c 7d 9h Js 3s' */
const deal = (holes, board, t) => ({ cards: cc(holes.join(' ') + ' ' + board), t: t || 1000, acts: [] });
let T = 1000;
const act = (p, k, v) => ({ p, k, v, t: (T += 1000) });
const sum = (st) => st.stacks.reduce((a, b) => a + b, 0) + (st.hand && !st.hand.done ? st.hand.total.reduce((a, b) => a + b, 0) : 0);

test('3人: ブラインドと手番、全員フォールドでBBの勝ち', () => {
  const h = deal(['As Ad', 'Kc Kd', '2c 7d'], '3h 8s 9c Jd 4h');
  let st = E.replay(meta(3), [h]);
  const H = st.hand;
  assert.equal(H.button, 0); assert.equal(H.sbSeat, 1); assert.equal(H.bbSeat, 2);
  assert.deepEqual(H.bet, [0, 10, 20]);
  assert.equal(H.toAct, 0, '3人ならボタンから');
  h.acts.push(act('pa', 'f'), act('pb', 'f'));
  st = E.replay(meta(3), [h]);
  assert.ok(st.hand.done);
  assert.deepEqual(st.stacks, [1000, 990, 1010]);
  assert.equal(st.needDeal, true);
  assert.equal(st.hand.result.showdown, false);
  assert.equal(st.hand.result.pots[0].returned, false);
});

test('2人: ボタン＝SB、プリフロップはボタンが先、フロップ以降は後', () => {
  const h = deal(['As Ad', 'Kc Kd'], '3h 8s 9c Jd 4h');
  let st = E.replay(meta(2), [h]);
  assert.equal(st.hand.sbSeat, 0); assert.equal(st.hand.bbSeat, 1);
  assert.equal(st.hand.toAct, 0);
  h.acts.push(act('pa', 'c'));
  st = E.replay(meta(2), [h]);
  assert.equal(st.hand.toAct, 1, 'BB のオプション');
  h.acts.push(act('pb', 'c'));
  st = E.replay(meta(2), [h]);
  assert.equal(st.hand.street, 1);
  assert.equal(st.hand.toAct, 1, 'フロップはボタンでない方から');
  h.acts.push(act('pb', 'c'), act('pa', 'c'), act('pb', 'c'), act('pa', 'c'), act('pb', 'c'), act('pa', 'c'));
  st = E.replay(meta(2), [h]);
  assert.ok(st.hand.done && st.hand.result.showdown);
  assert.deepEqual(st.stacks, [1020, 980]);
  assert.equal(st.hand.result.shown[0].name, 'ワンペア');
});

test('手番でない行動・できないレイズ・知らない種類は無視', () => {
  const h = deal(['As Ad', 'Kc Kd', '2c 7d'], '3h 8s 9c Jd 4h');
  h.acts.push(act('pb', 'f'), act('pa', 'r', 30), act('pa', 'x'));
  let st = E.replay(meta(3), [h]);
  assert.equal(st.hand.toAct, 0);
  assert.deepEqual(st.hand.folded, [false, false, false]);
  h.acts.push(act('pa', 'r', 40));
  st = E.replay(meta(3), [h]);
  assert.equal(st.hand.currentBet, 40);
  assert.equal(st.hand.toAct, 1);
  assert.equal(E.options(st, 1).minTo, 60, '最小レイズは直前の増分（20）');
});

test('足りないオールイン1回: 行動済みの人にレイズ権は戻らない', () => {
  // ハンド1: B が C から 870 取る → C 130
  const h1 = deal(['2c 3d', 'As Ad', 'Kc Kd'], '4h 8s 9c Jd 5h');
  h1.acts.push(act('pa', 'f'), act('pb', 'r', 870), act('pc', 'c'));
  for (let s = 0; s < 3; s++) h1.acts.push(act('pb', 'c'), act('pc', 'c'));
  let st = E.replay(meta(3), [h1]);
  assert.ok(st.hand.done);
  assert.deepEqual(st.stacks, [1000, 1870, 130]);
  // ハンド2: ボタン B、SB C、BB A、最初は B
  const h2 = deal(['2c 3d', 'As Ad', 'Kc Kd'], '4h 8s 9c Jd 5h', T += 1000);
  h2.acts.push(act('pb', 'r', 100));   // 増分 80
  h2.acts.push(act('pc', 'r', 130));   // オールイン（+30、足りない）
  st = E.replay(meta(3), [h1, h2]);
  assert.equal(st.hand.toAct, 0);
  assert.equal(E.options(st, 0).canRaise, true, 'A はまだ行動していない');
  h2.acts.push(act('pa', 'c'));
  st = E.replay(meta(3), [h1, h2]);
  assert.equal(st.hand.toAct, 1);
  const oB = E.options(st, 1);
  assert.equal(oB.canRaise, false, 'B は 100 で行動済み。上乗せ 30 < 80');
  assert.equal(oB.toCall, 30);
  h2.acts.push(act('pb', 'r', 500));   // 無効
  st = E.replay(meta(3), [h1, h2]);
  assert.equal(st.hand.toAct, 1);
  h2.acts.push(act('pb', 'c'));
  st = E.replay(meta(3), [h1, h2]);
  assert.equal(st.hand.street, 1);
  assert.equal(sum(st), 3000);
});

test('足りないオールイン2回の合計がフルレイズ以上なら、レイズ権が戻る', () => {
  // ハンド1で C 150, D 200 にする（ボタン A, SB B, BB C, UTG D）
  const h1 = deal(['As Ad', 'Ks Kd', '2c 3d', '4c 5d'], '7h 8s 9c Jd 2h');
  h1.acts.push(act('pd', 'r', 800), act('pa', 'c'), act('pb', 'f'), act('pc', 'r', 850)); // C の 850 は増分不足で無効
  h1.acts.push(act('pc', 'c'));
  h1.acts.push(act('pc', 'r', 50), act('pd', 'f'), act('pa', 'c')); // フロップ: C ベット、D フォールド、A コール
  for (let s = 0; s < 2; s++) h1.acts.push(act('pc', 'c'), act('pa', 'c'));
  let st = E.replay(meta(4), [h1]);
  assert.ok(st.hand.done);
  assert.deepEqual(st.stacks, [2660, 990, 150, 200]);
  // ハンド2: ボタン B、SB C、BB D、UTG A
  const h2 = deal(['As Ad', 'Ks Kd', '2c 3d', '4c 5d'], '7h 8s 9c Jd 2h', T += 1000);
  h2.acts.push(act('pa', 'r', 100), act('pb', 'c')); // B が残る（相手に行動できる人がいないとレイズは無意味なので不可）
  h2.acts.push(act('pc', 'r', 150));   // オールイン +50（足りない）
  h2.acts.push(act('pd', 'r', 200));   // オールイン +50（足りない）
  st = E.replay(meta(4), [h1, h2]);
  assert.equal(st.hand.toAct, 0);
  const o = E.options(st, 0);
  assert.equal(o.canRaise, true, '上乗せの合計 100 ≥ 80');
  assert.equal(o.minTo, 280, '最小レイズの増分は直前のフルレイズ（80）のまま');
  assert.equal(o.canRaise && E.options(st, 0).toCall, 100);
});

test('フルレイズのオールインで、行動済みの人にレイズ権が戻る', () => {
  const h1 = deal(['As Ad', 'Ks Kd', '2c 3d', '4c 5d'], '7h 8s 9c Jd 2h');
  h1.acts.push(act('pd', 'r', 800), act('pa', 'c'), act('pb', 'f'), act('pc', 'c'));
  for (let s = 0; s < 3; s++) h1.acts.push(act('pc', 'c'), act('pd', 'c'), act('pa', 'c'));
  let st = E.replay(meta(4), [h1]);
  assert.deepEqual(st.stacks, [2610, 990, 200, 200]);
  const h2 = deal(['As Ad', 'Ks Kd', '2c 3d', '4c 5d'], '7h 8s 9c Jd 2h', T += 1000);
  h2.acts.push(act('pa', 'r', 100), act('pb', 'c'), act('pc', 'r', 200), act('pd', 'r', 200));
  st = E.replay(meta(4), [h1, h2]);
  assert.equal(st.hand.toAct, 0);
  assert.equal(E.options(st, 0).canRaise, true);
  assert.equal(E.options(st, 0).minTo, 300);
});

test('サイドポット: 段・参加者・返却', () => {
  const pots = E.sidePots([100, 300, 300, 0], [false, false, true, false], [true, true, true, true]);
  assert.deepEqual(pots, [{ amount: 300, eligible: [0, 1], contributors: [0, 1, 2] }, { amount: 400, eligible: [1], contributors: [1, 2] }]);
  const p2 = E.sidePots([50, 200, 500], [false, false, false], [true, true, true]);
  assert.deepEqual(p2.map((p) => [p.amount, p.eligible.join()]), [[150, '0,1,2'], [300, '1,2'], [300, '2']]);
  // 誰もコールしない上乗せは返却
  const h = deal(['As Ad', 'Ks Kd'], '2c 7h 9d Jc 3s');
  h.acts.push(act('pa', 'r', 1000), act('pb', 'f'));
  const st = E.replay(meta(2), [h]);
  assert.deepEqual(st.stacks, [1020, 980]);
});

test('全員オールインで場札を最後まで開いてショーダウン', () => {
  const h = deal(['As Ad', 'Ks Kd', 'Qs Qd'], '2c 7h 9d Jc 3s');
  h.acts.push(act('pa', 'r', 1000), act('pb', 'c'), act('pc', 'c'));
  const st = E.replay(meta(3), [h]);
  assert.ok(st.hand.done && st.hand.result.showdown);
  assert.equal(st.hand.result.board, 5);
  assert.deepEqual(st.stacks, [3000, 0, 0]);
  assert.equal(st.over, true);
  assert.equal(st.standings[0].pid, 'pa');
});

test('引き分けは分ける', () => {
  const h = deal(['2c 3d', '2d 3c', '4c 5d'], 'As Ks Qs Js Ts');
  h.acts.push(act('pa', 'f'), act('pb', 'c'), act('pc', 'c'));
  for (let s = 0; s < 3; s++) h.acts.push(act('pb', 'c'), act('pc', 'c'));
  const st = E.replay(meta(3), [h]);
  assert.deepEqual(st.stacks, [1000, 1000, 1000]);
  assert.deepEqual(st.hand.result.pots[0].winners, [1, 2]);
});

test('時間切れ: 持ち時間前は無効、過ぎたら自動で休み、以後は待たずに自動、back で戻る', () => {
  const h = deal(['As Ad', 'Kc Kd', '2c 7d'], '3h 8s 9c Jd 4h', 10000);
  h.acts.push({ p: 'pb', k: 'to', f: 'pa', t: 69000 });
  let st = E.replay(meta(3), [h]);
  assert.equal(st.hand.toAct, 0, '早すぎる時間切れは無効');
  h.acts.push({ p: 'pb', k: 'to', f: 'pb', t: 70000 });
  st = E.replay(meta(3), [h]);
  assert.equal(st.hand.toAct, 0, '対象が手番の人でなければ無効');
  h.acts.push({ p: 'pb', k: 'to', f: 'pa', t: 70000 });
  st = E.replay(meta(3), [h]);
  assert.equal(st.hand.folded[0], true, 'コールが要るのでフォールド');
  assert.equal(st.away[0], true);
  assert.equal(st.hand.toAct, 1);
  h.acts.push({ p: 'pb', k: 'f', t: 71000 });
  st = E.replay(meta(3), [h]);
  assert.ok(st.hand.done);
  const h2 = deal(['As Ad', 'Kc Kd', '2c 7d'], '3h 8s 9c Jd 4h', 80000);
  h2.acts.push({ p: 'pb', k: 'c', t: 81000 }, { p: 'pc', k: 'c', t: 82000 });
  st = E.replay(meta(3), [h, h2]);
  assert.equal(st.hand.street, 1, 'BB(休み)は待たずにチェック');
  h2.acts.push({ p: 'pa', k: 'back', t: 83000 });
  st = E.replay(meta(3), [h, h2]);
  assert.equal(st.away[0], false);
  assert.equal(st.hand.turnStart, 82000, 'back は手番の時計を動かさない');
  assert.equal(sum(st), 3000);
});

test('ハンドが終わった後の記録は back 以外無視、back はハンドの間でも効く', () => {
  const h = deal(['As Ad', 'Kc Kd', '2c 7d'], '3h 8s 9c Jd 4h', 10000);
  h.acts.push({ p: 'pb', k: 'to', f: 'pa', t: 70000 });
  h.acts.push({ p: 'pb', k: 'f', t: 71000 });
  h.acts.push({ p: 'pc', k: 'r', v: 500, t: 72000 });
  h.acts.push({ p: 'pa', k: 'back', t: 73000 });
  const st = E.replay(meta(3), [h]);
  assert.deepEqual(st.stacks, [1000, 990, 1010]);
  assert.equal(st.away[0], false);
  assert.equal(st.allAway, false);
});

test('チップのある人が全員休みなら、次を配らない', () => {
  const h = deal(['As Ad', 'Kc Kd'], '3h 8s 9c Jd 4h', 10000);
  h.acts.push({ p: 'pb', k: 'to', f: 'pa', t: 70000 });
  let st = E.replay(meta(2), [h]);
  assert.ok(st.hand.done);
  assert.equal(st.allAway, false);
  const h2 = deal(['As Ad', 'Kc Kd'], '3h 8s 9c Jd 4h', 80000);
  h2.acts.push({ p: 'pa', k: 'to', f: 'pb', t: 140000 });
  st = E.replay(meta(2), [h, h2]);
  assert.ok(st.hand.done, '全員休みでもそのハンドは最後まで');
  assert.equal(st.allAway, true);
});

test('順位: 同時脱落は開始時のチップで、同じなら同順位。途中終了はハンド開始時のチップ', () => {
  const h = deal(['As Ad', 'Ks Kd', 'Qs Qd'], '2c 7h 9d Jc 3s');
  h.acts.push(act('pa', 'r', 1000), act('pb', 'c'), act('pc', 'c'));
  let st = E.replay(meta(3), [h]);
  assert.deepEqual(st.standings.map((r) => [r.pid, r.rank]), [['pa', 1], ['pb', 2], ['pc', 2]]);
  const h2 = deal(['As Ad', 'Ks Kd', 'Qs Qd'], '2c 7h 9d Jc 3s');
  h2.acts.push(act('pa', 'r', 500));
  st = E.replay(meta(3), [h2]);
  assert.deepEqual(st.standings.map((r) => r.chips), [1000, 1000, 1000]);
  assert.ok(st.standings.every((r) => r.rank === 1));
});

test('不正な配札・復号待ちで止まる', () => {
  assert.equal(E.replay(meta(3), [{ cards: [0, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9], t: 1, acts: [] }]).stopped, 'bad');
  assert.equal(E.replay(meta(3), [{ cards: null, t: 1, acts: [] }]).stopped, 'cards');
  assert.equal(E.validDeal([1, 2, 3, 4, 5, 6, 7, 8, 9], 2), true);
  assert.equal(E.validDeal([1, 2, 3, 4, 5, 6, 7, 8, 52], 2), false);
});

test('相手が全員オールインならレイズできない（コールのみ）', () => {
  const h = deal(['As Ad', 'Kc Kd'], '3h 8s 9c Jd 4h');
  h.acts.push(act('pa', 'r', 1000));
  const st = E.replay(meta(2), [h]);
  const o = E.options(st, 1);
  assert.equal(o.canRaise, false);
  assert.equal(o.toCall, 980);
});

test('ブラインドの上昇', () => {
  assert.deepEqual(E.blindsAt(0, 1000), { sb: 10, bb: 20 });
  assert.deepEqual(E.blindsAt(9, 1000), { sb: 500, bb: 1000 });
  assert.deepEqual(E.blindsAt(10, 1000), { sb: 1000, bb: 2000 });
  assert.deepEqual(E.blindsAt(1, 2000), { sb: 30, bb: 60 });
  const hs = [];
  for (let i = 0; i < 3; i++) { const h = deal(['As Ad', 'Kc Kd'], '3h 8s 9c Jd 4h', T += 1000); h.acts.push(act(i % 2 ? 'pb' : 'pa', 'f')); hs.push(h); }
  const st = E.replay(meta(2, { every: 1 }), hs);
  assert.equal(st.results.length, 3);
  assert.equal(st.hand.level, 2);
  assert.equal(sum(st), 2000);
});

test('BB が払いきれないときも、プリフロップのコール額は BB の額', () => {
  // ハンド1: B が C から 990 取る → C 10。ハンド2: ボタン B、SB C(10 でオールイン)、BB A
  const h1 = deal(['2c 3d', 'As Ad', 'Kc Kd'], '4h 8s 9c Jd 5h');
  h1.acts.push(act('pa', 'f'), act('pb', 'r', 990), act('pc', 'c'));
  for (let s = 0; s < 3; s++) h1.acts.push(act('pb', 'c'), act('pc', 'c'));
  let st = E.replay(meta(3), [h1]);
  assert.deepEqual(st.stacks, [1000, 1990, 10]);
  const h2 = deal(['2c 3d', 'As Ad', 'Kc Kd'], '4h 8s 9c Jd 5h', T += 1000);
  st = E.replay(meta(3), [h1, h2]);
  assert.equal(st.hand.allin[2], true);
  assert.equal(E.options(st, 1).toCall, 20);
});

test('乱数で多数のハンド: チップ保存・異常なし・手番は休みでない・同じ記録なら同じ結果', () => {
  let seed = 12345;
  const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x80000000; };
  let handsPlayed = 0;
  for (let game = 0; game < 80; game++) {
    const n = 2 + (game % 4);
    const m = meta(n, { every: 3, button0: game % n });
    const hands = [];
    let st = E.replay(m, hands);
    let guard = 0;
    while (!st.over && guard++ < 500) {
      if (st.needDeal) {
        const deck = Array.from({ length: 52 }, (_, i) => i);
        for (let i = 51; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [deck[i], deck[j]] = [deck[j], deck[i]]; }
        hands.push({ cards: deck.slice(0, 2 * n + 5), t: (T += 1000), acts: [] });
      } else {
        const i = st.hand.toAct; const o = E.options(st, i);
        const r = rnd();
        const cur = hands[hands.length - 1].acts;
        if (r < 0.03) cur.push({ p: P[(i + 1) % n], k: 'c', t: (T += 1000) });
        else if (r < 0.06) cur.push({ p: 'pa', k: 'to', f: P[i], t: (T += 61000) });
        else if (r < 0.09) cur.push({ p: P[Math.floor(rnd() * n)], k: 'back', t: (T += 1000) });
        else if (r < 0.2) cur.push({ p: P[i], k: 'f', t: (T += 1000) });
        else if (r < 0.6 || !o.canRaise) cur.push({ p: P[i], k: 'c', t: (T += 1000) });
        else cur.push({ p: P[i], k: 'r', v: r < 0.9 ? o.minTo + Math.floor(rnd() * 3) * 20 : o.maxTo, t: (T += 1000) });
      }
      st = E.replay(m, hands);
      assert.equal(sum(st), 1000 * n, 'チップの合計');
      assert.equal(st.anomaly, null);
      assert.ok(st.stacks.every((x) => x >= 0));
      if (st.hand && !st.hand.done) assert.ok(st.hand.toAct >= 0 && !st.away[st.hand.toAct], '進行中なら手番がいて、休みでない');
    }
    handsPlayed += st.results.length;
    const again = E.replay(m, JSON.parse(JSON.stringify(hands)));
    assert.deepEqual(again.stacks, st.stacks, '決定的');
  }
  assert.ok(handsPlayed > 500, 'ハンド数 ' + handsPlayed);
});

test('終わったハンドに、次の配札より後の時刻で書かれた back は無視（次のハンドの経過を書き換えない）', () => {
  const h = deal(['As Ad', 'Kc Kd', '2c 7d'], '3h 8s 9c Jd 4h', 10000);
  h.acts.push({ p: 'pb', k: 'to', f: 'pa', t: 70000 }, { p: 'pb', k: 'f', t: 71000 }); // A 休み
  const h2 = deal(['As Ad', 'Kc Kd', '2c 7d'], '3h 8s 9c Jd 4h', 80000);
  h2.acts.push({ p: 'pb', k: 'c', t: 81000 }, { p: 'pc', k: 'c', t: 82000 }); // BB の A（休み）は自動チェック→フロップ
  const before = E.replay(meta(3), [h, h2]);
  assert.equal(before.hand.street, 1);
  h.acts.push({ p: 'pa', k: 'back', t: 85000 }); // 次の配札（80000）より後に、前のハンドへ書かれた
  const after = E.replay(meta(3), [h, h2]);
  assert.equal(after.hand.street, 1, '経過は変わらない');
  assert.equal(after.away[0], true, '戻れていない（もう一度押してもらう）');
  h.acts.pop();
  h.acts.push({ p: 'pa', k: 'back', t: 75000 }); // 次の配札より前なら効く
  const ok = E.replay(meta(3), [h, h2]);
  assert.equal(ok.away[0], false);
  assert.equal(ok.hand.street, 0, 'A は休みでないので自分で行動する');
});

test('時間制限なし（limit 0、仕様 §9）: to は何時間後でも効かず休みにならない。何時間後の行動も有効。ふつうの設定は今まで通り', () => {
  const h = deal(['As Ad', 'Kc Kd', '2c 7d'], '3h 8s 9c Jd 4h', 10000);
  h.acts.push({ p: 'pb', k: 'to', f: 'pa', t: 10000 + 10 * 3600e3 });
  let st = E.replay(meta(3, { limit: 0 }), [h]);
  assert.equal(st.hand.toAct, 0, '10時間たっても to は効かない');
  assert.deepEqual(st.away, [false, false, false], '休みにならない');
  assert.deepEqual(st.hand.folded, [false, false, false]);
  h.acts.push({ p: 'pa', k: 'c', t: 10000 + 20 * 3600e3 }, { p: 'pc', k: 'to', f: 'pb', t: 10000 + 30 * 3600e3 });
  st = E.replay(meta(3, { limit: 0 }), [h]);
  assert.equal(st.hand.toAct, 1, '20時間後のコールは有効、次の人の to も効かない');
  assert.equal(st.hand.turnStart, 10000 + 20 * 3600e3, 'to は手番の時計も動かさない');
  assert.equal(sum(st), 3000);
  // 同じ記録を時間制限ありで再生すると、今まで通り to が効く
  const timed = E.replay(meta(3, { limit: 60 }), [h]);
  assert.equal(timed.away[0], true, '60秒なら最初の to で休み');
  assert.equal(timed.hand.folded[0], true);
  const h30 = deal(['As Ad', 'Kc Kd', '2c 7d'], '3h 8s 9c Jd 4h', 10000);
  h30.acts.push({ p: 'pb', k: 'to', f: 'pa', t: 39999 });
  assert.equal(E.replay(meta(3, { limit: 30 }), [h30]).away[0], false, '30秒: 締め切り前の to は無効（今まで通り）');
  h30.acts.push({ p: 'pb', k: 'to', f: 'pa', t: 40000 });
  assert.equal(E.replay(meta(3, { limit: 30 }), [h30]).away[0], true, '30秒: 締め切りちょうどの to は有効（今まで通り）');
  assert.equal(E.ENGINE_VER, 2, '版を上げた');
});
