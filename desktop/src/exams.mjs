// 考试记录与量化分析（独立模块，不写数据库）：
//   <账房数据>/exams/<id>/exam.json  每次考试一份记录（科目、时间、得分、满分、排名、错题与失分点、备注）
//   <账房数据>/exams/<id>/photos/    这次考试的试卷照片（客户端自动建文件夹，随记录保存）
// 这里只做纯数据与纯函数分析，所有数字先算好再给前端 / 大模型（数字归代码，解释归模型）。
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { getExamsDir } from './settings.mjs';

export class ExamError extends Error {}

export const EXAM_SUBJECTS = [
  { key: 'math', name: '数学', fullScore: 150 },
  { key: 'physics', name: '物理', fullScore: 100 },
  { key: 'chemistry', name: '化学', fullScore: 100 },
  { key: 'biology', name: '生物', fullScore: 100 },
  { key: 'english', name: '英语', fullScore: 150 },
  { key: 'chinese', name: '语文', fullScore: 150 },
  { key: 'politics', name: '政治', fullScore: 100 },
  { key: 'history', name: '历史', fullScore: 100 },
  { key: 'geography', name: '地理', fullScore: 100 },
  { key: 'science', name: '理综', fullScore: 300 },
  { key: 'other', name: '其他', fullScore: 100 },
];

export const EXAM_CAUSES = [
  { key: 'concept', label: '概念不懂' },
  { key: 'method', label: '方法不会' },
  { key: 'calc', label: '计算失误' },
  { key: 'reading', label: '审题漏条件' },
  { key: 'memory', label: '记忆混淆' },
  { key: 'unknown', label: '未判定' },
];

const CAUSE_LABEL = Object.fromEntries(EXAM_CAUSES.map((c) => [c.key, c.label]));
const SUBJECT_BY_KEY = Object.fromEntries(EXAM_SUBJECTS.map((s) => [s.key, s]));
const SUBJECT_BY_NAME = Object.fromEntries(EXAM_SUBJECTS.map((s) => [s.name, s]));

const ID_RE = /^ex-[a-z0-9][a-z0-9-]{3,40}$/;
const PHOTO_REL_RE = /^photos\/[A-Za-z0-9][A-Za-z0-9._-]{0,90}\.(jpg|jpeg|png|webp|bmp|heic|heif)$/i;
const PHOTO_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,90}\.(jpg|jpeg|png|webp|bmp|heic|heif)$/i;
const IMAGE_MIME_EXT = {
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'image/bmp': '.bmp',
  'image/heic': '.heic',
  'image/heif': '.heif',
};
const IMAGE_EXTS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.bmp', '.heic', '.heif']);
const MAX_PHOTO_BYTES = 12 * 1024 * 1024;
const MAX_PHOTOS = 12;

function nowIso(now = new Date()) {
  return new Date(now).toISOString();
}

function pad2(n) {
  return String(n).padStart(2, '0');
}

function round(value, digits = 2) {
  const p = 10 ** digits;
  return Math.round((Number(value) || 0) * p) / p;
}

function pctOf(rate) {
  return rate === null || rate === undefined ? null : round(Number(rate) * 100, 1);
}

function text(value, max) {
  return String(value === null || value === undefined ? '' : value).trim().slice(0, max);
}

function toNumber(value) {
  if (value === '' || value === null || value === undefined) return NaN;
  return Number(value);
}

// ---------------------------------------------------------------- 基础校验

export function normalizeSubject(raw) {
  const s = text(raw, 20);
  if (SUBJECT_BY_KEY[s]) return SUBJECT_BY_KEY[s];
  if (SUBJECT_BY_NAME[s]) return SUBJECT_BY_NAME[s];
  return SUBJECT_BY_KEY.other;
}

export function normalizeCause(raw) {
  const s = text(raw, 20);
  return CAUSE_LABEL[s] ? s : 'unknown';
}

function validDay(date) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!m) return false;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (y < 2000 || y > 2100 || mo < 1 || mo > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
}

function validMonth(date) {
  const m = /^(\d{4})-(\d{2})$/.exec(date);
  if (!m) return false;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  return y >= 2000 && y <= 2100 && mo >= 1 && mo <= 12;
}

/** 规范化考试时间：日（YYYY-MM-DD）/ 月（YYYY-MM）/ 不填（''）；记不清就留空，趋势用录入时间兜底排序 */
export function normalizeExamDate(rawDate, rawPrecision) {
  let date = text(rawDate, 20);
  let precision = text(rawPrecision, 10).toLowerCase();
  if (!date) return { date: '', datePrecision: 'none' };
  if (!precision) precision = date.length === 7 ? 'month' : 'day';
  if (precision === 'none') return { date: '', datePrecision: 'none' };
  if (precision === 'month') {
    const m = /^(\d{4})-(\d{1,2})$/.exec(date);
    const normalized = m ? `${m[1]}-${pad2(Number(m[2]))}` : date;
    if (!validMonth(normalized)) throw new ExamError('考试月份格式不对，应为 YYYY-MM（如 2026-10）');
    return { date: normalized, datePrecision: 'month' };
  }
  if (precision === 'day') {
    const m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(date);
    const normalized = m ? `${m[1]}-${pad2(Number(m[2]))}-${pad2(Number(m[3]))}` : date;
    if (!validDay(normalized)) throw new ExamError('考试日期格式不对，应为 YYYY-MM-DD（如 2026-10-12）');
    return { date: normalized, datePrecision: 'day' };
  }
  throw new ExamError('考试时间精度只能是 day / month / none');
}

