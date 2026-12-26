// Python 外挂同步调度器：调 zhangfang run-once --json（扫收件夹 → 判因 → 量化导出）
// 以及软件开着时的定时自动同步、原生文件夹/文件选择对话框。
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import {
  loadSettings,
  writePythonConfigToml,
  getConfigTomlPath,
  getLedgerJsonPath,
  getSecret,
  getWorkspaceDir,
  resolvePython,
  resolveZhangfangDir,
} from './settings.mjs';
import { analyzeQuant } from './llm.mjs';

const state = {
  running: false,
  trigger: null, // 'manual' | 'auto'
  startedAt: null,
  lastFinishedAt: null,
  lastOk: null,
  lastPartial: false,
  lastResult: null, // summary JSON
  lastError: null,
  aiLastError: null,
  logs: [], // [{at, text, level}]
  nextAutoAt: null,
};

let autoTimer = null;
let currentRunPromise = null;

// 所有会写 SQLite 的 Python 子进程（同步、作答、人工处理）都排进同一条串行队列，避免并发写库锁冲突
let pythonQueue = Promise.resolve();
function enqueuePython(task) {
  const run = pythonQueue.then(task, task);
  pythonQueue = run.then(
    () => undefined,
    () => undefined
  );
  return run;
}

function pushLog(text, level = 'info') {
  const line = { at: new Date().toISOString(), text: String(text).slice(0, 500), level };
  state.logs.push(line);
  if (state.logs.length > 60) state.logs.splice(0, state.logs.length - 60);
}

export function getSyncStatus() {
  return {
    ...state,
    workspaceDir: getWorkspaceDir(),
    ledgerJsonPath: getLedgerJsonPath(),
    ledgerExists: fs.existsSync(getLedgerJsonPath()),
  };
}

function preparePythonRuntime() {
  const cfgPath = writePythonConfigToml();
  const settings = loadSettings();
  const py = resolvePython(settings.pythonPath);
  if (!py.label && !py.cmd) {
    return { error: py.error || '找不到 Python' };
  }
  const zDir = resolveZhangfangDir(settings.zhangfangDir);
  if (!zDir) {
    return {
      error: '找不到 Python 外挂源码目录 zhangfang（应在 desktop 同级 zhangfang/，打包版应在 resources/zhangfang-src）。可在设置里手动指定。',
    };
  }
  const env = {
    ...process.env,
    PYTHONIOENCODING: 'utf-8',
    PYTHONUTF8: '1',
    PYTHONPATH: process.env.PYTHONPATH ? `${zDir}${path.delimiter}${process.env.PYTHONPATH}` : zDir,
    ZHANGFANG_LLM_API_KEY: getSecret('llmApiKey'),
  };
  delete env.NODE_OPTIONS; // 防 WorkBuddy 等终端注入的沙箱钩子在子进程报错
  delete env.ELECTRON_RUN_AS_NODE;
  return { cfgPath, settings, py, zDir, env };
}

