# 家族のメニュー帳｜山形・天童 — Cloudflare移行版

公開先：**https://family-menu-yamagata.pages.dev/**

API：**https://family-menu-api.marukan1228sr.workers.dev/api/menus**

## 構成

- Cloudflare Pages：画面。`/api/*` だけPages Functionsを通り、サービスバインディングでWorkerへ接続。
- Cloudflare Workers：D1読込API、合言葉付き更新API、毎週日曜日09:00 JSTの定期更新。
- Cloudflare D1：13店舗、移行時1,161メニュー、店舗別確認日時、更新結果、同時更新防止ロック。
- Workers AI・Gemini・有料サービスは使用しません。税込価格を明示した公式HTML・公式JSONだけを処理します。
- MoneyFlow Managerの青系トークン・カード・角丸・余白・ボタンを採用。日本語フォントの指定は `"Yu Gothic UI", "Meiryo", "Noto Sans JP", sans-serif`。
- 初期データは旧サイトから移行。初期確認日は旧表示の2026年10月13日を継承し、移行日を価格確認日と偽って表示しません。

## 最初から構築する手順（Windows）

Node.js LTSが必要です。コマンドが見つからなければNode.js公式インストーラーで導入し、PowerShellを開き直してください。Cloudflareは既存アカウントを使用します。有料プランへの変更は不要です。

