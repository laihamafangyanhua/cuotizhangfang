// UI 冒烟（CDP 真浏览器，不引入 Playwright）：
// 1) 1440×900 首屏 hero 压缩 + 今日速览可见；2) 分析助手默认右侧停靠（看板 + 对话栏并排）；
// 3) 连点 5 次做对了 → 已掌握、周报毕业 +1；4) 待核改判计算失误 → 离开待核；
// 5) 七套主题 390px 无横向溢出；6) console error = 0。
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { findChrome, launch, sleep } from './cdp.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DESKTOP = path.resolve(HERE, '..', '..');
const ROOT = path.resolve(DESKTOP, '..');
const PY = process.env.ZF_PYTHON || 'python';
const THEMES = ['arcana', 'cyanotype', 'vinyl', 'zen', 'brutal', 'vhs', 'botanical'];
const chrome = findChrome();

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, '127.0.0.1', () => {
      const port = srv.address().port;
      srv.close(() => resolve(port));
    });
    srv.on('error', reject);
  });
}

function run(cmd, args, opts = {}) {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { ...opts, windowsHide: true });
    let out = '';
    let err = '';
    child.stdout?.on('data', (d) => { out += d; });
    child.stderr?.on('data', (d) => { err += d; });
    child.on('error', (e) => resolve({ code: -1, out, err: String(e) }));
    child.on('close', (code) => resolve({ code, out, err }));
  });
}

async function waitServer(base, deadline = 20000) {
  const end = Date.now() + deadline;
  while (Date.now() < end) {
    try {
      const r = await fetch(base + 'api/status');
      if (r.ok) return await r.json();
    } catch {}
    await sleep(150);
  }
  throw new Error('本地服务没有起来：' + base);
}

if (!chrome) {
  console.log('SKIP UI 冒烟：本机没找到 Chrome/Edge；设置 ZF_CHROME 指向浏览器后可跑。');
  process.exit(0);
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'zf-ui-ws-'));
const port = await freePort();
const base = `http://127.0.0.1:${port}/`;
let server;
let browser;
const passed = [];
const ok = (name) => { passed.push(name); console.log('PASS ' + name); };

