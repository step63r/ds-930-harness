# ブランチ保護の設定手順（GitHub）

ブランチ保護はリポジトリの設定であり、ファイルでは強制できないため、管理者が手で設定する（DS-930 1.5.1 ②、2.3.6 ①）。

## 対象

`main`（又は `master`）ブランチ。GitHub の Rulesets（Settings → Rules → Rulesets）又は Branch protection rules で設定する。

## 設定する項目

| 項目 | 設定 | 理由 |
|---|---|---|
| Require a pull request before merging | 有効。承認者 1 名以上 | 変更は他者のレビューを経て反映する |
| Require review from Code Owners | 有効（`.github/CODEOWNERS` を置いた場合） | ハーネスの変更を担当者が必ず確認する |
| Dismiss stale approvals when new commits are pushed | 有効 | 承認後に AI が追加した変更を見逃さない |
| Require status checks to pass | 有効。`ai-guardrails` の全ジョブを必須にする | 機械的に判定できる事項は自動で強制する |
| Require branches to be up to date | 有効 | 古い基点のままの検査結果でマージしない |
| Block force pushes | 有効 | 履歴の破壊を防ぐ |
| Restrict deletions | 有効 | ブランチの削除を防ぐ |
| Bypass list | 原則として空にする | 例外は承認手続を経て記録する |

## リスクに応じたレビュー体制（1.6.3 ③）

個人情報・認証・認可・セキュリティ・利用料金の請求・データ移行に関わる変更は、2 名以上のレビューとすることが望ましい。
対象のパスを CODEOWNERS で指定し、承認者数を増やした Ruleset を別に設ける方法がある。

## AI エージェントに与える権限

- エージェントに `main` への直接 push 権限を与えない。
- エージェントが使うトークンは、人の利用者のものと分け、対象リポジトリ・権限・有効期限を最小にする（2.3.1 ②）。
