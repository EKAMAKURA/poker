# 公開と設定の手順

## A. GitHub に置く（初回だけ）
1. GitHub で新しいリポジトリ **`poker`**（Public、README なし）を作る。
2. 手元で公開用の枝を作る（Claude が実行）:
   ```
   git remote add origin https://github.com/EKAMAKURA/poker.git
   git worktree add --orphan -b site .site      # 公開物だけを置く枝
   copy public\index.html .site\index.html → .site でコミット → git -C .site push origin site:main
   ```
3. GitHub の Settings → Pages → Branch を `main` / `(root)` にして Save。`https://ekamakura.github.io/poker/` で開ける。
4. 以後の更新は `.\deploy.ps1 "変更の説明"`（verify が通ったときだけ送る）。

## B. Firebase のルール（ポーカーを足す）
- ルールは台帳（`../ゲーム仕様書/games.json`）の全ゲームを合わせたものを貼る。作り方：`node ../ゲーム仕様書/tools/make_rules.cjs <familyKey>` → `../ゲーム仕様書/firebase.rules.json`（Git に入れない）。
- Firebase コンソール → Realtime Database → ルール に `firebase.rules.json` の中身を全部貼って「公開」。
- **短歌の `?setup` が出すルールにはポーカーの部分が無い**。そちらを貼り直すとポーカーで「ルールにポーカーの部分がありません」と出る。そのときは B をやり直す。

## C. 遊び方
- ホーム `https://ekamakura.github.io/` →「kamafamホールデム」。名前・アイコン・合言葉は短歌と共通（短歌で参加済みならそのまま入れる）。
- 2〜5人がロビーを開いたら、だれか1人が「n人ではじめる」。

## D. 実機で確かめること（verify では見られない）
| # | 項目 |
|---|---|
| D1 | 本物の Firebase でルールが通る（`matches`・`now`・`hasChildren` の式）。開始・行動・配札・中止・ここで終了 |
| D2 | 2〜5台で同じチップ数・同じ手番が表示される |
| D3 | 持ち時間切れで自動チェック/フォールド→「休み」→「戻る」で復帰 |
| D4 | iPhone をスリープ→復帰しても続きから遊べる（SSE の張り直し） |
| D5 | カードの表示（赤/黒、♠♥♦♣）、レイズ額の操作、役の一覧 |
| D6 | 🏠 でホームへ、ホームから入れる |
| D7 | 持ち時間「なし（ゆっくり）」（仕様 §9）：ルールを貼り直した後に設定・開始が通る。手番が待ち続け、配札は6／9秒で進む。「ゲームを中止」で戻れる |