try {
  const py = await run(PY, [path.join(HERE, 'seed.py'), tmp], {
    cwd: path.join(ROOT, 'zhangfang'),
    env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1', PYTHONPATH: path.join(ROOT, 'zhangfang') },
  });
  if (py.code !== 0) throw new Error('种子数据失败：' + (py.err || py.out).slice(-800));
  const [q1] = py.out.trim().split('\n').pop().split('\t');

  server = spawn(process.execPath, [path.join(DESKTOP, 'src', 'main.mjs'), '--no-open', '--port', String(port)], {
    cwd: DESKTOP,
    env: { ...process.env, ZHANGFANG_DATA: tmp },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  server.stdout.on('data', () => {});
  server.stderr.on('data', (d) => { if (process.env.ZF_UI_DEBUG) process.stderr.write(d); });
  await waitServer(base);

  browser = await launch({ chrome, port: await freePort(), width: 1440, height: 900 });
  await browser.setViewport(1440, 900);
  await browser.navigate(base, 1000);
  await browser.waitFor(`!document.getElementById('dashboard').hidden`);

  const first = await browser.evaluate(`(() => {
    const hero = document.querySelector('.hero').getBoundingClientRect();
    const quick = document.getElementById('hero-quick');
    const sc = document.getElementById('three-showcase');
    const scVisible = !!(sc && getComputedStyle(sc).display !== 'none');
    let showcaseOk = true;
    if (scVisible) {
      const s = sc.getBoundingClientRect();
      const ops = document.getElementById('ops-bar').getBoundingClientRect();
      const cv = document.getElementById('three-hero-canvas').getBoundingClientRect();
      const st = document.getElementById('three-showcase-stage').getBoundingClientRect();
      showcaseOk = s.bottom <= hero.top + 1 && s.bottom <= ops.top + 1 && Math.abs(cv.left - st.left) < 2 && Math.abs(cv.top - st.top) < 2 && cv.width <= st.width + 1 && cv.height <= st.height + 1;
    }
    return { heroH: Math.round(hero.height), quickText: quick.innerText, stats: document.getElementById('hero-stats').innerText, showcaseOk, scVisible };
  })()`);
  assert.ok(first.heroH > 0 && first.heroH <= 300, `hero 应 ≤300px，实际 ${first.heroH}`);
  assert.match(first.quickText, /本周提分 Top3/);
  assert.match(first.stats, /错题总数/);
  assert.match(first.stats, /待核/);
  assert.equal(first.showcaseOk, true, '3D 视效展台必须独立成栏，不能压住 hero 或操作条信息');
  ok('1440×900 首屏：hero 压缩 + 今日速览/待核数可见');

  // 学科分类：默认「全部 + 高中九门」标签；点 0 题学科出空态；设置页关掉史地政后标签同步、再九科全开
  const nineSubjects = ['语文', '数学', '英语', '物理', '化学', '生物', '政治', '历史', '地理'];
  const subj0 = await browser.evaluate(`(() => {
    const tabs = [...document.querySelectorAll('#subject-tabs .subject-tab')];
    return { names: tabs.map(t => t.querySelector('.subject-tab-name').textContent),
      counts: Object.fromEntries(tabs.map(t => [t.querySelector('.subject-tab-name').textContent, Number(t.querySelector('.subject-tab-count').textContent)])),
      manage: !!document.getElementById('subject-manage-btn') };
  })()`);
  assert.equal(subj0.names.length, 10, '默认应是 全部 + 九门学科 10 个标签');
  assert.equal(subj0.names[0], '全部');
  for (const n of nineSubjects) assert.ok(subj0.names.includes(n), '缺少学科标签：' + n);
  assert.ok(subj0.counts['物理'] >= 1 && subj0.counts['化学'] >= 1 && subj0.manage);
  await browser.evaluate(`[...document.querySelectorAll('#subject-tabs .subject-tab')].find(t => t.textContent.includes('数学')).click()`);
  await sleep(250);
  const subjEmpty = await browser.evaluate(`({ subj: window.ZF_APP.getSubject(), empty: !!document.querySelector('.subject-empty'), stats: document.getElementById('hero-stats').innerText.replace(/\\s+/g, ' ') })`);
  assert.equal(subjEmpty.subj, '数学');
  assert.equal(subjEmpty.empty, true, '数学暂无错题时应显示学科空态');
  assert.match(subjEmpty.stats, /0\s+错题总数/);
  await browser.evaluate(`document.querySelector('.subject-empty [data-subject=""]').click()`);
  await sleep(250);
  assert.equal(await browser.evaluate(`window.ZF_APP.getSubject() === '' && !document.querySelector('.subject-empty')`), true, '空态点「查看全部学科」应回到全部');
  await browser.evaluate(`document.getElementById('subject-manage-btn').click()`);
  await browser.waitFor(`!document.getElementById('settings-view').hidden`, 8000);
  await sleep(350);
  await browser.evaluate(`(() => {
    ['政治', '历史', '地理'].forEach(n => { const cb = [...document.querySelectorAll('.set-subject-cb')].find(c => c.value === n); cb.checked = false; cb.dispatchEvent(new Event('change', { bubbles: true })); });
    document.getElementById('btn-settings-save').click();
  })()`);
  await browser.waitFor(`window.ZF_APP.getEnabledSubjects().length === 6 && [...document.querySelectorAll('#subject-tabs .subject-tab-name')].every(n => !['政治', '历史', '地理'].includes(n.textContent))`, 20000);
  const after6 = await browser.evaluate(`[...document.querySelectorAll('#subject-tabs .subject-tab-name')].map(n => n.textContent)`);
  assert.equal(after6.length, 7, '关闭史地政后应只剩 全部 + 6 门');
  await browser.evaluate(`document.getElementById('btn-subjects-all').click(); document.getElementById('btn-settings-save-top').click();`);
  await browser.waitFor(`window.ZF_APP.getEnabledSubjects().length === 9 && document.querySelectorAll('#subject-tabs .subject-tab').length === 10`, 20000);
  await browser.evaluate(`document.getElementById('btn-close-settings').click()`);
  await sleep(300);
  ok('学科分类：默认九门标签、空学科态、设置开关后看板标签同步');

  // 分析助手默认右侧停靠（和「数据账房」一致）：看板 + 400px 对话栏并排，可收起再展开
  const chat0 = await browser.evaluate(`(() => {
    const p = document.getElementById('chat-panel'), c = document.getElementById('content');
    const pr = p.getBoundingClientRect(), cr = c.getBoundingClientRect();
    return {
      hidden: p.hidden, pos: getComputedStyle(p).position, x: Math.round(pr.x), w: Math.round(pr.width),
      contentRight: Math.round(cr.right), fabHidden: document.getElementById('chat-fab').hidden,
      mode: window.ZF_CHAT && window.ZF_CHAT.state().mode,
    };
  })()`);
  assert.equal(chat0.mode, 'docked', '对话栏默认应为右侧停靠 docked');
  assert.equal(chat0.hidden, false, '首屏对话栏应直接可见');
  assert.equal(chat0.pos, 'sticky', '停靠态应为 sticky 侧栏（不遮内容）');
  assert.equal(chat0.w, 400, `停靠态默认宽 400px，实际 ${chat0.w}`);
  assert.ok(chat0.x >= chat0.contentRight, `对话栏应在看板右侧（chat x=${chat0.x}, content right=${chat0.contentRight}）`);
  assert.equal(chat0.fabHidden, true, '展开时不应显示右下角圆钮');
  await browser.evaluate(`document.getElementById('btn-open-chat').click()`);
  await sleep(250);
  assert.equal(await browser.evaluate(`document.getElementById('chat-panel').hidden && !document.getElementById('chat-fab').hidden`), true, '点助手应收起成 FAB');
  // 圆钮永久贴右下角、音乐卡永久贴左下角，两者分居两角不重叠（之前都贴右下角，圆钮被音乐卡压住）
  const fabGeom = await browser.evaluate(`(() => {
    const f = document.getElementById('chat-fab').getBoundingClientRect();
    const m = document.getElementById('music-card').getBoundingClientRect();
    const fs = getComputedStyle(document.getElementById('chat-fab'));
    const ms = getComputedStyle(document.getElementById('music-card'));
    const overlap = !(f.right <= m.left || f.left >= m.right || f.bottom <= m.top || f.top >= m.bottom);
    return { overlap, fx: Math.round(f.x), fy: Math.round(f.y), fr: Math.round(f.right), fb: Math.round(f.bottom), fw: Math.round(f.width),
      ml: Math.round(m.left), mr: Math.round(m.right), mt: Math.round(m.top), mb: Math.round(m.bottom), vw: innerWidth, vh: innerHeight,
      fabRight: fs.right, fabBottom: fs.bottom, musicLeft: ms.left, musicBottom: ms.bottom,
      fabInline: document.getElementById('chat-fab').getAttribute('style') || '', musicPos: ms.position };
  })()`);
  assert.equal(fabGeom.overlap, false, `收起后的圆钮与音乐卡重叠：${JSON.stringify(fabGeom)}`);
  assert.ok(fabGeom.fx >= 0 && fabGeom.fr <= fabGeom.vw && fabGeom.fy >= 0 && fabGeom.fb <= fabGeom.vh, `圆钮应完整在视口内：${JSON.stringify(fabGeom)}`);
  assert.ok(fabGeom.fx > fabGeom.vw / 2 && fabGeom.fabRight === '20px', `圆钮应永久固定右下角：${JSON.stringify(fabGeom)}`);
  assert.ok(fabGeom.ml <= 32 && fabGeom.mr < fabGeom.vw / 2 && fabGeom.musicLeft === '16px' && fabGeom.musicBottom === '16px' && fabGeom.musicPos === 'fixed',
    `音乐卡应永久固定左下角：${JSON.stringify(fabGeom)}`);
  assert.equal(fabGeom.fabInline, '', '圆钮位置应由 CSS 固定，不再靠 JS 动态让位');
  await browser.evaluate(`document.getElementById('chat-fab').click()`);
  await sleep(250);
  assert.equal(await browser.evaluate(`!document.getElementById('chat-panel').hidden && document.getElementById('chat-fab').hidden`), true, '点 FAB 应重新展开');
  ok('分析助手默认右侧停靠（400px，看板 + 对话栏并排），可收起再打开');

  // 考试记录（独立模块）：记两场数学考试 → 趋势图 + 反复丢分知识点 + 关闭返回
  await browser.evaluate(`document.getElementById('btn-open-exams').click()`);
  await browser.waitFor(`!document.getElementById('exams-view').hidden && !!document.querySelector('.ex-empty')`);
  await browser.evaluate(`document.querySelector('.ex-empty .ex-btn').click()`);
  await browser.waitFor(`!document.getElementById('exam-modal').hidden`);
  // 第一场：把日期翻到上个月 10 号（保证第二场录入时间更晚，排在最新）
  await browser.evaluate(`document.getElementById('exam-date-display').click()`);
  await browser.evaluate(`document.querySelector('#exam-cal [data-cal-nav="prev"]').click()`);
  await browser.evaluate(`document.querySelector('#exam-cal .ex-cal-day[data-day$="-10"]:not(.is-out)').click()`);
  await browser.evaluate(`(() => {
    document.getElementById('exam-title').value = 'UI 冒烟第一次月考';
    document.getElementById('exam-score').value = '120';
    document.getElementById('exam-full').value = '150';
    const row = document.querySelector('#exam-wrong-rows .ex-wrong-row');
    row.querySelector('.exw-tag').value = '函数单调性';
    row.querySelector('.exw-cause').value = 'method';
    row.querySelector('.exw-lost').value = '10';
    document.getElementById('exam-form').requestSubmit();
  })()`);
  await browser.waitFor(`document.getElementById('exam-modal').hidden && document.querySelectorAll('.ex-item').length === 1 && !!document.querySelector('.ex-chart circle')`, 15000);
  await browser.evaluate(`document.getElementById('btn-exam-new').click()`);
  await browser.waitFor(`!document.getElementById('exam-modal').hidden`);
  await browser.evaluate(`(() => {
    document.getElementById('exam-title').value = 'UI 冒烟期中考试';
    document.getElementById('exam-score').value = '105';
    document.querySelector('#exam-date-wrap .ex-seg[data-precision="none"]').click();
    const row = document.querySelector('#exam-wrong-rows .ex-wrong-row');
    row.querySelector('.exw-tag').value = '函数单调性';
    row.querySelector('.exw-lost').value = '5';
    document.getElementById('exam-form').requestSubmit();
  })()`);
  await browser.waitFor(`document.getElementById('exam-modal').hidden && document.querySelectorAll('.ex-item').length === 2`, 15000);
  const examUi = await browser.evaluate(`(() => {
    const stats = [...document.querySelectorAll('.ex-stat')].map(e => e.innerText.replace(/\\s+/g, ' '));
    const weak = (document.querySelector('.ex-weak-list') || {}).innerText || '';
    const filters = [...document.querySelectorAll('.ex-filter')].map(e => e.textContent);
    return { stats, weak, filters, circles: document.querySelectorAll('.ex-chart circle').length,
      items: [...document.querySelectorAll('.ex-item')].map(e => e.innerText.replace(/\\s+/g, ' ')),
      empty: !!document.querySelector('.ex-empty') };
  })()`);
  assert.equal(examUi.empty, false, '记完考试后不应还是空状态');
  assert.match(examUi.stats[0], /2 次/);
  assert.match(examUi.stats[1], /75%/);
  assert.match(examUi.stats[2], /70%/);
  assert.equal(examUi.circles, 2, '趋势图应有两个点');
  assert.match(examUi.weak, /函数单调性/);
  assert.match(examUi.weak, /出现 2 次/);
  assert.match(examUi.items[0], /UI 冒烟期中考试/);
  assert.match(examUi.items[1], /UI 冒烟第一次月考/);
  assert.ok(examUi.filters.some((f) => /数学/.test(f)));
  await browser.evaluate(`document.getElementById('btn-close-exams').click()`);
  await sleep(150);
  assert.equal(await browser.evaluate(`document.getElementById('exams-view').hidden && document.body.style.overflow === ''`), true, '关闭考试页后恢复页面滚动');
  ok('考试记录：记两次考试 → 趋势图与弱项诊断正常，可关闭返回');

  // 连点 5 次「做对了」
  for (let i = 0; i < 5; i++) {
    await browser.evaluate(`document.getElementById('toast').textContent = ''`);
    await browser.click(`[data-act="practice-correct"][data-qid="${q1}"]`);
    await browser.waitFor(`(document.getElementById('toast')||{}).textContent.includes('做对了')`, 20000);
    await browser.waitFor(`!document.querySelector('.act-wrap.is-busy')`, 20000);
    await sleep(300);
  }
  const afterPractice = await (await fetch(base + 'api/ledger')).json();
  const item = afterPractice.data.questions.find((q) => q.id === q1);
  assert.equal(item.status, 'mastered');
  assert.ok(item.mastery > 0.5);
  assert.equal(afterPractice.data.weekly.graduated, 1);
  ok('5 次「做对了」→ 已掌握、掌握度上升、周报毕业 +1');

  // 待核改判计算失误
  await browser.evaluate(`document.getElementById('review').scrollIntoView({block:'center'})`);
  await sleep(250);
  await browser.click(`[data-act="review-cause-toggle"][data-qid="${q1}"]`);
  await browser.evaluate(`document.getElementById('toast').textContent = ''`);
  await browser.click(`[data-act="review-cause"][data-cause="calc"][data-qid="${q1}"]`);
  await browser.waitFor(`(document.getElementById('toast')||{}).textContent.includes('已改判')`, 20000);
  await browser.waitFor(`!document.querySelector('.act-wrap.is-busy')`, 20000);
  await sleep(400);
  const afterReview = await (await fetch(base + 'api/ledger')).json();
  const reviewed = afterReview.data.questions.find((q) => q.id === q1);
  assert.equal(reviewed.needsReview, false);
  assert.equal(reviewed.cause, 'calc');
  assert.equal(afterReview.data.counts.needsReview, 0);
  ok('待核改判「计算失误」→ 不再待核、错因占比更新');

  // 七套主题 390px 无横向溢出
  for (const theme of THEMES) {
    await browser.setViewport(390, 844, { mobile: true });
    await browser.navigate(base, 500);
    await browser.evaluate(`localStorage.setItem('zf.theme', ${JSON.stringify(theme)})`);
    await browser.reload(700);
    await browser.waitFor(`document.documentElement.getAttribute('data-theme') === ${JSON.stringify(theme)}`);
    const m = await browser.evaluate(`({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth })`);
    assert.equal(m.sw, m.cw, `${theme} 390px 横向溢出：${m.sw} != ${m.cw}`);
  }
  ok('七套主题 390px：scrollWidth == clientWidth');

  assert.equal(browser.consoleErrors.length, 0, 'console error：' + browser.consoleErrors.slice(0, 3).join(' | '));
  assert.equal(browser.pageErrors.length, 0, '未捕获异常：' + browser.pageErrors.slice(0, 3).join(' | '));
  ok('全程 console error = 0、无未捕获 JS 异常');

  console.log(`\nUI 冒烟通过：${passed.length} 项`);
} catch (err) {
  console.error('UI 冒烟失败：', err.message || err);
  process.exitCode = 1;
} finally {
  try { await browser?.close(); } catch {}
  try { server?.kill(); } catch {}
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {}
}
