// 对话助手后端测试：核心验证「模型确实读到了已经量化分析好的题目信息」
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'zf-chat-test-'));
process.env.ZHANGFANG_DATA = TMP;
// paths.mjs 在模块加载时即固定 DATA_DIR，必须先设好环境变量再动态导入
const { buildChatContext, chatStream, sseSplit, CHAT_SYSTEM_PROMPT } = await import('../src/chat.mjs');

const LEDGER = {
  generatedAt: '2026-12-25T10:00:00Z',
  counts: { total: 10, new: 3, reviewing: 5, mastered: 2, needsReview: 2 },
  questions: [
    {
      id: 'q1', shortId: 'q1', subject: '物理', tags: ['电磁感应', '导体棒'],
      cause: 'concept', wrongStep: '左右手定则方向判反', mastery: 0.32,
      needsReview: true, reviewReason: '手写错答不清', correctCount: 1, practiceCount: 4, score: 12,
    },
    {
      id: 'q2', shortId: 'q2', subject: '数学', tags: ['导数', '极值'],
      cause: 'calc', wrongStep: '符号抄错', mastery: 0.81,
      needsReview: false, correctCount: 5, practiceCount: 6, score: 10,
    },
  ],
  weakPoints: [
    { tag: '电磁感应', subject: '物理', potential: 18.6, F: 5, W: 1.3, I: 0.72, mastery: 0.32, n: 6, relapseRate: 0.4, causeBreakdown: { concept: 4 }, evidence: '错5题，左右手定则方向判反' },
  ],
  weekly: { week: '2026-W52', added: 3, graduated: 1, relapsed: 1, causeShift: [{ label: '概念不懂', thisWeek: 3, lastWeek: 2 }] },
};

// 假模型服务：记录收到的完整请求，吐一段 SSE（含 reasoning / text / usage）
const received = [];
let fakeModel = http.createServer((req, res) => {
  let raw = '';
  req.on('data', (c) => { raw += c; });
  req.on('end', () => {
    let body = {};
    try { body = JSON.parse(raw); } catch { /* ignore */ }
    received.push({ url: req.url, auth: req.headers.authorization, body });
    if (req.url.endsWith('/models')) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ data: [{ id: 'fake-vl-1' }] }));
    }
    res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8' });
    const frames = [
      { choices: [{ delta: { reasoning_content: '先看 P 和掌握度' } }] },
      { choices: [{ delta: { content: '先攻 ' } }] },
      { choices: [{ delta: { content: '**电磁感应·导体棒**' } }] },
      { usage: { total_tokens: 42 } },
    ];
    // 故意用 CRLF 分帧，验证 sseSplit 的 CRLF 处理
    res.write(frames.map((f) => `data: ${JSON.stringify(f)}\r\n\r\n`).join(''));
    res.write('data: [DONE]\r\n\r\n');
    res.end();
  });
});

test.before(async () => {
  await new Promise((r) => fakeModel.listen(0, '127.0.0.1', r));
  const port = fakeModel.address().port;
  fs.mkdirSync(TMP, { recursive: true });
  fs.writeFileSync(
    path.join(TMP, 'settings.json'),
    JSON.stringify({ llm: { provider: 'zhipu', baseURL: `http://127.0.0.1:${port}/v1`, model: 'fake-vl-1' } }, null, 2)
  );
  fs.writeFileSync(path.join(TMP, 'secret.json'), JSON.stringify({ llmApiKey: 'FAKE_SECRET_KEY_DO_NOT_LEAK' }));
  fs.mkdirSync(path.join(TMP, 'shared'), { recursive: true });
  fs.writeFileSync(path.join(TMP, 'shared', 'ledger.json'), JSON.stringify(LEDGER, null, 2));
  process.env.ZHANGFANG_LLM_API_KEY = 'FAKE_SECRET_KEY_DO_NOT_LEAK';
});

test.after(async () => {
  await new Promise((r) => fakeModel.close(r));
  fs.rmSync(TMP, { recursive: true, force: true });
});

test('buildChatContext 打包了全部量化分析数据', () => {
  const ctx = buildChatContext(LEDGER);
  for (const needle of ['P=18.6', 'F=5', 'W=1.3', 'I=0.72', '电磁感应']) {
    assert.ok(ctx.text.includes(needle), `快照缺少 ${needle}`);
  }
  assert.ok(ctx.text.includes('左右手定则方向判反'), '缺少具体卡点');
  assert.ok(ctx.text.includes('待人工核对清单'), '缺少待核清单');
  assert.ok(ctx.text.includes('手写错答不清'), '缺少待核原因');
  assert.ok(ctx.text.includes('新增错题 3'), '缺少周报变化');
  assert.ok(ctx.text.includes('概念不懂'), '缺少错因结构');
  assert.equal(ctx.summary.pendingReviewList.length, 1);
});

test('sseSplit 正确处理 CRLF 与跨块残留', () => {
  assert.deepEqual(sseSplit('data: a\r\n\r\ndata: b\r\n\r\n').events, ['data: a', 'data: b']);
  const r = sseSplit('data: a\r\n\r\ndata: par');
  assert.deepEqual(r.events, ['data: a']);
  assert.equal(r.rest, 'data: par');
  assert.deepEqual(sseSplit(r.rest + 'tial\r\n\r\n').events, ['data: partial']);
});