function normalizeWrongQuestions(rawList, subject) {
  const list = Array.isArray(rawList) ? rawList.slice(0, 60) : [];
  const out = [];
  for (const raw of list) {
    if (!raw || typeof raw !== 'object') continue;
    const tag = text(raw.tag, 80);
    const note = text(raw.note, 300);
    const lostRaw = toNumber(raw.lost);
    const lost = Number.isFinite(lostRaw) && lostRaw > 0 ? round(Math.min(lostRaw, 1000), 1) : 0;
    if (!tag && !note && !lost) continue; // 整行空白忽略
    if (!tag) throw new ExamError('每道错题都要填「知识点 / 题号」');
    const cause = normalizeCause(raw.cause);
    out.push({
      id: text(raw.id, 30) || `wq-${crypto.randomBytes(4).toString('hex')}`,
      tag,
      cause,
      lost,
      note,
      subjectKey: subject.key,
      subject: subject.name,
    });
  }
  return out;
}

export function normalizeExamInput(raw = {}, existing = null, now = new Date()) {
  if (!raw || typeof raw !== 'object') throw new ExamError('缺少考试数据');
  const subject = normalizeSubject(raw.subject !== undefined ? raw.subject : existing?.subjectKey || existing?.subject);
  const { date, datePrecision } = normalizeExamDate(
    raw.date !== undefined ? raw.date : existing?.date,
    raw.datePrecision !== undefined ? raw.datePrecision : existing?.datePrecision
  );

  const fullRaw = raw.fullScore !== undefined ? raw.fullScore : existing?.fullScore;
  const fullScore = toNumber(fullRaw);
  if (!Number.isFinite(fullScore) || fullScore <= 0 || fullScore > 1000) throw new ExamError('满分应是 0～1000 之间的数字');
  const score = toNumber(raw.score !== undefined ? raw.score : existing?.score);
  if (!Number.isFinite(score) || score < 0) throw new ExamError('得分应是不小于 0 的数字');
  if (score > fullScore + 0.001) throw new ExamError(`得分（${score}）不能超过满分（${fullScore}）`);

  let rank = null;
  const rankRaw = raw.rank !== undefined ? raw.rank : existing?.rank;
  if (rankRaw !== '' && rankRaw !== null && rankRaw !== undefined) {
    const n = toNumber(rankRaw);
    if (!Number.isFinite(n) || n < 1 || n > 100000) throw new ExamError('班级排名应是正整数（不填也可以）');
    rank = Math.round(n);
  }

  const title = text(raw.title !== undefined ? raw.title : existing?.title, 60) || `${subject.name}考试`;
  const note = text(raw.note !== undefined ? raw.note : existing?.note, 1000);
  const wrongQuestions = normalizeWrongQuestions(
    raw.wrongQuestions !== undefined ? raw.wrongQuestions : existing?.wrongQuestions,
    subject
  );

  // 保留的旧照片：只接受本模块的 photos/<安全文件名> 形式
  const keptRaw = raw.photos !== undefined ? raw.photos : existing?.photos || [];
  const photos = Array.from(new Set(
    (Array.isArray(keptRaw) ? keptRaw : [])
      .map((p) => text(p, 120))
      .filter((p) => PHOTO_REL_RE.test(p))
  ));

  const createdAt = existing?.createdAt || nowIso(now);
  return {
    schema: 'zhangfang-exam',
    version: 1,
    id: existing?.id || null,
    title,
    subjectKey: subject.key,
    subject: subject.name,
    date,
    datePrecision,
    score: round(score, 1),
    fullScore: round(fullScore, 1),
    rank,
    wrongQuestions: wrongQuestions.map((q) => ({ ...q, subjectKey: subject.key, subject: subject.name })),
    note,
    photos,
    createdAt,
    updatedAt: nowIso(now),
  };
}

// ---------------------------------------------------------------- 存储

function atomicWriteJson(file, obj) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 2) + '\n', 'utf8');
  fs.renameSync(tmp, file);
}

function examDirOf(examsDir, id) {
  if (!ID_RE.test(String(id || ''))) throw new ExamError('考试编号不合法');
  return path.join(examsDir, id);
}

function sortKeyOf(exam) {
  if (exam.datePrecision === 'day' && validDay(exam.date)) return exam.date;
  if (exam.datePrecision === 'month' && validMonth(exam.date)) return `${exam.date}-01`;
  const created = String(exam.createdAt || '').slice(0, 10);
  return validDay(created) ? created : '0000-00-00';
}

