@AGENTS.md

## Claude Code 固有

- 調査・計画の段階は plan モードで行い、人間が計画を承認してから実装に移る。
- 実装後の検証は、実装とは別の文脈で行う（サブエージェント `verifier`。セキュリティ観点は `security-reviewer`）。
- 作業単位の AI 利用ログは Skill `ai-usage-log` の手順で記録する。
- フック（`.claude/hooks/`）にブロックされた場合は、回避策を探さずに理由を報告し、人間の判断を仰ぐ。
- 個人用の設定は `CLAUDE.local.md`・`.claude/settings.local.json` に置き、チームの決まりは置かない（どちらも Git 管理外）。
