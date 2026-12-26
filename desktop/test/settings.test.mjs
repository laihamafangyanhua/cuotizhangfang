import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const ZHANGFANG_SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../zhangfang');
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'zf-set-test-'));
process.env.ZHANGFANG_DATA = path.join(tmpRoot, 'base-data');
delete process.env.ZHANGFANG_LLM_API_KEY;
delete process.env.DEEPSEEK_API_KEY;
delete process.env.GLM_API_KEY;
delete process.env.QWEN_API_KEY;

const settingsMod = await import('../src/settings.mjs');

test('保存设置时密钥只进 secret，不落 settings.json 和 config.toml，路径对齐工作区', () => {
  const ws = path.join(tmpRoot, '我的账房');
  const inbox = path.join(tmpRoot, '外部照片收件夹');
  assert.equal(settingsMod.loadSettings().llm.provider, 'zhipu', '默认供应商应为支持看图的智谱 GLM');
  assert.equal(settingsMod.loadSettings().llm.model, 'glm-4.5v');

  const saved = settingsMod.saveSettings({
    workspaceDir: ws,
    inboxDir: inbox,
    llm: { provider: 'custom', baseURL: 'http://127.0.0.1:18080/v1', model: 'mock-vision-a' },
    llmApiKey: 'sk-supersecret-1234567890',
  });

  assert.equal(saved.workspaceDir, ws);
  assert.equal(saved.llmKey.configured, true);
  assert.equal(saved.llmKey.source, 'file');
  assert.ok(!JSON.stringify(saved).includes('sk-supersecret-1234567890'), '公开返回的设置里不能带明文 Key');

  const settingsRaw = fs.readFileSync(path.join(process.env.ZHANGFANG_DATA, 'settings.json'), 'utf8');
  assert.ok(!settingsRaw.includes('sk-supersecret-1234567890'), 'settings.json 不能含明文 Key');
  assert.equal(JSON.parse(settingsRaw).llmApiKey, undefined);

  const tomlRaw = fs.readFileSync(path.join(ws, 'config.toml'), 'utf8');
  assert.ok(tomlRaw.includes('api_key = "env:ZHANGFANG_LLM_API_KEY"'));
  assert.ok(!tomlRaw.includes('sk-supersecret-1234567890'));
  assert.ok(!tomlRaw.includes('mcp_api_key'));
  assert.ok(tomlRaw.includes(`root = "${ws.replace(/\\/g, '/')}"`));
  assert.ok(tomlRaw.includes(`inbox = "${inbox.replace(/\\/g, '/')}"`));
  assert.ok(tomlRaw.includes('questions_db = "data/questions.db"'));
  assert.ok(tomlRaw.includes('[student]'));
  assert.ok(!tomlRaw.includes('[ponynote]'));
  assert.ok(!tomlRaw.includes('ponynote_db'));
  assert.ok(tomlRaw.includes('model = "mock-vision-a"'));

  // 验证 Python Config 真能读到我们写的 toml，并通过 env 注入拿到密钥、解析路径
  const pyCheck = spawnSync('python', [
    '-c',
    'import sys, json; sys.path.insert(0, sys.argv[1]); from zhangfang.config import Config; c = Config.load(sys.argv[2]); print(json.dumps({"shared": str(c.path("shared")), "inbox": str(c.path("inbox")), "questions_db": str(c.path("questions_db")), "key": c.secret("classifier", "api_key")}, ensure_ascii=False))',
    path.resolve(settingsMod.resolveZhangfangDir(ZHANGFANG_SRC)),
    path.join(ws, 'config.toml'),
  ], {
    encoding: 'utf8',
    env: {
      ...process.env,
      ZHANGFANG_LLM_API_KEY: 'sk-supersecret-1234567890',
      PYTHONIOENCODING: 'utf-8',
      PYTHONUTF8: '1',
    },
  });
  assert.equal(pyCheck.status, 0, pyCheck.stderr);
  const pyOut = JSON.parse(pyCheck.stdout.trim());
  assert.equal(pyOut.shared.replace(/\\/g, '/'), path.join(ws, 'shared').replace(/\\/g, '/'));
  assert.equal(pyOut.inbox.replace(/\\/g, '/'), inbox.replace(/\\/g, '/'));
  assert.equal(pyOut.questions_db.replace(/\\/g, '/'), path.join(ws, 'data', 'questions.db').replace(/\\/g, '/'));
  assert.equal(pyOut.key, 'sk-supersecret-1234567890');
});

