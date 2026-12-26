// 大模型配置、模型列表、连接测试与「量化数据 → AI 解读」（思路参考 data-ledger src/llm.mjs）
// 分界线：所有计数、比例、P/F/W/I、均值都由程序先算好；模型只负责把量化结果翻译成人话和建议，不做算术。
import fs from 'node:fs';
import path from 'node:path';
import { normalizeBaseUrl, validateBaseUrl, getAnalysisPath, getExamAnalysisPath, loadSettings, getSecret } from './settings.mjs';
import { buildExamContext } from './exams.mjs';

// 这里列出的都是「能看图片」的多模态模型：照片识图、五类判因、AI 量化分析都共用同一套配置。
export const PROFILES = [
  {
    id: 'zhipu',
    name: '智谱 GLM（推荐，支持看图）',
    baseURL: 'https://open.bigmodel.cn/api/paas/v4',
    models: ['glm-4.5v', 'glm-4.1v-thinking-flash', 'glm-4v-flash'],
    note: 'GLM-4V 系列支持图片识别，识图、判因与 AI 分析一套搞定。',
    noKey: false,
  },
  {
    id: 'qwen',
    name: '通义千问视觉（阿里云百炼）',
    baseURL: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    models: ['qwen-vl-max', 'qwen-vl-plus', 'qwen3-vl-plus'],
    note: '选带 vl 的视觉模型才能识别照片；纯文本模型无法识图。',
    noKey: false,
  },
  {
    id: 'doubao',
    name: '豆包视觉（火山方舟）',
    baseURL: 'https://ark.cn-beijing.volces.com/api/v3',
    models: [],
    note: '方舟视觉模型 ID 是接入点 ID（ep-xxx），粘贴支持图片理解的接入点 ID 即可。',
    noKey: false,
  },
  {
    id: 'kimi',
    name: 'Kimi 视觉（月之暗面）',
    baseURL: 'https://api.moonshot.cn/v1',
    models: ['moonshot-v1-32k-vision-preview', 'kimi-k2.5'],
    note: '选带 vision 的模型才能识别照片。',
    noKey: false,
  },
  {
    id: 'custom',
    name: '自定义中转站（OpenAI 兼容视觉模型）',
    baseURL: '',
    models: [],
    note: '填中转站接口地址（一般到 /v1），模型名必须支持图片输入；可点 ↻ 从接口拉列表。',
    noKey: false,
  },
  {
    id: 'ollama',
    name: '本地 Ollama 视觉模型（免密钥）',
    baseURL: 'http://127.0.0.1:11434/v1',
    models: ['qwen2.5vl:7b', 'llava:7b'],
    note: '只跑本机不出网、免 Key；需先 ollama pull 一个视觉模型，模型名以本机 ollama list 为准。',
    noKey: true,
  },
];

export function getProfile(id) {
  return PROFILES.find((p) => p.id === id) || PROFILES[0];
}

function apiHeaders(apiKey) {
  const h = { 'Content-Type': 'application/json' };
  if (apiKey) h.Authorization = `Bearer ${apiKey}`;
  return h;
}

async function fetchJson(url, options = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs || 30000);
  try {
    const res = await fetch(url, {
      method: options.method || 'GET',
      headers: options.headers || {},
      body: options.body ? JSON.stringify(options.body) : undefined,
      signal: controller.signal,
      redirect: 'manual', // 不跟随 302，防止把 Authorization 带到别的域名
    });
    const text = await res.text();
    let json = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      /* 非 JSON 在下方报错里返回截断原文 */
    }
    return { status: res.status, ok: res.ok, json, text };
  } catch (err) {
    const msg = err?.name === 'AbortError' ? '请求超时（模型接口没在限定时间内响应）' : `网络连接失败：${err.message}`;
    return { ok: false, status: 0, networkError: msg };
  } finally {
    clearTimeout(timer);
  }
}

