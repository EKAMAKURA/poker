// Firebase のルールは、台帳（../ゲーム仕様書/games.json）の全ゲーム分を共通の道具で作る。
// このファイルは試験から使うための入り口。ルールを作るときは:
//   node ../ゲーム仕様書/tools/make_rules.cjs <家族キー>  → ../ゲーム仕様書/firebase.rules.json
// 短歌の ?setup が出すルールには他のゲームの部分が無い。貼り直すときは必ず共通の道具の出力を使う。
const path = require('path');
const shared = require(path.join(__dirname, '..', '..', 'ゲーム仕様書', 'tools', 'make_rules.cjs'));
module.exports = { combinedRules: (fk) => shared.combinedRules(fk) };

if (require.main === module) {
  console.error('ルールは共通の道具で作ります: node ../ゲーム仕様書/tools/make_rules.cjs <家族キー>');
  process.exit(1);
}
