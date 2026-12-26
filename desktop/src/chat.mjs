// 对话层 —— 用户用大白话追问，助手拿「程序已经算好的账本」答。
// 与 llm.mjs 的 analyzeQuant（一键四段报告）分工：
//   analyzeQuant 一次性、无历史、固定格式；
//   chatStream   多轮、流式、带最近历史，能围绕某个知识点 / 某道题 / 某类错因反复追问。
//
// 铁律不变：**数字归代码，解释归模型**。
//   每一轮对话，程序都重新从 ledger.json 组装一份量化快照喂给模型；
//   模型只负责从这份快照里「找数、对比、解释、给可执行动作」，不负责算数。
//   密钥只从本机 secret 读取，绝不经前端、绝不回传。

import { loadSettings, getSecret, normalizeBaseUrl, validateBaseUrl } from './settings.mjs';
import { buildQuantContext, CAUSE_NAMES } from './llm.mjs';

export const CHAT_SYSTEM_PROMPT = `你是「错题账房」里的分析助手，陪一名高中理科学生（主攻物理、化学、数学、生物）复盘错题、定提分计划。

你会收到一份由程序刚刚统计好的量化快照，里面有：提分潜力 P（F×W×I）、频次 F、分值权重 W、可改进性 I、时间衰减掌握度、复发率、五类错因分布、学科结构、周环比变化、待核清单，以及代表性未掌握错题的具体卡点。

铁律（比什么都重要）：
1. 快照里的所有数字都是程序算好的最终结果。你不许做任何加减乘除，不许自己重新算百分比、均值、排名或增长率；引用就照抄快照里的数字和口径。
2. 快照里没有的数字或样本不足的项目，就说「样本还不够」或「这次快照里没有」，绝不猜、绝不当成 0 编结论。
3. 区分「概念不懂（I 低，靠补学）」和「计算失误 / 审题漏条件（I 高，靠检查习惯短期最好提分）」，建议要贴合错因和具体卡点，不要只说「多刷题、多总结」这种空话。
4. 用户问某道题、某个知识点、某个学科，先在快照里找；找到了就引用它的 P / F / 掌握度 / 错因 / 卡点来答，找不到就明说这次快照里没列出来。
5. 说人话、具体、可执行，像带过他的学长。不用「赋能、抓手、闭环、底层逻辑、综上所述」这类套话，不写正确的废话。
6. 回答有信息量但不啰嗦：问一句答一段；问得复杂可以分点，但不超过 5 点，优先给能直接照做的动作。

引用数字时紧挨着说清是哪个知识点 / 学科、哪一周，比如「电磁感应·导体棒切割这块的 P 是 18.6，掌握度 32%」。请用 Markdown 排版，加粗、分点、行内代码可以正常用。`;

/** SSE 事件切分：只归一 CRLF，落单的 \r 留给下一块拼上，避免事件被拦腰截断 */
export function sseSplit(buf) {
  const norm = String(buf || '').replace(/\r\n/g, '\n');
  const parts = norm.split('\n\n');
  const rest = parts.pop() ?? '';
  return { events: parts, rest };
}

/**
 * 组装某一轮对话用的量化数据快照。
 * 在 buildQuantContext 的基础上补一段「待核清单」，方便用户直接追问哪些题要人工核对。
 * 返回 { text, summary }：text 发给模型，summary 供前端「查看模型读到的数据」展示。
 */
export function buildChatContext(ledger, opts = {}) {
  const ctx = buildQuantContext(ledger, opts);
  const questions = Array.isArray(ledger?.questions) ? ledger.questions : [];
  const review = questions
    .filter((q) => q.needsReview)
    .slice(0, 10)
    .map((q) => ({
      id: q.shortId || q.id || '',
      subject: q.subject || '未分类',
      tags: (q.tags || []).slice(0, 3),
      reason: q.reviewReason || '未说明',
      wrongStep: q.wrongStep || '未记录',
    }));
  ctx.summary.pendingReviewList = review;
  if (review.length) {
    const lines = ['', `【待人工核对清单（共 ${questions.filter((q) => q.needsReview).length} 题，最多列 10 条）】`];
    for (const r of review) {
      lines.push(`- [${r.subject}] ${r.tags.join('/') || '无标签'}：待核原因=${r.reason}，记录的卡点=${r.wrongStep}`);
    }
    const merged = (ctx.text + '\n' + lines.join('\n')).trim();
    const max = opts.maxChars || 5600;
    ctx.text = merged.length > max ? merged.slice(0, max) + '\n（上下文已按长度上限截断）' : merged;
  }
  return ctx;
}