export async function listModels(override = {}) {
  const settings = loadSettings();
  const providerId = override.provider || settings.llm?.provider || 'deepseek';
  const profile = getProfile(providerId);
  const fallback = Array.isArray(override.presetModels) && override.presetModels.length ? override.presetModels : profile.models;
  const rawBase = override.baseURL !== undefined ? override.baseURL : settings.llm?.baseURL || profile.baseURL;
  if (!String(rawBase || '').trim()) return { ok: true, models: fallback, source: 'preset' };
  const checked = validateBaseUrl(rawBase);
  if (!checked.ok) return { ok: false, models: fallback, source: 'preset', error: checked.error };
  const base = normalizeBaseUrl(checked.url);
  const apiKey = override.apiKey !== undefined ? override.apiKey : getSecret('llmApiKey');
  const r = await fetchJson(`${base}/models`, { headers: apiHeaders(apiKey), timeoutMs: 15000 });
  if (r.networkError) return { ok: false, models: fallback, source: 'preset', error: r.networkError };
  if (r.status >= 300 && r.status < 400) return { ok: false, models: fallback, source: 'preset', error: `接口返回跳转（HTTP ${r.status}），请填最终接口地址` };
  if (!r.ok) {
    const msg = r.json?.error?.message || r.text.slice(0, 200) || `HTTP ${r.status}`;
    return { ok: false, models: fallback, source: 'preset', error: `拉取模型列表失败（HTTP ${r.status}）：${msg}` };
  }
  const arr = Array.isArray(r.json?.data) ? r.json.data : [];
  const ids = [...new Set(arr.map((m) => String(m?.id || '').trim()).filter(Boolean))].sort();
  if (!ids.length) return { ok: false, models: fallback, source: 'preset', error: '接口返回里没有找到模型 ID（data 列表为空）' };
  return { ok: true, models: ids, source: 'remote' };
}

export async function testLlmConnection(override = {}) {
  const t0 = Date.now();
  const settings = loadSettings();
  const profile = getProfile(override.provider || settings.llm?.provider || 'deepseek');
  const rawBase = override.baseURL !== undefined ? override.baseURL : settings.llm?.baseURL || profile.baseURL;
  const model = String(override.model !== undefined ? override.model : settings.llm?.model || '').trim();
  const apiKey = override.apiKey !== undefined ? override.apiKey : getSecret('llmApiKey');
  if (!model) return { ok: false, error: '先填或选一个模型名' };
  const checked = validateBaseUrl(rawBase);
  if (!checked.ok) return { ok: false, error: checked.error };
  const isLocal = /127\.0\.0\.1|localhost/.test(checked.url);
  if (!apiKey && !profile.noKey && !isLocal) return { ok: false, error: '还没填 API Key' };

  const base = normalizeBaseUrl(checked.url);
  const r = await fetchJson(`${base}/chat/completions`, {
    method: 'POST',
    headers: apiHeaders(apiKey),
    body: {
      model,
      messages: [{ role: 'user', content: '请只回复四个字：连接正常' }],
      max_tokens: 16,
    },
    timeoutMs: 30000,
  });
  const latencyMs = Date.now() - t0;
  if (r.networkError) return { ok: false, error: r.networkError };
  if (r.status >= 300 && r.status < 400) {
    return { ok: false, error: `接口返回了跳转（HTTP ${r.status}）。为防止 API Key 被带到别的地址，已停止跟随；请把接口地址直接填成最终地址`, status: r.status, latencyMs };
  }
  if (!r.ok) {
    const msg = r.json?.error?.message || r.text.slice(0, 240) || `HTTP ${r.status}`;
    return { ok: false, error: `接口报错（HTTP ${r.status}）：${msg}`, status: r.status, latencyMs };
  }
  const reply = String(r.json?.choices?.[0]?.message?.content || '').trim();
  return { ok: true, latencyMs, reply: reply || '（接口通了，模型返回为空）', model: r.json?.model || model };
}

// ---------------------------------------------------------------- 量化数据组装

export const CAUSE_NAMES = {
  concept: '概念不懂',
  method: '方法不会',
  calc: '计算失误',
  reading: '审题漏条件',
  memory: '记忆混淆',
  unknown: '未判因/待判',
};

