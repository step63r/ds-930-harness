# AI コーディングエージェント用 ハーネス・ガードレール テンプレート

開発リポジトリにコピーして使う、AI コーディングエージェント（Claude Code・GitHub Copilot・Gemini CLI・Codex CLI 等）向けの
指示ファイル・強制設定・CI・ガバナンス文書一式。デジタル庁 DS-930「AI 駆動開発実践ガイドブック」（v1.0、2026-12-17）に基づく。

## 考え方

- **指示と強制を分ける**（DS-930 2.1.1）。`AGENTS.md` 等の指示は AI が守るよう「お願い」するもので、守られない場合がある。
  してはならない操作は、権限ルール・サンドボックス・フック・CI・ブランチ保護で技術的に止める。
- **AGENTS.md を正本にする**（2.1.2）。ツール固有のファイルは AGENTS.md を読み込むだけにし、内容を書き写さない。
- 権限ルールの deny はセキュリティ境界ではない（Claude Code 公式ドキュメント）。サンドボックス・フック・OS の権限と組み合わせる。

## 構成

```text
AGENTS.md                         指示の正本（全ツール共通、200 行未満）
CLAUDE.md / GEMINI.md             @AGENTS.md を読み込み、ツール固有の数行だけを足す
.github/copilot-instructions.md   AGENTS.md を読まない Copilot 環境向けの要約と参照
.claude/
  settings.json                   権限ルール・サンドボックス・フック登録（プロジェクト共有）
  rules/tests.md                  テストファイル向けのパス別ルール
  agents/verifier.md              実装とは別の文脈で検証するサブエージェント
  agents/security-reviewer.md     セキュリティ観点のレビュー用サブエージェント
  skills/ai-usage-log/SKILL.md    AI 利用ログを 1 行作る手順
  hooks/                          ※ templates/claude-hooks/ から人が配置する（下記）
templates/
  claude-hooks/                   PreToolUse（guard.mjs）・PostToolUse（audit-log.mjs）フックとテスト
  managed-settings.json           組織配布用の厳格な設定例
scripts/check-harness.mjs         ハーネスの自己検査（CI とローカルで使う）
.github/
  workflows/ai-guardrails.yml     自己検査・gitleaks・Semgrep・Trivy・SBOM
  dependabot.yml / pull_request_template.md / CODEOWNERS.example
.pre-commit-config.yaml           gitleaks をコミット前に動かす（任意）
.gitignore / .geminiignore        認証情報・個人設定・ログを除外する
docs/
  checklists/                     A 開始前・B リリース前・C インシデント・D AI 可読文書・E 低リスクツール
  prompts/                        工程別のプロンプト例
  policies/                       情報区分・外部連携（MCP/API/RAG）審査・インシデント対応
  templates/                      AI 利用ログ・ADR
  branch-protection.md            ブランチ保護の設定手順
```

## ツールごとの対応

| ツール | 読む指示ファイル | 強制の仕組み（このテンプレートで用意したもの） |
|---|---|---|
| Claude Code | `CLAUDE.md`（`@AGENTS.md` を取り込む）、`.claude/rules/` | `.claude/settings.json`（permissions・sandbox・hooks）、`templates/managed-settings.json`、サブエージェント・Skill |
| GitHub Copilot | `AGENTS.md`（最も近いものが優先）、`.github/copilot-instructions.md` | ツール側の設定なし。CI・ブランチ保護で担保する |
| Gemini CLI | `GEMINI.md`（`@AGENTS.md` を取り込む） | `.geminiignore`。CI・ブランチ保護で担保する |
| Codex CLI | `AGENTS.md` | 同梱なし（設定例は下記）。CI・ブランチ保護で担保する |
| その他 | `AGENTS.md` を読むかはツールによる | CI・ブランチ保護で担保する |

Claude Code は、`CLAUDE.md` がない場合に限り `AGENTS.md` を読むため、`CLAUDE.md` から `@AGENTS.md` で取り込んでいる。

### Codex CLI の設定例（任意）

