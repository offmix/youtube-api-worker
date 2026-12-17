# youtube-api-worker

Cloudflare Workersで動く、**完全オリジナル実装**の自作YouTube API。
依存ライブラリなし。YouTubeの内部API (InnerTube / `youtubei/v1`) を
`fetch` で直接叩き、renderer JSONを自前でパースして
フロントが使いやすいJSONに正規化する。

- `src/innertube.js` … InnerTubeクライアント＋パーサ本体 (ここが心臓部)
- `src/index.js` … ルーティング / CORS / キャッシュ
- `test/` … パーサの単体テスト (`npm test`)

## エンドポイント

| URL | 内容 |
|---|---|
| `GET /` | ルート一覧 |
| `GET /api/search?q=...&type=all\|video\|channel\|playlist\|movie` | 検索 |
| `GET /api/suggestions?q=...` | 検索サジェスト |
| `GET /api/video/:id` | 動画情報 + 関連動画 + 字幕トラック |
| `GET /api/video/:id/comments?sort=top\|new` | コメント (`next_token` を `&continuation=` に渡すと次ページ) |
| `GET /api/video/:id/streams?client=IOS\|ANDROID_VR\|WEB` | ストリーム形式一覧 |
| `GET /api/channel/:id` | チャンネル情報 + ホームの動画 |
| `GET /api/channel/:id/videos` | チャンネルの動画一覧 |
| `GET /api/playlist/:id` | プレイリスト + 項目 |

全レスポンスJSON、CORS有効(`*`)。検索結果などは共通形式
`{ type, id, title, thumbnails[], author, duration, view_count, ... }`。

## 仕組みメモ

- 検索・関連動画・コメント・チャンネル・プレイリストは **WEBクライアント** で取得
- ストリームは **iOSクライアント** を優先。復号不要の直接URL
  (googlevideo.com) を返すことが多いため。ダメなら ANDROID_VR → WEB の順に試し、
  結果の `attempts` に各クライアントの成否が残る
- コメントは `next` でコメント欄のcontinuationトークンを取り、
  もう一度 `next` を叩いて本文entityを展開する2段構え
- 新形式 `lockupViewModel` と旧形式 `videoRenderer` 等の両方に対応

## ローカル確認

```bash
npm install
npm test
npm run dev
# http://localhost:8787/api/search?q=lofi
```

## GitHub → Cloudflare Workers へデプロイ

1. このフォルダをGitHubリポジトリにpushする
2. Cloudflareダッシュボード → **Workers & Pages** → **Create application** → **GitHub**
3. リポジトリを選んで **Save and Deploy**
   - Worker名は `wrangler.toml` の `name` と一致させること
   - 以後は `main` へpushするたびに自動デプロイされる
4. 発行された `https://youtube-api-worker.<account>.workers.dev` がAPIのURL

CLI派なら `npm run deploy` でも同じ。

## 任意設定(Secret)

公開URLを他人に使われたくない場合:

```bash
npx wrangler secret put API_KEY
```

設定すると `x-api-key` ヘッダー、または `?key=` が必須になる。
※ブラウザのフロントにキーを埋めると見えるので、完全な秘匿にはならない。

`PO_TOKEN` が必要になった場合もSecretで渡す(コードやリポジトリに書かない)。

## 注意・限界

- InnerTubeは非公式APIのため、YouTube側の変更で急に壊れることがある。
  壊れたら `src/innertube.js` のパーサを直すのがこのプロジェクトの醍醐味。
- 一部動画・ライブは `LOGIN_REQUIRED` / `UNPLAYABLE` になることがある
  (bot判定・POトークン要求)。その場合は既存のYossy / Invidious等へ
  フォールバックする前提。
- 署名復号が必要な形式 (`signatureCipher`) は `url: null` になる。
- 動画本体をWorkers経由でプロキシしない。URLだけ返してブラウザに直接再生させる。
- レスポンスはCloudflare Cache APIで数分キャッシュされる。