/** 取 stdout 最后一行可解析的 JSON（前面可能有库打印的日志行） */
function parseLastJson(stdout) {
  const lines = String(stdout || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  for (let i = lines.length - 1; i >= 0; i--) {
    if (!lines[i].startsWith('{')) continue;
    try {
      return JSON.parse(lines[i]);
    } catch {
      /* 继续往前找 */
    }
  }
  return null;
}

function spawnPython(rt, extraArgs, { timeoutMs = 60000, timeoutLabel = '操作' } = {}) {
  const args = [...(rt.py.argsPrefix || []), '-m', 'zhangfang', '--config', rt.cfgPath, ...extraArgs];
  return new Promise((resolve) => {
    let child;
    try {
      child = spawn(rt.py.cmd, args, {
        cwd: rt.zDir,
        env: rt.env,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (err) {
      resolve({ exitCode: -1, stdout: '', stderr: '', error: `启动 Python 失败：${err.message}` });
      return;
    }

    let outBuf = '';
    let errBuf = '';
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      try {
        child.kill('SIGKILL');
      } catch {
        /* ignore */
      }
    }, timeoutMs);

    child.stdout.on('data', (d) => {
      outBuf = (outBuf + d.toString('utf8')).slice(-300000);
    });
    child.stderr.on('data', (d) => {
      errBuf = (errBuf + d.toString('utf8')).slice(-100000);
    });
    child.on('error', (err) => {
      clearTimeout(timer);
      resolve({ exitCode: -1, stdout: outBuf, stderr: errBuf, error: `Python 子进程错误：${err.message}` });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (timedOut) {
        resolve({
          exitCode: -1,
          stdout: outBuf,
          stderr: errBuf,
          error: `${timeoutLabel}超时（超过 ${Math.round(timeoutMs / 60000)} 分钟），已终止本次 Python 进程`,
        });
        return;
      }
      resolve({ exitCode: code ?? -1, stdout: outBuf, stderr: errBuf, error: null });
    });
  });
}

/** 首次同步前初始化账房（建自有题库/账房库/模板），避免新用户上传第一张照片就报「找不到自有题库」。 */
async function ensureWorkspace(rt) {
  const questionsDb = path.join(getWorkspaceDir(rt.settings), 'data', 'questions.db');
  if (fs.existsSync(questionsDb)) return { ok: true };
  pushLog('首次同步：正在初始化账房目录与自有题库…');
  const r = await spawnPython(rt, ['init'], { timeoutMs: 120000, timeoutLabel: '初始化账房' });
  if (r.error) return { ok: false, error: r.error };
  if (r.exitCode !== 0 || !fs.existsSync(questionsDb)) {
    const detail = (r.stderr.trim() || r.stdout.trim() || `退出码 ${r.exitCode}`).slice(-500);
    return { ok: false, error: `初始化自有题库失败：${detail}` };
  }
  pushLog('账房初始化完成：已创建 data/questions.db 与 ledger.db');
  return { ok: true };
}

function runPythonPipeline({ timeoutMs = 6 * 60 * 1000 } = {}) {
  return enqueuePython(async () => {
    let rt;
    try {
      rt = preparePythonRuntime();
    } catch (err) {
      return { exitCode: -1, summary: null, error: `准备 Python 配置失败：${err.message || err}` };
    }
    if (rt.error) return { exitCode: -1, summary: null, error: rt.error };

    const init = await ensureWorkspace(rt);
    if (!init.ok) return { exitCode: -1, summary: null, error: init.error };

    pushLog(`启动同步：${rt.py.cmd}（工作区 ${getWorkspaceDir(rt.settings)}）`);
    const r = await spawnPython(rt, ['run-once', '--json'], { timeoutMs, timeoutLabel: '同步' });
    if (r.error) return { exitCode: r.exitCode, summary: parseLastJson(r.stdout), error: r.error };
    const summary = parseLastJson(r.stdout);
    if (!summary) {
      const detail = (r.stderr.trim() || r.stdout.trim() || `退出码 ${r.exitCode}`).slice(-500);
      return { exitCode: r.exitCode, summary: null, error: `同步进程未返回汇总结果：${detail}` };
    }
    return { exitCode: r.exitCode, summary, error: null, stderr: r.stderr.trim().slice(-400) };
  });
}

/** 调 CLI 的 practice / review 动作：统一在队列里跑，解析 stdout 单行 JSON */
function runCliAction(extraArgs, { timeoutMs = 60000, label = '操作' } = {}) {
  return enqueuePython(async () => {
    let rt;
    try {
      rt = preparePythonRuntime();
    } catch (err) {
      return { ok: false, error: `准备 Python 配置失败：${err.message || err}` };
    }
    if (rt.error) return { ok: false, error: rt.error };
    const r = await spawnPython(rt, extraArgs, { timeoutMs, timeoutLabel: label });
    const payload = parseLastJson(r.stdout);
    if (payload && payload.ok === true && !r.error) return { ...payload, ok: true };
    const error =
      (payload && payload.error) ||
      r.error ||
      (r.stderr.trim() || r.stdout.trim() || `退出码 ${r.exitCode}`).slice(-500);
    return { ok: false, error };
  });
}

/** 只重跑导出（不扫收件夹、不调模型）：设置里改了启用学科后刷新 ledger.json，让看板/分析立刻按新学科口径走 */
export function runExportOnly() {
  return enqueuePython(async () => {
    let rt;
    try {
      rt = preparePythonRuntime();
    } catch (err) {
      return { ok: false, error: `准备 Python 配置失败：${err.message || err}` };
    }
    if (rt.error) return { ok: false, error: rt.error };
    const init = await ensureWorkspace(rt);
    if (!init.ok) return { ok: false, error: init.error };
    const r = await spawnPython(rt, ['export'], { timeoutMs: 60000, timeoutLabel: '导出账本' });
    if (r.error) return { ok: false, error: r.error };
    if (r.exitCode !== 0) {
      const detail = (r.stderr.trim() || r.stdout.trim() || `退出码 ${r.exitCode}`).slice(-400);
      return { ok: false, error: `导出账本失败：${detail}` };
    }
    return { ok: true };
  });
}

/** 记录一次作答：result 只能是 correct / wrong */
export async function runPractice(id, result) {
  const payload = await runCliAction(['practice', '--id', String(id), '--result', String(result), '--json'], {
    timeoutMs: 60000,
    label: '记录作答',
  });
  if (payload.ok) pushLog(`已记录作答：${id} → ${result === 'correct' ? '做对了' : '又错了'}`);
  else pushLog(`记录作答失败：${payload.error}`, 'warn');
  return payload;
}

/** 人工处理题目：action ∈ cause / ignore / restore；cause 仅五类错因 */
export async function runReview(id, action, { cause, wrongStep } = {}) {
  const args = ['review', '--id', String(id), '--action', String(action), '--json'];
  if (cause) args.push('--cause', String(cause));
  if (wrongStep) args.push('--wrong-step', String(wrongStep));
  const payload = await runCliAction(args, { timeoutMs: 60000, label: '人工处理' });
  const actionLabel = { cause: '确认/改判错因', ignore: '忽略待核', restore: '恢复待核' }[action] || action;
  if (payload.ok) pushLog(`已人工处理：${id} → ${actionLabel}`);
  else pushLog(`人工处理失败：${payload.error}`, 'warn');
  return payload;
}

/** 人工改学科：subject 为九门之一或「未分类」 */
export async function runSubject(id, subject) {
  const payload = await runCliAction(
    ['subject', '--id', String(id), '--subject', String(subject), '--json'],
    { timeoutMs: 60000, label: '改学科' }
  );
  if (payload.ok) pushLog(`已改学科：${id} → ${subject}`);
  else pushLog(`改学科失败：${payload.error}`, 'warn');
  return payload;
}

function describeSummary(summary) {
  if (!summary) return;
  const w = summary.watch;
  if (w && w.error) pushLog(`收件夹入库未完成：${w.error}`, 'warn');
  else if (w) {
    pushLog(`收件夹扫描：新入库 ${w.imported || 0} 张，重复跳过 ${w.duplicate || 0} 张，失败 ${w.failed || 0} 张`);
  }
  const c = summary.classify;
  if (c && c.error) pushLog(`错因判因未完成：${c.error}`, 'warn');
  else if (c) {
    pushLog(`DeepSeek 判因：本轮处理 ${c.classified || 0} 道，其中待核 ${c.needs_review || 0} 道（候选 ${c.candidates || 0}）`);
  }
  const e = summary.export;
  if (e && e.error) pushLog(`账本导出失败：${e.error}`, 'error');
  else if (e) {
    pushLog(`量化导出完成：账本共 ${e.questions || 0} 题，薄弱点 Top ${e.weakPoints || 0} 个，待核 ${e.needsReview || 0} 题 → ledger.json`);
  }
}

export async function runSync(opts = {}) {
  if (state.running && currentRunPromise) {
    return currentRunPromise;
  }
  const trigger = opts.trigger || 'manual';
  currentRunPromise = (async () => {
    state.running = true;
    state.trigger = trigger;
    state.startedAt = new Date().toISOString();
    state.lastError = null;
    state.aiLastError = null;
    pushLog(trigger === 'auto' ? '开始自动同步…' : '开始手动同步…');

    try {
      const r = await runPythonPipeline({ timeoutMs: opts.timeoutMs });
      let ok = false;
      if (r.error) {
        state.lastError = r.error;
        pushLog(`同步失败：${r.error}`, 'error');
      } else {
        state.lastResult = r.summary;
        describeSummary(r.summary);
        const exportedOk = !!(r.summary?.export && !r.summary.export.error && fs.existsSync(getLedgerJsonPath()));
        ok = exportedOk;
        if (!exportedOk) {
          state.lastError = (r.summary?.export && r.summary.export.error) || '本轮没有成功导出 ledger.json';
        }
      }
      state.lastPartial = state.lastResult?.errors?.length > 0;
      state.lastOk = ok;

      // 同步成功后按设置（或调用方明确要求）自动做 AI 量化解读
      let aiResult = null;
      const wantAi = opts.withAi !== undefined ? opts.withAi : loadSettings().autoAnalyzeAfterSync;
      if (wantAi && ok) {
        pushLog('开始让大模型读取量化数据做 AI 分析…');
        try {
          const ledger = JSON.parse(fs.readFileSync(getLedgerJsonPath(), 'utf8'));
          aiResult = await analyzeQuant(ledger);
          pushLog(`AI 量化分析已生成（模型 ${aiResult.model}）`);
        } catch (err) {
          state.aiLastError = err.message || String(err);
          pushLog(`AI 分析未完成（账本数据已更新，不影响看板）：${state.aiLastError}`, 'warn');
        }
      }

      state.lastFinishedAt = new Date().toISOString();
      return {
        ok,
        partial: state.lastPartial,
        exported: ok,
        summary: r.summary,
        error: state.lastError,
        aiGenerated: !!aiResult,
        aiError: state.aiLastError,
      };
    } catch (err) {
      state.lastOk = false;
      state.lastError = err.message || String(err);
      state.lastFinishedAt = new Date().toISOString();
      pushLog(`同步异常：${state.lastError}`, 'error');
      return { ok: false, exported: false, error: state.lastError };
    } finally {
      state.running = false;
      currentRunPromise = null;
      scheduleNextAutoLabel();
    }
  })();
  return currentRunPromise;
}

function scheduleNextAutoLabel() {
  const s = loadSettings();
  if (!s.autoSync) {
    state.nextAutoAt = null;
    return;
  }
  const base = state.lastFinishedAt ? new Date(state.lastFinishedAt).getTime() : Date.now();
  state.nextAutoAt = new Date(base + s.autoSyncMinutes * 60 * 1000).toISOString();
}

export function startAutoSyncLoop() {
  stopAutoSyncLoop();
  scheduleNextAutoLabel();
  autoTimer = setInterval(() => {
    try {
      const s = loadSettings();
      if (!s.autoSync || state.running) return;
      const now = Date.now();
      if (!state.nextAutoAt) scheduleNextAutoLabel();
      if (state.nextAutoAt && new Date(state.nextAutoAt).getTime() <= now) {
        runSync({ trigger: 'auto' }).catch((e) => pushLog(`自动同步异常：${e.message}`, 'error'));
      }
    } catch {
      /* 定时器内不抛未捕获异常 */
    }
  }, 15 * 1000);
  if (typeof autoTimer.unref === 'function') autoTimer.unref();
}

export function stopAutoSyncLoop() {
  if (autoTimer) clearInterval(autoTimer);
  autoTimer = null;
}

// ---------------------------------------------------------------- 原生文件夹 / 文件选择

function getElectronDialog() {
  if (!process.versions?.electron) return null;
  try {
    return createRequire(import.meta.url)('electron')?.dialog || null;
  } catch {
    return null;
  }
}

export async function choosePath(kind = 'dir') {
  const dialog = getElectronDialog();
  if (!dialog) {
    return { ok: false, unsupported: true, error: '当前是浏览器/命令行模式，没有系统选窗，请直接在输入框里粘贴完整路径' };
  }
  const s = loadSettings();
  if (kind === 'python') {
    const r = await dialog.showOpenDialog({
      title: '选择 Python 解释器（python.exe）',
      defaultPath: s.pythonPath || undefined,
      properties: ['openFile'],
      filters: [{ name: 'Python 可执行文件', extensions: process.platform === 'win32' ? ['exe', 'bat', 'cmd'] : [''] }],
    });
    return r.canceled || !r.filePaths[0] ? { ok: false, canceled: true } : { ok: true, path: r.filePaths[0] };
  }
  const defaultPath = kind === 'inbox' ? s.inboxDir || undefined : s.workspaceDir || getWorkspaceDir();
  const r = await dialog.showOpenDialog({
    title: kind === 'inbox' ? '选择错题图片收件夹（往这里扔照片）' : '选择账房数据保存目录',
    defaultPath,
    properties: ['openDirectory', 'createDirectory'],
  });
  return r.canceled || !r.filePaths[0] ? { ok: false, canceled: true } : { ok: true, path: r.filePaths[0] };
}

export async function openFolder(target) {
  if (!process.versions?.electron) return { ok: false, error: '浏览器模式下请手动在资源管理器打开：' + target };
  try {
    const shell = createRequire(import.meta.url)('electron')?.shell;
    const resolved = target || getWorkspaceDir();
    fs.mkdirSync(resolved, { recursive: true });
    const err = await shell.openPath(resolved);
    return err ? { ok: false, error: err } : { ok: true };
  } catch (err) {
    return { ok: false, error: err.message || String(err) };
  }
}
