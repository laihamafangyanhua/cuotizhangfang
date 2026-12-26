/* 错题账房 · 七套主题的「主体版式」
 * 每套主题用自己的 DOM 结构、组件命名与交互，不共用同一套方框卡片：
 *   arcana      拱框启示牌阵 + 月相刻度带 + 10 格草药点尺 + 32px 横线手记册
 *   cyanotype   棉纸标本索引长表（当前行 veil）+ 展开观察记录 + 页边无框批注
 *   vinyl       黑胶内页曲表（Side A / Side B）+ 朱红圆标 + 录音手记 + 电平刻度
 *   zen         白砂画布上错落散落的石组（位置/大小/留白区分）+ 大留白与错位目录
 *   brutal      12 栏碰撞网格 + 黑底反色大卡 + Marquee 条 + Block Button（唯一用厚方框的）
 *   vhs         可「装入」的磁带仓带库（反白纸签）+ 声道 LED 电平校准台 + OSD 数据窗
 *   botanical   枝叶分隔线（Sprig rule）+ 逐行展开的图版长卷（Pl. I–V）+ 淡绿说明栏
 */
(function () {
  'use strict';

  var ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII'];
  var moonSeq = 0;

  // 各组选中项的记忆（重绘时保留）
  var sel = { arc: 0, cya: 0, vin: 0, zen: 0, vhs: 0 };
  var botOpen = null;

  var currentRowFn = null;

  // ---------------------------------------------------------------- 公共：行内操作（作答 / 待核处理）
  // 所有按钮都带 data-act 与 data-qid，由 app.js 统一委托：真实账本调接口后重读；
  // 演示模式只读，不调接口。待核行用「确认 / 改判错因 / 忽略」，最近行用「又错了 / 做对了 / 恢复待核 / 去核对」。

  var CAUSE_OPTIONS = [
    { id: 'concept', label: '概念不懂' },
    { id: 'method', label: '方法不会' },
    { id: 'calc', label: '计算失误' },
    { id: 'reading', label: '审题漏条件' },
    { id: 'memory', label: '记忆混淆' },
  ];

  function isManualCause(cause) {
    for (var i = 0; i < CAUSE_OPTIONS.length; i++) {
      if (CAUSE_OPTIONS[i].id === cause) return true;
    }
    return false;
  }

  function safeIdPart(value) {
    return String(value === null || value === undefined ? '' : value).replace(/[^A-Za-z0-9_-]/g, '_');
  }

  function actBtn(ctx, cls, act, label, q, extra) {
    var b = ctx.el('button', 'act-btn ' + cls, label);
    b.type = 'button';
    b.setAttribute('data-act', act);
    b.setAttribute('data-qid', q && q.id ? String(q.id) : '');
    if (extra) {
      Object.keys(extra).forEach(function (k) {
        b.setAttribute(k, extra[k]);
      });
    }
    return b;
  }

  // 人工改学科：可选项 = 设置里启用的学科（+ 当前学科 + 未分类），修正识图误判/未分类题
  function subjectMenu(ctx, q) {
    var enabled = Array.isArray(ctx.enabledSubjects) && ctx.enabledSubjects.length
      ? ctx.enabledSubjects.slice()
      : ['语文', '数学', '英语', '物理', '化学', '生物', '政治', '历史', '地理'];
    var cur = q && q.subject ? String(q.subject) : '未分类';
    var options = enabled.slice();
    if (cur && options.indexOf(cur) < 0 && cur !== '未分类') options.push(cur);
    if (options.indexOf('未分类') < 0) options.push('未分类');
    var menu = ctx.el('div', 'act-causes act-subjects');
    menu.id = 'act-subjects-' + safeIdPart(q.id);
    menu.hidden = true;
    menu.setAttribute('role', 'group');
    menu.setAttribute('aria-label', '改学科');
    options.forEach(function (name) {
      var on = cur === name;
      menu.appendChild(
        actBtn(ctx, 'act-cause act-subject-btn' + (on ? ' is-current' : ''), 'subject-set', name, q, {
          'data-subject': name,
          'aria-pressed': on ? 'true' : 'false',
        })
      );
    });
    return menu;
  }

  function subjectToggle(ctx, q) {
    return actBtn(ctx, 'act-alt act-subject-toggle', 'subject-toggle', '改学科 ▾', q, {
      'aria-expanded': 'false',
      'aria-controls': 'act-subjects-' + safeIdPart(q.id),
      title: '人工把这道题改到正确的学科（或未分类）',
    });
  }

  function actionBar(ctx, q, isReview) {
    var wrap = ctx.el('div', 'act-wrap');
    var bar = ctx.el('div', 'act-bar');
    bar.setAttribute('role', 'group');
    bar.setAttribute('aria-label', '题目操作：' + questionTitle(ctx, q));

    if (isReview) {
      if (isManualCause(q.cause)) {
        bar.appendChild(
          actBtn(ctx, 'act-ok', 'review-confirm', '确认', q, {
            title: '确认原有判因「' + ctx.causeLabel(q.cause) + '」',
          })
        );
      }
      bar.appendChild(
        actBtn(ctx, 'act-alt', 'review-cause-toggle', '改判错因 ▾', q, {
          'aria-expanded': 'false',
          'aria-controls': 'act-causes-' + safeIdPart(q.id),
          title: '从五类错因里改判（或给「未判定」的题补一个错因）',
        })
      );
      bar.appendChild(
        actBtn(ctx, 'act-mute', 'review-ignore', '忽略', q, {
          title: '忽略后不再进入待核，错因保持不变',
        })
      );
      bar.appendChild(subjectToggle(ctx, q));
      wrap.appendChild(bar);

      var menu = ctx.el('div', 'act-causes');
      menu.id = 'act-causes-' + safeIdPart(q.id);
      menu.hidden = true;
      menu.setAttribute('role', 'group');
      menu.setAttribute('aria-label', '选择错因');
      CAUSE_OPTIONS.forEach(function (c) {
        var on = q.cause === c.id;
        menu.appendChild(
          actBtn(ctx, 'act-cause' + (on ? ' is-current' : ''), 'review-cause', c.label, q, {
            'data-cause': c.id,
            'aria-pressed': on ? 'true' : 'false',
          })
        );
      });
      wrap.appendChild(menu);
      wrap.appendChild(subjectMenu(ctx, q));
      return wrap;
    }

    bar.appendChild(
      actBtn(ctx, 'act-wrong', 'practice-wrong', '又错了', q, {
        title: '记录一次做错：掌握度回落，次日再复习',
      })
    );
    bar.appendChild(
      actBtn(ctx, 'act-right', 'practice-correct', '做对了', q, {
        title: '记录一次做对：掌握度上升，连续做对达到阈值即毕业',
      })
    );
    if (q.needsReview) {
      bar.appendChild(
        actBtn(ctx, 'act-goto', 'goto-review', '去核对', q, {
          title: '跳转到待核区处理这道题',
        })
      );
    } else {
      bar.appendChild(
        actBtn(ctx, 'act-mute', 'review-restore', '恢复待核', q, {
          title: '拿不准判因时，把这道题放回待核清单',
        })
      );
    }
    bar.appendChild(subjectToggle(ctx, q));
    wrap.appendChild(bar);
    wrap.appendChild(subjectMenu(ctx, q));
    return wrap;
  }

  function make(ctx, tag, cls, text) {
    return ctx.el(tag, cls, text);
  }

  function svgNode(markup) {
    var wrap = document.createElement('div');
    wrap.innerHTML = markup;
    return wrap.firstElementChild;
  }

  function animateNote(node) {
    if (!node || !window.matchMedia || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    if (typeof node.animate !== 'function') return;
    node.animate(
      [{ opacity: 0.2, transform: 'translateY(4px)' }, { opacity: 1, transform: 'translateY(0)' }],
      { duration: 260, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' }
    );
  }

  function topCauseLabel(item, causeLabel) {
    var cb = item.causeBreakdown || {};
    var keys = Object.keys(cb).sort(function (a, b) {
      return cb[b] - cb[a];
    });
    return keys.length ? causeLabel(keys[0]) : '未判定';
  }

  // 月相小图标（用唯一 clip id，避免多实例冲突）
  function moonSVG(mastery, size) {
    var r = 16;
    var p = mastery === null || mastery === undefined ? 0.35 : Math.max(0, Math.min(1, Number(mastery)));
    var off = Math.round(2 * r * p * 100) / 100;
    var id = 'mclip-' + ++moonSeq;
    return (
      '<svg class="arc-moon" width="' + size + '" height="' + size + '" viewBox="0 0 40 40" aria-hidden="true">' +
      '<defs><clipPath id="' + id + '"><circle cx="20" cy="20" r="' + r + '"/></clipPath></defs>' +
      '<circle cx="20" cy="20" r="' + r + '" fill="#0d0b14" stroke="#c9a74e" stroke-width="1.2"/>' +
      '<g clip-path="url(#' + id + ')"><circle cx="20" cy="20" r="' + r + '" fill="#f5e7cf"/>' +
      '<circle cx="' + (20 + off) + '" cy="20" r="' + r + '" fill="#1b132b"/></g></svg>'
    );
  }

  function sprigHTML() {
    return (
      '<div class="bot-sprig" aria-hidden="true"><span class="sp-line"></span>' +
      '<svg width="42" height="20" viewBox="0 0 42 20" fill="none">' +
      '<path d="M4 15 C14 12 26 10 38 5" stroke="#2d4a2d" stroke-width="1"/>' +
      '<path d="M17 12 C13 7 16 3 22 4 C22 8 20 11 17 12 Z" stroke="#2d4a2d" stroke-width="0.9"/>' +
      '<path d="M25 9 C26 14 31 15 34 11 C31 8 28 8 25 9 Z" stroke="#2d4a2d" stroke-width="0.9"/>' +
      '</svg><span class="sp-line"></span></div>'
    );
  }

  // 打开问题（巫术牌阵斜体引子）
  var OPEN_QUESTIONS = {
    concept: '若把条件换一换，这条道理还站得住吗？',
    method: '拿到题目的第一笔，应当落在哪里？',
    calc: '哪一步符号，最容易在夜里出错？',
    reading: '题干里哪一个字，被一眼滑了过去？',
    memory: '要给这段记忆挂上哪一枚钩子？',
    unknown: '它究竟属于哪一类未解之谜？',
  };

  // ---------------------------------------------------------------- 公共：最近错题检索 + 分页槽位

  function refreshRecent(ctx) {
    var root = document.getElementById('theme-body');
    if (!root || !currentRowFn || !ctx || !ctx.data) return;
    var r = ctx.getRecentSlice();
    var listSlot = root.querySelector('[data-r="list"]');
    var countSlot = root.querySelector('[data-r="count"]');
    var pageSlot = root.querySelector('[data-r="page"]');
    var prevBtn = root.querySelector('[data-act="recent-prev"]');
    var nextBtn = root.querySelector('[data-act="recent-next"]');
    var clearBtn = root.querySelector('[data-act="recent-clear"]');

    if (listSlot) {
      ctx.clear(listSlot);
      if (r.slice.length) {
        r.slice.forEach(function (q, i) {
          listSlot.appendChild(currentRowFn(q, r.start + i));
        });
      } else if (ctx.state.recentQuery) {
        var empty = ctx.el('div', 'v-empty', '没有与「' + ctx.state.recentQuery + '」匹配的错题。');
        var b = ctx.el('button', 'btn', '清除检索');
        b.type = 'button';
        b.setAttribute('data-act', 'recent-clear');
        b.style.marginTop = '10px';
        empty.appendChild(b);
        listSlot.appendChild(empty);
      } else {
        listSlot.appendChild(ctx.el('div', 'v-empty', '还没有错题记录。'));
      }
    }
    if (countSlot) {
      countSlot.textContent = r.matched.length
        ? '第 ' + (r.start + 1) + '–' + (r.start + r.slice.length) + ' 题 / 共 ' + r.matched.length + ' 题'
        : '未找到匹配项';
    }
    if (pageSlot) pageSlot.textContent = r.page + ' / ' + r.totalPages;
    if (prevBtn) prevBtn.disabled = r.totalPages <= 1;
    if (nextBtn) nextBtn.disabled = r.totalPages <= 1;
    if (clearBtn) clearBtn.hidden = !ctx.state.recentQuery;
  }

  // 标准检索控件（样式在各主题命名空间内独立定义）
  function searchBlock(ctx, labelText) {
    var wrap = ctx.el('div', 'v-search');
    var lab = ctx.el('label', 'v-search-label', labelText);
    var inputId = 'rs-' + Math.random().toString(36).slice(2, 8);
    lab.setAttribute('for', inputId);
    var row = ctx.el('div', 'v-search-row');
    var input = ctx.el('input', 'js-recent-search');
    input.type = 'search';
    input.id = inputId;
    input.placeholder = '输入知识点、错因或题号';
    input.autocomplete = 'off';
    input.value = ctx.state.recentQuery || '';
    var clearBtn = ctx.el('button', 'v-search-clear btn', '清除');
    clearBtn.type = 'button';
    clearBtn.setAttribute('data-act', 'recent-clear');
    clearBtn.hidden = !input.value;
    row.appendChild(input);
    row.appendChild(clearBtn);
    wrap.appendChild(lab);
    wrap.appendChild(row);
    return wrap;
  }

  function pagerBlock(ctx, clsPrefix) {
    var box = ctx.el('div', 'v-pager' + (clsPrefix ? ' ' + clsPrefix : ''));
    var prev = ctx.el('button', 'v-page-btn prev', '上一页');
    prev.type = 'button';
    prev.setAttribute('data-act', 'recent-prev');
    var page = ctx.el('span', 'v-page-num');
    page.setAttribute('data-r', 'page');
    page.textContent = '1 / 1';
    var next = ctx.el('button', 'v-page-btn next', '下一页');
    next.type = 'button';
    next.setAttribute('data-act', 'recent-next');
    box.appendChild(prev);
    box.appendChild(page);
    box.appendChild(next);
    return box;
  }

  function head(ctx, id, title, note) {
    var sec = ctx.el('section', 'v-sec');
    sec.id = id;
    var h = ctx.el('div', 'v-head');
    h.appendChild(ctx.el('h2', null, title));
    if (note) h.appendChild(ctx.el('p', null, note));
    // 提分潜力区统一加一行图例：四个分数都是「提分潜力 P」，越高越该先补
    if (id === 'potential') h.appendChild(ctx.el('p', 'v-pot-legend', '提分潜力 P（越高越该先补）'));
    sec.appendChild(h);
    // 待核区清空后不要留一块空白：各主题统一给一句「已清」提示
    if (id === 'review' && !(ctx.pending && ctx.pending.length)) {
      sec.appendChild(ctx.el('div', 'v-empty', '没有待核题目，全部核对完了。'));
    }
    return sec;
  }

  function countRecentBadge(ctx) {
    var s = ctx.el('span', 'v-count');
    s.setAttribute('data-r', 'count');
    return s;
  }

  // ================================================================ 1. 巫术核心：启示牌阵

  function buildArcana(root, ctx) {
    var data = ctx.data;
    var weak = ctx.weak;
    sel.arc = Math.min(sel.arc, Math.max(0, weak.length - 1));

    // --- 牌阵 ---
    var potSec = head(ctx, 'potential', '提分启示牌阵', 'P = F × W × I ｜ 选择一幅牌，读它的手记');

    // 月相进度带（28 枚小月，按掌握题数点亮）
    var strip = ctx.el('div', 'arc-lunar');
    var litMoons = Math.round((ctx.counts.mastered / Math.max(1, ctx.counts.total)) * 28);
    var moonsBox = ctx.el('div', 'arc-moons');
    moonsBox.setAttribute('aria-hidden', 'true');
    for (var i = 0; i < 28; i++) {
      var m = ctx.el('span', 'arc-moon-dot' + (i < litMoons ? ' is-lit' : ''));
      var sizeClass = (i % 7);
      m.dataset.step = String(sizeClass);
      moonsBox.appendChild(m);
    }
    strip.appendChild(moonsBox);
    strip.appendChild(ctx.el('span', 'arc-lunar-label', '月相进度 · 已掌握 ' + ctx.counts.mastered + ' / ' + ctx.counts.total + ' 题（示意非天文）'));
    potSec.appendChild(strip);

    var plates = ctx.el('div', 'arc-plates');
    plates.setAttribute('role', 'group');
    plates.setAttribute('aria-label', '薄弱点启示牌');
    if (!weak.length) potSec.appendChild(ctx.el('p', 'v-empty', '暂无足够样本的薄弱点。'));
    weak.slice(0, 5).forEach(function (item, idx) {
      var card = ctx.el('button', 'arc-plate' + (idx === sel.arc ? ' is-selected' : ''));
      card.type = 'button';
      card.setAttribute('data-act', 'arc-select');
      card.setAttribute('data-index', idx);
      card.setAttribute('aria-pressed', idx === sel.arc ? 'true' : 'false');
      var arch = ctx.el('span', 'arc-arch');
      arch.appendChild(svgNode(moonSVG(item.mastery, 52)));
      arch.appendChild(ctx.el('span', 'arc-plate-p', (Number(item.potential) || 0).toFixed(2)));
      arch.appendChild(ctx.el('span', 'arc-plate-tag', item.tag || '未打标'));
      arch.appendChild(ctx.el('span', 'arc-plate-meta', (item.subject || '') + ' · 样本 ' + (item.n || 0) + ' 题'));
      card.appendChild(arch);
      var qKey = topCauseLabel(item, ctx.causeLabel);
      var qKeyCode = Object.keys(item.causeBreakdown || {})[0] || 'unknown';
      card.appendChild(ctx.el('span', 'arc-plate-q', OPEN_QUESTIONS[qKeyCode] || OPEN_QUESTIONS.unknown));
      card.appendChild(ctx.el('span', 'arc-plate-roman', ROMAN[idx] || String(idx + 1)));
      plates.appendChild(card);
    });
    potSec.appendChild(plates);

    var arcDetail = ctx.el('div', 'arc-pot-note');
    arcDetail.id = 'arc-pot-note';
    arcDetail.setAttribute('aria-live', 'polite');
    potSec.appendChild(arcDetail);
    root.appendChild(potSec);

    // --- 错因草药谱 + 32px 横线分夜手记（无卡片框，用细金线分隔） ---
    var mid = ctx.el('div', 'arc-two');
    var cs = head(ctx, 'causes', '错因草药谱', '不会补学 · 不稳练检查');
    var cStat = ctx.causeStats();
    var herbList = ctx.el('div', 'arc-herbs');
    if (!cStat.sorted.length) herbList.appendChild(ctx.el('p', 'v-empty', '暂无错因数据。'));
    cStat.sorted.forEach(function (entry) {
      var row = ctx.el('div', 'arc-herb-row');
      row.appendChild(ctx.el('span', 'arc-herb-name', ctx.causeLabel(entry.cause)));
      var scale = ctx.el('div', 'arc-scale');
      var lit = Math.max(1, Math.round((entry.count / Math.max(1, cStat.max)) * 10));
      for (var k = 0; k < 10; k++) {
        scale.appendChild(ctx.el('i', 'arc-pip' + (k < lit ? ' on' : '') + (entry.group === 'unstable' ? ' is-unstable' : '')));
      }
      row.appendChild(scale);
      row.appendChild(ctx.el('span', 'arc-herb-n', entry.count + ' 题'));
      herbList.appendChild(row);
    });
    cs.appendChild(herbList);
    var groupsLine = ctx.el('p', 'arc-group-line',
      '不会 ' + cStat.groupCount.not_know + ' 题（补学）　·　不稳 ' + cStat.groupCount.unstable + ' 题（练检查）　·　未判定 ' + cStat.groupCount.unknown + ' 题');
    cs.appendChild(groupsLine);
    mid.appendChild(cs);

    // 每 32px 一条横线的手记纸
    var ws = head(ctx, 'weekly', '分夜手记', data.weekly && data.weekly.week ? data.weekly.week : '');
    var w = ctx.weekly || {};
    var paper = ctx.el('div', 'arc-lined-notes');
    var lines = [
      '这一周新收 ' + (w.added || 0) + ' 道错题，' + (w.graduated || 0) + ' 道从册子里毕业，' + (w.relapsed || 0) + ' 道重新抬头。',
      '错题总数 ' + ctx.counts.total + ' 道，正在复习 ' + ctx.counts.reviewing + ' 道，还等着哥哥核对 ' + ctx.counts.needsReview + ' 道。',
    ];
    (w.causeShift || []).slice(0, 3).forEach(function (s) {
      lines.push((s.label || ctx.causeLabel(s.cause)) + '：本周 ' + (s.thisWeek || 0) + ' 道，上周 ' + (s.lastWeek || 0) + ' 道。');
    });
    lines.forEach(function (text) {
      var p = ctx.el('p', 'arc-note-line', text);
      paper.appendChild(p);
    });
    ws.appendChild(paper);
    mid.appendChild(ws);
    root.appendChild(mid);

    // --- 夜次登记册：待核 + 最近（一整张连续册页，竖金线分隔，无方框卡） ---
    var ledger = ctx.el('div', 'arc-ledger');
    var revSec = head(ctx, 'review', '待核名录', '需哥哥过目');
    revSec.appendChild(buildArcRows(ctx, ctx.pending.slice(0, 8), true));
    ledger.appendChild(revSec);

    var recSec = head(ctx, 'recent', '最近错题', '');
    recSec.querySelector('.v-head').appendChild(countRecentBadge(ctx));
    recSec.appendChild(searchBlock(ctx, '在册页中检索'));
    var listWrap = ctx.el('div', 'arc-rows');
    listWrap.setAttribute('data-r', 'list');
    recSec.appendChild(listWrap);
    var pg = pagerBlock(ctx);
    pg.querySelector('.prev').textContent = '← 上一夜';
    pg.querySelector('.next').textContent = '下一夜 →';
    recSec.appendChild(pg);
    ledger.appendChild(recSec);
    root.appendChild(ledger);

    currentRowFn = function (q, i) { return arcRow(ctx, q, i, false); };
    updateArcPotNote(ctx);
  }

  function arcRow(ctx, q, index, isReview) {
    var row = ctx.el('div', 'arc-row');
    row.appendChild(ctx.el('span', 'arc-row-no', 'N.' + String((index || 0) + 1).padStart(2, '0')));
    var main = ctx.el('div', 'arc-row-main');
    main.appendChild(ctx.el('span', 'arc-row-title', questionTitle(ctx, q)));
    main.appendChild(ctx.el('small', 'arc-row-sub', isReview ? (q.reviewReason || '需核对') : ctx.causeLabel(q.cause) + ' · ' + ctx.statusLabel(q.status) + ' · ' + ctx.fmtDate(q.createdAt)));
    row.appendChild(main);
    row.appendChild(ctx.el('span', 'arc-row-side', isReview ? '#' + (q.seqNo || '—') : q.mastery !== null && q.mastery !== undefined ? ctx.pct(q.mastery) : '—'));
    row.appendChild(actionBar(ctx, q, isReview));
    return row;
  }
  function buildArcRows(ctx, list, isReview) {
    var box = ctx.el('div', 'arc-rows');
    list.forEach(function (q, i) {
      box.appendChild(arcRow(ctx, q, i, isReview));
    });
    return box;
  }
  function questionTitle(ctx, q) {
    var tags = (q.tags || []).filter(Boolean);
    if (tags.length) return tags.join(' / ');
    if (q.wrongStep) return q.wrongStep;
    return q.shortId ? '#' + q.shortId : '未命名题目';
  }
  function updateArcPotNote(ctx) {
    var note = document.getElementById('arc-pot-note');
    if (!note) return;
    var item = ctx.weak[sel.arc];
    if (!item) {
      note.textContent = '';
      return;
    }
    note.innerHTML = '';
    var title = ctx.el('strong', null, (item.tag || '未打标') + ' · 观察手记');
    note.appendChild(title);
    note.appendChild(ctx.el('p', null, (item.evidence || '') + (item.relapseRate !== null && item.relapseRate !== undefined ? ' 复发率 ' + ctx.pct(item.relapseRate) + '。' : ' 做对满 5 次后再看复发率。')));
    var nums = ctx.el('div', 'arc-note-nums');
    nums.appendChild(ctx.el('span', null, 'F 频次 ' + item.F));
    nums.appendChild(ctx.el('span', null, 'W 权重 ' + item.W));
    nums.appendChild(ctx.el('span', null, 'I 可改 ' + item.I));
    nums.appendChild(ctx.el('span', null, '掌握 ' + ctx.pct(item.mastery)));
    note.appendChild(nums);
  }

  // ================================================================ 2. 蓝晒图鉴：棉纸索引长表

  function buildCyanotype(root, ctx) {
    var weak = ctx.weak.slice(0, 5);
    sel.cya = Math.min(sel.cya, Math.max(0, weak.length - 1));

    var pot = head(ctx, 'potential', '标本索引 · 提分潜力', 'Index · P = F × W × I');
    var headRow = ctx.el('div', 'cya-reg-head');
    ['图版号', '标本名称', '科名', '样本', '潜力 P'].forEach(function (h) {
      headRow.appendChild(ctx.el('span', null, h));
    });
    pot.appendChild(headRow);

    var table = ctx.el('div', 'cya-reg-table');
    weak.forEach(function (item, idx) {
      var row = ctx.el('button', 'cya-reg-row' + (idx === sel.cya ? ' is-current' : ''));
      row.type = 'button';
      row.setAttribute('data-act', 'cya-select');
      row.setAttribute('data-index', idx);
      row.setAttribute('aria-pressed', idx === sel.cya ? 'true' : 'false');
      var numCell = ctx.el('span', 'cya-reg-no');
      numCell.textContent = (idx === sel.cya ? '▸ ' : '') + 'Pl. ' + ROMAN[idx];
      row.appendChild(numCell);
      row.appendChild(ctx.el('span', 'cya-reg-name', item.tag || '未打标'));
      row.appendChild(ctx.el('span', 'cya-reg-fam', item.subject || '—'));
      row.appendChild(ctx.el('span', 'cya-reg-n', (item.n || 0) + ' 题'));
      row.appendChild(ctx.el('span', 'cya-reg-p', (Number(item.potential) || 0).toFixed(2)));
      table.appendChild(row);
    });
    if (!weak.length) table.appendChild(ctx.el('p', 'v-empty', '暂无样本足够的薄弱点。'));
    pot.appendChild(table);

    var obs = ctx.el('div', 'cya-obs');
    obs.id = 'cya-obs';
    obs.setAttribute('aria-live', 'polite');
    pot.appendChild(obs);
    root.appendChild(pot);

    // 页边无框批注：1px 蓝竖线分隔
    var notes = ctx.el('div', 'cya-notes');
    var cs = head(ctx, 'causes', '错因遮光谱', '纸色露出越多，错因越重');
    var cStat = ctx.causeStats();
    var cBars = ctx.el('div', 'cya-cbars');
    cStat.sorted.forEach(function (entry) {
      var row = ctx.el('div', 'cya-cbar-row');
      row.appendChild(ctx.el('span', 'cya-cbar-name', ctx.causeLabel(entry.cause)));
      var bar = ctx.el('div', 'cya-cbar');
      var fill = ctx.el('i', entry.group === 'not_know' ? 'is-deep' : 'is-wash');
      fill.style.width = Math.max(4, (entry.count / Math.max(1, cStat.max)) * 100) + '%';
      bar.appendChild(fill);
      row.appendChild(bar);
      row.appendChild(ctx.el('span', 'cya-cbar-num', String(entry.count)));
      cBars.appendChild(row);
    });
    cs.appendChild(cBars);
    notes.appendChild(cs);

    var ws = head(ctx, 'weekly', '本周纸面记录', ctx.weekly && ctx.weekly.week ? ctx.weekly.week : '');
    var w = ctx.weekly || {};
    var wNums = ctx.el('div', 'cya-wnums');
    [
      { v: w.added || 0, l: '新增' },
      { v: w.graduated || 0, l: '毕业' },
      { v: w.relapsed || 0, l: '复发' },
    ].forEach(function (n) {
      var cell = ctx.el('div', 'cya-wnum');
      cell.appendChild(ctx.el('b', null, String(n.v)));
      cell.appendChild(ctx.el('span', null, n.l));
      wNums.appendChild(cell);
    });
    ws.appendChild(wNums);
    var topList = ctx.el('ul', 'cya-wtop');
    (w.top3 || []).forEach(function (item, i) {
      var li = ctx.el('li', null);
      li.appendChild(ctx.el('span', 'cya-wtop-tag', (i + 1) + '. ' + item.tag));
      li.appendChild(ctx.el('span', 'cya-wtop-p', (Number(item.potential) || 0).toFixed(2)));
      topList.appendChild(li);
    });
    ws.appendChild(topList);
    notes.appendChild(ws);
    root.appendChild(notes);

    // 两张索引表：待核 + 最近检索（窄屏科名移至下一行）
    var two = ctx.el('div', 'cya-two-tables');
    var rev = head(ctx, 'review', '待核登记', '需要人工核对');
    rev.appendChild(cyaSimpleRows(ctx, ctx.pending.slice(0, 8), true));
    two.appendChild(rev);

    var rec = head(ctx, 'recent', '最近错题索引', '');
    rec.querySelector('.v-head').appendChild(countRecentBadge(ctx));
    rec.appendChild(searchBlock(ctx, 'Index lookup · 按名称或错因检索'));
    var listBox = ctx.el('div', 'cya-simple-table');
    listBox.setAttribute('data-r', 'list');
    rec.appendChild(listBox);
    var pg = ctx.el('div', 'plate-turn');
    var prev = ctx.el('button', 'turn-btn turn-prev', '← 上一张');
    prev.type = 'button';
    prev.setAttribute('data-act', 'recent-prev');
    var ind = ctx.el('span', 'turn-indicator');
    ind.setAttribute('data-r', 'page');
    ind.textContent = '1 / 1';
    var next = ctx.el('button', 'turn-btn turn-next', '下一张 →');
    next.type = 'button';
    next.setAttribute('data-act', 'recent-next');
    pg.appendChild(prev);
    pg.appendChild(ind);
    pg.appendChild(next);
    rec.appendChild(pg);
    two.appendChild(rec);
    root.appendChild(two);

    currentRowFn = function (q, i) { return cyaSimpleRow(ctx, q, i, false); };
    updateCyaObs(ctx);
  }

  function cyaSimpleRow(ctx, q, index, isReview) {
    var row = ctx.el('div', 'cya-simple-row');
    row.appendChild(ctx.el('span', 'cya-sr-no', String(index + 1).padStart(3, '0')));
    row.appendChild(ctx.el('span', 'cya-sr-name', questionTitle(ctx, q)));
    row.appendChild(ctx.el('span', 'cya-sr-fam', isReview ? (q.reviewReason || '核对').slice(0, 14) : q.subject || '—'));
    row.appendChild(actionBar(ctx, q, isReview));
    return row;
  }
  function cyaSimpleRows(ctx, list, isReview) {
    var box = ctx.el('div', 'cya-simple-table');
    list.forEach(function (q, i) {
      box.appendChild(cyaSimpleRow(ctx, q, i, isReview));
    });
    return box;
  }
  function updateCyaObs(ctx) {
    var box = document.getElementById('cya-obs');
    if (!box) return;
    var item = ctx.weak[sel.cya];
    if (!item) {
      box.textContent = '没有可展开的观察记录。';
      return;
    }
    ctx.clear(box);
    var p = ctx.el('p', 'cya-obs-text');
    p.appendChild(ctx.el('em', null, (item.tag || '') + ' '));
    p.appendChild(document.createTextNode('（' + (item.subject || '') + '，图版 Pl. ' + ROMAN[sel.cya] + '）—— ' + (item.evidence || '')));
    box.appendChild(p);
    var sub = ctx.el('p', 'cya-obs-meta',
      '遮光观察：F = ' + item.F + '，W = ' + item.W + '，I = ' + item.I + '；复发率 ' +
      (item.relapseRate !== null && item.relapseRate !== undefined ? ctx.pct(item.relapseRate) : '样本不足（做对满 5 次才记录）'));
    box.appendChild(sub);
  }

  // ================================================================ 3. 黑胶：内页双栏曲表 + 圆标

  function buildVinyl(root, ctx) {
    var weak = ctx.weak.slice(0, 8);
    sel.vin = Math.min(sel.vin, Math.max(0, weak.length - 1));

    var mast = ctx.el('div', 'vin-masthead');
    mast.appendChild(ctx.el('span', null, 'LINER NOTES · 内页手册'));
    mast.appendChild(ctx.el('span', null, 'ORIGINAL PRESSING · 全 ' + ctx.counts.total + ' CUTS'));
    root.appendChild(mast);

    var sideA = head(ctx, 'potential', 'SIDE A · 薄弱点曲目', '选曲查看下方录音手记');
    var aTag = ctx.el('span', 'vin-side-slip', 'A');
    sideA.querySelector('h2').prepend(aTag);
    var aGrid = ctx.el('div', 'vin-a-layout');
    var trackCol = ctx.el('div', 'vin-a-tracks');
    if (!weak.length) trackCol.appendChild(ctx.el('p', 'v-empty', '样本不足 5 题，A 面暂无曲目。'));
    weak.forEach(function (item, idx) {
      var t = ctx.el('button', 'vin-track-row' + (idx === sel.vin ? ' is-current' : ''));
      t.type = 'button';
      t.setAttribute('data-act', 'vin-select');
      t.setAttribute('data-index', idx);
      t.setAttribute('aria-pressed', idx === sel.vin ? 'true' : 'false');
      t.appendChild(ctx.el('span', 'vin-tno', pad(idx + 1)));
      var nameWrap = ctx.el('span', 'vin-tname');
      nameWrap.appendChild(ctx.el('b', null, item.tag || '未打标'));
      nameWrap.appendChild(ctx.el('small', null, (item.subject || '') + ' · 主因 ' + topCauseLabel(item, ctx.causeLabel)));
      t.appendChild(nameWrap);
      t.appendChild(ctx.el('span', 'vin-ttime', (Number(item.potential) || 0).toFixed(2)));
      trackCol.appendChild(t);
    });
    aGrid.appendChild(trackCol);

    // 录音手记卡（无外框方盒，2px 黑顶线 + 纸面）
    var insert = ctx.el('div', 'vin-liner-insert');
    insert.id = 'vin-insert';
    insert.setAttribute('aria-live', 'polite');
    aGrid.appendChild(insert);
    sideA.appendChild(aGrid);
    root.appendChild(sideA);

    // SIDE B：左侧朱红圆标 + 右侧本周周报曲表 + 错因电平
    var sideB = head(ctx, 'weekly', 'SIDE B · 本周与错因面', ctx.weekly && ctx.weekly.week ? ctx.weekly.week : '');
    var bGrid = ctx.el('div', 'vin-b-layout');
    var discLabel = ctx.el('div', 'vin-center-label');
    discLabel.innerHTML =
      '<div class="vin-disc-circle"><div class="vin-dc-inner">' +
      '<span class="vin-dc-top">CUOTI ZHANGFANG</span>' +
      '<strong>SIDE B</strong>' +
      '<span class="vin-dc-spindle"></span>' +
      '<small>33⅓ RPM · STEREO</small>' +
      '</div></div>';
    bGrid.appendChild(discLabel);

    var bTracks = ctx.el('div', 'vin-b-tracks');
    var w = ctx.weekly || {};
    var tracks = [
      { no: 'B1', name: '本周新增（入册曲目）', time: String(w.added || 0), note: '这一周新收进错题册 ' + (w.added || 0) + ' 道题。' },
      { no: 'B2', name: '本周毕业（已掌握）', time: String(w.graduated || 0), note: '本周有 ' + (w.graduated || 0) + ' 道题从复习节奏里毕业。' },
      { no: 'B3', name: '本周复发（重做又错）', time: String(w.relapsed || 0), note: '本周有 ' + (w.relapsed || 0) + ' 道题做错第二次，复发需要警惕。' },
    ];
    (w.top3 || []).forEach(function (t, i) {
      tracks.push({ no: 'B' + (tracks.length + 1), name: '优先攻克 · ' + t.tag, time: (Number(t.potential) || 0).toFixed(2), note: t.evidence || '' });
    });
    tracks.forEach(function (tr) {
      var row = ctx.el('div', 'vin-track-static');
      row.appendChild(ctx.el('span', 'vin-tno', tr.no));
      row.appendChild(ctx.el('span', 'vin-tname', tr.name));
      row.appendChild(ctx.el('span', 'vin-ttime', tr.time));
      bTracks.appendChild(row);
    });
    bGrid.appendChild(bTracks);
    sideB.appendChild(bGrid);
    root.appendChild(sideB);

    // 错因混音电平
    var cs = head(ctx, 'causes', '错因电平表', '十六格声压刻度 · 两版印刷');
    var cStat = ctx.causeStats();
    var meterBox = ctx.el('div', 'vin-meters');
    cStat.sorted.forEach(function (entry, i) {
      var m = ctx.el('div', 'vin-meter-row');
      m.appendChild(ctx.el('span', 'vin-m-ch', 'TRK ' + pad(i + 1)));
      m.appendChild(ctx.el('span', 'vin-m-name', ctx.causeLabel(entry.cause)));
      var cells = ctx.el('div', 'vin-m-cells');
      var on = Math.round((entry.count / Math.max(1, cStat.max)) * 16);
      for (var k = 0; k < 16; k++) cells.appendChild(ctx.el('i', k < on ? (entry.group === 'unstable' ? 'on spot' : 'on') : ''));
      m.appendChild(cells);
      m.appendChild(ctx.el('span', 'vin-m-val', String(entry.count).padStart(2, '0')));
      meterBox.appendChild(m);
    });
    cs.appendChild(meterBox);
    root.appendChild(cs);

    // 曲目总目（待核 + 最近检索）
    var two = ctx.el('div', 'vin-two');
    var rev = head(ctx, 'review', '待核曲目表', '侧标 SIGN 待签认');
    rev.appendChild(vinStaticRows(ctx, ctx.pending.slice(0, 8), true));
    two.appendChild(rev);

    var rec = head(ctx, 'recent', '全部曲目目录', '');
    rec.querySelector('.v-head').appendChild(countRecentBadge(ctx));
    rec.appendChild(searchBlock(ctx, '检索曲名（知识点 / 错因）'));
    var list = ctx.el('div', 'vin-static-rows');
    list.setAttribute('data-r', 'list');
    rec.appendChild(list);
    var pg = pagerBlock(ctx);
    rec.appendChild(pg);
    two.appendChild(rec);
    root.appendChild(two);

    currentRowFn = function (q, i) { return vinStaticRow(ctx, q, i, false); };
    updateVinInsert(ctx);
  }

  function pad(n) {
    return n < 10 ? '0' + n : String(n);
  }
  function vinStaticRow(ctx, q, i, isReview) {
    var row = ctx.el('div', 'vin-track-static');
    row.appendChild(ctx.el('span', 'vin-tno', isReview ? '待' + (i + 1) : pad(i + 1)));
    row.appendChild(ctx.el('span', 'vin-tname', questionTitle(ctx, q)));
    row.appendChild(ctx.el('span', 'vin-ttime', isReview ? '#' + (q.seqNo || '—') : q.shortId || ''));
    row.appendChild(actionBar(ctx, q, isReview));
    return row;
  }
  function vinStaticRows(ctx, list, isReview) {
    var box = ctx.el('div', 'vin-static-rows');
    list.forEach(function (q, i) {
      box.appendChild(vinStaticRow(ctx, q, i, isReview));
    });
    return box;
  }
  function updateVinInsert(ctx) {
    var box = document.getElementById('vin-insert');
    if (!box) return;
    var item = ctx.weak[sel.vin];
    ctx.clear(box);
    if (!item) {
      box.appendChild(ctx.el('p', null, '选择 A 面曲目后，这里显示录音手记。'));
      return;
    }
    box.appendChild(ctx.el('p', 'vin-ins-kicker', 'CUT ' + pad(sel.vin + 1) + ' · TAKE ' + pad(Math.max(1, item.n || 1)) + ' · ' + (item.subject || '')));
    box.appendChild(ctx.el('h3', 'vin-ins-title', item.tag || '未打标'));
    box.appendChild(ctx.el('p', 'vin-ins-body', item.evidence || '暂无证据文本。'));
    box.appendChild(ctx.el('p', 'vin-ins-meta',
      'F ' + item.F + ' × W ' + item.W + ' × I ' + item.I + ' ｜ 复发率 ' +
      (item.relapseRate !== null && item.relapseRate !== undefined ? ctx.pct(item.relapseRate) : '样本不足')));
    animateNote(box);
  }

  // ================================================================ 4. 枯山水：白砂上的石组

  var ZEN_POS = [
    { left: '42%', top: '14%', w: 250 },
    { left: '8%', top: '8%', w: 190 },
    { left: '75%', top: '40%', w: 195 },
    { left: '12%', top: '62%', w: 190 },
    { left: '46%', top: '72%', w: 195 },
  ];

  function buildZen(root, ctx) {
    var weak = ctx.weak.slice(0, 5);
    sel.zen = Math.min(sel.zen, Math.max(0, weak.length - 1));

    var pot = head(ctx, 'potential', '提分潜力 · 石组', '石不按网格摆 · 点到一块看题签');
    var field = ctx.el('div', 'zen-field');
    // 底纹：极淡的砂纹曲线（内联 SVG）
    field.innerHTML +=
      '<svg class="zen-field-svg" viewBox="0 0 960 480" fill="none" preserveAspectRatio="none" aria-hidden="true">' +
      '<g stroke="#c4bba8" stroke-opacity="0.32" stroke-width="1.2">' +
      '<path d="M0 90 C240 40 480 150 960 80"/><path d="M0 118 C240 68 480 178 960 108"/>' +
      '<path d="M0 360 C260 310 520 410 960 350"/><path d="M0 388 C260 338 520 438 960 378"/>' +
      '<ellipse cx="520" cy="170" rx="180" ry="86"/><ellipse cx="520" cy="170" rx="208" ry="104" opacity="0.5"/>' +
      '</g></svg>';
    var stonesWrap = ctx.el('div', 'zen-stones');
    weak.forEach(function (item, idx) {
      var pos = ZEN_POS[idx] || ZEN_POS[0];
      var st = ctx.el('button', 'zen-stone-item' + (idx === sel.zen ? ' is-current' : '') + ' z-pos-' + idx);
      st.type = 'button';
      st.style.left = pos.left;
      st.style.top = pos.top;
      st.style.width = pos.w + 'px';
      st.setAttribute('data-act', 'zen-select');
      st.setAttribute('data-index', idx);
      st.setAttribute('aria-pressed', idx === sel.zen ? 'true' : 'false');
      st.appendChild(ctx.el('b', 'zen-st-p', (Number(item.potential) || 0).toFixed(2)));
      st.appendChild(ctx.el('span', 'zen-st-name', item.tag || '未打标'));
      var rule = ctx.el('span', 'zen-st-rule');
      rule.style.width = Math.max(18, Math.min(88, (Number(item.potential) || 0) * 15)) + 'px';
      st.appendChild(rule);
      st.appendChild(ctx.el('small', 'zen-st-sub', (item.subject || '') + ' · ' + ctx.pct(item.mastery)));
      stonesWrap.appendChild(st);
    });
    field.appendChild(stonesWrap);
    pot.appendChild(field);
    var note = ctx.el('div', 'zen-stone-note');
    note.id = 'zen-stone-note';
    note.setAttribute('aria-live', 'polite');
    pot.appendChild(note);
    root.appendChild(pot);

    // 留白区块（Silence Gap）：不放任何东西的一段白砂
    root.appendChild(ctx.el('div', 'zen-silence'));

    // 错因与周记：错位 48px，无框，细砂砾底线
    var duo = ctx.el('div', 'zen-duo');
    var cs = head(ctx, 'causes', '错因之苔', '唯有点缀色 · 不喧宾');
    var cStat = ctx.causeStats();
    cStat.sorted.forEach(function (entry) {
      var row = ctx.el('div', 'zen-line-row');
      row.appendChild(ctx.el('span', 'zen-lr-name', ctx.causeLabel(entry.cause)));
      var mline = ctx.el('span', 'zen-lr-moss');
      mline.style.width = Math.max(10, Math.round((entry.count / Math.max(1, cStat.max)) * 100)) + 'px';
      row.appendChild(mline);
      row.appendChild(ctx.el('span', 'zen-lr-n', String(entry.count)));
      cs.appendChild(row);
    });
    duo.appendChild(cs);

    var w = ctx.weekly || {};
    var ws = head(ctx, 'weekly', '本周观想', ctx.weekly && ctx.weekly.week ? ctx.weekly.week : '');
    ws.appendChild(ctx.el('p', 'zen-prose',
      '一周之内，新落 ' + (w.added || 0) + ' 石，搬去 ' + (w.graduated || 0) + ' 石，又有 ' + (w.relapsed || 0) + ' 石生了苔。'));
    (w.top3 || []).forEach(function (item, i) {
      ws.appendChild(ctx.el('p', 'zen-prose-sm', '其' + (i + 1) + '：' + item.tag + '（提分 ' + (Number(item.potential) || 0).toFixed(2) + '）。'));
    });
    duo.appendChild(ws);
    root.appendChild(duo);

    // 疏朗目录（待核 + 最近）
    var lists = ctx.el('div', 'zen-lists');
    var rev = head(ctx, 'review', '待核', '悬而未决的事');
    var revBox = ctx.el('div', 'zen-rows');
    ctx.pending.slice(0, 8).forEach(function (q, i) {
      revBox.appendChild(zenRow(ctx, q, i, true));
    });
    rev.appendChild(revBox);
    lists.appendChild(rev);

    var rec = head(ctx, 'recent', '近录', '');
    rec.querySelector('.v-head').appendChild(countRecentBadge(ctx));
    rec.appendChild(searchBlock(ctx, '检索'));
    var list = ctx.el('div', 'zen-rows');
    list.setAttribute('data-r', 'list');
    rec.appendChild(list);
    var pg = pagerBlock(ctx);
    rec.appendChild(pg);
    lists.appendChild(rec);
    root.appendChild(lists);

    currentRowFn = function (q, i) { return zenRow(ctx, q, i, false); };
    updateZenNote(ctx);
  }

  function zenRow(ctx, q, i, isReview) {
    var row = ctx.el('div', 'zen-row');
    row.appendChild(ctx.el('span', 'zen-row-t', questionTitle(ctx, q)));
    row.appendChild(ctx.el('span', 'zen-row-m', isReview ? '待核' : ctx.causeLabel(q.cause)));
    row.appendChild(ctx.el('span', 'zen-row-d', ctx.fmtDate(q.createdAt).slice(5)));
    row.appendChild(actionBar(ctx, q, isReview));
    return row;
  }
  function updateZenNote(ctx) {
    var n = document.getElementById('zen-stone-note');
    if (!n) return;
    var item = ctx.weak[sel.zen];
    if (!item) {
      n.textContent = '';
      return;
    }
    n.textContent = '题签 · ' + item.tag + '：' + (item.evidence || '') + '（F=' + item.F + '，W=' + item.W + '，I=' + item.I + '）';
    animateNote(n);
  }

  // ================================================================ 5. 新野兽派：12 栏碰撞网格

  function buildBrutal(root, ctx) {
    // 顶部 Marquee 条（静态，不闪不晃）
    var mq = ctx.el('div', 'bru-marquee');
    mq.textContent = '错题账房 ■ CUOTI ZHANGFANG ■ P = F × W × I ■ 数据只在本机 ■ LOCAL FIRST ■ 糖果城的小母牛';
    root.appendChild(mq);

    var bento = ctx.el('div', 'bru-bento');
    var pot = ctx.el('section', 'bru-card bru-pot-main');
    pot.id = 'potential';
    var pHead = ctx.el('div', 'bru-head');
    var ml = ctx.el('span', 'bru-label', 'TOP POTENTIAL');
    pHead.appendChild(ml);
    pHead.appendChild(ctx.el('h2', null, '提分潜力 TOP 5'));
    pHead.appendChild(ctx.el('p', 'v-pot-legend', '提分潜力 P（越高越该先补）'));
    pot.appendChild(pHead);

    var weak = ctx.weak.slice(0, 5);
    if (weak.length) {
      var t0 = weak[0];
      var top1 = ctx.el('div', 'bru-top1');
      var t1Left = ctx.el('div', 'bru-t1-l');
      t1Left.appendChild(ctx.el('div', 'bru-t1-tag', (t0.tag || '') + ' · ' + (t0.subject || '')));
      t1Left.appendChild(ctx.el('div', 'bru-t1-p', (Number(t0.potential) || 0).toFixed(2)));
      top1.appendChild(t1Left);
      var t1Right = ctx.el('div', 'bru-t1-r');
      t1Right.appendChild(ctx.el('p', null, t0.evidence || ''));
      top1.appendChild(t1Right);
      pot.appendChild(top1);

      var grid4 = ctx.el('div', 'bru-subgrid');
      weak.slice(1).forEach(function (item, i) {
        var c = ctx.el('div', 'bru-subcard' + (i === 0 ? ' is-cyan' : ''));
        c.appendChild(ctx.el('span', 'bru-sub-no', '#' + (i + 2)));
        c.appendChild(ctx.el('strong', null, (item.tag || '') + '  ' + (Number(item.potential) || 0).toFixed(2)));
        c.appendChild(ctx.el('small', null, (item.subject || '') + ' · 掌握 ' + ctx.pct(item.mastery) + ' · ' + topCauseLabel(item, ctx.causeLabel)));
        grid4.appendChild(c);
      });
      pot.appendChild(grid4);
    } else {
      pot.appendChild(ctx.el('p', 'v-empty', '暂无薄弱点数据'));
    }
    bento.appendChild(pot);

    // 右侧黑底反色大卡
    var statCard = ctx.el('div', 'bru-card bru-dark-card');
    statCard.appendChild(ctx.el('span', 'bru-label is-pink', 'LIVE LEDGER'));
    statCard.appendChild(ctx.el('div', 'bru-giant', String(ctx.counts.total)));
    statCard.appendChild(ctx.el('p', 'bru-dark-sub', '错题总数 · 数据只在本机'));
    var miniStats = ctx.el('div', 'bru-mini-grid');
    [
      [ctx.counts.reviewing, '复习中'],
      [ctx.counts.mastered, '已掌握'],
      [ctx.counts.needsReview, '待核（需清）'],
    ].forEach(function (p) {
      var cell = ctx.el('div', 'bru-mini');
      cell.appendChild(ctx.el('b', null, String(p[0])));
      cell.appendChild(ctx.el('span', null, p[1]));
      miniStats.appendChild(cell);
    });
    statCard.appendChild(miniStats);
    bento.appendChild(statCard);
    root.appendChild(bento);

    // 7/5 不对称双卡
    var mid = ctx.el('div', 'bru-mid');
    var cs = ctx.el('section', 'bru-card');
    cs.id = 'causes';
    cs.appendChild(ctx.el('span', 'bru-label is-cyan', 'ERROR CHANNELS'));
    cs.appendChild(ctx.el('h2', 'bru-h2', '错因画像'));
    var cStat = ctx.causeStats();
    cStat.sorted.forEach(function (entry) {
      var r = ctx.el('div', 'bru-cause-row');
      r.appendChild(ctx.el('span', 'bru-cr-name', ctx.causeLabel(entry.cause)));
      var track = ctx.el('div', 'bru-cr-track');
      var fill = ctx.el('i', entry.group === 'unstable' ? 'fill-cyan' : 'fill-pink');
      fill.style.width = Math.max(6, (entry.count / Math.max(1, cStat.max)) * 100) + '%';
      track.appendChild(fill);
      r.appendChild(track);
      r.appendChild(ctx.el('span', 'bru-cr-n', String(entry.count)));
      cs.appendChild(r);
    });
    mid.appendChild(cs);

    var w = ctx.weekly || {};
    var ws = ctx.el('section', 'bru-card bru-week');
    ws.id = 'weekly';
    ws.appendChild(ctx.el('span', 'bru-label', 'WEEK REPORT'));
    ws.appendChild(ctx.el('h2', 'bru-h2', '本周硬账'));
    var wnums = ctx.el('div', 'bru-wgrid');
    [[w.added || 0, '本周新增'], [w.graduated || 0, '本周毕业'], [w.relapsed || 0, '本周复发']].forEach(function (pair, idx) {
      var cell = ctx.el('div', 'bru-wcell' + (idx === 1 ? ' lime' : idx === 2 ? ' pink' : ''));
      cell.appendChild(ctx.el('b', null, String(pair[0])));
      cell.appendChild(ctx.el('span', null, pair[1]));
      wnums.appendChild(cell);
    });
    ws.appendChild(wnums);
    (w.top3 || []).forEach(function (item, i) {
      var r = ctx.el('div', 'bru-wline');
      r.appendChild(ctx.el('b', null, '0' + (i + 1)));
      r.appendChild(ctx.el('span', null, item.tag + '（P=' + (Number(item.potential) || 0).toFixed(2) + '）'));
      ws.appendChild(r);
    });
    mid.appendChild(ws);
    root.appendChild(mid);

    // 底部两张重框卡
    var bottom = ctx.el('div', 'bru-bottom');
    var rev = ctx.el('section', 'bru-card');
    rev.id = 'review';
    rev.appendChild(ctx.el('span', 'bru-label is-tang', 'REVIEW QUEUE'));
    rev.appendChild(ctx.el('h2', 'bru-h2', '待核清单'));
    var revBox = ctx.el('div', 'bru-rows');
    ctx.pending.slice(0, 8).forEach(function (q, i) {
      revBox.appendChild(bruRow(ctx, q, i, true));
    });
    rev.appendChild(revBox);
    bottom.appendChild(rev);

    var rec = ctx.el('section', 'bru-card');
    rec.id = 'recent';
    var rhead = ctx.el('div', 'bru-head');
    rhead.appendChild(ctx.el('span', 'bru-label is-cyan', 'INDEX'));
    rhead.appendChild(ctx.el('h2', 'bru-h2', '最近错题'));
    rec.appendChild(rhead);
    rec.appendChild(countRecentBadge(ctx));
    rec.appendChild(searchBlock(ctx, 'SEARCH / 检索'));
    var list = ctx.el('div', 'bru-rows');
    list.setAttribute('data-r', 'list');
    rec.appendChild(list);
    var pg = pagerBlock(ctx, 'bru-pager');
    rec.appendChild(pg);
    bottom.appendChild(rec);
    root.appendChild(bottom);

    currentRowFn = function (q, i) { return bruRow(ctx, q, i, false); };
  }

  function bruRow(ctx, q, i, isReview) {
    var row = ctx.el('div', 'bru-row');
    row.appendChild(ctx.el('span', 'bru-r-badge', q.subject || '—'));
    var m = ctx.el('div', 'bru-r-main');
    m.appendChild(ctx.el('strong', null, questionTitle(ctx, q)));
    m.appendChild(ctx.el('small', null, isReview ? q.reviewReason || '核对' : ctx.causeLabel(q.cause) + ' · ' + ctx.fmtDate(q.createdAt).slice(5)));
    row.appendChild(m);
    row.appendChild(ctx.el('span', 'bru-r-side', isReview ? 'TODO' : q.shortId || ''));
    row.appendChild(actionBar(ctx, q, isReview));
    return row;
  }

  // ================================================================ 6. VHS：可装入磁带仓 + 电平校准台

  function buildVhs(root, ctx) {
    var weak = ctx.weak.slice(0, 5);
    sel.vhs = Math.min(sel.vhs, Math.max(0, weak.length - 1));

    var bin = head(ctx, 'potential', 'TAPE BIN · 提分磁带仓', 'SP MODE · 点一行装入带舱');
    var cols = ctx.el('div', 'vhs-cols');
    ['带号', '片名', '规格', '位置码', 'P'].forEach(function (c) {
      cols.appendChild(ctx.el('span', null, c));
    });
    bin.appendChild(cols);

    var binList = ctx.el('div', 'vhs-tapes');
    if (!weak.length) binList.appendChild(ctx.el('p', 'v-empty', '带仓暂无磁带（样本 ≥ 5 题才入库）。'));
    weak.forEach(function (item, idx) {
      var loaded = idx === sel.vhs;
      var row = ctx.el('button', 'vhs-tape' + (loaded ? ' is-loaded' : ''));
      row.type = 'button';
      row.setAttribute('data-act', 'vhs-load');
      row.setAttribute('data-index', idx);
      row.setAttribute('aria-pressed', loaded ? 'true' : 'false');
      row.appendChild(ctx.el('span', 'vhs-t-code', 'A-' + pad2(idx + 1)));
      row.appendChild(ctx.el('span', 'vhs-t-name', item.tag || '未打标'));
      row.appendChild(ctx.el('span', 'vhs-t-spec', loaded ? '已装入' : 'SP'));
      row.appendChild(ctx.el('span', 'vhs-t-pos', '00:00:' + pad2(Math.min(59, (item.n || 0) * 3))));
      row.appendChild(ctx.el('span', 'vhs-t-p', (Number(item.potential) || 0).toFixed(2)));
      binList.appendChild(row);
    });
    bin.appendChild(binList);

    var paperLabel = ctx.el('div', 'vhs-paper-label');
    paperLabel.id = 'vhs-paper-label';
    paperLabel.setAttribute('aria-live', 'polite');
    bin.appendChild(paperLabel);
    root.appendChild(bin);

    // 校准声道 + OSD 数据窗
    var bench = ctx.el('div', 'vhs-bench');
    var cs = head(ctx, 'causes', 'TRACKING · 磁迹校准台', 'CH-01 起逐声道电平');
    var cStat = ctx.causeStats();
    var chans = ctx.el('div', 'vhs-chans');
    cStat.sorted.forEach(function (entry, i) {
      var ch = ctx.el('div', 'vhs-chan');
      ch.appendChild(ctx.el('span', 'vhs-c-no', 'CH-' + pad(i + 1)));
      ch.appendChild(ctx.el('span', 'vhs-c-name', ctx.causeLabel(entry.cause)));
      var leds = ctx.el('div', 'vhs-leds');
      var on = Math.round((entry.count / Math.max(1, cStat.max)) * 12);
      for (var k = 0; k < 12; k++) {
        leds.appendChild(ctx.el('i', k < on ? (k > 8 ? 'hot' : 'on') : ''));
      }
      ch.appendChild(leds);
      ch.appendChild(ctx.el('span', 'vhs-c-val', pad(entry.count)));
      chans.appendChild(ch);
    });
    cs.appendChild(chans);
    bench.appendChild(cs);

    var w = ctx.weekly || {};
    var ws = head(ctx, 'weekly', 'OSD · 周数据窗', 'TAPE 01');
    var osdBox = ctx.el('div', 'vhs-osd-box');
    [
      ['REC NEW', String(w.added || 0).padStart(2, '0'), ''],
      ['MASTERED', String(w.graduated || 0).padStart(2, '0'), ' is-green'],
      ['REPLAY ERR', String(w.relapsed || 0).padStart(2, '0'), ' is-warn'],
    ].forEach(function (t) {
      var r = ctx.el('div', 'vhs-osd-line' + t[2]);
      r.appendChild(ctx.el('span', null, t[0]));
      r.appendChild(ctx.el('b', null, t[1]));
      osdBox.appendChild(r);
    });
    (w.causeShift || []).slice(0, 3).forEach(function (s) {
      osdBox.appendChild(ctx.el('p', 'vhs-osd-sub', (s.label || ctx.causeLabel(s.cause)) + '  ' + (s.lastWeek || 0) + ' → ' + (s.thisWeek || 0)));
    });
    ws.appendChild(osdBox);
    bench.appendChild(ws);
    root.appendChild(bench);

    // 底部两列带库列表
    var lists = ctx.el('div', 'vhs-lists');
    var rev = head(ctx, 'review', '未校准带 · 待核', 'STILL');
    var revBox = ctx.el('div', 'vhs-rows');
    ctx.pending.slice(0, 8).forEach(function (q, i) {
      revBox.appendChild(vhsRow(ctx, q, i, true));
    });
    rev.appendChild(revBox);
    lists.appendChild(rev);

    var rec = head(ctx, 'recent', '带库目录', '');
    rec.querySelector('.v-head').appendChild(countRecentBadge(ctx));
    rec.appendChild(searchBlock(ctx, '检索片名 / 带号'));
    var list = ctx.el('div', 'vhs-rows');
    list.setAttribute('data-r', 'list');
    rec.appendChild(list);
    var pg = pagerBlock(ctx);
    rec.appendChild(pg);
    lists.appendChild(rec);
    root.appendChild(lists);

    currentRowFn = function (q, i) { return vhsRow(ctx, q, i, false); };
    updateVhsPaper(ctx);
  }

  function pad2(n) {
    return n < 10 ? '0' + n : String(n);
  }
  function vhsRow(ctx, q, i, isReview) {
    var row = ctx.el('div', 'vhs-row');
    row.appendChild(ctx.el('span', 'vhs-r-code', 'B-' + pad2(i + 1)));
    row.appendChild(ctx.el('span', 'vhs-r-name', questionTitle(ctx, q)));
    row.appendChild(ctx.el('span', 'vhs-r-meta', isReview ? (q.reviewReason || '核对').slice(0, 12) : ctx.causeLabel(q.cause)));
    row.appendChild(actionBar(ctx, q, isReview));
    return row;
  }
  function updateVhsPaper(ctx) {
    var p = document.getElementById('vhs-paper-label');
    if (!p) return;
    var item = ctx.weak[sel.vhs];
    ctx.clear(p);
    if (!item) return;
    var top = ctx.el('div', 'vhs-pl-top');
    top.appendChild(ctx.el('span', 'vhs-pl-code', 'TAPE A-' + pad2(sel.vhs + 1) + ' · SP · LOADED'));
    top.appendChild(ctx.el('span', 'vhs-pl-stamp', '已装入'));
    p.appendChild(top);
    p.appendChild(ctx.el('h3', 'vhs-pl-title', item.tag || '未打标'));
    p.appendChild(ctx.el('p', 'vhs-pl-body', item.evidence || ''));
    animateNote(p);
  }

  // ================================================================ 7. 维多利亚植物：逐行展开图版长卷

  function buildBotanical(root, ctx) {
    if (!botOpen) botOpen = { 0: true };
    var weak = ctx.weak.slice(0, 5);

    var pot = head(ctx, 'potential', '提分图版索引', 'Index · 逐行展开观察记录');
    pot.innerHTML += sprigHTML();
    var list = ctx.el('div', 'bot-plates');
    weak.forEach(function (item, idx) {
      var open = !!botOpen[idx];
      var entry = ctx.el('div', 'bot-plate-entry' + (open ? ' is-open' : ''));
      var btn = ctx.el('button', 'bot-plate-btn');
      btn.type = 'button';
      btn.setAttribute('data-act', 'bot-toggle');
      btn.setAttribute('data-index', idx);
      btn.setAttribute('aria-expanded', open ? 'true' : 'false');
      btn.setAttribute('aria-controls', 'bot-body-' + idx);
      btn.appendChild(ctx.el('span', 'bot-pl-no', 'Pl. ' + ROMAN[idx]));
      var titleWrap = ctx.el('span', 'bot-pl-titles');
      titleWrap.appendChild(ctx.el('strong', null, item.tag || '未打标'));
      titleWrap.appendChild(ctx.el('small', null, (item.subject || '') + ' · 样本 ' + (item.n || 0) + ' 题'));
      btn.appendChild(titleWrap);
      btn.appendChild(ctx.el('span', 'bot-pl-val', (Number(item.potential) || 0).toFixed(2)));
      btn.appendChild(ctx.el('span', 'bot-pl-toggle', open ? '收起 −' : '展开 ＋'));
      entry.appendChild(btn);

      var body = ctx.el('div', 'bot-plate-body');
      body.id = 'bot-body-' + idx;
      body.hidden = !open;
      body.appendChild(ctx.el('p', 'bot-pl-evi', item.evidence || '暂无观察记录。'));
      var meta = ctx.el('p', 'bot-pl-meta',
        '分量 F ' + item.F + ' ｜ 权重 W ' + item.W + ' ｜ 可改 I ' + item.I + ' ｜ 掌握 ' + ctx.pct(item.mastery) + ' ｜ 复发率 ' +
        (item.relapseRate !== null && item.relapseRate !== undefined ? ctx.pct(item.relapseRate) : '样本不足'));
      body.appendChild(meta);
      entry.appendChild(body);
      list.appendChild(entry);
    });
    if (!weak.length) list.appendChild(ctx.el('p', 'v-empty', '暂无样本 ≥ 5 题的薄弱点。'));
    pot.appendChild(list);
    root.appendChild(pot);

    root.insertAdjacentHTML('beforeend', sprigHTML());

    // 图鉴说明栏：淡绿底 Green Wash 区块 + 衬线长文
    var mono = ctx.el('div', 'bot-mono');
    var cs = head(ctx, 'causes', '错因图说', '观察与命名');
    var cStat = ctx.causeStats();
    var ul = ctx.el('ul', 'bot-leader-list');
    cStat.sorted.forEach(function (entry) {
      var li = ctx.el('li', null);
      li.appendChild(ctx.el('span', 'bl-name', ctx.causeLabel(entry.cause)));
      li.appendChild(ctx.el('span', 'bl-dots'));
      li.appendChild(ctx.el('b', 'bl-n', String(entry.count) + ' 题'));
      ul.appendChild(li);
    });
    cs.appendChild(ul);
    cs.appendChild(ctx.el('p', 'bot-caption',
      '其中「不会」' + cStat.groupCount.not_know + ' 题宜补概念与方法，「不稳」' + cStat.groupCount.unstable + ' 题宜练审题与演算。'));
    mono.appendChild(cs);

    var w = ctx.weekly || {};
    var ws = head(ctx, 'weekly', '本周笔记', ctx.weekly && ctx.weekly.week ? ctx.weekly.week : '');
    ws.appendChild(ctx.el('p', 'bot-prose',
      '本周录得新题 ' + (w.added || 0) + ' 道，毕业 ' + (w.graduated || 0) + ' 道，复发 ' + (w.relapsed || 0) + ' 道。目录中三处最值得先看：'));
    var wlist = ctx.el('ul', 'bot-top-list');
    (w.top3 || []).forEach(function (t, i) {
      wlist.appendChild(ctx.el('li', null, 'Tab. ' + ROMAN[i] + ' · ' + t.tag + ' —— ' + (Number(t.potential) || 0).toFixed(2)));
    });
    ws.appendChild(wlist);
    mono.appendChild(ws);
    root.appendChild(mono);

    root.insertAdjacentHTML('beforeend', sprigHTML());

    var bottom = ctx.el('div', 'bot-bottom');
    var rev = head(ctx, 'review', '待考标本 · 待核', '未经核实不定名');
    var revBox = ctx.el('div', 'bot-rows');
    ctx.pending.slice(0, 8).forEach(function (q, i) {
      revBox.appendChild(botRow(ctx, q, i, true));
    });
    rev.appendChild(revBox);
    bottom.appendChild(rev);

    var rec = head(ctx, 'recent', '错题索引', '');
    rec.querySelector('.v-head').appendChild(countRecentBadge(ctx));
    rec.appendChild(searchBlock(ctx, '检索标本名'));
    var rlist = ctx.el('div', 'bot-rows');
    rlist.setAttribute('data-r', 'list');
    rec.appendChild(rlist);
    rec.appendChild(pagerBlock(ctx));
    bottom.appendChild(rec);
    root.appendChild(bottom);

    currentRowFn = function (q, i) { return botRow(ctx, q, i, false); };
  }

  function botRow(ctx, q, i, isReview) {
    var row = ctx.el('div', 'bot-row');
    row.appendChild(ctx.el('span', 'bot-r-no', ROMAN[i] || String(i + 1)));
    var main = ctx.el('span', 'bot-r-main');
    main.appendChild(ctx.el('strong', null, questionTitle(ctx, q)));
    main.appendChild(ctx.el('small', null, isReview ? q.reviewReason || '待核' : ctx.causeLabel(q.cause)));
    row.appendChild(main);
    row.appendChild(ctx.el('span', 'bot-r-date', ctx.fmtDate(q.createdAt)));
    row.appendChild(actionBar(ctx, q, isReview));
    return row;
  }

  // ---------------------------------------------------------------- 交互动作（局部更新，绝不移动焦点）

  function handleClick(btn, ctx) {
    var act = btn.getAttribute('data-act');
    var index = Number(btn.getAttribute('data-index') || 0);

    if (act === 'arc-select') {
      sel.arc = index;
      setPressedGroup(btn, '.arc-plate', 'arc-select');
      updateArcPotNote(ctx);
      return true;
    }
    if (act === 'cya-select') {
      sel.cya = index;
      setPressedGroup(btn, '.cya-reg-row', 'cya-select');
      updateCyaObs(ctx);
      return true;
    }
    if (act === 'vin-select') {
      sel.vin = index;
      setPressedGroup(btn, '.vin-track-row', 'vin-select');
      updateVinInsert(ctx);
      return true;
    }
    if (act === 'zen-select') {
      sel.zen = index;
      setPressedGroup(btn, '.zen-stone-item', 'zen-select');
      updateZenNote(ctx);
      return true;
    }
    if (act === 'vhs-load') {
      sel.vhs = index;
      setPressedGroup(btn, '.vhs-tape', 'vhs-load', true);
      updateVhsPaper(ctx);
      return true;
    }
    if (act === 'bot-toggle') {
      var open = btn.getAttribute('aria-expanded') === 'true';
      btn.setAttribute('aria-expanded', open ? 'false' : 'true');
      var entry = btn.closest('.bot-plate-entry');
      if (entry) entry.classList.toggle('is-open', !open);
      var body = document.getElementById(btn.getAttribute('aria-controls'));
      if (body) {
        body.hidden = open;
        if (!open) animateNote(body);
      }
      if (botOpen) botOpen[index] = !open;
      var tg = btn.querySelector('.bot-pl-toggle');
      if (tg) tg.textContent = open ? '展开 ＋' : '收起 −';
      return true;
    }
    return false;
  }

  function setPressedGroup(clicked, selector, action, alsoLoadedText) {
    void action;
    var root = document.getElementById('theme-body');
    root.querySelectorAll(selector).forEach(function (b) {
      var on = b.getAttribute('data-index') === clicked.getAttribute('data-index');
      b.classList.toggle('is-selected', on);
      b.classList.toggle('is-current', on);
      if (alsoLoadedText) {
        b.classList.toggle('is-loaded', on);
        var spec = b.querySelector('.vhs-t-spec');
        if (spec) spec.textContent = on ? '已装入' : 'SP';
      }
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
  }

  // 特殊：蓝晒当前行需要 ▾ 标记同步
  function syncCyaMarker(ctx) {
    var root = document.getElementById('theme-body');
    root.querySelectorAll('.cya-reg-row').forEach(function (row, idx) {
      var no = row.querySelector('.cya-reg-no');
      if (no) no.textContent = (row.getAttribute('aria-pressed') === 'true' ? '▸ ' : '') + 'Pl. ' + ROMAN[idx];
    });
  }

  var BUILDERS = {
    arcana: buildArcana,
    cyanotype: buildCyanotype,
    vinyl: buildVinyl,
    zen: buildZen,
    brutal: buildBrutal,
    vhs: buildVhs,
    botanical: buildBotanical,
  };

  window.ZF_VIEWS = {
    render: function (name, root, ctx) {
      currentRowFn = null;
      var fn = BUILDERS[name] || BUILDERS.arcana;
      fn(root, ctx);
      refreshRecent(ctx);
    },
    refreshRecent: refreshRecent,
    handleClick: function (btn, ctx) {
      var ok = handleClick(btn, ctx);
      if (ok && btn.getAttribute('data-act') === 'cya-select') syncCyaMarker(ctx);
      return ok;
    },
  };
})();
