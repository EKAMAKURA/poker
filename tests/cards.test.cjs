// 役判定の検査
const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../src/cards.js');

// 'As' 'Td' '9h' → カード番号
const R = { 2: 2, 3: 3, 4: 4, 5: 5, 6: 6, 7: 7, 8: 8, 9: 9, T: 10, J: 11, Q: 12, K: 13, A: 14 };
const S = { s: 0, h: 1, d: 2, c: 3 };
const cc = (str) => str.split(' ').map((x) => (R[x[0]] - 2) * 4 + S[x[1]]);

test('5枚の全 2,598,960 通りで役ごとの件数が既知の値と一致', () => {
  const counts = new Array(10).fill(0);
  const set = [0, 0, 0, 0, 0];
  for (let a = 0; a < 52; a++) for (let b = a + 1; b < 52; b++) for (let c = b + 1; c < 52; c++)
    for (let d = c + 1; d < 52; d++) for (let e = d + 1; e < 52; e++) {
      set[0] = a; set[1] = b; set[2] = c; set[3] = d; set[4] = e;
      counts[C.catOf(C.score5(set))]++;
    }
  assert.deepEqual(counts, [1302540, 1098240, 123552, 54912, 10200, 5108, 3744, 624, 36, 4]);
});

test('同じ役の強弱（キッカー・ストレートの高さ・フルハウス）', () => {
  const s = (x) => C.score5(cc(x));
  assert.ok(s('As Ad Kh 7c 2d') > s('As Ad Qh Jc Td'), 'ペアのキッカー');
  assert.ok(s('Ks Kd Qh Qc 2d') < s('As Ad 2h 2c 3d'), 'ツーペアは上のペアから');
  assert.ok(s('5s 4d 3h 2c Ad') < s('6s 5d 4h 3c 2d'), 'A-5 は 5 ハイ');
  assert.ok(s('As Kd Qh Jc Td') > s('Ks Qd Jh Tc 9d'));
  assert.ok(s('3s 3d 3h 2c 2d') < s('4s 4d 4h 2c 2d'));
  assert.ok(s('Ts Td Th Ac Ad') < s('Js Jd Jh 2c 2d'), 'フルハウスは3枚の方');
  assert.equal(s('As Kd Qh Jc 9d'), s('Ac Kh Qd Js 9c'), 'スートに強弱なし');
  assert.ok(s('2s 3s 4s 5s 7s') < s('As Ad Ah Kc Kd'), 'フラッシュ < フルハウス');
});

test('7枚から最良の5枚', () => {
  let h = C.bestHand(cc('As Ks 2d 7h Qs Js Ts'));
  assert.equal(h.name, 'ロイヤルストレートフラッシュ');
  assert.equal(h.best.length, 5);
  h = C.bestHand(cc('2h 2d 9s 9c 9h 2s Kd'));
  assert.equal(h.name, 'フルハウス');
  assert.deepEqual(h.best.map(C.rankOf), [9, 9, 9, 2, 2]);
  h = C.bestHand(cc('Ah 2d 3s 4c 5h Kd Kc'));
  assert.equal(h.name, 'ストレート');
  h = C.bestHand(cc('Ah Ad 3s 3c 5h 5d Kc'));
  assert.equal(h.name, 'ツーペア');
  assert.deepEqual(h.best.map(C.rankOf), [14, 14, 5, 5, 13], '3枚目のペアよりキッカー K');
});

test('途中の役の名前（場札が少ないとき）', () => {
  assert.equal(C.handName(cc('As Ad')), 'ワンペア');
  assert.equal(C.handName(cc('As Kd')), 'ハイカード');
  assert.equal(C.handName(cc('As Kd Ah Kc 2d')), 'ツーペア');
  assert.equal(C.handName(cc('As Ad Ah Kc 2d 3d')), 'スリーカード');
  assert.equal(C.cardStr(cc('Td')[0]), '♦10');
  assert.ok(C.isRed(cc('Th')[0]) && !C.isRed(cc('Tc')[0]));
});
