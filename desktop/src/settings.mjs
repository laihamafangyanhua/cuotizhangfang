// 设置与密钥存储（参考 data-ledger 的 src/config.mjs）：
// 1. settings.json 存普通设置（文件夹、收件夹、自动同步、视觉大模型地址与模型名），不含密钥
// 2. secret.json 存唯一密钥 llmApiKey：Electron 里用系统 safeStorage（Windows DPAPI）加密，
//    密文带 enc:v1: 前缀；纯 Node 开发/测试无 safeStorage 时退回明文并打警告
// 3. 生成给 Python 外挂的 config.toml：密钥只写 env:ZHANGFANG_LLM_API_KEY，明文由 spawn 环境变量注入
// 4. 完全独立运行：自有题库 data/questions.db，照片由多模态大模型直接识别，不依赖任何第三方错题本服务
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { ASSET_DIR, DATA_DIR } from './paths.mjs';

const SETTINGS_PATH = path.join(DATA_DIR, 'settings.json');
const SECRET_PATH = path.join(DATA_DIR, 'secret.json');
const SECRET_PREFIX = 'enc:v1:';

export const DEFAULT_LLM_BASE = 'https://open.bigmodel.cn/api/paas/v4';
export const DEFAULT_LLM_MODEL = 'glm-4.5v';

// 高中学段九门学科（与 zhangfang/subjects.py 保持同一口径与顺序）；默认全开，可在设置页开关
export const ALL_SUBJECTS = ['语文', '数学', '英语', '物理', '化学', '生物', '政治', '历史', '地理'];

export function normalizeEnabledSubjects(raw, { fallbackDefault = true } = {}) {
  if (!Array.isArray(raw)) return fallbackDefault ? ALL_SUBJECTS.slice() : [];
  const picked = new Set(raw.map((x) => String(x || '').trim()).filter((x) => ALL_SUBJECTS.includes(x)));
  const ordered = ALL_SUBJECTS.filter((name) => picked.has(name));
  if (!ordered.length && fallbackDefault) return ALL_SUBJECTS.slice();
  return ordered;
}

const DEFAULT_SETTINGS = {
  workspaceDir: '', // 账房数据保存目录；'' 表示默认客户端数据目录 DATA_DIR
  inboxDir: '', // 错题图片收件夹；'' 表示 <workspaceDir>/inbox
  autoSync: false, // 软件开着时是否按间隔自动同步
  autoSyncMinutes: 5, // 自动同步间隔（分钟）
  autoAnalyzeAfterSync: false, // 同步完成后自动让大模型做量化分析
  enabledSubjects: [...ALL_SUBJECTS], // 启用/显示的学科（高中九门，默认全开）
  pythonPath: '', // Python 解释器路径；'' 自动探测
  zhangfangDir: '', // zhangfang 源码目录（含 zhangfang/ 子包的目录）；'' 自动探测
  llm: {
    provider: 'zhipu',
    baseURL: DEFAULT_LLM_BASE,
    model: DEFAULT_LLM_MODEL,
  },
};

function readJsonSafe(file, fallback = null) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

function mergeDeep(base, over) {
  const out = { ...base };
  for (const [k, v] of Object.entries(over || {})) {
    if (v === undefined) continue;
    out[k] =
      v && typeof v === 'object' && !Array.isArray(v) && base[k] && typeof base[k] === 'object'
        ? mergeDeep(base[k], v)
        : v;
  }
  return out;
}

function atomicWrite(file, content, mode) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, content, mode ? { mode } : undefined);
  fs.renameSync(tmp, file);
}

// ---------------------------------------------------------------- 密钥加密

let safeStorageTried = false;
let safeStorage = null;
function getSafeStorage() {
  if (safeStorageTried) return safeStorage;
  safeStorageTried = true;
  if (!process.versions?.electron) return null;
  try {
    const req = createRequire(import.meta.url);
    const electron = req('electron');
    if (electron?.safeStorage?.isEncryptionAvailable?.()) safeStorage = electron.safeStorage;
  } catch {
    safeStorage = null;
  }
  return safeStorage;
}

