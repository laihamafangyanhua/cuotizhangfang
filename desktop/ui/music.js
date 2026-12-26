/* 错题账房 · 背景音乐《糖城月下》与逐句动态字幕
 * 音乐 / 歌词时间表复用「No.4小母牛个人主页」：assets/music/tangcheng-yuexia.mp3 + lyrics-data.js。
 * 顶栏「♪ 音乐」「词 字幕」按钮、左下角浮动卡片、快捷键 M / L 均可开关；状态记在 localStorage。
 * 默认不自动出声（礼貌），字幕默认展开；切到别的标签页自动暂停，回来接着放。
 */
(function () {
  'use strict';

  var SRC = 'assets/music/tangcheng-yuexia.mp3';
  var FADE_IN = 1200, FADE_OUT = 450;
  var KEY_MUSIC = 'zf.music', KEY_LYRICS = 'zf.lyrics', KEY_VOL = 'zf.musicVol';

  function $(id) { return document.getElementById(id); }
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function lsGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function lsSet(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }
  function fmtTime(s) {
    if (!isFinite(s) || s < 0) return '0:00';
    var m = Math.floor(s / 60), sec = Math.floor(s % 60);
    return m + ':' + (sec < 10 ? '0' : '') + sec;
  }

  function init() {
    var data = window.CANDY_LYRICS || { title: '糖城月下', lines: [] };
    var lines = (data.lines || []).slice().sort(function (a, b) { return a.t - b.t; });
    var audio = new Audio();
    audio.src = SRC;
    audio.loop = true;
    audio.preload = 'metadata';
    audio.setAttribute('playsinline', '');

    var card = $('music-card');
    var cardBody = $('music-card-body');
    var list = $('music-lyric-list');
    var curLine = $('music-cur-line');
    var titleEl = $('music-title');
    var btnMusic = $('btn-music');
    var btnLyrics = $('btn-lyrics');
    var cardMusic = $('music-btn-toggle');
    var cardLyrics = $('music-btn-subtitle');
    var cardCollapse = $('music-btn-collapse');
    var barFill = $('music-progress-fill');
    var bar = $('music-progress');
    var timeEl = $('music-time');
    var volInput = $('music-volume');
    var volVal = $('music-volume-val');
    if (!card || !list || !btnMusic || !btnLyrics) return;

    var wantMusic = lsGet(KEY_MUSIC) === '1';
    var showLyrics = lsGet(KEY_LYRICS) !== '0';
    // 手机上首次打开默认折叠成小胶囊，避免挡住下半页主体；用户点「展开」或「词 字幕」即可展开
    var collapsed = lsGet('zf.musicCollapsed') === '1' ||
      (window.innerWidth <= 640 && lsGet('zf.musicCollapsed') === null);
    var vol = clamp(lsGet(KEY_VOL) != null ? Number(lsGet(KEY_VOL)) : 0.42, 0, 1);
    audio.volume = 0;

    var playing = false, failed = false, fading = null, wantResume = false;
    var items = [], cur = -2, lastP = -1, raf = 0;

    if (titleEl) titleEl.textContent = '♪ ' + (data.title || '糖城月下');
    lines.forEach(function (ln) {
      var li = document.createElement('li');
      li.className = ln.gap ? 'ly-line gap' : 'ly-line';
      li.textContent = ln.s || '';
      list.appendChild(li);
      items.push(li);
    });

    function fadeTo(target, ms, done) {
      if (fading) { clearInterval(fading); fading = null; }
      var v0 = audio.volume, t0 = Date.now();
      target = clamp(target, 0, 1);
      if (ms <= 0) { audio.volume = target; if (done) done(); return; }
      fading = setInterval(function () {
        var t = clamp((Date.now() - t0) / ms, 0, 1);
        try { audio.volume = clamp(v0 + (target - v0) * t, 0, 1); } catch (e) {}
        if (t >= 1) { clearInterval(fading); fading = null; if (done) done(); }
      }, 40);
    }

    function begin() {
      if (!wantMusic || playing || failed) return;
      playing = true;
      var pr = audio.play();
      if (pr && pr.then) {
        pr.then(function () {
          if (!wantMusic) { try { audio.pause(); } catch (e) {} playing = false; return; }
          fadeTo(vol, FADE_IN);
        }).catch(function () {
          playing = false;
          if (wantMusic) { wantMusic = false; lsSet(KEY_MUSIC, '0'); sync(); }
        });
      } else if (audio.paused) {
        playing = false;
        wantMusic = false;
        lsSet(KEY_MUSIC, '0');
        sync();
      }
    }

    function setMusic(v, user) {
      wantMusic = !!v;
      if (wantMusic) {
        if (user) lsSet(KEY_MUSIC, '1');
        begin();
      } else {
        fadeTo(0, FADE_OUT, function () { try { audio.pause(); } catch (e) {} playing = false; });
        if (user) lsSet(KEY_MUSIC, '0');
      }
      sync();
      return wantMusic;
    }

    function ensureLoop() { if (!raf && showLyrics && !collapsed) raf = requestAnimationFrame(loop); }
    function stopLoop() { if (raf) cancelAnimationFrame(raf); raf = 0; }

    function setLyrics(v, user) {
      showLyrics = !!v;
      if (showLyrics) collapsed = false;
      if (user) lsSet(KEY_LYRICS, showLyrics ? '1' : '0');
      sync();
      if (showLyrics && !collapsed) { redraw(); ensureLoop(); }
      else stopLoop();
      return showLyrics;
    }

    function setCollapsed(v) {
      collapsed = !!v;
      lsSet('zf.musicCollapsed', collapsed ? '1' : '0');
      sync();
      if (showLyrics && !collapsed) { redraw(); ensureLoop(); }
      else stopLoop();
    }

    function sync() {
      var expanded = !collapsed && showLyrics;
      card.classList.toggle('is-on', wantMusic);
      card.classList.toggle('is-expanded', expanded);
      card.classList.toggle('is-collapsed', !expanded);
      card.setAttribute('aria-hidden', collapsed ? 'true' : 'false');
      if (cardBody) cardBody.hidden = !expanded;
      if (btnMusic) {
        btnMusic.setAttribute('aria-pressed', String(wantMusic));
        btnMusic.title = wantMusic ? '背景音乐《糖城月下》：开（按 M 关）' : '背景音乐《糖城月下》：关（按 M 开）';
        btnMusic.classList.toggle('is-active', wantMusic);
      }
      if (btnLyrics) {
        btnLyrics.setAttribute('aria-pressed', String(showLyrics));
        btnLyrics.title = showLyrics ? '动态字幕：开（按 L 关）' : '动态字幕：关（按 L 开）';
        btnLyrics.classList.toggle('is-active', showLyrics);
      }
      if (cardMusic) {
        cardMusic.textContent = wantMusic ? '❚❚ 暂停' : '▶ 播放';
        cardMusic.setAttribute('aria-pressed', String(wantMusic));
      }
      if (cardLyrics) {
        cardLyrics.textContent = showLyrics ? '字幕：开' : '字幕：关';
        cardLyrics.setAttribute('aria-pressed', String(showLyrics));
      }
      if (cardCollapse) cardCollapse.textContent = expanded ? '收起' : '展开';
      if (volVal) volVal.textContent = Math.round(vol * 100) + '%';
    }

    function now() { return audio.currentTime || 0; }
    function duration() {
      var d = audio && isFinite(audio.duration) && audio.duration > 0 ? audio.duration : 0;
      return d || (lines.length ? lines[lines.length - 1].t + 8 : 0);
    }
    function find(t) {
      var lo = 0, hi = lines.length - 1, ans = -1;
      while (lo <= hi) {
        var m = (lo + hi) >> 1;
        if (lines[m].t <= t + 0.02) { ans = m; lo = m + 1; } else hi = m - 1;
      }
      return ans;
    }
    function center(instant) {
      if (cur < 0 || !list || !list.parentElement) return;
      var li = items[cur], view = list.parentElement;
      var off = li.offsetTop + li.offsetHeight / 2 - view.clientHeight / 2;
      off = clamp(off, 0, Math.max(0, list.scrollHeight - view.clientHeight));
      if (instant) {
        list.style.transition = 'none';
        list.style.transform = 'translateY(' + (-Math.round(off)) + 'px)';
        void list.offsetHeight;
        list.style.transition = '';
      } else {
        list.style.transform = 'translateY(' + (-Math.round(off)) + 'px)';
      }
    }
    function paint(t, force) {
      var idx = find(t), i;
      if (idx !== cur || force) {
        if (cur >= 0 && items[cur]) { items[cur].classList.remove('on'); items[cur].style.removeProperty('--p'); }
        for (i = 0; i < items.length; i++) items[i].classList.toggle('past', i < idx);
        cur = idx;
        lastP = -1;
        if (cur >= 0 && items[cur]) {
          items[cur].classList.add('on');
          if (curLine) curLine.textContent = lines[cur].gap ? '♪ 间奏…' : (lines[cur].s || '');
          center(false);
        } else {
          if (curLine) curLine.textContent = wantMusic ? '♪ 前奏…' : '♪ 点「播放」听《糖城月下》';
          list.style.transform = 'translateY(0px)';
        }
      }
      if (cur >= 0 && !lines[cur].gap) {
        var t0 = lines[cur].t;
        var t1 = cur + 1 < lines.length ? lines[cur + 1].t : Math.max(duration(), t0 + 4);
        var p = clamp((t - t0) / Math.max(0.2, t1 - t0), 0, 1);
        p = Math.round(p * 400) / 400;
        if (p !== lastP) {
          lastP = p;
          items[cur].style.setProperty('--p', p.toFixed(3));
          if (curLine) curLine.style.setProperty('--p', p.toFixed(3));
        }
      }
      if (barFill && bar) {
        var dur = duration();
        barFill.style.width = (dur > 0 ? clamp(t / dur, 0, 1) * 100 : 0) + '%';
      }
      if (timeEl) timeEl.textContent = fmtTime(t) + ' / ' + fmtTime(duration());
    }
    function loop() { raf = 0; if (!showLyrics || collapsed) return; paint(now(), false); raf = requestAnimationFrame(loop); }
    function redraw() { paint(now(), true); center(true); }

    // 事件
    btnMusic.addEventListener('click', function () { setMusic(!wantMusic, true); });
    btnLyrics.addEventListener('click', function () { setLyrics(!showLyrics, true); });
    if (cardMusic) cardMusic.addEventListener('click', function () { setMusic(!wantMusic, true); });
    if (cardLyrics) cardLyrics.addEventListener('click', function () { setLyrics(!showLyrics, true); });
    if (cardCollapse) cardCollapse.addEventListener('click', function () { setCollapsed(!collapsed); });
    if (volInput) {
      volInput.value = String(Math.round(vol * 100));
      volInput.addEventListener('input', function () {
        vol = clamp(Number(volInput.value) / 100 || 0, 0, 1);
        lsSet(KEY_VOL, String(vol));
        if (wantMusic && playing) fadeTo(vol, 120);
        if (volVal) volVal.textContent = Math.round(vol * 100) + '%';
      });
    }
    if (bar) {
      bar.addEventListener('click', function (e) {
        var r = bar.getBoundingClientRect(), d = duration();
        if (d > 0) audio.currentTime = clamp((e.clientX - r.left) / r.width, 0, 1) * d;
      });
    }
    audio.addEventListener('error', function () { failed = true; playing = false; wantMusic = false; sync(); });
    audio.addEventListener('loadedmetadata', function () { if (showLyrics && !collapsed) redraw(); });
    document.addEventListener('visibilitychange', function () {
      if (document.hidden) {
        if (playing && !audio.paused) { wantResume = wantMusic; fadeTo(0, FADE_OUT, function () { try { audio.pause(); } catch (e) {} playing = false; }); }
      } else if (wantResume && wantMusic) { wantResume = false; begin(); }
    });
    window.addEventListener('keydown', function (e) {
      var t = e.target;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === 'm' || e.key === 'M') { e.preventDefault(); setMusic(!wantMusic, true); }
      else if (e.key === 'l' || e.key === 'L') { e.preventDefault(); setLyrics(!showLyrics, true); }
    });
    window.addEventListener('resize', function () { if (showLyrics && !collapsed) center(true); });

    sync();
    if (showLyrics && !collapsed) { redraw(); ensureLoop(); }
    if (wantMusic) begin();

    window.ZF_MUSIC = {
      audio: audio,
      setMusic: setMusic,
      setLyrics: setLyrics,
      state: function () {
        return { music: wantMusic, playing: playing, lyrics: showLyrics, collapsed: collapsed, t: +now().toFixed(2), idx: cur, failed: failed };
      }
    };
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