プロジェクトの `.codex/config.toml` は、信頼したプロジェクトでのみ読み込まれる。DS-930 2.3.1 の許可レベルに対応する値の例：

```toml
# 読み込み＋ファイル書き込み＋コマンド実行（確認あり）。danger-full-access は使わない。
sandbox_mode = "workspace-write"
approval_policy = "on-request"
```

キー名・値は版によって変わるため、導入時に公式ドキュメントで確認すること（下記「未確認の事項」）。

## 導入手順

PowerShell 7 で実行する例。`<導入先>` は導入するリポジトリのパスに置き換える。

1. **ファイルをコピーする**（`.git` を除く）。既存の同名ファイルがある場合は上書きせず、差分を見て統合する。

   ```powershell
   $dest = '<導入先>'
   Copy-Item -Recurse -Path AGENTS.md, CLAUDE.md, GEMINI.md, README.md, .claude, .github, .gitignore, .geminiignore, .pre-commit-config.yaml, docs, scripts, templates -Destination $dest
   ```

2. **フックを配置する（人が行う）**。`.claude/hooks/` は AI による書込みを禁止しているため、テンプレートを人がコピーする。

   ```powershell
   New-Item -ItemType Directory -Force .claude/hooks
   Copy-Item -Recurse -Force templates/claude-hooks/* .claude/hooks/
   ```

3. **プレースホルダを置き換える**。`AGENTS.md` の `[...]`（プロジェクト名・目的・情報区分・言語・コマンド）、
   `templates/claude-hooks/guard.config.json`（`.claude/hooks/` に置いたもの）の本番ホスト名のパターン・保護パス、
   `.claude/settings.json` の `sandbox.network.allowedDomains`、ワークフローの `lint-and-test` ジョブ、
   `docs/policies/incident-response.md` の連絡先。

4. **自己検査を実行する**。プレースホルダが残っていると `--strict` では失敗する。

   ```powershell
   node scripts/check-harness.mjs --strict
   node --test scripts/test/ .claude/hooks/test/
   ```

5. **GitHub の設定**
   - 組織のリポジトリで gitleaks-action を使う場合は、シークレット `GITLEAKS_LICENSE` を登録する。
   - `docs/branch-protection.md` に従い、ブランチ保護を設定し、`ai-guardrails` のジョブを必須チェックにする。
   - `.github/CODEOWNERS.example` を `.github/CODEOWNERS` に改名し、担当チームを記入する。
   - `.github/dependabot.yml` に、プロジェクトのパッケージエコシステム（npm・pip 等）を追加する。
6. **組織の設定**（管理者）：`templates/managed-settings.json` を確認し、MCP サーバーの一覧を記入した上で、
   MDM 等で各端末に配布する（配置場所はファイル内の `$comment`）。このファイルはリポジトリに置くだけでは効かない。
7. **ログの集約**：フックの監査ログ（`.claude/logs/audit-*.jsonl`）は端末上に残るだけである。DS-930 1.4.3 の保管要件
   （個人端末のローカルのみは不可）を満たすため、組織のログ基盤に集める仕組みを別途用意する。

## Claude Code の強制設定の内容

| 仕組み | 内容 |
|---|---|
| 権限ルール | deny：`.env`・秘密鍵・クラウド認証情報の読取り、ハーネス設定の編集、`curl`/`wget`、`git push`、`git reset --hard` 等、本番向けの terraform/kubectl/aws。ask：commit・checkout・rm・依存関係の追加・docker・WebFetch。`bypassPermissions` モードを無効化 |
| サンドボックス | 有効。資格情報ディレクトリの読取りを禁止し、通信先を許可リストに限る。プロジェクト設定は `failIfUnavailable:false`（使えない環境でも起動する）、組織配布例は `true` |
| PreToolUse フック `guard.mjs` | 本番接続・強制 push・`curl \| sh`・広範囲の `rm -rf`・`--no-verify` 等を止める。認証情報のパスへのアクセス、プロジェクト外・保護パスへの書込みを止める。判定できない入力は止める（fail closed） |
| PostToolUse フック `audit-log.mjs` | 実行したコマンド（秘匿情報らしき値は伏せ字）・ファイルパス・URL・MCP ツール名を JSONL で記録する。ファイルの内容や MCP の引数の値は記録しない |