function pctStr(v) {
  if (v === null || v === undefined || v === '' || Number.isNaN(Number(v))) return '未测';
  return `${Math.round(Number(v) * 100)}%`;
}

function num(v, fallback = 0) {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

/**
 * 组装给大模型看的量化数据包。
 * 返回 { text, summary }：text 是发给模型的原文，summary 是前端「查看喂给模型的数据」展示的纯数据。
 */
export function buildQuantContext(ledger, opts = {}) {
  if (!ledger || typeof ledger !== 'object') throw new Error('账本数据为空，无法做量化分析');
  const questions = Array.isArray(ledger.questions) ? ledger.questions : [];
  const weak = Array.isArray(ledger.weakPoints) ? ledger.weakPoints : [];
  const weekly = ledger.weekly && typeof ledger.weekly === 'object' ? ledger.weekly : {};
  const maxChars = opts.maxChars || 5600;

  // 1. 总览计数（若外部 ledger 没带 counts，由程序按 questions 算）
  const counts = ledger.counts
    ? ledger.counts
    : {
        total: questions.length,
        new: questions.filter((q) => q.status === 'new').length,
        reviewing: questions.filter((q) => q.status === 'reviewing').length,
        mastered: questions.filter((q) => q.status === 'mastered').length,
        needsReview: questions.filter((q) => q.needsReview).length,
      };

  // 2. 错因结构（程序先算数量和占比）
  const causeStats = {};
  for (const q of questions) {
    const c = q.cause || 'unknown';
    if (!causeStats[c]) causeStats[c] = { cause: c, label: CAUSE_NAMES[c] || c, count: 0, mastered: 0, sumMastery: 0, masteryN: 0 };
    causeStats[c].count += 1;
    if (q.status === 'mastered') causeStats[c].mastered += 1;
    if (q.mastery !== null && q.mastery !== undefined && !Number.isNaN(Number(q.mastery))) {
      causeStats[c].sumMastery += Number(q.mastery);
      causeStats[c].masteryN += 1;
    }
  }
  const causeRows = Object.values(causeStats).sort((a, b) => b.count - a.count);
  const causeSummary = causeRows.map((c) => ({
    label: c.label,
    count: c.count,
    share: counts.total ? `${((c.count / counts.total) * 100).toFixed(1)}%` : '—',
    avgMastery: c.masteryN ? pctStr(c.sumMastery / c.masteryN) : '未测',
  }));

  // 3. 学科结构（程序算）
  const subjMap = {};
  for (const q of questions) {
    const s = q.subject || '未分类';
    if (!subjMap[s]) subjMap[s] = { subject: s, total: 0, mastered: 0, needsReview: 0, sumM: 0, nM: 0 };
    subjMap[s].total += 1;
    if (q.status === 'mastered') subjMap[s].mastered += 1;
    if (q.needsReview) subjMap[s].needsReview += 1;
    if (q.mastery !== null && q.mastery !== undefined && !Number.isNaN(Number(q.mastery))) {
      subjMap[s].sumM += Number(q.mastery);
      subjMap[s].nM += 1;
    }
  }
  const subjectSummary = Object.values(subjMap)
    .sort((a, b) => b.total - a.total)
    .map((s) => ({
      subject: s.subject,
      total: s.total,
      mastered: s.mastered,
      masteredShare: s.total ? `${Math.round((s.mastered / s.total) * 100)}%` : '0%',
      needsReview: s.needsReview,
      avgMastery: s.nM ? pctStr(s.sumM / s.nM) : '未测',
    }));

  // 4. 全部标签知识点补充榜（补 weakPoints 只出 Top5 且需满 5 题样本的盲区）
  const tagMap = {};
  for (const q of questions) {
    for (const tag of q.tags || []) {
      const key = `${q.subject || '未分类'}|${tag}`;
      if (!tagMap[key]) tagMap[key] = { tag, subject: q.subject || '未分类', total: 0, mastered: 0, sumM: 0, nM: 0 };
      tagMap[key].total += 1;
      if (q.status === 'mastered') tagMap[key].mastered += 1;
      if (q.mastery !== null && q.mastery !== undefined && !Number.isNaN(Number(q.mastery))) {
        tagMap[key].sumM += Number(q.mastery);
        tagMap[key].nM += 1;
      }
    }
  }
  const weakKeys = new Set(weak.map((w) => `${w.subject}|${w.tag}`));
  const extraTags = Object.values(tagMap)
    .filter((t) => !weakKeys.has(`${t.subject}|${t.tag}`))
    .sort((a, b) => b.total - a.total || (a.mastery || 0) - (b.mastery || 0))
    .slice(0, 10)
    .map((t) => ({
      tag: t.tag,
      subject: t.subject,
      wrongCount: t.total,
      mastered: t.mastered,
      avgMastery: t.nM ? pctStr(t.sumM / t.nM) : '未测',
      note: t.total < 5 ? '样本不足5题，未进官方薄弱榜' : '未进Top5，程序按题数补充',
    }));

  // 5. 高价值重点题目明细（优先未掌握且掌握度低的题，让模型看到具体错在哪一步）
  const detailPool = [...questions]
    .filter((q) => q.status !== 'mastered')
    .sort((a, b) => (a.mastery ?? 0.5) - (b.mastery ?? 0.5))
    .slice(0, 12)
    .map((q) => ({
      id: q.shortId || q.id || '',
      subject: q.subject || '未分类',
      tags: (q.tags || []).slice(0, 3),
      cause: CAUSE_NAMES[q.cause] || q.cause || '未判因',
      wrongStep: q.wrongStep || (q.needsReview ? `待核：${q.reviewReason || '未说明'}` : '未记录具体错步'),
      mastery: pctStr(q.mastery),
      practice: `${num(q.correctCount)}/${num(q.practiceCount)} 次做对`,
      score: q.score ?? '未知',
    }));

  const weakSummary = weak.map((w, i) => ({
    rank: i + 1,
    tag: w.tag,
    subject: w.subject,
    potential_P: w.potential,
    F: w.F,
    W: w.W,
    I: w.I,
    mastery: pctStr(w.mastery),
    sampleTotal: w.n,
    relapseRate: w.relapseRate === null || w.relapseRate === undefined ? '样本不足未统计' : pctStr(w.relapseRate),
    causeBreakdown: w.causeBreakdown || {},
    evidence: w.evidence || '',
  }));

  const weeklySummary = weekly.week
    ? {
        week: weekly.week,
        range: weekly.range || [],
        added: weekly.added ?? 0,
        graduated: weekly.graduated ?? 0,
        relapsed: weekly.relapsed ?? 0,
        causeShift: (weekly.causeShift || []).map((c) => ({
          label: c.label || CAUSE_NAMES[c.cause] || c.cause,
          thisWeek: c.thisWeek,
          lastWeek: c.lastWeek,
        })),
      }
    : { note: '本周还没有周报统计数据' };

  const summary = {
    ledgerGeneratedAt: ledger.generatedAt || null,
    overview: {
      total: num(counts.total, questions.length),
      new: num(counts.new),
      reviewing: num(counts.reviewing),
      mastered: num(counts.mastered),
      needsReview: num(counts.needsReview),
    },
    metricLegend: {
      P: '提分潜力 = F×W×I，程序已算好；数值越大，投入时间补这个知识点的预期收益越高',
      F: '近30天新增错题数 + 复发次数（频次）',
      W: '分值权重（题目分值相对平均分的倍数，没分值时按难度星级折算）',
      I: '可改进性（0.7~1.0）：计算/审题等“不稳型”错因占比越高越易短期提分，越接近0.7越是概念不懂型',
    },
    officialWeakPointsTop: weakSummary,
    extraKnowledgeTags: extraTags,
    causeDistribution: causeSummary,
    subjectBreakdown: subjectSummary,
    weekly: weeklySummary,
    keyQuestionDetails: detailPool,
  };

  // 文本版上下文（结构清晰 + 带截断保护）
  const lines = [];
  lines.push(`【账本生成时间】${summary.ledgerGeneratedAt || '未知'}`);
  lines.push(
    `【错题总览】共 ${summary.overview.total} 题：新题/待重做 ${summary.overview.new}、复习中 ${summary.overview.reviewing}、已毕业/掌握 ${summary.overview.mastered}、待人工核对 ${summary.overview.needsReview}`
  );
  lines.push('');
  lines.push('【指标口径】（所有数字均由程序算好，你不许再自行计算）');
  lines.push(`- P（提分潜力）= F × W × I；F = ${summary.metricLegend.F}；W = ${summary.metricLegend.W}；I = ${summary.metricLegend.I}`);
  lines.push('- 掌握度 M 已做时间衰减；复发率只对累计做对满 5 次以上的知识点统计，样本不足会标「样本不足」，不等于复发率为 0。');
  lines.push('');
  lines.push(`【官方薄弱点 Top（提分潜力 P 排名，需知识点样本满5题才入榜）】共 ${weakSummary.length} 个`);
  for (const w of weakSummary) {
    lines.push(
      `${w.rank}. ${w.subject}·${w.tag}：P=${w.potential_P}（F=${w.F}, W=${w.W}, I=${w.I}），知识点掌握度 ${w.mastery}，` +
        `累计样本 ${w.sampleTotal} 题，复发率 ${w.relapseRate}。证据：${w.evidence}`
    );
  }
  if (extraTags.length) {
    lines.push('');
    lines.push('【其他有错题的知识点补充（程序按错题题数汇总，含样本未满5题未进官方榜的）】');
    for (const t of extraTags) {
      lines.push(`- ${t.subject}·${t.tag}：错题 ${t.wrongCount} 题（已毕业 ${t.mastered} 题），平均掌握度 ${t.avgMastery}（${t.note}）`);
    }
  }
  lines.push('');
  lines.push('【错因结构】');
  for (const c of causeSummary) lines.push(`- ${c.label}：${c.count} 题（占比 ${c.share}），平均掌握度 ${c.avgMastery}`);
  lines.push('');
  lines.push('【学科结构】');
  for (const s of subjectSummary) {
    lines.push(`- ${s.subject}：共 ${s.total} 题，已掌握 ${s.mastered}（占 ${s.masteredShare}），待核 ${s.needsReview}，平均掌握度 ${s.avgMastery}`);
  }
  lines.push('');
  lines.push(`【周报变化 ${weeklySummary.week || ''}】` + (weeklySummary.note ? weeklySummary.note : `新增错题 ${weeklySummary.added}，毕业 ${weeklySummary.graduated}，复发 ${weeklySummary.relapsed}；错因周环比：` + weeklySummary.causeShift.map((c) => `${c.label} 本周${c.thisWeek}题/上周${c.lastWeek}题`).join('；')));

  // 题目明细部分受预算控制
  let text = lines.join('\n');
  if (detailPool.length && text.length < maxChars * 0.72) {
    const detailLines = ['', '【代表性未掌握错题的具体卡点明细（供你参考具体错因，不需要逐题复述）】'];
    for (const d of detailPool) {
      detailLines.push(
        `- [${d.subject}] ${d.tags.join('/') || '无标签'}：错因=${d.cause}，卡点=${d.wrongStep}，掌握度=${d.mastery}，练习做对=${d.practice}，分值≈${d.score}`
      );
    }
    const candidate = text + '\n' + detailLines.join('\n');
    text = candidate.length <= maxChars ? candidate : candidate.slice(0, maxChars) + '\n（细节列表已按长度截断）';
  }
  if (text.length > maxChars) text = text.slice(0, maxChars) + '\n（上下文已按长度上限截断）';
  return { text, summary };
}

export const ANALYSIS_SYSTEM_PROMPT = `你是给一名高中理科学生（主攻物理、化学、数学、生物）做错题复盘的学习诊断老师。
你拿到的是「错题账房」程序已经统计好的量化数据：提分潜力 P（F×W×I）、频次 F、分值权重 W、可改进性 I、时间衰减掌握度、复发率、五类错因分布、学科结构、周环比变化和代表性错题的具体卡点。

严格规则：
1. 所有数字都是程序算好的最终结果。你不许做任何加减乘除，不许自己重新计算百分比、均值或增长率；需要引用就直接抄我给的数字。
2. 没测到的数据、样本不足的项目，如实说「样本还不够」，绝不把它当成 0 去编结论。
3. 区分「概念不懂（I 低，难改但分值高）」与「计算失误/审题漏条件（I 高，短期最好提分）」，给的建议要贴合错因结构，不要只会说「多刷题、多总结」这种空话。
4. 提优先级时要引用 P、F、掌握度这些具体数字作依据；若官方薄弱榜为空（样本未满5题），就用「其他有错题的知识点补充」来分析并说明当前是冷启动期。
5. 说人话、具体、可执行。别用「赋能、抓手、闭环、底层逻辑、综上所述」这类套话，别写正确的废话。

输出格式（Markdown，总长度控制在 550～850 字，严格用下面四个三级标题，不要额外加一级大标题）：
### 一、整体盘面
（3~5 句话：目前错题盘子、掌握/待核情况、错因结构最突出的矛盾、最值得注意的信号）
### 二、优先攻克的提分点
（按优先级列 3 个具体知识点或方向，每条写明：为什么先攻它【引用 P/F/W/I 或错题数】+ 具体怎么补）
### 三、分科与错因动作
（针对最弱的 1～3 个科目，各给一句非常具体的做法，并针对最主要的错因给一个考场/平时习惯动作）
### 四、接下来 7 天清单
（4～6 条能直接打勾执行的具体任务清单，写明每天或周几做什么量级的事）`;

export async function analyzeQuant(ledger, opts = {}) {
  const settings = loadSettings();
  const llm = { ...settings.llm, ...(opts.llm || {}) };
  const base = normalizeBaseUrl(llm.baseURL || '');
  const model = String(llm.model || '').trim();
  const apiKey = opts.apiKey !== undefined ? opts.apiKey : getSecret('llmApiKey');
  if (!base || !model) throw new Error('还没配置大模型接口地址或模型，请先去「设置」里配好');
  const checked = validateBaseUrl(base);
  if (!checked.ok) throw new Error(checked.error);
  const isLocal = /127\.0\.0\.1|localhost/.test(base);
  if (!apiKey && !isLocal) throw new Error('还没配置大模型 API Key，请去「设置」里填写');

  const ctx = buildQuantContext(ledger);
  const r = await fetchJson(`${base}/chat/completions`, {
    method: 'POST',
    headers: apiHeaders(apiKey),
    body: {
      model,
      messages: [
        { role: 'system', content: ANALYSIS_SYSTEM_PROMPT },
        { role: 'user', content: `下面是错题账房刚刚导出的量化数据，请基于这些数据写诊断报告：\n\n${ctx.text}` },
      ],
      max_tokens: 2000,
    },
    timeoutMs: opts.timeoutMs || 120000,
  });
  if (r.networkError) throw new Error(r.networkError);
  if (!r.ok) {
    const msg = r.json?.error?.message || r.text.slice(0, 260) || `HTTP ${r.status}`;
    throw new Error(`大模型返回错误（HTTP ${r.status}）：${msg}`);
  }
  const content = String(r.json?.choices?.[0]?.message?.content || '').trim();
  if (!content) throw new Error('大模型返回了空内容，可换个模型再试');

  const result = {
    ok: true,
    generatedAt: new Date().toISOString(),
    model: r.json?.model || model,
    ledgerGeneratedAt: ledger.generatedAt || null,
    content,
    contextText: ctx.text,
    contextSummary: ctx.summary,
  };
  // 落盘缓存，下次打开软件还在
  if (!opts.noCache) {
    const file = getAnalysisPath();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(result, null, 2), 'utf8');
    fs.renameSync(tmp, file);
  }
  return result;
}

