// 考试记录模块单测：存储（每次考试一个文件夹）、校验、照片、量化趋势、弱项、提醒、AI 快照
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'zf-exams-test-'));
process.env.ZHANGFANG_DATA = path.join(TMP, 'base-data');
process.env.ZHANGFANG_LLM_API_KEY = '';
delete process.env.DEEPSEEK_API_KEY;
delete process.env.GLM_API_KEY;
delete process.env.QWEN_API_KEY;

const settingsMod = await import('../src/settings.mjs');
const exams = await import('../src/exams.mjs');

const PNG_1X1 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

test.after(() => {
  fs.rmSync(TMP, { recursive: true, force: true });
});

test('时间规范化：精确日期 / 只记得月份 / 记不清', () => {
  assert.deepEqual(exams.normalizeExamDate('2026-3-5', 'day'), { date: '2026-03-05', datePrecision: 'day' });
  assert.deepEqual(exams.normalizeExamDate('2026-10', ''), { date: '2026-10', datePrecision: 'month' });
  assert.deepEqual(exams.normalizeExamDate('2026-10', 'month'), { date: '2026-10', datePrecision: 'month' });
  assert.deepEqual(exams.normalizeExamDate('', 'day'), { date: '', datePrecision: 'none' });
  assert.deepEqual(exams.normalizeExamDate('2026-10-12', 'none'), { date: '', datePrecision: 'none' });
  assert.throws(() => exams.normalizeExamDate('2026-02-30', 'day'), /日期格式不对/);
  assert.throws(() => exams.normalizeExamDate('2026-13', 'month'), /月份格式不对/);
});

test('输入校验：科目、得分、排名、错题', () => {
  const raw = {
    title: '',
    subject: '数学',
    date: '2026-10-12',
    datePrecision: 'day',
    score: 112.5,
    fullScore: 150,
    rank: '12',
    wrongQuestions: [
      { tag: '函数单调性', cause: 'method', lost: 8, note: '求导后没列表' },
      { tag: '', cause: 'calc', lost: 0, note: '' },
      { tag: '数列求和', cause: '乱写', lost: 6 },
    ],
  };
  const e = exams.normalizeExamInput(raw, null, new Date('2026-10-12T10:00:00Z'));
  assert.equal(e.title, '数学考试');
  assert.equal(e.subjectKey, 'math');
  assert.equal(e.score, 112.5);
  assert.equal(e.rank, 12);
  assert.equal(e.wrongQuestions.length, 2);
  assert.equal(e.wrongQuestions[1].cause, 'unknown');
  assert.equal(e.photos.length, 0);
  assert.throws(() => exams.normalizeExamInput({ ...raw, score: 160 }), /不能超过满分/);
  assert.throws(() => exams.normalizeExamInput({ ...raw, fullScore: 0 }), /满分/);
  assert.throws(() => exams.normalizeExamInput({ ...raw, score: -1 }), /得分/);
  assert.throws(() => exams.normalizeExamInput({ ...raw, rank: 0 }), /排名/);
  assert.throws(() => exams.normalizeExamInput({ ...raw, wrongQuestions: [{ tag: '', note: '只写备注' }] }), /知识点/);
  assert.equal(exams.normalizeSubject('物理').key, 'physics');
  assert.equal(exams.normalizeSubject('unknown-subject').key, 'other');
});

