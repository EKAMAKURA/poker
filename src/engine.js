/* kamafamホールデム: 進行の再生（テーブル情報＋各ハンドの配札＋行動の記録 → 今の状態）
 * 全端末が同じ記録から同じ結果を出すこと（決定性）が最重要。時計・乱数・端末の状態を使わない。 */
(function (root) {
  'use strict';
  const C = (typeof module !== 'undefined' && module.exports) ? require('./cards.js') : root.PKC;

  /** 再生ルールの版。変えたら上げる（違う版の端末はそのテーブルに書かない） */
  const ENGINE_VER = 2; // 2: 時間制限なし（meta.limit === 0）（2026-12-01、仕様 §9）

  // ブラインド（初期チップ 1000 基準。倍率は chips/1000）
  const BLINDS = [[10, 20], [15, 30], [25, 50], [50, 100], [75, 150], [100, 200], [150, 300], [200, 400], [300, 600], [500, 1000]];
  function blindsAt(level, startChips) {
    const m = Math.max(1, Math.round(startChips / 1000));
    let sb, bb;
    if (level < BLINDS.length) [sb, bb] = BLINDS[level];
    else { const k = Math.pow(2, level - BLINDS.length + 1); sb = 500 * k; bb = 1000 * k; }
    return { sb: sb * m, bb: bb * m };
  }

  /** 配札の検査: 2×席数＋5 枚、0〜51 の整数で重複なし */
  function validDeal(cards, n) {
    if (!Array.isArray(cards) || cards.length !== 2 * n + 5) return false;
    const seen = new Set();
    for (const c of cards) { if (!Number.isInteger(c) || c < 0 || c > 51 || seen.has(c)) return false; seen.add(c); }
    return true;
  }

  /** 賭け額の段ごとのポット。{ amount, eligible:[勝負できる人], contributors:[賭けた人] } */
  function sidePots(total, folded, inHand) {
    const levels = [...new Set(total.filter((x) => x > 0))].sort((a, b) => a - b);
    const pots = [];
    let prev = 0;
    for (const lv of levels) {
      let amount = 0; const eligible = []; const contributors = [];
      for (let i = 0; i < total.length; i++) {
        if (total[i] > prev) { amount += Math.min(total[i], lv) - prev; contributors.push(i); }
        if (total[i] >= lv && !folded[i] && inHand[i]) eligible.push(i);
      }
      if (amount > 0) pots.push({ amount, eligible, contributors });
      prev = lv;
    }
    // 勝負できる人が同じ段はまとめる
    const out = [];
    for (const p of pots) {
      const last = out[out.length - 1];
      if (last && last.eligible.join() === p.eligible.join()) {
        last.amount += p.amount;
        last.contributors = [...new Set(last.contributors.concat(p.contributors))].sort((a, b) => a - b);
      } else out.push(p);
    }
    return out;
  }

  /**
   * meta: { players:[pid], chips, every, limit(秒。0＝時間制限なし), button0 }
   * hands: [{ cards:[2n+5 枚]|null, t, acts:[{p,k,v,f,t}] }]（acts は番号順・欠番なし）
   *   cards が null（復号待ち）なら、そのハンドの手前で止める。不正な配札なら bad で止める
   */
  function replay(meta, hands) {
    const pids = meta.players;
    const n = pids.length;
    const seatOf = (p) => pids.indexOf(p);
    const untimed = meta.limit === 0; // 時間制限なし（§9）: 締め切りが無く、to は効かない
    const limitMs = untimed ? Infinity : meta.limit * 1000;
    const stacks = new Array(n).fill(meta.chips);
    const away = new Array(n).fill(false);
    const bustAt = new Array(n).fill(-1);   // 脱落したハンド番号
    const bustFrom = new Array(n).fill(0);  // 脱落したハンドの開始時のチップ（同時脱落の順位用）
    const results = [];
    let button = -1;
    let hand = null;
    let anomaly = null;

    const aliveSeats = () => { const a = []; for (let i = 0; i < n; i++) if (stacks[i] > 0) a.push(i); return a; };
    const nextIn = (from, mask) => { for (let k = 1; k <= n; k++) { const i = (from + k) % n; if (mask[i]) return i; } return -1; };
    const canAct = (H, i) => H.inHand[i] && !H.folded[i] && !H.allin[i];
    const firstToAct = (H, from) => { for (let k = 0; k < n; k++) { const i = (from + k) % n; if (canAct(H, i)) return i; } return -1; };
    const liveSeats = (H) => { const a = []; for (let i = 0; i < n; i++) if (H.inHand[i] && !H.folded[i]) a.push(i); return a; };
    const activeSeats = (H) => { const a = []; for (let i = 0; i < n; i++) if (canAct(H, i)) a.push(i); return a; };
    const boardCount = (H) => [0, 3, 4, 5][H.street];

    function startHand(hno, rec) {
      const inHand = stacks.map((s) => s > 0);
      const btn = button < 0
        ? (inHand[meta.button0 % n] ? meta.button0 % n : nextIn(meta.button0 % n, inHand))
        : nextIn(button, inHand); // 前回のボタン席から時計回りで、チップのある最初の席
      const cnt = inHand.filter(Boolean).length;
      const sbSeat = cnt === 2 ? btn : nextIn(btn, inHand);
      const bbSeat = nextIn(sbSeat, inHand);
      const level = Math.floor(hno / meta.every);
      const bl = blindsAt(level, meta.chips);
      const H = {
        no: hno, button: btn, sbSeat, bbSeat, level, sb: bl.sb, bb: bl.bb,
        startStacks: stacks.slice(),
        inHand, folded: new Array(n).fill(false), allin: new Array(n).fill(false),
        bet: new Array(n).fill(0), total: new Array(n).fill(0),
        acted: new Array(n).fill(false), actedLevel: new Array(n).fill(0),
        street: 0, currentBet: 0, minRaise: bl.bb,
        toAct: -1, turnStart: rec.t, lastT: rec.t,
        cards: rec.cards, done: false, result: null, log: [],
      };
      pay(H, sbSeat, bl.sb);
      pay(H, bbSeat, bl.bb);
      H.currentBet = bl.bb; // BB が払いきれなくても、プリフロップの基準額は BB の額
      H.toAct = firstToAct(H, cnt === 2 ? sbSeat : nextIn(bbSeat, inHand));
      afterAction(H, null);
      return H;
    }

    function pay(H, i, amt) {
      const x = Math.max(0, Math.min(amt, stacks[i]));
      stacks[i] -= x; H.bet[i] += x; H.total[i] += x;
      if (stacks[i] === 0) H.allin[i] = true;
    }

    function roundComplete(H) {
      const act = activeSeats(H);
      if (act.length === 0) return true;
      const maxBet = Math.max(...H.bet);
      // 行動できるのが1人で、その人の賭けが一番多い＝もう賭け合う相手がいない
      if (act.length === 1 && H.bet[act[0]] >= maxBet) return true;
      return act.every((i) => H.acted[i] && H.bet[i] === H.currentBet);
    }

    /** acted: いま行動した席（null は配った直後） */
    function afterAction(H, acted) {
      if (liveSeats(H).length === 1) return finish(H, false);
      if (!roundComplete(H)) {
        H.toAct = firstToAct(H, acted == null ? H.toAct : (acted + 1) % n);
        if (H.toAct < 0) finish(H, true);
        return;
      }
      if (activeSeats(H).length <= 1 || H.street === 3) return finish(H, true);
      H.street++;
      for (let i = 0; i < n; i++) { H.bet[i] = 0; H.acted[i] = false; H.actedLevel[i] = 0; }
      H.currentBet = 0; H.minRaise = H.bb;
      H.toAct = firstToAct(H, (H.button + 1) % n);
      H.turnStart = H.lastT;
    }

    /** レイズしてよいか: まだ行動していない、または最後に行動してからフルレイズ分以上の上乗せを受けた。相手に行動できる人がいる */
    function mayRaise(H, i) {
      const others = activeSeats(H).some((j) => j !== i);
      return others && (!H.acted[i] || H.currentBet - H.actedLevel[i] >= H.minRaise);
    }

    /** 有効なら true（状態を進める）。無効なら何もしない */
    function apply(H, i, kind, v) {
      const toCall = H.currentBet - H.bet[i];
      if (kind === 'f') {
        H.folded[i] = true;
      } else if (kind === 'c') {
        pay(H, i, toCall);
      } else if (kind === 'r') {
        if (typeof v !== 'number' || !Number.isFinite(v)) return false;
        v = Math.floor(v);
        const maxTotal = H.bet[i] + stacks[i];
        if (v >= maxTotal) v = maxTotal;
        const isAllin = v === maxTotal;
        if (v <= H.currentBet) {
          if (!isAllin) return false;
          pay(H, i, v - H.bet[i]); // 足りないオールイン＝コール扱い
        } else {
          if (!mayRaise(H, i)) return false;
          const by = v - H.currentBet;
          if (by >= H.minRaise) H.minRaise = by;     // フルレイズ: 最小レイズの増分を更新
          else if (!isAllin) return false;           // 足りないレイズはオールインのときだけ
          H.currentBet = v;
          pay(H, i, v - H.bet[i]);
        }
      } else return false;
      H.acted[i] = true; H.actedLevel[i] = H.currentBet;
      return true;
    }

    function autoMove(H, i) {
      const kind = H.currentBet - H.bet[i] <= 0 ? 'c' : 'f'; // チェックできればチェック、でなければフォールド
      apply(H, i, kind);
      H.log.push({ seat: i, k: kind, auto: true });
      afterAction(H, i);
    }
    function autoAway(H) {
      let guard = 0;
      while (!H.done && H.toAct >= 0 && away[H.toAct] && guard++ < 1000) autoMove(H, H.toAct);
    }

    /** nextDealT: 次のハンドの配札の時刻（無ければ Infinity） */
    function step(H, a, nextDealT) {
      if (!a || typeof a !== 'object') return;
      const ps = seatOf(a.p);
      // back は記録の位置から効く（手番の時計は動かさない）。ただし終わったハンドに、次の配札より後の時刻で
      // 書かれた back（次のハンドが届く前に押した）は無視する。効かせると次のハンドの経過が書き換わるため
      if (a.k === 'back') {
        if (H.done && typeof a.t === 'number' && a.t >= nextDealT) return;
        if (ps >= 0) away[ps] = false;
        return;
      }
      if (H.done) return; // ハンドが終わった後の記録は back 以外すべて無視
      autoAway(H);
      if (H.done) return;
      const i = H.toAct;
      if (a.k === 'to') {
        // 対象が今の手番の人で、持ち時間を過ぎていれば有効
        if (untimed || seatOf(a.f) !== i || typeof a.t !== 'number' || a.t < H.turnStart + limitMs) return;
        away[i] = true;
        H.lastT = a.t; H.turnStart = a.t;
        autoMove(H, i);
        autoAway(H);
        return;
      }
      if (ps !== i) return; // 手番でない
      if (!apply(H, i, a.k, a.v)) return;
      H.log.push({ seat: i, k: a.k, v: a.v });
      if (typeof a.t === 'number') { H.lastT = a.t; H.turnStart = a.t; }
      afterAction(H, i);
      autoAway(H);
    }

    function finish(H, showdown) {
      H.done = true; H.toAct = -1;
      const live = liveSeats(H);
      const won = new Array(n).fill(0);
      const shown = {};
      let pots;
      if (!showdown || live.length === 1) {
        showdown = false;
        pots = sidePots(H.total, H.folded, H.inHand).map((p) => {
          // 勝負なし: 残った1人が全部取る。参加者がその人だけの段は「返却」
          const w = live[0];
          won[w] += p.amount;
          return { amount: p.amount, winners: [w], returned: p.contributors.length === 1 };
        });
      } else {
        const board = H.cards.slice(2 * n, 2 * n + 5);
        for (const i of live) {
          const bh = C.bestHand([H.cards[2 * i], H.cards[2 * i + 1]].concat(board));
          shown[i] = { score: bh.score, name: bh.name, best: bh.best, cat: bh.cat };
        }
        const fromButton = (arr) => arr.slice().sort((a, b) => ((a - H.button - 1 + 2 * n) % n) - ((b - H.button - 1 + 2 * n) % n));
        pots = sidePots(H.total, H.folded, H.inHand).map((p) => {
          if (!p.eligible.length) { anomaly = anomaly || ('勝負できる人がいない段 (hand ' + H.no + ')'); return { amount: p.amount, winners: [], returned: false }; }
          const top = Math.max(...p.eligible.map((i) => shown[i].score));
          const ws = fromButton(p.eligible.filter((i) => shown[i].score === top));
          const each = Math.floor(p.amount / ws.length);
          let rest = p.amount - each * ws.length;
          for (const w of ws) { won[w] += each + (rest > 0 ? 1 : 0); if (rest > 0) rest--; } // 端数は1枚ずつボタンの左から
          return { amount: p.amount, winners: ws, returned: p.contributors.length === 1 && p.eligible.length === 1 };
        });
        // 万一の段（理論上起きない）は最初の勝者へ。チップを消さない
        for (const p of pots) if (!p.winners.length) { const w = pots.find((q) => q.winners.length).winners[0]; won[w] += p.amount; p.winners = [w]; }
      }
      for (let i = 0; i < n; i++) stacks[i] += won[i];
      H.result = { no: H.no, showdown, pots, won, shown, board: showdown ? 5 : boardCount(H), t: H.lastT };
    }

    // ---- 再生 ----
    let h = 0, stopped = null;
    for (h = 0; h < hands.length; h++) {
      if (aliveSeats().length <= 1) break;
      const rec = hands[h];
      if (!rec || rec.cards == null) { stopped = 'cards'; break; }
      if (!validDeal(rec.cards, n)) { stopped = 'bad'; break; }
      hand = startHand(h, rec);
      button = hand.button;
      const nextT = hands[h + 1] && typeof hands[h + 1].t === 'number' ? hands[h + 1].t : Infinity;
      for (const a of rec.acts || []) step(hand, a, nextT);
      autoAway(hand);
      if (!hand.done) break;
      for (let i = 0; i < n; i++) if (stacks[i] === 0 && bustAt[i] < 0 && hand.inHand[i]) { bustAt[i] = h; bustFrom[i] = hand.startStacks[i]; }
      results.push(hand.result);
      // 終わったハンドの後ろにある back（ハンドの間に押した）も効かせる（step で処理済み）
    }

    const alive = aliveSeats();
    const st = {
      n, pids, stacks, away, bustAt, results, hand, button, stopped, anomaly,
      handNo: h, over: false, needDeal: false, doneAt: null, allAway: false,
    };
    if (alive.length <= 1 && (!hand || hand.done)) st.over = true;
    if (!st.over && !stopped && (!hand || hand.done)) {
      st.needDeal = hands.length === h;
      st.doneAt = hand ? hand.result.t : null;
      st.allAway = alive.every((i) => away[i]); // チップのある人が全員休みなら配らない
    }
    st.boardShown = hand ? (hand.done ? hand.result.board : boardCount(hand)) : 0;
    st.standings = standings(st);
    return st;

    /** 順位: 残っている人はチップ順（ハンドの途中ならそのハンド開始時のチップ）、脱落者は遅い順→その開始時のチップ順。同じなら同順位 */
    function standings(s) {
      const live = hand && !hand.done;
      const rows = pids.map((p, i) => ({
        seat: i, pid: p,
        chips: live ? hand.startStacks[i] : stacks[i],
        bust: live && hand.startStacks[i] > 0 ? -1 : bustAt[i],
        from: bustFrom[i],
      }));
      const key = (r) => (r.bust < 0 ? [1, r.chips, 0] : [0, r.bust, r.from]);
      const cmp = (a, b) => { const x = key(a), y = key(b); for (let k = 0; k < 3; k++) if (x[k] !== y[k]) return y[k] - x[k]; return 0; };
      rows.sort((a, b) => cmp(a, b) || a.seat - b.seat);
      rows.forEach((r, k) => { r.rank = k > 0 && cmp(rows[k - 1], r) === 0 ? rows[k - 1].rank : k + 1; });
      void s;
      return rows;
    }
  }

  /** 自分の番で選べること */
  function options(st, seat) {
    const H = st.hand;
    if (!H || H.done || H.toAct !== seat) return null;
    const stack = st.stacks[seat];
    const toCall = Math.max(0, H.currentBet - H.bet[seat]);
    const maxTo = H.bet[seat] + stack;
    const others = H.inHand.some((x, i) => x && i !== seat && !H.folded[i] && !H.allin[i]);
    const canRaise = others && maxTo > H.currentBet && (!H.acted[seat] || H.currentBet - H.actedLevel[seat] >= H.minRaise);
    const minTo = Math.min(maxTo, H.currentBet + H.minRaise);
    const pot = H.total.reduce((a, b) => a + b, 0);
    return { toCall: Math.min(toCall, stack), canCheck: toCall === 0, canRaise, minTo, maxTo, pot, currentBet: H.currentBet, myBet: H.bet[seat] };
  }

  const api = { ENGINE_VER, BLINDS, blindsAt, validDeal, replay, sidePots, options };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.PKE = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
