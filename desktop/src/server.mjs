// 本地 HTTP 服务：只监听 127.0.0.1，给桌面窗口提供看板页面、设置读写、同步调度与大模型分析。
// 防护：Host 白名单（防 DNS rebinding）+ POST Origin 本机校验 + 自定义头 X-Zhangfang-Client（防跨站表单盲发）+
//       API Key 用 safeStorage 存本机、不回传明文给前端、base_url 只放行 https 或本机 http 且禁止跟随 302 跳转。
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { ASSET_DIR, DATA_DIR, dataLocationInfo } from './paths.mjs';
import {
  ALL_SUBJECTS,
  loadSettings,
  maskPublicSettings,
  saveSettings,
  getWorkspaceDir,
  getInboxDir,
  getLedgerJsonPath,
  getExamsDir,
  resolvePython,
  resolveZhangfangDir,
  writePythonConfigToml,
} from './settings.mjs';
import { PROFILES, listModels, testLlmConnection, analyzeQuant, analyzeExams, readCachedAnalysis, readCachedExamAnalysis, buildQuantContext } from './llm.mjs';
import { chatStream, buildChatContext, chatConfig } from './chat.mjs';
import { EXAM_SUBJECTS, EXAM_CAUSES, examsSnapshot, saveExam, deleteExam, findExamPhoto } from './exams.mjs';
import {
  runSync,
  runExportOnly,
  runPractice,
  runReview,
  runSubject,
  getSyncStatus,
  startAutoSyncLoop,
  stopAutoSyncLoop,
  choosePath,
  openFolder,
} from './sync-runner.mjs';

// 上传图片允许的类型 → 落盘扩展名（与 zhangfang/watcher.py 的 SUPPORTED_EXTS 对齐）
const UPLOAD_MIME_EXT = {
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'image/bmp': '.bmp',
  'image/heic': '.heic',
  'image/heif': '.heif',
};
const UPLOAD_EXT = new Set(['.jpg', '.jpeg', '.png', '.webp', '.bmp', '.heic', '.heif']);
const REVIEW_ACTIONS = new Set(['cause', 'ignore', 'restore']);
const MANUAL_CAUSES = new Set(['concept', 'method', 'calc', 'reading', 'memory']);

function uploadStamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

/** 把前端传来的图片（dataUrl 或 base64）写进收件夹，返回落盘信息；不合法抛 Error */
function writeUploadToInbox(body) {
  let mime = '';
  let b64 = '';
  const dataUrl = typeof body.dataUrl === 'string' ? body.dataUrl : '';
  if (dataUrl) {
    const m = /^data:([^;,]+)?;base64,([\s\S]+)$/i.exec(dataUrl.trim());
    if (!m) throw new Error('图片数据格式不正确（需要 data:image/...;base64,...）');
    mime = String(m[1] || '').toLowerCase();
    b64 = m[2];
  } else if (typeof body.base64 === 'string' && body.base64.trim()) {
    mime = String(body.mime || '').toLowerCase();
    b64 = body.base64.trim();
  } else {
    throw new Error('缺少图片数据（dataUrl 或 base64）');
  }
  b64 = b64.replace(/\s+/g, '');
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(b64)) throw new Error('图片 base64 数据不合法');

  const nameExt = path.extname(String(body.filename || '')).toLowerCase();
  let ext = UPLOAD_MIME_EXT[mime] || '';
  if (!ext && nameExt && UPLOAD_EXT.has(nameExt) && (!mime || mime === 'application/octet-stream')) ext = nameExt === '.jpeg' ? '.jpg' : nameExt;
  if (!ext) throw new Error('不支持的图片类型（仅支持 JPG / PNG / WebP / BMP / HEIC）');

  const buf = Buffer.from(b64, 'base64');
  if (!buf.length) throw new Error('图片内容为空');
  if (buf.length > 12 * 1024 * 1024) throw new Error('图片太大（压缩后请控制在 12MB 以内）');

  const inbox = getInboxDir(loadSettings());
  fs.mkdirSync(inbox, { recursive: true });
  const rand = Math.random().toString(36).slice(2, 8);
  const filename = `upload-${uploadStamp()}-${rand}${ext}`;
  const filePath = path.join(inbox, filename);
  fs.writeFileSync(filePath, buf);
  return { filename, filePath, bytes: buf.length, inbox };
}

