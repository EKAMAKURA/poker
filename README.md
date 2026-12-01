# kamafamホールデム

家族（2〜5人・iPhone・別々の家）で遊ぶテキサスホールデム。単一 HTML＋Firebase RTDB（サーバーなし）。公開先 https://ekamakura.github.io/poker/ 。

- 仕様: `docs/01_spec.md`。公開と設定: `docs/02_setup.md`。進み具合: `progress.md`。
- 編集するのは `src/`（`app.html` 画面、`cards.js` 役判定、`engine.js` 進行の再生、`net.js` 通信・暗号・ルール）。`public/index.html` は `node build.cjs` の生成物。
- `src/icons.js` は短歌ゲーム（`../ゲーム/src/icons.js`）の写し。`tests/mock_rtdb.cjs` と `net.js` の DbClient も短歌の写し。
- 合格判定: `.\verify.ps1`。公開: `.\deploy.ps1 "説明"`。
