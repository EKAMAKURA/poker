/* kamafamホールデム: カードと役判定 */
(function (root) {
  'use strict';
  // カードは 0〜51 の整数。rank = 2 + floor(c/4)（2〜14、14=A）、suit = c % 4
  const SUITS = ['♠', '♥', '♦', '♣'];
  const SUIT_KEY = ['s', 'h', 'd', 'c'];
  const RANK_CH = { 10: '10', 11: 'J', 12: 'Q', 13: 'K', 14: 'A' };
  const rankOf = (c) => 2 + (c >> 2);
  const suitOf = (c) => c & 3;
  const rankStr = (r) => RANK_CH[r] || String(r);
  const cardStr = (c) => SUITS[suitOf(c)] + rankStr(rankOf(c));
  const isRed = (c) => suitOf(c) === 1 || suitOf(c) === 2;

  // 役（0=弱い）
  const CATS = [
    { id: 'high', name: 'ハイカード', desc: '役なし。いちばん大きい札で比べる' },
    { id: 'pair', name: 'ワンペア', desc: '同じ数字が2枚' },
    { id: 'two', name: 'ツーペア', desc: 'ペアが2組' },
    { id: 'trips', name: 'スリーカード', desc: '同じ数字が3枚' },
    { id: 'straight', name: 'ストレート', desc: '数字が5つ連続（A-2-3-4-5 もOK）' },
    { id: 'flush', name: 'フラッシュ', desc: '同じマークが5枚' },
    { id: 'full', name: 'フルハウス', desc: 'スリーカード＋ペア' },
    { id: 'quads', name: 'フォーカード', desc: '同じ数字が4枚' },
    { id: 'sf', name: 'ストレートフラッシュ', desc: '同じマークでストレート' },
    { id: 'royal', name: 'ロイヤルストレートフラッシュ', desc: '同じマークの 10-J-Q-K-A' },
  ];

  /** 5枚の強さ。大きいほど強い数値（役 × 15^5 + 比べる順の数字） */
  function score5(cs) {
    const rs = cs.map(rankOf).sort((a, b) => b - a);
    const flush = cs.every((c) => suitOf(c) === suitOf(cs[0]));
    const uniq = [...new Set(rs)];
    let straightHigh = 0;
    if (uniq.length === 5) {
      if (rs[0] - rs[4] === 4) straightHigh = rs[0];
      else if (rs[0] === 14 && rs[1] === 5) straightHigh = 5; // A-2-3-4-5
    }
    // 枚数の多い順、同じなら数字の大きい順
    const cnt = {};
    for (const r of rs) cnt[r] = (cnt[r] || 0) + 1;
    const groups = Object.keys(cnt).map(Number).sort((a, b) => cnt[b] - cnt[a] || b - a);
    const shape = groups.map((r) => cnt[r]).join('');
    let cat, keys;
    if (straightHigh && flush) { cat = straightHigh === 14 ? 9 : 8; keys = [straightHigh]; }
    else if (shape === '41') { cat = 7; keys = groups; }
    else if (shape === '32') { cat = 6; keys = groups; }
    else if (flush) { cat = 5; keys = rs; }
    else if (straightHigh) { cat = 4; keys = [straightHigh]; }
    else if (shape === '311') { cat = 3; keys = groups; }
    else if (shape === '221') { cat = 2; keys = groups; }
    else if (shape === '2111') { cat = 1; keys = groups; }
    else { cat = 0; keys = rs; }
    let s = cat;
    for (let i = 0; i < 5; i++) s = s * 15 + (keys[i] || 0);
    return s;
  }
  const catOf = (score) => Math.floor(score / Math.pow(15, 5));

  /** 5〜7枚から最良の5枚。{ score, cat, name, best:[5枚] } */
  function bestHand(cards) {
    const n = cards.length;
    if (n < 5) return null;
    let best = -1, bestSet = null;
    const idx = [0, 1, 2, 3, 4];
    const rec = (start, depth) => {
      if (depth === 5) {
        const set = idx.map((i) => cards[i]);
        const s = score5(set);
        if (s > best) { best = s; bestSet = set; }
        return;
      }
      for (let i = start; i <= n - (5 - depth); i++) { idx[depth] = i; rec(i + 1, depth + 1); }
    };
    rec(0, 0);
    const cat = catOf(best);
    // 見せる順：役に関わる札を先に（数字の枚数の多い順→大きい順）
    const cnt = {};
    for (const c of bestSet) cnt[rankOf(c)] = (cnt[rankOf(c)] || 0) + 1;
    const ordered = bestSet.slice().sort((a, b) => cnt[rankOf(b)] - cnt[rankOf(a)] || rankOf(b) - rankOf(a));
    return { score: best, cat, name: CATS[cat].name, best: ordered };
  }

  /** 役の名前（2枚＋場札が5枚未満でも。ペア等の途中の役） */
  function handName(cards) {
    if (cards.length >= 5) return bestHand(cards).name;
    const cnt = {};
    for (const c of cards) cnt[rankOf(c)] = (cnt[rankOf(c)] || 0) + 1;
    const v = Object.values(cnt).sort((a, b) => b - a);
    if (v[0] === 4) return CATS[7].name;
    if (v[0] === 3) return v[1] >= 2 ? CATS[6].name : CATS[3].name;
    if (v[0] === 2) return v[1] === 2 ? CATS[2].name : CATS[1].name;
    return CATS[0].name;
  }

  const api = { SUITS, SUIT_KEY, CATS, rankOf, suitOf, rankStr, cardStr, isRed, score5, catOf, bestHand, handName };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.PKC = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