const UI_DIR = path.join(ASSET_DIR, 'ui');
const BRAND_FILE = path.join(UI_DIR, 'assets', 'brand.json');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.webp': 'image/webp',
  '.bmp': 'image/bmp',
  '.heic': 'image/heic',
  '.heif': 'image/heif',
};

const ALLOWED_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]']);
const CSP = "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'";

function checkLocalRequest(req, res) {
  const rawHost = String(req.headers.host || '').toLowerCase();
  const hostName = rawHost.startsWith('[') ? rawHost.slice(0, rawHost.indexOf(']') + 1) : rawHost.split(':')[0];
  if (!ALLOWED_HOSTS.has(hostName)) {
    send(res, 403, { ok: false, error: '拒绝访问：Host 不是本机地址' });
    return false;
  }
  const isWrite = req.method === 'POST' || req.method === 'PUT' || req.method === 'DELETE';
  if (isWrite) {
    const origin = req.headers.origin;
    if (origin && origin !== 'null') {
      let ok = false;
      try {
        ok = ALLOWED_HOSTS.has(new URL(origin).hostname);
      } catch {
        ok = false;
      }
      if (!ok) {
        send(res, 403, { ok: false, error: '拒绝访问：请求来源不是本机' });
        return false;
      }
    }
    if (req.headers['x-zhangfang-client'] !== '1') {
      send(res, 403, { ok: false, error: '拒绝访问：缺少本机客户端请求标识' });
      return false;
    }
  }
  return true;
}

function appVersion() {
  try {
    return JSON.parse(fs.readFileSync(path.join(ASSET_DIR, 'package.json'), 'utf8')).version || null;
  } catch {
    return process.env.ZHANGFANG_APP_VERSION || null;
  }
}

function readBrand() {
  try {
    return JSON.parse(fs.readFileSync(BRAND_FILE, 'utf8'));
  } catch {
    return null;
  }
}

function readLedger() {
  const file = getLedgerJsonPath();
  try {
    const raw = fs.readFileSync(file, 'utf8');
    const data = JSON.parse(raw);
    return { ok: true, data, mtime: fs.statSync(file).mtime.toISOString() };
  } catch (error) {
    return { ok: false, error: error.code === 'ENOENT' ? 'ledger.json 尚未生成（可在设置里配好路径与密钥后点「立即同步」，或载入演示数据预览界面）' : String(error.message || error) };
  }
}

function send(res, status, body, type = 'application/json; charset=utf-8') {
  const payload = typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': type,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': CSP,
  });
  res.end(payload);
}

function sendSse(res, chunk) {
  // JSON.stringify 会把换行转义成 \n，所以每个 data 行都在单行内，不会破坏 SSE 帧
  res.write(`data: ${JSON.stringify(chunk)}\n\n`);
}

function readBody(req, limit = 4 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) {
        reject(new Error('请求体过大'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf8');
        resolve(raw ? JSON.parse(raw) : {});
      } catch (e) {
        reject(new Error('请求体不是合法 JSON：' + e.message));
      }
    });
    req.on('error', reject);
  });
}

