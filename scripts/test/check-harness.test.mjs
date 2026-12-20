// check-harness.mjs のテスト。正しく構成した最小のリポジトリを一時ディレクトリに作り、1 か所ずつ壊して検出できるかを確かめる。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkHarness } from '../check-harness.mjs';

const SHA = 'a'.repeat(40);
const goodSettings = {
  permissions: {
    disableBypassPermissionsMode: 'disable',
    deny: ['Read(./.env)', 'Read(~/.ssh/**)', 'Bash(git push *)', 'Bash(curl *)'],
  },
  sandbox: { allowUnsandboxedCommands: false },
  hooks: { PreToolUse: [{ hooks: [{ command: 'node guard.mjs' }] }], PostToolUse: [{ hooks: [{ command: 'node audit-log.mjs' }] }] },
};

function makeRepo(mutate = () => {}) {
  const root = mkdtempSync(join(tmpdir(), 'harness-'));
  const files = {
    'AGENTS.md': '# AGENTS.md\n\n- ok\n',
    'CLAUDE.md': '@AGENTS.md\n',
    'GEMINI.md': '@AGENTS.md\n',
    '.gitignore': '.env\nCLAUDE.local.md\n.claude/settings.local.json\n',
    '.claude/settings.json': JSON.stringify(goodSettings),
    '.claude/hooks/guard.mjs': '',
    '.claude/hooks/audit-log.mjs': '',
    '.github/workflows/ci.yml': `steps:\n  - uses: actions/checkout@${SHA} # v7\n  - uses: ./local-action\n`,
  };
  mutate(files);
  for (const [rel, body] of Object.entries(files)) {
    if (body === undefined) continue;
    mkdirSync(join(root, rel, '..'), { recursive: true });
    writeFileSync(join(root, rel), body);
  }
  return root;
}

function check(mutate, opts) {
  const root = makeRepo(mutate);
  try {
    return checkHarness(root, opts);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test('正しく構成されたリポジトリは成功する', () => {
  assert.deepEqual(check().errors, []);
});

const breakages = [
  ['AGENTS.md がない', (f) => { f['AGENTS.md'] = undefined; }, /AGENTS\.md がありません/],
  ['AGENTS.md が 200 行以上', (f) => { f['AGENTS.md'] = 'x\n'.repeat(200); }, /200 行未満/],
  ['CLAUDE.md が正本を読み込まない', (f) => { f['CLAUDE.md'] = '# rules\n'; }, /CLAUDE\.md が @AGENTS\.md/],
  ['JSON の構文エラー', (f) => { f['.claude/settings.json'] = '{'; }, /JSON として不正/],
  ['bypass を禁止していない', (f) => {
    f['.claude/settings.json'] = JSON.stringify({ ...goodSettings, permissions: { ...goodSettings.permissions, disableBypassPermissionsMode: undefined } });
  }, /disableBypassPermissionsMode/],
  ['必須の deny が欠けている', (f) => {
    f['.claude/settings.json'] = JSON.stringify({ ...goodSettings, permissions: { ...goodSettings.permissions, deny: [] } });
  }, /permissions\.deny に Read\(\.\/\.env\)/],
  ['サンドボックス外の実行を許している', (f) => {
    f['.claude/settings.json'] = JSON.stringify({ ...goodSettings, sandbox: {} });
  }, /allowUnsandboxedCommands/],
  ['フックが未配置', (f) => { f['.claude/hooks/guard.mjs'] = undefined; }, /\.claude\/hooks\/guard\.mjs がありません/],
  ['アクションをタグで指定', (f) => { f['.github/workflows/ci.yml'] = 'steps:\n  - uses: actions/checkout@v7\n'; }, /コミット SHA で固定されていません/],
  ['.gitignore に .env がない', (f) => { f['.gitignore'] = 'CLAUDE.local.md\n.claude/settings.local.json\n'; }, /\.gitignore に \.env/],
];

for (const [name, mutate, expected] of breakages) {
  test(`検出する: ${name}`, () => {
    const { errors } = check(mutate);
    assert.ok(errors.some((e) => expected.test(e)), `errors: ${JSON.stringify(errors)}`);
  });
}

test('プレースホルダは通常は警告、--strict では失敗', () => {
  const mutate = (f) => { f['AGENTS.md'] = '# AGENTS.md — [プロジェクト名]\n'; };
  const normal = check(mutate);
  assert.deepEqual(normal.errors, []);
  assert.equal(normal.warnings.length, 1);
  assert.ok(check(mutate, { strict: true }).errors.some((e) => /プレースホルダ/.test(e)));
});