/** 当前生效的对话模型配置（复用设置页同一套视觉/文本模型与 Key） */
export function chatConfig(override = {}) {
  const s = loadSettings();
  const llm = s.llm || {};
  const rawBase = llm.baseURL || '';
  const checked = validateBaseUrl(rawBase);
  const base = checked.ok ? normalizeBaseUrl(checked.url) : '';
  const apiKey = getSecret('llmApiKey');
  const model = String(override.model || llm.model || '').trim();
  const isLocal = /127\.0\.0\.1|localhost/.test(base);
  return {
    base,
    model,
    apiKey,
    configured: !!(base && model && (apiKey || isLocal)),
    error: !checked.ok
      ? checked.error
      : !base
        ? '还没配置大模型接口地址，去「设置 → 视觉大模型」里填'
        : !model
          ? '还没选模型，去「设置 → 视觉大模型」里选一个'
          : !apiKey && !isLocal
            ? '还没填 API Key，去「设置 → 视觉大模型」里填'
            : null,
  };
}

function headers(apiKey) {
  const h = { 'Content-Type': 'application/json' };
  if (apiKey) h.Authorization = `Bearer ${apiKey}`;
  return h;
}

function translateError(status, text) {
  if (status === 401) return 'API Key 不对或已过期，去设置里检查';
  if (status === 402) return '账户余额不足';
  if (status === 429) return '请求太频繁或额度用完了，稍后再试';
  if (status === 404) return '接口地址或模型名不对（404），去设置里核对';
  if (status === 400) return `请求被拒绝（400）：${String(text || '').slice(0, 160)}`;
  return `模型接口返回 ${status}：${String(text || '').slice(0, 160)}`;
}

function fail(error, onChunk, extra = {}) {
  onChunk({ type: 'error', error });
  return { ok: false, error, ...extra };
}

/**
 * 发起一轮流式对话。
 *
 * @param {object} p
 * @param {string}   p.message            本轮用户问题
 * @param {Array}    p.history            历史 [{role:'user'|'assistant', content}]
 * @param {object}   p.ledger             本轮账本（量化快照来源）
 * @param {object}   [p.override]         临时覆盖 { model }
 * @param {Function} [p.onChunk]          (chunk:{type:'text'|'reasoning'|'usage'|'done'|'error'}) => void
 * @param {AbortSignal} [p.signal]        外部取消信号
 * @returns {Promise<{ok:boolean, text:string, reasoning:string, usage?:object, error?:string}>}
 */