export function encodeSecret(value, store = getSafeStorage()) {
  const s = String(value ?? '');
  if (!s) return '';
  if (!store) return s;
  const buf = store.encryptString(s);
  return SECRET_PREFIX + Buffer.from(buf).toString('base64');
}

export function decodeSecret(stored, store = getSafeStorage()) {
  if (!stored) return '';
  const s = String(stored);
  if (!s.startsWith(SECRET_PREFIX)) return s;
  if (!store) return '';
  try {
    const raw = s.slice(SECRET_PREFIX.length);
    if (!/^[A-Za-z0-9+/]+={0,2}$/.test(raw)) return '';
    const buf = Buffer.from(raw, 'base64');
    if (!buf.length || buf.toString('base64') !== raw) return '';
    return store.decryptString(buf) || '';
  } catch {
    return '';
  }
}

function readSecretFile() {
  const obj = readJsonSafe(SECRET_PATH, {});
  return obj && typeof obj === 'object' ? obj : {};
}

/** 读取某把密钥：优先 secret.json，未设置时回退系统环境变量（兼容老用户已配的 env） */
export function getSecret(name) {
  const file = readSecretFile();
  const val = decodeSecret(file[name]);
  if (val) return val;
  if (name === 'llmApiKey') {
    return (
      process.env.ZHANGFANG_LLM_API_KEY ||
      process.env.DEEPSEEK_API_KEY ||
      process.env.GLM_API_KEY ||
      process.env.QWEN_API_KEY ||
      ''
    );
  }
  return '';
}

/** 只告诉前端「配没配」以及末尾 4 位提示，绝不把完整明文 Key 发给页面 */
export function secretStatus(name) {
  const rawStored = String(readSecretFile()[name] || '');
  const val = getSecret(name);
  const fileVal = decodeSecret(rawStored);
  return {
    configured: !!val,
    source: fileVal ? 'file' : val ? 'env' : 'none',
    encrypted: rawStored.startsWith(SECRET_PREFIX),
    hint: val ? (val.length >= 8 ? `••••${val.slice(-4)}` : '已配置') : '',
  };
}

export function setSecret(name, value) {
  const cur = readSecretFile();
  cur[name] = encodeSecret(value, getSafeStorage());
  atomicWrite(SECRET_PATH, JSON.stringify(cur, null, 2), 0o600);
}

// ---------------------------------------------------------------- 普通设置

export function loadSettings() {
  const raw = readJsonSafe(SETTINGS_PATH, {});
  const merged = mergeDeep(DEFAULT_SETTINGS, raw && typeof raw === 'object' ? raw : {});
  merged.autoSyncMinutes = Math.max(1, Math.min(120, Number(merged.autoSyncMinutes) || 5));
  merged.autoSync = merged.autoSync === true;
  merged.autoAnalyzeAfterSync = merged.autoAnalyzeAfterSync === true;
  merged.enabledSubjects = normalizeEnabledSubjects(merged.enabledSubjects);
  return merged;
}

export function getWorkspaceDir(s = loadSettings()) {
  const w = String(s.workspaceDir || '').trim();
  return w ? path.resolve(w) : DATA_DIR;
}

export function getInboxDir(s = loadSettings()) {
  const i = String(s.inboxDir || '').trim();
  return i ? path.resolve(i) : path.join(getWorkspaceDir(s), 'inbox');
}

export function getLedgerJsonPath() {
  return path.join(getWorkspaceDir(), 'shared', 'ledger.json');
}

/** 考试记录目录：每次考试一个子文件夹（exam.json + photos/），客户端自动创建 */
export function getExamsDir(s = loadSettings()) {
  return path.join(getWorkspaceDir(s), 'exams');
}

export function getExamAnalysisPath() {
  return path.join(getExamsDir(), 'ai-analysis.json');
}

export function getAnalysisPath() {
  return path.join(getWorkspaceDir(), 'ai-analysis.json');
}

export function getConfigTomlPath() {
  return path.join(getWorkspaceDir(), 'config.toml');
}

