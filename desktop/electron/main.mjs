// Electron 主进程：把本地看板服务包装成桌面应用（参考 data-ledger 的 electron/main.mjs）
//
// 用户要的形态：
//   · 双击 exe → 直接出窗口，不是先开浏览器
//   · 便携版数据跟着 exe 走；安装版数据在 %APPDATA%\错题账房
//   · 重复双击 → 聚焦已有窗口
//   · 窗口加载 http://127.0.0.1:<port>/（账房看板）；完全独立运行，不依赖外部服务
import { app, BrowserWindow, Menu, shell, dialog, screen } from 'electron';
import path from 'node:path';
import fs from 'node:fs';
import net from 'node:net';

import { ASSET_DIR, DATA_DIR, dataLocationInfo } from '../src/paths.mjs';

app.setName('错题账房');

// Electron 自己的 userData 也收进数据目录，保证便携版"整个文件夹拷走"
try {
  const electronData = path.join(DATA_DIR, 'electron');
  fs.mkdirSync(electronData, { recursive: true });
  app.setPath('userData', electronData);
  app.setPath('sessionData', electronData);
} catch {
  /* 设置不了就沿用默认位置 */
}

/** @type {BrowserWindow|null} */
let win = null;
let actualPort = null;
let quitting = false;

const DEFAULT_PORT = 38880;
const WINDOW_STATE_FILE = path.join(DATA_DIR, 'window-state.json');