export async function chatStream({ message = '', history = [], ledger, override = {}, onChunk = () => {}, signal = null }) {
  const cfg = chatConfig(override);
  if (cfg.error) return fail(cfg.error, onChunk);

  const ctx = buildChatContext(ledger);
  const convo = [
    { role: 'system', content: CHAT_SYSTEM_PROMPT },
    { role: 'system', content: `以下是错题账房程序刚刚算好的量化数据快照（不许自行计算，快照里没有的就说没有）：\n\n${ctx.text}` },
    ...(Array.isArray(history) ? history : [])
      .filter((m) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string' && m.content.trim())
      .slice(-12)
      .map((m) => ({ role: m.role, content: m.content.slice(0, 4000) })),
    { role: 'user', content: String(message || '').slice(0, 2000) },
  ];

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 120000);
  const onExternalAbort = () => ctrl.abort();
  if (signal) {
    if (signal.aborted) ctrl.abort();
    else signal.addEventListener('abort', onExternalAbort, { once: true });
  }

  const send = (payload) =>
    fetch(`${cfg.base}/chat/completions`, {
      method: 'POST',
      headers: headers(cfg.apiKey),
      body: JSON.stringify(payload),
      signal: ctrl.signal,
      redirect: 'manual', // 不跟随 302，防止把 Authorization 带到别的域名
    });

  let text = '';
  let reasoning = '';
  let usage = null;

  try {
    const body = {
      model: cfg.model,
      messages: convo,
      temperature: 0.3,
      max_tokens: 1400,
      stream: true,
    };
    let res = await send(body);
    // 有些网关不认 stream:true，400 时降级为一次性 JSON 返回，保证对话可用
    if (res.status === 400) {
      await res.text().catch(() => '');
      res = await send({ ...body, stream: false });
    }
    if (!res.ok) {
      const t = await res.text().catch(() => '');
      return fail(translateError(res.status, t), onChunk);
    }

    const ctype = String(res.headers?.get?.('content-type') || '');
    if (ctype.includes('application/json') || !res.body?.getReader) {
      // 非流式 fallback
      const raw = await res.text();
      let j = null;
      try { j = JSON.parse(raw); } catch { /* 下面按空内容处理 */ }
      const content = String(j?.choices?.[0]?.message?.content || '').trim();
      if (!content) return fail('模型返回了空内容，换个模型再试', onChunk);
      usage = j?.usage || null;
      onChunk({ type: 'text', text: content });
      if (usage) onChunk({ type: 'usage', usage });
      onChunk({ type: 'done', usage });
      return { ok: true, text: content, reasoning: '', usage };
    }

    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let buf = '';
    let apiError = '';

    const handleEvent = (ev) => {
      for (const line of ev.split('\n')) {
        if (!line.startsWith('data:')) continue;
        const data = line.slice(5).trim();
        if (!data || data === '[DONE]') continue;
        let j;
        try { j = JSON.parse(data); } catch { continue; }
        if (j.error) {
          apiError = typeof j.error === 'string' ? j.error : j.error.message || JSON.stringify(j.error).slice(0, 200);
          return;
        }
        if (j.usage) {
          usage = j.usage;
          onChunk({ type: 'usage', usage });
        }
        const delta = j.choices?.[0]?.delta || {};
        const think = delta.reasoning_content ?? delta.reasoning ?? null;
        if (typeof think === 'string' && think) {
          reasoning += think;
          onChunk({ type: 'reasoning', text: think });
        }
        const piece = delta.content;
        if (typeof piece === 'string' && piece) {
          text += piece;
          onChunk({ type: 'text', text: piece });
        }
      }
    };

    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      const { events, rest } = sseSplit(buf);
      buf = rest;
      for (const ev of events) handleEvent(ev);
      if (apiError) {
        await reader.cancel().catch(() => {});
        break;
      }
    }
    if (!apiError && buf.trim()) handleEvent(buf);
    if (apiError) return fail(`模型返回错误：${apiError}`, onChunk, { reasoning, usage });
    if (!text.trim()) {
      return fail(
        reasoning.trim() ? '模型只输出了思考过程，没有给出回答，换个模型或稍后再试' : '模型返回了空内容',
        onChunk,
        { reasoning, usage }
      );
    }
    onChunk({ type: 'done', usage });
    return { ok: true, text: text.trim(), reasoning: reasoning.trim(), usage };
  } catch (e) {
    if (signal?.aborted) return fail('请求已取消', onChunk, { reasoning, usage, cancelled: true });
    if (e?.name === 'AbortError') return fail('模型响应超时（120 秒）', onChunk, { reasoning, usage });
    return fail(`连不上模型服务：${e.message}`, onChunk, { reasoning, usage });
  } finally {
    clearTimeout(timer);
    if (signal) signal.removeEventListener('abort', onExternalAbort);
  }
}

// 给后端 / 前端「查看模型读到的数据」复用，并供测试直接引用
export { CAUSE_NAMES };
