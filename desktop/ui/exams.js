/* 错题账房 · 考试记录与量化分析（独立模块）
 * - 入口：顶栏左侧「📝 考试」/ 操作条「📝 考试记录」
 * - 记录月考 / 期中 / 周测 / 单元测验：科目、时间（精确日期 / 只记月份 / 记不清）、得分与满分、排名、错题与失分点、备注、试卷照片
 * - 量化诊断全部由后端先算好（数字归代码，解释归模型）；可选 AI 额外分析（需在设置里配好 Key）
 * - 所有用户文本与模型输出一律用 textContent / DOM 节点渲染，绝不拼 innerHTML
 */
(function () {
  'use strict';

  var $ = function (id) { return document.getElementById(id); };

  var FALLBACK_SUBJECTS = [
    { key: 'math', name: '数学', fullScore: 150 },
    { key: 'physics', name: '物理', fullScore: 100 },
    { key: 'chemistry', name: '化学', fullScore: 100 },
    { key: 'biology', name: '生物', fullScore: 100 },
    { key: 'english', name: '英语', fullScore: 150 },
    { key: 'chinese', name: '语文', fullScore: 150 },
    { key: 'science', name: '理综', fullScore: 300 },
    { key: 'other', name: '其他', fullScore: 100 },
  ];
  var FALLBACK_CAUSES = [
    { key: 'concept', label: '概念不懂' },
    { key: 'method', label: '方法不会' },
    { key: 'calc', label: '计算失误' },
    { key: 'reading', label: '审题漏条件' },
    { key: 'memory', label: '记忆混淆' },
    { key: 'unknown', label: '未判定' },
  ];
  var CAUSE_OPTIONS = [
    { key: 'unknown', label: '未判定' },
    { key: 'concept', label: '概念不懂' },
    { key: 'method', label: '方法不会' },
    { key: 'calc', label: '计算失误' },
    { key: 'reading', label: '审题漏条件' },
    { key: 'memory', label: '记忆混淆' },
  ];

  var state = {
    data: null,
    loading: false,
    loadError: '',
    subject: '',
    aiLoading: false,
    aiError: '',
    showAiCtx: false,
    modalOpen: false,
    editingId: null,
    datePrecision: 'day',
    dateValue: '',
    calOpen: false,
    calYear: 0,
    calMonth: 0,
    photos: [],
    saving: false,
    deleteArmed: false,
    deleteTimer: null,
    lastFocus: null,
    lastDefaultFull: 150,
  };

  // ------------------------------------------------------------ 基础工具

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function clear(node) {
    if (!node) return;
    while (node.firstChild) node.removeChild(node.firstChild);
  }

  function pad2(n) { return n < 10 ? '0' + n : String(n); }

  function toast(msg) {
    if (window.ZF_APP && window.ZF_APP.toast) window.ZF_APP.toast(msg);
  }

  function apiFetch(path, body) {
    var opts = { method: body === undefined ? 'GET' : 'POST', headers: { 'X-Zhangfang-Client': '1' } };
    if (body !== undefined) {
      opts.headers['Content-Type'] = 'application/json';
      opts.body = JSON.stringify(body);
    }
    return fetch(path, opts)
      .then(function (r) {
        return r.json().catch(function () {
          return { ok: false, error: '接口返回非 JSON（HTTP ' + r.status + '）' };
        }).then(function (b) {
          return { status: r.status, httpOk: r.ok, body: b };
        });
      })
      .catch(function (err) {
        return { status: 0, httpOk: false, body: { ok: false, error: '本地服务连接失败：' + (err.message || err) } };
      });
  }

  function subjectsMeta() {
    return (state.data && state.data.subjectsMeta && state.data.subjectsMeta.length) ? state.data.subjectsMeta : FALLBACK_SUBJECTS;
  }

  function subjectByKey(key) {
    var list = subjectsMeta();
    for (var i = 0; i < list.length; i++) if (list[i].key === key) return list[i];
    return list[0] || FALLBACK_SUBJECTS[0];
  }

  function todayStr(d) {
    var t = d || new Date();
    return t.getFullYear() + '-' + pad2(t.getMonth() + 1) + '-' + pad2(t.getDate());
  }

  function weekdayOf(dateStr) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr || '');
    if (!m) return '';
    var d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    return ['周日', '周一', '周二', '周三', '周四', '周五', '周六'][d.getDay()] || '';
  }

  function formatTime(iso) {
    if (!iso) return '—';
    var d = new Date(iso);
    if (isNaN(d.getTime())) return String(iso);
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) + ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes());
  }

  function signed(n, digits) {
    var v = Number(n);
    if (!isFinite(v)) return '—';
    var s = v.toFixed(digits === undefined ? 1 : digits);
    return (v > 0 ? '+' : '') + s;
  }

  function deltaClass(delta) {
    if (delta === null || delta === undefined || Math.abs(delta) < 2) return 'is-flat';
    return delta > 0 ? 'is-up' : 'is-down';
  }

  function deltaText(delta) {
    if (delta === null || delta === undefined) return '—';
    if (Math.abs(delta) < 2) return '基本持平';
    return (delta > 0 ? '▲ +' + Number(delta).toFixed(1) : '▼ -' + Math.abs(Number(delta)).toFixed(1)) + ' 个百分点';
  }

  // ------------------------------------------------------------ 安全 Markdown（纯 DOM）

  function appendInline(parent, text) {
    var parts = String(text).split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
    parts.forEach(function (part) {
      if (!part) return;
      if (part.indexOf('**') === 0 && part.slice(-2) === '**' && part.length > 4) {
        var b = document.createElement('strong');
        b.textContent = part.slice(2, -2);
        parent.appendChild(b);
      } else if (part[0] === '`' && part.slice(-1) === '`' && part.length > 2) {
        var c = document.createElement('code');
        c.textContent = part.slice(1, -1);
        parent.appendChild(c);
      } else {
        parent.appendChild(document.createTextNode(part));
      }
    });
  }

  function renderMarkdown(container, text) {
    clear(container);
    var lines = String(text || '').split(/\r?\n/);
    var curList = null;
    var curListType = '';
    lines.forEach(function (raw) {
      var line = raw.trim();
      if (!line) {
        curList = null;
        curListType = '';
        return;
      }
      var h = line.match(/^#{2,4}\s+(.+)$/);
      if (h) {
        curList = null;
        curListType = '';
        var node = document.createElement('h3');
        appendInline(node, h[1]);
        container.appendChild(node);
        return;
      }
      var ul = line.match(/^[-*•]\s+(.+)$/);
      var ol = line.match(/^\d+[.、]\s*(.+)$/);
      if (ul || ol) {
        var tag = ul ? 'ul' : 'ol';
        if (!curList || curListType !== tag) {
          curList = document.createElement(tag);
          curListType = tag;
          container.appendChild(curList);
        }
        var li = document.createElement('li');
        appendInline(li, (ul || ol)[1]);
        curList.appendChild(li);
        return;
      }
      curList = null;
      curListType = '';
      var p = document.createElement('p');
      appendInline(p, line);
      container.appendChild(p);
    });
  }

  // ------------------------------------------------------------ 加载与渲染

  function loadExams(subject) {
    if (subject !== undefined) state.subject = subject;
    state.loading = true;
    state.loadError = '';
    if (!state.data) render();
    var url = '/api/exams' + (state.subject ? '?subject=' + encodeURIComponent(state.subject) : '');
    return apiFetch(url).then(function (res) {
      state.loading = false;
      if (!res.body || !res.body.ok) {
        state.loadError = (res.body && res.body.error) || '读取考试记录失败';
        render();
        return false;
      }
      state.data = res.body;
      state.aiError = '';
      // 选中的科目已经没有考试了（比如刚删掉最后一场）→ 回到全部
      if (state.subject && !res.body.exams.some(function (e) { return e.subjectKey === state.subject; })) {
        state.subject = '';
        return loadExams('');
      }
      render();
      return true;
    });
  }

  function statCard(label, value, hint, hintClass, truncate) {
    var card = el('div', 'ex-stat');
    card.appendChild(el('p', 'ex-stat-label', label));
    card.appendChild(el('p', 'ex-stat-value' + (truncate ? ' is-truncate' : ''), value));
    if (hint) card.appendChild(el('p', 'ex-stat-hint' + (hintClass ? ' ' + hintClass : ''), hint));
    return card;
  }

  function renderHero(a) {
    var wrap = el('div', 'ex-hero');
    var s = a.summary;
    wrap.appendChild(statCard('考试次数', String(s.count) + ' 次', s.subjectName + (s.subject === 'all' && s.subjectCount ? ' · 共 ' + s.subjectCount + ' 科' : '')));
    wrap.appendChild(statCard('平均得分率', s.avgPercent === null ? '—' : s.avgPercent + '%', s.count ? '按每次考试得分率取平均' : '还没有记录'));
    var trendHint = s.trendDelta === null ? '需要至少 2 次考试才能对比' : '最近一次较上次 ' + deltaText(s.trendDelta);
    wrap.appendChild(statCard(
      '最近一次',
      s.latestPercent === null ? '—' : s.latestPercent + '%',
      trendHint + (s.latestTitle ? ' · ' + s.latestTitle : ''),
      deltaClass(s.trendDelta)
    ));
    var top = a.weakPoints && a.weakPoints[0];
    wrap.appendChild(statCard(
      '最该补的知识点',
      top ? top.tag : '—',
      top ? '出现 ' + top.times + ' 次 · 丢 ' + top.totalLost + ' 分' + (top.examCount > 1 ? ' · ' + top.examCount + ' 场考试' : '') : '记录错题失分点后会自动找出',
      '',
      true
    ));
    return wrap;
  }

  function buildTrendChart(trend, containerWidth) {
    var NS = 'http://www.w3.org/2000/svg';
    // 按容器实际宽度出图：1 个 SVG 单位 = 1 CSS 像素，手机上文字也保持 13px 以上、不被缩小
    var W = Math.max(240, Math.round(containerWidth || 720));
    var narrow = W < 520;
    var H = narrow ? 246 : 260;
    var padL = narrow ? 42 : 48, padR = narrow ? 18 : 26, padT = narrow ? 24 : 28, padB = 48;
    var plotW = W - padL - padR, plotH = H - padT - padB;
    var svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('class', 'ex-chart');
    svg.setAttribute('viewBox', '0 0 ' + W + ' ' + H);
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', '得分率趋势图');

    function mk(tag, attrs, text) {
      var node = document.createElementNS(NS, tag);
      Object.keys(attrs || {}).forEach(function (k) { node.setAttribute(k, attrs[k]); });
      if (text !== undefined) node.textContent = String(text);
      return node;
    }
    function yOf(percent) { return padT + (1 - Math.max(0, Math.min(100, percent)) / 100) * plotH; }
    function xOf(i) { return trend.length === 1 ? padL + plotW / 2 : padL + (i * plotW) / (trend.length - 1); }

    var defs = mk('defs', {});
    var grad = mk('linearGradient', { id: 'ex-chart-fill', x1: '0', y1: '0', x2: '0', y2: '1' });
    grad.appendChild(mk('stop', { offset: '0%', 'stop-color': 'var(--accent)', 'stop-opacity': '0.32' }));
    grad.appendChild(mk('stop', { offset: '100%', 'stop-color': 'var(--accent)', 'stop-opacity': '0.02' }));
    defs.appendChild(grad);
    svg.appendChild(defs);

    // 网格与 0~100% 刻度
    [0, 25, 50, 75, 100].forEach(function (p) {
      var y = yOf(p);
      svg.appendChild(mk('line', { x1: padL, y1: y, x2: padL + plotW, y2: y, stroke: 'var(--line)', 'stroke-width': '1', 'stroke-dasharray': p === 0 ? '0' : '4 5', opacity: p === 0 ? '0.9' : '0.65' }));
      svg.appendChild(mk('text', { x: padL - 8, y: y + 4.5, 'text-anchor': 'end', 'font-size': '13', fill: 'var(--muted)' }, p + '%'));
    });

    var points = trend.map(function (e, i) { return { x: xOf(i), y: yOf(e.percent), e: e }; });
    var lineD = '';
    points.forEach(function (pt, i) {
      if (i === 0) {
        lineD += 'M ' + pt.x.toFixed(2) + ' ' + pt.y.toFixed(2);
      } else {
        var prev = points[i - 1];
        var dx = (pt.x - prev.x) * 0.36;
        lineD += ' C ' + (prev.x + dx).toFixed(2) + ' ' + prev.y.toFixed(2) + ', ' + (pt.x - dx).toFixed(2) + ' ' + pt.y.toFixed(2) + ', ' + pt.x.toFixed(2) + ' ' + pt.y.toFixed(2);
      }
    });
    if (points.length) {
      var baseY = padT + plotH;
      var areaD = lineD + ' L ' + points[points.length - 1].x.toFixed(2) + ' ' + baseY + ' L ' + points[0].x.toFixed(2) + ' ' + baseY + ' Z';
      svg.appendChild(mk('path', { d: areaD, fill: 'url(#ex-chart-fill)', stroke: 'none' }));
      svg.appendChild(mk('path', { d: lineD, fill: 'none', stroke: 'var(--accent)', 'stroke-width': '2.6', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }));
    }

    var maxLabels = Math.max(2, Math.floor(plotW / 66));
    var showEveryLabel = trend.length > maxLabels ? Math.ceil(trend.length / maxLabels) : 1;
    var maxValues = Math.max(2, Math.floor(plotW / 50));
    var showEveryValue = trend.length > maxValues ? Math.ceil(trend.length / maxValues) : 1;
    points.forEach(function (pt, i) {
      var e = pt.e;
      var isApprox = e.datePrecision === 'month';
      var isNone = e.datePrecision === 'none';
      var isLast = i === points.length - 1;
      var isFirst = i === 0;
      var circle = mk('circle', {
        cx: pt.x.toFixed(2), cy: pt.y.toFixed(2), r: isLast ? '6.5' : '5.5',
        fill: isApprox || isNone ? 'var(--bg)' : 'var(--accent)',
        stroke: 'var(--accent)', 'stroke-width': '2.2',
        'stroke-dasharray': isNone ? '1.5 3' : (isApprox ? '4 2.5' : '0'),
      });
      circle.appendChild(mk('title', {}, e.dateLabel + ' · ' + e.title + ' · ' + e.score + '/' + e.fullScore + '（' + e.percent + '%）' + (e.rank ? ' · 班级排名 ' + e.rank : '')));
      svg.appendChild(circle);

      if (i % showEveryValue === 0 || isLast) {
        var labelY = pt.y - 12;
        if (labelY < padT + 2) labelY = pt.y + 20;
        svg.appendChild(mk('text', { x: pt.x.toFixed(2), y: labelY.toFixed(2), 'text-anchor': 'middle', 'font-size': '13', 'font-weight': '600', fill: 'var(--ink)' }, e.percent + '%'));
      }
      if (i % showEveryLabel === 0 || isLast) {
        var anchor = 'middle', lx = pt.x;
        if (trend.length > 1 && isFirst) { anchor = 'start'; lx = Math.max(4, pt.x - 18); }
        else if (trend.length > 1 && isLast) { anchor = 'end'; lx = Math.min(W - 4, pt.x + 16); }
        svg.appendChild(mk('text', { x: lx.toFixed(2), y: padT + plotH + 22, 'text-anchor': anchor, 'font-size': '13', fill: 'var(--muted)' }, e.shortDateLabel));
        if (isFirst || isLast || i % showEveryLabel === 0) {
          svg.appendChild(mk('text', { x: lx.toFixed(2), y: padT + plotH + 40, 'text-anchor': anchor, 'font-size': '13', fill: 'var(--muted)', opacity: '0.85' }, e.score + '/' + e.fullScore));
        }
      }
    });
    return svg;
  }

  function renderTrendCard(a) {
    var card = el('section', 'ex-card');
    var head = el('div', 'ex-card-head');
    var titleBox = el('div');
    titleBox.appendChild(el('h3', '', '得分率趋势'));
    titleBox.appendChild(el('p', 'ex-card-sub', '按时间从早到晚排；实心点 = 精确日期，空心虚线 = 只记月份，日期不详按录入时间参与趋势。'));
    head.appendChild(titleBox);
    var filters = el('div', 'ex-filters');
    filters.setAttribute('role', 'group');
    filters.setAttribute('aria-label', '按科目筛选');
    function addFilter(key, label) {
      var b = el('button', 'ex-filter' + (state.subject === key ? ' is-active' : ''), label);
      b.type = 'button';
      b.setAttribute('data-filter', key);
      b.setAttribute('aria-pressed', state.subject === key ? 'true' : 'false');
      filters.appendChild(b);
    }
    addFilter('', '全部');
    var seen = {};
    (a.subjects || []).forEach(function (s) {
      if (seen[s.key]) return;
      seen[s.key] = true;
      addFilter(s.key, s.name + ' · ' + s.count);
    });
    head.appendChild(filters);
    card.appendChild(head);

    var wrap = el('div', 'ex-chart-wrap');
    wrap.setAttribute('data-ex-chart', '1');
    if (!a.trend.length) {
      wrap.appendChild(el('div', 'ex-chart-empty', '还没有' + (state.subject ? a.subjectName : '') + '考试记录。记一次考试后，这里会自动画出得分率趋势。'));
    } else {
      wrap.appendChild(el('p', 'ex-chart-note', '最近一次：' + (a.summary.latestTitle || '—') + '（' + (a.summary.latestPercent === null ? '—' : a.summary.latestPercent + '%') + '），较上次 ' + deltaText(a.summary.trendDelta) + '；近几次平均 ' + (a.summary.recentAvgPercent === null ? '—' : a.summary.recentAvgPercent + '%') + '，之前平均 ' + (a.summary.beforeAvgPercent === null ? '—' : a.summary.beforeAvgPercent + '%') + '。'));
    }
    card.appendChild(wrap);
    return card;
  }

  /** 把趋势图按容器实际宽度挂上去（渲染后 / 窗口缩放后调用；SVG 单位 = CSS 像素，字号不被缩小） */
  function mountCharts() {
    var a = state.data && state.data.analysis;
    if (!a || !a.trend || !a.trend.length) return;
    var wrap = document.querySelector('#exams-body [data-ex-chart]');
    if (!wrap) return;
    var old = wrap.querySelector('svg.ex-chart');
    if (old && wrap.getAttribute('data-chart-w') === String(Math.round(wrap.clientWidth))) return;
    if (old) old.parentNode.removeChild(old);
    var w = wrap.clientWidth || 720;
    var note = wrap.querySelector('.ex-chart-note');
    wrap.insertBefore(buildTrendChart(a.trend, w), note);
    wrap.setAttribute('data-chart-w', String(Math.round(w)));
  }

  function renderExamList(allExams) {
    var card = el('section', 'ex-card');
    var head = el('div', 'ex-card-head');
    var titleBox = el('div');
    titleBox.appendChild(el('h3', '', '考试记录'));
    head.appendChild(titleBox);
    card.appendChild(head);

    var list = state.subject ? allExams.filter(function (e) { return e.subjectKey === state.subject; }) : allExams.slice();
    titleBox.appendChild(el('p', 'ex-card-sub', (state.subject ? subjectByKey(state.subject).name + ' · ' : '') + '共 ' + list.length + ' 次 · 点任意一条可编辑或删除'));

    if (!list.length) {
      card.appendChild(el('p', 'ex-empty-mini', '这个科目还没有考试记录。'));
      return card;
    }

    // 每科「下一次（时间更晚的那次）」作为对比基准：列表是倒序的，扫一遍记下每科上一次见到的分数
    var laterBySubject = {};
    var deltaById = {};
    allExams.forEach(function (e) {
      if (laterBySubject[e.subjectKey]) deltaById[e.id] = Math.round((e.percent - laterBySubject[e.subjectKey].percent) * 10) / 10;
      laterBySubject[e.subjectKey] = e;
    });

    var box = el('div', 'ex-list');
    list.forEach(function (e) {
      var btn = el('button', 'ex-item');
      btn.type = 'button';
      btn.setAttribute('data-action', 'edit');
      btn.setAttribute('data-id', e.id);
      btn.title = '点击查看 / 编辑这次考试';

      var badge = el('span', 'ex-date-badge');
      if (e.datePrecision === 'day' && e.date) {
        badge.appendChild(el('strong', '', e.date.slice(5)));
        badge.appendChild(el('span', '', e.date.slice(0, 4)));
      } else if (e.datePrecision === 'month' && e.date) {
        badge.appendChild(el('strong', '', Number(e.date.slice(5, 7)) + '月'));
        badge.appendChild(el('span', '', '约 ' + e.date.slice(0, 4)));
      } else {
        badge.appendChild(el('strong', '', '日期'));
        badge.appendChild(el('span', '', '不详'));
      }
      btn.appendChild(badge);

      var main = el('span', 'ex-item-main');
      main.appendChild(el('span', 'ex-item-title', e.title));
      var meta = e.subject + ' · 得分 ' + e.score + ' / ' + e.fullScore + ' · 错题 ' + e.wrongCount + ' 道';
      if (e.lost) meta += ' · 丢 ' + e.lost + ' 分';
      if (e.rank) meta += ' · 班级排名 ' + e.rank;
      if (e.photos && e.photos.length) meta += ' · 试卷照片 ' + e.photos.length + ' 张';
      main.appendChild(el('span', 'ex-item-meta', meta));
      if (e.wrongQuestions && e.wrongQuestions.length) {
        var tags = el('span', 'ex-item-tags');
        e.wrongQuestions.slice(0, 3).forEach(function (q) {
          tags.appendChild(el('span', 'ex-tag', q.tag + (q.lost ? ' −' + q.lost : '')));
        });
        if (e.wrongQuestions.length > 3) tags.appendChild(el('span', 'ex-tag is-approx', '＋' + (e.wrongQuestions.length - 3) + ' 道'));
        main.appendChild(tags);
      }
      btn.appendChild(main);

      var side = el('span', 'ex-item-side');
      var score = el('span', 'ex-item-score');
      score.appendChild(document.createTextNode(String(e.score)));
      score.appendChild(el('small', '', ' / ' + e.fullScore));
      side.appendChild(score);
      side.appendChild(el('span', 'ex-item-rate', e.percent + '%'));
      side.appendChild(el('span', 'ex-delta ' + deltaClass(deltaById[e.id]), deltaById[e.id] === undefined ? '首次记录' : '较上次 ' + deltaText(deltaById[e.id])));
      btn.appendChild(side);

      box.appendChild(btn);
    });
    card.appendChild(box);
    return card;
  }

  function renderDiagnosisCard(a) {
    var card = el('section', 'ex-card');
    var head = el('div', 'ex-card-head');
    var titleBox = el('div');
    titleBox.appendChild(el('h3', '', '量化诊断'));
    titleBox.appendChild(el('p', 'ex-card-sub', '下面每个数字都由程序先算好，不靠模型猜。'));
    head.appendChild(titleBox);
    card.appendChild(head);

    // 程序提醒
    if (a.reminders && a.reminders.length) {
      var remBox = el('div', 'ex-reminders');
      a.reminders.forEach(function (r) {
        var item = el('div', 'ex-reminder' + (r.level === 'warn' ? ' is-warn' : r.level === 'good' ? ' is-good' : ''));
        item.appendChild(el('strong', '', r.title));
        item.appendChild(el('p', '', r.text));
        remBox.appendChild(item);
      });
      card.appendChild(remBox);
    }

    // 反复丢分的知识点
    card.appendChild(el('h4', '', '反复丢分的知识点'));
    if (!a.weakPoints || !a.weakPoints.length) {
      card.appendChild(el('p', 'ex-empty-mini', '还没有录入错题失分点。记考试时顺手写「知识点 + 错因 + 丢几分」，这里就会自动找出反复丢分的地方。'));
    } else {
      var maxW = 0;
      a.weakPoints.forEach(function (w) { if (w.weight > maxW) maxW = w.weight; });
      var list = el('div', 'ex-weak-list');
      a.weakPoints.slice(0, 8).forEach(function (w, i) {
        var row = el('div', 'ex-weak');
        row.appendChild(el('span', 'ex-weak-rank', String(i + 1)));
        var body = el('div', 'ex-weak-body');
        var top = el('div', 'ex-weak-top');
        top.appendChild(el('span', 'ex-weak-name', w.tag));
        top.appendChild(el('span', 'ex-weak-meta', '出现 ' + w.times + ' 次 · 丢 ' + w.totalLost + ' 分'));
        body.appendChild(top);
        var bar = el('div', 'ex-weak-bar');
        var fill = el('i');
        fill.style.width = Math.max(6, Math.round((w.weight / (maxW || 1)) * 100)) + '%';
        bar.appendChild(fill);
        body.appendChild(bar);
        var sub = el('div', 'ex-weak-sub');
        sub.appendChild(el('span', '', w.subject + ' · ' + w.examCount + ' 场考试 · 最近 ' + w.lastDateLabel));
        if (w.inLedger) {
          var tag = el('span', 'ex-tag is-ledger', '账本也有 ' + w.ledgerCount + ' 题');
          tag.title = '错题账本里有 ' + w.ledgerCount + ' 道同类标签的题';
          sub.appendChild(tag);
        }
        body.appendChild(sub);
        row.appendChild(body);
        list.appendChild(row);
      });
      card.appendChild(list);
    }

    // 错因结构
    card.appendChild(el('h4', '', '错因结构（按丢分排序）'));
    if (!a.causes || !a.causes.length) {
      card.appendChild(el('p', 'ex-empty-mini', '还没有错题错因数据。'));
    } else {
      var causes = el('div', 'ex-cause-list');
      a.causes.forEach(function (c) {
        var row = el('div', 'ex-cause');
        row.appendChild(el('span', 'ex-cause-label', c.label));
        var bar = el('span', 'ex-cause-bar');
        var fill = el('i');
        var widthPct = a.summary.totalLost > 0 ? c.lostSharePercent : c.sharePercent;
        fill.style.width = Math.max(4, Math.round(widthPct)) + '%';
        bar.appendChild(fill);
        row.appendChild(bar);
        row.appendChild(el('span', 'ex-cause-num', c.count + ' 道 · 丢 ' + c.lost + ' 分 · 占丢分 ' + c.lostSharePercent + '%'));
        causes.appendChild(row);
      });
      card.appendChild(causes);
    }

    // 各科对比
    if (!state.subject && a.subjects && a.subjects.length >= 2) {
      card.appendChild(el('h4', '', '各科对比'));
      var subs = el('div', 'ex-subject-list');
      a.subjects.forEach(function (s) {
        var row = el('div', 'ex-subject-row');
        row.appendChild(el('span', 'ex-subject-name', s.name));
        var bar = el('span', 'ex-cause-bar');
        var fill = el('i');
        fill.style.width = Math.max(4, Math.round(s.avgPercent || 0)) + '%';
        bar.appendChild(fill);
        row.appendChild(bar);
        row.appendChild(el('span', 'ex-subject-num', s.count + ' 次 · 平均 ' + s.avgPercent + '% · 最近 ' + s.latestPercent + '%'));
        subs.appendChild(row);
      });
      card.appendChild(subs);
    }
    return card;
  }

  function renderAiCard(a) {
    var card = el('section', 'ex-card');
    var head = el('div', 'ex-card-head');
    var titleBox = el('div');
    titleBox.appendChild(el('h3', '', 'AI 额外分析'));
    titleBox.appendChild(el('p', 'ex-card-sub', '可选：让大模型在程序算好的趋势和弱项之上，再写一份考试复盘。'));
    head.appendChild(titleBox);
    card.appendChild(head);

    var box = el('div', 'ex-ai-box');
    var data = state.data;
    var ai = data.ai;
    if (!data.aiConfigured) {
      var neutral = el('div', 'ex-ai-neutral');
      neutral.appendChild(el('strong', '', '还没配置大模型，AI 额外分析先歇着。'));
      neutral.appendChild(document.createTextNode(' 量化诊断（趋势、弱项、错因、提醒）不依赖 AI，已经能用。配好 Key 后可以多一份 AI 复盘。'));
      if (data.aiHint) neutral.appendChild(el('div', '', data.aiHint));
      box.appendChild(neutral);
      var setBtn = el('button', 'ex-btn ex-btn-sm', '去设置配置 Key');
      setBtn.type = 'button';
      setBtn.setAttribute('data-action', 'open-settings');
      box.appendChild(setBtn);
      card.appendChild(box);
      return card;
    }

    var actions = el('div', 'ex-ai-actions');
    var btn = el('button', 'ex-btn ex-btn-sm is-primary', state.aiLoading ? 'AI 正在分析…（约 20～60 秒）' : (ai ? '重新生成 AI 额外分析' : '让 AI 额外分析'));
    btn.type = 'button';
    btn.setAttribute('data-action', 'ai');
    btn.disabled = state.aiLoading || !a.summary.count;
    actions.appendChild(btn);
    if (state.aiLoading) actions.appendChild(el('span', 'ex-ai-status is-busy', '正在读考试趋势与失分点，请稍等…'));
    box.appendChild(actions);

    if (state.aiError) {
      var err = el('p', 'ex-ai-status is-err', 'AI 分析没有完成：' + state.aiError);
      box.appendChild(err);
    }

    if (ai && ai.content) {
      var meta = el('p', 'ex-ai-meta', '生成于 ' + formatTime(ai.generatedAt) + ' · 模型 ' + (ai.model || '—') + ' · 范围 ' + (ai.subjectName || a.subjectName) + ' · 记录 ' + (ai.count || 0) + ' 次');
      box.appendChild(meta);
      var out = el('div', 'ex-ai-output');
      renderMarkdown(out, ai.content);
      box.appendChild(out);

      var ctxToggle = el('button', 'ex-btn ex-btn-sm', state.showAiCtx ? '收起模型读到的数据' : '查看模型读到的数据');
      ctxToggle.type = 'button';
      ctxToggle.setAttribute('data-action', 'ai-ctx');
      ctxToggle.setAttribute('aria-expanded', state.showAiCtx ? 'true' : 'false');
      box.appendChild(ctxToggle);
      if (state.showAiCtx) {
        var ctxWrap = el('div', 'ex-ai-ctx-wrap');
        ctxWrap.appendChild(el('p', 'ex-ai-ctx-note', '下面就是这次实际发给大模型的量化数据（不含任何密钥）：'));
        ctxWrap.appendChild(el('pre', 'ex-ai-ctx', ai.contextText || ''));
        box.appendChild(ctxWrap);
      }
    } else if (!state.aiLoading) {
      box.appendChild(el('p', 'ex-ai-meta', '点上面的按钮，会把当前范围（' + a.subjectName + '）的逐次得分、趋势、反复丢分的知识点、错因结构和提醒交给大模型写复盘；数字仍是程序算好的，模型只负责解释和建议。'));
    }
    card.appendChild(box);
    return card;
  }

  function render() {
    var body = $('exams-body');
    if (!body) return;
    clear(body);

    if (!state.data) {
      if (state.loading) {
        body.appendChild(el('p', 'ex-empty-mini', '正在读取考试记录…'));
        return;
      }
      var errBox = el('div', 'ex-empty');
      errBox.appendChild(el('div', 'ex-empty-icon', '📝'));
      errBox.appendChild(el('h3', '', '读取考试记录失败'));
      errBox.appendChild(el('p', '', state.loadError || '本地服务没有返回数据，请稍后重试。'));
      var retry = el('button', 'ex-btn is-primary', '重试');
      retry.type = 'button';
      retry.setAttribute('data-action', 'retry');
      errBox.appendChild(retry);
      body.appendChild(errBox);
      return;
    }

    var data = state.data;
    if (!data.exams || !data.exams.length) {
      var empty = el('div', 'ex-empty');
      empty.appendChild(el('div', 'ex-empty-icon', '📝'));
      empty.appendChild(el('h3', '', '还没有考试记录'));
      empty.appendChild(el('p', '', '第一次月考、期中、周测、单元测验都可以记在这里：填一下科目、时间和分数，错的题按知识点记一笔就行。日期只记得大概月份、甚至完全记不清也没关系。'));
      empty.appendChild(el('p', '', '每次考试都会在考试文件夹里自动建一个专属子文件夹；上传的试卷照片也存进那场考试自己的 photos/ 里，不用手动整理。'));
      empty.appendChild(el('p', 'ex-empty-path', '考试文件夹：' + (data.dir || '（数据目录）/exams')));
      var cta = el('button', 'ex-btn is-primary', '＋ 记第一次考试');
      cta.type = 'button';
      cta.setAttribute('data-action', 'new');
      empty.appendChild(cta);
      body.appendChild(empty);
      return;
    }

    var a = data.analysis;
    body.appendChild(renderHero(a));
    var grid = el('div', 'exams-grid');
    var main = el('div', 'exams-main');
    main.appendChild(renderTrendCard(a));
    main.appendChild(renderExamList(data.exams));
    grid.appendChild(main);
    var side = el('div', 'exams-side');
    side.appendChild(renderDiagnosisCard(a));
    side.appendChild(renderAiCard(a));
    grid.appendChild(side);
    body.appendChild(grid);
    mountCharts();
  }

  // ------------------------------------------------------------ 考试弹窗：表单

  function formMsg(msg, ok) {
    var box = $('exam-form-msg');
    if (!msg) {
      box.hidden = true;
      box.textContent = '';
      return;
    }
    box.hidden = false;
    box.textContent = msg;
    box.classList.toggle('is-ok', !!ok);
  }

  function updateRatePreview() {
    var box = $('exam-rate-preview');
    if (!box) return;
    clear(box);
    var score = Number($('exam-score').value);
    var full = Number($('exam-full').value);
    if ($('exam-score').value === '' || $('exam-full').value === '' || !isFinite(score) || !isFinite(full) || full <= 0) {
      box.textContent = '填入得分和满分后，会自动算得分率。';
      return;
    }
    if (score > full) {
      box.textContent = '得分不能超过满分，请检查一下。';
      return;
    }
    var percent = Math.round((score / full) * 1000) / 10;
    box.appendChild(document.createTextNode('这次得分率：'));
    box.appendChild(el('strong', '', percent + '%'));
    box.appendChild(document.createTextNode('（' + score + ' / ' + full + '）—— 只填得分和满分也可以，错题可以以后再补。'));
  }

  function defaultSubjectKey() {
    var enabled = state.data && Array.isArray(state.data.enabledSubjects) ? state.data.enabledSubjects : [];
    var list = subjectsMeta();
    for (var i = 0; i < list.length; i++) {
      if (enabled.indexOf(list[i].name) >= 0) return list[i].key;
    }
    return list.some(function (s) { return s.key === 'math'; }) ? 'math' : (list[0] ? list[0].key : 'other');
  }

  function fillSubjectSelect(selectedKey) {
    var sel = $('exam-subject');
    clear(sel);
    var enabled = state.data && Array.isArray(state.data.enabledSubjects) ? state.data.enabledSubjects : [];
    var list = subjectsMeta();
    list.forEach(function (s) {
      // 与设置页「学科显示」一致：只列出启用学科，外加「理综 / 其他」兜底；编辑旧记录时保留它原本的学科
      var always = s.key === 'other' || s.key === 'science' || s.key === selectedKey;
      if (!always && enabled.length && enabled.indexOf(s.name) < 0) return;
      var o = document.createElement('option');
      o.value = s.key;
      o.textContent = s.name;
      sel.appendChild(o);
    });
    var want = selectedKey || defaultSubjectKey();
    sel.value = want;
    if (sel.value !== want) {
      var o2 = document.createElement('option');
      o2.value = want;
      o2.textContent = subjectByKey(want).name;
      sel.appendChild(o2);
      sel.value = want;
    }
  }

  function addWrongRow(data) {
    var rows = $('exam-wrong-rows');
    var row = el('div', 'ex-wrong-row');
    var tag = el('input', 'exw-tag');
    tag.type = 'text';
    tag.maxLength = 80;
    tag.placeholder = '知识点 / 题号（必填，如 函数单调性）';
    tag.setAttribute('aria-label', '错题知识点或题号');
    tag.value = (data && data.tag) || '';
    row.appendChild(tag);

    var cause = el('select', 'exw-cause');
    cause.setAttribute('aria-label', '错因');
    CAUSE_OPTIONS.forEach(function (c) {
      var o = document.createElement('option');
      o.value = c.key;
      o.textContent = c.label;
      cause.appendChild(o);
    });
    cause.value = (data && data.cause) || 'unknown';
    row.appendChild(cause);

    var lost = el('input', 'exw-lost');
    lost.type = 'number';
    lost.inputMode = 'decimal';
    lost.min = '0';
    lost.step = '0.5';
    lost.placeholder = '失分';
    lost.setAttribute('aria-label', '这道题丢了几分');
    lost.value = data && data.lost ? String(data.lost) : '';
    row.appendChild(lost);

    var note = el('input', 'exw-note');
    note.type = 'text';
    note.maxLength = 300;
    note.placeholder = '备注（可选，如：求导后没列表）';
    note.setAttribute('aria-label', '错题备注');
    note.value = (data && data.note) || '';
    row.appendChild(note);

    var del = el('button', 'ex-wrong-del', '×');
    del.type = 'button';
    del.title = '移除这一行';
    del.setAttribute('aria-label', '移除这道错题');
    row.appendChild(del);
    rows.appendChild(row);
  }

  function photoUrl(examId, rel) {
    var name = String(rel || '').replace(/^photos\//, '');
    return '/api/exams/photo/' + encodeURIComponent(examId) + '/' + encodeURIComponent(name);
  }

  function renderPhotoStrip() {
    var strip = $('exam-photo-strip');
    if (!strip) return;
    clear(strip);
    state.photos.forEach(function (p, index) {
      var thumb = el('div', 'ex-photo-thumb');
      var link = document.createElement('a');
      link.href = p.url;
      link.target = '_blank';
      link.rel = 'noopener';
      link.title = '点击查看大图';
      var img = document.createElement('img');
      img.src = p.url;
      img.alt = p.filename || '试卷照片';
      link.appendChild(img);
      thumb.appendChild(link);
      var rm = el('button', 'ex-photo-remove', '×');
      rm.type = 'button';
      rm.title = '移除这张照片';
      rm.setAttribute('aria-label', '移除这张照片');
      rm.setAttribute('data-photo-remove', String(index));
      thumb.appendChild(rm);
      strip.appendChild(thumb);
    });
    var add = el('label', 'ex-photo-add');
    add.setAttribute('for', 'exam-photo-input');
    add.appendChild(el('span', '', '＋ 上传试卷照片'));
    add.appendChild(el('small', '', '可多选，自动压缩'));
    var input = document.createElement('input');
    input.type = 'file';
    input.id = 'exam-photo-input';
    input.accept = 'image/jpeg,image/png,image/webp,image/bmp,image/heic,image/heif';
    input.multiple = true;
    input.hidden = true;
    add.appendChild(input);
    strip.appendChild(add);
  }

  function readFileAsDataUrl(file) {
    return new Promise(function (resolve, reject) {
      var reader = new FileReader();
      reader.onload = function () { resolve(String(reader.result || '')); };
      reader.onerror = function () { reject(new Error('读取图片失败')); };
      reader.readAsDataURL(file);
    });
  }

  function loadImageElement(url) {
    return new Promise(function (resolve, reject) {
      var img = new Image();
      img.onload = function () { resolve(img); };
      img.onerror = function () { reject(new Error('浏览器无法解码这张图片')); };
      img.src = url;
    });
  }

  // 与看板拖拽上传同一套压缩口径：浏览器能解码的位图压到最长边 2048 的 JPEG，HEIC 原样上传
  function compressImage(file) {
    var type = String(file.type || '').toLowerCase();
    var name = String(file.name || '').toLowerCase();
    var decodable = /^image\/(jpeg|jpg|png|webp|bmp)$/.test(type) || (!type && /\.(jpe?g|png|webp|bmp)$/.test(name));
    if (!decodable) {
      return readFileAsDataUrl(file).then(function (dataUrl) {
        if (/\.(heic|heif)$/.test(name) && !/^data:image\/(heic|heif)/i.test(dataUrl)) {
          var b64 = dataUrl.replace(/^data:[^,]*,/, '');
          return 'data:' + (/\.heif$/.test(name) ? 'image/heif' : 'image/heic') + ';base64,' + b64;
        }
        return dataUrl;
      });
    }
    return readFileAsDataUrl(file)
      .then(function (dataUrl) {
        return loadImageElement(dataUrl).then(function (img) {
          var w = img.naturalWidth || img.width;
          var h = img.naturalHeight || img.height;
          if (!w || !h) throw new Error('图片尺寸异常');
          var smallEnough = Math.max(w, h) <= 2048 && file.size <= 2.5 * 1024 * 1024 && /^image\/(jpeg|jpg|png|webp)$/.test(type);
          if (smallEnough) return dataUrl;
          var scale = Math.min(1, 2048 / Math.max(w, h));
          var cw = Math.max(1, Math.round(w * scale));
          var ch = Math.max(1, Math.round(h * scale));
          var canvas = document.createElement('canvas');
          canvas.width = cw;
          canvas.height = ch;
          var ctx2d = canvas.getContext('2d');
          if (!ctx2d) return dataUrl;
          ctx2d.fillStyle = '#ffffff';
          ctx2d.fillRect(0, 0, cw, ch);
          ctx2d.drawImage(img, 0, 0, cw, ch);
          return canvas.toDataURL('image/jpeg', 0.85);
        });
      })
      .catch(function () { return readFileAsDataUrl(file); });
  }

  function addPhotos(files) {
    var list = Array.prototype.slice.call(files || []).filter(function (f) {
      return f && ((f.type && f.type.indexOf('image/') === 0) || /\.(jpe?g|png|webp|bmp|heic|heif)$/i.test(f.name || ''));
    });
    if (!list.length) return;
    var room = 12 - state.photos.length;
    if (room <= 0) { toast('每场考试最多保存 12 张照片'); return; }
    if (list.length > room) { list = list.slice(0, room); toast('每场考试最多保存 12 张照片，已取前 ' + room + ' 张'); }
    var hint = $('exam-photo-hint');
    var oldHint = hint ? hint.textContent : '';
    var done = 0;
    var failed = 0;
    var chain = Promise.resolve();
    list.forEach(function (file) {
      chain = chain.then(function () {
        if (hint) hint.textContent = '正在压缩照片 ' + (done + failed + 1) + ' / ' + list.length + '…';
        return compressImage(file).then(function (dataUrl) {
          state.photos.push({ existing: false, dataUrl: dataUrl, filename: file.name || ('photo-' + Date.now() + '.jpg'), url: dataUrl });
          done++;
          renderPhotoStrip();
        }).catch(function () { failed++; });
      });
    });
    chain.then(function () {
      if (hint) hint.textContent = oldHint;
      if (failed) toast('有 ' + failed + ' 张照片处理失败，请换格式再试');
      else if (done) toast('已加入 ' + done + ' 张试卷照片');
    });
  }

  function updateDateUI() {
    var display = $('exam-date-display');
    var hidden = $('exam-date');
    var segs = document.querySelectorAll('#exam-date-wrap .ex-seg');
    Array.prototype.forEach.call(segs, function (b) {
      var active = b.getAttribute('data-precision') === state.datePrecision;
      b.classList.toggle('is-active', active);
      b.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
    if (hidden) hidden.value = state.dateValue || '';
    if (!display) return;
    if (state.datePrecision === 'day') {
      display.textContent = state.dateValue ? state.dateValue + '（' + weekdayOf(state.dateValue) + '）' : '选择日期…';
    } else if (state.datePrecision === 'month') {
      display.textContent = state.dateValue ? state.dateValue.slice(0, 4) + ' 年 ' + Number(state.dateValue.slice(5, 7)) + ' 月（约）' : '选择月份…';
    } else {
      display.textContent = '记不清了（日期不详，趋势按录入时间排）';
    }
    display.setAttribute('aria-expanded', state.calOpen ? 'true' : 'false');
  }

  function closeCalendar() {
    state.calOpen = false;
    var cal = $('exam-cal');
    if (cal) cal.hidden = true;
    var display = $('exam-date-display');
    if (display) display.setAttribute('aria-expanded', 'false');
  }

  function renderCalendar() {
    var cal = $('exam-cal');
    if (!cal) return;
    clear(cal);
    var head = el('div', 'ex-cal-head');
    var prev = el('button', 'ex-cal-nav', '‹');
    prev.type = 'button';
    prev.setAttribute('data-cal-nav', 'prev');
    prev.setAttribute('aria-label', '上一页');
    var title = el('span', 'ex-cal-title', state.datePrecision === 'month' ? state.calYear + ' 年' : state.calYear + ' 年 ' + (state.calMonth + 1) + ' 月');
    var next = el('button', 'ex-cal-nav', '›');
    next.type = 'button';
    next.setAttribute('data-cal-nav', 'next');
    next.setAttribute('aria-label', '下一页');
    head.appendChild(prev);
    head.appendChild(title);
    head.appendChild(next);
    cal.appendChild(head);

    if (state.datePrecision === 'month') {
      var mgrid = el('div', 'ex-cal-grid is-months');
      for (var m = 1; m <= 12; m++) {
        var mv = pad2(m);
        var b = el('button', 'ex-cal-day is-month' + (state.dateValue === state.calYear + '-' + mv ? ' is-selected' : ''), m + ' 月');
        b.type = 'button';
        b.setAttribute('data-month', mv);
        mgrid.appendChild(b);
      }
      cal.appendChild(mgrid);
      var mquick = el('div', 'ex-cal-quick');
      var thisYear = el('button', 'ex-btn ex-btn-sm', '今年');
      thisYear.type = 'button';
      thisYear.setAttribute('data-cal-quick', 'this-year');
      mquick.appendChild(thisYear);
      var mclose = el('button', 'ex-btn ex-btn-sm', '关闭');
      mclose.type = 'button';
      mclose.setAttribute('data-cal-quick', 'close');
      mquick.appendChild(mclose);
      cal.appendChild(mquick);
      return;
    }

    var grid = el('div', 'ex-cal-grid');
    ['一', '二', '三', '四', '五', '六', '日'].forEach(function (d) {
      grid.appendChild(el('span', 'ex-cal-dow', d));
    });
    var y = state.calYear, mo = state.calMonth;
    var firstDow = (new Date(y, mo, 1).getDay() + 6) % 7; // 周一开头
    var daysInMonth = new Date(y, mo + 1, 0).getDate();
    var prevDays = new Date(y, mo, 0).getDate();
    var today = todayStr();
    for (var i = 0; i < 42; i++) {
      var dayNum = i - firstDow + 1;
      var cy = y, cmo = mo, out = false;
      if (dayNum < 1) { out = true; cmo = mo - 1; if (cmo < 0) { cmo = 11; cy = y - 1; } var pn = prevDays + dayNum; dayNum = pn; }
      else if (dayNum > daysInMonth) { out = true; cmo = mo + 1; if (cmo > 11) { cmo = 0; cy = y + 1; } dayNum = dayNum - daysInMonth; }
      var ds = cy + '-' + pad2(cmo + 1) + '-' + pad2(dayNum);
      var cls = 'ex-cal-day' + (out ? ' is-out' : '') + (ds === today ? ' is-today' : '') + (ds === state.dateValue ? ' is-selected' : '');
      var db = el('button', cls, String(dayNum));
      db.type = 'button';
      db.setAttribute('data-day', ds);
      if (ds === today) db.title = '今天';
      grid.appendChild(db);
    }
    cal.appendChild(grid);
    var quick = el('div', 'ex-cal-quick');
    function quickBtn(label, action) {
      var b2 = el('button', 'ex-btn ex-btn-sm', label);
      b2.type = 'button';
      b2.setAttribute('data-cal-quick', action);
      return b2;
    }
    quick.appendChild(quickBtn('今天', 'today'));
    quick.appendChild(quickBtn('昨天', 'yesterday'));
    quick.appendChild(quickBtn('关闭', 'close'));
    cal.appendChild(quick);
  }

  function openCalendar() {
    if (state.datePrecision === 'none') return;
    var now = new Date();
    var y = now.getFullYear(), mo = now.getMonth();
    var m = /^(\d{4})-(\d{2})/.exec(state.dateValue || '');
    if (m) { y = Number(m[1]); mo = Number(m[2]) - 1; }
    state.calYear = y;
    state.calMonth = mo;
    state.calOpen = true;
    $('exam-cal').hidden = false;
    renderCalendar();
    updateDateUI();
  }

  function setDatePrecision(p) {
    if (p !== 'day' && p !== 'month' && p !== 'none') return;
    if (p === state.datePrecision) return;
    var now = new Date();
    if (p === 'none') {
      state.dateValue = '';
    } else if (p === 'month') {
      if (/^\d{4}-\d{2}-\d{2}$/.test(state.dateValue)) state.dateValue = state.dateValue.slice(0, 7);
      else if (!/^\d{4}-\d{2}$/.test(state.dateValue)) state.dateValue = now.getFullYear() + '-' + pad2(now.getMonth() + 1);
    } else {
      if (/^\d{4}-\d{2}-\d{2}$/.test(state.dateValue)) { /* 保留 */ }
      else if (/^\d{4}-\d{2}$/.test(state.dateValue)) state.dateValue = state.dateValue + '-01';
      else state.dateValue = todayStr(now);
    }
    state.datePrecision = p;
    closeCalendar();
    updateDateUI();
  }

  function resetDeleteArm() {
    state.deleteArmed = false;
    if (state.deleteTimer) { clearTimeout(state.deleteTimer); state.deleteTimer = null; }
    var btn = $('btn-exam-delete');
    if (btn) {
      btn.classList.remove('is-confirming');
      btn.textContent = '删除这次考试';
    }
  }

  function openExamForm(exam) {
    if (!state.data) return;
    state.lastFocus = document.activeElement;
    state.editingId = exam ? exam.id : null;
    state.modalOpen = true;
    state.saving = false;
    resetDeleteArm();

    var initialSubjectKey = exam ? exam.subjectKey : defaultSubjectKey();
    var meta = subjectByKey(initialSubjectKey);
    var sel = $('exam-subject');
    fillSubjectSelect(initialSubjectKey);
    state.lastDefaultFull = meta.fullScore;
    $('exam-title').value = exam ? exam.title : '';
    $('exam-full').value = exam ? exam.fullScore : meta.fullScore;
    $('exam-score').value = exam ? exam.score : '';
    $('exam-rank').value = exam && exam.rank ? exam.rank : '';
    $('exam-note').value = exam ? exam.note || '' : '';

    if (exam) {
      state.datePrecision = exam.datePrecision || 'none';
      state.dateValue = exam.date || '';
      if (state.datePrecision === 'none') state.dateValue = '';
      else if (state.datePrecision === 'day' && !/^\d{4}-\d{2}-\d{2}$/.test(state.dateValue)) state.dateValue = todayStr();
      else if (state.datePrecision === 'month' && !/^\d{4}-\d{2}$/.test(state.dateValue)) state.dateValue = todayStr().slice(0, 7);
    } else {
      state.datePrecision = 'day';
      state.dateValue = todayStr();
    }
    closeCalendar();
    updateDateUI();

    var rows = $('exam-wrong-rows');
    clear(rows);
    if (exam && exam.wrongQuestions && exam.wrongQuestions.length) {
      exam.wrongQuestions.forEach(function (q) { addWrongRow(q); });
    } else {
      addWrongRow(null);
    }

    state.photos = exam ? exam.photos.map(function (rel) { return { existing: true, rel: rel, url: photoUrl(exam.id, rel), filename: rel.replace(/^photos\//, '') }; }) : [];
    renderPhotoStrip();
    var hint = $('exam-photo-hint');
    if (hint) {
      hint.textContent = exam
        ? '照片保存在 exams/' + exam.id + '/photos/（已有 ' + state.photos.length + ' 张）'
        : '保存后自动建文件夹，照片放进 exams/<自动编号>/photos/';
    }

    formMsg('');
    $('exam-dialog-title').textContent = exam ? '编辑考试记录' : '记一次考试';
    $('btn-exam-save').textContent = '保存考试记录';
    $('btn-exam-save').disabled = false;
    $('btn-exam-delete').hidden = !exam;
    var modal = $('exam-modal');
    modal.hidden = false;
    var dialog = modal.querySelector('.exam-dialog');
    if (dialog) dialog.scrollTop = 0;
    updateRatePreview();
    try { $('exam-title').focus({ preventScroll: true }); } catch (e) { /* ignore */ }
  }

  function closeExamForm(force) {
    if (state.saving && !force) return;
    state.modalOpen = false;
    state.editingId = null;
    state.calOpen = false;
    closeCalendar();
    resetDeleteArm();
    var modal = $('exam-modal');
    if (modal) modal.hidden = true;
    // 释放新照片的预览（dataURL 没有 objectURL 泄漏；保留字段清空）
    state.photos = [];
    if (state.lastFocus && document.contains(state.lastFocus) && typeof state.lastFocus.focus === 'function') {
      try { state.lastFocus.focus({ preventScroll: true }); } catch (e) { /* ignore */ }
    }
  }

  function submitExam() {
    if (state.saving) return;
    formMsg('');
    var title = $('exam-title').value.trim();
    var subjectKey = $('exam-subject').value || 'math';
    var scoreRaw = $('exam-score').value.trim();
    var fullRaw = $('exam-full').value.trim();
    var rankRaw = $('exam-rank').value.trim();
    var score = Number(scoreRaw);
    var full = Number(fullRaw);
    if (scoreRaw === '' || !isFinite(score) || score < 0) return formMsg('请填写得分（不小于 0 的数字）。');
    if (fullRaw === '' || !isFinite(full) || full <= 0) return formMsg('请填写满分（大于 0 的数字）。');
    if (score > full) return formMsg('得分不能超过满分，请检查一下。');
    if (rankRaw !== '' && (!isFinite(Number(rankRaw)) || Number(rankRaw) < 1)) return formMsg('班级排名应是正整数，不记得可以不填。');
    if (state.datePrecision !== 'none' && !state.dateValue) return formMsg('请选择考试时间，或点「记不清」。');

    var wrong = [];
    var rows = document.querySelectorAll('#exam-wrong-rows .ex-wrong-row');
    for (var i = 0; i < rows.length; i++) {
      var row = rows[i];
      var tag = row.querySelector('.exw-tag').value.trim();
      var cause = row.querySelector('.exw-cause').value || 'unknown';
      var lostRaw = row.querySelector('.exw-lost').value.trim();
      var lost = lostRaw === '' ? 0 : Number(lostRaw);
      var note = row.querySelector('.exw-note').value.trim();
      if (!isFinite(lost) || lost < 0) return formMsg('第 ' + (i + 1) + ' 道错题的失分要填不小于 0 的数字。');
      if (!tag && !note && !lost && cause === 'unknown') continue; // 空行忽略
      if (!tag) return formMsg('第 ' + (i + 1) + ' 道错题还没填「知识点 / 题号」；不记这道题的话点右边的 × 移除这一行。');
      wrong.push({ tag: tag, cause: cause, lost: lost, note: note });
    }

    var keptPhotos = state.photos.filter(function (p) { return p.existing; }).map(function (p) { return p.rel; });
    var newPhotos = state.photos.filter(function (p) { return !p.existing; }).map(function (p) { return { dataUrl: p.dataUrl, filename: p.filename }; });
    var exam = {
      id: state.editingId || undefined,
      title: title,
      subject: subjectKey,
      date: state.datePrecision === 'none' ? '' : state.dateValue,
      datePrecision: state.datePrecision,
      score: score,
      fullScore: full,
      rank: rankRaw === '' ? null : Number(rankRaw),
      wrongQuestions: wrong,
      note: $('exam-note').value.trim(),
      photos: keptPhotos,
    };

    state.saving = true;
    var saveBtn = $('btn-exam-save');
    saveBtn.disabled = true;
    saveBtn.textContent = '保存中…';
    apiFetch('/api/exams', { exam: exam, newPhotos: newPhotos, subject: state.subject }).then(function (res) {
      state.saving = false;
      saveBtn.disabled = false;
      saveBtn.textContent = '保存考试记录';
      if (!res.body || !res.body.ok) {
        formMsg('保存失败：' + ((res.body && res.body.error) || '未知错误'));
        return;
      }
      var editing = !!state.editingId;
      closeExamForm(true);
      state.data = res.body;
      if (state.subject && !res.body.exams.some(function (e) { return e.subjectKey === state.subject; })) state.subject = '';
      render();
      toast(editing ? '已更新考试记录' : '已保存考试记录');
    });
  }

  function handleDelete() {
    if (!state.editingId) return;
    if (!state.deleteArmed) {
      state.deleteArmed = true;
      state.deleteTimer = setTimeout(resetDeleteArm, 4000);
      var btn = $('btn-exam-delete');
      btn.classList.add('is-confirming');
      btn.textContent = '再点一次确认删除（连同这个考试文件夹）';
      return;
    }
    resetDeleteArm();
    var id = state.editingId;
    var btn2 = $('btn-exam-delete');
    btn2.disabled = true;
    apiFetch('/api/exams/delete', { id: id, subject: state.subject }).then(function (res) {
      btn2.disabled = false;
      if (!res.body || !res.body.ok) {
        formMsg('删除失败：' + ((res.body && res.body.error) || '未知错误'));
        return;
      }
      closeExamForm(true);
      state.data = res.body;
      if (state.subject && !res.body.exams.some(function (e) { return e.subjectKey === state.subject; })) state.subject = '';
      render();
      toast('已删除这次考试记录');
    });
  }

  // ------------------------------------------------------------ AI 额外分析 / 文件夹 / 开关

  function runAi() {
    if (state.aiLoading || !state.data || !state.data.aiConfigured) return;
    state.aiLoading = true;
    state.aiError = '';
    state.showAiCtx = false;
    render();
    apiFetch('/api/exams/ai', { subject: state.subject }).then(function (res) {
      state.aiLoading = false;
      if (!res.body || !res.body.ok) {
        state.aiError = (res.body && res.body.error) || 'AI 分析失败';
        if (res.body && res.body.needsSettings) {
          state.data.aiConfigured = false;
          state.data.aiHint = state.aiError;
        }
        render();
        return;
      }
      state.data.ai = res.body.ai;
      state.aiError = '';
      render();
      toast('AI 额外分析已生成');
    });
  }

  function openExamFolder() {
    apiFetch('/api/open-folder', { target: 'exams' }).then(function (res) {
      if (res.body && res.body.ok) toast('已打开考试文件夹');
      else toast((res.body && res.body.error) || ('考试文件夹：' + ((state.data && state.data.dir) || '数据目录/exams')));
    });
  }

  function openExams() {
    var view = $('exams-view');
    if (!view || !view.hidden) return;
    state.lastFocus = document.activeElement;
    view.hidden = false;
    document.body.style.overflow = 'hidden';
    view.scrollTop = 0;
    loadExams(state.subject);
    try { $('btn-close-exams').focus({ preventScroll: true }); } catch (e) { /* ignore */ }
  }

  function closeExams() {
    var view = $('exams-view');
    if (!view || view.hidden) return;
    if (state.modalOpen) { closeExamForm(); return; }
    closeCalendar();
    view.hidden = true;
    document.body.style.overflow = '';
    if (state.lastFocus && document.contains(state.lastFocus) && typeof state.lastFocus.focus === 'function') {
      try { state.lastFocus.focus({ preventScroll: true }); } catch (e) { /* ignore */ }
    } else {
      var b = $('btn-open-exams');
      if (b) b.focus({ preventScroll: true });
    }
  }

  // ------------------------------------------------------------ 事件绑定

  function bind() {
    ['btn-open-exams', 'bar-btn-exams'].forEach(function (id) {
      var b = $(id);
      if (b) b.addEventListener('click', openExams);
    });
    var closeBtn = $('btn-close-exams');
    if (closeBtn) closeBtn.addEventListener('click', closeExams);
    var folderBtn = $('btn-exams-folder');
    if (folderBtn) folderBtn.addEventListener('click', openExamFolder);
    var newBtn = $('btn-exam-new');
    if (newBtn) newBtn.addEventListener('click', function () { openExamForm(null); });

    var body = $('exams-body');
    if (body) {
      body.addEventListener('click', function (e) {
        var t = e.target && e.target.closest ? e.target.closest('button') : null;
        if (!t) return;
        var filter = t.getAttribute('data-filter');
        if (filter !== null) {
          if (filter !== state.subject) {
            state.subject = filter;
            loadExams(state.subject);
          }
          return;
        }
        var action = t.getAttribute('data-action');
        if (!action) return;
        if (action === 'new') { openExamForm(null); return; }
        if (action === 'edit') {
          var id = t.getAttribute('data-id');
          var exam = state.data && state.data.exams.filter(function (x) { return x.id === id; })[0];
          if (exam) openExamForm(exam);
          return;
        }
        if (action === 'retry') { loadExams(state.subject); return; }
        if (action === 'ai') { runAi(); return; }
        if (action === 'ai-ctx') { state.showAiCtx = !state.showAiCtx; render(); return; }
        if (action === 'open-settings') {
          closeExams();
          var sBtn = $('btn-open-settings');
          if (sBtn) sBtn.click();
          return;
        }
      });
    }

    // 弹窗表单
    var closeModal = $('btn-exam-close');
    if (closeModal) closeModal.addEventListener('click', function () { closeExamForm(); });
    var cancelBtn = $('btn-exam-cancel');
    if (cancelBtn) cancelBtn.addEventListener('click', function () { closeExamForm(); });
    var deleteBtn = $('btn-exam-delete');
    if (deleteBtn) deleteBtn.addEventListener('click', handleDelete);
    var form = $('exam-form');
    if (form) form.addEventListener('submit', function (e) { e.preventDefault(); submitExam(); });
    var addWrong = $('btn-exam-add-wrong');
    if (addWrong) addWrong.addEventListener('click', function () {
      addWrongRow(null);
      var rows = document.querySelectorAll('#exam-wrong-rows .ex-wrong-row');
      var last = rows[rows.length - 1];
      if (last) { try { last.querySelector('.exw-tag').focus(); } catch (e) { /* ignore */ } }
    });
    var wrongRows = $('exam-wrong-rows');
    if (wrongRows) wrongRows.addEventListener('click', function (e) {
      var del = e.target && e.target.closest ? e.target.closest('.ex-wrong-del') : null;
      if (!del) return;
      var row = del.closest('.ex-wrong-row');
      if (row) row.parentNode.removeChild(row);
    });
    var subjectSel = $('exam-subject');
    if (subjectSel) subjectSel.addEventListener('change', function () {
      var meta = subjectByKey(subjectSel.value);
      var fullInput = $('exam-full');
      var cur = Number(fullInput.value);
      if (fullInput.value === '' || cur === state.lastDefaultFull) fullInput.value = meta.fullScore;
      state.lastDefaultFull = meta.fullScore;
      updateRatePreview();
    });
    ['exam-score', 'exam-full'].forEach(function (id) {
      var input = $(id);
      if (input) input.addEventListener('input', updateRatePreview);
    });

    // 日期选择
    var dateWrap = $('exam-date-wrap');
    if (dateWrap) {
      dateWrap.addEventListener('click', function (e) {
        var t = e.target && e.target.closest ? e.target.closest('button') : null;
        if (!t) return;
        if (t.id === 'exam-date-display') {
          if (state.datePrecision === 'none') {
            toast('现在是「记不清」，不用选日期；想选日期先点「具体日期」或「只记月份」');
            return;
          }
          if (state.calOpen) { closeCalendar(); updateDateUI(); } else openCalendar();
          return;
        }
        if (t.classList.contains('ex-seg')) { setDatePrecision(t.getAttribute('data-precision')); return; }
        var nav = t.getAttribute('data-cal-nav');
        if (nav) {
          if (state.datePrecision === 'month') {
            state.calYear += nav === 'prev' ? -1 : 1;
          } else {
            state.calMonth += nav === 'prev' ? -1 : 1;
            if (state.calMonth < 0) { state.calMonth = 11; state.calYear--; }
            else if (state.calMonth > 11) { state.calMonth = 0; state.calYear++; }
          }
          renderCalendar();
          return;
        }
        var day = t.getAttribute('data-day');
        if (day) { state.dateValue = day; closeCalendar(); updateDateUI(); return; }
        var month = t.getAttribute('data-month');
        if (month) { state.dateValue = state.calYear + '-' + month; closeCalendar(); updateDateUI(); return; }
        var quick = t.getAttribute('data-cal-quick');
        if (quick) {
          var now = new Date();
          if (quick === 'close') { closeCalendar(); updateDateUI(); return; }
          if (quick === 'today') state.dateValue = todayStr(now);
          else if (quick === 'yesterday') { var yd = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1); state.dateValue = todayStr(yd); }
          else if (quick === 'this-year') { state.dateValue = now.getFullYear() + '-' + pad2(now.getMonth() + 1); closeCalendar(); updateDateUI(); return; }
          closeCalendar();
          updateDateUI();
        }
      });
    }
    document.addEventListener('click', function (e) {
      if (!state.calOpen) return;
      if (e.target && e.target.closest && e.target.closest('#exam-date-wrap')) return;
      closeCalendar();
      updateDateUI();
    });
    // 点弹窗外的遮罩关闭
    var modal = $('exam-modal');
    if (modal) modal.addEventListener('click', function (e) {
      if (e.target === modal) closeExamForm();
    });

    // 照片
    var strip = $('exam-photo-strip');
    if (strip) {
      strip.addEventListener('click', function (e) {
        var rm = e.target && e.target.closest ? e.target.closest('[data-photo-remove]') : null;
        if (!rm) return;
        var idx = Number(rm.getAttribute('data-photo-remove'));
        if (isFinite(idx) && idx >= 0 && idx < state.photos.length) {
          state.photos.splice(idx, 1);
          renderPhotoStrip();
        }
      });
      strip.addEventListener('change', function (e) {
        if (e.target && e.target.id === 'exam-photo-input') {
          addPhotos(e.target.files);
          e.target.value = '';
        }
      });
    }

    // 键盘：考试页打开时 Esc 先关日历 / 弹窗 / 页面，C 不误触对话栏（capture 阶段拦住，双保险）
    document.addEventListener('keydown', function (e) {
      var view = $('exams-view');
      if (!view || view.hidden) return;
      // 教程 / 设置浮在上面时，键盘交给它们自己处理
      var tutModal = $('tutorial-modal');
      var tutSpot = $('tut-spot-tip');
      var settingsView = $('settings-view');
      if ((tutModal && !tutModal.hidden) || (tutSpot && !tutSpot.hidden) || (settingsView && !settingsView.hidden)) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        if (state.calOpen) { closeCalendar(); updateDateUI(); return; }
        if (state.modalOpen) { closeExamForm(); return; }
        closeExams();
        return;
      }
      if ((e.key === 'c' || e.key === 'C') && !e.ctrlKey && !e.metaKey && !e.altKey && !state.modalOpen) {
        // 不让后面的 chat.js 把 C 当成收起对话栏
        e.stopPropagation();
      }
    }, true);
  }

  function init() {
    bind();
    var resizeTimer = null;
    window.addEventListener('resize', function () {
      if (resizeTimer) clearTimeout(resizeTimer);
      resizeTimer = setTimeout(function () {
        var view = $('exams-view');
        if (view && !view.hidden) mountCharts();
      }, 160);
    });
    window.ZF_EXAMS = {
      open: openExams,
      close: closeExams,
      reload: function () { return loadExams(state.subject); },
      state: function () {
        return {
          open: $('exams-view') ? !$('exams-view').hidden : false,
          modalOpen: state.modalOpen,
          subject: state.subject,
          count: state.data && state.data.exams ? state.data.exams.length : 0,
          aiConfigured: !!(state.data && state.data.aiConfigured),
          aiLoading: state.aiLoading,
        };
      },
    };
    // 深链 ?exams=1：打开页面直接进考试记录（截图 / 联调方便）
    try {
      if (new URLSearchParams(window.location.search).get('exams') === '1') openExams();
    } catch (e) { /* ignore */ }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