export function readCachedAnalysis() {
  try {
    const file = getAnalysisPath();
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------- 考试记录：额外 AI 分析

export const EXAM_ANALYSIS_SYSTEM_PROMPT = `你是给一名高中理科学生（主攻物理、化学、数学、生物）做考试复盘的学习诊断老师。
你拿到的是「错题账房 · 考试记录」程序已经统计好的量化数据：逐次考试的日期（可能是约数或日期不详）、科目、得分/满分与得分率、班级排名、错题失分点、反复丢分的知识点（含出现次数、累计丢分、权重、是否在错题账本里出现同类题）、错因结构，以及程序给出的提醒。

严格规则：
1. 所有数字都是程序算好的最终结果。你不许做任何加减乘除，不许自己重新计算百分比、均值、增长率或排名；引用就直接照抄我给的数字。
2. 日期是约数或日期不详的考试，照实说「约」或「日期不详」，不要编造具体日期；样本少时明确说「记录还少，趋势仅供参考」。
3. 优先级要落到具体知识点和错因上：区分「反复丢分」「偶发失误」「下滑科目」「丢分大户」，建议要能直接照做，不要只说「多刷题、多总结」。
4. 若数据里有「错题账本里也有同类题」，把考试失分和账本错题联系起来讲。
5. 说人话、具体、可执行，别用「赋能、抓手、闭环、底层逻辑、综上所述」这类套话。

输出格式（Markdown，总长度控制在 500～800 字，严格用下面三个三级标题，不要额外加一级大标题）：
### 一、考试趋势判断
（3~5 句话：整体走势、最近一次表现、各科强弱与最值得注意的信号）
### 二、最该补的知识点与错因
（列 2~3 个具体知识点或错因，每条写明：引用出现次数/丢分/权重或错因占比 + 为什么先补它 + 怎么补）
### 三、下一次考试前的行动清单
（4~6 条能直接打勾执行的具体任务，写明做多少量、什么时候做）`;

export async function analyzeExams(analysis, opts = {}) {
  const settings = loadSettings();
  const llm = { ...settings.llm, ...(opts.llm || {}) };
  const base = normalizeBaseUrl(llm.baseURL || '');
  const model = String(llm.model || '').trim();
  const apiKey = opts.apiKey !== undefined ? opts.apiKey : getSecret('llmApiKey');
  if (!base || !model) throw new Error('还没配置大模型接口地址或模型，请先去「设置」里配好');
  const checked = validateBaseUrl(base);
  if (!checked.ok) throw new Error(checked.error);
  const isLocal = /127\.0\.0\.1|localhost/.test(base);
  if (!apiKey && !isLocal) throw new Error('还没配置大模型 API Key，请去「设置」里填写');

  const ctx = buildExamContext(analysis);
  const r = await fetchJson(`${base}/chat/completions`, {
    method: 'POST',
    headers: apiHeaders(apiKey),
    body: {
      model,
      messages: [
        { role: 'system', content: EXAM_ANALYSIS_SYSTEM_PROMPT },
        { role: 'user', content: `下面是「错题账房 · 考试记录」程序刚刚算好的量化数据，请基于这些数据写考试复盘报告：\n\n${ctx.text}` },
      ],
      max_tokens: 2000,
    },
    timeoutMs: opts.timeoutMs || 120000,
  });
  if (r.networkError) throw new Error(r.networkError);
  if (!r.ok) {
    const msg = r.json?.error?.message || r.text.slice(0, 260) || `HTTP ${r.status}`;
    throw new Error(`大模型返回错误（HTTP ${r.status}）：${msg}`);
  }
  const content = String(r.json?.choices?.[0]?.message?.content || '').trim();
  if (!content) throw new Error('大模型返回了空内容，可换个模型再试');

  const result = {
    ok: true,
    generatedAt: new Date().toISOString(),
    model: r.json?.model || model,
    subject: analysis.subject,
    subjectName: analysis.subjectName,
    count: analysis.summary?.count ?? 0,
    content,
    contextText: ctx.text,
    contextSummary: ctx.summary,
  };
  if (!opts.noCache) {
    const file = getExamAnalysisPath();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(result, null, 2), 'utf8');
    fs.renameSync(tmp, file);
  }
  return result;
}

export function readCachedExamAnalysis() {
  try {
    return JSON.parse(fs.readFileSync(getExamAnalysisPath(), 'utf8'));
  } catch {
    return null;
  }
}