export function maskPublicSettings(s = loadSettings()) {
  return {
    ...s,
    enabledSubjects: normalizeEnabledSubjects(s.enabledSubjects),
    allSubjects: ALL_SUBJECTS.slice(),
    effectiveWorkspaceDir: getWorkspaceDir(s),
    effectiveInboxDir: getInboxDir(s),
    configTomlPath: getConfigTomlPath(),
    llmKey: secretStatus('llmApiKey'),
  };
}

/**
 * 校验并保存设置。patch 可带 llmApiKey（非空才更新）/ clearLlmKey。
 * 返回新的公开设置。
 */
export function saveSettings(patch = {}) {
  const cur = loadSettings();
  const next = mergeDeep(cur, patch);

  if (patch.llm && patch.llm.baseURL !== undefined) {
    const v = validateBaseUrl(patch.llm.baseURL);
    if (!v.ok) throw new Error(v.error);
    next.llm.baseURL = v.url;
  }
  for (const k of ['workspaceDir', 'inboxDir']) {
    if (next[k] != null && typeof next[k] !== 'string') throw new Error(`${k} 必须是路径字符串`);
  }
  if (patch.enabledSubjects !== undefined) {
    if (!Array.isArray(patch.enabledSubjects)) throw new Error('enabledSubjects 必须是学科数组');
    const picked = normalizeEnabledSubjects(patch.enabledSubjects, { fallbackDefault: false });
    if (!picked.length) throw new Error('至少要保留一门学科');
    next.enabledSubjects = picked;
  } else {
    next.enabledSubjects = normalizeEnabledSubjects(next.enabledSubjects);
  }
  next.autoSyncMinutes = Math.max(1, Math.min(120, Number(next.autoSyncMinutes) || 5));

  if (patch.clearLlmKey) setSecret('llmApiKey', '');
  else if (typeof patch.llmApiKey === 'string' && patch.llmApiKey.trim()) setSecret('llmApiKey', patch.llmApiKey.trim());

  const clean = { ...next };
  // 密钥绝不能明文落进 settings.json（哪怕调用方顺手把 llmApiKey 混在 patch 里传过来）
  delete clean.llmApiKey;
  delete clean.clearLlmKey;
  atomicWrite(SETTINGS_PATH, JSON.stringify(clean, null, 2), 0o600);
  writePythonConfigToml();
  return maskPublicSettings();
}

// ---------------------------------------------------------------- baseURL 安全校验（复用 data-ledger 规则）

export function normalizeBaseUrl(raw) {
  let s = String(raw || '').trim().replace(/\/+$/, '');
  s = s.replace(/\/(chat\/completions|completions|models)$/i, '').replace(/\/+$/, '');
  return s;
}

export function validateBaseUrl(raw) {
  const s = String(raw || '').trim();
  if (!s) return { ok: false, error: '接口地址不能为空' };
  const norm = normalizeBaseUrl(s);
  let u;
  try {
    u = new URL(norm);
  } catch {
    return { ok: false, error: '接口地址必须是完整 URL，比如 https://api.deepseek.com/v1' };
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return { ok: false, error: '接口地址只支持 http / https' };
  if (u.protocol === 'http:') {
    const local = ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname);
    if (!local) return { ok: false, error: '外部接口必须用 https，明文 http 只允许本机（如 Ollama / 本地测试），否则 API Key 会明文泄露' };
  }
  if (u.username || u.password) return { ok: false, error: '接口地址里不能带用户名或密码' };
  return { ok: true, url: norm };
}