ZIPを展開し、そのフォルダーを右クリックして「ターミナルで開く」を選びます。

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\deploy.ps1
```

ログイン画面で許可すると、以下を順に実行します。

1. 依存パッケージ導入
2. D1一覧取得 → `wrangler d1 create family-menu-db`（未作成時のみ）
3. D1の本物のIDを`worker/wrangler.toml`へ自動設定
4. `schema.sql` → `seed.sql`の順に適用
5. Worker公開、管理用合言葉を自動生成してSecretへ設定
6. Pagesプロジェクト作成、画面をビルド・公開

今回のアカウントでは既に上記構築・公開済みです。再実行しても初期データで最新価格を上書きしないよう、シードには一度だけ投入する印を付けており、再実行で廃止済みメニューを復活させることもありません。別アカウントでもD1 IDは自動で取得し直します。

## コマンドを自分で順に実行する場合

下記は通常のNode.js LTS（npm/npx付き）用です。pnpm環境では `npx --no-install wrangler` を `pnpm exec wrangler`、`npm install` を `pnpm install --frozen-lockfile` に置き換えられます。

```powershell
npm install
npx --no-install wrangler login
npx --no-install wrangler d1 create family-menu-db
$dbList = npx --no-install wrangler d1 list --json | ConvertFrom-Json
$menuDatabase = $dbList | Where-Object name -eq 'family-menu-db' | Select-Object -First 1
node .\scripts\configure.mjs $menuDatabase.uuid
npx --no-install wrangler d1 execute family-menu-db --config .\worker\wrangler.toml --remote --file .\schema.sql --yes
npx --no-install wrangler d1 execute family-menu-db --config .\worker\wrangler.toml --remote --file .\seed.sql --yes
npx --no-install wrangler d1 execute family-menu-db --config .\worker\wrangler.toml --remote --file .\extra-stores.sql --yes
npx --no-install wrangler deploy --config .\worker\wrangler.toml
node --input-type=module -e "import fs from 'node:fs';import crypto from 'node:crypto';if(!fs.existsSync('admin-key.txt'))fs.writeFileSync('admin-key.txt',crypto.randomBytes(32).toString('base64url'));"
Get-Content -Raw .\admin-key.txt | npx --no-install wrangler secret put ADMIN_KEY --config .\worker\wrangler.toml
npx --no-install wrangler pages project create family-menu-yamagata --production-branch main
node .\scripts\build.mjs
npx --no-install wrangler pages deploy .\dist --project-name family-menu-yamagata --branch main
```

D1またはPagesが作成済みの場合、それぞれの`create`行だけ飛ばしてください。`deploy.ps1`ではこの判定も自動です。

## 自動更新と確認日

`worker/wrangler.toml`の `0 0 * * SUN` は、毎週日曜日00:00 UTC＝09:00 JSTです。Cloudflareの曜日番号の解釈違いを避けるため、依頼の`0 0 * * 0`ではなく、意味が同じ明示名`SUN`を使用しています。設定済みのためPCを起動しておく必要はありません。

更新時は店舗ごとに公式ページへアクセスし、明示された税込価格を抽出します。ココス・丸源・山岡家は公式の関連カテゴリもたどります。すたみな太郎は天童店の6プランについて大人・シニア・小学生・アルコール料金をすべて確認します。HTMLの税抜価格しかない料金表は、税率が明示された公式ページの構造に限定して税込に変換します。

以下の場合、メニューと確認日を維持し、`last_attempt_at`と失敗理由だけ記録します。

- HTTPエラー、タイムアウト、取得制限、別ホストへの転送
- 正確な税込価格を抽出できない
- 価格範囲（○円〜）など、単一の価格を確定できない
- 取得件数が5件未満、または以前の65%未満
- 既存メニュー名の半数以上と一致しない
- 同名に複数価格があり、サイズ・店舗差を区別できない
- 同名メニューの価格が60%未満または150%超に変わる

正常更新時の削除・挿入・確認日更新はD1の1トランザクションで処理します。更新後も同じ料理のIDを可能な限り維持し、お気に入りの紐付けを守ります。公式から消えた料理は、安全条件を満たした一覧全体の更新時に取り除きます。

## 2026年12月5日の実サイト試験結果

| 店舗 | 結果 | 件数／理由 |
|---|---|---|
| 幸楽苑 | 更新成功 | 98件 |
| ココス | 更新成功 | 179件 |
| はま寿司 | 更新成功 | 300件（価格が曖昧な同名項目は除外） |
| 丸源ラーメン | 更新成功 | 42件 |
| 山岡家 | 更新成功 | 77件 |
| すたみな太郎 | 更新成功 | 年齢別6プラン |
| サイゼリヤ | 前回価格を保持 | 「税込○円〜」が多く、確定価格の取得件数不足 |
| ガスト | 前回価格を保持 | 紙メニューは画像・PDF。公式JSONも照合するが旧収録品との一致が不足 |
| 焼肉きんぐ | 前回価格を保持 | 全国最低価格・店舗差があり、基準店舗の単一料金を確定できない |
| すき家 | 前回価格を保持 | 一覧には金額がなく、現時点の確実な一括抽出に非対応 |
| 水車生そば | 前回価格を保持 | 旧42件に対し、現公式ページの確定価格は12件で安全基準未達 |
| 居間人 | 前回価格を保持 | 現登録元は公式ではなく紹介記事 |
| 一庵 | 前回価格を保持 | 現登録元は公式ではなく紹介記事 |

**13店すべての価格が自動で最新になることは保証していません。** 定期巡回は13店分を実行し、上記条件を満たした店だけ更新します。サイト構造が変わった場合も同様です。公式の全国参考価格が取れても、天童・山形の店舗で同額とは限らないため、画面にその範囲を表示します。税込価格・販売状況は最終的に店舗の案内を確認してください。

## 手動更新と結果確認

管理用合言葉はソースやZIPに含めず、プロジェクト直下の`admin-key.txt`とCloudflare Secret `ADMIN_KEY`にだけ保存しています。共有しないでください。自分で構築し直した際は`deploy.ps1`が自動生成します。

```powershell
# 全店の即時更新
powershell -NoProfile -ExecutionPolicy Bypass -File .\refresh.ps1

# 幸楽苑だけを更新
powershell -NoProfile -ExecutionPolicy Bypass -File .\refresh.ps1 -Store kourakuen

