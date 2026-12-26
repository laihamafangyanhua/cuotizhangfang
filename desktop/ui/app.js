/* 错题账房 · 看板逻辑
 * 1. 七套 StyleKit 风格切换（巫术核心为默认），localStorage['zf.theme'] 记忆
 * 2. 读 /api/status 与 /api/ledger；主体交给 body-views.js 按七套风格各自渲染
 * 3. 风格专属交互：头部（黑胶 A/B 面、耙纹、山茶局部、走带）+ 主体（牌阵/索引/曲表/石组/bento/带仓/长卷 + 检索翻页）
 * 4. 防伪校验：重算 logo SHA-256 与品牌指纹，与 brand.json 比对
 * 只读不写文件，不碰数据库。
 */
(function () {
  'use strict';

  // ------------------------------------------------------------ 工具

  var $ = function (id) {
    return document.getElementById(id);
  };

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

  function pad2(n) {
    return n < 10 ? '0' + n : String(n);
  }

  function fmtDate(iso) {
    if (!iso) return '—';
    var d = new Date(iso);
    if (isNaN(d.getTime())) return String(iso);
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  }

  function fmtDateTime(iso) {
    if (!iso) return '—';
    var d = new Date(iso);
    if (isNaN(d.getTime())) return String(iso);
    return fmtDate(iso) + ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes());
  }

  function pct(value) {
    if (value === null || value === undefined || isNaN(Number(value))) return '—';
    return Math.round(Number(value) * 100) + '%';
  }

  function reducedMotion() {
    return window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  function animateIn(node) {
    if (!node || reducedMotion() || typeof node.animate !== 'function') return;
    node.animate(
      [
        { opacity: 0.2, transform: 'translateY(5px)' },
        { opacity: 1, transform: 'translateY(0)' },
      ],
      { duration: 280, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' }
    );
  }

  function scrollToEl(target, focusTarget) {
    if (!target) return;
    target.scrollIntoView({ behavior: reducedMotion() ? 'auto' : 'smooth', block: 'start' });
    if (focusTarget) {
      try {
        focusTarget.focus({ preventScroll: true });
      } catch (e) {}
    }
  }

  var toastTimer = null;
  function toast(message) {
    var box = $('toast');
    if (!box) return;
    box.textContent = message;
    box.hidden = false;
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      box.hidden = true;
    }, 2400);
  }

  // ------------------------------------------------------------ 主题

  var THEMES = [
    { id: 'arcana', name: '巫术核心', desc: '午夜紫金 · 铜刻月盘与蚕蛾（默认）', swatch: '#0d0b14', dot: '#c9a74e', scheme: 'dark' },
    { id: 'cyanotype', name: '蓝晒图鉴', desc: '普鲁士蓝负像 · 棉纸索引', swatch: '#083e78', dot: '#f3f1de', scheme: 'light' },
    { id: 'vinyl', name: '黑胶唱片封套', desc: '朱红剪纸 · A/B 面曲表', swatch: '#f6edcf', dot: '#ff5026', scheme: 'light' },
    { id: 'zen', name: '枯山水', desc: '白砂苔石 · 三套耙纹切换', swatch: '#f5f3ee', dot: '#8a9a7b', scheme: 'light' },
    { id: 'brutal', name: '新野兽派', desc: '纯黑框硬阴影 · 酸柠 hover', swatch: '#ccff00', dot: '#ff006e', scheme: 'light' },
    { id: 'vhs', name: 'VHS 美学', desc: '海岸静帧 · 走带机壳', swatch: '#1a0a2e', dot: '#00ffff', scheme: 'dark' },
    { id: 'botanical', name: '维多利亚植物', desc: '山茶刻线 · 图版局部观察', swatch: '#faf5ef', dot: '#2d4a2d', scheme: 'light' },
  ];

  var THEME_KEY = 'zf.theme';

  // 高中学段九门学科（与 zhangfang/subjects.py 同一口径）；默认全开，可在设置页开关。
  // 前端按它渲染学科标签与筛选，并把关掉的学科从看板/过滤里隐藏。
  var ALL_SUBJECTS = [
    { key: 'chinese', name: '语文', color: '#e06c75' },
    { key: 'math', name: '数学', color: '#4c9aff' },
    { key: 'english', name: '英语', color: '#f0a020' },
    { key: 'physics', name: '物理', color: '#a98bff' },
    { key: 'chemistry', name: '化学', color: '#3fbf8f' },
    { key: 'biology', name: '生物', color: '#2bb8b0' },
    { key: 'politics', name: '政治', color: '#e56aa6' },
    { key: 'history', name: '历史', color: '#c98a4b' },
    { key: 'geography', name: '地理', color: '#38b6e8' },
  ];
  var ALL_SUBJECT_NAMES = ALL_SUBJECTS.map(function (s) { return s.name; });
  var UNCLASSIFIED_SUBJECT = '未分类';

  function findTheme(id) {
    for (var i = 0; i < THEMES.length; i++) {
      if (THEMES[i].id === id) return THEMES[i];
    }
    return THEMES[0];
  }

  function currentThemeId() {
    return findTheme(document.documentElement.getAttribute('data-theme')).id;
  }

  function renderThemeMenu() {
    var menu = $('theme-menu');
    if (!menu) return;
    var active = currentThemeId();
    clear(menu);
    THEMES.forEach(function (theme) {
      var item = el('button', 'theme-item');
      item.type = 'button';
      item.setAttribute('role', 'menuitemradio');
      item.setAttribute('aria-checked', theme.id === active ? 'true' : 'false');
      item.dataset.theme = theme.id;

      var sw = el('span', 'theme-swatch');
      sw.style.background = theme.swatch;
      sw.style.setProperty('--sw-dot', theme.dot);
      item.appendChild(sw);

      var meta = el('span', 'theme-meta');
      meta.appendChild(el('strong', null, theme.name));
      meta.appendChild(el('small', null, theme.desc));
      item.appendChild(meta);

      item.appendChild(el('span', 'theme-check', '✓'));
      item.addEventListener('click', function () {
        applyTheme(theme.id, true);
        closeThemeMenu(true);
        toast('已切换到「' + theme.name + '」');
      });
      menu.appendChild(item);
    });
  }

  function applyTheme(id, notify) {
    var theme = findTheme(id);
    document.documentElement.setAttribute('data-theme', theme.id);
    try {
      localStorage.setItem(THEME_KEY, theme.id);
    } catch (e) {}
    var name = $('theme-name');
    if (name) name.textContent = theme.name;
    var trigger = $('theme-trigger');
    if (trigger) {
      var dot = trigger.querySelector('.swatch-dot');
      if (dot) {
        dot.style.setProperty('--swatch', theme.dot);
        dot.style.setProperty('--swatch-border', theme.swatch);
      }
    }
    var schemeMeta = document.querySelector('meta[name="color-scheme"]');
    if (schemeMeta) schemeMeta.setAttribute('content', theme.scheme);
    document.documentElement.style.colorScheme = theme.scheme;
    renderThemeMenu();
    // 下半页主体随主题切换为完全不同的结构与组件
    var dash = $('dashboard');
    if (state.data && dash && !dash.hidden) renderBody();
  }

  function openThemeMenu() {
    var menu = $('theme-menu');
    var trigger = $('theme-trigger');
    if (!menu || !trigger) return;
    menu.hidden = false;
    trigger.setAttribute('aria-expanded', 'true');
  }

  function closeThemeMenu(returnFocus) {
    var menu = $('theme-menu');
    var trigger = $('theme-trigger');
    if (!menu || !trigger) return;
    var wasOpen = !menu.hidden;
    menu.hidden = true;
    trigger.setAttribute('aria-expanded', 'false');
    if (returnFocus && wasOpen) trigger.focus();
  }

  function initTheme() {
    var requested = '';
    try {
      requested = new URLSearchParams(window.location.search).get('theme') || '';
    } catch (e) {}
    var known = THEMES.some(function (t) {
      return t.id === requested;
    });
    applyTheme(known ? requested : currentThemeId(), false);

    var trigger = $('theme-trigger');
    if (trigger) {
      trigger.addEventListener('click', function (event) {
        event.stopPropagation();
        var menu = $('theme-menu');
        if (menu && menu.hidden) openThemeMenu();
        else closeThemeMenu(false);
      });
      trigger.addEventListener('keydown', function (event) {
        if (event.key === 'ArrowDown') {
          event.preventDefault();
          openThemeMenu();
          var first = $('theme-menu').querySelector('.theme-item');
          if (first) first.focus();
        }
      });
    }

    document.addEventListener('click', function (event) {
      var picker = document.querySelector('.theme-picker');
      if (picker && !picker.contains(event.target)) closeThemeMenu(false);
    });
    document.addEventListener('keydown', function (event) {
      if (event.key === 'Escape') closeThemeMenu(true);
    });
    // 菜单内方向键漫游
    var menu = $('theme-menu');
    if (menu) {
      menu.addEventListener('keydown', function (event) {
        if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
        event.preventDefault();
        var items = Array.prototype.slice.call(menu.querySelectorAll('.theme-item'));
        var idx = items.indexOf(document.activeElement);
        if (idx < 0) idx = 0;
        var next = event.key === 'ArrowDown' ? (idx + 1) % items.length : (idx - 1 + items.length) % items.length;
        items[next].focus();
      });
    }
  }

  // ------------------------------------------------------------ 词典

  var CAUSE_LABELS = {
    concept: '概念不懂',
    method: '方法不会',
    calc: '计算失误',
    reading: '审题漏条件',
    memory: '记忆混淆',
    unknown: '未判定',
  };

  var GROUP_LABELS = { not_know: '不会', unstable: '不稳', unknown: '未判定' };
  var GROUP_HINTS = { not_know: '补学', unstable: '检查习惯', unknown: '待判因' };
  var STATUS_LABELS = { new: '新入库', reviewing: '复习中', mastered: '已掌握' };

  function causeLabel(cause) {
    return CAUSE_LABELS[cause] || cause || '未判定';
  }

  function statusLabel(status) {
    return STATUS_LABELS[status] || status || '—';
  }

  // ------------------------------------------------------------ 防伪校验

  function toHex(buffer) {
    var bytes = new Uint8Array(buffer);
    var out = '';
    for (var i = 0; i < bytes.length; i++) out += bytes[i].toString(16).padStart(2, '0');
    return out;
  }

  function sha256Hex(text) {
    return crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)).then(toHex);
  }

  function setSeal(state, statusText, fingerprintText) {
    var seal = $('brand-seal');
    var status = $('seal-status');
    var fp = $('fingerprint');
    if (seal) {
      seal.classList.remove('is-verified', 'is-tampered', 'is-unverified');
      if (state) seal.classList.add('is-' + state);
    }
    if (status) status.textContent = statusText;
    if (fp) fp.textContent = fingerprintText;
  }

  function verifyBrand(brand) {
    if (!brand || !brand.logoSha256) {
      setSeal('unverified', '防伪信息缺失', 'ZF-····-····-····');
      return Promise.resolve(false);
    }
    if (!window.crypto || !window.crypto.subtle) {
      setSeal('unverified', '当前环境无法校验', brand.fingerprint || '—');
      return Promise.resolve(false);
    }
    var logoUrl = brand.logo || 'assets/logo.jpg';
    return fetch(logoUrl, { cache: 'no-store' })
      .then(function (res) {
        if (!res.ok) throw new Error('logo ' + res.status);
        return res.arrayBuffer();
      })
      .then(function (buf) {
        return crypto.subtle.digest('SHA-256', buf).then(toHex);
      })
      .then(function (actualHash) {
        var expectHash = String(brand.logoSha256).toLowerCase();
        if (actualHash !== expectHash) {
          setSeal('tampered', '标识异常 · logo 被替换', '校验未通过');
          return false;
        }
        var raw = [brand.brandId || '', brand.appName || '', expectHash, brand.brandVersion || 'v1'].join('|');
        return sha256Hex(raw).then(function (rawHash) {
          var upper = rawHash.toUpperCase();
          var expectFp = 'ZF-' + upper.slice(0, 4) + '-' + upper.slice(4, 8) + '-' + upper.slice(8, 12);
          if (brand.fingerprint && brand.fingerprint !== expectFp) {
            setSeal('tampered', '标识异常 · 防伪信息不一致', brand.fingerprint);
            return false;
          }
          setSeal('verified', (brand.sealText || '正版标识') + ' · ' + (brand.brandId || '糖果城的小母牛'), expectFp);
          return true;
        });
      })
      .catch(function () {
        setSeal('unverified', '无法读取 logo，校验未完成', brand.fingerprint || '—');
        return false;
      });
  }

  // ------------------------------------------------------------ 数据存取（前端状态）

  var DEMO_KEY = 'zf.demo';

  var state = {
    data: null,
    demo: false,
    recentQuery: '',
    recentPage: 1,
    pageSize: 6,
    linerSide: 'A',
    linerIndex: 0,
    uploading: false,
    enabledSubjects: ALL_SUBJECT_NAMES.slice(), // 启用/显示的学科（默认九门全开）
    subject: '', // 当前学科标签：'' 全部 / 学科名 / '未分类'
  };

  // ------------------------------------------------------------ 学科分类：启用列表、筛选与标签

  function normalizeEnabledSubjects(list) {
    if (!Array.isArray(list) || !list.length) return ALL_SUBJECT_NAMES.slice();
    var picked = {};
    list.forEach(function (name) {
      if (ALL_SUBJECT_NAMES.indexOf(name) >= 0) picked[name] = true;
    });
    var ordered = ALL_SUBJECT_NAMES.filter(function (name) { return !!picked[name]; });
    return ordered.length ? ordered : ALL_SUBJECT_NAMES.slice();
  }

  function subjectMeta(name) {
    for (var i = 0; i < ALL_SUBJECTS.length; i++) if (ALL_SUBJECTS[i].name === name) return ALL_SUBJECTS[i];
    return null;
  }

  function questionSubject(q) {
    var s = q && q.subject ? String(q.subject) : UNCLASSIFIED_SUBJECT;
    return ALL_SUBJECT_NAMES.indexOf(s) >= 0 ? s : UNCLASSIFIED_SUBJECT;
  }

  function isKnownSubject(name) {
    return ALL_SUBJECT_NAMES.indexOf(name) >= 0;
  }

  function isSubjectEnabled(name) {
    return !isKnownSubject(name) || state.enabledSubjects.indexOf(name) >= 0;
  }

  /** 更新启用学科（来自 /api/status、/api/ledger 或保存设置后）；必要时重绘看板 */
  function applyEnabledSubjects(list, opts) {
    var next = normalizeEnabledSubjects(list);
    var changed = next.join('|') !== state.enabledSubjects.join('|');
    state.enabledSubjects = next;
    var before = state.subject;
    if (state.subject && state.subject !== UNCLASSIFIED_SUBJECT && next.indexOf(state.subject) < 0) state.subject = '';
    var allowRender = !opts || opts.render !== false;
    if (allowRender) {
      if ((changed || before !== state.subject) && state.data && $('dashboard') && !$('dashboard').hidden) {
        renderDashboard(state.data, state.demo);
      } else {
        renderSubjectTabs();
      }
    }
    return changed;
  }

  /** 按当前学科筛选后的周报（新增 / 毕业 / 复发 / 错因漂移 / Top3），口径与后端保持一致 */
  function deriveWeekly(questions, weak, base) {
    base = base || {};
    var range = Array.isArray(base.range) && base.range.length === 2 ? base.range : null;
    var start = range ? new Date(range[0] + 'T00:00:00') : null;
    var end = range ? new Date(range[1] + 'T23:59:59') : null;
    var valid = !!(start && end && !isNaN(start.getTime()) && !isNaN(end.getTime()));
    function inRange(iso) {
      if (!valid || !iso) return false;
      var d = new Date(iso);
      return !isNaN(d.getTime()) && d >= start && d <= end;
    }
    var addedQuestions = [];
    var graduated = 0;
    var relapsed = 0;
    questions.forEach(function (q) {
      if (inRange(q.createdAt)) addedQuestions.push(q);
      if (q.status === 'mastered' && inRange(q.masteredAt)) graduated += 1;
      var attempts = (q.attempts || []).slice().sort(function (a, b) { return new Date(a.date) - new Date(b.date); });
      var lastCorrect = null;
      attempts.forEach(function (a) {
        var dt = new Date(a.date);
        if (isNaN(dt.getTime())) return;
        if (a.result === 'correct') lastCorrect = dt;
        else if (a.result === 'wrong') {
          if (lastCorrect && dt - lastCorrect <= 14 * 86400000 && inRange(a.date)) relapsed += 1;
          lastCorrect = null;
        }
      });
    });
    var causeShift = [];
    if (valid) {
      var dayMs = 86400000;
      var thisStart = end.getTime() - 7 * dayMs + 1;
      var prevStart = thisStart - 7 * dayMs;
      ['concept', 'method', 'calc', 'reading', 'memory'].forEach(function (cause) {
        var tw = addedQuestions.filter(function (q) { return (q.cause || 'unknown') === cause; }).length;
        var lw = questions.filter(function (q) {
          if ((q.cause || 'unknown') !== cause || !q.createdAt) return false;
          var t = new Date(q.createdAt).getTime();
          return !isNaN(t) && t >= prevStart && t < thisStart;
        }).length;
        if (tw || lw) causeShift.push({ cause: cause, label: causeLabel(cause), thisWeek: tw, lastWeek: lw });
      });
    }
    return {
      week: base.week || '',
      range: base.range || [],
      added: addedQuestions.length,
      graduated: graduated,
      relapsed: relapsed,
      causeShift: causeShift.length ? causeShift : base.causeShift || [],
      top3: weak.slice(0, 3).map(function (item) {
        return { tag: item.tag, subject: item.subject, potential: item.potential, evidence: item.evidence };
      }),
    };
  }

  /** 当前视图使用的账本：按启用学科 + 当前学科标签过滤；全部视图不改原数据 */
  function viewData() {
    var raw = state.data;
    if (!raw) return raw;
    var active = state.subject || '';
    var baseQuestions = (raw.questions || []).filter(function (q) {
      return isSubjectEnabled(questionSubject(q));
    });
    var questions = active
      ? baseQuestions.filter(function (q) { return questionSubject(q) === active; })
      : baseQuestions;
    var weak = (raw.weakPoints || []).filter(function (w) {
      var s = questionSubject({ subject: w.subject });
      if (!isSubjectEnabled(s)) return false;
      return !active || s === active;
    });
    var view = {};
    Object.keys(raw).forEach(function (k) { view[k] = raw[k]; });
    view.questions = questions;
    view.weakPoints = weak;
    view.weekly = deriveWeekly(questions, weak, raw.weekly);
    delete view.counts; // 让 computeCounts 按筛选后的题目重算
    view.subject = active || 'all';
    return view;
  }

  function subjectTab(value, label, count, color, active, zero) {
    var b = el('button', 'subject-tab' + (active ? ' is-active' : '') + (zero ? ' is-zero' : ''));
    b.type = 'button';
    b.setAttribute('role', 'tab');
    b.setAttribute('aria-selected', active ? 'true' : 'false');
    b.setAttribute('data-subject', value);
    b.title = value ? '只看「' + label + '」' + (count ? '（' + count + ' 题）' : '（暂无错题）') : '显示全部已启用学科';
    var dot = el('span', 'subject-tab-dot');
    dot.style.setProperty('--subj', color || 'var(--accent)');
    b.appendChild(dot);
    b.appendChild(el('span', 'subject-tab-name', label));
    b.appendChild(el('span', 'subject-tab-count', String(count)));
    return b;
  }

  function renderSubjectTabs() {
    var box = $('subject-tabs');
    if (!box) return;
    var raw = state.data;
    if (!raw) {
      clear(box);
      box.hidden = true;
      return;
    }
    clear(box);
    var counts = {};
    var total = 0;
    (raw.questions || []).forEach(function (q) {
      var s = questionSubject(q);
      if (!isSubjectEnabled(s)) return;
      counts[s] = (counts[s] || 0) + 1;
      total += 1;
    });
    box.appendChild(subjectTab('', '全部', total, '', !state.subject, false));
    state.enabledSubjects.forEach(function (name) {
      var meta = subjectMeta(name) || { color: '' };
      box.appendChild(subjectTab(name, name, counts[name] || 0, meta.color, state.subject === name, !counts[name]));
    });
    if (counts[UNCLASSIFIED_SUBJECT]) {
      box.appendChild(subjectTab(UNCLASSIFIED_SUBJECT, UNCLASSIFIED_SUBJECT, counts[UNCLASSIFIED_SUBJECT], '#8b93a1', state.subject === UNCLASSIFIED_SUBJECT, false));
    }
    var manage = el('button', 'subject-manage', '⚙ 学科显示');
    manage.type = 'button';
    manage.id = 'subject-manage-btn';
    manage.title = '在设置里开关需要显示的学科（默认高中九门）';
    box.appendChild(manage);
    box.hidden = false;
  }

  // ------------------------------------------------------------ 数字滚动动效

  function animateNumber(node, target) {
    if (!node) return;
    if (reducedMotion() || typeof requestAnimationFrame !== 'function') {
      node.textContent = String(target);
      return;
    }
    var start = performance.now();
    var dur = 640;
    function tick(now) {
      var t = Math.min(1, (now - start) / dur);
      var eased = 1 - Math.pow(1 - t, 3);
      node.textContent = String(Math.round(target * eased));
      if (t < 1) requestAnimationFrame(tick);
    }
    requestAnimationFrame(tick);
  }

  // ------------------------------------------------------------ 渲染：总览

  function computeCounts(data) {
    var counts = { total: 0, new: 0, reviewing: 0, mastered: 0, needsReview: 0 };
    if (data && data.counts && typeof data.counts.total === 'number') {
      counts.total = data.counts.total;
      counts['new'] = data.counts['new'] || 0;
      counts.reviewing = data.counts.reviewing || 0;
      counts.mastered = data.counts.mastered || 0;
      counts.needsReview = data.counts.needsReview || 0;
      return counts;
    }
    var questions = (data && data.questions) || [];
    counts.total = questions.length;
    questions.forEach(function (q) {
      if (q.status === 'new') counts['new'] += 1;
      else if (q.status === 'mastered') counts.mastered += 1;
      else counts.reviewing += 1;
      if (q.needsReview) counts.needsReview += 1;
    });
    return counts;
  }

  function renderHero(data, demo) {
    var counts = computeCounts(data);
    var box = $('hero-stats');
    clear(box);
    [
      { value: counts.total, label: '错题总数', cls: 'accent' },
      { value: counts.reviewing, label: '复习中', cls: '' },
      { value: counts.mastered, label: '已掌握', cls: '' },
      { value: counts.needsReview, label: '待核', cls: '' },
    ].forEach(function (item, idx) {
      var stat = el('div', 'stat' + (item.cls ? ' ' + item.cls : ''));
      var num = el('b', null, '0');
      stat.appendChild(num);
      stat.appendChild(el('span', null, item.label));
      box.appendChild(stat);
      setTimeout(function () {
        animateNumber(num, item.value);
      }, idx * 60);
    });

    var now = new Date();
    var weekdays = ['日', '一', '二', '三', '四', '五', '六'];
    $('hero-date').textContent =
      now.getFullYear() + ' 年 ' + (now.getMonth() + 1) + ' 月 ' + now.getDate() + ' 日 · 周' + weekdays[now.getDay()];

    var source = $('data-source');
    source.textContent = demo ? '演示数据（不是真实账本）' : '本地账本 · shared/ledger.json';
    source.classList.toggle('is-demo', !!demo);

    var gen = $('generated-at');
    gen.textContent = '生成于 ' + fmtDateTime(data && data.generatedAt);
    gen.hidden = false;

    // VHS 屏显计数与日期
    var total = counts.total;
    var vhsCount = $('vhs-osd-count');
    if (vhsCount) {
      var mm = Math.floor(total / 60);
      var ss = total % 60;
      vhsCount.textContent = '00:' + pad2(mm) + ':' + pad2(ss);
    }
    var months = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
    var dt = data && data.generatedAt ? new Date(data.generatedAt) : now;
    if (isNaN(dt.getTime())) dt = now;
    var vhsDate = $('vhs-osd-date');
    if (vhsDate) vhsDate.textContent = months[dt.getMonth()] + ' ' + pad2(dt.getDate()) + ' ' + dt.getFullYear();

    // 首屏速览：本周提分 Top3 + 今日建议 + 一键行动
    renderQuick(data, demo, counts);
  }

  // ------------------------------------------------------------ 首屏速览（Top3 / 待核数 / 行动按钮）

  function top3Of(data) {
    var weekly = (data && data.weekly) || {};
    var list = Array.isArray(weekly.top3) && weekly.top3.length ? weekly.top3 : (data && data.weakPoints) || [];
    return list.slice(0, 3);
  }

  function fmtPotential(value) {
    if (value === null || value === undefined || value === '' || isNaN(Number(value))) return '—';
    return Number(value).toFixed(2);
  }

  function renderQuick(data, demo, counts) {
    var box = $('hero-quick');
    if (!box) return;
    clear(box);
    var top3 = data ? top3Of(data) : [];
    var needs = counts && counts.needsReview ? counts.needsReview : 0;

    var top = el('div', 'quick-block quick-top3');
    top.appendChild(el('span', 'quick-kicker', '本周提分 Top3 · 潜力 P'));
    var list = el('ol', 'quick-top-list');
    for (var i = 0; i < 3; i++) {
      var item = top3[i];
      var li = el('li', item ? '' : 'is-empty');
      li.appendChild(el('i', 'quick-rank', String(i + 1)));
      li.appendChild(el('b', 'quick-tag', item && item.tag ? item.tag : '—'));
      li.appendChild(el('em', 'quick-p', item ? fmtPotential(item.potential) : '—'));
      if (item) {
        li.title =
          (item.subject ? item.subject + ' · ' : '') +
          '提分潜力 P = ' +
          fmtPotential(item.potential) +
          (item.evidence ? ' · ' + item.evidence : '');
      }
      list.appendChild(li);
    }
    top.appendChild(list);
    box.appendChild(top);

    var adviceText;
    if (!data) {
      adviceText = '还没有真实账本：上传第一张错题照片，或先载入演示数据看界面。';
    } else if (needs > 0) {
      adviceText = '今天先做：核对 ' + needs + ' 道待核题，把判因定下来，再按 Top3 补薄弱点。';
    } else if (top3.length) {
      adviceText =
        '今天先做：先攻「' +
        (top3[0].tag || '最弱知识点') +
        '」（P ' +
        fmtPotential(top3[0].potential) +
        '），做完 5 道变式题再回来记一次作答。';
    } else {
      adviceText = '今天先做：从「最近错题」里挑一道点「做对了 / 又错了」，攒够作答记录就能排出 Top3。';
    }
    var advice = el('p', 'quick-advice', adviceText);
    advice.setAttribute('aria-live', 'polite');
    box.appendChild(advice);

    function qbtn(label, quick, cls) {
      var b = el('button', 'quick-btn' + (cls ? ' ' + cls : ''), label);
      b.type = 'button';
      b.setAttribute('data-quick', quick);
      return b;
    }

    var actions = el('div', 'quick-actions');
    if (!data) {
      actions.appendChild(qbtn('上传错题照片', 'upload', 'is-primary'));
      actions.appendChild(qbtn('载入演示数据', 'demo'));
      actions.appendChild(qbtn('打开设置', 'settings', 'is-ghost'));
    } else {
      if (needs > 0) actions.appendChild(qbtn('去核对 ' + needs + ' 道待核', 'review', 'is-primary'));
      else actions.appendChild(qbtn('去记一次作答', 'recent', 'is-primary'));
      actions.appendChild(qbtn('看提分 Top3', 'potential'));
      actions.appendChild(qbtn('上传错题照片', 'upload'));
      if (demo) actions.appendChild(qbtn('退出演示 · 读真实账本', 'exit-demo', 'is-ghost'));
    }
    box.appendChild(actions);
  }

  // ------------------------------------------------------------ 主体版式数据上下文（供 body-views.js）

  var CAUSE_TO_GROUP = {
    concept: 'not_know',
    method: 'not_know',
    memory: 'not_know',
    calc: 'unstable',
    reading: 'unstable',
    unknown: 'unknown',
  };

  function causeStats(data) {
    var questions = (data && data.questions) || [];
    var groupCount = { not_know: 0, unstable: 0, unknown: 0 };
    var causeCount = {};
    questions.forEach(function (q) {
      var cause = q.cause || 'unknown';
      var group = q.causeGroup || CAUSE_TO_GROUP[cause] || 'unknown';
      if (!groupCount.hasOwnProperty(group)) groupCount[group] = 0;
      groupCount[group] += 1;
      causeCount[cause] = (causeCount[cause] || 0) + 1;
    });
    var sorted = Object.keys(causeCount)
      .map(function (cause) {
        return {
          cause: cause,
          count: causeCount[cause],
          group: CAUSE_TO_GROUP[cause] || 'unknown',
        };
      })
      .sort(function (a, b) {
        return b.count - a.count;
      });
    var max = sorted.length ? sorted[0].count : 1;
    return { groupCount: groupCount, sorted: sorted, max: max };
  }

  function getRecentSlice() {
    var view = viewData();
    var questions = sortedByCreated((view && view.questions) || []);
    var query = (state.recentQuery || '').trim().toLowerCase();
    var matched = query
      ? questions.filter(function (q) {
          var hay = [
            q.subject,
            (q.tags || []).join(' '),
            q.wrongStep || '',
            causeLabel(q.cause),
            statusLabel(q.status),
            q.shortId || '',
            q.seqNo || '',
            q.id || '',
          ]
            .join(' ')
            .toLowerCase();
          return hay.indexOf(query) >= 0;
        })
      : questions;
    var size = state.pageSize || 6;
    var totalPages = Math.max(1, Math.ceil(matched.length / size));
    if (state.recentPage < 1 || state.recentPage > totalPages) state.recentPage = 1;
    var page = state.recentPage;
    var start = (page - 1) * size;
    return { matched: matched, totalPages: totalPages, page: page, start: start, slice: matched.slice(start, start + size) };
  }

  function buildBodyCtx() {
    var data = viewData() || {};
    var questions = data.questions || [];
    return {
      data: data,
      state: state,
      subject: state.subject || '',
      enabledSubjects: state.enabledSubjects.slice(),
      counts: computeCounts(data),
      weak: data.weakPoints || [],
      weekly: data.weekly || {},
      questions: questions,
      pending: sortedByCreated(
        questions.filter(function (q) {
          return !!q.needsReview;
        })
      ),
      causeLabel: causeLabel,
      statusLabel: statusLabel,
      pct: pct,
      fmtDate: fmtDate,
      el: el,
      clear: clear,
      computeCounts: computeCounts,
      causeStats: function () {
        return causeStats(data);
      },
      getRecentSlice: getRecentSlice,
    };
  }

  function renderBody() {
    var root = $('theme-body');
    if (!root || !state.data || !window.ZF_VIEWS) return;
    clear(root);
    var view = viewData() || {};
    // 选中的学科还没有错题：给一个干净的学科空态，不硬套七套主题的空版式
    if (state.subject && !(view.questions || []).length) {
      var box = el('section', 'subject-empty panel');
      var isUnknown = state.subject === UNCLASSIFIED_SUBJECT;
      box.appendChild(el('h3', null, isUnknown ? '没有「未分类」的错题' : '「' + state.subject + '」还没有错题'));
      box.appendChild(el(
        'p',
        null,
        isUnknown
          ? '现在所有错题都已经归到具体学科了。切回「全部」继续看账本，或者上传新照片同步。'
          : '把这个学科的照片放进收件夹（或直接拖进窗口 / 粘贴）并点「同步」，这里就会出现它的薄弱点、错因和错题；也可以切回「全部」看所有学科。'
      ));
      var btnRow = el('div', 'subject-empty-actions');
      var backAll = el('button', 'btn', '查看全部学科');
      backAll.type = 'button';
      backAll.setAttribute('data-subject', '');
      btnRow.appendChild(backAll);
      var upload = el('button', 'btn primary', '上传错题照片');
      upload.type = 'button';
      upload.setAttribute('data-quick', 'upload');
      btnRow.appendChild(upload);
      box.appendChild(btnRow);
      root.appendChild(box);
      return;
    }
    window.ZF_VIEWS.render(currentThemeId(), root, buildBodyCtx());
  }

  function sortedByCreated(questions) {
    return questions.slice().sort(function (a, b) {
      var ta = a.createdAt ? new Date(a.createdAt).getTime() : 0;
      var tb = b.createdAt ? new Date(b.createdAt).getTime() : 0;
      return tb - ta;
    });
  }

  function resetRecentFilter(focusInput) {
    state.recentQuery = '';
    state.recentPage = 1;
    var root = $('theme-body');
    if (root) {
      root.querySelectorAll('.js-recent-search').forEach(function (input) {
        input.value = '';
      });
    }
    if (state.data && window.ZF_VIEWS) window.ZF_VIEWS.refreshRecent(buildBodyCtx());
    if (focusInput && root) {
      var first = root.querySelector('.js-recent-search');
      if (first) first.focus({ preventScroll: true });
    }
  }

  function turnPage(delta) {
    if (!state.data || !window.ZF_VIEWS) return;
    var totalPages = getRecentSlice().totalPages;
    state.recentPage = ((state.recentPage - 1 + delta + totalPages) % totalPages) + 1;
    window.ZF_VIEWS.refreshRecent(buildBodyCtx());
  }

  // ------------------------------------------------------------ 黑胶内页：A/B 面曲表 + 手记

  function linerItems(side) {
    var data = viewData() || {};
    var items = [];
    if (side === 'A') {
      (data.weakPoints || []).slice(0, 8).forEach(function (item, i) {
        items.push({
          title: (item.subject ? item.subject + ' · ' : '') + (item.tag || '未打标'),
          meta: (Number(item.potential) || 0).toFixed(2),
          kicker: 'CUT ' + pad2(i + 1) + ' · SIDE A · 薄弱点',
          note:
            (item.evidence || '') +
            (item.relapseRate !== null && item.relapseRate !== undefined
              ? ' 当前复发率 ' + pct(item.relapseRate) + '（做对样本 ' + (item.correctN || 0) + ' 次）。'
              : ' 做对满 5 次后才会给出复发率。'),
        });
      });
      if (!items.length) {
        items.push({
          title: '暂无薄弱点曲目',
          meta: '—',
          metaLabel: '—',
          kicker: 'SIDE A · EMPTY',
          note: '知识点样本达到 5 题后，这里会排出优先攻克的曲目。',
        });
      }
    } else {
      var w = data.weekly || {};
      items.push({
        title: '本周总览 · 新增 / 毕业 / 复发',
        meta: (w.added || 0) + '/' + (w.graduated || 0) + '/' + (w.relapsed || 0),
        kicker: 'CUT 01 · SIDE B · 周报 A 段',
        note: '本周新增 ' + (w.added || 0) + ' 题，毕业 ' + (w.graduated || 0) + ' 题，复发 ' + (w.relapsed || 0) + ' 题。' + (w.range ? '周期 ' + w.range.join(' 至 ') + '。' : ''),
      });
      (w.top3 || []).forEach(function (item, i) {
        items.push({
          title: '优先攻克 · ' + item.tag + (item.subject ? '（' + item.subject + '）' : ''),
          meta: (Number(item.potential) || 0).toFixed(2),
          kicker: 'CUT ' + pad2(i + 2) + ' · SIDE B · 本周手记',
          note: item.evidence || item.tag + ' 的提分潜力为 ' + (Number(item.potential) || 0).toFixed(2) + '。',
        });
      });
      var shift = w.causeShift || [];
      if (shift.length) {
        var parts = shift.map(function (s) {
          return (s.label || causeLabel(s.cause)) + ' 本周 ' + (s.thisWeek || 0) + ' 上周 ' + (s.lastWeek || 0);
        });
        items.push({
          title: '错因漂移对比',
          meta: pad2(shift.length) + '轨',
          kicker: 'CUT ' + pad2(items.length + 1) + ' · SIDE B · 错因面',
          note: parts.join('；') + '。不会靠补学，不稳靠检查习惯。',
        });
      }
    }
    return items;
  }

  function renderLiner() {
    var trackBox = $('liner-tracks');
    if (!trackBox) return;
    var sideBtns = document.querySelectorAll('.side-tab');
    sideBtns.forEach(function (b) {
      b.setAttribute('aria-pressed', b.getAttribute('data-liner-side') === state.linerSide ? 'true' : 'false');
    });

    var items = linerItems(state.linerSide);
    if (state.linerIndex >= items.length) state.linerIndex = 0;
    var current = state.linerIndex;

    clear(trackBox);
    items.forEach(function (item, index) {
      var row = el('button', 'track-row' + (index === current ? ' is-current' : ''));
      row.type = 'button';
      row.setAttribute('role', 'option');
      row.setAttribute('aria-selected', index === current ? 'true' : 'false');
      row.tabIndex = index === current ? 0 : -1;
      row.dataset.index = index;
      row.appendChild(el('span', 'track-no', pad2(index + 1)));
      row.appendChild(el('span', 'track-name', item.title));
      row.appendChild(el('span', 'track-time', item.meta));
      row.addEventListener('click', function () {
        selectLinerCut(index, false);
      });
      trackBox.appendChild(row);
    });

    var active = items[current];
    var kicker = $('liner-kicker');
    var note = $('liner-note');
    if (kicker) kicker.textContent = active ? active.kicker : 'CUT 01';
    if (note) {
      note.textContent = active ? active.note : '';
      animateIn(note);
    }
  }

  function selectLinerCut(index, focusRow) {
    state.linerIndex = index;
    renderLiner();
    if (focusRow) {
      var row = $('liner-tracks').querySelector('.track-row[data-index="' + index + '"]');
      if (row) row.focus();
    }
  }

  function initLiner() {
    var sideBtns = document.querySelectorAll('.side-tab');
    sideBtns.forEach(function (btn) {
      btn.addEventListener('click', function () {
        var side = btn.getAttribute('data-liner-side');
        if (side === state.linerSide) return; // 重选当前面保留当前曲
        state.linerSide = side;
        state.linerIndex = 0; // 换面选第一曲
        renderLiner();
      });
    });
    var trackBox = $('liner-tracks');
    if (trackBox) {
      trackBox.addEventListener('keydown', function (event) {
        if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
        event.preventDefault();
        var items = linerItems(state.linerSide);
        var next =
          event.key === 'ArrowDown'
            ? (state.linerIndex + 1) % items.length
            : (state.linerIndex - 1 + items.length) % items.length;
        selectLinerCut(next, true);
      });
    }
  }

  // ------------------------------------------------------------ 枯山水：耙纹

  function initZen() {
    var artBox = document.querySelector('.art-zen');
    if (artBox) artBox.setAttribute('data-pattern', 'ring');
    var btns = document.querySelectorAll('.pattern-btn');
    btns.forEach(function (btn) {
      btn.addEventListener('click', function () {
        var pat = btn.getAttribute('data-zen-pattern');
        if (artBox) artBox.setAttribute('data-pattern', pat);
        btns.forEach(function (b) {
          b.setAttribute('aria-pressed', b === btn ? 'true' : 'false');
        });
      });
    });
  }

  // ------------------------------------------------------------ 维多利亚植物：图版局部

  var PLANT_PART_META = {
    flower: { label: 'Pl. III / i · 花', title: '花' },
    bud: { label: 'Pl. III / ii · 花苞', title: '花苞' },
    leaves: { label: 'Pl. III / iii · 叶', title: '叶' },
  };

  function plantNoteFor(part) {
    var data = viewData();
    if (part === 'flower') {
      var top = data && data.weakPoints && data.weakPoints[0];
      if (top) {
        return '花期 · 最先值得下手的部位：「' + top.tag + '」（提分潜力 ' + (Number(top.potential) || 0).toFixed(2) + '）。' + (top.evidence || '');
      }
      return '花 · 对应提分潜力最高的知识点；样本达到 5 题后在这里重点绽放。';
    }
    if (part === 'bud') {
      var counts = data ? computeCounts(data) : { needsReview: 0 };
      return (
        '花苞 · 尚未开放的题目：当前有 ' +
        counts.needsReview +
        ' 道题在待核清单里（低置信、答案不一致或尚未判因）。先核对，再决定怎么补。'
      );
    }
    var counts2 = { not_know: 0, unstable: 0 };
    if (data && data.questions) {
      data.questions.forEach(function (q) {
        if (q.causeGroup === 'not_know') counts2.not_know += 1;
        if (q.causeGroup === 'unstable') counts2.unstable += 1;
      });
    }
    return '叶脉 · 错因是支撑整株的脉络：「不会」' + counts2.not_know + ' 题（靠补学），「不稳」' + counts2.unstable + ' 题（靠检查习惯）。';
  }

  function setPlantFocus(part) {
    var svg = document.querySelector('.art-botanical');
    var label = $('plant-part-label');
    var note = $('plant-note');
    var reset = $('plant-reset');
    var btns = document.querySelectorAll('.part-btn');
    btns.forEach(function (b) {
      b.setAttribute('aria-pressed', b.getAttribute('data-plant-part') === part ? 'true' : 'false');
    });
    if (svg) svg.setAttribute('data-focus', part || 'all');
    if (label) label.textContent = part ? PLANT_PART_META[part].label : 'Pl. III · 整幅图版';
    if (note) {
      note.textContent = part
        ? plantNoteFor(part)
        : '点选图版部位 i、ii、iii，对照查看各区块的观察手记。';
      animateIn(note);
    }
    if (reset) reset.hidden = !part;
  }

  function initBotanical() {
    var btns = document.querySelectorAll('.part-btn');
    btns.forEach(function (btn) {
      btn.addEventListener('click', function () {
        var part = btn.getAttribute('data-plant-part');
        var isAlready = btn.getAttribute('aria-pressed') === 'true';
        if (isAlready) setPlantFocus(null);
        else setPlantFocus(part);
      });
    });
    var reset = $('plant-reset');
    if (reset) {
      reset.addEventListener('click', function () {
        setPlantFocus(null);
        var first = document.querySelector('.part-btn');
        if (first) first.focus();
      });
    }
  }

  // ------------------------------------------------------------ 渲染入口

  function renderDashboard(data, demo) {
    state.data = data;
    state.demo = !!demo;
    // 账本里带 enabledSubjects 时以它为准（不触发额外重绘）
    if (data && Array.isArray(data.enabledSubjects) && data.enabledSubjects.length) {
      var nextEnabled = normalizeEnabledSubjects(data.enabledSubjects);
      if (nextEnabled.join('|') !== state.enabledSubjects.join('|')) {
        state.enabledSubjects = nextEnabled;
        if (state.subject && state.subject !== UNCLASSIFIED_SUBJECT && nextEnabled.indexOf(state.subject) < 0) state.subject = '';
      }
    }
    var view = viewData();
    renderHero(view, demo);
    renderSubjectTabs();
    renderBody();
    renderLiner();
    // 若正选中山茶局部，刷新旁注数字
    var activePart = document.querySelector('.part-btn[aria-pressed="true"]');
    if (activePart) setPlantFocus(activePart.getAttribute('data-plant-part'));
  }

  function getJSON(url) {
    return fetch(url, { cache: 'no-store' })
      .then(function (res) {
        return res
          .json()
          .catch(function () {
            return null;
          })
          .then(function (body) {
            return { ok: res.ok, status: res.status, body: body };
          });
      });
  }

  // 让设置页模块刷新顶部同步条（它才知道 /api/status 的文案规则）
  function refreshOpsBar() {
    if (window.ZF_APP && typeof window.ZF_APP.refreshOpsBar === 'function') window.ZF_APP.refreshOpsBar();
  }

  function showEmpty(message) {
    var dashboard = $('dashboard');
    var empty = $('empty-state');
    if (dashboard) dashboard.hidden = true;
    if (empty) empty.hidden = false;
    var text = $('empty-text');
    if (text && message) {
      clear(text);
      text.appendChild(document.createTextNode(message + ' '));
      text.appendChild(el('code', null, 'zhangfang export'));
      text.appendChild(document.createTextNode(' 生成，或者先看看演示数据。'));
    }
    var source = $('data-source');
    if (source) {
      source.textContent = '尚未读取到账本';
      source.classList.remove('is-demo');
    }
    var gen = $('generated-at');
    if (gen) gen.hidden = true;
    var stats = $('hero-stats');
    if (stats) clear(stats);
    var vhsStatus = $('vhs-osd-status');
    if (vhsStatus) vhsStatus.textContent = '■ STILL';
    state.data = null;
    state.demo = false;
    state.subject = '';
    var tabsBox = $('subject-tabs');
    if (tabsBox) {
      clear(tabsBox);
      tabsBox.hidden = true;
    }
    // 走到空态说明当前不该再停留在演示模式：清掉记忆，刷新后也不会自动载入演示
    setDemoFlag(false);
    // 空态首屏也保留行动入口：上传第一张照片 / 载入演示 / 打开设置
    renderQuick(null, false, { total: 0, 'new': 0, reviewing: 0, mastered: 0, needsReview: 0 });
    refreshOpsBar();
  }

  function showDashboard() {
    var dashboard = $('dashboard');
    var empty = $('empty-state');
    if (dashboard) dashboard.hidden = false;
    if (empty) empty.hidden = true;
    var vhsStatus = $('vhs-osd-status');
    if (vhsStatus) vhsStatus.textContent = '▶ PLAY';
    refreshOpsBar();
  }

  function demoFlag() {
    try {
      return localStorage.getItem(DEMO_KEY) === '1';
    } catch (e) {
      return false;
    }
  }

  function setDemoFlag(on) {
    try {
      if (on) localStorage.setItem(DEMO_KEY, '1');
      else localStorage.removeItem(DEMO_KEY);
    } catch (e) {}
  }

  // 返回 'real'（真实账本）/ 'demo'（保留或进入演示）/ false（空态）
  function loadLedger(options) {
    var opts = options || {};
    return getJSON('/api/ledger')
      .then(function (result) {
        var body = (result && result.body) || {};
        if (result.ok && body.ok && body.data) {
          setDemoFlag(false);
          state.data = body.data;
          state.demo = false;
          state.recentPage = 1;
          if (Array.isArray(body.data.enabledSubjects) && body.data.enabledSubjects.length) {
            applyEnabledSubjects(body.data.enabledSubjects, { render: false });
          }
          showDashboard();
          renderDashboard(body.data, false);
          return 'real';
        }
        var reason = body.error || body.reason || '还没有找到 shared/ledger.json';
        // 空账本：只有用户明确要看演示（?demo=1 或上次选过演示）才落演示模式，读真实账本永远优先
        if (!opts.noDemo && (opts.wantDemo || demoFlag())) {
          loadDemo({ silent: true });
          return 'demo';
        }
        showEmpty(/[。.]$/.test(reason) ? reason : reason + '。');
        return false;
      })
      .catch(function () {
        // 服务没响应时，演示数据是内置的只读数据，仍可预览界面
        if (!opts.noDemo && (opts.wantDemo || demoFlag())) {
          loadDemo({ silent: true });
          return 'demo';
        }
        showEmpty('读取账本失败（看板服务没有响应）。');
        return false;
      });
  }

  function loadDemo(opts) {
    var silent = !!(opts && opts.silent);
    if (!window.ZF_DEMO) {
      toast('演示数据缺失');
      return false;
    }
    setDemoFlag(true);
    state.data = window.ZF_DEMO;
    state.demo = true;
    state.recentPage = 1;
    if (state.subject && !isSubjectEnabled(state.subject)) state.subject = '';
    showDashboard();
    renderDashboard(window.ZF_DEMO, true);
    if (!silent) toast('已载入演示数据（不是真实账本）');
    return true;
  }

  function exitDemo() {
    loadLedger({ noDemo: true }).then(function (res) {
      if (res === 'real') toast('已退出演示，正在显示真实账本');
      else toast('已退出演示：还没有真实账本');
    });
  }

  function loadStatus() {
    return getJSON('/api/status')
      .then(function (result) {
        var status = result.ok ? result.body : null;
        if (!status) return null;
        if (status.version) $('app-version').textContent = '错题账房 v' + status.version;
        var dir = $('data-dir');
        if (dir && status.dataDir) {
          dir.textContent = '数据目录：' + status.dataDir;
          dir.title = status.dataDir + (status.dataReason ? '\n' + status.dataReason : '');
        }
        if (status.brand) verifyBrand(status.brand);
        if (Array.isArray(status.enabledSubjects) && status.enabledSubjects.length) {
          applyEnabledSubjects(status.enabledSubjects);
        }
        return status;
      })
      .catch(function () {
        setSeal('unverified', '离线预览 · 无法校验', 'ZF-····-····-····');
        return null;
      });
  }

  // ------------------------------------------------------------ 行内操作：作答 / 待核处理

  function postJSON(url, body) {
    return fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Zhangfang-Client': '1' },
      body: JSON.stringify(body || {}),
    }).then(function (res) {
      return res
        .json()
        .catch(function () {
          return null;
        })
        .then(function (data) {
          return { ok: res.ok, status: res.status, body: data || {} };
        });
    });
  }

  var QUESTION_ACTS = {
    'practice-correct': true,
    'practice-wrong': true,
    'review-confirm': true,
    'review-cause': true,
    'review-ignore': true,
    'review-restore': true,
    'subject-set': true,
  };

  function setActBusy(btn, busy) {
    var wrap = btn && btn.closest ? btn.closest('.act-wrap') : null;
    if (!wrap) {
      if (btn) btn.disabled = !!busy;
      return;
    }
    wrap.classList.toggle('is-busy', !!busy);
    wrap.setAttribute('aria-busy', busy ? 'true' : 'false');
    wrap.querySelectorAll('.act-btn').forEach(function (b) {
      b.disabled = !!busy;
    });
  }

  function toggleCauseMenu(btn, forceOpen) {
    var wrap = btn && btn.closest ? btn.closest('.act-wrap') : null;
    if (!wrap) return null;
    var controls = btn.getAttribute ? btn.getAttribute('aria-controls') : '';
    var menu = controls ? document.getElementById(controls) : wrap.querySelector('.act-causes');
    if (!menu || !wrap.contains(menu)) return null;
    var open = forceOpen === true ? true : menu.hidden;
    menu.hidden = !open;
    btn.setAttribute('aria-expanded', open ? 'true' : 'false');
    return { menu: menu, open: open };
  }

  function closeCauseMenus(exceptWrap) {
    var root = $('theme-body');
    if (!root) return;
    root.querySelectorAll('.act-wrap').forEach(function (wrap) {
      if (exceptWrap && wrap === exceptWrap) return;
      wrap.querySelectorAll('.act-causes').forEach(function (menu) {
        if (menu && !menu.hidden) menu.hidden = true;
      });
      wrap.querySelectorAll('[data-act="review-cause-toggle"], [data-act="subject-toggle"]').forEach(function (toggle) {
        toggle.setAttribute('aria-expanded', 'false');
      });
    });
  }

  function actionToast(act, cause, body) {
    var detail = body.detail || {};
    var q = body.question || {};
    if (act === 'practice-correct' || act === 'practice-wrong') {
      var m =
        detail.masteryPercent !== undefined && detail.masteryPercent !== null
          ? detail.masteryPercent + '%'
          : pct(detail.mastery);
      var st = statusLabel(detail.status || q.status);
      var extra = act === 'practice-correct' ? '' : detail.reviewStage === 0 ? ' · 明天再复习' : '';
      return (
        (act === 'practice-correct' ? '做对了' : '又错了') +
        ' · 掌握度 ' +
        m +
        ' · ' +
        st +
        extra +
        '（累计 ' +
        (detail.practiceCount || 0) +
        ' 次作答）'
      );
    }
    if (act === 'review-confirm') return '已确认判因「' + causeLabel(q.cause) + '」';
    if (act === 'review-cause') return '已改判为「' + causeLabel(cause) + '」';
    if (act === 'review-ignore') return '已忽略，不再进入待核';
    if (act === 'review-restore') return '已恢复待核，等待核对';
    if (act === 'subject-set') return '已改学科：' + ((detail && detail.subject) || q.subject || '已更新');
    return '已保存';
  }

  function handleQuestionAction(btn, act) {
    var qid = btn.getAttribute('data-qid') || '';
    var cause = act === 'review-cause' ? btn.getAttribute('data-cause') || '' : '';
    var subject = act === 'subject-set' ? btn.getAttribute('data-subject') || '' : '';
    if (!qid) {
      toast('缺少题目编号，刷新账本后再试');
      return;
    }
    if (act === 'review-cause' && !cause) return;
    if (act === 'subject-set' && !subject) return;
    if (state.demo) {
      toast('演示数据只读：这里不会改动真实账本');
      return;
    }
    var wrap = btn.closest ? btn.closest('.act-wrap') : null;
    if (wrap && wrap.classList.contains('is-busy')) return;

    var payload = null;
    if (act === 'practice-correct') payload = { action: 'practice', result: 'correct' };
    else if (act === 'practice-wrong') payload = { action: 'practice', result: 'wrong' };
    else if (act === 'review-confirm') payload = { action: 'review', reviewAction: 'cause' };
    else if (act === 'review-cause') payload = { action: 'review', reviewAction: 'cause', cause: cause };
    else if (act === 'review-ignore') payload = { action: 'review', reviewAction: 'ignore' };
    else if (act === 'review-restore') payload = { action: 'review', reviewAction: 'restore' };
    else if (act === 'subject-set') payload = { action: 'subject', subject: subject };
    if (!payload) return;

    closeCauseMenus();
    setActBusy(btn, true);
    postJSON('/api/question/' + encodeURIComponent(qid), payload)
      .then(function (res) {
        var body = res.body || {};
        if (res.ok && body.ok) {
          toast(actionToast(act, cause, body));
          return loadLedger({ noDemo: true });
        }
        var err = body.error || '服务返回 ' + res.status;
        toast('操作失败：' + err);
        setActBusy(btn, false);
        // 原判因不可用（如“未判定”）：自动展开五类错因让用户补选一个
        if (act === 'review-confirm' && wrap) {
          var t = wrap.querySelector('[data-act="review-cause-toggle"]');
          if (t) {
            var r = toggleCauseMenu(t, true);
            if (r && r.menu) {
              var first = r.menu.querySelector('.act-cause:not(.is-current)') || r.menu.querySelector('.act-cause');
              if (first) first.focus({ preventScroll: true });
            }
          }
        }
        return false;
      })
      .catch(function () {
        toast('操作失败：看板服务没有响应');
        setActBusy(btn, false);
      });
  }

  function focusSectionAction(sectionId, preferActs) {
    var sec = document.getElementById(sectionId);
    if (!sec) return false;
    var target = null;
    for (var i = 0; i < preferActs.length && !target; i++) {
      var list = sec.querySelectorAll('[data-act="' + preferActs[i] + '"]:not([disabled])');
      if (list.length) target = list[0];
    }
    if (!target) target = sec.querySelector('.act-btn:not([disabled])');
    scrollToEl(sec, target);
    return true;
  }

  // ------------------------------------------------------------ 窗口拖拽 / 粘贴 / 选文件上传

  var UPLOAD_MAX_EDGE = 2048;
  var UPLOAD_EXT_RE = /\.(jpe?g|png|webp|bmp|heic|heif)$/i;

  function isImageFile(file) {
    if (!file) return false;
    if (file.type && file.type.indexOf('image/') === 0) return true;
    return UPLOAD_EXT_RE.test(file.name || '');
  }

  function readFileAsDataUrl(file) {
    return new Promise(function (resolve, reject) {
      var reader = new FileReader();
      reader.onload = function () {
        resolve(String(reader.result || ''));
      };
      reader.onerror = function () {
        reject(new Error('读取图片失败'));
      };
      reader.readAsDataURL(file);
    });
  }

  function loadImageElement(url) {
    return new Promise(function (resolve, reject) {
      var img = new Image();
      img.onload = function () {
        resolve(img);
      };
      img.onerror = function () {
        reject(new Error('浏览器无法解码这张图片'));
      };
      img.src = url;
    });
  }

  // 浏览器能解码的位图统一压到最长边 2048 的 JPEG（最长边以内的小图原样上传）；HEIC 等原样上传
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
          var smallEnough =
            Math.max(w, h) <= UPLOAD_MAX_EDGE &&
            file.size <= 2.5 * 1024 * 1024 &&
            /^image\/(jpeg|jpg|png|webp)$/.test(type);
          if (smallEnough) return dataUrl;
          var scale = Math.min(1, UPLOAD_MAX_EDGE / Math.max(w, h));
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
      .catch(function () {
        // 解码失败就原样上传，让后端按类型给出明确报错
        return readFileAsDataUrl(file);
      });
  }

  function uploadResultToast(body) {
    var sync = body.sync || {};
    var s = sync.summary || {};
    var w = s.watch || {};
    var c = s.classify || {};
    var e = s.export || {};
    // 只要入库/判因有一环失败，就不能说「已上传并同步」：照片可能还在收件夹里没进账本
    var stageError = w.error || c.error;
    if (sync.ok && !sync.partial && !stageError) {
      var bits = [];
      if (w.imported !== undefined) bits.push('入库 ' + (w.imported || 0) + ' 张');
      if (w.duplicate) bits.push('重复跳过 ' + w.duplicate + ' 张');
      if (e.questions !== undefined) bits.push('账本共 ' + e.questions + ' 题');
      if (e.needsReview !== undefined) bits.push('待核 ' + e.needsReview + ' 道');
      return '已上传并同步' + (bits.length ? '：' + bits.join('，') : '') + '（' + (body.filename || '图片') + '）';
    }
    var why = stageError || sync.error || (s.export && s.export.error) || '请稍后在「同步记录」里查看原因';
    var tail = '';
    if (e.questions !== undefined && !e.error) tail = '；账本已更新为 ' + e.questions + ' 题';
    return '已上传 ' + (body.filename || '图片') + '，自动同步未全部完成：' + why + tail;
  }

  function uploadFiles(fileList) {
    var list = Array.prototype.slice.call(fileList || []).filter(isImageFile);
    if (!list.length) {
      toast('没有识别到图片：请拖入或粘贴 JPG / PNG / WebP 等错题照片');
      return Promise.resolve(false);
    }
    if (state.uploading) {
      toast('上一张照片还在上传，请稍候…');
      return Promise.resolve(false);
    }
    state.uploading = true;
    var batch = list.slice(0, 6);
    var okAny = false;
    var chain = Promise.resolve();
    batch.forEach(function (file, idx) {
      chain = chain.then(function () {
        var label = batch.length > 1 ? '（' + (idx + 1) + '/' + batch.length + '）' : '';
        toast('正在上传并同步' + label + '…');
        return compressImage(file)
          .then(function (dataUrl) {
            return postJSON('/api/upload', { dataUrl: dataUrl });
          })
          .then(function (res) {
            var body = res.body || {};
            if (!res.ok || !body.ok) {
              toast('上传失败：' + (body.error || '服务返回 ' + res.status));
              return null;
            }
            okAny = true;
            toast(uploadResultToast(body));
            return loadLedger({ noDemo: true });
          })
          .catch(function (err) {
            toast('上传失败：' + ((err && err.message) || '看板服务没有响应'));
          });
      });
    });
    return chain.then(function () {
      state.uploading = false;
      return okAny;
    });
  }

  function initUpload() {
    var input = $('upload-file');
    if (input) {
      input.addEventListener('change', function () {
        if (input.files && input.files.length) uploadFiles(input.files);
        input.value = '';
      });
    }

    function hasFiles(event) {
      var dt = event.dataTransfer;
      if (!dt) return false;
      if (dt.types) {
        for (var i = 0; i < dt.types.length; i++) {
          if (dt.types[i] === 'Files') return true;
        }
      }
      return false;
    }

    var dragDepth = 0;
    function setDragging(on) {
      document.body.classList.toggle('is-dragging', !!on);
    }

    document.addEventListener('dragenter', function (event) {
      if (!hasFiles(event)) return;
      event.preventDefault();
      dragDepth += 1;
      setDragging(true);
    });
    document.addEventListener('dragover', function (event) {
      if (!hasFiles(event)) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
    });
    document.addEventListener('dragleave', function (event) {
      if (!hasFiles(event)) return;
      dragDepth = Math.max(0, dragDepth - 1);
      if (!dragDepth) setDragging(false);
    });
    document.addEventListener('drop', function (event) {
      if (!hasFiles(event)) return;
      event.preventDefault();
      dragDepth = 0;
      setDragging(false);
      var files = event.dataTransfer && event.dataTransfer.files;
      if (files && files.length) uploadFiles(files);
    });
    document.addEventListener('paste', function (event) {
      var cd = event.clipboardData;
      if (!cd) return;
      var files = [];
      if (cd.items) {
        for (var i = 0; i < cd.items.length; i++) {
          var it = cd.items[i];
          if (it && it.kind === 'file' && it.type && it.type.indexOf('image/') === 0) {
            var f = it.getAsFile();
            if (f) files.push(f);
          }
        }
      }
      if (!files.length && cd.files && cd.files.length) {
        for (var j = 0; j < cd.files.length; j++) {
          if (isImageFile(cd.files[j])) files.push(cd.files[j]);
        }
      }
      if (files.length) {
        event.preventDefault();
        uploadFiles(files);
      }
    });
  }

  // ------------------------------------------------------------ 事件绑定

  function bindEvents() {
    function ledgerToast(res, okText) {
      if (res === 'real') return okText;
      if (res === 'demo') return '还没有真实账本，仍显示演示数据';
      return '还没有账本，先导出一次';
    }
    var refresh = $('btn-refresh');
    if (refresh) {
      refresh.addEventListener('click', function () {
        loadLedger().then(function (res) {
          toast(ledgerToast(res, '已刷新账本'));
        });
      });
    }
    var emptyRefresh = $('btn-empty-refresh');
    if (emptyRefresh) {
      emptyRefresh.addEventListener('click', function () {
        loadLedger({ noDemo: true }).then(function (res) {
          toast(res === 'real' ? '已读取到账本' : '还是没有找到账本');
        });
      });
    }
    var demoBtn = $('btn-demo');
    if (demoBtn) {
      demoBtn.addEventListener('click', function () {
        loadDemo();
      });
    }

    // 首屏速览行动按钮（Top3 / 去核对 / 上传 / 退出演示）
    var quickBox = $('hero-quick');
    if (quickBox) {
      quickBox.addEventListener('click', function (event) {
        var btn = event.target && event.target.closest ? event.target.closest('[data-quick]') : null;
        if (!btn) return;
        var quick = btn.getAttribute('data-quick');
        if (quick === 'review') {
          if (!focusSectionAction('review', ['review-confirm', 'review-cause-toggle'])) toast('当前没有可处理的待核题');
        } else if (quick === 'recent') {
          if (!focusSectionAction('recent', ['practice-correct', 'practice-wrong'])) toast('最近错题区暂时没有题目');
        } else if (quick === 'potential') {
          var pot = document.getElementById('potential');
          if (pot) scrollToEl(pot, null);
          else toast('当前还没有提分潜力数据');
        } else if (quick === 'upload') {
          var fileInput = $('upload-file');
          if (fileInput) fileInput.click();
        } else if (quick === 'exit-demo') {
          exitDemo();
        } else if (quick === 'demo') {
          loadDemo();
        } else if (quick === 'settings') {
          var setBtn = $('btn-open-settings');
          if (setBtn) setBtn.click();
        }
      });
    }

    // 学科分类标签栏：切换学科只重绘看板（Hero 统计 / 速览 / 主体 / 黑胶曲表一起跟着筛选）
    var tabsBox = $('subject-tabs');
    if (tabsBox) {
      tabsBox.addEventListener('click', function (event) {
        var target = event.target;
        var manage = target && target.closest ? target.closest('#subject-manage-btn') : null;
        if (manage) {
          if (window.ZF_SETTINGS && window.ZF_SETTINGS.openSubjects) window.ZF_SETTINGS.openSubjects();
          else {
            var setBtn = $('btn-open-settings');
            if (setBtn) setBtn.click();
          }
          return;
        }
        var tab = target && target.closest ? target.closest('[data-subject]') : null;
        if (!tab || !tabsBox.contains(tab)) return;
        var next = tab.getAttribute('data-subject') || '';
        if (next === state.subject) return;
        state.subject = next;
        state.recentPage = 1;
        state.recentQuery = '';
        state.linerIndex = 0;
        if (state.data) renderDashboard(state.data, state.demo);
        toast(next ? '已筛选：' + (next === UNCLASSIFIED_SUBJECT ? '未分类' : next) : '已显示全部学科');
      });
    }

    // 主体统一事件委托：只局部更新槽位，不重建被点击的按钮或正在输入的输入框
    var bodyRoot = $('theme-body');
    if (bodyRoot) {
      bodyRoot.addEventListener('click', function (event) {
        var target = event.target;
        // 学科空态里的「查看全部学科 / 上传错题照片」
        var emptyBtn = target && target.closest ? target.closest('.subject-empty [data-subject], .subject-empty [data-quick]') : null;
        if (emptyBtn) {
          var subj = emptyBtn.getAttribute('data-subject');
          if (subj !== null) {
            state.subject = subj || '';
            state.recentPage = 1;
            if (state.data) renderDashboard(state.data, state.demo);
            return;
          }
          if (emptyBtn.getAttribute('data-quick') === 'upload') {
            var fileInput2 = $('upload-file');
            if (fileInput2) fileInput2.click();
            return;
          }
        }
        var btn = target && target.closest ? target.closest('[data-act]') : null;
        if (!btn || !bodyRoot.contains(btn)) {
          // 点空白处收起改判错因菜单
          if (!(target && target.closest && target.closest('.act-wrap'))) closeCauseMenus();
          return;
        }
        var act = btn.getAttribute('data-act');
        if (act === 'recent-prev') {
          if (!btn.disabled) turnPage(-1);
          return;
        }
        if (act === 'recent-next') {
          if (!btn.disabled) turnPage(1);
          return;
        }
        if (act === 'recent-clear') {
          resetRecentFilter(document.activeElement === btn);
          return;
        }
        if (act === 'review-cause-toggle' || act === 'subject-toggle') {
          var menuWrap = btn.closest ? btn.closest('.act-wrap') : null;
          var opened = toggleCauseMenu(btn);
          if (opened && opened.open) closeCauseMenus(menuWrap);
          return;
        }
        if (act === 'goto-review') {
          if (!focusSectionAction('review', ['review-confirm', 'review-cause-toggle'])) toast('当前没有待核题目');
          return;
        }
        if (QUESTION_ACTS[act]) {
          handleQuestionAction(btn, act);
          return;
        }
        if (window.ZF_VIEWS) window.ZF_VIEWS.handleClick(btn, buildBodyCtx());
      });

      bodyRoot.addEventListener('input', function (event) {
        var input = event.target;
        if (!input || !input.classList || !input.classList.contains('js-recent-search')) return;
        state.recentQuery = input.value;
        state.recentPage = 1;
        if (window.ZF_VIEWS) window.ZF_VIEWS.refreshRecent(buildBodyCtx());
      });

      bodyRoot.addEventListener('keydown', function (event) {
        if (event.key !== 'Escape') return;
        var openMenu = bodyRoot.querySelector('.act-causes:not([hidden])');
        if (openMenu) {
          var wrap = openMenu.closest('.act-wrap');
          var isSubjectMenu = openMenu.classList.contains('act-subjects');
          closeCauseMenus();
          var tg = wrap ? wrap.querySelector(isSubjectMenu ? '[data-act="subject-toggle"]' : '[data-act="review-cause-toggle"]') : null;
          if (tg) tg.focus({ preventScroll: true });
          return;
        }
        var input = event.target;
        if (!input || !input.classList || !input.classList.contains('js-recent-search')) return;
        event.preventDefault();
        resetRecentFilter(false);
        input.focus({ preventScroll: true });
      });
    }

    // VHS 走带键
    var vhsTop = $('vhs-top');
    if (vhsTop) vhsTop.addEventListener('click', function () {
      window.scrollTo({ top: 0, behavior: reducedMotion() ? 'auto' : 'smooth' });
      $('theme-trigger').focus({ preventScroll: true });
    });
    var vhsRefresh = $('vhs-refresh');
    if (vhsRefresh) vhsRefresh.addEventListener('click', function () {
      loadLedger().then(function (res) {
        if (res === 'real') toast('已重新走带（账本已刷新）');
        else if (res === 'demo') toast('还在演示模式：没有读到真实账本');
        else toast('带子还是空的，先导出账本');
      });
    });
    var vhsPot = $('vhs-potential');
    if (vhsPot) vhsPot.addEventListener('click', function () {
      scrollToEl($('potential'), null);
    });
    var vhsReset = $('vhs-reset');
    if (vhsReset) vhsReset.addEventListener('click', function () {
      resetRecentFilter();
      toast('已复位检索条件');
    });
  }

  function init() {
    initTheme();
    initLiner();
    initZen();
    initBotanical();
    bindEvents();
    initUpload();
    loadStatus();
    var wantDemo = false;
    try {
      wantDemo = new URLSearchParams(window.location.search).get('demo') === '1';
    } catch (e) {}
    loadLedger({ wantDemo: wantDemo });
  }

  // 给设置与同步 AI 模块（settings-ui.js）复用现成提示与重读函数的小桥
  window.ZF_APP = {
    toast: toast,
    reloadLedger: function () {
      return loadLedger();
    },
    reloadStatus: function () {
      return loadStatus();
    },
    getData: function () {
      return state.data;
    },
    isDemo: function () {
      return !!state.demo;
    },
    getEnabledSubjects: function () {
      return state.enabledSubjects.slice();
    },
    getSubject: function () {
      return state.subject;
    },
    setSubject: function (name) {
      var next = name || '';
      if (next && next !== UNCLASSIFIED_SUBJECT && state.enabledSubjects.indexOf(next) < 0) return false;
      state.subject = next;
      state.recentPage = 1;
      if (state.data) renderDashboard(state.data, state.demo);
      return true;
    },
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
