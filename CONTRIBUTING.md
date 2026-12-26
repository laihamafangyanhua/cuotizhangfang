# 参与贡献（CONTRIBUTING）

感谢你愿意来改进「错题账房」。Issue 和 Pull Request 都欢迎。

## 提 Issue 前

- 先翻一遍 [`docs/使用教程.md`](docs/使用教程.md) 和 README 的「常见问题」。
- Bug 反馈尽量附上：系统版本、运行方式（安装包 / 便携版 / 源码）、操作步骤、报错原文（**截图里记得抹掉 API Key 和个人路径**）。
- 功能建议说清楚使用场景就好，不一定要给出实现方案。

## 本地开发与自检

```bash
# 1. Python 引擎单测（离线 mock，不依赖真实大模型）
cd zhangfang
python -m unittest discover -s tests

# 2. 桌面端：Node 单测 + 无头浏览器 UI 冒烟 + 上面这套 Python 单测
cd ../desktop
npm install
npm run check
```

提交前请保证 `npm run check` 全绿。CI 会在 Windows 上自动跑同一条命令。

## 代码约定

- **语言**：注释、文档、提交信息用简体中文；用户可见文案也用简体中文。
- **依赖克制**：Python 侧标准库优先，第三方只允许 Pillow（HEIC 可选 `pillow-heif`），测试一律离线 mock，**不依赖真 AI、不联网**。
- **安全红线**：
  - API Key 只进 `secret.json`（Electron `safeStorage` 加密），绝不写进 `settings.json`、`config.toml` 明文或日志，绝不回传前端；
  - 本地服务只监听 `127.0.0.1`，写接口保留 Host / Origin / `X-Zhangfang-Client` 校验；
  - 模型输出在前端用纯 DOM `textContent` 渲染，不拼 `innerHTML`。
- **核心原则：数字归程序，解释归模型**。P/F/W/I、掌握度、复发率、错因占比、周报全部由 Python 确定性计算；新增 AI 功能时也只把算好的结果喂给模型，不要让模型自己算数。
- **看板七套主题**：新增模块时七套主题都要能看、能点，不能压字或横向溢出；装饰性元素（3D、动效）不能盖住文字和按钮。

## 提交 PR 的小建议

- 一个 PR 只讲一件事，改动越聚焦越容易合入。
- 改了用户能感知的行为，请同步更新 [`CHANGELOG.md`](CHANGELOG.md)（放在顶部新版本条目下）和 [`README.md`](README.md)（如涉及功能说明）。
- 改了 `docs/` 或教程文案，顺手确认软件内「? 教程」里的说法一致。
