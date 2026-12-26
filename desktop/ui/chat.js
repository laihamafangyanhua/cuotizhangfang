/* 错题账房 · 分析助手（默认右侧停靠分栏 / 可单独拎出成浮窗 / 可收起）
 * 布局参照「数据账房 / 豆包」经过验证的右侧对话栏：打开页面就是左看板 + 右对话栏并排。
 * 与「AI 量化解读」的区别：那边是一键出四段报告，这边是带着账本量化快照随时追问。
 * 铁律：数字都是后端算好的，这里只负责把文字安全地画出来；模型文本一律 textContent / DOM 构建，绝不拼 innerHTML。
 * 形态记忆在 localStorage：zf.chat.mode / zf.chat.width / zf.chat.float
 */
(function () {
  'use strict';

  // 与 chat.css 的 @media (max-width: 1199px) 对齐：≥1200px 才左右并排，更窄时对话栏排到看板下方
  var SIDE_BY_SIDE_MIN = 1200;

  var $ = function (s, root) { return (root || document).querySelector(s); };
  var SUGGESTIONS = [
    '现在最该先攻哪几个知识点？',
    '我的错因主要是「不会」还是「不稳」？',
    '哪些题还需要我人工核对？',
    '这周账本有什么变化？',
    '哪类题目最容易短期提分？',
    '帮我定一个接下来 7 天的复习安排',
  ];

  var state = {
    mounted: null,
    messages: [],
    history: [],
    streaming: false,
    abort: null,
    model: '',
    models: [],
    cfg: null,
    uid: 0,
    draft: '',
    mode: 'docked', // 'docked' 停靠右侧（默认） | 'float' 独立浮窗 | 'hidden' 收起
    width: 400,
    float: null,    // { top, left, w, h }
    showContext: false,
    contextText: '',
    contextLoading: false,
    lastPaint: 0,
  };

  function apiFetch(path, body) {
    var opts = { method: body === undefined ? 'GET' : 'POST', headers: { 'X-Zhangfang-Client': '1' } };
    if (body !== undefined) {
      opts.headers['Content-Type'] = 'application/json';
      opts.body = JSON.stringify(body);
    }
    return fetch(path, opts)
      .then(function (r) {
        return r.json().catch(function () { return { ok: false, error: '接口返回非 JSON（HTTP ' + r.status + '）' }; })
          .then(function (b) { return { status: r.status, httpOk: r.ok, body: b }; });
      })
      .catch(function (err) {
        return { status: 0, httpOk: false, body: { ok: false, error: '本地服务连接失败：' + (err.message || err) } };
      });
  }

  function toast(msg) {
    if (window.ZF_APP && window.ZF_APP.toast) window.ZF_APP.toast(msg);
  }

  function isDemo() {
    return !!(window.ZF_APP && window.ZF_APP.isDemo && window.ZF_APP.isDemo());
  }

  function demoData() {
    return window.ZF_APP && window.ZF_APP.getData ? window.ZF_APP.getData() : null;
  }

  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined && text !== null) n.textContent = String(text);
    return n;
  }

  // ------------------------------------------------------------ 形态与尺寸记忆

  function loadPrefs() {
    try {
      // 默认停靠右侧（和「数据账房」一致，打开即并排）；只有用户自己收起、或之前拎成浮窗时才恢复原形态
      var saved = localStorage.getItem('zf.chat.mode');
      state.mode = (saved === 'docked' || saved === 'float' || saved === 'hidden') ? saved : 'docked';
      var w = parseInt(localStorage.getItem('zf.chat.width'), 10);
      if (w >= 320 && w <= 760) state.width = w;
      var f = JSON.parse(localStorage.getItem('zf.chat.float') || 'null');
      if (f && Number.isFinite(f.w) && Number.isFinite(f.h) && Number.isFinite(f.left) && Number.isFinite(f.top)) {
        state.float = f;
      }
    } catch {}
  }

  function savePrefs() {
    try {
      localStorage.setItem('zf.chat.mode', state.mode);
      localStorage.setItem('zf.chat.width', String(state.width));
      if (state.float) localStorage.setItem('zf.chat.float', JSON.stringify(state.float));
    } catch {}
  }

  /** 当前是否「看板 + 对话栏」左右并排（窄屏时 CSS 会把对话栏排到看板下方） */
  function isSideBySide() {
    return state.mode === 'docked' && window.innerWidth >= SIDE_BY_SIDE_MIN;
  }

  function defaultFloatPos() {
    var w = Math.min(440, Math.max(320, window.innerWidth - 48));
    var h = Math.min(620, Math.max(340, window.innerHeight - 96));
    state.float = {
      w: w,
      h: h,
      left: Math.max(16, window.innerWidth - w - 24),
      top: Math.max(16, Math.min(72, window.innerHeight - h - 16)),
    };
  }

  function applyFloatVars() {
    var root = document.getElementById('chat-panel');
    if (!root || !state.float) return;
    root.style.setProperty('--chat-float-top', state.float.top + 'px');
    root.style.setProperty('--chat-float-left', state.float.left + 'px');
    root.style.setProperty('--chat-float-w', state.float.w + 'px');
    root.style.setProperty('--chat-float-h', state.float.h + 'px');
  }

  /** 把当前形态同步到 DOM（main 两列 / 面板浮窗 / FAB 显隐） */
  function applyMode() {
    var main = document.getElementById('top');
    var root = document.getElementById('chat-panel');
    var fab = document.getElementById('chat-fab');
    var open = state.mode !== 'hidden';
    if (main) {
      main.classList.toggle('has-chat', open);
      main.classList.toggle('docked', state.mode === 'docked');
      main.style.setProperty('--chat-w', state.width + 'px');
    }
    document.documentElement.style.setProperty('--chat-w', state.width + 'px');
    document.body.classList.toggle('has-docked-chat', isSideBySide());
    if (root) {
      root.hidden = !open;
      root.classList.toggle('is-float', state.mode === 'float');
    }
    // 圆钮永久固定右下角（音乐卡永久在左下角，互不干扰）
    if (fab) fab.hidden = open;
    ['btn-open-chat', 'bar-btn-chat'].forEach(function (id) {
      var btn = document.getElementById(id);
      if (btn) btn.setAttribute('aria-pressed', open ? 'true' : 'false');
    });
    var topBtn = document.getElementById('btn-open-chat');
    if (topBtn) {
      topBtn.title = open
        ? '收起分析助手（快捷键 C；想单独拎出来可点头部的 ⤢）'
        : '打开分析助手，带着算好的账本数据随时追问（快捷键 C）';
    }
    if (state.mode === 'float') {
      if (!state.float) defaultFloatPos();
      applyFloatVars();
    }
  }

  // ------------------------------------------------------------ 安全 Markdown（纯 DOM）

  function appendInline(parent, text) {
    var s = String(text == null ? '' : text);
    var re = /(\*\*[^*]+\*\*|\*[^*]+\*|`[^`]+`)/g;
    var last = 0;
    var m;
    while ((m = re.exec(s))) {
      if (m.index > last) parent.appendChild(document.createTextNode(s.slice(last, m.index)));
      var tok = m[0];
      if (tok[0] === '`') parent.appendChild(el('code', null, tok.slice(1, -1)));
      else if (tok.slice(0, 2) === '**') parent.appendChild(el('strong', null, tok.slice(2, -2)));
      else parent.appendChild(el('em', null, tok.slice(1, -1)));
      last = m.index + tok.length;
    }
    if (last < s.length) parent.appendChild(document.createTextNode(s.slice(last)));
  }

  function renderMd(container, text) {
    container.textContent = '';
    var lines = String(text || '').split(/\r?\n/);
    var list = null;
    var listType = '';
    lines.forEach(function (raw) {
      var line = raw.trim();
      if (!line) { list = null; listType = ''; return; }
      if (/^(-{3,}|\*{3,}|_{3,})$/.test(line)) {
        list = null; listType = '';
        container.appendChild(el('hr'));
        return;
      }
      var h = line.match(/^#{2,4}\s+(.+)$/);
      if (h) {
        list = null; listType = '';
        var heading = el('h4');
        appendInline(heading, h[1]);
        container.appendChild(heading);
        return;
      }
      var q = line.match(/^>\s?(.+)$/);
      if (q) {
        list = null; listType = '';
        var bq = el('blockquote');
        appendInline(bq, q[1]);
        container.appendChild(bq);
        return;
      }
      var ul = line.match(/^[-*•]\s+(.+)$/);
      var ol = line.match(/^\d+[.、)]\s+(.+)$/);
      if (ul || ol) {
        var tag = ul ? 'ul' : 'ol';
        if (!list || listType !== tag) { list = el(tag); listType = tag; container.appendChild(list); }
        var li = el('li');
        appendInline(li, (ul || ol)[1]);
        list.appendChild(li);
        return;
      }
      list = null; listType = '';
      var p = el('p');
      appendInline(p, line);
      container.appendChild(p);
    });
  }

  // ------------------------------------------------------------ 渲染

  function bubbleNode(m) {
    var wrap = el('div', 'chat-msg ' + (m.role === 'user' ? 'from-user' : 'from-assistant'));
    wrap.id = 'chat-msg-' + m.id;
    if (m.role === 'user') {
      var ub = el('div', 'chat-bubble');
      renderMd(ub, m.content);
      wrap.appendChild(ub);
      return wrap;
    }
    var avatar = el('div', 'chat-avatar');
    var img = document.createElement('img');
    img.src = 'assets/logo.jpg';
    img.alt = '';
    img.width = 28;
    img.height = 28;
    avatar.appendChild(img);
    wrap.appendChild(avatar);

    var body = el('div', 'chat-msg-body');
    if (m.reasoning) {
      var det = el('details', 'chat-think');
      if (m.pending) det.open = true;
      det.appendChild(el('summary', null, m.pending ? '思考过程…' : '思考过程'));
      det.appendChild(el('div', 'chat-think-body', m.reasoning));
      body.appendChild(det);
    }
    var bubble = el('div', 'chat-bubble' + (m.error ? ' is-error' : ''));
    if (m.error) bubble.textContent = m.error;
    else renderMd(bubble, m.content);
    if (m.pending && !m.error) bubble.appendChild(el('span', 'chat-caret'));
    body.appendChild(bubble);

    if (m.needsSettings) {
      var act = el('div', 'chat-msg-act');
      var go = el('button', 'chat-linkbtn', '去设置填 Key');
      go.type = 'button';
      go.addEventListener('click', function () {
        // 设置页是覆盖层，对话栏留在右侧原位，配好回来还在（关设置页时 ZF_CHAT.refresh 会刷新引导卡）
        var btn = document.getElementById('btn-open-settings');
        if (btn) btn.click();
      });
      act.appendChild(go);
      body.appendChild(act);
    }
    if (!m.pending && !m.error && m.usage && m.usage.total_tokens != null) {
      body.appendChild(el('div', 'chat-msg-foot', m.usage.total_tokens + ' tokens'));
    }
    wrap.appendChild(body);
    return wrap;
  }

  function render() {
    var root = state.mounted;
    if (!root) return;
    var wasFocused = !!$('#chat-text', root) && document.activeElement === $('#chat-text', root);
    if ($('#chat-text', root) && $('#chat-text', root).value) state.draft = $('#chat-text', root).value;

    applyMode();
    root.textContent = '';
    // 没配好模型时显示中性引导卡（不报红），输入框与快捷问题一并禁用
    var unconfigured = !!(state.cfg && !state.cfg.configured);

    var head = el('div', 'chat-head');
    var logo = document.createElement('img');
    logo.className = 'chat-head-logo';
    logo.src = 'assets/logo.jpg';
    logo.alt = '';
    logo.width = 26;
    logo.height = 26;
    head.appendChild(logo);
    head.appendChild(el('div', 'chat-head-title', '分析助手'));
    head.appendChild(
      el(
        'div',
        'chat-head-scope',
        isDemo() ? '演示数据 · 试算模式' : unconfigured ? '未配置模型 · 配好后可用' : '已接入量化账本'
      )
    );

    var floatBtn = el('button', 'chat-icon-btn', state.mode === 'float' ? '⤡' : '⤢');
    floatBtn.type = 'button';
    floatBtn.title = state.mode === 'float' ? '贴回右侧分栏' : '单独拎出来（可拖动、调大小）';
    floatBtn.setAttribute('aria-label', floatBtn.title);
    floatBtn.addEventListener('click', function () {
      setMode(state.mode === 'float' ? 'docked' : 'float');
    });
    head.appendChild(floatBtn);

    var clearBtn = el('button', 'chat-icon-btn', '⌫');
    clearBtn.type = 'button';
    clearBtn.title = '清空对话';
    clearBtn.setAttribute('aria-label', '清空对话');
    clearBtn.addEventListener('click', function () {
      if (state.streaming) return;
      state.messages = [];
      state.history = [];
      render();
    });
    head.appendChild(clearBtn);

    var closeBtn = el('button', 'chat-icon-btn', '×');
    closeBtn.type = 'button';
    closeBtn.title = '收起对话（快捷键 C）';
    closeBtn.setAttribute('aria-label', '收起对话');
    closeBtn.addEventListener('click', function () { close(); });
    head.appendChild(closeBtn);
    root.appendChild(head);

    var tools = el('div', 'chat-tools');
    var modelLabel = el('label', 'chat-tool');
    modelLabel.appendChild(el('span', null, '模型'));
    var sel = el('select');
    sel.id = 'chat-model';
    var opts = state.models.length ? state.models : (state.cfg && state.cfg.model ? [state.cfg.model] : []);
    if (!opts.length) opts = ['未配置'];
    opts.forEach(function (m) {
      var o = el('option', null, m.length > 28 ? m.slice(0, 26) + '…' : m);
      o.value = m;
      if (m === state.model) o.selected = true;
      sel.appendChild(o);
    });
    sel.addEventListener('change', function () { state.model = sel.value; });
    modelLabel.appendChild(sel);
    tools.appendChild(modelLabel);

    var ctxBtn = el('button', 'chat-tool-btn', state.showContext ? '收起数据' : '查看模型读到的数据');
    ctxBtn.type = 'button';
    ctxBtn.setAttribute('aria-expanded', state.showContext ? 'true' : 'false');
    ctxBtn.addEventListener('click', toggleContext);
    tools.appendChild(ctxBtn);
    root.appendChild(tools);

    if (state.showContext) {
      var wrap = el('div', 'chat-ctx-wrap');
      wrap.appendChild(el('div', 'chat-ctx-note', '下面是本轮对话后端实际发给模型的量化数据（不含任何密钥）：'));
      var pre = el('pre', 'chat-ctx-pre', state.contextLoading ? '正在读取…' : (state.contextText || '暂无数据'));
      wrap.appendChild(pre);
      root.appendChild(wrap);
    }

    var scroll = el('div', 'chat-scroll');
    scroll.id = 'chat-scroll';
    if (!state.messages.length) {
      var empty = el('div', 'chat-empty' + (unconfigured ? ' is-guide' : ''));
      var elogo = document.createElement('img');
      elogo.className = 'chat-empty-logo';
      elogo.src = 'assets/logo.jpg';
      elogo.alt = '';
      elogo.width = 68;
      elogo.height = 68;
      empty.appendChild(elogo);
      if (unconfigured) {
        empty.appendChild(el('div', 'chat-empty-title', '配好 Key 后，我可以帮你解读账本'));
        empty.appendChild(
          el(
            'p',
            'chat-empty-sub',
            '我拿到的是程序已经算好的 P/F/W/I、掌握度、复发率、错因和周报，负责解释、对比、给动作；不会自己算数，也不会编。现在还没配置模型，配好后就能提问。'
          )
        );
        var goSet = el('button', 'chat-guide-btn', '去设置配置 Key');
        goSet.type = 'button';
        goSet.addEventListener('click', function () {
          var sb = document.getElementById('btn-open-settings');
          if (sb) sb.click();
        });
        empty.appendChild(goSet);
        empty.appendChild(el('p', 'chat-guide-note', '配置完成后可以问：'));
      } else {
        empty.appendChild(el('div', 'chat-empty-title', '问我你的错题账本'));
        empty.appendChild(el('p', 'chat-empty-sub', '我拿到的是程序已经算好的 P/F/W/I、掌握度、复发率、错因和周报，负责解释、对比、给动作；不会自己算数，也不会编。'));
      }
      var sug = el('div', 'chat-suggest');
      SUGGESTIONS.forEach(function (s) {
        var b = el('button', 'chat-suggest-btn', s);
        b.type = 'button';
        if (unconfigured) {
          b.disabled = true;
          b.title = '配置好 API Key 后可用';
        } else {
          b.addEventListener('click', function () { send(s); });
        }
        sug.appendChild(b);
      });
      empty.appendChild(sug);
      scroll.appendChild(empty);
    } else {
      state.messages.forEach(function (m) { scroll.appendChild(bubbleNode(m)); });
    }
    root.appendChild(scroll);

    var form = el('form', 'chat-form');
    form.id = 'chat-form';
    var ta = el('textarea', 'chat-text');
    ta.id = 'chat-text';
    ta.rows = 1;
    ta.placeholder = unconfigured
      ? '先在设置里配好 API Key，再回来提问'
      : state.streaming
        ? '等它说完…'
        : '追问一个知识点、一类错因或某道题…';
    ta.disabled = state.streaming || unconfigured;
    ta.addEventListener('input', function () {
      state.draft = ta.value;
      ta.style.height = 'auto';
      ta.style.height = Math.min(ta.scrollHeight, 150) + 'px';
    });
    ta.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
        e.preventDefault();
        form.requestSubmit();
      }
    });
    form.appendChild(ta);
    var sendBtn = el('button', 'chat-send', '↑');
    sendBtn.type = 'submit';
    sendBtn.title = '发送';
    sendBtn.setAttribute('aria-label', '发送');
    sendBtn.disabled = state.streaming || unconfigured;
    form.appendChild(sendBtn);
    if (state.streaming) {
      var stopBtn = el('button', 'chat-stop-btn', '停止');
      stopBtn.type = 'button';
      stopBtn.addEventListener('click', function () { if (state.abort) state.abort.abort(); });
      form.appendChild(stopBtn);
    }
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      if (unconfigured) {
        toast('先在设置里填好 API Key，再来提问');
        return;
      }
      var text = ta.value.trim();
      if (!text) return;
      ta.value = '';
      state.draft = '';
      ta.style.height = 'auto';
      send(text);
    });
    root.appendChild(form);

    // 停靠调宽手柄 + 浮窗缩放角
    root.appendChild(el('div', 'chat-resizer'));
    root.appendChild(el('div', 'chat-resize-corner'));
    bindDrag(root, head);

    if (state.draft && !state.streaming && ta) {
      ta.value = state.draft;
      if (wasFocused) { ta.focus(); ta.setSelectionRange(state.draft.length, state.draft.length); }
    }
    scrollBottom();
  }

  // ------------------------------------------------------------ 拖拽：调宽 / 调大小 / 移动

  function dragOn(handle, onMove, onDone, activeClass) {
    if (!handle) return;
    handle.addEventListener('pointerdown', function (e) {
      if (e.button !== undefined && e.button !== 0) return;
      e.preventDefault();
      var sx = e.clientX, sy = e.clientY;
      if (activeClass) handle.classList.add(activeClass);
      function move(ev) { onMove(ev.clientX - sx, ev.clientY - sy); }
      function up() {
        handle.classList.remove(activeClass);
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
        window.removeEventListener('pointercancel', up);
        if (onDone) onDone();
      }
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', up);
      window.addEventListener('pointercancel', up);
    });
  }

  function bindDrag(root, head) {
    // 停靠态：拖左缘分隔条调宽度
    var resizer = $('.chat-resizer', root);
    if (resizer && state.mode === 'docked') {
      var sw = state.width;
      dragOn(resizer, function (dx) {
        var w = Math.max(320, Math.min(760, window.innerWidth - 320, Math.round(sw - dx)));
        state.width = w;
        var main = document.getElementById('top');
        if (main) main.style.setProperty('--chat-w', w + 'px');
        document.documentElement.style.setProperty('--chat-w', w + 'px');
      }, savePrefs, 'is-dragging');
    }
    if (state.mode !== 'float') return;

    // 浮窗态：拖右下角调宽高
    var corner = $('.chat-resize-corner', root);
    if (corner) {
      var cw = state.float.w, ch = state.float.h;
      dragOn(corner, function (dx, dy) {
        state.float.w = Math.round(Math.max(320, Math.min(window.innerWidth - state.float.left - 8, cw + dx)));
        state.float.h = Math.round(Math.max(320, Math.min(window.innerHeight - state.float.top - 8, ch + dy)));
        applyFloatVars();
      }, savePrefs);
    }
    // 浮窗态：拖标题栏移动位置（避开按钮）
    if (head) {
      var fl = state.float.left, ft = state.float.top;
      dragOn(head, function (dx, dy) {
        if (head.dataset.dragIgnore === '1') return;
        state.float.left = Math.round(Math.max(8, Math.min(window.innerWidth - state.float.w - 8, fl + dx)));
        state.float.top = Math.round(Math.max(8, Math.min(window.innerHeight - 64, ft + dy)));
        applyFloatVars();
      }, savePrefs, 'is-dragging');
      // 标题栏上的按钮/下拉不触发拖动
      head.addEventListener('pointerdown', function (e) {
        if (e.target.closest('button, select, input')) head.dataset.dragIgnore = '1';
        else delete head.dataset.dragIgnore;
      }, true);
    }
  }

  function scrollBottom() {
    var s = $('#chat-scroll', state.mounted);
    if (!s) return;
    // 空态（引导卡 + 快捷问题）回到顶部，别把 logo 和标题顶出可视区；有消息才追到底部
    if (!state.messages.length) { s.scrollTop = 0; return; }
    s.scrollTop = s.scrollHeight;
  }

  function patchStreaming(m) {
    var node = document.getElementById('chat-msg-' + m.id);
    if (!node) { render(); return; }
    var body = $('.chat-msg-body', node);
    if (!body) return;
    body.textContent = '';
    if (m.reasoning) {
      var det = el('details', 'chat-think');
      det.open = true;
      det.appendChild(el('summary', null, '思考过程…'));
      det.appendChild(el('div', 'chat-think-body', m.reasoning));
      body.appendChild(det);
    }
    var bubble = el('div', 'chat-bubble' + (m.error ? ' is-error' : ''));
    if (m.error) bubble.textContent = m.error;
    else renderMd(bubble, m.content);
    bubble.appendChild(el('span', 'chat-caret'));
    body.appendChild(bubble);
    scrollBottom();
  }

  // ------------------------------------------------------------ 数据快照查看

  function toggleContext() {
    state.showContext = !state.showContext;
    render();
    if (state.showContext && !state.contextText) {
      state.contextLoading = true;
      render();
      var payload = isDemo() ? { useDemo: true, demoData: demoData() } : {};
      apiFetch('/api/chat-context', payload).then(function (r) {
        state.contextLoading = false;
        var b = r.body || {};
        // 没有账本时后端返回 {ok:true, empty:true, summary:null, text:'', reason}，按空态文案展示，不当成报错
        state.contextText = b.text || b.reason || b.error || '暂无账本数据';
        if (state.showContext) render();
      });
    }
  }

  // ------------------------------------------------------------ 发送与流式读取

  async function refreshConfig() {
    var r = await apiFetch('/api/settings');
    if (r.httpOk && r.body && r.body.settings) {
      var s = r.body.settings;
      state.cfg = {
        configured: !!(s.llmKey && s.llmKey.configured) || s.llm.provider === 'ollama',
        model: s.llm.model || '',
        provider: s.llm.provider || '',
      };
      if (!state.model || (state.cfg.model && state.models.indexOf(state.model) < 0)) state.model = state.cfg.model;
    }
    var mr = await apiFetch('/api/llm/models', {});
    if (mr.body && Array.isArray(mr.body.models) && mr.body.models.length) {
      state.models = mr.body.models;
      if (state.models.indexOf(state.model) < 0) state.model = state.models[0];
    }
  }

  async function send(text) {
    if (state.streaming) return;
    state.streaming = true; // 同步置位，堵住 await 前的双击窗口
    try { await refreshConfig(); } catch { state.streaming = false; toast('读配置失败，请重试'); return; }

    if (state.cfg && !state.cfg.configured) {
      state.streaming = false;
      state.messages.push({ id: ++state.uid, role: 'user', content: text });
      state.messages.push({
        id: ++state.uid,
        role: 'assistant',
        needsSettings: true,
        content: '这句话要接上大模型才能回答，现在还没配置模型。\n\n我拿到的是程序算好的账本数据（P/F/W/I、掌握度、复发率、错因、周报），只负责解释和给动作，不会自己算数、不会编。\n\n在设置里配好 API Key（或本地 Ollama）就能聊。',
      });
      render();
      return;
    }

    var userMsg = { id: ++state.uid, role: 'user', content: text };
    var aiMsg = { id: ++state.uid, role: 'assistant', content: '', reasoning: '', pending: true };
    state.messages.push(userMsg, aiMsg);
    render();

    state.abort = new AbortController();
    var payload = {
      message: text,
      history: state.history.slice(-12),
      model: state.model || undefined,
    };
    if (isDemo()) { payload.useDemo = true; payload.demoData = demoData(); }
    try {
      var r = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Zhangfang-Client': '1' },
        body: JSON.stringify(payload),
        signal: state.abort.signal,
      });
      if (!r.ok) {
        var j = await r.json().catch(function () { return {}; });
        throw new Error(j.error || '请求失败 ' + r.status);
      }
      var reader = r.body.getReader();
      var dec = new TextDecoder();
      var buf = '';
      state.lastPaint = 0;
      for (;;) {
        var step = await reader.read();
        if (step.done) break;
        buf += dec.decode(step.value, { stream: true });
        var norm = buf.replace(/\r\n/g, '\n');
        var events = norm.split('\n\n');
        buf = events.pop() || '';
        for (var i = 0; i < events.length; i++) consumeEvent(events[i], aiMsg);
        var now = Date.now();
        if (now - state.lastPaint > 80) { state.lastPaint = now; patchStreaming(aiMsg); }
      }
      if (buf.trim()) consumeEvent(buf, aiMsg);
    } catch (e) {
      if (e.name === 'AbortError') aiMsg.error = aiMsg.content ? null : '已停止';
      else aiMsg.error = '连不上：' + (e.message || e);
    } finally {
      aiMsg.pending = false;
      if (!aiMsg.content && !aiMsg.error) aiMsg.error = '模型没有返回内容';
      state.streaming = false;
      state.abort = null;
      if (!aiMsg.error) {
        state.history.push({ role: 'user', content: text });
        state.history.push({ role: 'assistant', content: aiMsg.content });
      }
      render();
    }
  }

  function consumeEvent(ev, aiMsg) {
    ev.split('\n').forEach(function (line) {
      if (!line.startsWith('data:')) return;
      var j;
      try { j = JSON.parse(line.slice(5).trim()); } catch { return; }
      if (j.type === 'text') aiMsg.content += j.text;
      else if (j.type === 'reasoning') aiMsg.reasoning += j.text;
      else if (j.type === 'usage') aiMsg.usage = j.usage;
      else if (j.type === 'error') aiMsg.error = j.error;
      else if (j.type === 'end' && !j.ok && !aiMsg.error) aiMsg.error = j.error || '生成失败';
    });
  }

  // ------------------------------------------------------------ 形态切换与挂载

  function setMode(mode) {
    state.mode = mode;
    if (mode === 'float' && !state.float) defaultFloatPos();
    savePrefs();
    if (state.mounted) render();
    else applyMode();
  }

  /** 把对话面板挂上并画出来；focusInput 只在用户主动点开时抢焦点，首屏默认停靠不抢 */
  function mountPanel(focusInput) {
    var root = document.getElementById('chat-panel');
    if (!root) return;
    state.mounted = root;
    applyMode();
    refreshConfig().then(function () { if (state.mounted) render(); }).catch(function () { render(); });
    render();
    if (!focusInput) return;
    var ta = $('#chat-text', root);
    if (ta && !ta.disabled) ta.focus({ preventScroll: true });
  }

  function open() {
    if (state.mode === 'hidden') state.mode = 'docked';
    savePrefs();
    if (!state.mounted) mountPanel(true);
    else {
      applyMode();
      render();
      var ta = $('#chat-text', state.mounted);
      if (ta && !ta.disabled) ta.focus({ preventScroll: true });
    }
  }

  function close() {
    if (state.abort) state.abort.abort();
    state.mode = 'hidden';
    savePrefs();
    applyMode();
    state.mounted = null;
  }

  function toggle() {
    if (state.mode === 'hidden') open();
    else close();
  }

  function init() {
    loadPrefs();
    var top = document.getElementById('btn-open-chat');
    if (top) top.addEventListener('click', toggle);
    var bar = document.getElementById('bar-btn-chat');
    if (bar) bar.addEventListener('click', toggle);
    var fab = document.getElementById('chat-fab');
    if (fab) fab.addEventListener('click', open);
    window.addEventListener('resize', function () {
      document.body.classList.toggle('has-docked-chat', isSideBySide());
      if (state.mode === 'float' && state.float) {
        state.float.left = Math.max(8, Math.min(window.innerWidth - state.float.w - 8, state.float.left));
        state.float.top = Math.max(8, Math.min(window.innerHeight - 64, state.float.top));
        applyFloatVars();
      }
    });
    window.addEventListener('keydown', function (e) {
      // 设置页开着时，Esc / C 归设置页管，别顺手把右侧对话栏也收起
      // （设置页的 Esc 处理器已经 preventDefault，这里再兜一层：事件冒泡到这里时设置页可能刚好被关掉）
      if (e.defaultPrevented) return;
      var sv = document.getElementById('settings-view');
      if (sv && !sv.hidden) return;
      var ev = document.getElementById('exams-view');
      if (ev && !ev.hidden) return;
      if (e.key === 'Escape') {
        // 默认停靠后不再「随手按 Esc 就把侧栏收了」：只有焦点在对话栏里、或它本身是独立浮窗时才收起
        var inPanel = state.mounted && document.activeElement && state.mounted.contains(document.activeElement);
        if (state.mode !== 'hidden' && (inPanel || state.mode === 'float')) { e.preventDefault(); close(); }
        return;
      }
      if ((e.key === 'c' || e.key === 'C') && !e.ctrlKey && !e.metaKey && !e.altKey && !isTypingTarget(e.target)) {
        e.preventDefault();
        toggle();
      }
    });
    // 默认停靠右侧：首屏就把对话栏画出来（左看板 + 右对话栏并排）；用户之前收起了才显示 FAB
    applyMode();
    if (state.mode !== 'hidden') mountPanel(false);
  }

  function isTypingTarget(t) {
    if (!t) return false;
    var tag = String(t.tagName || '').toLowerCase();
    return tag === 'input' || tag === 'textarea' || tag === 'select' || t.isContentEditable;
  }

  window.ZF_CHAT = {
    open: open,
    close: close,
    toggle: toggle,
    setMode: setMode,
    send: send,
    /** 设置页关闭后调用：重新读模型配置并重画（引导卡 → 可提问） */
    refresh: function () {
      if (!state.mounted) return;
      refreshConfig().then(function () { if (state.mounted) render(); }).catch(function () {});
    },
    state: function () {
      return {
        open: state.mode !== 'hidden',
        mode: state.mode,
        width: state.width,
        float: state.float,
        streaming: state.streaming,
        messages: state.messages.length,
        model: state.model,
        configured: !!(state.cfg && state.cfg.configured),
      };
    },
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
