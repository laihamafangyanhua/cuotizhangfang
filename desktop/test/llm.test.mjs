import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { createRequire } from 'node:module';

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'zf-llm-test-'));
process.env.ZHANGFANG_DATA = path.join(tmpRoot, 'data');

const require = createRequire(import.meta.url);
global.window = {};
require('../ui/demo-data.js');
const DEMO = global.window.ZF_DEMO;

const settingsMod = await import('../src/settings.mjs');
const llm = await import('../src/llm.mjs');
const examsMod = await import('../src/exams.mjs');

// 本地 mock OpenAI 服务
let lastChatPayload = null;
const server = http.createServer((req, res) => {
  if (req.method === 'GET' && req.url === '/v1/models') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ data: [{ id: 'm-beta' }, { id: 'm-alpha' }] }));
    return;
  }
  if (req.method === 'POST' && req.url === '/v1/chat/completions') {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      const body = JSON.parse(raw);
      lastChatPayload = body;
      const prompt = body.messages.map((m) => m.content).join('\n');
      const content = prompt.includes('只回复四个字')
        ? '连接正常'
        : prompt.includes('错题账房 · 考试记录')
          ? '### 一、考试趋势判断\n数学最近一次 80%，整体比较平稳。\n\n### 二、最该补的知识点与错因\n1. 函数单调性反复丢分，先补方法。\n\n### 三、下一次考试前的行动清单\n1. 重做函数单调性错题 3 道。'
          : '### 一、整体盘面\n当前演示盘面样本清晰，计算失误与概念不懂并存。\n\n### 二、优先攻克的提分点\n1. 优先攻电磁感应，依据 P 值最高。';
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ model: body.model, choices: [{ message: { content } }] }));
    });
    return;
  }
  res.writeHead(404, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ error: { message: 'not found' } }));
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const mockBase = `http://127.0.0.1:${server.address().port}/v1`;

test('buildQuantContext：把 P/F/W/I、错因、学科、周报和题目卡点打包进上下文，且限制长度', () => {
  const ctx = llm.buildQuantContext(DEMO);
  assert.ok(ctx.text.includes('电磁感应'));
  assert.ok(ctx.text.includes('P='));
  assert.ok(ctx.text.includes('错因结构'));
  assert.ok(ctx.text.includes('学科结构'));
  assert.ok(ctx.text.includes('周报变化'));
  assert.ok(ctx.text.includes('代表性未掌握错题的具体卡点'));
  assert.ok(ctx.text.length <= 5600);
  assert.ok(ctx.summary.overview.total === 16);
  assert.ok(ctx.summary.officialWeakPointsTop.length === DEMO.weakPoints.length);
});

test('listModels / testLlmConnection / analyzeQuant：对 mock 接口全通，报告落盘且不泄露 Key 进提示词', async () => {
  settingsMod.saveSettings({ llm: { provider: 'custom', baseURL: mockBase, model: 'm-alpha' }, llmApiKey: 'test-mock-key-777' });

  const models = await llm.listModels({});
  assert.equal(models.ok, true);
  assert.equal(models.source, 'remote');
  assert.deepEqual(models.models, ['m-alpha', 'm-beta']);

  const testR = await llm.testLlmConnection({});
  assert.equal(testR.ok, true);
  assert.ok(testR.reply.includes('连接正常'));

  const analysis = await llm.analyzeQuant(DEMO, { noCache: false });
  assert.ok(analysis.content.includes('一、整体盘面'));
  const sentText = JSON.stringify(lastChatPayload);
  assert.ok(sentText.includes('电磁感应'), '发给模型的内容里必须带量化知识点');
  assert.ok(sentText.includes('P='), '发给模型的内容里必须带提分潜力 P');
  assert.ok(!sentText.includes('test-mock-key-777'), '用户消息正文里不应出现 API Key');

  const cached = llm.readCachedAnalysis();
  assert.ok(cached && cached.content === analysis.content);
  assert.ok(cached.contextSummary.officialWeakPointsTop.length > 0);
});

test('analyzeExams：把考试量化快照发给 mock 模型、落盘缓存，且不泄露 Key', async () => {
  settingsMod.saveSettings({ workspaceDir: path.join(tmpRoot, 'exam-ws'), inboxDir: '' });
  const list = [
    {
      id: 'ex-20260910-aaaa', title: '第一次月考', subject: '数学', subjectKey: 'math', date: '2026-09-10', datePrecision: 'day',
      score: 105, fullScore: 150, rank: 20, wrongQuestions: [{ tag: '函数单调性', cause: 'method', lost: 10 }], note: '', photos: [],
      createdAt: '2026-09-10T10:00:00.000Z', updatedAt: '2026-09-10T10:00:00.000Z',
    },
    {
      id: 'ex-20261015-bbbb', title: '十月月考', subject: '数学', subjectKey: 'math', date: '2026-10-15', datePrecision: 'day',
      score: 120, fullScore: 150, rank: 12, wrongQuestions: [{ tag: '函数单调性', cause: 'calc', lost: 4 }], note: '', photos: [],
      createdAt: '2026-10-15T10:00:00.000Z', updatedAt: '2026-10-15T10:00:00.000Z',
    },
  ];
  const analysis = examsMod.buildExamAnalysis(list, { now: new Date('2026-12-26T12:00:00+08:00') });
  const result = await llm.analyzeExams(analysis);
  assert.ok(result.ok);
  assert.match(result.content, /考试趋势判断/);
  assert.equal(result.subject, 'all');
  assert.equal(result.count, 2);
  const sentText = JSON.stringify(lastChatPayload);
  assert.ok(sentText.includes('错题账房 · 考试记录'));
  assert.ok(sentText.includes('第一次月考'));
  assert.ok(sentText.includes('函数单调性'));
  assert.ok(sentText.includes('发生') === false);
  assert.ok(!sentText.includes('test-mock-key-777'), '发给模型的正文里不能出现 API Key');
  const cached = llm.readCachedExamAnalysis();
  assert.ok(cached && cached.content === result.content);
  assert.equal(cached.subject, 'all');

  // 本地缓存应落在 <工作区>/exams/ai-analysis.json
  const cacheFile = path.join(tmpRoot, 'exam-ws', 'exams', 'ai-analysis.json');
  assert.ok(fs.existsSync(cacheFile));
  server.close();
});