test('chatStream 把量化快照和多轮历史发给模型，且不回传密钥', async () => {
  received.length = 0;
  const chunks = [];
  const result = await chatStream({
    message: '先攻哪个知识点？',
    history: [
      { role: 'user', content: '我物理最弱' },
      { role: 'assistant', content: '先看快照里的 P 值' },
    ],
    ledger: LEDGER,
    onChunk: (c) => chunks.push(c),
  });
  assert.equal(result.ok, true);
  assert.ok(result.text.includes('电磁感应·导体棒'), '模型文本未收全');
  assert.equal(result.reasoning, '先看 P 和掌握度');
  assert.equal(result.usage.total_tokens, 42);
  assert.ok(chunks.some((c) => c.type === 'done'));

  assert.equal(received.length, 1);
  const req = received[0];
  assert.ok(req.auth.startsWith('Bearer '), '应带上后端密钥请求供应商');
  assert.equal(req.body.model, 'fake-vl-1');
  const msgs = req.body.messages;
  assert.equal(msgs[0].role, 'system');
  assert.ok(msgs[0].content.includes('不许做任何加减乘除'), '缺少铁律 system prompt');
  assert.equal(msgs[1].role, 'system');
  assert.ok(msgs[1].content.includes('P=18.6'), '快照未注入 P');
  assert.ok(msgs[1].content.includes('左右手定则方向判反'), '快照未注入具体卡点');
  assert.ok(msgs[1].content.includes('待人工核对清单'), '快照未注入待核清单');
  assert.ok(msgs[1].content.includes('新增错题 3'), '快照未注入周报');
  assert.equal(msgs[2].content, '我物理最弱');
  assert.equal(msgs[3].content, '先看快照里的 P 值');
  assert.equal(msgs[4].content, '先攻哪个知识点？');
  assert.ok(!JSON.stringify(result).includes('FAKE_SECRET_KEY_DO_NOT_LEAK'), '结果里泄露了密钥');
});

test('CHAT_SYSTEM_PROMPT 明确约束模型只解释不计算', () => {
  assert.ok(CHAT_SYSTEM_PROMPT.includes('不许做任何加减乘除'));
  assert.ok(CHAT_SYSTEM_PROMPT.includes('样本还不够'));
});

test('/api/chat 流式接口：注入量化快照、本机防护生效、不泄露密钥', async () => {
  const { startServer } = await import('../src/server.mjs');
  const srv = await startServer(0);
  const base = `http://127.0.0.1:${srv.address().port}`;
  try {
    // 本机防护：缺 X-Zhangfang-Client → 403
    const noHeader = await fetch(`${base}/api/chat`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ message: 'hi' }),
    });
    assert.equal(noHeader.status, 403);

    // 恶意 Host → 403（fetch 会覆盖 Host，必须用原生 http.request 伪造）
    const badHostStatus = await new Promise((resolve, reject) => {
      const u = new URL(base);
      const req = http.request(
        { hostname: u.hostname, port: u.port, path: '/api/chat', method: 'POST', headers: { Host: 'evil.example.com', 'Content-Type': 'application/json', 'X-Zhangfang-Client': '1' } },
        (res) => { res.resume(); resolve(res.statusCode); }
      );
      req.on('error', reject);
      req.end(JSON.stringify({ message: 'hi' }));
    });
    assert.equal(badHostStatus, 403);

    // 正常 SSE 对话
    received.length = 0;
    const r = await fetch(`${base}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Zhangfang-Client': '1' },
      body: JSON.stringify({
        message: '先攻哪个知识点？',
        history: [{ role: 'user', content: '我物理最弱' }],
      }),
    });
    assert.equal(r.status, 200);
    assert.ok(r.headers.get('content-type').includes('text/event-stream'));
    const raw = await r.text();
    assert.ok(!raw.includes('FAKE_SECRET_KEY_DO_NOT_LEAK'), 'SSE 响应泄露密钥');
    assert.ok(raw.includes('"type":"text"'));
    assert.ok(raw.includes('"type":"end"'));
    assert.ok(raw.includes('电磁感应·导体棒'));
    assert.equal(received.length, 1);
    const sys = received[0].body.messages[1].content;
    assert.ok(sys.includes('P=18.6'));
    assert.ok(sys.includes('待人工核对清单'));
    assert.equal(received[0].body.messages[2].content, '我物理最弱');

    // 查看模型读到的数据
    const ctx = await fetch(`${base}/api/chat-context`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Zhangfang-Client': '1' }, body: '{}',
    });
    const ctxBody = await ctx.json();
    assert.equal(ctx.ok, true);
    assert.ok(ctxBody.text.includes('P=18.6'));
    assert.ok(!ctxBody.text.includes('FAKE_SECRET_KEY_DO_NOT_LEAK'));

    // 演示数据模式不需要真实账本
    received.length = 0;
    const demo = await fetch(`${base}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Zhangfang-Client': '1' },
      body: JSON.stringify({ message: '演示题怎么补？', useDemo: true, demoData: LEDGER }),
    });
    assert.equal(demo.status, 200);
    assert.ok((await demo.text()).includes('电磁感应·导体棒'));
    assert.equal(received.length, 1);
  } finally {
    await new Promise((res) => srv.close(res));
  }
});
