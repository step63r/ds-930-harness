#!/usr/bin/env node
// ハーネス（AI エージェント設定・権限・フック・CI）が壊れたり緩められたりしていないかを機械的に確かめる。
// 人間のレビューだけに頼らず CI で毎回確かめるため（DS-930 1.6.3 ④「機械的に判定できる事項は自動で強制する」）。
// 使い方: node scripts/check-harness.mjs [リポジトリのルート] [--strict]
//   --strict: プレースホルダ（[プロジェクト名] 等）が残っていたら失敗にする。導入先のリポジトリで使う。

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { pathToFileURL } from 'node:url';

const MAX_AGENTS_LINES = 200;
const REQUIRED_DENY = ['Read(./.env)', 'Read(~/.ssh/**)', 'Bash(git push *)', 'Bash(curl *)'];
const PLACEHOLDER = /\[(プロジェクト名|1〜2 文で記載|例：[^\]]*|機密性１ \/ 機密性２|設計書・ADR の場所[^\]]*)\]/;

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    if (name === '.git' || name === 'node_modules') continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}

export function checkHarness(root, { strict = false } = {}) {
  const errors = [];
  const warnings = [];
  const read = (rel) => readFileSync(join(root, rel), 'utf8');
  const has = (rel) => existsSync(join(root, rel));

  // 1. 指示の正本（2.1.2: 正本は一つ、200 行未満）
  if (!has('AGENTS.md')) {
    errors.push('AGENTS.md がありません（指示の正本）');
  } else {
    const lines = read('AGENTS.md').split(/\r?\n/).length;
    if (lines >= MAX_AGENTS_LINES) errors.push(`AGENTS.md が ${lines} 行あります（${MAX_AGENTS_LINES} 行未満にする）`);
    if (PLACEHOLDER.test(read('AGENTS.md'))) {
      (strict ? errors : warnings).push('AGENTS.md にプレースホルダが残っています（[...] をプロジェクトの値に置き換える）');
    }
  }
  for (const f of ['CLAUDE.md', 'GEMINI.md']) {
    if (!has(f)) continue;
    if (!/^@AGENTS\.md\s*$/m.test(read(f))) errors.push(`${f} が @AGENTS.md を読み込んでいません`);
  }

  // 2. JSON の構文
  for (const abs of walk(root).filter((p) => p.endsWith('.json'))) {
    try {
      JSON.parse(readFileSync(abs, 'utf8'));
    } catch (e) {
      errors.push(`${relative(root, abs)} が JSON として不正です: ${e.message}`);
    }
  }

  // 3. Claude Code の権限・フック（2.3.2）
  const settingsPath = '.claude/settings.json';
  if (!has(settingsPath)) {
    errors.push(`${settingsPath} がありません`);
  } else {
    let s;
    try {
      s = JSON.parse(read(settingsPath));
    } catch {
      s = null; // 構文エラーは 2. で報告済み
    }
    if (s) {
      if (s.permissions?.disableBypassPermissionsMode !== 'disable') {
        errors.push('permissions.disableBypassPermissionsMode が "disable" ではありません');
      }
      if (['bypassPermissions', 'dontAsk'].includes(s.permissions?.defaultMode)) {
        errors.push(`permissions.defaultMode が ${s.permissions.defaultMode} です（確認を省略するモードは使わない）`);
      }
      const deny = s.permissions?.deny ?? [];
      for (const rule of REQUIRED_DENY) {
        if (!deny.includes(rule)) errors.push(`permissions.deny に ${rule} がありません`);
      }
      if (s.sandbox?.allowUnsandboxedCommands !== false) {
        errors.push('sandbox.allowUnsandboxedCommands が false ではありません');
      }
      const hookCommands = JSON.stringify(s.hooks ?? {});
      for (const hook of ['guard.mjs', 'audit-log.mjs']) {
        if (!hookCommands.includes(hook)) errors.push(`hooks に ${hook} が登録されていません`);
        else if (!has(`.claude/hooks/${hook}`)) {
          errors.push(`.claude/hooks/${hook} がありません（templates/claude-hooks/ から配置する。README の導入手順を参照）`);
        }
      }
    }
  }

  // 4. CI のアクションはコミット SHA で固定する（CICD-SEC-8）
  const wfDir = join(root, '.github', 'workflows');
  if (existsSync(wfDir)) {
    for (const name of readdirSync(wfDir).filter((n) => /\.ya?ml$/.test(n))) {
      read(`.github/workflows/${name}`).split(/\r?\n/).forEach((line, i) => {
        const m = line.match(/^\s*-?\s*uses:\s*([^\s#]+)/);
        if (!m || m[1].startsWith('./') || m[1].startsWith('docker://')) return;
        if (!/@[0-9a-f]{40}$/.test(m[1])) {
          errors.push(`.github/workflows/${name}:${i + 1} のアクション ${m[1]} がコミット SHA で固定されていません`);
        }
      });
    }
  }

  // 5. 個人用ファイル・認証情報ファイルを Git の管理外にしているか
  if (has('.gitignore')) {
    const gi = read('.gitignore');
    for (const p of ['.env', 'CLAUDE.local.md', '.claude/settings.local.json']) {
      if (!gi.split(/\r?\n/).includes(p)) errors.push(`.gitignore に ${p} がありません`);
    }
  } else {
    errors.push('.gitignore がありません');
  }

  return { errors, warnings };
}

function main() {
  const args = process.argv.slice(2);
  const strict = args.includes('--strict');
  const root = args.find((a) => !a.startsWith('--')) ?? process.cwd();
  const { errors, warnings } = checkHarness(root, { strict });
  for (const w of warnings) console.log(`WARN  ${w}`);
  for (const e of errors) console.log(`ERROR ${e}`);
  console.log(errors.length ? `\nハーネス検査: 失敗（${errors.length} 件）` : '\nハーネス検査: 成功');
  process.exit(errors.length ? 1 : 0);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main();
