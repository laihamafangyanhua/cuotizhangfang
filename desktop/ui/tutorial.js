/* 错题账房 · 新手使用教程（五步向导 + 常见问题速查 + 聚光灯界面导览）
 * 所有文案均由本地代码常量生成，使用 DOM textContent 安全渲染。
 */
(function () {
  'use strict';

  var $ = function (id) { return document.getElementById(id); };
  var LS_KEY = 'zf.tutorialSeen';

  // ---------------------------------------------------------------- 文案

  var STEPS = [
    {
      kicker: '第 1 步 · 照片从哪里来',
      title: '错题照片放进「收件夹」文件夹',
      paras: [
        '错题账房不是去别处翻数据，而是盯着**一个你自己指定的文件夹**（叫「收件夹」或 inbox）。弟弟平时用扫描王拍错题、或者相册里攒的错题截图，统一丢进这个文件夹就行。',
        '支持 JPG / PNG / WEBP / BMP / HEIC 格式。每次同步后，已经入库成功的原图会自动移到 `shared/photos` 归档，收件夹腾空，同一张图也不会重复导入。'
      ],
      noteTitle: '是谁在“看图识字”？',
      note: '**就是咱们自己设置的视觉大模型**，不需要额外装任何第三方错题本软件。后台 Python 脚本把照片压缩去重后，直接发给支持看图片的模型识别出题干、答案、知识点，存进软件自己的题库 `data/questions.db`。',
      action: { label: '带我去设置选收件夹 →', kind: 'settings', inputId: 'set-inboxDir', cardId: 'st-card-paths' }
    },
    {
      kicker: '第 2 步 · 只需一把钥匙',
      title: '在「设置」里选好文件夹、填一把视觉模型 Key',
      bullets: [
        '**两个文件夹**：「账房数据保存目录」是题库和账本存哪、看板从哪读，两个自动对齐；「错题图片收件夹」是照片往哪扔。题库自动建在数据目录下的 `data/questions.db`，不用你手动准备。',
        '**一把 Key 全搞定**：在设置页「视觉大模型配置」里选供应商（智谱 GLM / 通义千问视觉 / 豆包视觉 / 自定义中转站等），填接口地址和 **支持看图片的模型名**，再填这一家模型的 API Key。',
        '这**同一套模型与 Key** 同时负责：把照片认成题、判五类错因、复核答案、以及看板上的 AI 量化解读——只填一次，不用到处配。',
        '**学科显示（默认高中九门）**：同页可以勾选弟弟实际在学的科目（九科全开 / 理科 + 英语 一键切换）。关掉的学科不会再看板标签里出现，识图、判因、导出也不会再归到这些学科，模型不会再把生物题判成历史。'
      ],
      noteTitle: '密钥安全吗？',
      note: '密钥用 Windows 系统凭据加密单独存进 `secret.json`，写进 `config.toml` 的只是 `env:` 引用，界面也不会回显完整原文。选模型时务必确认它**支持图片输入**（名字里通常带 V / VL / vision），纯文字模型认不出照片。',
      action: { label: '带我去设置填视觉模型密钥 →', kind: 'settings', inputId: 'set-llm-apikey', cardId: 'st-card-llm' }
    },
    {
      kicker: '第 3 步 · 一键流水线',
      title: '点一下「同步」，剩下交给后台跑',
      paras: [
        '配好后点页面上的 **「立即同步」**（或顶栏「同步」）。它会连着跑四步：扫收件夹 → 视觉大模型直接看图识题写入自有题库 → 同一个模型判五类错因（没作答痕迹或把握不大的放进「待核」）→ 算出提分潜力并写出 `ledger.json`。',
        '跑的时候「同步记录」面板会实时滚动每一步结果，跑完看板自动从演示数据切换成你的真账本。你也可以在设置里开启「定时自动同步」。'
      ],
      noteTitle: '「同步」和旁边的「重读」有什么区别？',
      note: '**同步** = 跑后台流水线，处理新照片并生成新账本；**重读** = 只把已经生成好的 `ledger.json` 重新读一遍显示（适合你在别处手动更新过账本时）。',
      action: { label: '带我去指一下「立即同步」按钮 →', kind: 'highlight', targetId: 'bar-btn-sync' }
    },
    {
      kicker: '第 4 步 · 看懂七套风格看板',
      title: '换主题不只是换色，下半页版式整套换',
      bullets: [
        '默认是**巫术核心**（尖拱牌阵、月相点带、横线手记）；右上角主题菜单还能切成蓝晒索引长表、黑胶曲表与圆标、枯山水散落石组、新野兽派厚框碰撞块、VHS 磁带仓、植物图版长卷，浏览器/客户端会记住你的选择。',
        '重点看四件事：**薄弱点/提分 Top**（点牌或行能看证据）、**五类错因分布**（概念不懂 / 方法不会 / 计算失误 / 审题漏条件 / 记忆混淆）、**待核清单**（需要你或家长人工确认答案/判因的题）、**最近错题检索与翻页**。',
        'P = F × W × I 是**提分潜力**：F 是近期出错/复发频次，W 是分值权重，I 是可改进性（计算/审题失误占比高就更易短期提分）。复发率只对做对满 5 次的知识点统计，样本不足不代表没问题。',
        '**学科分类标签**：页面最上方是「全部 + 高中九门」标签，每个标签带着当前题数。点「数学 / 物理 / 化学…」整个看板（错题数、今日速览、薄弱点、错因、待核、最近错题）都只显示这一科，点「全部」回来；末尾「⚙ 学科显示」直达设置里的开关。'
      ],
      noteTitle: '怎么确认看到的是真数据？',
      note: '左上角胶囊写着「演示数据（不是真实账本）」就是在看内置假数据；同步成功后会变成「本地账本 · shared/ledger.json」。「待核」里的题建议优先清掉，判因才准。',
      action: { label: '知道了，去看看主题菜单 →', kind: 'highlight', targetId: 'theme-trigger' }
    },
    {
      kicker: '第 5 步 · 大模型帮你做复盘',
      title: '点「AI 量化解读」，让模型读你后台的量化数据',
      paras: [
        '很多 AI 工具只看一两道题。这里的 **「AI 量化解读」** 是让大模型读后台已经算好的整本账：**薄弱点 P/F/W/I、知识点掌握度、复发率、五类错因占比、各科对比、本周增减变化**，再加上掌握度最低的一批错题的**具体错在哪一步**。',
        '我们给模型定了硬规矩：数字都是程序算好的，它只负责把数字翻译成人话和安排计划，不许自己重算。报告固定给四节：**整体盘面、优先攻克的提分点、分科与错因动作、接下来 7 天清单**。'
      ],
      noteTitle: '透明可核对 + 省额度',
      note: '生成后点「查看模型看到的数据」，能逐字核对喂给模型的全部数字（不含密钥）。还没真实账本时可点「演示数据试算」体验，不会覆盖你的真实报告。「同步后自动 AI 分析」默认关闭，需要自动出报告再去设置勾选。',
      action: { label: '去打开 AI 量化解读面板 →', kind: 'openAi' }
    },
    {
      kicker: '第 6 步 · 跟账本聊起来',
      title: '右侧「💬 分析助手」，带着算好的账本随时追问',
      paras: [
        '「AI 量化解读」是一次性出四段报告；**「💬 分析助手」** 是能来回追问的对话窗口。它和报告读的是**同一份后台量化快照**：P/F/W/I、掌握度、复发率、错因分布、周报、待核清单，还有掌握度最低那批错题的具体卡点。',
        '比如直接问「现在最该先攻哪几个知识点」「我的错因主要是不会还是不稳」「哪些题还要人工核对」「帮我排个 7 天计划」，它会照着算好的数字给具体动作，不自己瞎算、也不编。'
      ],
      bullets: [
        '**透明可核对**：点「查看模型读到的数据」，能逐字看到这一轮喂给模型的全部量化数据（不含密钥）。',
        '**流式 + 多轮**：回答边生成边显示，支持追问和上下文连贯；可随时点「停止」，或点「⌫」清空重聊。',
        '**三种形态随手切**：默认**停靠在右侧**与看板并排（不挡内容），拖左缘分隔条可调宽度；点 **⤢** 把它**单独拎出来**变成独立浮窗，可拖标题栏移动、拖右下角调大小，再点 **⤡** 贴回右侧；点 **×** 或按 **C** **收起来**成右下角小圆钮，点圆钮再展开。'
      ],
      action: { label: '去和助手聊聊 →', kind: 'openChat' }
    },
    {
      kicker: '第 7 步 · 记录每次考试',
      title: '左上角「📝 考试」：月考 / 期中 / 周测的趋势与弱项分析',
      paras: [
        '顶栏左上角的 **「📝 考试」** 是一个独立模块：记下每次考试的科目、分数、满分、班级排名和错的题（按知识点记 + 错因 + 丢几分）。日期可以选具体某天，也可以只记大概月份或点「记不清」——都没关系，趋势照样算。',
        '每次考试都会在 `<账房数据>/exams/<编号>/` 自动建好专属文件夹；上传的试卷照片也会自动存进那场考试的 `photos/` 里，不用手动整理。以前考过的试也可以随时补记。'
      ],
      bullets: [
        '**量化诊断**：得分率趋势图（实心点 = 精确日期，空心虚线 = 只记月份）、近几次走势、反复丢分的知识点、错因结构、各科对比和程序提醒，全部由程序先算好。',
        '**AI 额外分析**：配好 Key 后可以让模型在程序算好的数字上再写一份考试复盘；没配 Key 时量化诊断照常可用，只显示中性引导，不弹红字。',
        '**3D 视效展台**：顶栏「✦ 3D」控制的 three.js 艺术品住在页面顶部的独立展台里（七套主题各一套，鼠标移动有景深、点一下有脉冲、部分联动音乐），绝不压住看板文字、卡片和按钮。'
      ],
      noteTitle: '只记分数不记错题也行吗？',
      note: '可以，先记分数和满分就能看趋势；之后想细看弱项，再补「知识点 + 错因 + 丢分」或直接编辑那场考试。语文一般不参与提分量化，但想记分数也可以选。',
      action: { label: '打开考试记录 →', kind: 'openExams' }
    }
  ];

  var FAQS = [
    {
      topic: 'sources',
      q: '我看到的 16 道题是真实错题吗？数据到底从哪读？',
      body: [
        ['p', '如果页面左上角胶囊写着 **「演示数据（不是真实账本）」**，那 16 道题（8 复习中 / 2 已掌握 / 2 待核）就是软件内置的演示假数据，来自代码里的 `demo-data.js`，用来没账本时预览界面。点它旁边的「立即同步」或先清空假数据即可回到真账本。'],
        ['p', '真实数据来自 `<数据保存目录>/shared/ledger.json`，这个文件是 Python 外挂跑同步后自动生成的。桌面软件本身只读这个文件，不直接扫数据库。']
      ]
    },
    {
      topic: 'paths',
      q: '读哪个文件夹、哪个文件？怎么改地址？',
      body: [
        ['ul', [
          '**错题照片**：改「错题图片收件夹」（`inboxDir`）。往这里放图，同步时自动收进来并归档。默认在数据保存目录下的 `inbox/`。',
          '**账本存哪 / 看板读哪**：改「账房数据保存目录」（`workspaceDir`）。Python 会把 `shared/ledger.json` 写到这个目录，看板也从这里读——两边绑死，不会出现“导出了但看板看不见”。',
          '**自有题库**：自动建在数据保存目录下的 `data/questions.db`，照片识别后的题目、标签都存在这里，不用你手动选文件或装别的软件。'
        ]],
        ['p', '在桌面窗口里可以直接点输入框右边的「选择文件夹…」弹系统窗口选，也可以直接粘贴完整路径。留空「数据保存目录」则恢复默认（安装版 `%APPDATA%\\错题账房`，便携版 `exe 同级/错题账房数据`）。']
      ]
    },
    {
      topic: 'ocr',
      q: '照片是怎么认成文字的？需要装别的软件吗？',
      body: [
        ['p', '**不需要装任何第三方错题本软件，也不靠外部聊天 Agent。** 这是一个完全独立的软件：'],
        ['ul', [
          '**看图识字（OCR）**：后台 Python 脚本把照片压缩、去重后，直接发给你在设置页填的**视觉大模型**（支持看图片的模型），模型返回题干、答案、解析、学科和知识点标签。',
          '**存入自有题库**：识别结果写进本软件自己的 `data/questions.db`，原图归档到 `shared/photos`。',
          '**判错因与算分**：之后同一个模型再判五类错因、复核答案，程序算出 P 值和周报，导出 `ledger.json` 给看板。'
        ]],
        ['p', '所以整个流程只需要一个能看图片的模型 Key，不依赖任何本地服务端口、不依赖额外安装的软件。']
      ]
    },
    {
      topic: 'llm',
      q: '模型 Key 填哪里？怎么选能看图的模型？',
      body: [
        ['p', '在设置页「视觉大模型配置」里填**唯一一把 API Key**：先选供应商（智谱 GLM 默认推荐 / 通义千问视觉 / 豆包视觉 / Kimi 视觉 / 自定义中转站 / 本地 Ollama），填接口地址，再填模型名。'],
        ['p', '**关键点：模型必须支持看图片**（名字一般带 `V` / `VL` / `vision`，如 `glm-4.5v`、`qwen-vl-max`）。纯文本模型（如 `deepseek-chat`）能判因、能做 AI 分析，但认不出照片。'],
        ['p', '模型名可以直接手输，也可以点 **「↻ 拉模型」** 让软件向接口地址请求 `/models` 把可选模型拉成下拉列表。拉完点「测试连接」，看到绿色「连接成功」再保存。Key 留空点保存会沿用已存 Key；想删掉用「清除 KEY」。']
      ]
    },
    {
      topic: 'sync',
      q: '同步什么时候跑？同步失败了看什么？',
      body: [
        ['p', '手动点 **「立即同步」** 会立即跑一轮完整流水线；手动同步不等防抖，刚放进去已经传完的照片马上就能收（但正在下载的 `.crdownload` / `.part` 临时文件会跳过）。'],
        ['p', '想偷懒：在设置里勾上 **「软件开着时自动同步」**，软件开着时每 N 分钟（默认 5 分钟）自动跑一轮；关掉软件窗口定时器就停，不会在后台偷偷留孤儿进程。'],
        ['p', '同步失败不影响旧看板。点同步条上的 **「同步记录」** 看日志：一般是视觉模型 Key/地址/模型名没配对（尤其是选了不支持看图的纯文本模型）、或照片太模糊没识别出题干。设置页点 **「自检环境」** 可以逐项查 Python、Pillow、目录可写、自有题库和 Key 状态。']
      ]
    },
    {
      topic: 'subjects',
      q: '学科分类标签怎么用？关掉某科后模型还会乱判吗？',
      body: [
        ['p', '看板最上方一排就是**学科分类标签**：默认「全部 + 高中九门」（语文、数学、英语、物理、化学、生物、政治、历史、地理），每个标签后面是当前题数。点某个学科，整个看板就只显示这一科；还没有错题的学科会显示一个干净的空态和上传入口。'],
        ['p', '想只留需要的科目，点标签栏末尾的 **「⚙ 学科显示」**（或进设置页的「学科显示（高中九门）」卡片），勾掉不需要的再保存。支持「九科全开」和「理科 + 英语（数理化生英）」快捷按钮，至少要保留一门。'],
        ['ul', [
          '**识图白名单**：设置里关掉的学科，识图提示词里根本不会出现；模型返回未启用学科、或学科把握太低（subjectConfidence < 0.5）时，会自动落到「未分类」，不会硬塞进其它科目。',
          '**判因与导出**：关掉的学科不送判因、不导出到账本，看板、AI 解读、分析助手都按新的启用学科口径走（保存设置后立即重导出一版账本）。',
          '**判错了可以手改**：每道题行内都有 **「改学科 ▾」**，可把题改到任意启用学科或「未分类」；「未分类」有题时标签栏会自动出现「未分类」标签，改完立即刷新。'
        ]]
      ]
    },
    {
      topic: 'ai',
      q: 'AI 量化解读是怎么做的？和普通问 AI 有什么区别？',
      body: [
        ['p', '普通问 AI 你最多复制几道题给它；这里的 AI 分析会把你整本错题账的**统计结论**一起发过去：官方薄弱点 Top（提分潜力 P=F×W×I、频次 F、分值权重 W、可改进性 I、掌握度、复发率）、程序补充的非 Top 知识点、五类错因数量与占比、各科目掌握结构、本周周报变化，以及掌握度最低的前 12 道错题的具体错步。'],
        ['p', '提示词里明确规定**不许模型自己做加减乘除**，所有数字由程序算好给它，它只负责解读和给复习安排。点 **「查看模型看到的数据」** 可以亲眼核对发给模型的每一个字。'],
        ['p', '真实报告会存在数据目录 `ai-analysis.json` 里，重开软件还在；「演示数据试算」只临时显示，不会覆盖这份真实报告。']
      ]
    },
    {
      topic: 'chat',
      q: '「分析助手」对话和「AI 量化解读」报告有什么不同？',
      body: [
        ['p', '两份功能读的是**同一份程序算好的量化快照**，区别在交互方式：'],
        ['ul', [
          '**AI 量化解读**：一键生成、固定四节（整体盘面 / 优先提分点 / 分科与错因动作 / 7 天清单），适合定期看一份完整复盘，结果会缓存到 `ai-analysis.json`。',
          '**💬 分析助手**：多轮流式对话，能围绕某个知识点、某类错因、待核清单或复习安排反复追问，上下文连贯；点「查看模型读到的数据」可逐字核对这一轮喂给模型的全部数字（不含密钥）。'
        ]],
        ['p', '两者都遵守同一条铁律：**数字由程序算好，模型只负责解释、对比和给动作，不许自己重算、也不许编**。'],
        ['p', '对话窗口默认**停靠右侧**与看板并排，拖左缘分隔条调宽度；点 **⤢** 可**单独拎出来**成独立浮窗（拖标题栏移动、拖右下角调大小，点 **⤡** 贴回）；点 **×** 或快捷键 **C** **收起**成右下角小圆钮。顶栏「💬 助手」、操作条「💬 分析助手」、右下角圆钮或 **C** 都能唤起，形态与尺寸会自动记住。']
      ]
    },
    {
      topic: 'exams',
      q: '考试记录（月考 / 期中 / 周测）怎么用？日期记不清怎么办？',
      body: [
        ['p', '点顶栏左上角 **「📝 考试」**（或操作条「📝 考试记录」）进入独立模块，点 **「＋ 记一次考试」**：填科目、得分和满分（自动算得分率），可选班级排名、错的题和备注，还能上传试卷照片。'],
        ['ul', [
          '**日期三种精度**：具体日期（自定义月历选，带今天/昨天快捷）、只记月份（12 个月网格）、记不清（不填日期，趋势按录入时间排序）。以前考过的试也能补记。',
          '**每次考试一个文件夹**：数据目录下 `exams/<编号>/exam.json` + `photos/`，上传照片时客户端自动建好；`exams/ai-analysis.json` 存 AI 额外分析缓存。',
          '**量化诊断（不依赖 AI）**：得分率趋势图、最近 vs 上次、近几次均值、反复丢分的知识点（按出现次数+丢分+场次+近期加权）、错因结构、各科对比和程序提醒。',
          '**AI 额外分析（可选）**：配好 Key 后可让模型读程序算好的考试量化快照写复盘；没配 Key 时显示中性引导，不报红字。'
        ]],
        ['p', '一眼就能看出「数学最近在掉」「函数单调性反复丢分」这类信号；看不懂可以直接把考试记录拿给分析助手追问。']
      ]
    },
    {
      topic: 'three',
      q: '「3D 视效展台」是什么？会挡住看板信息吗？',
      body: [
        ['p', '页面顶部有一条独立的 **3D 视效展台**（不是叠在看板卡片上）：左边是当前主题的作品名和一句说明，右边是 three.js 实时渲染的 3D 艺术品。七套主题各有一套，会随鼠标产生景深、点一下有脉冲反馈，唱片/磁带等还会联动背景音乐。'],
        ['p', '它只占自己的一栏，**不覆盖任何文字、数字或按钮**；顶栏 **「✦ 3D」** 可以一键把整栏收起/展开，状态记在本机。没有 WebGL 时会自动隐藏展台并回退纯 2D，不会报错。系统开启「减弱动态效果」时场景静止为一张静帧。']
      ]
    },
    {
      topic: 'privacy',
      q: '数据、图片和密钥都存在哪里？换电脑怎么办？',
      body: [
        ['ul', [
          '**普通设置**：`settings.json`；**密钥**：`secret.json`（用 Windows 凭据加密，`enc:v1:` 开头）。它们都在软件默认数据目录（安装版 `%APPDATA%\\错题账房`，便携版 exe 同级 `错题账房数据`）。',
          '**你的账本与导出的报告**：在设置里指定的「账房数据保存目录」（默认和上面相同）下的 `shared/`、`ledger.db`、`ai-analysis.json`。',
          '**便携版换电脑**：便携版整个 `错题账房数据` 文件夹跟着 exe 走，直接拷文件夹最省事；但**密钥因 Windows DPAPI 加密绑定当前 Windows 用户**，拷到另一台电脑后解密失败会提示你重填一次 Key（这是为了防别人拷走你的密钥）。',
          '**给外部答疑 Agent 看的东西**：只需要给对方看 `shared/` 里的导出文件，**不要把 API Key 交给别人**。'
        ]]
      ]
    }
  ];

  // ---------------------------------------------------------------- 状态

  var st = {
    step: 0,
    lastFocus: null,
    spotActive: false,
    spotIndex: 0
  };

  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined && text !== null) n.textContent = String(text);
    return n;
  }

  // 支持 **粗体** 与 `代码` 的安全行内渲染
  function inline(node, text) {
    var parts = String(text).split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
    parts.forEach(function (p) {
      if (!p) return;
      if (p.indexOf('**') === 0 && p.slice(-2) === '**' && p.length > 4) {
        var b = el('strong', null, p.slice(2, -2));
        node.appendChild(b);
      } else if (p[0] === '`' && p.slice(-1) === '`' && p.length > 2) {
        node.appendChild(el('span', 'tut-code-chip', p.slice(1, -1)));
      } else {
        node.appendChild(document.createTextNode(p));
      }
    });
  }

  function renderStep() {
    var s = STEPS[st.step];
    var box = $('tut-step-body');
    box.innerHTML = '';
    box.appendChild(el('div', 'tut-step-kicker', s.kicker));
    box.appendChild(el('h3', 'tut-step-title', s.title));
    (s.paras || []).forEach(function (t) {
      var p = el('p', 'tut-step-p');
      inline(p, t);
      box.appendChild(p);
    });
    if (s.bullets) {
      var ul = el('ul', 'tut-step-list');
      s.bullets.forEach(function (b) {
        var li = el('li');
        inline(li, b);
        ul.appendChild(li);
      });
      box.appendChild(ul);
    }
    var note = el('div', 'tut-note');
    note.appendChild(el('strong', 'tut-note-title', s.noteTitle));
    var span = el('span');
    inline(span, s.note);
    note.appendChild(span);
    box.appendChild(note);

    if (s.action) {
      var actWrap = el('div', 'st-btn-row');
      actWrap.style.marginTop = '16px';
      var btn = el('button', 'st-btn', s.action.label);
      btn.type = 'button';
      btn.setAttribute('data-tut-action', String(st.step));
      btn.addEventListener('click', function () { runStepAction(s.action); });
      actWrap.appendChild(btn);
      box.appendChild(actWrap);
    }

    var dots = $('tut-dots');
    dots.innerHTML = '';
    var shortLabels = ['1 收件夹', '2 密钥', '3 同步', '4 看板', '5 AI 分析', '6 对话助手', '7 考试记录'];
    STEPS.forEach(function (item, i) {
      var d = el('button', 'tut-dot' + (i === st.step ? ' is-current' : ''), shortLabels[i] || String(i + 1));
      d.type = 'button';
      d.setAttribute('aria-label', '跳到第 ' + (i + 1) + ' 步：' + item.title);
      d.setAttribute('aria-pressed', i === st.step ? 'true' : 'false');
      d.addEventListener('click', function () {
        st.step = i;
        renderStep();
      });
      dots.appendChild(d);
    });

    $('tut-btn-prev').disabled = st.step === 0;
    $('tut-btn-next').textContent = st.step === STEPS.length - 1 ? '完成 ✓' : '下一步 →';
  }

  function renderFaq() {
    var list = $('tut-faq-list');
    list.innerHTML = '';
    FAQS.forEach(function (f) {
      var d = el('details', 'tut-faq-item');
      d.setAttribute('data-topic', f.topic);
      var sum = el('summary');
      sum.appendChild(el('span', null, f.q));
      d.appendChild(sum);
      var body = el('div', 'tut-faq-body');
      f.body.forEach(function (block) {
        if (block[0] === 'p') {
          var p = el('p');
          inline(p, block[1]);
          body.appendChild(p);
        } else if (block[0] === 'ul') {
          var ul = el('ul');
          block[1].forEach(function (liText) {
            var li = el('li');
            inline(li, liText);
            ul.appendChild(li);
          });
          body.appendChild(ul);
        }
      });
      d.appendChild(body);
      list.appendChild(d);
    });
  }

  function setTab(name) {
    var guide = name === 'guide';
    $('tut-tab-guide').classList.toggle('is-active', guide);
    $('tut-tab-guide').setAttribute('aria-selected', String(guide));
    $('tut-tab-faq').classList.toggle('is-active', !guide);
    $('tut-tab-faq').setAttribute('aria-selected', String(!guide));
    $('tut-pane-guide').hidden = !guide;
    $('tut-pane-faq').hidden = guide;
    $('tut-foot-guide').hidden = !guide;
  }

  function markSeen() {
    try {
      localStorage.setItem(LS_KEY, '1');
      $('tut-new-badge').hidden = true;
    } catch (e) {}
  }

  function openTutorial(topic) {
    markSeen();
    st.lastFocus = document.activeElement;
    $('tutorial-modal').hidden = false;
    if (topic) {
      setTab('faq');
      var items = document.querySelectorAll('.tut-faq-item');
      var target = null;
      items.forEach(function (d) {
        d.open = d.getAttribute('data-topic') === topic;
        if (d.open) target = d;
      });
      if (target) {
        target.classList.add('tut-field-flash');
        setTimeout(function () {
          target.scrollIntoView({ block: 'center', behavior: 'instant' });
          target.classList.remove('tut-field-flash');
        }, 60);
      }
    } else {
      setTab('guide');
      renderStep();
    }
    $('tut-close').focus({ preventScroll: true });
  }

  function closeTutorial(restoreFocus = true) {
    $('tutorial-modal').hidden = true;
    if (restoreFocus) {
      var back = st.lastFocus && document.contains(st.lastFocus) ? st.lastFocus : $('btn-tutorial');
      if (back && back.offsetParent !== null) back.focus({ preventScroll: true });
      else $('btn-tutorial').focus({ preventScroll: true });
    }
  }

  // 等待设置页打开（settings-ui.js 异步拉取设置后显示）
  function waitSettingsThen(fn) {
    var tries = 0;
    var timer = setInterval(function () {
      tries += 1;
      var sv = $('settings-view');
      if ((sv && !sv.hidden) || tries > 25) {
        clearInterval(timer);
        if (sv && !sv.hidden) fn();
      }
    }, 100);
  }

  function runStepAction(act) {
    if (act.kind === 'settings') {
      closeTutorial(false);
      var alreadyOpen = !$('settings-view').hidden;
      if (!alreadyOpen) $('btn-open-settings').click();
      waitSettingsThen(function () {
        var card = $(act.cardId);
        var input = $(act.inputId);
        if (card) card.scrollIntoView({ block: 'start', behavior: 'instant' });
        if (input) {
          input.scrollIntoView({ block: 'center', behavior: 'instant' });
          input.focus({ preventScroll: true });
          var wrap = input.closest('.st-field') || input;
          wrap.classList.add('tut-field-flash');
          setTimeout(function () { wrap.classList.remove('tut-field-flash'); }, 1800);
        }
      });
    } else if (act.kind === 'highlight') {
      closeTutorial(false);
      var target = $(act.targetId);
      if (target) {
        target.scrollIntoView({ block: 'center', behavior: 'instant' });
        target.classList.add('tut-btn-pulse');
        target.focus({ preventScroll: true });
        setTimeout(function () { target.classList.remove('tut-btn-pulse'); }, 2400);
      }
    } else if (act.kind === 'openChat') {
      closeTutorial(false);
      if (window.ZF_CHAT) {
        window.ZF_CHAT.open();
        // 桌面端对话栏就停靠在右侧（已在视口内），窄屏排在看板下方时滚过去让用户看到
        var cp = $('chat-panel');
        if (cp) cp.scrollIntoView({ block: 'nearest', behavior: 'instant' });
      }
    } else if (act.kind === 'openAi') {
      closeTutorial(false);
      if ($('ai-panel').hidden) $('bar-btn-ai').click();
      $('ai-panel').scrollIntoView({ block: 'start', behavior: 'instant' });
      $('ai-btn-generate').focus({ preventScroll: true });
    } else if (act.kind === 'openExams') {
      closeTutorial(false);
      if (window.ZF_EXAMS && window.ZF_EXAMS.open) window.ZF_EXAMS.open();
    }
  }

  // ---------------------------------------------------------------- 聚光灯界面导览

  var TOUR_STOPS = [
    {
      selector: '#btn-open-settings',
      title: '一切从「设置」开始',
      body: '收件夹在哪、账本存哪、视觉模型的 API Key 都藏在这个按钮后面。点一下就能看到，也可以跟着我继续往下走。'
    },
    {
      selector: '.ops-bar-main',
      title: '这条是账本状态总开关',
      body: '看左边的小圆点和文字：黄色点表示还没同步真账本（或正在看演示数据），绿色点表示真实账本已连上，蓝色/金色闪动表示正在同步。右边能一键进设置、立即同步。'
    },
    {
      selector: '#bar-btn-sync',
      title: '点这里跑「同步」流水线',
      body: '照片放进收件夹后点它：自动压缩去重 → 视觉大模型直接看图识题写入自有题库 → 判错因 → 算提分潜力 P 并刷新整个看板。跑的时候点「同步记录」能看每一步干了啥。'
    },
    {
      selector: '#theme-trigger',
      title: '七套风格在这里切',
      body: '巫术核心、蓝晒图鉴、黑胶唱片、枯山水、新野兽派、VHS、维多利亚植物——切换时 3D 展台和下半页主体版式整套跟着变，软件会记住你的最爱。'
    },
    {
      selector: '#btn-open-exams',
      title: '单独记录每次考试',
      body: '左上角「📝 考试」是独立模块：记月考、期中、周测的分数、排名和失分知识点，自动画得分率趋势图、找反复丢分的知识点并给提醒。日期只记得大概月份、甚至记不清也能记；试卷照片会自动放进那场考试自己的文件夹。'
    },
    {
      selector: '#bar-btn-ai',
      title: '让大模型读你的账本',
      body: '有了真实账本后点「AI 量化解读」，模型会读到后台算好的提分潜力、掌握度、复发率、错因分布和错题卡点，写出一份四节的复习诊断。'
    },
    {
      selector: '#bar-btn-chat',
      title: '跟账本聊起来',
      body: '「💬 分析助手」默认就停靠在右侧与看板并排（窄屏会排到看板下方）；点这里或按 C 可以收起 / 再展开。它带着同一份算好的量化数据，能来回多轮对话，还能点「查看模型读到的数据」逐字核对。'
    }
  ];

  function layoutSpot() {
    if (!st.spotActive) return;
    var stop = TOUR_STOPS[st.spotIndex];
    var target = document.querySelector(stop.selector);
    if (!target) return endTour();
    target.scrollIntoView({ block: 'center', behavior: 'instant' });
    var r = target.getBoundingClientRect();
    var ring = $('tut-spot-ring');
    var pad = 6;
    ring.style.left = (r.left - pad) + 'px';
    ring.style.top = (r.top - pad) + 'px';
    ring.style.width = (r.width + pad * 2) + 'px';
    ring.style.height = (r.height + pad * 2) + 'px';

    var tip = $('tut-spot-tip');
    $('tut-spot-kicker').textContent = '界面导览 ' + (st.spotIndex + 1) + ' / ' + TOUR_STOPS.length;
    $('tut-spot-title').textContent = stop.title;
    $('tut-spot-body').textContent = stop.body;
    $('tut-spot-prev').disabled = st.spotIndex === 0;
    $('tut-spot-next').textContent = st.spotIndex === TOUR_STOPS.length - 1 ? '完成导览' : '下一步 →';

    var vw = window.innerWidth;
    var vh = window.innerHeight;
    var tipW = tip.offsetWidth || 340;
    var tipH = tip.offsetHeight || 200;
    var left = r.left + r.width / 2 - tipW / 2;
    left = Math.max(12, Math.min(vw - tipW - 12, left));
    var top = r.bottom + 16;
    if (top + tipH > vh - 12) top = r.top - tipH - 16;
    if (top < 12) top = Math.max(12, (vh - tipH) / 2);
    tip.style.left = left + 'px';
    tip.style.top = top + 'px';
  }

  function startTour() {
    markSeen();
    $('tutorial-modal').hidden = true;
    st.spotActive = true;
    st.spotIndex = 0;
    $('tut-spot-ring').hidden = false;
    $('tut-spot-tip').hidden = false;
    layoutSpot();
    setTimeout(function () { $('tut-spot-next').focus({ preventScroll: true }); }, 120);
  }

  function stepTour(delta) {
    var next = st.spotIndex + delta;
    if (next >= TOUR_STOPS.length) return endTour(true);
    if (next < 0) next = 0;
    st.spotIndex = next;
    layoutSpot();
  }

  function endTour(finished) {
    st.spotActive = false;
    $('tut-spot-ring').hidden = true;
    $('tut-spot-tip').hidden = true;
    $('btn-tutorial').focus({ preventScroll: true });
    if (window.ZF_APP && finished) window.ZF_APP.toast('界面导览完成！想再看一遍随时点右上角「?」。');
  }

  // ---------------------------------------------------------------- 键盘与事件

  function isTypingTarget(t) {
    if (!t) return false;
    var tag = t.tagName;
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || t.isContentEditable;
  }

  function bind() {
    var i;
    // 顶栏角标：首次未看过时显示
    var seen = false;
    try { seen = localStorage.getItem(LS_KEY) === '1'; } catch (e) {}
    if (!seen) $('tut-new-badge').hidden = false;

    renderFaq();
    renderStep();

    $('btn-tutorial').addEventListener('click', function () { openTutorial(); });
    $('bar-btn-tutorial').addEventListener('click', function () { openTutorial(); });
    $('btn-empty-tutorial').addEventListener('click', function () { openTutorial(); });
    $('btn-settings-tutorial').addEventListener('click', function () { openTutorial(); });
    $('ai-btn-help').addEventListener('click', function () { openTutorial('ai'); });

    document.querySelectorAll('[data-tut-topic]').forEach(function (b) {
      b.addEventListener('click', function () { openTutorial(b.getAttribute('data-tut-topic')); });
    });

    $('tut-close').addEventListener('click', function () { closeTutorial(true); });
    $('tutorial-modal').addEventListener('click', function (e) {
      if (e.target === $('tutorial-modal')) closeTutorial(true);
    });

    $('tut-tab-guide').addEventListener('click', function () { setTab('guide'); renderStep(); });
    $('tut-tab-faq').addEventListener('click', function () { setTab('faq'); });
    $('tut-faq-expand').addEventListener('click', function () {
      document.querySelectorAll('.tut-faq-item').forEach(function (d) { d.open = true; });
    });
    $('tut-faq-collapse').addEventListener('click', function () {
      document.querySelectorAll('.tut-faq-item').forEach(function (d) { d.open = false; });
    });

    $('tut-btn-prev').addEventListener('click', function () {
      if (st.step > 0) { st.step -= 1; renderStep(); }
    });
    $('tut-btn-next').addEventListener('click', function () {
      if (st.step < STEPS.length - 1) { st.step += 1; renderStep(); }
      else closeTutorial(true);
    });
    $('tut-btn-tour').addEventListener('click', startTour);

    $('tut-spot-prev').addEventListener('click', function () { stepTour(-1); });
    $('tut-spot-next').addEventListener('click', function () { stepTour(1); });
    $('tut-spot-stop').addEventListener('click', function () { endTour(false); });

    window.addEventListener('resize', function () { if (st.spotActive) layoutSpot(); });

    // capture 阶段拦截 Escape / 快捷键，避免教程叠在设置页上时一次 Esc 关两层
    window.addEventListener('keydown', function (e) {
      if (st.spotActive) {
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); endTour(false); }
        else if (e.key === 'ArrowRight') { e.preventDefault(); e.stopPropagation(); stepTour(1); }
        else if (e.key === 'ArrowLeft') { e.preventDefault(); e.stopPropagation(); stepTour(-1); }
        return;
      }
      if (!$('tutorial-modal').hidden) {
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeTutorial(true); return; }
        if (e.key === 'Tab') {
          // 简单焦点圈定在弹窗内
          var dlg = $('tutorial-modal').querySelector('.tutorial-dialog');
          var focusables = Array.prototype.slice.call(dlg.querySelectorAll('button:not([disabled]), summary, input, [tabindex="0"]')).filter(function (n) { return n.offsetParent !== null; });
          if (focusables.length) {
            var first = focusables[0];
            var last = focusables[focusables.length - 1];
            if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
            else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
          }
          return;
        }
        if (!isTypingTarget(e.target)) {
          if (e.key === 'ArrowRight' && !$('tut-pane-guide').hidden && st.step < STEPS.length - 1) { st.step += 1; renderStep(); }
          if (e.key === 'ArrowLeft' && !$('tut-pane-guide').hidden && st.step > 0) { st.step -= 1; renderStep(); }
        }
        return;
      }
      // 全局快捷键：? 或 F1 打开教程（输入框里打字不触发 ?）
      if (e.key === 'F1') {
        e.preventDefault();
        openTutorial();
      } else if (e.key === '?' && !e.ctrlKey && !e.metaKey && !isTypingTarget(e.target)) {
        e.preventDefault();
        openTutorial();
      }
    }, true);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bind);
  else bind();
})();