function serveStatic(res, pathname, req) {
  const rel = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
  const file = path.resolve(UI_DIR, rel);
  if (!file.startsWith(path.resolve(UI_DIR) + path.sep) && file !== path.resolve(UI_DIR)) {
    return send(res, 403, { ok: false, error: 'forbidden' });
  }
  fs.readFile(file, (error, buffer) => {
    if (error) return send(res, 404, { ok: false, error: 'not found' });
    const headers = {
      'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': CSP,
      'Accept-Ranges': 'bytes',
    };
    // mp3 等媒体文件需要支持 Range（206），否则浏览器无法拖动/跳转播放进度
    const range = req && req.headers && req.headers.range;
    if (range && /^bytes=\d*-\d*$/.test(range)) {
      const m = range.match(/^bytes=(\d*)-(\d*)$/);
      const size = buffer.length;
      let start = m[1] ? parseInt(m[1], 10) : 0;
      let end = m[2] ? Math.min(parseInt(m[2], 10), size - 1) : size - 1;
      if (start > end || start >= size) {
        res.writeHead(416, { 'Content-Range': `bytes */${size}` });
        return res.end();
      }
      res.writeHead(206, {
        ...headers,
        'Content-Range': `bytes ${start}-${end}/${size}`,
        'Content-Length': end - start + 1,
      });
      return res.end(buffer.subarray(start, end + 1));
    }
    res.writeHead(200, { ...headers, 'Content-Length': buffer.length });
    res.end(buffer);
  });
}

async function runHealthChecks() {
  const s = loadSettings();
  const checks = [];
  const py = resolvePython(s.pythonPath);
  let pillowOk = false;
  let pillowDetail = '';
  if (py.label) {
    const r = spawnSync(py.cmd, [...(py.argsPrefix || []), '-c', 'import PIL; print(PIL.__version__)'], { encoding: 'utf8', timeout: 8000, windowsHide: true });
    pillowOk = r.status === 0;
    pillowDetail = pillowOk ? `Pillow ${r.stdout.trim()} 已就绪` : '缺少 Pillow，图片压缩无法运行（命令：python -m pip install Pillow）';
  }
  checks.push({ key: 'python', label: 'Python 运行环境', status: py.label ? 'ok' : 'fail', detail: py.label || py.error });
  checks.push({ key: 'pillow', label: '图片处理库 Pillow', status: pillowOk ? 'ok' : 'fail', detail: pillowDetail || py.error });

  const zDir = resolveZhangfangDir(s.zhangfangDir);
  checks.push({ key: 'zhangfang', label: '外挂代码 zhangfang', status: zDir ? 'ok' : 'fail', detail: zDir || '未找到外挂源码目录' });

  const ws = getWorkspaceDir(s);
  let wsOk = true;
  try {
    fs.mkdirSync(path.join(ws, 'shared'), { recursive: true });
    fs.accessSync(path.join(ws, 'shared'), fs.constants.W_OK);
  } catch {
    wsOk = false;
  }
  checks.push({ key: 'workspace', label: '账房数据保存目录可写', status: wsOk ? 'ok' : 'fail', detail: ws });

  const inbox = getInboxDir(s);
  let inboxOk = true;
  try {
    fs.mkdirSync(inbox, { recursive: true });
    fs.accessSync(inbox, fs.constants.W_OK);
  } catch {
    inboxOk = false;
  }
  checks.push({ key: 'inbox', label: '错题收件夹可写', status: inboxOk ? 'ok' : 'fail', detail: inbox });

  const questionsDb = path.join(ws, 'data', 'questions.db');
  checks.push({
    key: 'questionsDb',
    label: '自有题库文件（首次同步时自动创建）',
    status: fs.existsSync(questionsDb) ? 'ok' : 'warn',
    detail: fs.existsSync(questionsDb) ? questionsDb : `${questionsDb}（点「立即同步」后会自动建好，无需手动准备）`,
  });

  const pub = maskPublicSettings(s);
  checks.push({
    key: 'llm',
    label: '视觉大模型（识图 + 判因 + AI 分析）',
    status: pub.llmKey.configured || pub.llm.provider === 'ollama' ? 'ok' : 'warn',
    detail: pub.llmKey.configured
      ? `${pub.llm.provider} / ${pub.llm.model}，Key ${pub.llmKey.hint}（请确认模型支持看图片）`
      : pub.llm.provider === 'ollama'
        ? `本地 Ollama（${pub.llm.model}）`
        : '还没填 API Key：可在上方填写并点「测试连接」',
  });
  return checks;
}

