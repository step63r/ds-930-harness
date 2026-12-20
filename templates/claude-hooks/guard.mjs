#!/usr/bin/env node
// Claude Code PreToolUse フック: 取り消せない操作・情報が外に出る操作を、AI の判断に頼らず止める（DS-930 2.3.1/2.3.2）。
// 権限ルール（settings.json）は書き方の違いで回避されうるため、ここで正規化したうえで二重に判定する。
// フックも文字列照合である以上は補助的な対策にとどまる。本番の認証情報をエージェントから参照できなくすることが主対策。
// 外部パッケージに依存しない（導入先の環境を選ばないため）。

import { readFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { homedir } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));

export function loadConfig(path = join(HERE, 'guard.config.json')) {
  return JSON.parse(readFileSync(path, 'utf8'));
}

const toSlash = (p) => p.replace(/\\/g, '/');

// glob を正規表現に変換する。"/" を含まないパターンはファイル名だけで照合する（.gitignore と同じ考え方）。
export function globToRegExp(glob) {
  let re = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === '*') {
      if (glob[i + 1] === '*') {
        re += '.*';
        i++;
        if (glob[i + 1] === '/') i++;
      } else {
        re += '[^/]*';
      }
    } else if (c === '?') {
      re += '[^/]';
    } else {
      re += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
    }
  }
  // Windows の大文字小文字を区別しないファイルシステムでも漏れなく判定するため、常に i を付ける。
  return new RegExp(`^${re}$`, 'i');
}

export function matchesGlob(absPath, glob, projectDir, home = homedir()) {
  const abs = toSlash(absPath);
  if (glob.startsWith('~/')) {
    return globToRegExp(`${toSlash(home)}/${glob.slice(2)}`).test(abs);
  }
  const base = abs.split('/').pop();
  if (!glob.includes('/')) return globToRegExp(glob).test(base);
  const rel = toSlash(relative(projectDir, absPath));
  // "secrets/**" のような相対パターンは、プロジェクト内のどの階層にあっても対象にする。
  const re = globToRegExp(glob);
  if (re.test(rel)) return true;
  const parts = rel.split('/');
  for (let i = 1; i < parts.length; i++) {
    if (re.test(parts.slice(i).join('/'))) return true;
  }
  return false;
}

function isSecretPath(absPath, config, projectDir, home) {
  const base = toSlash(absPath).split('/').pop();
  if ((config.secretPathExceptions ?? []).some((e) => globToRegExp(e).test(base))) return false;
  return (config.secretPathGlobs ?? []).some((g) => matchesGlob(absPath, g, projectDir, home));
}

// コマンド文字列の中で認証情報ファイルを指していそうな語を探す（cat .env 等で権限ルールを迂回されるのを防ぐ）。
function commandTouchesSecret(command, config, projectDir, home) {
  const tokens = command.split(/[\s'"`;|&<>()=,]+/).filter(Boolean);
  return tokens.find((t) => {
    if (t.startsWith('-')) return false;
    let p = t.startsWith('~/') ? join(home, t.slice(2)) : t.replace(/^\$HOME\//, `${toSlash(home)}/`);
    p = isAbsolute(p) ? p : resolve(projectDir, p);
    return isSecretPath(p, config, projectDir, home);
  });
}

const block = (reason) => ({ decision: 'block', reason });
const ALLOW = { decision: 'allow' };

export function evaluate(input, config, { projectDir = process.cwd(), home = homedir() } = {}) {
  const tool = input?.tool_name;
  const ti = input?.tool_input ?? {};

  if (tool === 'Bash' || tool === 'PowerShell') {
    const command = String(ti.command ?? '');
    for (const p of config.productionPatterns ?? []) {
      if (new RegExp(p, 'i').test(command)) {
        return block(`本番環境への接続・操作を含む可能性があるコマンドは実行できません（パターン: ${p}）`);
      }
    }
    for (const { pattern, reason } of config.dangerousCommands ?? []) {
      if (new RegExp(pattern, 'i').test(command)) return block(reason);
    }
    const hit = commandTouchesSecret(command, config, projectDir, home);
    if (hit) return block(`認証情報を含むファイル（${hit}）を扱うコマンドは実行できません`);
    return ALLOW;
  }

  if (['Read', 'Edit', 'Write', 'NotebookEdit', 'MultiEdit'].includes(tool)) {
    const raw = ti.file_path ?? ti.notebook_path ?? ti.path;
    if (!raw) return ALLOW;
    const abs = isAbsolute(raw) ? raw : resolve(projectDir, raw);
    if (isSecretPath(abs, config, projectDir, home)) {
      return block(`認証情報を含む可能性があるファイル（${raw}）は扱えません`);
    }
    if (tool === 'Read') return ALLOW;
    const rel = toSlash(relative(projectDir, abs));
    if (config.restrictWritesToProject && (rel.startsWith('../') || rel === '..' || isAbsolute(rel))) {
      return block(`プロジェクトの外（${raw}）への書込みはできません`);
    }
    const prot = (config.protectedPathGlobs ?? []).find((g) => matchesGlob(abs, g, projectDir, home));
    if (prot) {
      return block(`保護対象のパス（${raw}、ルール: ${prot}）は AI が変更できません。変更が必要な理由を報告してください`);
    }
  }
  return ALLOW;
}

async function readStdin() {
  const chunks = [];
  for await (const c of process.stdin) chunks.push(c);
  return Buffer.concat(chunks).toString('utf8');
}

async function main() {
  try {
    const input = JSON.parse(await readStdin());
    const projectDir = process.env.CLAUDE_PROJECT_DIR || input.cwd || process.cwd();
    const result = evaluate(input, loadConfig(), { projectDir });
    if (result.decision === 'block') {
      process.stderr.write(`[guard] ${result.reason}\n`);
      process.exit(2);
    }
    process.exit(0);
  } catch (e) {
    // 判定できないときは通さない（fail closed）。設定ファイルの誤りで全操作が止まった場合は人間が直す。
    process.stderr.write(`[guard] フックの判定に失敗したため操作を止めました: ${e.message}\n`);
    process.exit(2);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main();
