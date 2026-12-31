## 開発環境構築

[Bun](https://bun.com/) を使用します。バージョンは `package.json` の `packageManager` に合わせてください。

```shell
$ bun ci
$ bun run gen-fonts
```

`bun ci` は `bun.lock` に記録されたバージョンをインストールし、依存関係の解決に変更が必要な場合はエラーになります。依存関係を変更するときは `bun add` / `bun remove` を使い、`package.json` と `bun.lock` を一緒にコミットしてください。

`bunfig.toml` で `bun run` の実行環境を Bun に統一しています。依存関係のインストール時はライフサイクルスクリプトを無効化し、外部パッケージは npm レジストリの配布物に限定しています。

`patches/` には `vue-slider-component` の型定義と、Vue の型チェックを Bun で動かすための修正があります。`@vue/content-mapper` は単一プロセスで変換し、Linux と macOS では TypeScript 7 のパーサーとの通信に Bun の `socket-fd` を使います。

エディタには Vue (Official) の導入を推奨しています。

## コミット時の自動フォーマット・lint

このリポジトリでは [husky](https://typicode.github.io/husky/) と [lint-staged](https://github.com/okonet/lint-staged) を利用して、コミット時にステージされたファイルへ自動でフォーマット（prettier）とlint（eslint --fix）が実行されます。

初回セットアップ時は、以下のコマンドを実行してください。

```shell
$ bun run husky:prepare
```

その後は特別な操作は不要で、通常通りコミットするだけで自動的に修正・整形が行われます。

設定ファイル:

- lint-staged: `lint-staged.config.js`
- husky: `.husky/pre-commit`

## コマンド

### ホットリロード環境

**実行前に一度`$ bun run gen-fonts`を実行する必要があります**

```shell
$ bun run dev
```

ローカルの traQ バックエンド（既定 `http://localhost:3000`、変更は `dev.config.ts`）に接続する場合:

```shell
$ bun run dev:local
```

### コンポーネントの表示確認

```shell
$ bun run storybook
```

`http://localhost:6006` で Storybook を開けます。バックエンドへの接続やログインは不要です。
ツールバーからライト・ダークテーマを切り替え、Controls で props を変更できます。
フォントはアプリと同じものを使用するため、初回は `bun run gen-fonts` を実行してください。

Story はコンポーネントの隣に `ComponentName.stories.ts` として追加します。
ストアや API に依存するコンポーネントは、各 Story で必要なデータを用意してください。

```shell
$ bun run storybook:build
```

静的ファイルは `storybook/` に出力されます。

### ビルド

#### フォント以外のビルド

```shell
$ bun run build
```

#### フォントを含めたビルド

```shell
$ bun run build:with-font
```

#### 絵文字用データの生成

```shell
$ bun run gen-unicode_emojis
```

- リポジトリに生成物が含まれています
- このコマンドは更新用です

#### フォントの生成

```shell
$ bun run gen-fonts
```

リポジトリに生成物が含まれていません

## ビルド成果物の確認

```shell
$ bun run preview
```

**実行前に`$ bun run build`を実行する必要があります**

### テスト/lint

#### ユニットテスト実行

```shell
$ bun run test:unit
```

#### e2e テスト実行

Playwright と専用の traQ・MariaDB を使用します。Docker Engine と Docker Compose v2 を起動し、初回は Chromium をインストールしてください。

```shell
$ bun run playwright install chromium
$ bun run test:e2e
```

ビルド後に専用バックエンドとプレビューサーバーを起動し、Playwright の UI mode を開きます。
開発用サーバーのアカウントや既存チャンネルの準備は不要です。
認証が必要な各テストで、API 経由でユーザー・チャンネル・初期メッセージを作成します。

`bun run test:e2e-headless` ではヘッドレスで実行できます。
終了時に専用コンテナと volume を削除します。テスト用データは次回に引き継ぎません。

プレビューは `http://127.0.0.1:4173`、バックエンドは動的なローカルポートを使用します。
4173 番ポートは空けておいてください。
`E2E_BACKEND_URL` はランナーが設定する内部変数です。テストはローカルの HTTP 接続先のみ受け付けます。

失敗時のスクリーンショットと Trace は `tests/e2e/results`、HTML レポートは `tests/e2e/report`、バックエンドのログは `tests/e2e/logs` に出力されます。
CI ではこれらを成果物として保存します。

#### 再ビルドなしでの e2e テスト実行

```shell
$ bun run test:e2e:only-run
$ bun run test:e2e:only-run-headless
```

特定の spec だけを実行する場合は `--spec` を指定できます。
この場合も専用のバックエンドは起動・破棄されます。

```shell
$ bun run test:e2e:only-run-headless --spec tests/e2e/specs/login.spec.ts
```

#### チャンネル一覧のバーチャルスクロールの e2e テスト

```shell
$ bun run playwright install chromium firefox webkit
$ bun run test:e2e-virtual-scroll
```

環境を限定する場合は Playwright の project を指定します。

```shell
$ bun run test:e2e-virtual-scroll --project=mobile-chromium --project=mobile-webkit --project=tablet-webkit
```

#### lint の実行と auto-fix による修正

```shell
$ bun run lint
```

#### lint の実行(auto-fix なし)

```shell
$ bun run lint:no-fix
```

#### 型チェックの実行

```shell
$ bun run type-check
```
