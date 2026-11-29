// Firebase のルール（短歌＋ポーカー）を作る。出力を Firebase コンソールの「ルール」に貼る。
// 使い方: node tools/make_rules.cjs <familyKey（f_ で始まる）>  → poker.rules.json（.gitignore 済み）
// 短歌の ?setup が出すルールにはポーカーの部分が無い。貼り直すときは必ずこちらを使う。
const fs = require('fs');
const path = require('path');
const TU = require(path.join(__dirname, '..', '..', 'ゲーム', 'src', 'core.js'));
const N = require(path.join(__dirname, '..', 'src', 'net.js'));

function combinedRules(fk) {
  const r = JSON.parse(TU.rulesFor(fk));
  r.rules[fk].poker = N.pokerRules(fk);
  return r;
}
module.exports = { combinedRules };

if (require.main === module) {
  const fk = process.argv[2];
  if (!/^f_[0-9a-f]{32}$/.test(fk || '')) { console.error('usage: node tools/make_rules.cjs f_xxxxxxxx…（32桁）'); process.exit(1); }
  const out = path.join(__dirname, '..', 'poker.rules.json');
  fs.writeFileSync(out, JSON.stringify(combinedRules(fk), null, 2));
  console.log('wrote ' + out);
}
