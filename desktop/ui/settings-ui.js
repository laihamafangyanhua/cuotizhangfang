/* 错题账房 · 设置页 + 同步状态条 + AI 量化解读面板
 * 与 app.js 解耦，通过 window.ZF_APP 复用 toast / 重读账本 / 当前数据。
 * 所有模型文本一律用 textContent 渲染（绝不用 innerHTML 拼模型输出，防注入）。
 */
(function () {
  'use strict';

  var $ = function (id) { return document.getElementById(id); };
  var apiFetch = function (path, body) {
    var opts = { method: body === undefined ? 'GET' : 'POST', headers: { 'X-Zhangfang-Client': '1' } };
    if (body !== undefined) {
      opts.headers['Content-Type'] = 'application/json';
      opts.body = JSON.stringify(body);
    }
    return fetch(path, opts)
      .then(function (r) {
        return r.json().catch(function () { return { ok: false, error: '接口返回非 JSON（HTTP ' + r.status + '）' }; }).then(function (b) {
          return { status: r.status, httpOk: r.ok, body: b };
        });
      })
      .catch(function (err) {
        return { status: 0, httpOk: false, body: { ok: false, error: '本地服务连接失败：' + (err.message || err) } };
      });
  };

  function toast(msg) {
    if (window.ZF_APP && window.ZF_APP.toast) window.ZF_APP.toast(msg);
  }

  var state = {
    profiles: [],
    settings: null,
    dirty: false,
    lastFocus: null,
    syncPollTimer: null,
    wasRunning: false,
    lastStatus: null,
    aiLoading: false,
  };

  function markDirty() {
    state.dirty = true;
    $('settings-dirty').hidden = false;
  }
  function clearDirty() {
    state.dirty = false;
    $('settings-dirty').hidden = true;
  }

  // ---------------------------------------------------------------- 设置表单读写

  // ---------------------------------------------------------------- 学科开关（高中九门）

  var ALL_SUBJECTS = ['语文', '数学', '英语', '物理', '化学', '生物', '政治', '历史', '地理'];
  var SCIENCE_SUBJECTS = ['数学', '物理', '化学', '生物', '英语'];

  function subjectCheckboxes() {
    return Array.prototype.slice.call(document.querySelectorAll('.set-subject-cb'));
  }

  function fillSubjects(s) {
    var enabled = Array.isArray(s.enabledSubjects) && s.enabledSubjects.length ? s.enabledSubjects : ALL_SUBJECTS.slice();
    subjectCheckboxes().forEach(function (cb) {
      cb.checked = enabled.indexOf(cb.value) >= 0;
    });
    updateSubjectsHint();
  }

  function selectedSubjects() {
    return subjectCheckboxes().filter(function (cb) { return cb.checked; }).map(function (cb) { return cb.value; });
  }

  function updateSubjectsHint() {
    var hint = $('set-subjects-hint');
    if (!hint) return;
    var list = selectedSubjects();
    hint.textContent = list.length
      ? '当前启用 ' + list.length + ' 门：' + list.join('、') + '。保存设置后会立即重导出一版账本，看板的学科标签同步更新。'
      : '至少要保留一门学科（现在一门都没勾）。';
  }

  function setSubjectChecks(list) {
    subjectCheckboxes().forEach(function (cb) {
      cb.checked = list.indexOf(cb.value) >= 0;
    });
    updateSubjectsHint();
    markDirty();
  }

  function fillForm(data) {
    var s = data.settings;
    state.settings = s;
    state.profiles = data.llmProfiles || [];

    $('set-workspaceDir').value = s.workspaceDir || '';
    $('set-inboxDir').value = s.inboxDir || '';
    $('set-autoSync').checked = !!s.autoSync;
    $('set-autoSyncMinutes').value = s.autoSyncMinutes || 5;
    $('set-autoAnalyze').checked = !!s.autoAnalyzeAfterSync;
    $('set-pythonPath').value = s.pythonPath || '';
    fillSubjects(s);

    $('hint-default-ws').textContent = s.effectiveWorkspaceDir || '';
    $('hint-config-path').textContent = s.configTomlPath || '';

    var pyInfo = data.python || {};
    $('hint-python-detected').textContent = pyInfo.ok
      ? '当前自动检测到 Python：' + pyInfo.path + (data.zhangfangDir ? ' · 外挂目录：' + data.zhangfangDir : '')
      : (pyInfo.error || '未检测到 Python，请手动指定路径');

    var sel = $('set-llm-provider');
    sel.innerHTML = '';
    state.profiles.forEach(function (p) {
      var o = document.createElement('option');
      o.value = p.id;
      o.textContent = p.name;
      sel.appendChild(o);
    });
    sel.value = (s.llm && s.llm.provider) || 'zhipu';
    updateLlmNoteOnly();
    $('set-llm-baseURL').value = (s.llm && s.llm.baseURL) || '';
    $('set-llm-model').value = (s.llm && s.llm.model) || '';
    refreshKeyHints(s);
    clearDirty();
  }

  function refreshKeyHints(s) {
    var lk = s.llmKey || {};
    $('set-llm-apikey').placeholder = lk.configured ? '已配置（不显示原文），输入新值可更换' : '还没配置';
    $('set-llm-key-hint').textContent = lk.configured
      ? 'Key 状态：已配置 ' + lk.hint + (lk.source === 'env' ? '（来自系统环境变量）' : lk.encrypted ? '（系统凭据加密存本机）' : '（本机 secret.json 存储）') + ' · 输入新 Key 后点保存即覆盖。'
      : 'Key 状态：还没配置 · 在上方填入视觉大模型的 API KEY 后点「保存设置」。Key 只存在本机加密文件，不进代码。';
  }

  function currentProfile() {
    var id = $('set-llm-provider').value;
    for (var i = 0; i < state.profiles.length; i++) {
      if (state.profiles[i].id === id) return state.profiles[i];
    }
    return state.profiles[0] || { baseURL: '', models: [], note: '', noKey: false };
  }

  function updateLlmNoteOnly() {
    var p = currentProfile();
    $('set-llm-note').textContent = p.note || '';
  }

  function readFormPayload() {
    var payload = {
      workspaceDir: $('set-workspaceDir').value.trim(),
      inboxDir: $('set-inboxDir').value.trim(),
      pythonPath: $('set-pythonPath').value.trim(),
      autoSync: $('set-autoSync').checked,
      autoSyncMinutes: Math.max(1, Number($('set-autoSyncMinutes').value) || 5),
      autoAnalyzeAfterSync: $('set-autoAnalyze').checked,
      enabledSubjects: selectedSubjects(),
      llm: {
        provider: $('set-llm-provider').value,
        baseURL: $('set-llm-baseURL').value.trim(),
        model: $('set-llm-model').value.trim(),
      },
    };
    var k = $('set-llm-apikey').value.trim();
    if (k) payload.llmApiKey = k;
    return payload;
  }

  function saveSettingsFromForm(silent) {
    var payload = readFormPayload();
    if (!payload.enabledSubjects.length) {
      toast('至少要保留一门学科，再保存设置');
      if (!silent) showTestResult('保存失败：至少要保留一门学科', false);
      return Promise.resolve(false);
    }
    return apiFetch('/api/settings', payload).then(function (res) {
      if (res.body && res.body.ok) {
        state.settings = res.body.settings;
        $('set-llm-apikey').value = '';
        refreshKeyHints(state.settings);
        clearDirty();
        var afterReload = Promise.resolve();
        if (window.ZF_APP) {
          if (window.ZF_APP.reloadStatus) afterReload = window.ZF_APP.reloadStatus().then(function () { updateOpsBarFromStatus(state.lastStatus); });
          // 改了启用学科（或保存普通设置）后重读账本：看板学科标签 / 筛选口径立刻跟着变
          if (window.ZF_APP.reloadLedger) {
            afterReload = afterReload.then(function () { return window.ZF_APP.reloadLedger(); });
          }
        }
        refreshOpsFromServer();
        afterReload.then(function () {
          if (!silent) {
            var exp = res.body.exported;
            if (exp && exp.ok === false) toast('设置已保存；账本重导出未完成：' + (exp.error || '请稍后点「同步」'));
            else toast('设置已保存，config.toml 已同步更新');
          }
        });
        return true;
      }
      var msg = (res.body && res.body.error) || '保存失败';
      toast('保存设置失败：' + msg);
      if (!silent) showTestResult('保存失败：' + msg, false);
      return false;
    });
  }

  // ---------------------------------------------------------------- 设置页开关与事件

  function openSettings() {
    state.lastFocus = document.activeElement;
    return apiFetch('/api/settings').then(function (res) {
      if (!res.body || !res.body.ok) {
        toast('读设置失败：' + ((res.body && res.body.error) || '未知错误'));
        return;
      }
      fillForm(res.body);
      $('settings-view').hidden = false;
      document.body.style.overflow = 'hidden';
      window.scrollTo({ top: 0, behavior: 'instant' });
      $('settings-view').scrollTop = 0;
      $('btn-close-settings').focus({ preventScroll: true });
    });
  }

  function closeSettings() {
    $('settings-view').hidden = true;
    document.body.style.overflow = '';
    // 设置里可能刚配好 Key / 换了模型：让右侧对话栏重新读配置（引导卡 → 可提问）
    if (window.ZF_CHAT && window.ZF_CHAT.refresh) window.ZF_CHAT.refresh();
    if (state.lastFocus && document.contains(state.lastFocus) && typeof state.lastFocus.focus === 'function') {
      state.lastFocus.focus({ preventScroll: true });
    } else {
      $('btn-open-settings').focus({ preventScroll: true });
    }
  }

  /** 打开设置并滚到「学科显示」卡片（看板学科标签栏的「⚙ 学科显示」入口用） */
  function openSubjectsCard() {
    return openSettings().then(function () {
      setTimeout(function () {
        var card = $('st-card-subjects');
        if (!card) return;
        card.scrollIntoView({ block: 'center', behavior: reducedMotionSafe() });
        card.classList.add('tut-field-flash');
        setTimeout(function () { card.classList.remove('tut-field-flash'); }, 1800);
      }, 40);
    });
  }

  function reducedMotionSafe() {
    try {
      return window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';
    } catch (e) {
      return 'auto';
    }
  }

  function showTestResult(text, okFlag, neutral) {
    var box = $('llm-test-result');
    box.hidden = false;
    box.classList.remove('is-ok', 'is-err');
    if (okFlag) box.classList.add('is-ok');
    else if (!neutral) box.classList.add('is-err');
    box.textContent = text;
  }

  function bindSettings() {
    ['btn-open-settings', 'bar-btn-settings', 'btn-empty-settings'].forEach(function (id) {
      var b = $(id);
      if (b) b.addEventListener('click', openSettings);
    });
    $('btn-close-settings').addEventListener('click', closeSettings);
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && !$('settings-view').hidden) {
        e.preventDefault();
        e.stopPropagation();
        closeSettings();
      }
    });

    // 表单脏标记（按钮类按钮除外，交由各自逻辑处理）
    var body = $('settings-view');
    body.addEventListener('input', function (e) {
      if (e.target && e.target.id === 'set-llm-model-select') return;
      markDirty();
    });
    body.addEventListener('change', function (e) {
      if (e.target && e.target.id === 'set-llm-model-select') return;
      markDirty();
    });

    $('set-llm-provider').addEventListener('change', function () {
      var p = currentProfile();
      // 换供应商时重置地址与模型为该供应商默认，防止沿用上一家的地址串味（参考 data-ledger 教训）
      $('set-llm-baseURL').value = p.baseURL || '';
      $('set-llm-model').value = (p.models && p.models[0]) || '';
      $('set-llm-model-select').hidden = true;
      $('set-llm-apikey').placeholder = p.noKey ? '本地模型免 Key，可留空' : '若已配过 Key 可留空沿用';
      updateLlmNoteOnly();
      markDirty();
    });

    $('set-llm-model-select').addEventListener('change', function () {
      var v = this.value;
      if (v) {
        $('set-llm-model').value = v;
        markDirty();
      }
    });

    $('btn-settings-save').addEventListener('click', function () { saveSettingsFromForm(false); });
    $('btn-settings-save-top').addEventListener('click', function () { saveSettingsFromForm(false); });

    // 学科显示：勾选变化更新提示；快捷按钮九科全开 / 理科+英语
    var subjectBox = $('set-subjects');
    if (subjectBox) {
      subjectBox.addEventListener('change', function () { updateSubjectsHint(); });
    }
    var btnSubjectsAll = $('btn-subjects-all');
    if (btnSubjectsAll) btnSubjectsAll.addEventListener('click', function () { setSubjectChecks(ALL_SUBJECTS); updateSubjectsHint(); });
    var btnSubjectsScience = $('btn-subjects-science');
    if (btnSubjectsScience) btnSubjectsScience.addEventListener('click', function () { setSubjectChecks(SCIENCE_SUBJECTS); updateSubjectsHint(); });

    // 原生文件夹 / 文件选择按钮
    body.querySelectorAll('[data-choose]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var kind = btn.getAttribute('data-choose');
        apiFetch('/api/choose-path', { kind: kind }).then(function (res) {
          var r = res.body || {};
          if (r.ok && r.path) {
            var map = { workspace: 'set-workspaceDir', inbox: 'set-inboxDir', python: 'set-pythonPath' };
            var id = map[kind];
            if (id) {
              $(id).value = r.path;
              markDirty();
            }
          } else if (r.unsupported) {
            toast(r.error || '请直接在输入框里粘贴完整路径');
          }
        });
      });
    });
    body.querySelectorAll('[data-open]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        apiFetch('/api/open-folder', { target: btn.getAttribute('data-open') }).then(function (res) {
          var r = res.body || {};
          if (!r.ok && !r.canceled && r.error) toast(r.error);
        });
      });
    });
    body.querySelectorAll('[data-reset]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var key = btn.getAttribute('data-reset');
        var map = { workspaceDir: 'set-workspaceDir', inboxDir: 'set-inboxDir' };
        if (map[key]) {
          $(map[key]).value = '';
          markDirty();
        }
      });
    });

    $('btn-clear-llm-key').addEventListener('click', function () {
      apiFetch('/api/settings', { clearLlmKey: true }).then(function (res) {
        if (res.body && res.body.ok) {
          $('set-llm-apikey').value = '';
          refreshKeyHints(res.body.settings);
          toast('已清除大模型 API KEY');
        }
      });
    });

    // 拉模型列表
    $('btn-fetch-models').addEventListener('click', function () {
      var btn = this;
      var orig = btn.textContent;
      btn.disabled = true;
      btn.textContent = '拉取中…';
      apiFetch('/api/llm/models', {
        provider: $('set-llm-provider').value,
        baseURL: $('set-llm-baseURL').value.trim(),
        apiKey: $('set-llm-apikey').value.trim() || undefined,
      }).then(function (res) {
        btn.disabled = false;
        btn.textContent = orig;
        var r = res.body || {};
        var list = r.models || [];
        var dl = $('llm-model-list');
        dl.innerHTML = '';
        var modelSel = $('set-llm-model-select');
        modelSel.innerHTML = '';
        list.forEach(function (m) {
          var o = document.createElement('option');
          o.value = m;
          dl.appendChild(o);
          var so = document.createElement('option');
          so.value = m;
          so.textContent = m;
          modelSel.appendChild(so);
        });
        if (list.length) {
          modelSel.hidden = false;
          var cur = $('set-llm-model').value.trim();
          modelSel.value = list.indexOf(cur) >= 0 ? cur : list[0];
        } else {
          modelSel.hidden = true;
        }
        if (r.ok && r.source === 'remote') {
          showTestResult('已从接口拉到 ' + list.length + ' 个可用模型，可点下拉或直接手输（保存后生效）。', true);
        } else {
          showTestResult((r.error ? r.error : '未拉到在线模型列表') + (list.length ? '；已为你列出 ' + list.length + ' 个预置模型可参考手输。' : ''), false, !r.error);
        }
      });
    });

    // 测试连接
    $('btn-test-llm').addEventListener('click', function () {
      var btn = this;
      btn.disabled = true;
      var orig = btn.textContent;
      btn.textContent = '测试中…';
      showTestResult('正在向模型接口发最小测试请求（最长等 30 秒）…', false, true);
      apiFetch('/api/llm-test', {
        provider: $('set-llm-provider').value,
        baseURL: $('set-llm-baseURL').value.trim(),
        model: $('set-llm-model').value.trim(),
        apiKey: $('set-llm-apikey').value.trim() || undefined,
      }).then(function (res) {
        btn.disabled = false;
        btn.textContent = orig;
        var r = res.body || {};
        if (r.ok) {
          showTestResult('连接成功（' + r.latencyMs + ' ms）：模型「' + r.model + '」回复：' + r.reply + '。点「保存设置」正式写入。', true);
        } else {
          showTestResult('连接失败：' + (r.error || '未知错误'), false);
        }
      });
    });

    // 自检
    function runDoctor() {
      var box = $('doctor-results');
      box.hidden = false;
      box.textContent = '正在逐项自检环境（约 3～5 秒）…';
      apiFetch('/api/health-check', {}).then(function (res) {
        var checks = (res.body && res.body.checks) || [];
        box.innerHTML = '';
        var iconMap = { ok: '✓', warn: '!', fail: '×' };
        checks.forEach(function (c) {
          var row = document.createElement('div');
          row.className = 'doctor-item is-' + c.status;
          var i1 = document.createElement('span');
          i1.className = 'doctor-ico';
          i1.textContent = iconMap[c.status] || '·';
          var i2 = document.createElement('strong');
          i2.textContent = c.label;
          var i3 = document.createElement('span');
          i3.textContent = c.detail || '';
          row.appendChild(i1);
          row.appendChild(i2);
          row.appendChild(i3);
          box.appendChild(row);
        });
        box.scrollIntoView({ block: 'nearest', behavior: 'instant' });
      });
    }
    $('btn-settings-doctor').addEventListener('click', runDoctor);
    $('btn-settings-doctor-top').addEventListener('click', runDoctor);

    $('btn-settings-sync').addEventListener('click', function () {
      saveSettingsFromForm(true).then(function (ok) {
        if (ok) {
          closeSettings();
          startSync({});
        }
      });
    });
  }

  // ---------------------------------------------------------------- 同步与实时日志

  function formatTime(iso) {
    if (!iso) return '';
    var d = new Date(iso);
    if (isNaN(d.getTime())) return iso;
    return ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2) + ':' + ('0' + d.getSeconds()).slice(-2);
  }

  function renderSyncLogs(sync) {
    var list = $('sync-log-list');
    list.innerHTML = '';
    (sync.logs || []).forEach(function (l) {
      var li = document.createElement('li');
      if (l.level === 'warn') li.className = 'is-warn';
      else if (l.level === 'error') li.className = 'is-error';
      var t = document.createElement('time');
      t.textContent = formatTime(l.at);
      var span = document.createElement('span');
      span.textContent = l.text;
      li.appendChild(t);
      li.appendChild(span);
      list.appendChild(li);
    });
    if (list.lastElementChild) list.lastElementChild.scrollIntoView({ block: 'nearest' });
  }

  function setSyncButtonsRunning(running) {
    ['btn-sync-now', 'bar-btn-sync', 'btn-empty-sync'].forEach(function (id) {
      var b = $(id);
      if (b) {
        b.disabled = running;
        if (id !== 'btn-sync-now') b.textContent = running ? '同步中…' : '立即同步';
        else b.textContent = running ? '同步中' : '同步';
      }
    });
    $('bar-btn-logs').setAttribute('aria-expanded', running ? 'true' : $('bar-btn-logs').getAttribute('aria-expanded'));
    if (running) $('sync-log-box').hidden = false;
    $('bar-btn-logs').setAttribute('aria-expanded', String(!$('sync-log-box').hidden));
  }

  function updateOpsBarFromStatus(status) {
    var dot = $('ops-dot');
    var txt = $('sync-state-text');
    if (!dot || !txt) return;
    dot.className = 'ops-dot';
    if (status && status.inboxDir) {
      $('sync-path-hint').textContent = '错题收件夹：' + status.inboxDir + '（点这里改）';
    }
    if (status && status.sync && status.sync.running) {
      dot.classList.add('is-busy');
      txt.textContent = '正在同步错题账房：扫收件夹 → 判因 → 量化导出…';
      return;
    }
    if (status && status.sync && status.sync.lastFinishedAt) {
      var s = status.sync;
      if (s.lastOk) {
        dot.classList.add(s.lastPartial ? 'is-warn' : 'is-ok');
        txt.textContent = (s.trigger === 'auto' ? '已自动同步' : '已同步') + ' · ' + formatTime(s.lastFinishedAt) + (s.lastPartial ? '（部分环节有提示，看同步记录）' : '（账本已更新）');
      } else {
        dot.classList.add('is-err');
        txt.textContent = '上次同步未成功：' + (s.lastError || '看「同步记录」了解原因');
      }
      return;
    }
    var isDemo = window.ZF_APP && window.ZF_APP.isDemo();
    if (status && status.ledgerExists && !isDemo) {
      dot.classList.add('is-ok');
      txt.textContent = '真实账本已连接' + (status.ledgerGeneratedAt ? ' · 生成于 ' + status.ledgerGeneratedAt.slice(0, 16).replace('T', ' ') : '');
    } else {
      dot.classList.add('is-warn');
      txt.textContent = isDemo ? '当前显示的是演示数据 · 还没跑过真实同步' : '还没有真实账本数据 · 配置好路径密钥后点「立即同步」';
    }
  }

  function refreshOpsFromServer() {
    return apiFetch('/api/status').then(function (res) {
      if (res.body && !res.body.error) {
        state.lastStatus = res.body;
        updateOpsBarFromStatus(state.lastStatus);
      }
    });
  }

  function startSync(opts) {
    if (state.syncPollTimer) return;
    var withAi = opts && opts.withAi;
    setSyncButtonsRunning(true);
    apiFetch('/api/sync', withAi !== undefined ? { withAi: withAi } : {}).then(function (res) {
      if (res.body && !res.body.ok && !res.body.started && !res.body.alreadyRunning) {
        setSyncButtonsRunning(false);
        toast('启动同步失败：' + (res.body.error || ''));
        return;
      }
      state.wasRunning = true;
      renderSyncLogs((res.body && res.body.sync) || { logs: [] });
      state.syncPollTimer = setInterval(function () {
        apiFetch('/api/sync/status').then(function (r) {
          var sync = (r.body && r.body.sync) || {};
          renderSyncLogs(sync);
          if (sync.running) {
            var dot = $('ops-dot');
            dot.className = 'ops-dot is-busy';
            $('sync-state-text').textContent = '正在同步错题账房：扫收件夹 → 判因 → 量化导出…';
          } else {
            clearInterval(state.syncPollTimer);
            state.syncPollTimer = null;
            setSyncButtonsRunning(false);
            if (window.ZF_APP) {
              window.ZF_APP.reloadLedger();
              window.ZF_APP.reloadStatus();
            }
            refreshOpsFromServer();
            loadCachedAi(false);
            if (sync.lastOk) {
              toast(sync.lastPartial ? '账本已同步更新（部分环节有跳过提示，可点「同步记录」查看）' : '同步完成，账本已刷新' + (sync.aiLastError ? '；AI 分析提示：' + sync.aiLastError : ''));
            } else {
              toast('本次同步没有生成新账本：' + (sync.lastError || '详情见同步记录'));
            }
          }
        });
      }, 1000);
    });
  }

  // ---------------------------------------------------------------- AI 量化解读面板

  function appendInline(node, text) {
    var parts = String(text).split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
    parts.forEach(function (part) {
      if (!part) return;
      if (part.indexOf('**') === 0 && part.slice(-2) === '**' && part.length > 4) {
        var b = document.createElement('strong');
        b.textContent = part.slice(2, -2);
        node.appendChild(b);
      } else if (part[0] === '`' && part.slice(-1) === '`' && part.length > 2) {
        var c = document.createElement('code');
        c.textContent = part.slice(1, -1);
        node.appendChild(c);
      } else {
        node.appendChild(document.createTextNode(part));
      }
    });
  }

  function renderMarkdown(container, text) {
    container.innerHTML = '';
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
        var el = document.createElement('h3');
        appendInline(el, h[1]);
        container.appendChild(el);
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

  function displayAnalysis(a) {
    if (!a || !a.content) return;
    $('ai-output').innerHTML = '';
    renderMarkdown($('ai-output'), a.content);
    $('ai-ctx-text').textContent = a.contextText || '';
    var t = (a.generatedAt || '').slice(0, 16).replace('T', ' ');
    $('ai-meta').textContent =
      (a.isDemo ? '【演示数据试算 · 未覆盖真实报告】 ' : '') +
      '模型：' + (a.model || '未知') + ' · 生成时间：' + t +
      (a.ledgerGeneratedAt ? ' · 对应账本时间：' + String(a.ledgerGeneratedAt).slice(0, 16).replace('T', ' ') : '');
  }

  function setAiStatus(text, kind) {
    var el = $('ai-status');
    el.className = 'ai-status' + (kind ? ' is-' + kind : '');
    el.textContent = text || '';
  }

  function loadCachedAi(openPanel) {
    return apiFetch('/api/ai-analysis').then(function (res) {
      var a = res.body && res.body.analysis;
      if (a && a.content) {
        displayAnalysis(a);
        setAiStatus('以下是上次生成的报告（切账本数据后点「生成分析报告」更新）。', 'ok');
      }
      if (openPanel) $('ai-panel').hidden = false;
    });
  }

  function openAiPanel() {
    $('ai-panel').hidden = false;
    apiFetch('/api/ai-analysis').then(function (res) {
      var a = res.body && res.body.analysis;
      if (a && a.content && !$('ai-output').firstChild) displayAnalysis(a);
      else if (!a && !window.ZF_APP.isDemo()) {
        apiFetch('/api/ai-context').then(function (r2) {
          var b = r2.body || {};
          // 没有真实账本时后端返回 {ok:true, empty:true, text:'', reason}，按友好提示展示，不算报错
          if (b.text) {
            $('ai-ctx-text').textContent = b.text;
          } else if (b.empty) {
            $('ai-ctx-text').textContent = b.reason || '还没有生成真实账本。';
            if (!$('ai-status').textContent) {
              setAiStatus('还没有真实账本：可以先点「演示数据试算」看效果，或上传错题照片并同步一次。', '');
            }
          }
        });
      }
    });
    $('ai-panel').scrollIntoView({ block: 'start', behavior: 'instant' });
  }

  function runAiAnalysis(useDemo) {
    if (state.aiLoading) return;
    state.aiLoading = true;
    var btns = [$('ai-btn-generate'), $('ai-btn-demo')];
    btns.forEach(function (b) { b.disabled = true; });
    $('ai-panel').hidden = false;

    function doRequest() {
      var payload = useDemo ? { useDemo: true, data: window.ZF_DEMO || (window.ZF_APP && window.ZF_APP.getData()) } : {};
      return apiFetch('/api/ai-analysis', payload);
    }

    var pre = state.dirty && !$('settings-view').hidden ? saveSettingsFromForm(true) : Promise.resolve(true);
    pre.then(function (ok) {
      if (!ok) {
        state.aiLoading = false;
        btns.forEach(function (b) { b.disabled = false; });
        return;
      }
      setAiStatus('正在把量化数据（P/F/W/I、掌握度、复发率、错因、周报与重点题目卡点）发给大模型…推理模型可能要 30～90 秒，请稍候。', 'busy');
      return doRequest().then(function (res) {
        state.aiLoading = false;
        btns.forEach(function (b) { b.disabled = false; });
        var body = res.body || {};
        if (body.ok && body.analysis) {
          displayAnalysis(body.analysis);
          setAiStatus('已生成。点击「查看模型看到的数据」可核对本次喂给模型的全部数字。', 'ok');
          toast('AI 量化分析已生成');
        } else if (res.status === 404 && !useDemo) {
          setAiStatus('还没有真实账本：先上传错题照片并同步，或点「演示数据试算」看效果。', '');
          toast('还没有真实账本，可先用「演示数据试算」');
        } else {
          var why = body.error || (res.status === 404 ? '还没有生成真实账本（可先点「演示数据试算」）' : '未知错误');
          setAiStatus('生成失败：' + why + '（可点下方「演示数据试算」或在设置里检查模型密钥）', 'err');
          toast('AI 分析失败：' + why);
        }
      });
    });
  }

  function bindOps() {
    $('btn-sync-now').addEventListener('click', function () {
      if (state.dirty) saveSettingsFromForm(true).then(function () { startSync({}); });
      else startSync({});
    });
    $('bar-btn-sync').addEventListener('click', function () { startSync({}); });
    var emptySync = $('btn-empty-sync');
    if (emptySync) emptySync.addEventListener('click', function () { startSync({}); });

    $('bar-btn-logs').addEventListener('click', function () {
      var box = $('sync-log-box');
      box.hidden = !box.hidden;
      this.setAttribute('aria-expanded', String(!box.hidden));
    });
    $('sync-log-close').addEventListener('click', function () {
      $('sync-log-box').hidden = true;
      $('bar-btn-logs').setAttribute('aria-expanded', 'false');
    });

    $('btn-open-ai').addEventListener('click', openAiPanel);
    $('bar-btn-ai').addEventListener('click', openAiPanel);
    $('ai-btn-close').addEventListener('click', function () { $('ai-panel').hidden = true; });
    $('ai-btn-generate').addEventListener('click', function () { runAiAnalysis(false); });
    $('ai-btn-demo').addEventListener('click', function () { runAiAnalysis(true); });
    $('ai-btn-ctx').addEventListener('click', function () {
      var box = $('ai-ctx-wrap');
      box.hidden = !box.hidden;
      this.setAttribute('aria-expanded', String(!box.hidden));
      if (!box.hidden && !$('ai-ctx-text').textContent.trim()) {
        apiFetch('/api/ai-context').then(function (r) {
          var b = r.body || {};
          $('ai-ctx-text').textContent = b.text || b.reason || b.error || '暂无账本数据';
        });
      }
    });
    $('sync-path-hint').style.cursor = 'pointer';
    $('sync-path-hint').title = '点击打开设置修改收件夹';
    $('sync-path-hint').addEventListener('click', openSettings);

    // 页面加载后检查是否有后台自动同步在跑，有则接上轮询
    refreshOpsFromServer().then(function () {
      apiFetch('/api/sync/status').then(function (r) {
        if (r.body && r.body.sync && r.body.sync.running) {
          state.wasRunning = false;
          startSync({});
        }
      });
    });
  }

  function init() {
    bindSettings();
    bindOps();
    // 给 app.js 用的设置入口（看板学科栏「⚙ 学科显示」直接打开到学科卡片）
    window.ZF_SETTINGS = {
      open: openSettings,
      openSubjects: openSubjectsCard,
    };
    // 给 app.js 一个刷新顶部同步条的入口：上传/演示切换后状态文案要跟着账本走
    if (window.ZF_APP) window.ZF_APP.refreshOpsBar = refreshOpsFromServer;
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