function readBrand() {
  try {
    return JSON.parse(fs.readFileSync(path.join(ASSET_DIR, 'ui', 'assets', 'brand.json'), 'utf8'));
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------- 单实例

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
  process.exit(0);
}
app.on('second-instance', () => {
  if (win) {
    if (win.isMinimized()) win.restore();
    if (!win.isVisible()) win.show();
    win.focus();
  }
});

// ---------------------------------------------------------------- 窗口状态

function readWindowState() {
  const fallback = { width: 1440, height: 940, x: undefined, y: undefined, maximized: false };
  try {
    const state = JSON.parse(fs.readFileSync(WINDOW_STATE_FILE, 'utf8'));
    if (!Number.isFinite(state.width) || !Number.isFinite(state.height)) return fallback;
    if (state.width < 900 || state.height < 620) return fallback;
    if (Number.isFinite(state.x) && Number.isFinite(state.y)) {
      const visible = screen.getAllDisplays().some(
        (display) =>
          state.x < display.bounds.x + display.bounds.width &&
          state.x + state.width > display.bounds.x &&
          state.y < display.bounds.y + display.bounds.height &&
          state.y + state.height > display.bounds.y
      );
      if (!visible) return { ...fallback, width: state.width, height: state.height, maximized: !!state.maximized };
    }
    return { ...fallback, ...state };
  } catch {
    return fallback;
  }
}

function saveWindowState() {
  if (!win) return;
  try {
    const bounds = win.getNormalBounds ? win.getNormalBounds() : win.getBounds();
    fs.writeFileSync(
      WINDOW_STATE_FILE,
      JSON.stringify({ ...bounds, maximized: win.isMaximized() }, null, 2),
      'utf8'
    );
  } catch {
    /* 存不了就算了 */
  }
}

// ---------------------------------------------------------------- 端口

function findFreePort(preferred, tries = 30) {
  return new Promise((resolve, reject) => {
    let port = preferred;
    let remaining = tries;
    const attempt = () => {
      const srv = net.createServer();
      srv.unref();
      srv.on('error', (error) => {
        if (error.code === 'EADDRINUSE' && remaining-- > 0) {
          port += 1;
          attempt();
        } else {
          reject(error);
        }
      });
      srv.listen(port, '127.0.0.1', () => {
        const found = srv.address().port;
        srv.close(() => resolve(found));
      });
    };
    attempt();
  });
}

// ---------------------------------------------------------------- 启动日志

function logStartup(message) {
  const line = `[${new Date().toISOString()}] ${message}\n`;
  try {
    const file = path.join(DATA_DIR, 'startup.log');
    fs.appendFileSync(file, line, 'utf8');
    if (fs.statSync(file).size > 200 * 1024) {
      const lines = fs.readFileSync(file, 'utf8').split('\n').slice(-200);
      fs.writeFileSync(file, lines.join('\n'), 'utf8');
    }
  } catch {
    /* 日志写不了就算了 */
  }
  console.log(line.trim());
}

process.on('uncaughtException', (error) => logStartup(`未捕获异常: ${error.message}\n${error.stack || ''}`));
process.on('unhandledRejection', (reason) => logStartup(`未处理的 Promise 拒绝: ${reason}`));

// ---------------------------------------------------------------- 菜单

function buildMenu() {
  const brand = readBrand();
  const template = [
    {
      label: '文件',
      submenu: [
        {
          label: '在浏览器中打开看板',
          click: () => {
            if (actualPort) shell.openExternal(`http://127.0.0.1:${actualPort}/`);
          },
        },
        {
          label: '打开数据文件夹',
          click: () => shell.openPath(DATA_DIR),
        },
        { type: 'separator' },
        { label: '退出', role: 'quit' },
      ],
    },
    {
      label: '编辑',
      submenu: [
        { label: '撤销', role: 'undo' },
        { label: '重做', role: 'redo' },
        { type: 'separator' },
        { label: '剪切', role: 'cut' },
        { label: '复制', role: 'copy' },
        { label: '粘贴', role: 'paste' },
        { label: '全选', role: 'selectAll' },
      ],
    },
    {
      label: '视图',
      submenu: [
        { label: '刷新', role: 'reload' },
        { label: '强制刷新', role: 'forceReload' },
        { type: 'separator' },
        { label: '放大', role: 'zoomIn' },
        { label: '缩小', role: 'zoomOut' },
        { label: '实际大小', role: 'resetZoom' },
        { type: 'separator' },
        { label: '全屏', role: 'togglefullscreen' },
        { label: '开发者工具', role: 'toggleDevTools' },
      ],
    },
    {
      label: '帮助',
      submenu: [
        {
          label: `关于错题账房（${brand?.fingerprint || '防伪码未生成'}）`,
          click: () => {
            const info = dataLocationInfo();
            dialog
              .showMessageBox(win, {
                type: 'info',
                title: '关于错题账房',
                message: `错题账房 · ${brand?.brandId || '糖果城的小母牛'}`,
                detail: [
                  `版本：${app.getVersion()}`,
                  `防伪码：${brand?.fingerprint || '—'}`,
                  `Electron：${process.versions.electron} ｜ Chrome：${process.versions.chrome}`,
                  '',
                  `数据目录：${info.dir}`,
                  `存放方式：${info.reason}`,
                  '',
                  info.portable
                    ? '便携版：整个文件夹可以直接拷到别的电脑上用。'
                    : '安装版：数据存在用户目录，卸载程序不会删掉它。',
                ].join('\n'),
                buttons: ['好'],
                noLink: true,
              })
              .catch(() => {});
          },
        },
        {
          label: '打开数据文件夹',
          click: () => shell.openPath(DATA_DIR),
        },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

// ---------------------------------------------------------------- 窗口

function createWindow(port) {
  const state = readWindowState();
  win = new BrowserWindow({
    width: state.width,
    height: state.height,
    x: state.x,
    y: state.y,
    minWidth: 1024,
    minHeight: 680,
    show: false,
    backgroundColor: '#f4ecdc',
    title: `错题账房 · ${readBrand()?.brandId || '糖果城的小母牛'}`,
    icon: path.join(ASSET_DIR, 'build', 'icon.ico'),
    autoHideMenuBar: true,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      webSecurity: true,
      spellcheck: false,
    },
  });

  if (state.maximized) win.maximize();
  win.loadURL(`http://127.0.0.1:${port}/`);

  win.once('ready-to-show', () => {
    win.show();
    if (process.env.ZHANGFANG_DEVTOOLS === '1') win.webContents.openDevTools({ mode: 'detach' });
  });

  win.webContents.setWindowOpenHandler(({ url }) => {
    const local = new RegExp(`^http://127\\.0\\.0\\.1:${port}/`).test(url);
    if (!local) {
      if (/^https?:/i.test(url)) shell.openExternal(url);
      return { action: 'deny' };
    }
    return { action: 'allow' };
  });

  win.on('close', () => {
    saveWindowState();
    if (!quitting) quitting = true;
  });
  win.on('closed', () => {
    win = null;
  });
  return win;
}

// ---------------------------------------------------------------- 启动

async function bootstrap() {
  if (process.argv.includes('--check-paths')) {
    console.log(
      JSON.stringify(
        {
          app: '错题账房',
          version: app.getVersion(),
          brand: readBrand(),
          ...dataLocationInfo(),
          resourcesPath: process.resourcesPath,
          execPath: process.execPath,
          appIsPackaged: app.isPackaged,
          electron: process.versions.electron,
        },
        null,
        2
      )
    );
    app.exit(0);
    return;
  }

  logStartup('=== 应用启动 ===');
  logStartup(`execPath: ${process.execPath}`);
  logStartup(`DATA_DIR: ${DATA_DIR}`);

  try {
    const port = await findFreePort(DEFAULT_PORT);
    const { startServer } = await import('../src/server.mjs');
    await startServer(port);
    actualPort = port;
    logStartup(`看板服务：http://127.0.0.1:${port}/`);
    buildMenu();
    createWindow(port);
  } catch (error) {
    logStartup(`启动失败: ${error?.stack || error}`);
    dialog.showErrorBox('错题账房启动失败', String(error?.message || error));
    app.quit();
  }
}

app.whenReady().then(bootstrap);

app.on('window-all-closed', () => {
  app.quit();
});