function normalizeStoredExam(raw, dirName) {
  if (!raw || typeof raw !== 'object' || !ID_RE.test(String(raw.id || dirName || ''))) return null;
  try {
    const base = normalizeExamInput(raw, { ...raw, id: raw.id || dirName }, new Date(raw.updatedAt || raw.createdAt || Date.now()));
    base.id = raw.id || dirName;
    base.createdAt = raw.createdAt || base.createdAt;
    base.updatedAt = raw.updatedAt || base.updatedAt;
    base.photos = (Array.isArray(raw.photos) ? raw.photos : []).filter((p) => PHOTO_REL_RE.test(String(p)));
    base.wrongQuestions = (Array.isArray(base.wrongQuestions) ? base.wrongQuestions : []).map((q) => ({
      ...q,
      subjectKey: base.subjectKey,
      subject: base.subject,
    }));
    return base;
  } catch {
    return null;
  }
}

/** 读取全部考试（按时间从早到晚；日期不详用录入时间兜底排序） */
export function readExams(examsDir = getExamsDir()) {
  let dirs = [];
  try {
    dirs = fs.readdirSync(examsDir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
  } catch {
    return { exams: [], skipped: 0, dir: examsDir };
  }
  const exams = [];
  let skipped = 0;
  for (const dirName of dirs) {
    if (!ID_RE.test(dirName)) continue;
    const file = path.join(examsDir, dirName, 'exam.json');
    let parsed = null;
    try {
      parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch {
      continue;
    }
    const exam = normalizeStoredExam(parsed, dirName);
    if (!exam) {
      skipped++;
      continue;
    }
    exam.id = dirName;
    exams.push(exam);
  }
  exams.sort((a, b) => sortKeyOf(a).localeCompare(sortKeyOf(b)) || String(a.createdAt).localeCompare(String(b.createdAt)) || a.id.localeCompare(b.id));
  return { exams, skipped, dir: examsDir };
}

/** 解一张前端传来的考试照片（dataUrl 或 base64），返回 { ext, buffer } */
export function decodeExamPhoto(input) {
  if (!input || typeof input !== 'object') throw new ExamError('照片数据不合法');
  let mime = '';
  let b64 = '';
  const dataUrl = typeof input.dataUrl === 'string' ? input.dataUrl : '';
  if (dataUrl) {
    const m = /^data:([^;,]+)?;base64,([\s\S]+)$/i.exec(dataUrl.trim());
    if (!m) throw new ExamError('照片数据格式不正确（需要 data:image/...;base64,...）');
    mime = String(m[1] || '').toLowerCase();
    b64 = m[2];
  } else if (typeof input.base64 === 'string' && input.base64.trim()) {
    mime = String(input.mime || '').toLowerCase();
    b64 = input.base64.trim();
  } else {
    throw new ExamError('缺少照片数据');
  }
  b64 = b64.replace(/\s+/g, '');
  if (!b64 || !/^[A-Za-z0-9+/]+={0,2}$/.test(b64)) throw new ExamError('照片 base64 数据不合法');
  const nameExt = path.extname(String(input.filename || '')).toLowerCase();
  let ext = IMAGE_MIME_EXT[mime] || '';
  if (!ext && nameExt && IMAGE_EXTS.has(nameExt) && (!mime || mime === 'application/octet-stream')) ext = nameExt === '.jpeg' ? '.jpg' : nameExt;
  if (!ext) throw new ExamError('不支持的图片类型（仅支持 JPG / PNG / WebP / BMP / HEIC）');
  const buffer = Buffer.from(b64, 'base64');
  if (!buffer.length) throw new ExamError('照片内容为空');
  if (buffer.length > MAX_PHOTO_BYTES) throw new ExamError('单张照片太大（压缩后请控制在 12MB 以内）');
  return { ext, buffer };
}

/**
 * 新建或更新一次考试。返回保存后的完整考试记录。
 * raw.id 有且存在 → 更新；否则新建（自动生成 ex-日期-随机 编号并建 exams/<id>/ 文件夹）。
 * raw.photos 是保留的旧照片；newPhotos 是新上传的照片（自动写进 exams/<id>/photos/）。
 */
export function saveExam(raw, { newPhotos = [], examsDir = getExamsDir(), now = new Date() } = {}) {
  const nowDate = new Date(now);
  fs.mkdirSync(examsDir, { recursive: true });
  let existing = null;
  const wantedId = text(raw?.id, 60);
  if (wantedId) {
    if (!ID_RE.test(wantedId)) throw new ExamError('考试编号不合法');
    const file = path.join(examsDir, wantedId, 'exam.json');
    if (fs.existsSync(file)) {
      try {
        existing = normalizeStoredExam(JSON.parse(fs.readFileSync(file, 'utf8')), wantedId);
        if (existing) existing.id = wantedId;
      } catch {
        existing = null;
      }
    }
    if (!existing) throw new ExamError('找不到要修改的考试记录');
  }

  const exam = normalizeExamInput(raw || {}, existing, nowDate);
  if (existing) exam.id = existing.id;
  if (!exam.id) {
    const day = `${nowDate.getFullYear()}${pad2(nowDate.getMonth() + 1)}${pad2(nowDate.getDate())}`;
    let id = '';
    for (let i = 0; i < 8; i++) {
      id = `ex-${day}-${crypto.randomBytes(2).toString('hex')}`;
      if (!fs.existsSync(path.join(examsDir, id))) break;
    }
    exam.id = id;
  }
  if (!ID_RE.test(exam.id)) throw new ExamError('考试编号不合法');

  const dir = path.join(examsDir, exam.id);
  const photosDir = path.join(dir, 'photos');
  const oldPhotos = existing ? existing.photos.slice() : [];

  // 保留的照片只能来自本场考试原有照片；新建考试的 exam 不接受直接塞路径
  exam.photos = existing ? exam.photos.filter((rel) => oldPhotos.includes(rel)) : [];

  const additions = Array.isArray(newPhotos) ? newPhotos : [];
  if (additions.length > 8) throw new ExamError('一次最多上传 8 张试卷照片');
  if (exam.photos.length + additions.length > MAX_PHOTOS) throw new ExamError(`每场考试最多保存 ${MAX_PHOTOS} 张照片`);

  const written = [];
  try {
    if (additions.length || exam.photos.length) fs.mkdirSync(photosDir, { recursive: true });
    additions.forEach((item, index) => {
      const { ext, buffer } = decodeExamPhoto(item);
      const stamp = `${nowDate.getFullYear()}${pad2(nowDate.getMonth() + 1)}${pad2(nowDate.getDate())}-${crypto.randomBytes(2).toString('hex')}`;
      const name = `photo-${stamp}-${index + 1}${ext}`;
      fs.writeFileSync(path.join(photosDir, name), buffer);
      written.push(`photos/${name}`);
    });
  } catch (err) {
    for (const rel of written) {
      try { fs.rmSync(path.join(dir, rel), { force: true }); } catch { /* 清理失败不覆盖原始错误 */ }
    }
    throw err;
  }
  exam.photos = [...exam.photos, ...written];

  // 保存前先清掉已被移除的旧照片文件（只动本场考试 photos/ 里符合命名规则的文件）
  if (existing) {
    const keep = new Set(exam.photos.map((p) => p.replace(/^photos\//, '')));
    for (const rel of oldPhotos) {
      const name = rel.replace(/^photos\//, '');
      if (PHOTO_NAME_RE.test(name) && !keep.has(name)) {
        try { fs.rmSync(path.join(photosDir, name), { force: true }); } catch { /* ignore */ }
      }
    }
  }

  fs.mkdirSync(dir, { recursive: true });
  atomicWriteJson(path.join(dir, 'exam.json'), exam);
  return exam;
}

export function deleteExam(id, { examsDir = getExamsDir() } = {}) {
  const examId = text(id, 60);
  const dir = examDirOf(examsDir, examId);
  if (!fs.existsSync(dir)) throw new ExamError('找不到要删除的考试记录');
  fs.rmSync(dir, { recursive: true, force: true });
  return { id: examId };
}

/** 找到某场考试的一张照片的文件路径（只允许本场考试 photos/ 目录内的安全文件名） */
export function findExamPhoto(id, filename, { examsDir = getExamsDir() } = {}) {
  const examId = text(id, 60);
  const name = text(filename, 120);
  if (!ID_RE.test(examId) || !PHOTO_NAME_RE.test(name)) return null;
  const file = path.join(examsDir, examId, 'photos', name);
  try {
    const st = fs.statSync(file);
    if (!st.isFile()) return null;
    return { file, size: st.size, ext: path.extname(name).toLowerCase() };
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------- 量化分析（纯函数）

function dateLabelOf(exam) {
  if (exam.datePrecision === 'day' && exam.date) return exam.date;
  if (exam.datePrecision === 'month' && exam.date) return `${exam.date.slice(0, 4)} 年 ${Number(exam.date.slice(5, 7))} 月（约）`;
  return '日期不详';
}

function shortDateLabelOf(exam) {
  if (exam.datePrecision === 'day' && exam.date) return exam.date.slice(5);
  if (exam.datePrecision === 'month' && exam.date) return `${exam.date}≈`;
  return '日期不详';
}

function rateOf(exam) {
  return exam.fullScore > 0 ? exam.score / exam.fullScore : 0;
}

function mean(nums) {
  const arr = nums.filter((n) => Number.isFinite(n));
  if (!arr.length) return null;
  return arr.reduce((a, b) => a + b, 0) / arr.length;
}

function deltaText(delta) {
  if (delta === null || delta === undefined) return '暂无对比';
  if (Math.abs(delta) < 2) return '基本持平';
  return delta > 0 ? `上升 ${delta} 个百分点` : `下降 ${Math.abs(delta)} 个百分点`;
}

/** 给一场考试加上展示/分析用的派生字段，并按时间从早到晚排好 */
export function decorateExams(exams) {
  return (Array.isArray(exams) ? exams : [])
    .map((e) => {
      const rate = rateOf(e);
      const lost = (e.wrongQuestions || []).reduce((sum, q) => sum + (Number(q.lost) || 0), 0);
      return {
        ...e,
        sortDate: sortKeyOf(e),
        dateLabel: dateLabelOf(e),
        shortDateLabel: shortDateLabelOf(e),
        dated: e.datePrecision === 'day' || e.datePrecision === 'month',
        rate: round(rate, 4),
        percent: pctOf(rate),
        lost: round(lost, 1),
        wrongCount: (e.wrongQuestions || []).length,
      };
    })
    .sort((a, b) => a.sortDate.localeCompare(b.sortDate) || String(a.createdAt).localeCompare(String(b.createdAt)) || a.id.localeCompare(b.id));
}

function buildLedgerIndex(ledger) {
  const tags = new Map();
  const questions = Array.isArray(ledger?.questions) ? ledger.questions : [];
  for (const q of questions) {
    const subject = String(q.subject || '');
    for (const rawTag of Array.isArray(q.tags) ? q.tags : []) {
      const key = normalizeTag(rawTag).toLowerCase();
      if (!key) continue;
      const cur = tags.get(key) || { count: 0, subjects: new Set() };
      cur.count += 1;
      cur.subjects.add(subject);
      tags.set(key, cur);
    }
  }
  return tags;
}

function normalizeTag(raw) {
  return text(raw, 80).replace(/\s+/g, ' ');
}

function scopeStats(list) {
  const rates = list.map((e) => rateOf(e));
  const latest = list.length ? list[list.length - 1] : null;
  const prev = list.length >= 2 ? list[list.length - 2] : null;
  const latestPercent = latest ? pctOf(rateOf(latest)) : null;
  const prevPercent = prev ? pctOf(rateOf(prev)) : null;
  const trendDelta = latestPercent !== null && prevPercent !== null ? round(latestPercent - prevPercent, 1) : null;

  const recent = rates.slice(-3);
  const before = rates.slice(Math.max(0, rates.length - 6), Math.max(0, rates.length - 3));
  const recentAvgPercent = recent.length ? pctOf(mean(recent)) : null;
  const beforeAvgPercent = before.length ? pctOf(mean(before)) : null;
  const momentum = recentAvgPercent !== null && beforeAvgPercent !== null ? round(recentAvgPercent - beforeAvgPercent, 1) : null;
  let peak = null;
  let low = null;
  for (const e of list) {
    if (!peak || rateOf(e) > rateOf(peak)) peak = e;
    if (!low || rateOf(e) < rateOf(low)) low = e;
  }
  return {
    count: list.length,
    avgPercent: rates.length ? pctOf(mean(rates)) : null,
    latest,
    latestPercent,
    prevPercent,
    trendDelta,
    recentAvgPercent,
    beforeAvgPercent,
    momentum,
    peak,
    low,
  };
}

function topReminders({ all, scoped, subjects, weakPoints, causes, summary, subjectFilter, now }) {
  const reminders = [];
  const add = (level, title, body) => reminders.push({ level, title, text: body });

  if (!all.length || summary.count === 0) return reminders;
  const scopeName = subjectFilter ? scoped.name : '全部科目';

  if (summary.count === 1) {
    add('info', '样本还少', '再记录 1～2 次考试，就能看出得分率趋势和反复丢分的知识点。');
  }

  // 科目对比：只在「全部科目」且有多科时提醒，避免和分科视角重复
  if (!subjectFilter && subjects.length >= 2) {
    const weakest = [...subjects].filter((s) => s.count >= 1).sort((a, b) => (a.avgPercent ?? 999) - (b.avgPercent ?? 999))[0];
    if (weakest) {
      add('warn', `最弱科目：${weakest.name}`, `${weakest.name}目前平均得分率 ${weakest.avgPercent}%（共 ${weakest.count} 次），可以优先补它反复丢分的知识点。`);
    }
  }

  const declining = subjects.filter((s) => s.count >= 2 && s.momentum !== null && s.momentum <= -2).sort((a, b) => a.momentum - b.momentum)[0];
  if (declining) {
    add('warn', `${declining.name}近期下滑`, `${declining.name}最近几次得分率较之前下降 ${Math.abs(declining.momentum)} 个百分点，先稳住基础题和中档题，别急着刷整套难题。`);
  } else if (summary.trendDelta !== null && summary.trendDelta <= -2) {
    add('warn', `${scopeName}最近一次下滑`, `最近一次得分率 ${summary.latestPercent}%，比上一次低 ${Math.abs(summary.trendDelta)} 个百分点；把这次丢分的知识点先补掉。`);
  } else {
    const improving = subjects.filter((s) => s.count >= 2 && s.momentum !== null && s.momentum >= 2).sort((a, b) => b.momentum - a.momentum)[0];
    if (improving) add('good', `${improving.name}在进步`, `${improving.name}最近几次得分率较之前上升 ${improving.momentum} 个百分点，保持这个节奏。`);
  }

  const topWeak = weakPoints[0];
  if (topWeak && (topWeak.examCount >= 2 || topWeak.times >= 2)) {
    add('warn', `反复丢分：${topWeak.tag}`, `「${topWeak.tag}」在 ${topWeak.examCount} 次考试里出现 ${topWeak.times} 次，累计丢 ${topWeak.totalLost} 分，是当前最该先复盘的知识点。`);
  }

  const topCause = causes.find((c) => c.cause !== 'unknown' && c.count > 0);
  if (topCause && topCause.sharePercent >= 35) {
    const byLost = causes.filter((c) => c.cause !== 'unknown' && c.lost > 0).sort((a, b) => b.lost - a.lost)[0];
    const actionText = {
      concept: '回到课本和例题，把定义与适用条件重新讲一遍，再做 3 道同类基础题。',
      method: '把这类题的通用步骤写成模板，做完后对照步骤逐步自查。',
      calc: '把易错计算单独抄进检查清单，考试最后留 5 分钟专查这一类。',
      reading: '读题时圈出条件、单位和问法，先写出已知再动笔。',
      memory: '把易混概念做成对照卡，隔天默写一次。',
    }[topCause.cause] || '';
    add('info', `失分主因：${topCause.label}`, `错题里「${topCause.label}」占 ${topCause.sharePercent}%（${topCause.count} 道，丢 ${topCause.lost} 分）。${actionText}`);
    if (byLost && byLost.cause !== topCause.cause && byLost.lost >= topCause.lost * 1.5) {
      add('info', `丢分大户：${byLost.label}`, `按丢分算，「${byLost.label}」丢得最多（${byLost.lost} 分，占丢分 ${byLost.lostSharePercent}%）。`);
    }
  } else if (topCause && topCause.lost > 0 && topCause.lostSharePercent >= 50) {
    add('info', `丢分集中在：${topCause.label}`, `按丢分算，「${topCause.label}」占 ${topCause.lostSharePercent}%（${topCause.lost} 分），下次考试重点盯这一类。`);
  }

  if (summary.latestPercent !== null) {
    if (summary.latestPercent < 60) add('warn', '最近一次得分率偏低', `最近一次得分率 ${summary.latestPercent}%，先把基础题和中档题拿稳，暂时放下压轴难题。`);
    else if (summary.latestPercent >= 85) add('good', '最近一次得分率很高', `最近一次得分率 ${summary.latestPercent}%，可以开始清理错题本里的残留卡点，并练少量压轴题。`);
    else add('info', '最近一次得分率', `最近一次得分率 ${summary.latestPercent}%，中档题是当前最大的提分区：把错题的同型题各做 2 道比盲目刷卷更划算。`);
  }

  const ledgerWeak = weakPoints.filter((w) => w.inLedger).slice(0, 2);
  if (ledgerWeak.length) {
    add('info', '账本里也有同类错题', ledgerWeak.map((w) => `「${w.tag}」在错题账本里有 ${w.ledgerCount} 道同类题`).join('；') + '，可以回看对应错题和卡点。');
  }

  // 距上次考试太久：只对日期明确且最近一次有日期的考试提醒
  const dated = all.filter((e) => e.datePrecision === 'day' && e.date).sort((a, b) => a.date.localeCompare(b.date));
  if (dated.length) {
    const last = dated[dated.length - 1];
    const days = Math.floor((new Date(now).getTime() - new Date(`${last.date}T00:00:00Z`).getTime()) / 86400000);
    if (days > 21 && days < 3650) {
      add('info', '距上次已有一段时间', `距上次记录的${subjectFilter ? scoped.name : ''}考试（${last.date}）已 ${days} 天，可以找一份限时小测或重做一遍错题保持手感。`);
    }
  }

  if (reminders.length === 0) add('info', '先记录失分点', '把每次考试错的题按知识点记下来（哪怕只写关键词），这里就会自动找出反复丢分的地方。');

  const order = { warn: 0, info: 1, good: 2 };
  reminders.sort((a, b) => order[a.level] - order[b.level]);
  return reminders.slice(0, 6);
}

/**
 * 纯函数：输入全部考试与可选的错题账本，输出量化分析。
 * opts.subject 为空表示全部科目，也可以是科目 key 或中文名；opts.now 便于测试固定时间。
 */
export function buildExamAnalysis(rawExams, opts = {}) {
  const now = opts.now ? new Date(opts.now) : new Date();
  const all = decorateExams(rawExams);
  const subjectRaw = text(opts.subject, 20);
  const subject = subjectRaw ? normalizeSubject(subjectRaw) : null;
  const subjectFilter = subjectRaw && (subject.key !== 'other' || subjectRaw === 'other' || subjectRaw === '其他') ? subject : null;

  const scopedExams = subjectFilter ? all.filter((e) => e.subjectKey === subjectFilter.key) : all;
  const summaryCore = scopeStats(scopedExams);

  // 各科统计始终基于全部考试
  const subjectKeys = [...new Set(all.map((e) => e.subjectKey))];
  const subjects = subjectKeys.map((key) => {
    const list = all.filter((e) => e.subjectKey === key);
    const s = scopeStats(list);
    return {
      key,
      name: SUBJECT_BY_KEY[key]?.name || list[0]?.subject || key,
      count: s.count,
      avgPercent: s.avgPercent,
      latestPercent: s.latestPercent,
      trendDelta: s.trendDelta,
      momentum: s.momentum,
      lastDateLabel: list.length ? list[list.length - 1].dateLabel : '—',
      lastPercent: s.latestPercent,
    };
  }).sort((a, b) => (a.avgPercent ?? 999) - (b.avgPercent ?? 999));

  const trend = scopedExams.map((e) => ({
    id: e.id,
    title: e.title,
    subject: e.subject,
    subjectKey: e.subjectKey,
    date: e.date,
    datePrecision: e.datePrecision,
    dateLabel: e.dateLabel,
    shortDateLabel: e.shortDateLabel,
    dated: e.dated,
    score: e.score,
    fullScore: e.fullScore,
    rate: e.rate,
    percent: e.percent,
    rank: e.rank,
    wrongCount: e.wrongCount,
    lost: e.lost,
  }));

  const ledgerTags = buildLedgerIndex(opts.ledger);
  const weakMap = new Map();
  for (const exam of scopedExams) {
    for (const q of exam.wrongQuestions || []) {
      const tag = normalizeTag(q.tag);
      if (!tag) continue;
      const key = `${exam.subjectKey}|${tag.toLowerCase()}`;
      const cur = weakMap.get(key) || {
        tag,
        subject: exam.subject,
        subjectKey: exam.subjectKey,
        times: 0,
        examIds: new Set(),
        totalLost: 0,
        lastSort: '',
        lastDateLabel: '',
      };
      cur.times += 1;
      cur.examIds.add(exam.id);
      cur.totalLost = round(cur.totalLost + (Number(q.lost) || 0), 1);
      if (exam.sortDate >= cur.lastSort) {
        cur.lastSort = exam.sortDate;
        cur.lastDateLabel = exam.dateLabel;
      }
      weakMap.set(key, cur);
    }
  }
  const weakPoints = [...weakMap.values()].map((w) => {
    const ledgerInfo = ledgerTags.get(w.tag.toLowerCase());
    const ledgerCount = ledgerInfo && (!subjectFilter || [...ledgerInfo.subjects].some((s) => normalizeSubject(s).key === w.subjectKey)) ? ledgerInfo.count : 0;
    const daysSince = w.lastSort && w.lastSort > '0000-00-00'
      ? Math.floor((now.getTime() - new Date(`${w.lastSort}T00:00:00Z`).getTime()) / 86400000)
      : null;
    const recent = daysSince !== null && daysSince >= 0 && daysSince <= 30;
    const weight = round(w.times * 4 + w.totalLost + w.examIds.size * 2 + (recent ? 1 : 0), 2);
    return {
      tag: w.tag,
      subject: w.subject,
      subjectKey: w.subjectKey,
      times: w.times,
      examCount: w.examIds.size,
      totalLost: w.totalLost,
      weight,
      lastDateLabel: w.lastDateLabel || '—',
      inLedger: ledgerCount > 0,
      ledgerCount,
      recent,
    };
  }).sort((a, b) => b.weight - a.weight || b.times - a.times || a.tag.localeCompare(b.tag));

  const causeMap = new Map();
  let totalLostAll = 0;
  let wrongCountAll = 0;
  for (const exam of scopedExams) {
    for (const q of exam.wrongQuestions || []) {
      const cause = normalizeCause(q.cause);
      const lost = Number(q.lost) || 0;
      totalLostAll = round(totalLostAll + lost, 1);
      wrongCountAll += 1;
      const cur = causeMap.get(cause) || { cause, label: CAUSE_LABEL[cause] || cause, count: 0, lost: 0 };
      cur.count += 1;
      cur.lost = round(cur.lost + lost, 1);
      causeMap.set(cause, cur);
    }
  }
  const causes = [...causeMap.values()].map((c) => ({
    ...c,
    sharePercent: wrongCountAll ? round((c.count / wrongCountAll) * 100, 1) : 0,
    lostSharePercent: totalLostAll ? round((c.lost / totalLostAll) * 100, 1) : 0,
  })).sort((a, b) => b.lost - a.lost || b.count - a.count || a.cause.localeCompare(b.cause));

  const summary = {
    subject: subjectFilter ? subjectFilter.key : 'all',
    subjectName: subjectFilter ? subjectFilter.name : '全部科目',
    count: summaryCore.count,
    avgPercent: summaryCore.avgPercent,
    latestPercent: summaryCore.latestPercent,
    latestExamId: summaryCore.latest?.id || null,
    latestTitle: summaryCore.latest?.title || null,
    prevPercent: summaryCore.prevPercent,
    trendDelta: summaryCore.trendDelta,
    trendText: deltaText(summaryCore.trendDelta),
    recentAvgPercent: summaryCore.recentAvgPercent,
    beforeAvgPercent: summaryCore.beforeAvgPercent,
    momentum: summaryCore.momentum,
    momentumText: deltaText(summaryCore.momentum),
    bestPercent: summaryCore.peak ? pctOf(rateOf(summaryCore.peak)) : null,
    bestTitle: summaryCore.peak?.title || null,
    worstPercent: summaryCore.low ? pctOf(rateOf(summaryCore.low)) : null,
    worstTitle: summaryCore.low?.title || null,
    wrongCount: wrongCountAll,
    totalLost: round(totalLostAll, 1),
    subjectCount: subjectKeys.length,
  };

  const reminders = topReminders({
    all,
    scoped: subjectFilter || { name: '全部科目' },
    subjects,
    weakPoints,
    causes,
    summary,
    subjectFilter,
    now,
  });

  return {
    generatedAt: nowIso(now),
    subject: summary.subject,
    subjectName: summary.subjectName,
    summary,
    trend,
    subjects,
    weakPoints: weakPoints.slice(0, 12),
    causes,
    reminders,
  };
}

/** 把量化分析压成给大模型 / 「查看模型读到的数据」的纯文本快照（不含任何密钥） */
export function buildExamContext(analysis, maxChars = 6000) {
  const a = analysis;
  const lines = [];
  lines.push(`【考试范围】${a.subjectName}；共 ${a.summary.count} 次考试记录`);
  lines.push(
    `【总体】平均得分率 ${a.summary.avgPercent ?? '—'}%；最近一次 ${a.summary.latestPercent ?? '—'}%` +
    `（${a.summary.latestTitle || '暂无'}）；较上次 ${a.summary.trendDelta === null ? '暂无对比' : (a.summary.trendDelta > 0 ? '+' : '') + a.summary.trendDelta + ' 个百分点（' + a.summary.trendText + '）'}` +
    `；近几次平均 ${a.summary.recentAvgPercent ?? '—'}%，之前平均 ${a.summary.beforeAvgPercent ?? '—'}%` +
    `（${a.summary.momentumText}）；最高 ${a.summary.bestPercent ?? '—'}%（${a.summary.bestTitle || '—'}），最低 ${a.summary.worstPercent ?? '—'}%（${a.summary.worstTitle || '—'}）；` +
    `错题 ${a.summary.wrongCount} 道，累计丢 ${a.summary.totalLost} 分`
  );
  lines.push('');
  lines.push('【逐次考试（按时间从早到晚；日期不详用录入日期排序）】');
  if (!a.trend.length) lines.push('- 暂无');
  for (const e of a.trend) {
    lines.push(
      `- ${e.dateLabel}｜${e.subject}｜${e.title}｜${e.score}/${e.fullScore}（${e.percent}%）` +
      (e.rank ? `｜班级排名 ${e.rank}` : '') +
      `｜错题 ${e.wrongCount} 道，丢 ${e.lost} 分`
    );
  }
  lines.push('');
  lines.push('【各科平均得分率（全部考试）】');
  if (!a.subjects.length) lines.push('- 暂无');
  for (const s of a.subjects) {
    lines.push(`- ${s.name}：${s.count} 次，平均 ${s.avgPercent ?? '—'}%，最近 ${s.latestPercent ?? '—'}%，趋势 ${s.trendDelta === null ? '暂无对比' : (s.trendDelta > 0 ? '+' : '') + s.trendDelta + ' 个百分点'}，最近日期 ${s.lastDateLabel}`);
  }
  lines.push('');
  lines.push('【反复丢分的知识点（按 出现次数×4 + 累计丢分 + 出现考试数×2 + 近30天加权 排序）】');
  if (!a.weakPoints.length) lines.push('- 暂无（没有录入错题失分点）');
  for (const w of a.weakPoints) {
    lines.push(
      `- ${w.subject}·${w.tag}：出现 ${w.times} 次（${w.examCount} 次考试），累计丢 ${w.totalLost} 分，权重 ${w.weight}，最近 ${w.lastDateLabel}` +
      (w.inLedger ? `，错题账本里有 ${w.ledgerCount} 道同类题` : '')
    );
  }
  lines.push('');
  lines.push('【错因结构（按丢分排序）】');
  if (!a.causes.length) lines.push('- 暂无');
  for (const c of a.causes) lines.push(`- ${c.label}：${c.count} 道（占错题 ${c.sharePercent}%），丢 ${c.lost} 分（占丢分 ${c.lostSharePercent}%）`);
  lines.push('');
  lines.push('【程序给出的提醒】');
  for (const r of a.reminders) lines.push(`- [${r.level}] ${r.title}：${r.text}`);
  let full = lines.join('\n');
  if (full.length > maxChars) full = full.slice(0, maxChars) + '\n（上下文已按长度上限截断）';
  return {
    text: full,
    summary: {
      subject: a.subject,
      subjectName: a.subjectName,
      count: a.summary.count,
      avgPercent: a.summary.avgPercent,
      latestPercent: a.summary.latestPercent,
      trendDelta: a.summary.trendDelta,
      weakPointCount: a.weakPoints.length,
      reminderCount: a.reminders.length,
    },
  };
}

/** 读取 + 分析（给 HTTP 接口直接调用） */
export function examsSnapshot({ subject = '', ledger = null, now = new Date(), examsDir = getExamsDir() } = {}) {
  const { exams, skipped, dir } = readExams(examsDir);
  const analysis = buildExamAnalysis(exams, { subject, ledger, now });
  const list = decorateExams(exams)
    .slice()
    .reverse()
    .map((e) => ({
      id: e.id,
      title: e.title,
      subject: e.subject,
      subjectKey: e.subjectKey,
      date: e.date,
      datePrecision: e.datePrecision,
      dateLabel: e.dateLabel,
      score: e.score,
      fullScore: e.fullScore,
      percent: e.percent,
      rank: e.rank,
      wrongCount: e.wrongCount,
      lost: e.lost,
      photos: e.photos,
      wrongQuestions: e.wrongQuestions,
      note: e.note,
      createdAt: e.createdAt,
      updatedAt: e.updatedAt,
    }));
  return { exams: list, allCount: exams.length, skipped, dir, analysis };
}
