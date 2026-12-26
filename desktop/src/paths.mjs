// 路径解析层：唯一决定"东西到底存在哪"的地方（参考 data-ledger 的 src/paths.mjs）
//
//   ASSET_DIR  代码与静态资源（ui/、package.json）—— 只读，打包后在 app.asar 里
//   DATA_DIR   数据目录（shared/、ledger.json、config.toml）—— 必须可写
//
// 便携版：数据跟着 exe 走（PORTABLE_EXECUTABLE_DIR，不是 execPath —— portable 会先解压到 %TEMP%）
// 安装版：数据放 %APPDATA%\错题账房（卸载程序不会连坐数据）
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));

export const IS_ELECTRON = !!process.versions.electron;
export const IS_PACKAGED = IS_ELECTRON && !process.defaultApp;
export const ASSET_DIR = path.resolve(HERE, '..');

function canWrite(dir) {
  try {
    fs.mkdirSync(dir, { recursive: true });
    const probe = path.join(dir, `.write-probe-${process.pid}`);
    fs.writeFileSync(probe, 'ok');
    fs.unlinkSync(probe);
    return true;
  } catch {
    return false;
  }
}

export function portableExeDir() {
  const dir = process.env.PORTABLE_EXECUTABLE_DIR;
  if (!dir || !path.isAbsolute(dir)) return '';
  return path.resolve(dir);
}

function appDataDir() {
  return path.join(
    process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'),
    '错题账房'
  );
}

/** 纯决策：只回答"该用哪种形态"，不做 IO，方便单测。 */
export function planDataDir({ custom, isPackaged, portableDir, execPath, appData }) {
  if (custom) return { mode: 'custom', dir: path.resolve(custom) };
  if (!isPackaged) return { mode: 'dev', dir: path.join(ASSET_DIR, '.dev-data') };
  if (portableDir) {
    return { mode: 'portable', dir: path.join(portableDir, '错题账房数据'), exeDir: portableDir };
  }
  return { mode: 'installed', dir: appData || appDataDir(), exeDir: path.dirname(execPath) };
}

function resolveDataDir() {
  const plan = planDataDir({
    custom: process.env.ZHANGFANG_DATA || '',
    isPackaged: IS_PACKAGED,
    portableDir: portableExeDir(),
    execPath: process.execPath,
  });

  if (plan.mode === 'installed') {
    fs.mkdirSync(plan.dir, { recursive: true });
    return {
      dir: plan.dir,
      mode: 'installed',
      reason: '安装版：数据存在用户目录，卸载程序不会删掉它',
      blocked: null,
    };
  }

  if (plan.mode === 'portable') {
    if (canWrite(plan.dir)) {
      return {
        dir: plan.dir,
        mode: 'portable',
        reason: '便携版：数据与程序放在同一文件夹，整个目录可拷走',
        blocked: null,
      };
    }
    const appData = appDataDir();
    if (canWrite(appData)) {
      return {
        dir: appData,
        mode: 'appdata',
        reason:
          `程序所在文件夹没有写权限（${plan.exeDir}），数据已改存到用户目录。\n` +
          '如果希望整个文件夹可以拷走，请把程序移到有写权限的目录（比如 D 盘自建的文件夹）。',
        blocked: plan.exeDir,
      };
    }
    throw new Error(`找不到可写的数据目录：${plan.dir} 与 ${appData} 都写不进去。`);
  }

  fs.mkdirSync(plan.dir, { recursive: true });
  return {
    dir: plan.dir,
    mode: plan.mode,
    reason: plan.mode === 'custom' ? '由环境变量 ZHANGFANG_DATA 指定' : '开发模式：数据放在 desktop/.dev-data',
    blocked: null,
  };
}

const DATA_INFO = resolveDataDir();
export const DATA_DIR = DATA_INFO.dir;

export function dataLocationInfo() {
  return {
    dir: DATA_DIR,
    mode: DATA_INFO.mode,
    reason: DATA_INFO.reason,
    blocked: DATA_INFO.blocked,
    portable: DATA_INFO.mode === 'portable',
    dev: DATA_INFO.mode === 'dev',
    assetDir: ASSET_DIR,
    isPackaged: IS_PACKAGED,
  };
}