# 最新の実行履歴と店舗別結果
$menuAdminKey = (Get-Content -Raw .\admin-key.txt).Trim()
Invoke-RestMethod 'https://family-menu-api.marukan1228sr.workers.dev/api/admin/status' -Headers @{Authorization=('Bearer ' + $menuAdminKey)} | ConvertTo-Json -Depth 8
```

依頼どおり`GET /api/admin/refresh?key=...`にも対応していますが、合言葉がブラウザー履歴に残らないよう、上のスクリプトはPOSTとAuthorizationヘッダーを使用します。Pages側では管理用APIを公開せず、WorkerのURLだけで操作します。合言葉なしは401、同時実行は409です。

店舗ID：`imajin` / `kourakuen` / `saize` / `gusto` / `cocos` / `hama` / `king` / `marugen` / `yamaoka` / `stamina` / `sukiya` / `suisya` / `ichian`

## 画面の保存と価格計算

メニューは`/api/menus`からD1の内容を取得します。APIが失敗・タイムアウト・形式不正の場合は`public/seed.js`へ切り替え、初期参考価格であることを表示します。初期価格を最新取得成功として扱いません。

お気に入り・注文候補は旧版と同じ`family-menu-v1`形式で端末のブラウザーに保存します。GitHub PagesとCloudflare Pagesは別の保存場所です。旧URLの移転画面では、同じブラウザーに残るお気に入り・注文候補を新サイトへ自動移行する処理を設けました。移行情報はURLのフラグメントで渡し、受け取り後すぐ消します。APIやアクセスログには送信しません。旧URLを経由せず新URLを直接開いた場合や、別ブラウザーでは自動移行されません。 画面末尾にはJSONの書き出し／読み込みを設けています。メニューデータのD1保存と、各端末の注文候補の保存は別です。

注文は店舗へ送信されません。深夜料金は22:00〜翌05:00のチェックを入れて概算します。サイゼリヤ・ガスト・ココスは10%、すき家は現在の公式案内に合わせ7%を継承しています。すき家を誤って10%へ変更していません。実会計の端数処理や店舗例外は異なることがあります。

旧GitHub PagesのURLは、新しいPagesへの移転案内に変更します。既存のソースはGitの履歴に残し、Cloudflare用の一式は同リポジトリの`cloudflare/`に格納します。

## ファイル一覧

- `public/index.html` / `hub.css` / `app.js`：省略のない画面本体
- `public/seed.js` / `seed-data.json`：既存13店の完全な移行時データ
- `schema.sql` / `seed.sql`：DB定義と全初期データ
- `worker/index.mjs` / `extract.mjs` / `wrangler.toml`：APIとCron
- `wrangler.toml` / `public/_worker.js`：PagesとWorkerの接続
- `deploy.ps1` / `refresh.ps1`：構築・再公開と即時更新
- `scripts/configure.mjs` / `build.mjs`：D1設定とビルド
- `tests/`：抽出・D1・異常時の保護テスト
- `tests/ui.cjs`：今回の開発環境で実行したiPhoneレイアウト／機能テスト（WindowsのMicrosoft Edgeを使用）

```powershell
npm test
```

テストは実データを更新せず、ローカルの一時D1と保存済み公式ページで実行します。

## 料金と今後の運用

有料プランへの変更、課金API、AIによる画像解析は設定していません。現在の小規模な利用は無料枠で動かす構成です。Cloudflareの無料枠を超えるとリクエスト・定期更新が制限される可能性があり、無制限動作を保証するものではありません。失敗時は前回価格を維持します。既存のMoneyFlow ManagerのWorker・D1・設定は変更していません。

Cronは毎週日曜日09:00 JST。次回実行後の結果は`refresh.ps1`の履歴確認コマンドで確認できます。公式サイト側の仕様変更で取得できなくなった場合は、その店舗の抽出ルールの調整が必要です。

## 公式の技術資料

- https://developers.cloudflare.com/pages/functions/bindings/
- https://developers.cloudflare.com/workers/configuration/cron-triggers/
- https://developers.cloudflare.com/d1/worker-api/d1-database/
- https://developers.cloudflare.com/pages/functions/pricing/

## 追加店舗（2026年12月5日）

現在は16店舗です。丸亀製麺 天童店（公式税込参考価格・サイズ別60件）、はなまるうどん イオンモール天童店（公式税込参考価格・サイズ別42件）、吉野家（はなまるうどん×吉野家 天童南店）を追加しました。

吉野家の天童南店は公式案内で「通常の吉野家とはメニュー・価格が異なる」とされているため、未確認の全国価格を当てはめず、店舗情報と確認用リンクを掲載しています。店舗別の確定価格はまだ収録していません。

追加店舗用データはextra-stores.json / extra-stores.sqlです。新規構築時はseed.sqlの直後にextra-stores.sqlを適用してください。deploy.ps1はこの手順にも対応しています。丸亀・はなまるは定期更新の巡回対象です。
