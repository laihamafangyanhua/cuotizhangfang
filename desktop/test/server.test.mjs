// 本地服务端新接口测试：作答闭环、待核人工处理、图片上传入收件夹、空账本 200、本机防护
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'zf-server-test-'));
const WS = path.join(TMP, 'workspace');
process.env.ZHANGFANG_DATA = path.join(TMP, 'base-data');
delete process.env.ZHANGFANG_LLM_API_KEY;
delete process.env.DEEPSEEK_API_KEY;
delete process.env.GLM_API_KEY;
delete process.env.QWEN_API_KEY;

const settingsMod = await import('../src/settings.mjs');
const { startServer } = await import('../src/server.mjs');

const PNG_1X1 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

let srv;
let base;
let qid = '';

function post(pathname, body, headers = {}) {
  return fetch(base + pathname, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Zhangfang-Client': '1', ...headers },
    body: JSON.stringify(body),
  });
}

test.before(async () => {
  settingsMod.saveSettings({ workspaceDir: WS, inboxDir: '', autoSync: false });
  const zDir = settingsMod.resolveZhangfangDir();
  assert.ok(zDir, '应能找到 zhangfang 源码目录');
  const created = spawnSync(
    'python',
    [
      '-c',
      [
        'import sys, json',
        'sys.path.insert(0, sys.argv[1])',
        'from zhangfang import local_db',
        'db = sys.argv[2]',
        'local_db.init_db(db)',
        'qid = local_db.save_imported(db, {"questionText": "电磁感应综合题", "subject": "物理", "tags": ["电磁感应"]}, "a" * 40, "测试")',
        'print(qid)',
      ].join('; '),
      zDir,
      path.join(WS, 'data', 'questions.db'),
    ],
    { encoding: 'utf8', env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' } }
  );
  assert.equal(created.status, 0, created.stderr);
  qid = created.stdout.trim().split(/\r?\n/).pop().trim();
  assert.ok(qid);

  srv = await startServer(0);
  base = `http://127.0.0.1:${srv.address().port}`;
});

test.after(async () => {
  if (srv) await new Promise((res) => srv.close(res));
  fs.rmSync(TMP, { recursive: true, force: true });
});

test('无账本时 /api/ledger 与 /api/ai-context 返回 200 空态', async () => {
  const ledger = await fetch(`${base}/api/ledger`);
  assert.equal(ledger.status, 200);
  const body = await ledger.json();
  assert.equal(body.ok, true);
  assert.equal(body.empty, true);
  assert.equal(body.data, null);

  const ctx = await fetch(`${base}/api/ai-context`);
  assert.equal(ctx.status, 200);
  const ctxBody = await ctx.json();
  assert.equal(ctxBody.ok, true);
  assert.equal(ctxBody.empty, true);
  assert.equal(ctxBody.text, '');
});

test('作答与人工处理接口都要求本机客户端标识并校验参数', async () => {
  const noHeader = await post(`/api/question/${encodeURIComponent(qid)}`, { action: 'practice', result: 'correct' }, { 'X-Zhangfang-Client': '' });
  assert.equal(noHeader.status, 403);

  const badAction = await post(`/api/question/${encodeURIComponent(qid)}`, { action: 'delete' });
  assert.equal(badAction.status, 400);
  const badResult = await post(`/api/question/${encodeURIComponent(qid)}`, { action: 'practice', result: 'maybe' });
  assert.equal(badResult.status, 400);
  const badCause = await post(`/api/question/${encodeURIComponent(qid)}`, { action: 'review', reviewAction: 'cause', cause: 'careless' });
  assert.equal(badCause.status, 400);
  const badReview = await post(`/api/question/${encodeURIComponent(qid)}`, { action: 'review', reviewAction: 'delete' });
  assert.equal(badReview.status, 400);

  const missing = await post('/api/question/q-not-exist', { action: 'practice', result: 'correct' });
  assert.equal(missing.status, 422);
  const missingBody = await missing.json();
  assert.equal(missingBody.ok, false);
  assert.ok(missingBody.error);
});

test('POST /api/question/:id practice 连点 5 次做对了 → 已掌握、周报毕业 +1', async () => {
  let payload = null;
  for (let i = 0; i < 5; i++) {
    const r = await post(`/api/question/${encodeURIComponent(qid)}`, { action: 'practice', result: 'correct' });
    assert.equal(r.status, 200, await r.clone().text());
    payload = await r.json();
    assert.equal(payload.ok, true);
    assert.equal(payload.action, 'practice');
    assert.equal(payload.id, qid);
  }
  assert.equal(payload.question.status, 'mastered');
  assert.ok(payload.question.mastery > 0.5);
  assert.equal(payload.question.practiceCount, 5);
  assert.equal(payload.question.correctCount, 5);

  const ledger = JSON.parse(fs.readFileSync(path.join(WS, 'shared', 'ledger.json'), 'utf8'));
  assert.equal(ledger.counts.mastered, 1);
  assert.equal(ledger.weekly.graduated, 1);
  assert.equal(ledger.questions[0].status, 'mastered');

  // 再做错一次：状态掉回复习中
  const wrong = await post(`/api/question/${encodeURIComponent(qid)}`, { action: 'practice', result: 'wrong' });
  assert.equal(wrong.status, 200);
  const wrongBody = await wrong.json();
  assert.equal(wrongBody.question.status, 'reviewing');
});

test('POST /api/question/:id review 改判错因 → 不再待核、错因占比更新', async () => {
  const r = await post(`/api/question/${encodeURIComponent(qid)}`, {
    action: 'review',
    reviewAction: 'cause',
    cause: 'calc',
    wrongStep: '感应电流方向写反',
  });
  assert.equal(r.status, 200, await r.clone().text());
  const body = await r.json();
  assert.equal(body.ok, true);
  assert.equal(body.question.needsReview, false);
  assert.equal(body.question.cause, 'calc');
  assert.equal(body.question.wrongStep, '感应电流方向写反');

  const ledger = JSON.parse(fs.readFileSync(path.join(WS, 'shared', 'ledger.json'), 'utf8'));
  assert.equal(ledger.counts.needsReview, 0);
  assert.equal(ledger.questions[0].cause, 'calc');
  assert.equal(ledger.questions[0].needsReview, false);

  // 恢复待核 → 忽略
  const restored = await post(`/api/question/${encodeURIComponent(qid)}`, { action: 'review', reviewAction: 'restore' });
  assert.equal((await restored.json()).question.needsReview, true);
  const ignored = await post(`/api/question/${encodeURIComponent(qid)}`, { action: 'review', reviewAction: 'ignore' });
  assert.equal((await ignored.json()).question.needsReview, false);
});

test('POST /api/question/:id action=subject 人工改学科：写库、重导账本，非法学科 400', async () => {
  const bad = await post(`/api/question/${encodeURIComponent(qid)}`, { action: 'subject', subject: '天文' });
  assert.equal(bad.status, 400);
  assert.match((await bad.json()).error, /九门之一/);

  const r = await post(`/api/question/${encodeURIComponent(qid)}`, { action: 'subject', subject: '数学' });
  assert.equal(r.status, 200, await r.clone().text());
  const body = await r.json();
  assert.equal(body.ok, true);
  assert.equal(body.action, 'subject');
  assert.equal(body.detail.subject, '数学');
  assert.equal(body.question.subject, '数学');
  assert.equal(body.question.subjectKey, 'math');

  const ledger = JSON.parse(fs.readFileSync(path.join(WS, 'shared', 'ledger.json'), 'utf8'));
  assert.equal(ledger.questions[0].subject, '数学');
  assert.equal(ledger.questions[0].subjectKey, 'math');

  const missing = await post('/api/question/q-not-exist', { action: 'subject', subject: '数学' });
  assert.equal(missing.status, 422);

  // 改回物理，保持后续测试口径
  const back = await post(`/api/question/${encodeURIComponent(qid)}`, { action: 'subject', subject: '物理' });
  assert.equal(back.status, 200);
  assert.equal((await back.json()).question.subject, '物理');
});

test('POST /api/upload 图片落进收件夹并自动同步', async () => {
  const bad = await post('/api/upload', { dataUrl: 'data:text/plain;base64,aGVsbG8=' });
  assert.equal(bad.status, 400);

  const r = await post('/api/upload', { dataUrl: `data:image/png;base64,${PNG_1X1}`, filename: 'phone.png' });
  assert.equal(r.status, 200, await r.clone().text());
  const body = await r.json();
  assert.equal(body.ok, true);
  assert.match(body.filename, /^upload-\d{8}-\d{6}-[a-z0-9]+\.png$/);
  assert.ok(body.path.startsWith(path.join(WS, 'inbox')));
  assert.equal(body.sync.error, null);
  assert.equal(body.sync.exported, true);

  // 入库后收件夹里的原图会被归档到 shared/photos（或留在 inbox 等待重试），但绝不能凭空消失
  const stillInInbox = fs.existsSync(body.path);
  const photosDir = path.join(WS, 'shared', 'photos');
  const archived = fs.existsSync(photosDir) && fs.readdirSync(photosDir).length > 0;
  assert.ok(stillInInbox || archived, '上传的图片应落到收件夹或被归档');
  if (!stillInInbox) {
    const ledger = JSON.parse(fs.readFileSync(path.join(WS, 'shared', 'ledger.json'), 'utf8'));
    assert.ok(ledger.counts.total >= 1);
  }
});

test('考试记录接口：空态 200、本机头校验、保存建文件夹与照片、趋势分析与删除、无 Key 中性引导', async () => {
  // 空态
  const emptyRes = await fetch(`${base}/api/exams`);
  assert.equal(emptyRes.status, 200);
  const empty = await emptyRes.json();
  assert.equal(empty.ok, true);
  assert.deepEqual(empty.exams, []);
  assert.equal(empty.analysis.summary.count, 0);
  assert.ok(Array.isArray(empty.subjectsMeta) && empty.subjectsMeta.some((s) => s.key === 'math'));
  assert.equal(empty.aiConfigured, false);
  assert.equal(empty.ai, null);

  // 空记录时 AI 分析被友好拒绝
  const aiEmpty = await post('/api/exams/ai', {});
  assert.equal(aiEmpty.status, 400);
  assert.match((await aiEmpty.json()).error, /先记录至少一次考试/);

  // POST 必须带本机客户端头
  const noHeader = await post('/api/exams', { exam: { subject: '数学', score: 100, fullScore: 150 } }, { 'X-Zhangfang-Client': '' });
  assert.equal(noHeader.status, 403);

  // 参数校验
  const bad = await post('/api/exams', { exam: { subject: '数学', score: 200, fullScore: 150 } });
  assert.equal(bad.status, 400);
  assert.match((await bad.json()).error, /不能超过满分/);

  // 新建考试 + 照片（客户端自动建 exams/<id>/exam.json 与 photos/）
  const firstRes = await post('/api/exams', {
    exam: {
      title: '第一次月考',
      subject: '数学',
      date: '2026-10-12',
      datePrecision: 'day',
      score: 112,
      fullScore: 150,
      rank: 12,
      wrongQuestions: [{ tag: '函数单调性', cause: 'method', lost: 8 }],
    },
    newPhotos: [{ dataUrl: `data:image/png;base64,${PNG_1X1}`, filename: 'paper.png' }],
  });
  assert.equal(firstRes.status, 200, await firstRes.clone().text());
  const first = await firstRes.json();
  assert.equal(first.ok, true);
  const exam1 = first.saved;
  assert.match(exam1.id, /^ex-\d{8}-[0-9a-f]{4}$/);
  const examDir = path.join(WS, 'exams', exam1.id);
  assert.ok(fs.existsSync(path.join(examDir, 'exam.json')));
  assert.equal(exam1.photos.length, 1);
  assert.ok(fs.existsSync(path.join(examDir, exam1.photos[0])));
  assert.equal(first.analysis.summary.count, 1);
  assert.equal(first.analysis.summary.latestPercent, 74.7);
  assert.equal(first.exams.length, 1);
  assert.equal(first.exams[0].wrongQuestions[0].tag, '函数单调性');

  // 读取照片（按 id/文件名），拒绝路径穿越
  const photoName = exam1.photos[0].replace(/^photos\//, '');
  const photoRes = await fetch(`${base}/api/exams/photo/${exam1.id}/${photoName}`);
  assert.equal(photoRes.status, 200);
  assert.equal(photoRes.headers.get('content-type'), 'image/png');
  assert.ok((await photoRes.arrayBuffer()).byteLength > 0);
  const badPhoto = await fetch(`${base}/api/exams/photo/${exam1.id}/${encodeURIComponent('../exam.json')}`);
  assert.equal(badPhoto.status, 404);

  // 第二场数学：约月份 + 分数上升；列表倒序、趋势对比正确
  const secondRes = await post('/api/exams', {
    exam: {
      title: '期中考试',
      subject: '数学',
      date: '2026-11',
      datePrecision: 'month',
      score: 126,
      fullScore: 150,
      wrongQuestions: [{ tag: '函数单调性', cause: 'calc', lost: 4 }],
    },
  });
  assert.equal(secondRes.status, 200, await secondRes.clone().text());
  const second = await secondRes.json();
  assert.equal(second.exams.length, 2);
  assert.equal(second.exams[0].title, '期中考试');
  assert.equal(second.analysis.summary.count, 2);
  assert.equal(second.analysis.summary.trendDelta, 9.3);
  assert.equal(second.analysis.weakPoints[0].tag, '函数单调性');
  assert.equal(second.analysis.weakPoints[0].times, 2);
  assert.equal(second.analysis.weakPoints[0].totalLost, 12);

  // 更新：保留原照片、改分数
  const updRes = await post('/api/exams', {
    exam: { ...exam1, score: 115, photos: exam1.photos },
    subject: 'math',
  });
  assert.equal(updRes.status, 200, await updRes.clone().text());
  const upd = await updRes.json();
  assert.equal(upd.saved.id, exam1.id);
  assert.equal(upd.saved.score, 115);
  assert.equal(upd.saved.photos.length, 1);
  assert.equal(upd.analysis.subject, 'math');
  assert.equal(upd.analysis.summary.count, 2);

  // 无 Key 的 AI 分析返回 400 且提示去设置
  const aiNoKey = await post('/api/exams/ai', {});
  assert.equal(aiNoKey.status, 400);
  const aiNoKeyBody = await aiNoKey.json();
  assert.equal(aiNoKeyBody.needsSettings, true);
  assert.match(aiNoKeyBody.error, /Key|密钥|模型/);

  // 删除
  const delRes = await post('/api/exams/delete', { id: exam1.id });
  assert.equal(delRes.status, 200);
  const del = await delRes.json();
  assert.equal(del.exams.length, 1);
  assert.ok(!fs.existsSync(examDir));
  const delMissing = await post('/api/exams/delete', { id: 'ex-nope-0000' });
  assert.equal(delMissing.status, 400);

  // 清理第二场，避免影响后续测试
  const secondId = second.saved.id;
  await post('/api/exams/delete', { id: secondId });
  const finalList = await (await fetch(`${base}/api/exams`)).json();
  assert.equal(finalList.exams.length, 0);
});

test('启用学科：/api/status 带九门、POST /api/settings 改学科后重导出一版并按新口径过滤 ledger', async () => {
  const st = await (await fetch(`${base}/api/status`)).json();
  assert.equal(Array.isArray(st.enabledSubjects), true);
  assert.equal(st.enabledSubjects.length, 9);
  assert.ok(st.enabledSubjects.includes('物理') && st.enabledSubjects.includes('历史'));

  // 只留数学：物理题不应再出现在导出的 ledger.json 里
  const onlyMath = await post('/api/settings', { enabledSubjects: ['数学'] });
  assert.equal(onlyMath.status, 200, await onlyMath.clone().text());
  const onlyMathBody = await onlyMath.json();
  assert.deepEqual(onlyMathBody.settings.enabledSubjects, ['数学']);
  assert.equal(onlyMathBody.exported.ok, true, JSON.stringify(onlyMathBody.exported));
  const ledger1 = await (await fetch(`${base}/api/ledger`)).json();
  assert.deepEqual(ledger1.data.enabledSubjects, ['数学']);
  assert.equal(ledger1.data.counts.total, 0);

  // 一门都不留被拒绝
  const bad = await post('/api/settings', { enabledSubjects: [] });
  assert.equal(bad.status, 400);
  assert.match((await bad.json()).error, /至少要保留一门学科/);

  // 恢复九门全开：重导出后物理题回来
  const all = ['语文', '数学', '英语', '物理', '化学', '生物', '政治', '历史', '地理'];
  const restored = await post('/api/settings', { enabledSubjects: all });
  assert.equal(restored.status, 200, await restored.clone().text());
  const restoredBody = await restored.json();
  assert.equal(restoredBody.exported.ok, true, JSON.stringify(restoredBody.exported));
  const ledger2 = await (await fetch(`${base}/api/ledger`)).json();
  assert.deepEqual(ledger2.data.enabledSubjects, all);
  assert.ok(ledger2.data.counts.total >= 1, '恢复九门后物理题应重新出现在账本里');
  const examPayload = await (await fetch(`${base}/api/exams`)).json();
  assert.deepEqual(examPayload.enabledSubjects, all);
});
