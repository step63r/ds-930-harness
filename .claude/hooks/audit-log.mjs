#!/usr/bin/env node
// Claude Code PostToolUse フック: AI が実行したコマンド・ファイル操作・外部呼出しを JSONL で記録する（DS-930 1.4.3「実行の記録」）。
// ファイルの中身や応答は記録しない。要機密情報を監査ログに複製しないため（1.4.3 ② 情報の複製の抑制）。
// 端末のローカルに置くだけでは保管要件を満たさないので、組織のログ基盤へ集約する運用を別に用意すること。
// 記録の失敗で作業を止めない（PostToolUse は既に実行済みの操作に対するもので、止めても意味がないため）。

import { appendFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

// コマンド中に紛れ込んだ認証情報らしき値をログに残さないための置換。完全ではないので、ログの閲覧権限も絞ること。
const REDACTIONS = [
  [/(authorization:\s*(bearer|basic)\s+)\S+/gi, '$1[REDACTED]'],
  [/((?:api[_-]?key|token|secret|password|passwd|pwd)\s*[=:]\s*)\S+/gi, '$1[REDACTED]'],
  [/\b(gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|sk-[A-Za-z0-9_-]{20,}|AKIA[0-9A-Z]{16}|xox[abpr]-[A-Za-z0-9-]{10,})\b/g, '[REDACTED]'],
];

export function redact(text) {
  return REDACTIONS.reduce((t, [re, rep]) => t.replace(re, rep), String(text));
}

export function summarize(input) {
  const ti = input?.tool_input ?? {};
  switch (input?.tool_name) {
    case 'Bash':
    case 'PowerShell':
      return { command: redact(ti.command ?? '') };
    case 'Edit':
    case 'Write':
    case 'MultiEdit':
    case 'NotebookEdit':
      return { file: ti.file_path ?? ti.notebook_path };
    case 'WebFetch':
      return { url: ti.url };
    default:
      // MCP 等は引数の値を残さず、キー名だけを残す（値に業務情報が入りうるため）。
      return { argKeys: Object.keys(ti) };
  }
}

export function buildRecord(input, now = new Date()) {
  return {
    ts: now.toISOString(),
    session_id: input?.session_id,
    tool: input?.tool_name,
    permission_mode: input?.permission_mode,
    cwd: input?.cwd,
    ...summarize(input),
  };
}

async function main() {
  try {
    const chunks = [];
    for await (const c of process.stdin) chunks.push(c);
    const input = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    const projectDir = process.env.CLAUDE_PROJECT_DIR || input.cwd || process.cwd();
    const dir = join(projectDir, '.claude', 'logs');
    mkdirSync(dir, { recursive: true });
    const record = buildRecord(input);
    appendFileSync(join(dir, `audit-${record.ts.slice(0, 10)}.jsonl`), `${JSON.stringify(record)}\n`);
  } catch (e) {
    process.stderr.write(`[audit-log] 記録に失敗しました: ${e.message}\n`);
  }
  process.exit(0);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main();
