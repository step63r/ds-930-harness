// audit-log.mjs のテスト。期待結果は DS-930 1.4.3（実行の記録、情報の複製の抑制）から定めている。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildRecord, redact } from '../audit-log.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));

test('Bash はコマンドを記録する', () => {
  const r = buildRecord({ tool_name: 'Bash', tool_input: { command: 'npm test' }, session_id: 's1' }, new Date('2026-01-02T03:04:05Z'));
  assert.equal(r.command, 'npm test');
  assert.equal(r.session_id, 's1');
  assert.equal(r.ts, '2026-01-02T03:04:05.000Z');
});

test('Write はファイルのパスだけを記録し、中身は記録しない', () => {
  const r = buildRecord({ tool_name: 'Write', tool_input: { file_path: '/p/a.txt', content: 'SECRET-BODY' } });
  assert.equal(r.file, '/p/a.txt');
  assert.ok(!JSON.stringify(r).includes('SECRET-BODY'));
});

test('MCP は引数の値を記録しない', () => {
  const r = buildRecord({ tool_name: 'mcp__x__send', tool_input: { to: 'someone', body: 'confidential' } });
  assert.deepEqual(r.argKeys, ['to', 'body']);
  assert.ok(!JSON.stringify(r).includes('confidential'));
});

test('認証情報らしき値を伏せる', () => {
  assert.equal(redact('curl -H "Authorization: Bearer abc.def"'), 'curl -H "Authorization: Bearer [REDACTED]');
  assert.match(redact('export API_KEY=xyz123'), /API_KEY=\[REDACTED\]/);
  assert.ok(!redact('git push https://ghp_abcdefghijklmnopqrstuvwxyz0123@github.com').includes('ghp_'));
});

test('フックとして実行すると JSONL を追記し、終了コード 0 を返す', () => {
  const dir = mkdtempSync(join(tmpdir(), 'audit-'));
  try {
    const r = spawnSync(process.execPath, [join(HERE, '..', 'audit-log.mjs')], {
      input: JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'ls' } }),
      env: { ...process.env, CLAUDE_PROJECT_DIR: dir },
      encoding: 'utf8',
    });
    assert.equal(r.status, 0);
    const logDir = join(dir, '.claude', 'logs');
    const files = readdirSync(logDir);
    assert.equal(files.length, 1);
    const rec = JSON.parse(readFileSync(join(logDir, files[0]), 'utf8').trim());
    assert.equal(rec.command, 'ls');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('入力が壊れていても作業を止めない（終了コード 0）', () => {
  const r = spawnSync(process.execPath, [join(HERE, '..', 'audit-log.mjs')], { input: 'x', encoding: 'utf8' });
  assert.equal(r.status, 0);
});