`auto` モード（分類器による承認）は、DS-930 2.3.1 では組織の判断事項とされている。組織として使わない場合は、
`templates/managed-settings.json` の `permissions` に `"disableAutoMode": "disable"` を加える
（公式ドキュメントの permissions のページは `permissions.disableAutoMode`、設定リファレンスの一覧は最上位のキーとして載せており、記載が一致していない。導入時に動作を確認すること）。

### Windows で使う場合

- Claude Code のサンドボックスはネイティブの Windows では使えない（macOS・Linux・WSL2 で使える）。プロジェクト設定は
  `failIfUnavailable:false` のため起動はするが、サンドボックスによる制限はかからず、権限ルールとフックだけが働く。
  機密性の高い作業は WSL2 で行うか、組織配布の厳格な設定（`failIfUnavailable:true`）で起動させないことを検討する。
- フックは `node` を呼ぶため、Node.js が PATH にあること。

## DS-930 の章との対応

| DS-930 | このテンプレートのファイル |
|---|---|
| 1.3.2 入力してよい情報 | `docs/policies/information-classification.md`、`.gitignore`、`.geminiignore`、deny・フック |
| 1.4.3 AI 利用ログ | `docs/templates/ai-usage-log.md`、Skill `ai-usage-log`、`audit-log.mjs`、`cleanupPeriodDays` |
| 1.4.5 インシデント対応 | `docs/policies/incident-response.md`、`docs/checklists/C-incident.md` |
| 1.6.3 品質保証 / 1.7.6 作業原則 | `AGENTS.md`、`.claude/rules/tests.md`、サブエージェント `verifier` |
| 2.1 AI エージェント設定ファイル | `AGENTS.md`、`CLAUDE.md`、`GEMINI.md`、`.github/copilot-instructions.md`、`check-harness.mjs` |
| 2.2 工程別プロンプト | `docs/prompts/` |
| 2.3.1〜2.3.2 権限・サンドボックス | `.claude/settings.json`、`templates/managed-settings.json`、`guard.mjs` |
| 2.3.3〜2.3.5 外部連携・RAG | `docs/policies/mcp-review.md`、`allowManagedMcpServersOnly` |
| 2.3.6 CI/CD | `.github/workflows/ai-guardrails.yml`、`docs/branch-protection.md`、`dependabot.yml` |
| 2.3.7 セキュリティ観点 | サブエージェント `security-reviewer` |
| 2.4 チェックリスト | `docs/checklists/`、`docs/templates/adr-template.md` |

## 未確認の事項・制約

- `.pre-commit-config.yaml` の gitleaks の `rev` は最新か確認していない。導入時に `pre-commit autoupdate` で更新し、内容を確認する。
- ワークフローの Semgrep はコンテナイメージ `semgrep/semgrep` をタグなしで使っており、ダイジェストで固定していない。
  固定する場合は `semgrep/semgrep@sha256:...` の形にする。
- trivy-action は 2026 年にサプライチェーン上の問題が報告されている（v0.34.1 以降で修正）。固定した SHA の更新時は、リリースノートと勧告を確認する。
- Gemini CLI の `context.fileName` をワークスペース単位で設定できるかは確認していない（このテンプレートは `GEMINI.md` の `@AGENTS.md` で対応）。
- Copilot CLI・Copilot のコードレビュー機能が `AGENTS.md` を読むかは確認していない。
- Codex CLI の設定キー（`sandbox_mode`・`approval_policy`）は公式ドキュメントの要約で確認したもので、原文では確認していない。
- フックの Claude Code 上での実際の動作、Actions の実際の実行、各ツールでの指示ファイルの読込みは、導入先で確認すること。
  - Claude Code：`/hooks` で登録を確認し、`.env` を読むよう指示してブロックされることを確かめる。
  - Copilot・Gemini・Codex：「このリポジトリで守るべき規則を要約して」と指示し、AGENTS.md の内容が返ることを確かめる。