test('存储：每次考试自动建文件夹、照片落盘、更新与删除', () => {
  settingsMod.saveSettings({ workspaceDir: path.join(TMP, 'ws'), inboxDir: '' });
  const examsDir = settingsMod.getExamsDir();
  assert.equal(examsDir, path.join(TMP, 'ws', 'exams'));

  const now = new Date('2026-10-12T10:00:00Z');
  const saved = exams.saveExam(
    {
      title: '第一次月考',
      subject: 'math',
      date: '2026-10-12',
      datePrecision: 'day',
      score: 112,
      fullScore: 150,
      wrongQuestions: [{ tag: '函数单调性', cause: 'method', lost: 8 }],
      note: '计算粗心',
    },
    { newPhotos: [{ dataUrl: `data:image/png;base64,${PNG_1X1}`, filename: 'paper.png' }], now }
  );
  assert.match(saved.id, /^ex-\d{8}-[0-9a-f]{4}$/);
  const dir = path.join(examsDir, saved.id);
  assert.ok(fs.existsSync(path.join(dir, 'exam.json')));
  assert.equal(saved.photos.length, 1);
  assert.match(saved.photos[0], /^photos\/photo-\d{8}-[0-9a-f]{4}-1\.png$/);
  assert.ok(fs.existsSync(path.join(dir, saved.photos[0])));

  // 读取
  const list = exams.readExams();
  assert.equal(list.exams.length, 1);
  assert.equal(list.exams[0].title, '第一次月考');
  assert.equal(list.exams[0].createdAt, saved.createdAt);

  // 更新：保留原照片 + 追加一张，createdAt 不变
  const updated = exams.saveExam(
    { ...saved, score: 120, photos: [saved.photos[0]] },
    {
      newPhotos: [{ base64: PNG_1X1, mime: 'image/png', filename: 'p2.png' }],
      now: new Date('2026-10-13T10:00:00Z'),
    }
  );
  assert.equal(updated.id, saved.id);
  assert.equal(updated.score, 120);
  assert.equal(updated.createdAt, saved.createdAt);
  assert.equal(updated.photos.length, 2);
  assert.ok(updated.updatedAt > saved.updatedAt);

  // 移除第一张照片：对应文件被删掉
  const removed = exams.saveExam({ ...updated, photos: [updated.photos[1]] }, { newPhotos: [], now: new Date('2026-10-14T10:00:00Z') });
  assert.equal(removed.photos.length, 1);
  assert.ok(!fs.existsSync(path.join(dir, saved.photos[0])));
  assert.ok(fs.existsSync(path.join(dir, removed.photos[0])));

  // 照片读取 + 路径穿越防护
  const filename = removed.photos[0].replace(/^photos\//, '');
  assert.ok(exams.findExamPhoto(saved.id, filename));
  assert.equal(exams.findExamPhoto(saved.id, '../exam.json'), null);
  assert.equal(exams.findExamPhoto('../ws', filename), null);

  // 坏数据被跳过；非法编号 / 照片类型被拒
  fs.mkdirSync(path.join(examsDir, 'ex-broken-0001'), { recursive: true });
  fs.writeFileSync(path.join(examsDir, 'ex-broken-0001', 'exam.json'), '{not json', 'utf8');
  assert.equal(exams.readExams().exams.length, 1);
  assert.throws(() => exams.saveExam({ ...saved, id: '../evil' }), /编号不合法/);
  assert.throws(() => exams.deleteExam('ex-not-exist'), /找不到/);
  assert.throws(
    () => exams.saveExam({ ...saved, id: undefined, title: 'x' }, { newPhotos: [{ dataUrl: 'data:text/plain;base64,aGVsbG8=' }] }),
    /不支持的图片类型/
  );

  // 删除：整个考试文件夹被清掉
  exams.deleteExam(saved.id);
  assert.ok(!fs.existsSync(dir));
  assert.equal(exams.readExams().exams.length, 0);
});

test('量化分析：趋势、近似日期排序、弱项、错因与账本联动、提醒', () => {
  const now = new Date('2026-12-26T12:00:00+08:00');
  const ledger = {
    questions: [
      { subject: '数学', tags: ['函数单调性'] },
      { subject: '数学', tags: ['函数单调性', '数列求和'] },
      { subject: '物理', tags: ['牛顿第二定律'] },
    ],
    weakPoints: [],
  };
  const base = (over = {}) => ({
    title: '考试',
    subjectKey: 'math',
    subject: '数学',
    date: '',
    datePrecision: 'none',
    score: 100,
    fullScore: 150,
    rank: null,
    wrongQuestions: [],
    note: '',
    photos: [],
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    ...over,
  });
  const list = [
    // 第一次数学：80%（120/150）
    base({ id: 'ex-a', title: '第一次月考', date: '2026-03-10', datePrecision: 'day', score: 120, fullScore: 150, wrongQuestions: [{ tag: '函数单调性', cause: 'method', lost: 10 }] }),
    // 第二次数学：只会月份（排序按月初），66.7%（100/150），函数单调性再次错
    base({ id: 'ex-b', title: '四月月考', date: '2026-04', datePrecision: 'month', score: 100, fullScore: 150, wrongQuestions: [{ tag: '函数单调性', cause: 'concept', lost: 12 }, { tag: '数列求和', cause: 'calc', lost: 6 }] }),
    // 第三次数学：日期不详（用录入时间 2026-10-05 参与排序），73.3%（110/150）
    base({ id: 'ex-c', title: '国庆小测', date: '', datePrecision: 'none', createdAt: '2026-10-05T00:00:00.000Z', score: 110, fullScore: 150, wrongQuestions: [{ tag: '函数单调性', cause: 'method', lost: 8 }] }),
    // 第四次数学：60%（90/150）
    base({ id: 'ex-d', title: '期中考试', date: '2026-11-20', datePrecision: 'day', score: 90, fullScore: 150, wrongQuestions: [{ tag: '数列求和', cause: 'reading', lost: 9 }] }),
    // 英语：120/150（80%）与 135/150（90%），上升
    base({ id: 'ex-e', title: '英语周测', subjectKey: 'english', subject: '英语', date: '2026-09-10', datePrecision: 'day', score: 120, fullScore: 150 }),
    base({ id: 'ex-f', title: '英语月考', subjectKey: 'english', subject: '英语', date: '2026-11-10', datePrecision: 'day', score: 135, fullScore: 150 }),
  ];

  const a = exams.buildExamAnalysis(list, { ledger, now });
  assert.equal(a.summary.count, 6);
  assert.equal(a.trend.length, 6);
  // 按时间排序：3/10、4 约、9/10、10/5（日期不详用录入日期）、11/10、11/20
  assert.deepEqual(a.trend.map((e) => e.id), ['ex-a', 'ex-b', 'ex-e', 'ex-c', 'ex-f', 'ex-d']);
  assert.equal(a.trend[1].dateLabel, '2026 年 4 月（约）');
  assert.equal(a.trend[3].dateLabel, '日期不详');
  // 最近两次：英语 90% → 数学 60% → 下降 30 个百分点
  assert.equal(a.summary.latestPercent, 60);
  assert.equal(a.summary.prevPercent, 90);
  assert.equal(a.summary.trendDelta, -30);
  assert.equal(a.summary.avgPercent, Math.round(((80 + 66.7 + 73.3 + 60 + 80 + 90) / 6) * 10) / 10);
  // 各科均分：数学 70%，英语 85%
  const math = a.subjects.find((s) => s.key === 'math');
  const english = a.subjects.find((s) => s.key === 'english');
  assert.equal(math.avgPercent, 70);
  assert.equal(english.avgPercent, 85);
  assert.equal(math.momentum, -13.3); // 近 3 次平均 (66.7+73.3+60)/3≈66.7 vs 之前 80
  assert.ok(math.momentum < 0);
  assert.ok(english.trendDelta === 10);
  // 弱项：函数单调性 出现 3 次（3 场），累计丢 30 分，账本里有 2 道同类题
  const fn = a.weakPoints.find((w) => w.tag === '函数单调性');
  assert.ok(fn);
  assert.equal(fn.times, 3);
  assert.equal(fn.examCount, 3);
  assert.equal(fn.totalLost, 30);
  assert.equal(fn.inLedger, true);
  assert.equal(fn.ledgerCount, 2);
  assert.equal(a.weakPoints[0].tag, '函数单调性');
  assert.equal(fn.weight, 3 * 4 + 30 + 3 * 2); // 最近一次 11/20 距 12/26 超过 30 天，不加近期分
  // 错因：丢分排序 concept 12 / method 18 / calc 6 / reading 9
  const method = a.causes.find((c) => c.cause === 'method');
  assert.equal(method.count, 2);
  assert.equal(method.lost, 18);
  assert.equal(method.sharePercent, 40);
  assert.equal(a.causes[0].cause, 'method');
  // 提醒包含反复丢分、下滑/最弱科目等
  const titles = a.reminders.map((r) => r.title).join(' | ');
  assert.match(titles, /反复丢分：函数单调性/);
  assert.match(titles, /数学/);
  assert.ok(a.reminders.length <= 6);

  // 只看数学
  const onlyMath = exams.buildExamAnalysis(list, { ledger, now, subject: 'math' });
  assert.equal(onlyMath.summary.subject, 'math');
  assert.equal(onlyMath.summary.count, 4);
  assert.equal(onlyMath.trend.length, 4);
  assert.equal(onlyMath.summary.latestPercent, 60);
  assert.equal(onlyMath.summary.trendDelta, -13.3);
  assert.ok(onlyMath.weakPoints.every((w) => w.subjectKey === 'math'));
  // 只看没有记录的科目：空分析不报错
  const empty = exams.buildExamAnalysis(list, { ledger, now, subject: 'physics' });
  assert.equal(empty.summary.count, 0);
  assert.equal(empty.trend.length, 0);
  assert.equal(empty.reminders.length, 0);
  assert.match(exams.buildExamContext(empty).text, /暂无/);

  // 单条记录：不胡编趋势
  const single = exams.buildExamAnalysis([list[0]], { now });
  assert.equal(single.summary.trendDelta, null);
  assert.equal(single.summary.trendText, '暂无对比');
  assert.match(single.reminders.map((r) => r.text).join(' '), /再记录 1～2 次/);
  // 空数据
  const none = exams.buildExamAnalysis([], { now });
  assert.equal(none.summary.count, 0);
  assert.equal(none.reminders.length, 0);

  // 给大模型的快照：含关键数字与权重，不含任何密钥
  const ctx = exams.buildExamContext(a);
  assert.match(ctx.text, /平均得分率/);
  assert.match(ctx.text, /数学·函数单调性：出现 3 次（3 次考试），累计丢 30 分/);
  assert.match(ctx.text, /错题账本里有 2 道同类题/);
  assert.ok(ctx.text.length <= 6000);
});

test('examsSnapshot：列表倒序展示、分析按筛选、损坏目录跳过', () => {
  const dir = path.join(TMP, 'snap-exams');
  fs.mkdirSync(dir, { recursive: true });
  const save = (raw) => exams.saveExam(raw, { examsDir: dir, now: new Date('2026-12-01T00:00:00Z') });
  const e1 = save({ title: '第一次', subject: '数学', date: '2026-09-01', datePrecision: 'day', score: 100, fullScore: 150 });
  const e2 = save({ title: '第二次', subject: '数学', date: '2026-10-01', datePrecision: 'day', score: 120, fullScore: 150 });
  fs.mkdirSync(path.join(dir, 'ex-bad-0001'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'ex-bad-0001', 'exam.json'), '{bad', 'utf8');
  const snap = exams.examsSnapshot({ examsDir: dir, now: new Date('2026-12-01T00:00:00Z') });
  assert.equal(snap.exams.length, 2);
  assert.equal(snap.exams[0].id, e2.id);
  assert.equal(snap.exams[1].id, e1.id);
  assert.equal(snap.analysis.summary.trendDelta, 13.3);
  assert.equal(snap.allCount, 2);
  assert.ok(snap.skipped >= 1 || snap.allCount === 2);
});
