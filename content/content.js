/**
 * content.js - Bilibili Transparent PiP 核心内容脚本
 *
 * 关键修复：requestWindow() 必须在同步用户手势上下文中调用，
 * 不能放在 async/await 之后。增加了 overlay 降级方案。
 */
(function () {
  'use strict';
  const TAG = '[BTP]';

  // ============================================================
  // 状态
  // ============================================================
  let videoElement = null;
  let originalParent = null;
  let originalNextSibling = null;
  let placeholder = null;
  let pipWindow = null;
  let pipUI = null;
  let customBtn = null;
  let floatWrapper = null;
  let playerObserver = null;
  let pagehideHandler = null;
  let overlayMode = null; // 降级浮层
  let forceOverlay = true; // 用户偏好：强制使用浮层（无顶栏），默认开启

  const PLAYER_SEL = ['#bilibili-player', '.bpx-player-container', '#playerWrap'];
  const VIDEO_SEL = [
    '.bpx-player-video-wrap video', '.bpx-player-container video',
    '#bilibili-player video', '#playerWrap video',
  ];
  const CTRL_SEL = [
    '.bpx-player-control-bottom-right', '.bpx-player-control-bottom',
    '.bpx-player-control-entity', '.bpx-player-control-wrap',
  ];

  const isDocPipAvailable = typeof window.documentPictureInPicture !== 'undefined';
  console.log(TAG, '脚本加载 | docPip:', isDocPipAvailable);

  // 钩住原生 requestPictureInPicture：当启用无顶栏（forceOverlay）时，接管为浮层
  (function hookNativePiP() {
    try {
      if (!HTMLVideoElement || !HTMLVideoElement.prototype) return;
      const proto = HTMLVideoElement.prototype;
      if (proto.__btp_hooked) return;
      const orig = proto.requestPictureInPicture;
      if (typeof orig !== 'function') return;
      proto.requestPictureInPicture = function () {
        if (forceOverlay) {
          try { activateOverlay(this); } catch (e) { console.warn(TAG, 'overlay 激活失败:', e); }
          return Promise.reject(new DOMException('Overridden by BTP', 'AbortError'));
        }
        return orig.apply(this, arguments);
      };
      Object.defineProperty(proto.requestPictureInPicture, 'name', { value: 'requestPictureInPicture' });
      proto.__btp_hooked = true;
      console.log(TAG, '已钩住原生 requestPictureInPicture');
    } catch (e) { console.warn(TAG, 'hook 原生 PiP 失败:', e); }
  })();

  // ============================================================
  // 工具
  // ============================================================
  function q(sels, root) {
    for (const s of sels) {
      try { const el = (root || document).querySelector(s); if (el) return el; } catch (_) {}
    }
    return null;
  }

  function findVideo() {
    for (const s of VIDEO_SEL) {
      try { const v = document.querySelector(s); if (v) return v; } catch (_) {}
    }
    let best = null, bestA = 0;
    for (const v of document.querySelectorAll('video')) {
      const r = v.getBoundingClientRect(), a = r.width * r.height;
      if (a > bestA) { best = v; bestA = a; }
    }
    return best;
  }

  // ============================================================
  // 按钮点击 —— 核心修复在这里
  // ============================================================
  const SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor">' +
    '<path d="M19 11h-8v6h8v-6zm4 8V4.98C23 3.88 22.1 3 21 3H3c-1.1 0-2 .88-2 1.98V19c0 1.1.9 2 2 2h18c1.1 0 2-.9 2-2zm-2 .02H3V4.97h18v14.05z"/>' +
    '<circle cx="17" cy="14" r="1.5" opacity="0.6"/></svg>';

  function onBtnClick(e) {
    e.preventDefault();
    e.stopPropagation();
    console.log(TAG, '按钮点击 | pipWindow:', !!pipWindow, '| overlay:', !!overlayMode);

    // 如果已激活则关闭
    if (pipWindow || overlayMode) {
      closePip();
      return;
    }

    // 检查视频
    const video = findVideo();
    if (!video) { showToast('请先播放视频，再点击此按钮'); return; }
    if (video.readyState < 2) { showToast('视频加载中，请稍后再点'); return; }

    console.log(TAG, '视频就绪 | readyState:', video.readyState, '| size:', video.videoWidth, 'x', video.videoHeight);

    // 若强制浮层，直接走浮层
    if (forceOverlay) {
      activateOverlay(video);
      return;
    }

    // 尝试 documentPictureInPicture
    if (isDocPipAvailable) {
      console.log(TAG, '同步调用 requestWindow()...');
      let pipPromise;
      try {
        // ★ 关键：在同步手势中调用，不使用 await ★
        pipPromise = window.documentPictureInPicture.requestWindow({
          width: Math.min(video.videoWidth || 640, 800),
          height: Math.min(video.videoHeight || 360, 450),
        });
        console.log(TAG, 'requestWindow() 返回:', typeof pipPromise);
      } catch (err) {
        console.error(TAG, 'requestWindow 同步异常:', err.message);
        showToast('PiP 失败，使用浮层模式');
        activateOverlay(video);
        return;
      }

      // 异步处理结果（此时已离开手势上下文，但 window 已请求成功）
      Promise.resolve(pipPromise).then(win => {
        console.log(TAG, 'PiP 窗口已创建');
        setupPip(win, video);
      }).catch(err => {
        console.error(TAG, 'PiP Promise reject:', err.message);
        showToast('PiP 创建失败，切换到浮层');
        activateOverlay(video);
      });
    } else {
      console.log(TAG, 'docPip 不可用');
      activateOverlay(video);
    }
  }

  // ============================================================
  // PiP 窗口设置
  // ============================================================
  function setupPip(win, video) {
    pipWindow = win;
    videoElement = video;
    originalParent = video.parentNode;
    originalNextSibling = video.nextSibling;

    // 占位
    placeholder = document.createElement('div');
    placeholder.className = 'btp-pip-placeholder';
    placeholder.innerHTML = '<div style="text-align:center;color:#999;font-size:14px;padding:20px;">' +
      '<div style="font-size:28px;margin-bottom:8px;">\u{1F4FA}</div>' +
      '\u89C6\u9891\u5728\u900F\u660E\u753B\u4E2D\u753B</div>';
    if (originalParent) originalParent.insertBefore(placeholder, video);

    // 读取已保存的透明度并构建 UI（支持纯净模式）
    chrome.storage.sync.get(['pipOpacity', 'pipPure'], (stored) => {
      const opacity = stored.pipOpacity !== undefined ? stored.pipOpacity : 1.0;
      const pure = stored.pipPure !== false; // 缺省启用纯净模式
      try {
        pipUI = buildPipUI(pipWindow, video, opacity, pure);
        console.log(TAG, 'PiP UI 构建完成 | pure:', pure);
      } catch (err) {
        console.error(TAG, 'buildPipUI 异常:', err);
      }
    });

    if (customBtn) customBtn.classList.add('btp-pip-active');

    // 事件
    pagehideHandler = () => cleanupPip();
    pipWindow.addEventListener('pagehide', pagehideHandler);

    const onLeave = () => { cleanupPip(); window.documentPictureInPicture.removeEventListener('leave', onLeave); };
    window.documentPictureInPicture.addEventListener('leave', onLeave);

    chrome.storage.onChanged.addListener(onStorageChanged);
    document.addEventListener('fullscreenchange', onFullscreen);
    startVideoObserver();
    console.log(TAG, 'PiP 就绪');
  }

  // ============================================================
  // Overlay 降级模式（不需要 PiP API）
  // ============================================================
  function activateOverlay(video) {
    console.log(TAG, '启动浮层降级模式');

    const overlay = document.createElement('div');
    overlay.id = 'btp-overlay';
    overlay.style.cssText =
      'position:fixed;bottom:20px;right:20px;z-index:2147483647;' +
      'width:420px;min-width:260px;border-radius:10px;overflow:hidden;' +
      'box-shadow:0 4px 24px rgba(0,0,0,0.6);background:#000;';

    // 视频区域
    const videoWrap = document.createElement('div');
    videoWrap.style.cssText = 'width:100%;position:relative;';

    // 使用 captureStream 创建镜像视频
    const mirrorVideo = document.createElement('video');
    mirrorVideo.muted = true;
    mirrorVideo.playsInline = true;
    mirrorVideo.style.cssText = 'width:100%;height:auto;display:block;background:#000;user-select:none;';
    try {
      const stream = video.captureStream();
      mirrorVideo.srcObject = stream;
      mirrorVideo.play().catch(() => {});
    } catch (err) {
      console.warn(TAG, 'captureStream 失败:', err);
      // 降级：直接显示提示
      mirrorVideo.poster = '';
      const fallback = document.createElement('div');
      fallback.style.cssText =
        'width:100%;aspect-ratio:16/9;display:flex;align-items:center;justify-content:center;' +
        'background:#111;color:#888;font-size:13px;';
      fallback.textContent = '\u65E0\u6CD5\u955C\u50CF\u89C6\u9891\uFF0C\u4EC5\u63D0\u4F9B\u900F\u660E\u5EA6\u63A7\u5236';
      videoWrap.appendChild(fallback);
    }
    videoWrap.appendChild(mirrorVideo);

    // 样式注入：细进度条 & 滑块样式
    if (!document.getElementById('btp-overlay-style')) {
      const st = document.createElement('style');
      st.id = 'btp-overlay-style';
      st.textContent = `
        #btp-overlay input[type="range"].btp-progress{appearance:none;-webkit-appearance:none;height:3px;background:#666;border-radius:2px;outline:none}
        #btp-overlay input[type="range"].btp-progress::-webkit-slider-thumb{appearance:none;-webkit-appearance:none;width:14px;height:14px;border-radius:50%;background:#fff;border:none;box-shadow:0 0 0 2px rgba(0,0,0,0.2)}
        #btp-overlay .btp-icon{width:28px;height:28px;display:inline-flex;align-items:center;justify-content:center;color:#fff;opacity:.9;cursor:pointer;border:none;background:none}
        #btp-overlay .btp-icon:hover{opacity:1}
        #btp-overlay .btp-bottom{position:absolute;left:8px;right:8px;bottom:8px;display:flex;align-items:center;gap:10px;padding:0;background:transparent}
        #btp-overlay .btp-top{display:flex;align-items:center;justify-content:flex-end;padding:6px 8px;background:transparent;color:#fff;font-size:13px;position:absolute;top:0;left:0;right:0}
        #btp-overlay .btp-link{display:inline-flex;align-items:center;gap:6px;color:#fff;text-decoration:none;opacity:.9}
        #btp-overlay .btp-link:hover{opacity:1}
        /* 悬停显示控制 */
        #btp-overlay .btp-bottom, #btp-overlay .btp-top, #btp-overlay .btp-progress { opacity: 0; transition: opacity .2s ease; }
        #btp-overlay.controls-visible .btp-bottom, #btp-overlay.controls-visible .btp-top, #btp-overlay.controls-visible .btp-progress { opacity: 1; }
        #btp-overlay .btp-progress{ position:absolute; left:8px; right:8px; bottom:40px; }
      `;
      document.head.appendChild(st);
    }

    // 顶部栏（仅一个关闭按钮，浮于右上）
    const topBar = document.createElement('div');
    topBar.id = 'btp-topbar';
    topBar.className = 'btp-top';
    const closeBtn = document.createElement('button');
    closeBtn.className = 'btp-icon';
    closeBtn.innerHTML = '✕';
    closeBtn.title = '\u5173\u95ED';
    closeBtn.addEventListener('click', () => {
      try { mirrorVideo.pause(); mirrorVideo.srcObject = null; } catch (_) {}
      try {
        video.removeEventListener('play', onPlay);
        video.removeEventListener('pause', onPause);
        video.removeEventListener('timeupdate', onTime);
        video.removeEventListener('durationchange', onDuration);
        video.removeEventListener('loadedmetadata', onDuration);
      } catch (_) {}
      overlay.remove();
      overlayMode = null;
      if (customBtn) customBtn.classList.remove('btp-pip-active');
    });
    topBar.append(closeBtn);

    // 细进度条（移动到底部，放在视频与底部按钮之间）
    const progressWrap = document.createElement('div');
    progressWrap.style.cssText = 'padding:0 12px;';
    const seekBar = document.createElement('input');
    seekBar.type = 'range';
    seekBar.min = '0';
    seekBar.max = String(Math.floor(video.duration) || 0);
    seekBar.value = String(Math.floor(video.currentTime) || 0);
    seekBar.step = '1';
    seekBar.className = 'btp-progress';
    progressWrap.appendChild(seekBar);

    // 底部按钮栏
    const bottomBar = document.createElement('div');
    bottomBar.id = 'btp-bottombar';
    bottomBar.className = 'btp-bottom';

    const back10Btn = document.createElement('button');
    back10Btn.className = 'btp-icon';
    back10Btn.textContent = '↺10';

    const playPauseBtn = document.createElement('button');
    playPauseBtn.className = 'btp-icon';
    playPauseBtn.textContent = video.paused ? '▶' : '⏸';

    const fwd10Btn = document.createElement('button');
    fwd10Btn.className = 'btp-icon';
    fwd10Btn.textContent = '10↻';

    // 透明度直接展示（黑白样式）
    const opacitySlider = document.createElement('input');
    opacitySlider.type = 'range'; opacitySlider.min = '0.1'; opacitySlider.max = '1.0'; opacitySlider.step = '0.1'; opacitySlider.value = '1.0';
    opacitySlider.style.cssText = 'width:140px;accent-color:#ffffff;cursor:pointer;';
    const opacityVal = document.createElement('span');
    opacityVal.style.cssText = 'color:#ffffff;font-size:12px;font-weight:600;min-width:36px;text-align:right;';
    opacityVal.textContent = '100%';

    // 统一更新逻辑
    const updateOpacity = (v) => {
      if (!isFinite(v)) return;
      v = Math.max(0.1, Math.min(1.0, v));
      videoWrap.style.opacity = String(v);
      opacitySlider.value = String(v);
      opacityVal.textContent = Math.round(v * 100) + '%';
      try { chrome.storage.sync.set({ pipOpacity: v }); } catch(_) {}
    };

    opacitySlider.addEventListener('input', () => { updateOpacity(parseFloat(opacitySlider.value)); });

    // 点击百分比直接输入
    opacityVal.style.cursor = 'text';
    opacityVal.title = '\u70B9\u51FB\u8F93\u5165 10-100';
    opacityVal.addEventListener('click', () => {
      // 创建内联输入框
      const curPct = Math.round(parseFloat(opacitySlider.value) * 100) || 100;
      const inp = document.createElement('input');
      inp.type = 'number';
      inp.min = '10'; inp.max = '100'; inp.step = '1';
      inp.value = String(curPct);
      inp.style.cssText = 'width:52px;background:rgba(0,0,0,0.55);color:#fff;border:1px solid rgba(255,255,255,0.25);' +
        'border-radius:4px;padding:2px 4px;font-size:12px;outline:none;text-align:right;';
      const parent = opacityVal.parentNode;
      parent.replaceChild(inp, opacityVal);
      inp.focus(); inp.select();

      const commit = () => {
        let v = parseInt(inp.value, 10);
        if (!isFinite(v)) v = curPct;
        v = Math.min(100, Math.max(10, v));
        updateOpacity(v / 100);
        parent.replaceChild(opacityVal, inp);
      };
      const cancel = () => { parent.replaceChild(opacityVal, inp); };
      inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { commit(); } else if (e.key === 'Escape') { cancel(); } });
      inp.addEventListener('blur', commit);
    });

    chrome.storage.sync.get(['pipOpacity'], (stored) => {
      if (stored.pipOpacity !== undefined) {
        const v = stored.pipOpacity;
        updateOpacity(v);
      }
    });

    bottomBar.append(back10Btn, playPauseBtn, fwd10Btn, opacitySlider, opacityVal);
    overlay.append(videoWrap, progressWrap, bottomBar, topBar);
    document.body.appendChild(overlay);
    overlayMode = overlay;

    if (customBtn) customBtn.classList.add('btp-pip-active');

    // ==== 边框拖动调整大小（四边+四角）====
    const minW = 260, minH = 180;
    function attachHandle(type, css) {
      const h = document.createElement('div');
      h.className = 'btp-handle';
      h.style.cssText = 'position:absolute;z-index:12;' + css;
      const cursor = css.match(/cursor:([^;]+)/)?.[1]?.trim();
      if (cursor) h.style.cursor = cursor;
      overlay.appendChild(h);
      h.addEventListener('mousedown', (e) => {
        e.stopPropagation(); e.preventDefault();
        const r = overlay.getBoundingClientRect();
        const sx = e.clientX, sy = e.clientY;
        const ow = r.width, oh = r.height, ol = r.left, ot = r.top;
        const onMove = (ev) => {
          const dx = ev.clientX - sx, dy = ev.clientY - sy;
          let w = ow, h2 = oh, l = ol, t = ot;
          if (type.includes('e')) w = Math.max(minW, ow + dx);
          if (type.includes('s')) h2 = Math.max(minH, oh + dy);
          if (type.includes('w')) { w = Math.max(minW, ow - dx); l = ol + (ow - w); }
          if (type.includes('n')) { h2 = Math.max(minH, oh - dy); t = ot + (oh - h2); }
          overlay.style.width = w + 'px';
          overlay.style.height = h2 + 'px';
          overlay.style.left = l + 'px';
          overlay.style.top = t + 'px';
          overlay.style.right = 'auto'; overlay.style.bottom = 'auto';
        };
        const onUp = () => {
          document.removeEventListener('mousemove', onMove);
          document.removeEventListener('mouseup', onUp);
        };
        document.addEventListener('mousemove', onMove);
        document.addEventListener('mouseup', onUp);
      });
    }
    attachHandle('n', 'left:-2px;right:-2px;top:-2px;height:6px;cursor:ns-resize;');
    attachHandle('s', 'left:-2px;right:-2px;bottom:-2px;height:6px;cursor:ns-resize;');
    attachHandle('e', 'right:-2px;top:-2px;bottom:-2px;width:6px;cursor:ew-resize;');
    attachHandle('w', 'left:-2px;top:-2px;bottom:-2px;width:6px;cursor:ew-resize;');
    attachHandle('ne', 'right:-2px;top:-2px;width:12px;height:12px;cursor:nesw-resize;');
    attachHandle('se', 'right:-2px;bottom:-2px;width:12px;height:12px;cursor:nwse-resize;');
    attachHandle('nw', 'left:-2px;top:-2px;width:12px;height:12px;cursor:nwse-resize;');
    attachHandle('sw', 'left:-2px;bottom:-2px;width:12px;height:12px;cursor:nesw-resize;');

    // 仅拖动移动（不与边框缩放冲突）
    let drag = false, sx, sy, ox, oy;
    overlay.style.userSelect = 'none';
    overlay.addEventListener('mousedown', (e) => {
      if (e.target.tagName === 'INPUT' || e.target.tagName === 'BUTTON' || e.target.classList.contains('btp-handle')) return;
      sx = e.clientX; sy = e.clientY;
      const r = overlay.getBoundingClientRect(); ox = r.left; oy = r.top;
      drag = true;
      const onMove = (ev) => {
        if (!drag) return;
        overlay.style.left = (ox + ev.clientX - sx) + 'px';
        overlay.style.top = (oy + ev.clientY - sy) + 'px';
        overlay.style.right = 'auto'; overlay.style.bottom = 'auto';
      };
      const onUp = () => {
        drag = false;
        document.removeEventListener('mousemove', onMove);
        document.removeEventListener('mouseup', onUp);
      };
      document.addEventListener('mousemove', onMove);
      document.addEventListener('mouseup', onUp);
      e.preventDefault();
    });

    playPauseBtn.addEventListener('click', () => { if (video.paused) { video.play().catch(() => {}); } else { video.pause(); } });
    back10Btn.addEventListener('click', () => { video.currentTime = Math.max(0, video.currentTime - 10); });
    fwd10Btn.addEventListener('click', () => { video.currentTime = Math.min(video.duration || 1e9, video.currentTime + 10); });
    // 透明度为常显，无需点击展开
    function onPlay() { playPauseBtn.textContent = '⏸'; showCtrl(); }
    function onPause() { playPauseBtn.textContent = '▶'; showCtrl(); }
    function onTime() { if (!isSeeking) seekBar.value = String(Math.floor(video.currentTime)); }
    function onDuration() { seekBar.max = String(Math.floor(video.duration) || 0); }
    let isSeeking = false;
    seekBar.addEventListener('input', () => { isSeeking = true; video.currentTime = parseFloat(seekBar.value); });
    seekBar.addEventListener('change', () => { isSeeking = false; });
    video.addEventListener('play', onPlay);
    video.addEventListener('pause', onPause);
    video.addEventListener('timeupdate', onTime);
    video.addEventListener('durationchange', onDuration);
    video.addEventListener('loadedmetadata', onDuration);

    // 点击视频区域切换播放
    mirrorVideo.addEventListener('click', (e) => { e.preventDefault(); if (video.paused) { video.play().catch(() => {}); } else { video.pause(); } });
    // 键盘快捷键（聚焦小窗时）
    overlay.tabIndex = 0;
    overlay.addEventListener('keydown', (e) => {
      if (e.code === 'Space') { e.preventDefault(); if (video.paused) { video.play().catch(() => {}); } else { video.pause(); } }
      else if (e.code === 'ArrowLeft') { video.currentTime = Math.max(0, video.currentTime - 5); }
      else if (e.code === 'ArrowRight') { video.currentTime = Math.min(video.duration || 1e9, video.currentTime + 5); }
      else if (e.code === 'ArrowUp') { try { video.volume = Math.min(1, (video.volume || 0) + 0.05); } catch(_){} }
      else if (e.code === 'ArrowDown') { try { video.volume = Math.max(0, (video.volume || 0) - 0.05); } catch(_){} }
    });

    // 悬停自动显示/隐藏控制
    let hideTimer = null;
    function showCtrl() {
      overlay.classList.add('controls-visible');
      clearTimeout(hideTimer);
      hideTimer = setTimeout(() => { if (!video.paused) overlay.classList.remove('controls-visible'); }, 1500);
    }
    overlay.addEventListener('mousemove', showCtrl);
    overlay.addEventListener('mouseenter', showCtrl);
    overlay.addEventListener('mouseleave', () => { overlay.classList.remove('controls-visible'); });
    showCtrl();

    showToast('\u5DF2\u542F\u52A8\u6D6E\u5C42\uFF08\u53CC\u6807\u6309\u94AE\u548C\u8584\u8FDB\u5EA6\u6761\u6309\u9700\u64CD\u4F5C\uFF09');
  }

  // ============================================================
  // 按钮注入
  // ============================================================
  function injectButton() {
    if (customBtn && document.contains(customBtn)) { pageObserver.disconnect(); return true; }

    customBtn = document.createElement('button');
    customBtn.className = 'btp-pip-btn';
    customBtn.title = '透明画中画';
    customBtn.addEventListener('click', onBtnClick);

    const ctrl = q(CTRL_SEL);
    if (ctrl) {
      customBtn.innerHTML = SVG;
      try { ctrl.appendChild(customBtn); console.log(TAG, '注入控制栏'); pageObserver.disconnect(); return true; } catch (_) {}
    }

    const player = q(PLAYER_SEL);
    if (player) {
      customBtn.style.cssText =
        'background:rgba(0,161,214,0.9);border:none;border-radius:8px;' +
        'padding:8px 14px;color:#fff;cursor:pointer;font-size:13px;font-weight:600;' +
        'display:flex;align-items:center;gap:5px;box-shadow:0 2px 10px rgba(0,0,0,0.4);' +
        'transition:all 0.2s;';
      customBtn.innerHTML = SVG.replace('viewBox', 'style="width:20px;height:20px;" viewBox') + '<span>透明PiP</span>';

      floatWrapper = document.createElement('div');
      floatWrapper.style.cssText = 'position:absolute;top:12px;right:12px;z-index:9999;';
      floatWrapper.appendChild(customBtn);

      if (getComputedStyle(player).position === 'static') player.style.position = 'relative';
      player.appendChild(floatWrapper);
      console.log(TAG, '浮动按钮已注入');
      pageObserver.disconnect();
      return true;
    }
    return false;
  }

  // ============================================================
  // 关闭 / 清理
  // ============================================================
  function closePip() {
    if (overlayMode) {
      try { overlayMode.querySelector('video')?.pause(); overlayMode.querySelector('video').srcObject = null; } catch (_) {}
      overlayMode.remove(); overlayMode = null;
      if (customBtn) customBtn.classList.remove('btp-pip-active');
      return;
    }
    const w = pipWindow;
    cleanupPip();
    if (w) try { w.close(); } catch (_) {}
  }

  function cleanupPip() {
    if (pipUI) { pipUI.destroy(); pipUI = null; }
    if (pipWindow && pagehideHandler) { pipWindow.removeEventListener('pagehide', pagehideHandler); pagehideHandler = null; }
    if (videoElement && originalParent) {
      try {
        if (placeholder?.parentNode) originalParent.insertBefore(videoElement, placeholder);
        else if (originalNextSibling) originalParent.insertBefore(videoElement, originalNextSibling);
        else originalParent.appendChild(videoElement);
      } catch (e) { console.warn(TAG, '恢复失败:', e); }
    }
    if (placeholder?.parentNode) placeholder.parentNode.removeChild(placeholder);
    chrome.storage.onChanged.removeListener(onStorageChanged);
    document.removeEventListener('fullscreenchange', onFullscreen);
    stopObserver();
    pipWindow = null; videoElement = null; originalParent = null;
    originalNextSibling = null; placeholder = null;
    if (customBtn) customBtn.classList.remove('btp-pip-active');
  }

  // ============================================================
  // 视频替换 / Storage / 全屏
  // ============================================================
  function startVideoObserver() {
    const c = q(PLAYER_SEL); if (!c) return;
    playerObserver = new MutationObserver((muts) => {
      if (!pipWindow || !pipUI) return;
      for (const m of muts) for (const n of m.addedNodes) {
        if (n.nodeType !== 1) continue;
        const nv = n.tagName === 'VIDEO' ? n : n.querySelector?.('video');
        if (nv && nv !== videoElement && nv.readyState >= 1) {
          const ov = videoElement;
          if (ov && originalParent && placeholder) try { originalParent.insertBefore(ov, placeholder); } catch (_) {}
          videoElement = nv; originalParent = nv.parentNode; originalNextSibling = nv.nextSibling;
          if (placeholder?.parentNode) placeholder.parentNode.removeChild(placeholder);
          placeholder = document.createElement('div'); placeholder.className = 'btp-pip-placeholder';
          originalParent.insertBefore(placeholder, nv);
          pipUI.replaceVideo(nv); return;
        }
      }
    });
    playerObserver.observe(c, { childList: true, subtree: true });
  }
  function stopObserver() { if (playerObserver) { playerObserver.disconnect(); playerObserver = null; } }
  function onStorageChanged(ch, a) {
    if (a === 'sync' && ch.pipOpacity) {
      const v = ch.pipOpacity.newValue;
      if (pipUI) pipUI.setOpacity(v);
      else if (overlayMode && overlayMode.firstChild) {
        try { overlayMode.firstChild.style.opacity = String(v); } catch (_) {}
      }
    }
  }
  function onFullscreen() { if (document.fullscreenElement && (pipWindow || overlayMode)) closePip(); }

  // ============================================================
  // 消息
  // ============================================================
  chrome.runtime.onMessage.addListener((msg, s, sendResponse) => {
    if (msg.type === 'GET_PIP_STATE') {
      sendResponse && sendResponse({ active: !!(pipWindow || overlayMode), available: isDocPipAvailable });
    } else if (msg.type === 'SET_OPACITY') {
      let ok = false;
      if (pipUI) {
        try { pipUI.setOpacity(msg.value); ok = true; } catch (_) {}
      } else if (overlayMode && overlayMode.firstChild) {
        try { overlayMode.firstChild.style.opacity = String(msg.value); ok = true; } catch (_) {}
      }
      sendResponse && sendResponse({ success: ok });
    } else if (msg.type === 'TOGGLE_OVERLAY') {
      forceOverlay = !!msg.force;
      try { chrome.storage.sync.set({ forceOverlay }); } catch (_) {}
      // 即时切换：关闭现有窗口/浮层
      if (pipWindow || overlayMode) closePip();
      sendResponse && sendResponse({ ok: true });
    }
    return false;
  });

  // ============================================================
  // SPA
  // ============================================================
  let lastUrl = location.href;
  function onNav() {
    if (location.href === lastUrl) return;
    lastUrl = location.href; closePip();
    if (customBtn?.parentNode) { customBtn.parentNode.removeChild(customBtn); customBtn = null; }
    if (floatWrapper?.parentNode) { floatWrapper.parentNode.removeChild(floatWrapper); floatWrapper = null; }
    pageObserver.observe(document.body, { childList: true, subtree: true });
  // 初始化加载用户偏好
  chrome.storage.sync.get(['forceOverlay'], (st) => {
    if (st && Object.prototype.hasOwnProperty.call(st, 'forceOverlay')) {
      forceOverlay = !!st.forceOverlay;
    } else {
      forceOverlay = true; // 缺省为开启
    }
  });
    setTimeout(injectButton, 2000);
  }
  window.addEventListener('popstate', onNav);
  window.addEventListener('hashchange', onNav);
  const _ps = history.pushState; history.pushState = function () { _ps.apply(this, arguments); onNav(); };
  const _rs = history.replaceState; history.replaceState = function () { _rs.apply(this, arguments); onNav(); };

  // ============================================================
  // 观察器 + 轮询
  // ============================================================
  let scheduled = false;
  const pageObserver = new MutationObserver(() => {
    if (customBtn && document.contains(customBtn)) return;
    if (scheduled) return;
    scheduled = true;
    setTimeout(() => { scheduled = false; injectButton(); }, 300);
  });
  pageObserver.observe(document.body, { childList: true, subtree: true });
  let polls = 0;
  const poll = setInterval(() => { if (injectButton() || ++polls >= 60) clearInterval(poll); }, 500);
  injectButton();
  console.log(TAG, '检测启动');

  // ============================================================
  // Toast
  // ============================================================
  function showToast(msg, dur) {
    const t = document.createElement('div');
    t.textContent = msg;
    t.style.cssText = 'position:fixed;bottom:80px;left:50%;transform:translateX(-50%);' +
      'background:rgba(0,0,0,0.85);color:#fff;padding:10px 18px;border-radius:6px;' +
      'font-size:13px;z-index:99999;pointer-events:none;transition:opacity 0.3s;';
    document.body.appendChild(t);
    setTimeout(() => { t.style.opacity = '0'; setTimeout(() => t.remove(), 300); }, dur || 3000);
  }
})();
