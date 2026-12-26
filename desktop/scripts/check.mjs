// 一条命令跑完全部检查：Python unittest → Node 单测 → UI 冒烟（找不到浏览器时自动 SKIP）。
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DESKTOP = path.resolve(HERE, '..');
const ROOT = path.resolve(DESKTOP, '..');
const PY = process.env.ZF_PYTHON || 'python';
const NODE_TESTS = fs
  .readdirSync(path.join(DESKTOP, 'test'))
  .filter((f) => f.endsWith('.test.mjs'))
  .sort()
  .map((f) => path.join('test', f));

function step(label, cmd, args, opts = {}) {
  return new Promise((resolve) => {
    console.log(`\n== ${label} ==`);
    const child = spawn(cmd, args, {
      cwd: opts.cwd || DESKTOP,
      env: { ...process.env, ...(opts.env || {}) },
      stdio: 'inherit',
      windowsHide: true,
      // Windows 下 Node 24 直接 spawn npm.cmd 会 EINVAL，必须走 shell
      shell: !!opts.shell,
    });
    child.on('error', (err) => {
      console.error(`${label} 启动失败：${err.message}`);
      resolve(-1);
    });
    child.on('close', (code) => resolve(code ?? -1));
  });
}

const results = [];
results.push([
  'Python unittest',
  await step('Python unittest', PY, ['-m', 'unittest', 'discover', '-s', 'tests'], {
    cwd: path.join(ROOT, 'zhangfang'),
    env: { PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1', PYTHONPATH: path.join(ROOT, 'zhangfang') },
  }),
]);
results.push([
  'Node 单测',
  await step('Node 单测', process.execPath, ['--test', '--test-concurrency=1', ...NODE_TESTS], { cwd: DESKTOP }),
]);
if (process.env.ZF_SKIP_UI !== '1') {
  results.push(['UI 冒烟', await step('UI 冒烟', process.execPath, [path.join('test', 'ui', 'smoke.mjs')], { cwd: DESKTOP })]);
}

console.log('\n== 汇总 ==');
let failed = false;
for (const [name, code] of results) {
  console.log(`${code === 0 ? 'PASS' : 'FAIL'}  ${name}`);
  if (code !== 0) failed = true;
}
process.exit(failed ? 1 : 0);