export function startServer(port) {
  try {
    writePythonConfigToml();
  } catch {
    /* 启动时不因配置写盘失败而崩溃 */
  }
  startAutoSyncLoop();

  const version = appVersion();
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    const pathname = decodeURIComponent(url.pathname);

    if (!checkLocalRequest(req, res)) return;

    try {
      if (pathname === '/api/health' && req.method === 'GET') {
        return send(res, 200, { ok: true, app: '错题账房' });
      }

      if (pathname === '/api/status' && req.method === 'GET') {
        const s = loadSettings();
        const info = dataLocationInfo();
        const ws = getWorkspaceDir(s);
        const ledger = readLedger();
        return send(res, 200, {
          app: '错题账房',
          version,
          dataDir: ws,
          defaultDataDir: DATA_DIR,
          workspaceDir: ws,
          inboxDir: getInboxDir(s),
          enabledSubjects: s.enabledSubjects || ALL_SUBJECTS,
          allSubjects: ALL_SUBJECTS,
          dataMode: info.mode,
          dataReason: ws !== info.dir ? '使用设置页指定的账房数据目录' : info.reason,
          portable: info.portable,
          dev: info.dev,
          brand: readBrand(),
          ledgerExists: ledger.ok,
          ledgerGeneratedAt: ledger.ok ? ledger.data?.generatedAt || null : null,
          sync: getSyncStatus(),
        });
      }

      if (pathname === '/api/ledger' && req.method === 'GET') {
        const ledger = readLedger();
        // 还没有账本时返回 200 空态，让前端走空态引导，避免首启控制台出现 404 红字
        if (!ledger.ok) return send(res, 200, { ok: true, empty: true, data: null, mtime: null, reason: ledger.error });
        const s = loadSettings();
        // enabledSubjects 以当前设置为准（即使设置刚改完、后台重导出还没跑完，前端也会先按新学科口径过滤）
        return send(res, 200, {
          ok: true,
          empty: false,
          data: { ...ledger.data, enabledSubjects: s.enabledSubjects || ALL_SUBJECTS, allSubjects: ALL_SUBJECTS },
          mtime: ledger.mtime,
        });
      }

      // 作答与人工处理：写自有题库 / 判因数据库并立即重算导出 ledger.json
      if (pathname.startsWith('/api/question/') && req.method === 'POST') {
        const id = pathname.slice('/api/question/'.length).trim();
        if (!id || id.length > 128 || /[/\\]/.test(id)) return send(res, 400, { ok: false, error: '题目编号不合法' });
        const body = await readBody(req, 64 * 1024);
        const action = String(body.action || '');
        let payload;
        if (action === 'practice') {
          const result = String(body.result || '');
          if (result !== 'correct' && result !== 'wrong') {
            return send(res, 400, { ok: false, error: 'result 只能是 correct 或 wrong' });
          }
          payload = await runPractice(id, result);
        } else if (action === 'review') {
          const reviewAction = String(body.reviewAction || '');
          if (!REVIEW_ACTIONS.has(reviewAction)) {
            return send(res, 400, { ok: false, error: 'reviewAction 只能是 cause / ignore / restore' });
          }
          const cause = body.cause === undefined || body.cause === null || body.cause === '' ? undefined : String(body.cause);
          if (cause !== undefined && !MANUAL_CAUSES.has(cause)) {
            return send(res, 400, { ok: false, error: 'cause 只能是五类错因之一：concept / method / calc / reading / memory' });
          }
          const wrongStep = typeof body.wrongStep === 'string' && body.wrongStep.trim() ? body.wrongStep.trim().slice(0, 200) : undefined;
          payload = await runReview(id, reviewAction, { cause, wrongStep });
        } else if (action === 'subject') {
          const subject = String(body.subject || '').trim();
          if (!ALL_SUBJECTS.includes(subject) && subject !== '未分类') {
            return send(res, 400, { ok: false, error: '学科只能是高中九门之一，或 未分类' });
          }
          payload = await runSubject(id, subject);
        } else {
          return send(res, 400, { ok: false, error: 'action 只能是 practice / review / subject' });
        }
        return send(res, payload.ok ? 200 : 422, payload);
      }

      // 窗口拖拽 / 粘贴上传：图片落进收件夹，随后自动同步一轮（入库→判因→导出）
      if (pathname === '/api/upload' && req.method === 'POST') {
        const body = await readBody(req, 16 * 1024 * 1024);
        const saved = writeUploadToInbox(body);
        const sync = await runSync({ trigger: 'manual' });
        return send(res, 200, {
          ok: true,
          filename: saved.filename,
          path: saved.filePath,
          bytes: saved.bytes,
          sync: {
            ok: !!sync.ok,
            partial: !!sync.partial,
            exported: !!sync.exported,
            error: sync.error || null,
            summary: sync.summary || null,
          },
        });
      }

      if (pathname === '/api/settings' && req.method === 'GET') {
        const py = resolvePython(loadSettings().pythonPath);
        return send(res, 200, {
          ok: true,
          settings: maskPublicSettings(),
          llmProfiles: PROFILES,
          python: { ok: !!py.label, path: py.label || py.cmd, error: py.error || null },
          zhangfangDir: resolveZhangfangDir(),
        });
      }
      if (pathname === '/api/settings' && req.method === 'POST') {
        const body = await readBody(req);
        const beforeEnabled = (loadSettings().enabledSubjects || []).join('|');
        const saved = saveSettings(body);
        let exported = null;
        if ((saved.enabledSubjects || []).join('|') !== beforeEnabled) {
          // 启用学科变了：只重跑导出（不扫收件夹/不调模型）刷新 ledger.json，看板与 AI 口径立刻一致
          try { exported = await runExportOnly(); } catch (err) { exported = { ok: false, error: err.message || String(err) }; }
        }
        return send(res, 200, { ok: true, settings: saved, exported });
      }
      if (pathname === '/api/choose-path' && req.method === 'POST') {
        const body = await readBody(req);
        const result = await choosePath(String(body.kind || 'dir'));
        return send(res, 200, result);
      }
      if (pathname === '/api/open-folder' && req.method === 'POST') {
        const body = await readBody(req);
        const s = loadSettings();
        const map = {
          workspace: getWorkspaceDir(s),
          inbox: getInboxDir(s),
          shared: path.join(getWorkspaceDir(s), 'shared'),
          exams: getExamsDir(s),
        };
        const target = map[String(body.target || 'workspace')] || getWorkspaceDir(s);
        return send(res, 200, await openFolder(target));
      }
      if (pathname === '/api/health-check' && req.method === 'POST') {
        return send(res, 200, { ok: true, checks: await runHealthChecks() });
      }

      if (pathname === '/api/llm/models' && req.method === 'POST') {
        const body = await readBody(req);
        const r = await listModels({
          provider: body.provider,
          baseURL: body.baseURL,
          apiKey: typeof body.apiKey === 'string' && body.apiKey.trim() ? body.apiKey.trim() : undefined,
        });
        return send(res, 200, r);
      }
      if (pathname === '/api/llm-test' && req.method === 'POST') {
        const body = await readBody(req);
        const r = await testLlmConnection({
          provider: body.provider,
          baseURL: body.baseURL,
          model: body.model,
          apiKey: typeof body.apiKey === 'string' && body.apiKey.trim() ? body.apiKey.trim() : undefined,
        });
        return send(res, 200, r);
      }

      // ---------------------------------------------------------------- 考试记录与分析（独立模块）
      const examPayload = (subject = '') => {
        const ledger = readLedger();
        const snap = examsSnapshot({ subject, ledger: ledger.ok ? ledger.data : null });
        const cached = readCachedExamAnalysis();
        const ai = cached && String(cached.subject || 'all') === String(snap.analysis.subject || 'all') ? cached : null;
        const cfg = chatConfig();
        return {
          ok: true,
          exams: snap.exams,
          allCount: snap.allCount,
          skipped: snap.skipped,
          dir: snap.dir,
          analysis: snap.analysis,
          subjectsMeta: EXAM_SUBJECTS,
          causesMeta: EXAM_CAUSES,
          enabledSubjects: loadSettings().enabledSubjects || ALL_SUBJECTS,
          aiConfigured: !!cfg.configured,
          aiHint: cfg.configured ? null : cfg.error || '还没配置大模型，配好后可以让 AI 额外分析',
          ai,
        };
      };

      if (pathname === '/api/exams' && req.method === 'GET') {
        const subject = String(url.searchParams.get('subject') || '').trim();
        return send(res, 200, examPayload(subject));
      }
      if (pathname === '/api/exams' && req.method === 'POST') {
        const body = await readBody(req, 48 * 1024 * 1024);
        const saved = saveExam(body.exam || {}, { newPhotos: Array.isArray(body.newPhotos) ? body.newPhotos : [] });
        const payload = examPayload(String(body.subject || ''));
        return send(res, 200, { ...payload, saved });
      }
      if (pathname === '/api/exams/delete' && req.method === 'POST') {
        const body = await readBody(req, 64 * 1024);
        deleteExam(body.id);
        return send(res, 200, examPayload(String(body.subject || '')));
      }
      if (pathname === '/api/exams/ai' && req.method === 'POST') {
        const body = await readBody(req, 64 * 1024);
        const subject = String(body.subject || '').trim();
        const ledger = readLedger();
        const snap = examsSnapshot({ subject, ledger: ledger.ok ? ledger.data : null });
        if (!snap.analysis.summary.count) return send(res, 400, { ok: false, error: '先记录至少一次考试，再让 AI 做额外分析。' });
        const cfg = chatConfig();
        if (!cfg.configured) return send(res, 400, { ok: false, error: cfg.error || '还没配置大模型，先去设置里配好', needsSettings: true });
        try {
          const ai = await analyzeExams(snap.analysis);
          return send(res, 200, { ok: true, ai });
        } catch (err) {
          return send(res, 400, { ok: false, error: err?.message || String(err) });
        }
      }
      if (pathname.startsWith('/api/exams/photo/') && (req.method === 'GET' || req.method === 'HEAD')) {
        const rest = pathname.slice('/api/exams/photo/'.length);
        const segs = rest.split('/');
        if (segs.length !== 2) return send(res, 404, { ok: false, error: 'not found' });
        const found = findExamPhoto(segs[0], segs[1]);
        if (!found) return send(res, 404, { ok: false, error: '照片不存在' });
        try {
          const buf = fs.readFileSync(found.file);
          return send(res, 200, buf, MIME[found.ext] || 'application/octet-stream');
        } catch {
          return send(res, 404, { ok: false, error: '照片不存在' });
        }
      }

      if (pathname === '/api/ai-analysis' && req.method === 'GET') {
        return send(res, 200, { ok: true, analysis: readCachedAnalysis() });
      }
      if (pathname === '/api/ai-analysis' && req.method === 'POST') {
        const body = await readBody(req);
        if (body.useDemo) {
          if (!body.data) return send(res, 400, { ok: false, error: '缺少演示数据' });
          const result = await analyzeQuant(body.data, { noCache: true });
          return send(res, 200, { ok: true, analysis: { ...result, isDemo: true } });
        }
        const ledger = readLedger();
        if (!ledger.ok) {
          return send(res, 404, { ok: false, error: '还没有真实账本数据。请先点「立即同步」跑出一版真实账本，或点「演示数据试算」体验效果。' });
        }
        const result = await analyzeQuant(ledger.data);
        return send(res, 200, { ok: true, analysis: result });
      }
      if (pathname === '/api/ai-context' && req.method === 'GET') {
        const ledger = readLedger();
        if (!ledger.ok) return send(res, 200, { ok: true, empty: true, summary: null, text: '', reason: ledger.error });
        const ctx = buildQuantContext(ledger.data);
        return send(res, 200, { ok: true, empty: false, summary: ctx.summary, text: ctx.text });
      }

      // 对话助手：每轮带最新量化快照，流式返回（SSE）
      if (pathname === '/api/chat' && req.method === 'POST') {
        const body = await readBody(req);
        const message = String(body.message || '').trim();
        if (!message) return send(res, 400, { ok: false, error: '问题不能为空' });
        if (message.length > 2000) return send(res, 400, { ok: false, error: '问题太长（最多 2000 字）' });
        const history = Array.isArray(body.history)
          ? body.history
              .filter((m) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
              .slice(-12)
              .map((m) => ({ role: m.role, content: m.content.slice(0, 4000) }))
          : [];
        // 演示数据模式：不读真实账本、不落盘；真实模式：始终读最新 ledger.json
        let ledger;
        let isDemo = false;
        if (body.useDemo && body.demoData && typeof body.demoData === 'object') {
          ledger = body.demoData;
          isDemo = true;
        } else {
          const loaded = readLedger();
          if (!loaded.ok) {
            return send(res, 404, { ok: false, error: '还没有真实账本数据。请先点「立即同步」跑出一版，或切到「演示数据试算」。' });
          }
          ledger = loaded.data;
        }
        const cfg = chatConfig({ model: typeof body.model === 'string' ? body.model : '' });
        if (cfg.error) return send(res, 400, { ok: false, error: cfg.error, needsSettings: true });

        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache, no-transform',
          'X-Accel-Buffering': 'no',
          'Connection': 'keep-alive',
          'X-Content-Type-Options': 'nosniff',
          'Content-Security-Policy': CSP,
        });
        res.flushHeaders?.();
        const controller = new AbortController();
        const onAborted = () => controller.abort();
        req.on('close', onAborted);
        try {
          const result = await chatStream({
            message,
            history,
            ledger,
            override: { model: cfg.model },
            signal: controller.signal,
            onChunk: (c) => {
              if (!res.writableEnded) {
                try { sendSse(res, c); } catch { /* 客户端已断开 */ }
              }
            },
          });
          if (!res.writableEnded) {
            sendSse(res, { type: 'end', ok: result.ok, error: result.error || null, isDemo });
            res.end();
          }
        } finally {
          req.removeListener('close', onAborted);
        }
        return;
      }

      // 对话助手「查看模型读到的数据」：返回与 /api/chat 完全一致的量化快照
      if (pathname === '/api/chat-context' && req.method === 'POST') {
        const body = await readBody(req).catch(() => ({}));
        let ledger;
        if (body.useDemo && body.demoData && typeof body.demoData === 'object') {
          ledger = body.demoData;
        } else {
          const loaded = readLedger();
          if (!loaded.ok) return send(res, 200, { ok: true, empty: true, summary: null, text: '', reason: loaded.error });
          ledger = loaded.data;
        }
        const ctx = buildChatContext(ledger);
        return send(res, 200, { ok: true, empty: false, summary: ctx.summary, text: ctx.text });
      }

      if (pathname === '/api/sync/status' && req.method === 'GET') {
        return send(res, 200, { ok: true, sync: getSyncStatus() });
      }
      if (pathname === '/api/sync' && req.method === 'POST') {
        const body = await readBody(req).catch(() => ({}));
        if (getSyncStatus().running) {
          return send(res, 200, { ok: true, alreadyRunning: true, sync: getSyncStatus() });
        }
        runSync({ trigger: 'manual', withAi: typeof body?.withAi === 'boolean' ? body.withAi : undefined }).catch(() => {});
        return send(res, 200, { ok: true, started: true, sync: getSyncStatus() });
      }

      if (req.method === 'GET' || req.method === 'HEAD') return serveStatic(res, pathname, req);
      return send(res, 404, { ok: false, error: 'not found' });
    } catch (err) {
      return send(res, 400, { ok: false, error: err?.message || String(err) });
    }
  });

  server.on('close', () => stopAutoSyncLoop());
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => resolve(server));
  });
}