test('不填新 Key 保存普通字段时沿用旧 Key，clearLlmKey 能清除', () => {
  settingsMod.saveSettings({ autoSyncMinutes: 9 });
  assert.equal(settingsMod.getSecret('llmApiKey'), 'sk-supersecret-1234567890');
  settingsMod.saveSettings({ clearLlmKey: true });
  assert.equal(settingsMod.getSecret('llmApiKey'), '');
  assert.equal(settingsMod.secretStatus('llmApiKey').configured, false);
});

test('启用学科默认九门全开，可保存子集并写入 config.toml，空集合被拒', () => {
  assert.deepEqual(settingsMod.loadSettings().enabledSubjects, settingsMod.ALL_SUBJECTS);
  const saved = settingsMod.saveSettings({ enabledSubjects: ['物理', '数学', '数学', '历史'] });
  assert.deepEqual(saved.enabledSubjects, ['数学', '物理', '历史']);
  const toml = fs.readFileSync(path.join(settingsMod.getWorkspaceDir(), 'config.toml'), 'utf8');
  assert.ok(toml.includes('enabled_subjects = ["数学","物理","历史"]'));
  assert.throws(() => settingsMod.saveSettings({ enabledSubjects: [] }), /至少要保留一门学科/);
  assert.throws(() => settingsMod.saveSettings({ enabledSubjects: ['不存在'] }), /至少要保留一门学科/);
  // 不传 enabledSubjects 保存普通字段时保留原学科
  assert.deepEqual(settingsMod.saveSettings({ autoSyncMinutes: 7 }).enabledSubjects, ['数学', '物理', '历史']);
  // Python 侧能按同一口径读到启用学科
  const pyOut = spawnSync('python', [
    '-c',
    'import sys, json; sys.path.insert(0, sys.argv[1]); from zhangfang.config import Config; from zhangfang.subjects import enabled_subjects; c = Config.load(sys.argv[2]); print(json.dumps(enabled_subjects(c), ensure_ascii=False))',
    path.resolve(settingsMod.resolveZhangfangDir(ZHANGFANG_SRC)),
    path.join(settingsMod.getWorkspaceDir(), 'config.toml'),
  ], { encoding: 'utf8', env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' } });
  assert.equal(pyOut.status, 0, pyOut.stderr);
  assert.deepEqual(JSON.parse(pyOut.stdout.trim()), ['数学', '物理', '历史']);
  // 还原九门全开，避免影响其他测试
  assert.deepEqual(settingsMod.saveSettings({ enabledSubjects: settingsMod.ALL_SUBJECTS }).enabledSubjects, settingsMod.ALL_SUBJECTS);
});

test('validateBaseUrl：外部强制 https，本机允许 http，自动去 /chat/completions 后缀', () => {
  assert.equal(settingsMod.validateBaseUrl('http://api.example.com/v1').ok, false);
  assert.equal(settingsMod.validateBaseUrl('ftp://127.0.0.1/v1').ok, false);
  assert.equal(settingsMod.validateBaseUrl('https://api.example.com/v1/chat/completions/').url, 'https://api.example.com/v1');
  assert.equal(settingsMod.validateBaseUrl('http://127.0.0.1:11434/v1/').ok, true);
});

test('encodeSecret / decodeSecret：带假加密器往返，非法密文拒绝当 Key 用', () => {
  const fakeStore = {
    encryptString: (s) => Buffer.from('ENC(' + s + ')'),
    decryptString: (buf) => {
      const t = buf.toString('utf8');
      return t.startsWith('ENC(') ? t.slice(4, -1) : '';
    },
  };
  const encoded = settingsMod.encodeSecret('sk-abc-123', fakeStore);
  assert.ok(encoded.startsWith('enc:v1:'));
  assert.ok(!encoded.includes('sk-abc-123'));
  assert.equal(settingsMod.decodeSecret(encoded, fakeStore), 'sk-abc-123');
  assert.equal(settingsMod.decodeSecret('enc:v1:!!!!', fakeStore), '');
});
