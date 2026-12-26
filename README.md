<div align="center">

<img src="https://raw.githubusercontent.com/laihamafangyanhua/cuotizhangfang/main/images/logo.jpg" alt="错题账房" width="128" height="128" />

# 错题账房

**给高中生的本地错题账本：拍照入库 · 自动判因 · 量化提分 · 七套主题看板**

<sub>Local-first wrong-question ledger for high school · Electron + Python + three.js · 数据不出本机</sub>

<br/>

[![Release](https://img.shields.io/badge/release-v0.5.0-8b5cf6?style=flat-square)](https://github.com/laihamafangyanhua/cuotizhangfang/releases/latest)&nbsp;
[![License](https://img.shields.io/badge/license-MIT-22c55e?style=flat-square)](https://github.com/laihamafangyanhua/cuotizhangfang/blob/main/LICENSE)&nbsp;
[![Platform](https://img.shields.io/badge/platform-Windows%2010%2F11%20x64-0078d4?style=flat-square)](https://github.com/laihamafangyanhua/cuotizhangfang/releases/latest)&nbsp;
[![Electron](https://img.shields.io/badge/Electron-45-47848f?style=flat-square)](https://www.electronjs.org/)&nbsp;
[![three.js](https://img.shields.io/badge/three.js-r170-000000?style=flat-square)](https://threejs.org/)&nbsp;
[![Python](https://img.shields.io/badge/Python-3.11%2B-3776ab?style=flat-square)](https://www.python.org/)&nbsp;
[![CI](https://github.com/laihamafangyanhua/cuotizhangfang/actions/workflows/ci.yml/badge.svg)](https://github.com/laihamafangyanhua/cuotizhangfang/actions/workflows/ci.yml)

**[下载安装](#-快速开始)** · **[功能特性](#-功能特性)** · **[七套主题](#-七套主题)** · **[3D 与动效](#-3d-展台与动效)** · **[工作原理](#-工作原理)** · **[从源码运行](#-从源码运行)** · **[常见问题](#-常见问题)**

<br/>

<img src="https://raw.githubusercontent.com/laihamafangyanhua/cuotizhangfang/main/images/demo.gif" alt="错题账房动效演示：自定义光标、按压回弹、切学科、拖拽 3D、切换主题" width="100%" />

<sub>真实录屏：光标划过卡片 → 切换学科标签 → 拖拽 3D 展台 → 从「巫术核心」切到「黑胶唱片封套」</sub>

</div>

<br/>

> **把错题照片丢进一个文件夹，剩下的交给账房。**
> 它会把照片识别成结构化的题目、判清是哪一类错因、算出今天最该先练哪几道，再用一整套好看的看板告诉你「练完有没有变好」。
> **所有数字由程序算好，AI 只负责解释**——模型不许自己算数，也不许编。

## ✨ 功能特性

| | |
|:---|:---|
| 📷 **拍照即入库**<br/><sub>把错题照片丢进「收件夹」（或直接往窗口里拖拽、Ctrl+V 粘贴），视觉大模型自动识别题干、答案、解析、学科与知识点；SHA-256 去重，同一张照片不会重复导入</sub> | 🏷️ **学科分类**<br/><sub>高中九门口径，默认全开、按需开关。识图只认启用的学科，拿不准就归「未分类」而不是硬塞；每道题都能行内「改学科」</sub> |
| 🧭 **五类错因**<br/><sub>概念不懂 / 方法不会 / 计算失误 / 审题漏条件 / 记忆混淆。答案自动复核，低置信、没有作答痕迹的进「待核」交给人确认</sub> | 📈 **提分量化**<br/><sub>每个薄弱点算一个「提分潜力 P = F × W × I」，另有知识点掌握度、复发率、错因结构与周报——今天先做哪两道，直接写在首屏</sub> |
| ✅ **作答闭环**<br/><sub>「又错了 / 做对了」一键记录，掌握度随之上行；连续做对 5 次即视为已掌握，周报里记一笔「毕业」</sub> | 📝 **考试记录**<br/><sub>月考 / 期中 / 周测：得分率趋势、最该补的知识点、反复丢分点、程序提醒，可附试卷照片；日期记不清也能记</sub> |
| 🤖 **AI 解读与对话**<br/><sub>「AI 量化解读」生成四节复盘报告；右侧「分析助手」多轮追问，每轮都注入最新量化快照，不重算、不编数</sub> | 🎨 **七套主题**<br/><sub>巫术核心 / 蓝晒图鉴 / 黑胶唱片封套 / 枯山水 / 新野兽派 / VHS 美学 / 维多利亚植物——配色、下半页版式、光标、氛围、音色整套切换</sub> |
| 🌀 **3D 视效展台**<br/><sub>three.js 实时渲染七件「活」的作品，按住就能拖拽转动、Ctrl + 滚轮缩放；独立成栏，绝不压住看板信息</sub> | 🖱️ **动效与声音**<br/><sub>七套自定义光标、按下去压扁回弹、卡片倾斜与高光描边、指针光斑，以及 WebAudio 现场合成的「噗叽 / 叮 / 嗒」触感音效</sub> |
| 📚 **新手教程**<br/><sub>七步上手向导 + 常见问题速查 + 聚光灯界面导览，每一步都能一键跳到对应设置</sub> | 🔒 **本地优先**<br/><sub>账本、题库、照片全在你自己的文件夹；密钥用 Windows 凭据加密；本地服务只监听 `127.0.0.1`</sub> |

## 🎨 七套主题

不只是换配色——**头部、下半页版式、光标、背景氛围、按压音色，七套各自完整**。

<img src="https://raw.githubusercontent.com/laihamafangyanhua/cuotizhangfang/main/images/stages.jpg" alt="七套主题各自的 3D 展台作品" width="100%" />

| 🪄 **巫术核心** · 月相星盘与黄铜轨道 | 🔷 **黑胶唱片封套** · 33⅓ 转黑胶与唱针 |
|:---:|:---:|
| <img src="https://raw.githubusercontent.com/laihamafangyanhua/cuotizhangfang/main/images/theme-arcana.jpg" alt="巫术核心" width="100%" /> | <img src="https://raw.githubusercontent.com/laihamafangyanhua/cuotizhangfang/main/images/theme-vinyl.jpg" alt="黑胶唱片封套" width="100%" /> |
| <sub>暗夜紫金，尖拱启示牌阵与横线手记，金环法阵光标</sub> | <sub>米黄纸感，Side A / B 曲表，放音乐时唱针落下、唱片加速</sub> |

| 🧪 **蓝晒图鉴** · 蓝图观测标本 | 🪨 **枯山水** · 石组、涟漪与飘叶 |
|:---:|:---:|
| <img src="https://raw.githubusercontent.com/laihamafangyanhua/cuotizhangfang/main/images/theme-cyanotype.jpg" alt="蓝晒图鉴" width="100%" /> | <img src="https://raw.githubusercontent.com/laihamafangyanhua/cuotizhangfang/main/images/theme-zen.jpg" alt="枯山水" width="100%" /> |
| <sub>蓝晒蓝纸、索引长表与页边批注，对焦框光标</sub> | <sub>白砂、石组与三套耙纹，留白即秩序，墨点円相光标</sub> |

| 🟨 **新野兽派** · 碰撞积木与警示条 | 📼 **VHS 美学** · 磁带双卷轴与故障重影 |
|:---:|:---:|
| <img src="https://raw.githubusercontent.com/laihamafangyanhua/cuotizhangfang/main/images/theme-brutal.jpg" alt="新野兽派" width="100%" /> | <img src="https://raw.githubusercontent.com/laihamafangyanhua/cuotizhangfang/main/images/theme-vhs.jpg" alt="VHS 美学" width="100%" /> |
| <sub>荧光撞色、厚黑框硬阴影、滚动跑马灯，方块光标</sub> | <sub>黑底霓虹、扫描线与色散、可装入的磁带仓表，像素十字光标</sub> |

| 🌿 **维多利亚植物** · 玻璃钟罩里的山茶标本 |  |
|:---:|:---:|
| <img src="https://raw.githubusercontent.com/laihamafangyanhua/cuotizhangfang/main/images/theme-botanical.jpg" alt="维多利亚植物" width="100%" /> | <img src="https://raw.githubusercontent.com/laihamafangyanhua/cuotizhangfang/main/images/music.jpg" alt="左下角的背景音乐与动态字幕卡片" width="100%" /> |
| <sub>米纸、淡绿说明栏与金边图版长卷，叶片光标</sub> | <sub>左下角固定一张音乐卡：《糖城月下》逐句歌词 + 卡拉 OK 填充</sub> |

<details>
<summary><b>点开看每套主题的整页——下半页也是七套完全不同的版式</b></summary>
<br/>

| 巫术核心 | 黑胶唱片封套 |
|:---:|:---:|
| <img src="https://raw.githubusercontent.com/laihamafangyanhua/cuotizhangfang/main/images/full-arcana.jpg" alt="巫术核心整页" width="100%" /> | <img src="https://raw.githubusercontent.com/laihamafangyanhua/cuotizhangfang/main/images/full-vinyl.jpg" alt="黑胶唱片封套整页" width="100%" /> |

| 蓝晒图鉴 | 枯山水 |
|:---:|:---:|
| <img src="https://raw.githubusercontent.com/laihamafangyanhua/cuotizhangfang/main/images/full-cyanotype.jpg" alt="蓝晒图鉴整页" width="100%" /> | <img src="https://raw.githubusercontent.com/laihamafangyanhua/cuotizhangfang/main/images/full-zen.jpg" alt="枯山水整页" width="100%" /> |

| 新野兽派 | VHS 美学 |
|:---:|:---:|
| <img src="https://raw.githubusercontent.com/laihamafangyanhua/cuotizhangfang/main/images/full-brutal.jpg" alt="新野兽派整页" width="100%" /> | <img src="https://raw.githubusercontent.com/laihamafangyanhua/cuotizhangfang/main/images/full-vhs.jpg" alt="VHS 美学整页" width="100%" /> |

| 维多利亚植物 | |
|:---:|:---:|
| <img src="https://raw.githubusercontent.com/laihamafangyanhua/cuotizhangfang/main/images/full-botanical.jpg" alt="维多利亚植物整页" width="100%" /> |  |

</details>

## 🌀 3D 展台与动效

- **七件「活」的作品**：黄铜月相星盘、蓝图线框标本、真自转的黑胶唱片、呼吸的枯山石组、弹簧积木与滚动警示条、双卷轴磁带与故障重影、玻璃钟罩里的山茶。带环境光的物理材质、真实投影与辉光，浅色与深色主题各调过一套灯光。
- **可以上手玩**：按住展台拖拽转动（松手带一点惯性，再慢慢回正），Ctrl + 滚轮 / 双指缩放，双击复位；点一下有脉冲，鼠标移动会给场景注入能量。
- **不抢戏**：展台在页面顶部独立成栏，**不覆盖任何文字、数字和按钮**；顶栏「3D」可一键收起；滚出视口或切到后台自动暂停渲染；没有 WebGL 时静默退回 2D。
- **动效是一层「手感」**：自定义光标在按钮上会变形贴合、按下压扁回弹；卡片随鼠标轻微 3D 倾斜并浮起一圈高光；每套主题背后有一层很淡的动态氛围（星尘 / 蓝图网格 / 落叶砂纹 / 几何色块 / 扫描噪声 / 花粉落瓣）。
- **声音是现场合成的**：「噗叽」按压、「叮」开关、「嗒」切学科，全部由 WebAudio 生成，不加载任何音频文件；第一次点击页面后才会出声，顶栏「音效」一键静音，音量可调。
- **每一项都能单独关**：设置页「动效与声音」卡片，改了立即生效、自动记住；系统开启「减弱动态效果」时，光标、氛围与动效自动关闭（音效不受影响）。

## 📊 看板会告诉你什么

| 今日速览，首屏就能行动 | 考试记录：趋势与弱项诊断 |
|:---:|:---:|
| <img src="https://raw.githubusercontent.com/laihamafangyanhua/cuotizhangfang/main/images/quick.jpg" alt="首屏：错题总数、复习中、待核、本周提分 Top3 与行动按钮" width="100%" /> | <img src="https://raw.githubusercontent.com/laihamafangyanhua/cuotizhangfang/main/images/exams.jpg" alt="考试记录：得分率趋势、量化诊断、反复丢分的知识点" width="100%" /> |
| <sub>错题总数 / 复习中 / 已掌握 / 待核，本周提分 Top3（潜力 P），「去核对 2 道待核」「看提分 Top3」一键直达</sub> | <sub>按时间从早到晚画得分率，实心点精确日期、空心点是只记了月份的考试；右侧是程序算好的诊断，不靠模型</sub> |

| 设置：一页搞定路径、密钥、九门开关 | 新手教程：七步上手 + 聚光灯导览 |
|:---:|:---:|
| <img src="https://raw.githubusercontent.com/laihamafangyanhua/cuotizhangfang/main/images/settings.jpg" alt="账房设置页" width="100%" /> | <img src="https://raw.githubusercontent.com/laihamafangyanhua/cuotizhangfang/main/images/tutorial.jpg" alt="新手使用教程" width="100%" /> |
| <sub>数据目录、错题收件夹、九门学科开关、同步与运行环境、视觉模型配置、动效与声音，全在一页；密钥只进系统凭据</sub> | <sub>收件夹 → 一把 Key → 同步 → 判因 → 看板 → AI 分析 → 考试记录，每一步都有直达按钮</sub> |

### 提分潜力 P = F × W × I

| | 含义 | 怎么来的 |
|:---:|:---|:---|
| **F** | 出现频率 | 近 N 天新增题数 + 复发次数 |
| **W** | 分值权重 | 该知识点题目的分值相对全局平均分的比值（没有分值的题按难度星级折算） |
| **I** | 可改进性 | 失误类错因（计算、审题、记忆混淆）占比越高，越容易靠针对性练习补回来 |

**P 越高，越该先补。** 另外还有带先验的知识点掌握度 `(做对 + 1.6) / (总次数 + 8)`（一次做对不会直接算 100%）、复发率、五类错因占比与周报——全部由 Python 确定性计算，AI 只读不算。

## 🚀 快速开始

### 运行环境

- Windows 10 / 11（64 位）
- **Python 3.11+，并安装 Pillow**：`pip install pillow`（安装包不内置 Python，识图与判因引擎在本地跑）
- 一把**支持看图**的大模型 API Key（智谱 GLM-4.5V、通义千问视觉、豆包视觉、Kimi 视觉、任意 OpenAI 兼容接口，或本机 Ollama）

### 三步上手

| 1️⃣ 选文件夹 | 2️⃣ 填一把 Key | 3️⃣ 点「同步」 |
|:---:|:---:|:---:|
| 在设置里指定「账房数据保存目录」和「错题收件夹」；也可以直接往窗口里拖照片 | 供应商 → 模型 → Key，「测试连接」通过即可。Key 用 Windows 凭据加密存在本机 | 照片识别入库 → 自动判因 → 导出账本，看板刷新；之后开着软件就会定时同步 |

### 下载

到 [**Releases**](https://github.com/laihamafangyanhua/cuotizhangfang/releases/latest) 页面任选其一：

| | 便携版 `cuotizhangfang-<版本>-portable.exe` | 安装版 `cuotizhangfang-<版本>-setup.exe` |
|:---|:---|:---|
| 适合 | U 盘带走、不想安装 | 长期用在一台电脑上 |
| 数据位置 | exe 同级的 `错题账房数据/` 文件夹 | `%APPDATA%\错题账房\` |
| 安装 | 免安装，双击即用 | 可选安装目录，创建桌面与开始菜单快捷方式 |

> 便携版把 exe 和 `错题账房数据/` 文件夹一起拷走就是全部；换电脑后重新填一次 Key 即可（密钥绑定 Windows 用户，这是故意的）。

## 🧠 工作原理

```mermaid
flowchart TD
    A["错题照片<br/>收件夹 / 拖拽 / 粘贴"] --> B["watcher<br/>轮询 · 压缩 · 去重"]
    B --> C["视觉大模型<br/>题干 / 答案 / 解析 / 学科"]
    C --> D[("自有题库<br/>questions.db")]
    D --> E["classifier<br/>五类错因 · 待核"]
    E --> F[("ledger.db")]
    F --> Q["quant<br/>P=F×W×I · 掌握度 · 复发率"]
    F --> G["exporter<br/>shared/：ledger.json<br/>账本.md · 周报"]
    K["考试记录<br/>exams/ 独立 JSON"] --> I["错题账房看板<br/>Electron · 七套主题 · 3D"]
    G --> I
    Q --> I
    I -. "只读的量化快照" .-> J["AI 解读 / 分析助手"]
```

核心原则：**数字归程序，解释归模型。** 识图、判因、写解释交给大模型；P/F/W/I、掌握度、复发率、错因占比、周报全部由 Python 确定性计算，模型只拿到算好的快照，不允许自己算数。

- **完全独立**：不依赖任何第三方错题本服务、数据库或浏览器插件；Electron 壳 + 本地 `127.0.0.1` 服务 + Python 引擎（`zhangfang/`）+ SQLite。
- **可导出、可交接**：`shared/` 里持续生成 `ledger.json`、`账本.md`、`薄弱点汇总.md`、`待核清单.md` 与周报，你可以在任何地方读它们，也可以只把这个文件夹交给别的 AI 助手——**不需要交出 API Key**。

## 🔧 从源码运行

把仓库克隆到本地，进入 `desktop/` 目录：

```bash
cd desktop
npm install
npm start              # 开发：打开窗口
npm run start:web      # 只起本地服务：http://127.0.0.1:38880/
npm run check          # Python 单测 + Node 单测 + 无头浏览器 UI 冒烟，一条命令全跑
npm run dist           # 打包：NSIS 安装包 + 便携版
```

- Node.js ≥ 22.13，Python 3.11+（只依赖 Pillow，其余标准库；HEIC 可选 `pillow-heif`）
- 识图 / 判因引擎是纯 Python，可以脱离界面单独用：`python -m zhangfang --help`
- 想加一套主题、改一版 3D、调一种音色？看 [`docs/错题账房-开发文档.md`](https://github.com/laihamafangyanhua/cuotizhangfang/blob/main/docs/%E9%94%99%E9%A2%98%E8%B4%A6%E6%88%BF-%E5%BC%80%E5%8F%91%E6%96%87%E6%A1%A3.md)，贡献约定见 [`CONTRIBUTING.md`](https://github.com/laihamafangyanhua/cuotizhangfang/blob/main/CONTRIBUTING.md)

## 🔒 隐私与安全

- **数据不出本机**：账本、题库、照片都在你指定的文件夹里；唯一的网络请求是发给**你自己配置的**视觉模型接口（外部地址强制 HTTPS）。
- **密钥不明文**：API Key 用 Electron `safeStorage`（Windows DPAPI）加密存成 `secret.json`，`config.toml` 里只写 `env:ZHANGFANG_LLM_API_KEY`，通过子进程环境变量注入，**不回传给前端页面**。
- **本地服务有门禁**：只监听 `127.0.0.1`；写接口同时校验 Host、Origin 与自定义头 `X-Zhangfang-Client`，别的网页调不动它。
- **AI 不碰原始秘密**：模型只收到照片与判因所需的文本；分析助手每轮只读程序算好的量化快照。

## 🗺️ 路线图

- [x] 拍照入库 · 五类判因 · 待核处理 · 作答闭环 · 提分量化与周报
- [x] 九门学科分类、开关与行内改学科
- [x] 考试记录独立模块（趋势 / 弱项 / 错因 / 提醒 / AI 复盘）
- [x] AI 量化解读与多轮分析助手
- [x] 七套主题 + 3D 展台 + 动效与声音
- [ ] PyInstaller 单文件，免装 Python
- [ ] 二维码手机上传照片
- [ ] Ollama 本地视觉模型引导
- [ ] 试卷 OCR 自动拆分错题
- [ ] 移动端 / 安卓端（待定）

## 🤝 贡献

欢迎 Issue 与 Pull Request。提交前请跑一遍 `npm run check`，保持全绿。

- 注释、文档与提交信息使用简体中文
- Python 侧标准库优先，第三方只允许 Pillow；测试离线 mock，不依赖真 AI
- **数字归程序，解释归模型**——任何新功能都别让模型自己算数

更细的约定见 [`CONTRIBUTING.md`](https://github.com/laihamafangyanhua/cuotizhangfang/blob/main/CONTRIBUTING.md) 与 [`docs/错题账房-开发文档.md`](https://github.com/laihamafangyanhua/cuotizhangfang/blob/main/docs/%E9%94%99%E9%A2%98%E8%B4%A6%E6%88%BF-%E5%BC%80%E5%8F%91%E6%96%87%E6%A1%A3.md)。如果这个项目对你有帮助，欢迎点一个 ⭐ Star。

## ❓ 常见问题

<details>
<summary><b>打开是 16 道假题？</b></summary>

那是演示数据（会记住选择，刷新不丢）。去设置配好路径和视觉模型 Key 后点「立即同步」，或点「退出演示 · 读真实账本」。
</details>

<details>
<summary><b>拖了照片提示「自动同步未全部完成」？</b></summary>

照片已经落进收件夹，只是还没配 Key 或模型不支持看图。填好 Key 再点同步即可，不用重新拖。
</details>

<details>
<summary><b>模型把数学题判成物理？</b></summary>

先在设置「学科显示」里关掉不考的科目——关掉的学科识图根本不会选；仍判错就点该题行内「改学科」。学科把握低的题会进「未分类」，不会被硬塞进别的科目。
</details>

<details>
<summary><b>没有声音？鼠标变成了奇怪的形状？</b></summary>

浏览器要求先点一下页面才允许出声；不习惯自定义光标，去设置「动效与声音」关掉即可。嫌动效眼花或电脑发烫，关掉「氛围特效」「卡片倾斜」，或点顶栏「3D」收起展台。
</details>

<details>
<summary><b>换了电脑 Key 不见了？</b></summary>

正常的安全机制：密钥用 Windows 凭据加密，绑定当前系统用户，重填一次即可。
</details>

<details>
<summary><b>3D 展台会挡住内容吗？</b></summary>

不会。展台在页面顶部独立成栏，不叠在看板卡片上；不想要可以点顶栏「3D」整栏收起。
</details>

更多见 [`docs/使用教程.md`](https://github.com/laihamafangyanhua/cuotizhangfang/blob/main/docs/%E4%BD%BF%E7%94%A8%E6%95%99%E7%A8%8B.md)，软件内也有交互式教程（右上角 `?`，或快捷键 `?` / `F1`）。

## 📄 开源协议

**MIT License** © 2026 糖果城的小母牛 —— 见 [LICENSE](https://github.com/laihamafangyanhua/cuotizhangfang/blob/main/LICENSE)。

| 组件 | 协议 |
|:---|:---|
| [Electron](https://www.electronjs.org/) | MIT |
| [three.js](https://threejs.org/) 及其官方 addons | MIT |
| 思源宋体 / 思源黑体（Noto Serif SC / Noto Sans SC）、[JetBrains Mono](https://www.jetbrains.com/lp/mono/) | SIL Open Font License 1.1 |

<sub>更新记录见 <a href="CHANGELOG.md">CHANGELOG.md</a> · 本页截图与录屏均来自 v0.5.0 的演示数据</sub>
