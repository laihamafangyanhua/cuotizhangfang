// 无窗口启动（开发 / 截图 / 浏览器直接用）：node src/main.mjs [--port 38880] [--no-open]
import { exec } from 'node:child_process';
import { startServer } from './server.mjs';

const args = process.argv.slice(2);
const portIndex = args.indexOf('--port');
const port = portIndex >= 0 ? Number(args[portIndex + 1]) : Number(process.env.ZHANGFANG_PORT) || 38880;
const noOpen = args.includes('--no-open');

const server = await startServer(port);
const url = `http://127.0.0.1:${port}/`;
console.log(`错题账房看板：${url}`);

if (!noOpen) {
  const cmd =
    process.platform === 'win32' ? `start "" "${url}"`
      : process.platform === 'darwin' ? `open "${url}"`
        : `xdg-open "${url}"`;
  exec(cmd, () => {});
}

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => server.close(() => process.exit(0)));
}