function tomlStr(v) {
  return '"' + String(v ?? '').replace(/\\/g, '/').replace(/"/g, '\\"') + '"';
}

/** 生成 Python 外挂用的 config.toml，并把路径严格对齐到当前 workspaceDir */
export function writePythonConfigToml() {
  const s = loadSettings();
  const root = getWorkspaceDir(s);
  const inbox = getInboxDir(s);
  fs.mkdirSync(root, { recursive: true });
  fs.mkdirSync(inbox, { recursive: true });
  const questionsDb = path.join(root, 'data', 'questions.db');
  const baseUrl = normalizeBaseUrl(s.llm?.baseURL || DEFAULT_LLM_BASE);
  const model = String(s.llm?.model || DEFAULT_LLM_MODEL).trim();

  const lines = [
    '# 此文件由错题账房客户端「设置」自动生成；改文件夹/密钥请到客户端设置页，或直接改这里。',
    '# 密钥用 env: 引用，由客户端启动 Python 时注入环境变量，不在本文件明文存储。',
    '# 完全独立运行：自有题库 data/questions.db，照片由多模态大模型直接识别。',
    '',
    '[paths]',
    `root = ${tomlStr(root)}`,
    'data_dir = "data"',
    'questions_db = "data/questions.db"',
    'ledger_db = "ledger.db"',
    `inbox = ${tomlStr(inbox)}`,
    'failed = "failed"',
    'shared = "shared"',
    'photos = "shared/photos"',
    'exams = "exams"',
    'logs = "logs"',
    'backup = "backup"',
    '',
    '# 本机学生账号与显示时区（完全独立，不依赖任何外部错题本软件）',
    '[student]',
    'source_prefix = "错题账房"',
    'timezone = "Asia/Shanghai"',
    `enabled_subjects = ${JSON.stringify(s.enabledSubjects && s.enabledSubjects.length ? s.enabledSubjects : ALL_SUBJECTS)}`,
    '',
    '[watcher]',
    'debounce_seconds = 2',
    'max_side = 2048',
    'jpeg_quality = 85',
    'max_bytes = 1500000',
    'poll_interval = 3',
    'poll_timeout = 180',
    'max_retries = 3',
    'retry_cooldown_seconds = 60',
    '',
    '[classifier]',
    `base_url = ${tomlStr(baseUrl)}`,
    'api_key = "env:ZHANGFANG_LLM_API_KEY"',
    `model = ${tomlStr(model)}`,
    'timeout = 90',
    'confidence_threshold = 0.6',
    'max_per_run = 50',
    '',
    '[quant]',
    'half_life_days = 30',
    'relapse_window_days = 14',
    'recent_days = 30',
    'min_sample_top = 5',
    '',
    '[daemon]',
    `loop_interval_seconds = ${Math.round(s.autoSyncMinutes * 60)}`,
    'weekly_weekday = "SUN"',
    'weekly_time = "20:00"',
    '',
  ];
  const file = path.join(root, 'config.toml');
  atomicWrite(file, lines.join('\n'), 0o600);
  return file;
}

// ---------------------------------------------------------------- Python 与外挂源码定位

let pythonCache = null;

/** 找到可用的 Python 解释器。返回 { cmd, argsPrefix, label, error } */
export function resolvePython(customPath = '') {
  const explicit = String(customPath || loadSettings().pythonPath || '').trim();
  if (!explicit && pythonCache) return pythonCache;
  const candidates = explicit
    ? [[explicit, []]]
    : [
        ['python', []],
        ['py', ['-3']],
      ];
  for (const [cmd, prefix] of candidates) {
    const r = spawnSync(cmd, [...prefix, '-c', 'import sys; print(sys.executable)'], {
      encoding: 'utf8',
      windowsHide: true,
      timeout: 8000,
    });
    if (r.status === 0 && r.stdout && r.stdout.trim()) {
      const exe = r.stdout.trim().split(/\r?\n/).pop().trim();
      if (exe && fs.existsSync(exe)) {
        pythonCache = { cmd: exe, argsPrefix: [], label: exe };
        return pythonCache;
      }
    }
  }
  return { cmd: explicit || 'python', argsPrefix: [], label: '', error: '找不到可用的 Python（请先安装 Python 3.11+ 并加入 PATH，或在设置里指定 python.exe 路径）' };
}

export function resolveZhangfangDir(customDir = '') {
  const explicit = String(customDir || loadSettings().zhangfangDir || '').trim();
  const candidates = [
    explicit && path.resolve(explicit),
    process.env.ZHANGFANG_PKG_DIR,
    process.resourcesPath && path.join(process.resourcesPath, 'zhangfang-src'),
    path.resolve(ASSET_DIR, '../zhangfang'),
    path.resolve(process.cwd(), '../zhangfang'),
  ].filter(Boolean);
  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, 'zhangfang', 'cli.py')) && fs.existsSync(path.join(dir, 'zhangfang', '__init__.py'))) {
      return dir;
    }
  }
  return '';
}
