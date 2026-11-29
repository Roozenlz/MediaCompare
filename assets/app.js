/* ============================================================
   Media Compare — 交互逻辑
   图片：叠加滑条 + 缩放平移
   视频：并排 + 虚拟播放头同步 + 独立音轨
   ============================================================ */
(function () {
  'use strict';

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

  function fmtBytes(n) {
    if (!n && n !== 0) return '—';
    const u = ['B', 'KB', 'MB', 'GB'];
    let i = 0, v = n;
    while (v >= 1024 && i < u.length - 1) { v /= 1024; i++; }
    return (i === 0 ? v : v.toFixed(v < 10 ? 2 : 1)) + ' ' + u[i];
  }

  function fmtTime(sec) {
    if (!isFinite(sec) || sec < 0) sec = 0;
    const m = Math.floor(sec / 60);
    const s = Math.floor(sec % 60);
    return String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0');
  }

  /* ---------------- Toast ---------------- */

  const toastStack = $('#toastStack');
  function toast(msg, isError) {
    const el = document.createElement('div');
    el.className = 'toast' + (isError ? ' is-error' : '');
    el.textContent = msg;
    toastStack.appendChild(el);
    requestAnimationFrame(() => el.classList.add('is-on'));
    setTimeout(() => {
      el.classList.remove('is-on');
      setTimeout(() => el.remove(), 260);
    }, 2600);
  }

  /* ---------------- 状态 ---------------- */

  const state = {
    a: null,
    b: null,
    view: 'empty',       // empty | single | image | video
    fit: 'contain',      // contain | cover
    zoom: 1,
    tx: 0,
    ty: 0,
    split: 50,
    // 视频
    playing: false,
    rate: 1,
    loop: false,
    offset: { a: 0, b: 0 },   // 秒，正数 = 该轨延后起播（只在起播前设置一次）
    muted: { a: true, b: true },
    volume: { a: 0.8, b: 0.8 },
    audioMode: 'none',
    startDeltaMs: null,       // 起播差，仅用于展示
    startCorrected: false,    // 每次起播最多补一次 seek
    audioIntentAt: 0,
    audioHintShown: false,
    uiSeek: -1,
    uiTc: '',
    playStartedAt: 0,
  };

  const els = {};
  const slots = {
    a: $('.slot[data-slot="a"]'),
    b: $('.slot[data-slot="b"]'),
  };

  /* ============================================================
     素材装载
     ============================================================ */

  function guessKind(name, type) {
    if (type && type.startsWith('video')) return 'video';
    if (type && type.startsWith('image')) return 'image';
    if (/\.(mp4|webm|mov|m4v|ogv|mkv)$/i.test(name)) return 'video';
    if (/\.(png|jpe?g|webp|gif|avif|bmp|svg)$/i.test(name)) return 'image';
    return null;
  }

  function makeItem(file) {
    const kind = guessKind(file.name, file.type);
    if (!kind) return null;
    return { kind, url: URL.createObjectURL(file), name: file.name, size: file.size, file, blob: true };
  }

  // 示例素材直接用相对 URL，这样 file:// 直接双击打开也能用
  function makeUrlItem(url, name, kind) {
    return { kind, url, name, size: 0, blob: false };
  }

  function releaseItem(item) {
    if (item && item.blob && item.url) URL.revokeObjectURL(item.url);
  }

  function setSlot(key, item) {
    releaseItem(state[key]);
    state[key] = item;
    if (item && item.kind === 'image') {
      const img = new Image();
      img.onload = () => {
        if (state[key] !== item) return;
        item.width = img.naturalWidth;
        item.height = img.naturalHeight;
        renderSlots();
        renderStage();
      };
      img.src = item.url;
    }
    if (item && item.kind === 'video') {
      const v = document.createElement('video');
      v.preload = 'metadata';
      v.onloadedmetadata = () => {
        if (state[key] !== item) return;
        item.width = v.videoWidth;
        item.height = v.videoHeight;
        item.duration = v.duration;
        renderSlots();
        renderStage();
      };
      v.src = item.url;
    }
    renderSlots();
    renderStage();
  }

  function clearSlot(key) {
    releaseItem(state[key]);
    state[key] = null;
    renderSlots();
    renderStage();
  }

  /* ---------------- 槽位渲染 ---------------- */

  function slotMetaHTML(item) {
    if (!item) return '';
    const dims = item.width ? item.width + ' × ' + item.height : '';
    const extra = item.kind === 'video'
      ? (item.duration ? fmtTime(item.duration) : '')
      : '';
    return [
      '<strong title="' + item.name.replace(/"/g, '&quot;') + '">' + item.name + '</strong>',
      dims ? '<span>' + dims + '</span>' : '',
      item.size ? '<span class="dot"></span><span>' + fmtBytes(item.size) + '</span>' : '',
      extra ? '<span class="dot"></span><span>' + extra + '</span>' : '',
    ].filter(Boolean).join('');
  }

  function renderSlots() {
    ['a', 'b'].forEach((key) => {
      const slot = slots[key];
      const item = state[key];
      const body = $('.slot-body', slot);
      const preview = $('.slot-preview', slot);
      const meta = $('.slot-meta', slot);

      slot.dataset.kind = item ? item.kind : '';
      slot.classList.toggle('is-filled', !!item);
      meta.innerHTML = slotMetaHTML(item);

      if (!item) {
        body.hidden = false;
        preview.hidden = true;
        preview.innerHTML = '';
        return;
      }

      body.hidden = true;
      preview.hidden = false;
      preview.innerHTML = '';
      let node;
      if (item.kind === 'image') {
        node = document.createElement('img');
        node.src = item.url;
        node.alt = item.name;
      } else {
        node = document.createElement('video');
        node.src = item.url;
        node.muted = true;
        node.playsInline = true;
        node.preload = 'metadata';
      }
      preview.appendChild(node);
    });
  }

  /* ============================================================
     舞台视图切换
     ============================================================ */

  const stage = $('#stage');
  const modePill = $('#modePill');
  const toolbarFile = $('#toolbarFile');
  const emptyState = $('#emptyState');

  function renderStage() {
    const a = state.a, b = state.b;
    let view = 'empty';
    let note = '';

    if (a && b) {
      if (a.kind === 'image' && b.kind === 'image') view = 'image';
      else if (a.kind === 'video' && b.kind === 'video') view = 'video';
      else {
        view = 'empty';
        note = '两侧类型不一致（一边图片、一边视频），无法直接对比。';
      }
    } else if (a || b) {
      view = 'single';
    }

    const prev = state.view;
    state.view = view;

    if (prev === 'video' && view !== 'video') stopVideos();
    if (view !== 'image') resetZoom();
    if (view !== 'image' && typeof stopScan === 'function') stopScan();

    stage.dataset.view = view;

    modePill.dataset.mode = view === 'image' ? 'image' : view === 'video' ? 'video' : 'none';
    modePill.textContent = view === 'image' ? '图片 · 叠加滑条'
      : view === 'video' ? '视频 · 并排同步'
      : view === 'single' ? '单素材预览'
      : '等待素材';

    if (note) {
      emptyState.querySelector('h3').textContent = '两侧类型不一致';
      emptyState.querySelector('p').textContent = note + ' 请把两张图片或两段视频分别放到 A、B 两侧。';
      toolbarFile.textContent = '';
    } else if (view === 'empty') {
      emptyState.querySelector('h3').textContent = '先把两段素材放进来';
      emptyState.querySelector('p').textContent = '图片 × 2 → 叠加滑条对比；视频 × 2 → 并排同步播放。只放一侧时会先单独预览，方便你确认选对文件。';
      toolbarFile.textContent = '';
    } else if (view === 'single') {
      const item = a || b;
      toolbarFile.textContent = (a ? 'A：' : 'B：') + item.name;
    } else {
      toolbarFile.textContent = a.name + '  /  ' + b.name;
    }

    if (view === 'single') renderSingle();
    if (view === 'image') setupImageCompare();
    if (view === 'video') setupVideoCompare();
  }

  /* ---------------- 单素材预览 ---------------- */

  const singleScreen = $('#singleScreen');
  const singleMeta = $('#singleMeta');

  function renderSingle() {
    const item = state.a || state.b;
    if (!item) return;
    singleScreen.innerHTML = '';
    if (item.kind === 'image') {
      const img = document.createElement('img');
      img.src = item.url;
      img.alt = item.name;
      singleScreen.appendChild(img);
    } else {
      const v = document.createElement('video');
      v.src = item.url;
      v.controls = true;
      v.playsInline = true;
      v.preload = 'metadata';
      v.muted = true;
      singleScreen.appendChild(v);
      v.style.width = '100%';
      v.style.maxHeight = '62vh';
      v.style.objectFit = 'contain';
      v.style.background = '#0d1411';
    }
    singleMeta.textContent = [
      item.name,
      item.width ? item.width + ' × ' + item.height : '',
      item.size ? fmtBytes(item.size) : '',
      item.kind === 'video' && item.duration ? fmtTime(item.duration) : '',
    ].filter(Boolean).join('  ·  ');
  }

  /* ============================================================
     图片对比
     ============================================================ */

  const cmp = $('#cmp');
  const cmpViewport = $('#cmpViewport');
  const cmpStage = $('#cmpStage');
  const cmpImgA = $('#cmpImgA');
  const cmpImgB = $('#cmpImgB');
  const cmpRange = $('#cmpRange');
  const cmpMetaA = $('#cmpMetaA');
  const cmpMetaB = $('#cmpMetaB');
  const zoomReadout = $('#zoomReadout');
  const fitToggle = $('#fitToggle');

  function applySplit(v) {
    state.split = clamp(v, 0, 100);
    cmp.style.setProperty('--split', state.split + '%');
  }

  function applyZoom() {
    cmpStage.style.setProperty('--z', state.zoom);
    cmpStage.style.setProperty('--tx', state.tx + 'px');
    cmpStage.style.setProperty('--ty', state.ty + 'px');
    zoomReadout.textContent = Math.round(state.zoom * 100) + '%';
    cmpViewport.classList.toggle('is-zoomed', state.zoom > 1.001);
  }

  function resetZoom() {
    state.zoom = 1;
    state.tx = 0;
    state.ty = 0;
    if (cmpStage) applyZoom();
  }

  function setZoom(z, cx, cy) {
    const rect = cmpViewport.getBoundingClientRect();
    const centerX = rect.left + rect.width / 2;
    const centerY = rect.top + rect.height / 2;
    const px = (cx === undefined ? centerX : cx) - centerX;
    const py = (cy === undefined ? centerY : cy) - centerY;
    const nz = clamp(z, 1, 16);
    if (Math.abs(nz - state.zoom) < 1e-4) return;
    const wx = (px - state.tx) / state.zoom;
    const wy = (py - state.ty) / state.zoom;
    state.zoom = nz;
    state.tx = px - wx * nz;
    state.ty = py - wy * nz;
    if (state.zoom <= 1.001) { state.zoom = 1; state.tx = 0; state.ty = 0; }
    applyZoom();
  }

  function setupImageCompare() {
    const a = state.a, b = state.b;
    cmpImgA.src = a.url;
    cmpImgB.src = b.url;

    cmpMetaA.textContent = [a.width ? a.width + ' × ' + a.height : '', a.size ? fmtBytes(a.size) : ''].filter(Boolean).join(' · ');
    cmpMetaB.textContent = [b.width ? b.width + ' × ' + b.height : '', b.size ? fmtBytes(b.size) : ''].filter(Boolean).join(' · ');

    const arSource = a.width && a.height ? a : b;
    if (arSource.width && arSource.height) {
      cmpViewport.style.setProperty('--ar', arSource.width + ' / ' + arSource.height);
      cmpViewport.style.setProperty('--ar-n', String(arSource.width / arSource.height));
    } else {
      cmpViewport.style.removeProperty('--ar');
      cmpViewport.style.removeProperty('--ar-n');
    }

    applySplit(state.split);
    applyZoom();
    applyFitMode();

    cmpRange.value = state.split;
    cmpViewport.setAttribute('aria-label', '拖动比较 ' + a.name + ' 与 ' + b.name);
  }

  function applyFitMode() {
    const mode = state.fit;
    cmpStage.querySelectorAll('img').forEach((img) => {
      img.style.objectFit = mode === 'cover' ? 'cover' : 'contain';
    });
    fitToggle.setAttribute('aria-pressed', mode === 'cover' ? 'true' : 'false');
  }

  // 滑条
  cmpRange.addEventListener('input', () => applySplit(parseFloat(cmpRange.value)));

  // 滚轮缩放
  cmpViewport.addEventListener('wheel', (e) => {
    if (state.view !== 'image') return;
    e.preventDefault();
    const factor = Math.exp(-e.deltaY * 0.0016);
    setZoom(state.zoom * factor, e.clientX, e.clientY);
  }, { passive: false });

  // 空格 / 中键平移
  let spaceDown = false;
  let panning = false;
  let panFrom = null;

  cmpViewport.addEventListener('pointerdown', (e) => {
    if (state.view !== 'image') return;
    const wantPan = spaceDown || e.button === 1 || state.zoom > 1.001;
    if (!wantPan) return;
    e.preventDefault();
    panning = true;
    panFrom = { x: e.clientX - state.tx, y: e.clientY - state.ty };
    cmpViewport.classList.add('is-panning');
    cmpViewport.setPointerCapture(e.pointerId);
  });

  cmpViewport.addEventListener('pointermove', (e) => {
    if (!panning || !panFrom) return;
    state.tx = e.clientX - panFrom.x;
    state.ty = e.clientY - panFrom.y;
    applyZoom();
  });

  function endPan(e) {
    if (!panning) return;
    panning = false;
    panFrom = null;
    cmpViewport.classList.remove('is-panning');
    if (e && e.pointerId !== undefined) {
      try { cmpViewport.releasePointerCapture(e.pointerId); } catch (_) {}
    }
  }
  cmpViewport.addEventListener('pointerup', endPan);
  cmpViewport.addEventListener('pointercancel', endPan);
  cmpViewport.addEventListener('lostpointercapture', endPan);

  // 双击复位
  cmpViewport.addEventListener('dblclick', () => {
    if (state.view !== 'image') return;
    if (state.zoom > 1.001) resetZoom();
    else setZoom(2.5);
  });

  // 缩放按钮
  $('#zoomIn').addEventListener('click', () => setZoom(state.zoom * 1.35));
  $('#zoomOut').addEventListener('click', () => setZoom(state.zoom / 1.35));
  $('#zoomFit').addEventListener('click', resetZoom);
  $('#zoomActual').addEventListener('click', () => {
    const a = state.a;
    if (!a || !a.width) { toast('图片尺寸还没读出来'); return; }
    const rect = cmpViewport.getBoundingClientRect();
    const boxW = rect.width - 12;
    const boxH = rect.height - 12;
    const fitScale = Math.min(boxW / a.width, boxH / a.height);
    const displayedW = a.width * fitScale;
    setZoom(a.width / displayedW);
  });

  fitToggle.addEventListener('click', () => {
    state.fit = state.fit === 'cover' ? 'contain' : 'cover';
    applyFitMode();
  });

  // 自动扫描：分界线来回移动，适合展示整体差异
  let scanRAF = null;
  let scanT0 = 0;

  function stopScan() {
    if (scanRAF) cancelAnimationFrame(scanRAF);
    scanRAF = null;
    const btn = $('#scanBtn');
    if (btn) btn.setAttribute('aria-pressed', 'false');
  }

  function scanFrame(now) {
    if (state.view !== 'image') { stopScan(); return; }
    const period = 6400;
    const phase = ((now - scanT0) % period) / period;
    const eased = (1 - Math.cos(phase * Math.PI * 2)) / 2;   // 0→1→0 平滑往返
    applySplit(eased * 100);
    cmpRange.value = state.split;
    scanRAF = requestAnimationFrame(scanFrame);
  }

  $('#scanBtn').addEventListener('click', (e) => {
    const btn = e.currentTarget;
    if (scanRAF) { stopScan(); return; }
    btn.setAttribute('aria-pressed', 'true');
    scanT0 = performance.now();
    scanRAF = requestAnimationFrame(scanFrame);
  });

  // 手动拖动分界线时停止自动扫描
  ['pointerdown', 'wheel', 'keydown'].forEach((evt) => {
    cmpViewport.addEventListener(evt, () => { if (scanRAF) stopScan(); }, { passive: true });
  });

  /* ============================================================
     视频对比
     —— 只负责「同时起播」，播放过程中不干预任何 video 元素。
        逐帧改 currentTime / playbackRate 会让解码器不断重新找关键帧，
        4K HEVC 素材上直接表现为卡死。两条轨天然漂移只有几毫秒，
        没必要用播放卡顿去换那 5ms。
     ============================================================ */

  const videoA = $('#videoA');
  const videoB = $('#videoB');
  const transport = $('#transport');
  const playBtn = $('#playBtn');
  const seek = $('#seek');
  const timecode = $('#timecode');
  const syncChip = $('#syncChip');
  const loopBtn = $('#loopBtn');

  const trackEls = {
    a: { video: videoA, screen: $('#vScreenA'), meta: $('#vMetaA'), title: $('#vtTitleA') },
    b: { video: videoB, screen: $('#vScreenB'), meta: $('#vMetaB'), title: $('#vtTitleB') },
  };

  function applyAudio() {
    [['a', videoA], ['b', videoB]].forEach(([key, v]) => {
      const muted = state.muted[key];
      v.muted = muted || state.volume[key] <= 0.001;
      v.volume = clamp(state.volume[key], 0, 1);
    });
    $$('.mute-btn').forEach((btn) => {
      const key = btn.dataset.mute;
      btn.dataset.muted = state.muted[key] ? 'true' : 'false';
      btn.setAttribute('aria-pressed', state.muted[key] ? 'true' : 'false');
    });
    $$('[data-audio]').forEach((btn) => {
      btn.setAttribute('aria-pressed', btn.dataset.audio === state.audioMode ? 'true' : 'false');
    });
  }

  // 用户点击 = 有效手势，必须在这个同步调用栈里 play()，否则浏览器拒绝有声播放
  function unlockAudio() {
    state.audioIntentAt = performance.now();
    if (!state.playing) return;
    [['a', videoA], ['b', videoB]].forEach(([key, v]) => {
      if (!v.src || v.muted) return;
      const pr = v.play();
      if (pr && pr.catch) {
        pr.catch((err) => {
          if (err && err.name === 'NotAllowedError') {
            v.muted = true;
            state.muted[key] = true;
            applyAudio();
            v.play().catch(() => {});
          }
        });
      }
    });
  }

  function setAudioMode(mode) {
    state.audioMode = mode;
    if (mode === 'none') { state.muted.a = true; state.muted.b = true; }
    else if (mode === 'a') { state.muted.a = false; state.muted.b = true; }
    else if (mode === 'b') { state.muted.a = true; state.muted.b = false; }
    else { state.muted.a = false; state.muted.b = false; }
    applyAudio();
    unlockAudio();
  }

  function toggleMute(key) {
    state.muted[key] = !state.muted[key];
    const both = !state.muted.a && !state.muted.b;
    state.audioMode = both ? 'both'
      : !state.muted.a ? 'a'
      : !state.muted.b ? 'b'
      : 'none';
    applyAudio();
    unlockAudio();
  }

  function durOf(v) {
    return isFinite(v.duration) ? v.duration : 0;
  }

  function timelineDuration() {
    return Math.max(durOf(videoA), durOf(videoB), 0.1);
  }

  // UI 显示用的位置：跟随两者里更靠后的那条
  function currentPosition() {
    return Math.max(videoA.currentTime || 0, videoB.currentTime || 0);
  }

  function updateTransportUI() {
    const dur = timelineDuration();
    const t = currentPosition();
    const p = clamp(t / dur, 0, 1);

    // 只在数值真的变化时写 DOM，避免每帧触发布局
    const sv = Math.round(p * 1000);
    if (state.uiSeek !== sv) {
      state.uiSeek = sv;
      seek.value = sv;
      seek.style.setProperty('--p', (p * 100) + '%');
    }
    const tc = fmtTime(t) + ' / ' + fmtTime(dur);
    if (state.uiTc !== tc) {
      state.uiTc = tc;
      timecode.textContent = tc;
    }
    transport.classList.toggle('is-playing', state.playing);
  }

  /* ---------- 起播：唯一需要介入的时刻 ---------- */

  // 起播偏移：正数表示该轨延后开始，靠设置起始 currentTime 实现（只在起播前做一次）
  function applyStartOffsets() {
    const base = 0;
    [['a', videoA], ['b', videoB]].forEach(([key, v]) => {
      if (!v.src) return;
      const off = Math.max(0, state.offset[key]);
      const target = Math.min(base + off, Math.max(0, durOf(v) - 0.05));
      if (Math.abs(v.currentTime - target) > 0.02) {
        try { v.currentTime = target; } catch (_) {}
      }
    });
  }

  function playVideos() {
    if (state.view !== 'video' || state.playing) return;

    const dur = timelineDuration();
    // 停在末尾时从头开始
    if (currentPosition() >= dur - 0.08) restartVideos();

    state.playing = true;
    state.audioHintShown = false;
    state.startCorrected = false;
    transport.classList.add('is-playing');

    const t0 = performance.now();
    const pa = videoA.play();
    const pb = videoB.play();
    [pa, pb].forEach((pr) => {
      if (pr && pr.catch) {
        pr.catch((err) => {
          if (err && err.name === 'NotAllowedError') {
            // 有声播放被拦：退回静音继续，画面不能停
            [['a', videoA], ['b', videoB]].forEach(([key, v]) => {
              if (!v.src || v.muted) return;
              v.muted = true;
              state.muted[key] = true;
              applyAudio();
              const p2 = v.play();
              if (p2 && p2.catch) p2.catch(() => {});
            });
            if (!state.audioHintShown) {
              state.audioHintShown = true;
              toast('浏览器阻止了有声播放，已先静音继续；点一下喇叭即可恢复声音');
            }
          }
        });
      }
    });
    state.playStartedAt = t0;

    measureStartDelta();
    startUiTicker();
  }

  function pauseVideos() {
    if (!state.playing) return;
    state.playing = false;
    [videoA, videoB].forEach((v) => { if (!v.paused) v.pause(); });
    transport.classList.remove('is-playing');
    updateTransportUI();
    stopUiTicker();
  }

  function togglePlay() {
    if (state.playing) pauseVideos();
    else playVideos();
  }

  function restartVideos() {
    const wasPlaying = state.playing;
    state.playing = false;
    [videoA, videoB].forEach((v) => { if (!v.paused) v.pause(); });
    state.offset.a = state.offset.a;
    applyStartOffsets();
    updateTransportUI();
    if (wasPlaying) playVideos();
  }

  // 把两条轨都推到「首帧已解码」状态。只写一次 currentTime 并等 canplay/seeked，
  // 解码器在点播放之前就已经热起来，两条轨的启动速度才接近。
  function warmUp(videos) {
    return Promise.all(videos.map((v) => new Promise((resolve) => {
      if (!v.src) return resolve();
      if (v.readyState >= 3) return resolve();
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        v.removeEventListener('canplay', finish);
        v.removeEventListener('seeked', finish);
        resolve();
      };
      v.addEventListener('canplay', finish);
      v.addEventListener('seeked', finish);
      try { if (v.currentTime < 0.001) v.currentTime = 0.001; } catch (_) {}
      setTimeout(finish, 2000);
    })));
  }

  // 起播后测量一次「同时开始」的实际差距。
  // 只有差距大到肉眼可辨（>50ms）才补一次 seek，且整段播放仅此一次；
  // 之后再不碰 video，避免频繁 seek 让 4K 素材反复解关键帧而卡顿。
  const START_TOLERANCE = 0.05;

  function measureStartDelta() {
    const t0 = performance.now();
    const tick = () => {
      if (!state.playing) return;
      if (!videoA.src || !videoB.src) return;
      const ready = videoA.currentTime > 0 && videoB.currentTime > 0
        && videoA.readyState >= 2 && videoB.readyState >= 2;
      const elapsed = performance.now() - t0;

      if (!ready && elapsed < 600) { requestAnimationFrame(tick); return; }

      const ta = videoA.currentTime - state.offset.a;
      const tb = videoB.currentTime - state.offset.b;
      let ms = Math.round(Math.abs(ta - tb) * 1000);

      if (Math.abs(ta - tb) > START_TOLERANCE && !state.startCorrected) {
        state.startCorrected = true;
        // 让落后的那条直接跳到快的那条的时间点：一次性对齐，之后各自自由播放
        const lead = ta >= tb ? videoA : videoB;
        const lag = lead === videoA ? videoB : videoA;
        try { lag.currentTime = lead.currentTime; } catch (_) {}
        setTimeout(() => {
          if (!state.playing) return;
          const d = Math.abs((videoA.currentTime - state.offset.a) - (videoB.currentTime - state.offset.b));
          state.startDeltaMs = Math.round(d * 1000);
          syncChip.textContent = '起播差 ' + state.startDeltaMs + 'ms';
          syncChip.classList.toggle('is-warn', state.startDeltaMs > 50);
        }, 260);
        return;
      }

      state.startDeltaMs = ms;
      syncChip.textContent = '起播差 ' + ms + 'ms';
      syncChip.classList.toggle('is-warn', ms > 50);
    };
    requestAnimationFrame(tick);
  }

  /* ---------- UI 更新循环：只读，不写 video ---------- */

  let uiRAF = null;

  function uiTick() {
    if (!state.playing) return;
    updateTransportUI();

    // 两条都放完了才停
    const dur = timelineDuration();
    if (currentPosition() >= dur - 0.06) {
      const busy = [videoA, videoB].some((v) => v.src && !v.paused && !v.ended
        && durOf(v) > 0 && v.currentTime < durOf(v) - 0.06);
      if (!busy) {
        if (state.loop) {
          restartVideos();
          if (!state.playing) playVideos();
        } else {
          state.playing = false;
          transport.classList.remove('is-playing');
          syncChip.textContent = '播放结束';
          syncChip.classList.remove('is-warn');
          updateTransportUI();
          return;
        }
      }
    } else if (videoA.paused && videoB.paused && state.playing) {
      // 两条都意外停住（解码错误等），恢复播放状态
      state.playing = false;
      transport.classList.remove('is-playing');
      updateTransportUI();
      return;
    }

    uiRAF = requestAnimationFrame(uiTick);
  }

  function startUiTicker() {
    stopUiTicker();
    uiRAF = requestAnimationFrame(uiTick);
  }

  function stopUiTicker() {
    if (uiRAF) cancelAnimationFrame(uiRAF);
    uiRAF = null;
  }

  /* ---------- 用户主动操作：允许 seek ---------- */

  // 拖进度条：先把两条都 seek 到同一时间点，等真正的落点确定后再拉平一次。
  // 4K HEVC 的关键帧间隔大，单次 seek 的落点本身就不准，所以必须按「实际落点」对齐，
  // 而不能假设写的 currentTime 就是最终位置。
  function seekTo(t) {
    const dur = timelineDuration();
    const target = clamp(t, 0, dur);
    const wasPlaying = state.playing;
    if (wasPlaying) {
      state.playing = false;
      [videoA, videoB].forEach((v) => { if (!v.paused) v.pause(); });
      stopUiTicker();
    }

    const tracks = [['a', videoA], ['b', videoB]].filter(([, v]) => v.src);
    const waits = tracks.map(([key, v]) => new Promise((resolve) => {
      const off = Math.max(0, state.offset[key]);
      const vt = clamp(target + off, 0, Math.max(0, durOf(v) - 0.03));
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        v.removeEventListener('seeked', finish);
        resolve();
      };
      v.addEventListener('seeked', finish);
      try { v.currentTime = vt; } catch (_) { finish(); }
      setTimeout(finish, 900);
    }));

    Promise.all(waits).then(() => {
      alignToLead();
      updateTransportUI();
      if (wasPlaying) playVideos();
    });
  }

  // 把两条轨按「实际落点」拉到同一位置：以靠后的那条为基准，让另一条再 seek 一次。
  function alignToLead() {
    const a = videoA, b = videoB;
    if (!a.src || !b.src) return;
    const ta = a.currentTime - state.offset.a;
    const tb = b.currentTime - state.offset.b;
    const diff = tb - ta;
    if (Math.abs(diff) < 0.02) return;   // 已经足够齐
    const lead = diff > 0 ? b : a;
    const lag = diff > 0 ? a : b;
    const lagKey = lead === b ? 'a' : 'b';
    const leadKey = lead === b ? 'b' : 'a';
    const target = lead.currentTime - state.offset[leadKey] + state.offset[lagKey];
    try { lag.currentTime = clamp(target, 0, Math.max(0, durOf(lag) - 0.03)); } catch (_) {}
  }

  function stopVideos() {
    state.playing = false;
    stopUiTicker();
    transport.classList.remove('is-playing');
    [videoA, videoB].forEach((v) => {
      try { v.pause(); } catch (_) {}
      v.removeAttribute('src');
      v.load();
    });
    state.offset.a = 0;
    state.offset.b = 0;
    state.uiSeek = -1;
    state.uiTc = '';
    updateOffsetOutputs();
  }

  function updateOffsetOutputs() {
    $('#offsetA').textContent = (state.offset.a >= 0 ? '+' : '') + Math.round(state.offset.a * 1000) + ' ms';
    $('#offsetB').textContent = (state.offset.b >= 0 ? '+' : '') + Math.round(state.offset.b * 1000) + ' ms';
  }

  function setupVideoCompare() {
    const a = state.a, b = state.b;
    if (videoA.src !== a.url) videoA.src = a.url;
    if (videoB.src !== b.url) videoB.src = b.url;

    trackEls.a.title.textContent = 'A · 处理前';
    trackEls.b.title.textContent = 'B · 处理后';

    trackEls.a.meta.textContent = [
      a.width ? a.width + ' × ' + a.height : '',
      a.duration ? fmtTime(a.duration) : '',
      a.size ? fmtBytes(a.size) : '',
    ].filter(Boolean).join('  ·  ');
    trackEls.b.meta.textContent = [
      b.width ? b.width + ' × ' + b.height : '',
      b.duration ? fmtTime(b.duration) : '',
      b.size ? fmtBytes(b.size) : '',
    ].filter(Boolean).join('  ·  ');

    trackEls.a.screen.querySelector('.vtrack-placeholder').style.display = 'none';
    trackEls.b.screen.querySelector('.vtrack-placeholder').style.display = 'none';

    // 轨宽交给 flex 按视频自然比例决定；这里只把最长边的比例记下来，供窄屏兜底
    const grid = $('.video-grid');
    if (grid) grid.style.removeProperty('grid-template-columns');

    state.uiSeek = -1;
    state.uiTc = '';
    state.startDeltaMs = null;
    syncChip.textContent = '同时起播';
    syncChip.classList.remove('is-warn');

    applyAudio();
    applyStartOffsets();
    updateOffsetOutputs();
    updateTransportUI();

    // 素材一就位就开始预热解码器（此时不需要用户手势，因为还是静音状态）
    warmUp([videoA, videoB]);
  }

  videoA.addEventListener('loadedmetadata', () => {
    if (state.view === 'video' && state.a) {
      if (!state.a.duration) {
        state.a.duration = videoA.duration;
        state.a.width = videoA.videoWidth;
        state.a.height = videoA.videoHeight;
      }
      updateTransportUI();
    }
  });
  videoB.addEventListener('loadedmetadata', () => {
    if (state.view === 'video' && state.b) {
      if (!state.b.duration) {
        state.b.duration = videoB.duration;
        state.b.width = videoB.videoWidth;
        state.b.height = videoB.videoHeight;
      }
      updateTransportUI();
    }
  });

  playBtn.addEventListener('click', togglePlay);

  seek.addEventListener('input', () => {
    seekTo((parseFloat(seek.value) / 1000) * timelineDuration());
  });

  loopBtn.addEventListener('click', () => {
    state.loop = !state.loop;
    loopBtn.setAttribute('aria-pressed', state.loop ? 'true' : 'false');
    [videoA, videoB].forEach((v) => { v.loop = false; });
  });

  $('#resyncBtn').addEventListener('click', () => {
    restartVideos();
    if (!state.playing) playVideos();
    toast('已从起点同时重播');
  });

  $$('[data-rate]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.rate = parseFloat(btn.dataset.rate);
      $$('[data-rate]').forEach((b) => b.setAttribute('aria-pressed', b === btn ? 'true' : 'false'));
      [videoA, videoB].forEach((v) => { v.playbackRate = state.rate; });
    });
  });

  $$('[data-audio]').forEach((btn) => {
    btn.addEventListener('click', () => setAudioMode(btn.dataset.audio));
  });

  $$('.mute-btn').forEach((btn) => {
    btn.addEventListener('click', () => toggleMute(btn.dataset.mute));
  });

  $$('[data-vol]').forEach((input) => {
    input.addEventListener('input', () => {
      const key = input.dataset.vol;
      state.volume[key] = clamp(parseFloat(input.value) / 100, 0, 1);
      if (state.volume[key] > 0 && state.muted[key]) { state.muted[key] = false; }
      applyAudio();
      const out = $('[data-volout="' + key + '"]');
      if (out) out.textContent = Math.round(state.volume[key] * 100);
    });
  });

  $$('[data-offset]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const key = btn.dataset.trackOff;
      const delta = parseFloat(btn.dataset.offset) / 1000;
      state.offset[key] = clamp(state.offset[key] + delta, 0, 5);
      updateOffsetOutputs();
      restartVideos();
    });
  });

  /* ============================================================
     示例素材
     ============================================================ */

  function loadDemoImages() {
    setSlot('a', makeUrlItem('assets/demo/before.jpg', '示例 · 处理前.jpg', 'image'));
    setSlot('b', makeUrlItem('assets/demo/after.jpg', '示例 · 处理后.jpg', 'image'));
    toast('已载入示例图片，拖动分界线对比细节');
  }

  function loadDemoVideos() {
    setSlot('a', makeUrlItem('assets/demo/clip-before.mp4', '示例 · 处理前.mp4', 'video'));
    setSlot('b', makeUrlItem('assets/demo/clip-after.mp4', '示例 · 处理后.mp4', 'video'));
    toast('已载入示例视频，点播放查看同步效果');
  }

  /* ============================================================
     槽位交互
     ============================================================ */

  Object.entries(slots).forEach(([key, slot]) => {
    const body = $('.slot-body', slot);
    const input = $('.slot-input', slot);

    body.addEventListener('click', () => input.click());
    body.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); input.click(); }
    });

    input.addEventListener('change', () => {
      const file = input.files && input.files[0];
      if (!file) return;
      const item = makeItem(file);
      if (!item) { toast('不支持的文件类型：' + file.name, true); input.value = ''; return; }
      setSlot(key, item);
      input.value = '';
    });

    $('.slot-clear', slot).addEventListener('click', (e) => {
      e.stopPropagation();
      clearSlot(key);
    });

    slot.addEventListener('dragover', (e) => {
      e.preventDefault();
      slot.classList.add('is-dragover');
    });
    slot.addEventListener('dragleave', () => slot.classList.remove('is-dragover'));
    slot.addEventListener('drop', (e) => {
      e.preventDefault();
      slot.classList.remove('is-dragover');
      hideVeil();

      const files = Array.from(e.dataTransfer.files || []);
      if (!files.length) return;

      // 拖了多个文件 → 交给统一的排序分配（这里不 stopPropagation，
      // 否则页面级 drop 收不到，两个文件只会进一个槽）
      if (files.length > 1) {
        const items = files.map(makeItem).filter(Boolean);
        if (!items.length) { toast('这些文件不是受支持的图片或视频', true); return; }
        distributeItems(items);
        e.stopPropagation();
        return;
      }

      e.stopPropagation();
      const item = makeItem(files[0]);
      if (!item) { toast('不支持的文件类型：' + files[0].name, true); return; }
      setSlot(key, item);
    });
  });

  $('#swapBtn').addEventListener('click', () => {
    pauseVideos();
    const tmp = state.a;
    state.a = state.b;
    state.b = tmp;
    renderSlots();
    renderStage();
    toast('已交换两侧素材');
  });

  $('#btnResetAll').addEventListener('click', () => {
    clearSlot('a');
    clearSlot('b');
    toast('已清空');
  });

  $('#btnLoadDemo').addEventListener('click', loadDemoImages);
  $('#btnLoadDemoVideo').addEventListener('click', loadDemoVideos);

  /* ---------------- 多文件分配：按文件名排序决定左右 ---------------- */

  // 文件名自然排序：把数字按数值比较，2.jpg 排在 10.jpg 前面
  const naturalCompare = (x, y) => x.localeCompare(y, 'zh-Hans-CN', { numeric: true, sensitivity: 'base' });

  function sortByName(items) {
    return items.slice().sort((p, q) => naturalCompare(p.name, q.name));
  }

  // 两个以上文件：按文件名排序，取同一类型的前两个分别进 A / B
  function distributeItems(items) {
    const sorted = sortByName(items);

    if (sorted.length === 1) {
      const item = sorted[0];
      const target = !state.a ? 'a' : !state.b ? 'b' : (state.a.kind === item.kind ? 'b' : 'a');
      setSlot(target, item);
      toast('已放入 ' + target.toUpperCase() + ' 侧');
      return;
    }

    // 图片和视频混在一起时优先用数量更多的那一类，避免出现一边图片一边视频
    const countBy = { image: 0, video: 0 };
    sorted.forEach((it) => { countBy[it.kind] += 1; });
    const kind = countBy.video > countBy.image ? 'video' : 'image';
    const picked = sorted.filter((it) => it.kind === kind);
    const dropped = sorted.length - picked.length;

    if (picked.length >= 2) {
      setSlot('a', picked[0]);
      setSlot('b', picked[1]);
      let msg = '按文件名排序：' + picked[0].name + ' → A，' + picked[1].name + ' → B';
      if (dropped > 0) msg += '（已跳过 ' + dropped + ' 个类型不同的文件）';
      toast(msg);
      if (picked.length > 2) {
        setTimeout(() => toast('只放入前两个，其余 ' + (picked.length - 2) + ' 个已忽略'), 900);
      }
    } else {
      // 同类不足两个：保持原样放进 A / B，交给舞台提示类型不一致
      setSlot('a', sorted[0]);
      if (sorted[1]) setSlot('b', sorted[1]);
      toast('两侧类型不同，已按文件名顺序放入，但不会进入对比');
    }
  }

  /* ---------------- 全页面拖放 ---------------- */

  const veil = $('#dropVeil');
  let dragDepth = 0;

  function showVeil() { veil.classList.add('is-on'); }
  function hideVeil() { veil.classList.remove('is-on'); dragDepth = 0; }

  window.addEventListener('dragenter', (e) => {
    if (!e.dataTransfer || !Array.from(e.dataTransfer.types || []).includes('Files')) return;
    dragDepth++;
    showVeil();
  });
  window.addEventListener('dragover', (e) => {
    if (!e.dataTransfer || !Array.from(e.dataTransfer.types || []).includes('Files')) return;
    e.preventDefault();
  });
  window.addEventListener('dragleave', (e) => {
    dragDepth--;
    if (dragDepth <= 0) hideVeil();
  });
  window.addEventListener('drop', (e) => {
    e.preventDefault();
    hideVeil();
    const files = Array.from(e.dataTransfer.files || []);
    if (!files.length) return;
    const items = files.map(makeItem).filter(Boolean);
    if (!items.length) { toast('这些文件不是受支持的图片或视频', true); return; }
    distributeItems(items);
  });

  /* ---------------- 灯箱 ---------------- */

  const lightbox = $('#lightbox');
  const lightboxImg = $('#lightboxImg');
  const lightboxCap = $('#lightboxCap');

  function openLightbox(item) {
    if (!item || item.kind !== 'image') return;
    lightboxImg.src = item.url;
    lightboxCap.textContent = item.name + (item.width ? '  ·  ' + item.width + ' × ' + item.height : '');
    lightbox.classList.add('is-on');
  }
  function closeLightbox() {
    lightbox.classList.remove('is-on');
    lightboxImg.removeAttribute('src');
  }
  $('#lightboxClose').addEventListener('click', closeLightbox);
  lightbox.addEventListener('click', (e) => { if (e.target === lightbox) closeLightbox(); });
  $('#viewA').addEventListener('click', () => openLightbox(state.a));
  $('#viewB').addEventListener('click', () => openLightbox(state.b));

  /* ---------------- 键盘 ---------------- */

  function isTyping(e) {
    const t = e.target;
    if (!t) return false;
    const tag = (t.tagName || '').toLowerCase();
    return tag === 'input' || tag === 'textarea' || tag === 'select' || t.isContentEditable;
  }

  window.addEventListener('keydown', (e) => {
    if (lightbox.classList.contains('is-on')) {
      if (e.key === 'Escape') closeLightbox();
      return;
    }
    if (isTyping(e)) return;

    if (e.code === 'Space') {
      if (state.view === 'video') { e.preventDefault(); togglePlay(); }
      else if (state.view === 'image') { spaceDown = true; if (!e.repeat) cmpViewport.classList.add('is-panning'); e.preventDefault(); }
      return;
    }

    if (e.key === 'Escape') { resetZoom(); return; }

    if (state.view === 'video') {
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault();
        const step = (e.shiftKey ? 1 : 1 / 30) * (e.key === 'ArrowLeft' ? -1 : 1);
        seekTo(currentPosition() + step);
      }
      if (e.key === 'm' || e.key === 'M') toggleMute('a');
      if (e.key === 'n' || e.key === 'N') toggleMute('b');
    }

    if (state.view === 'image') {
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault();
        const step = e.shiftKey ? 5 : 1;
        applySplit(state.split + (e.key === 'ArrowLeft' ? -step : step));
        cmpRange.value = state.split;
      }
      if (e.key === '0') resetZoom();
      if (e.key === '1') setZoom(1);
    }
  });

  window.addEventListener('keyup', (e) => {
    if (e.code === 'Space') { spaceDown = false; cmpViewport.classList.remove('is-panning'); }
  });

  window.addEventListener('blur', () => {
    spaceDown = false;
    cmpViewport.classList.remove('is-panning');
  });

  /* ---------------- 窗口尺寸变化 ---------------- */

  let resizeTimer = null;
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      if (state.view === 'image') { updateTransportUISafe(); }
    }, 160);
  });

  function updateTransportUISafe() {
    try { updateTransportUI(); } catch (_) {}
  }

  /* ---------------- 首屏示例对比 ---------------- */

  $$('[data-demo-compare]').forEach((fig) => {
    const pic = $('.demo-cmp__pic', fig);
    const range = $('.cmp-range', fig);
    if (!pic || !range) return;
    const apply = () => pic.style.setProperty('--split', clamp(parseFloat(range.value), 0, 100) + '%');
    range.addEventListener('input', apply);
    apply();
  });

  /* ---------------- 初始化 ---------------- */

  renderSlots();
  renderStage();
  applySplit(50);
  applyAudio();
  updateOffsetOutputs();
  updateTransportUISafe();
})();
