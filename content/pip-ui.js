/**
 * pip-ui.js - PiP 窗口 UI 构建器
 * 在 PiP 窗口内构建播放器控制界面和透明度滑块
 */

function buildPipUI(pipWindow, video, initialOpacity, pure = false) {
  const doc = pipWindow.document;

  // ---- 样式 ----
  const style = doc.createElement('style');
  style.textContent = `
    * { margin: 0; padding: 0; box-sizing: border-box; }
    html, body { width:100%; height:100%; overflow:hidden; background:#000;
      font-family:system-ui,-apple-system,"Segoe UI",sans-serif; }
    #pip-root { width:100%; height:100%; display:flex; flex-direction:column; position:relative; }
    #pip-video-wrap { flex:1; display:flex; align-items:center; justify-content:center;
      overflow:hidden; transition:opacity 0.15s ease; }
    #pip-video-wrap video { max-width:100%; max-height:100%; width:100%; height:100%;
      object-fit:contain; background:#000; }
    #pip-controls { background:rgba(0,0,0,0.85); padding:6px 10px;
      display:flex; flex-direction:column; gap:4px; transition:opacity 0.3s ease;
      position:absolute; bottom:0; left:0; right:0; z-index:10; }
    #pip-controls.hidden { opacity:0; pointer-events:none; }
    .pip-row { display:flex; align-items:center; gap:8px; }
    .pip-btn { background:none; border:none; color:#fff; cursor:pointer;
      font-size:16px; padding:2px 6px; border-radius:3px; line-height:1; flex-shrink:0; }
    .pip-btn:hover { background:rgba(255,255,255,0.15); }
    .pip-btn svg { width:18px; height:18px; fill:currentColor; vertical-align:middle; }
    .pip-time { color:#ccc; font-size:11px; white-space:nowrap; flex-shrink:0;
      min-width:80px; text-align:center; }
    input[type="range"] { -webkit-appearance:none; appearance:none; height:4px; border-radius:2px;
      background:#555; outline:none; cursor:pointer; flex:1; }
    input[type="range"]::-webkit-slider-thumb { -webkit-appearance:none;
      width:14px; height:14px; border-radius:50%; background:#00a1d6; cursor:pointer; border:none; }
    input[type="range"]::-webkit-slider-thumb:hover { background:#00b5e5; }
    .pip-label { color:#aaa; font-size:11px; white-space:nowrap; flex-shrink:0; }
    #pip-opacity-val { color:#00a1d6; font-weight:600; min-width:32px; text-align:right; }
    .pip-sep { width:1px; height:16px; background:rgba(255,255,255,0.2); flex-shrink:0; }
  `;
  doc.head.appendChild(style);

  // ---- DOM ----
  const root = doc.createElement('div');
  root.id = 'pip-root';

  const videoWrap = doc.createElement('div');
  videoWrap.id = 'pip-video-wrap';
  videoWrap.appendChild(video);
  videoWrap.style.opacity = String(initialOpacity);

  const controls = doc.createElement('div');
  controls.id = 'pip-controls';

  if (!pure) {
    // 非纯净模式：渲染控制层
    // 行1：播放/暂停 + 进度 + 时间
    const row1 = doc.createElement('div');
    row1.className = 'pip-row';

    const playPauseBtn = doc.createElement('button');
    playPauseBtn.className = 'pip-btn';
    playPauseBtn.title = '\u64AD\u653E/\u6682\u505C';

    const seekBar = doc.createElement('input');
    seekBar.type = 'range';
    seekBar.min = '0';
    seekBar.max = String(Math.floor(video.duration) || 0);
    seekBar.value = String(Math.floor(video.currentTime) || 0);
    seekBar.step = '1';

    let isSeeking = false;

    const fmt = (s) => {
      if (!isFinite(s) || s < 0) s = 0;
      const m = Math.floor(s / 60);
      const sec = Math.floor(s % 60);
      return String(m).padStart(2, '0') + ':' + String(sec).padStart(2, '0');
    };

    const timeDisplay = doc.createElement('span');
    timeDisplay.className = 'pip-time';
    timeDisplay.textContent = fmt(video.currentTime) + ' / ' + fmt(video.duration);

    row1.append(playPauseBtn, seekBar, timeDisplay);

    // 行2：透明度 + 关闭
    const row2 = doc.createElement('div');
    row2.className = 'pip-row';

    const opacityLabel = doc.createElement('span');
    opacityLabel.className = 'pip-label';
    opacityLabel.textContent = '\u900F\u660E\u5EA6';

    const opacitySlider = doc.createElement('input');
    opacitySlider.type = 'range';
    opacitySlider.min = '0.1';
    opacitySlider.max = '1.0';
    opacitySlider.step = '0.1';
    opacitySlider.value = String(initialOpacity);

    const opacityVal = doc.createElement('span');
    opacityVal.id = 'pip-opacity-val';
    opacityVal.textContent = Math.round(initialOpacity * 100) + '%';

    opacitySlider.addEventListener('input', () => {
      const val = parseFloat(opacitySlider.value);
      videoWrap.style.opacity = String(val);
      opacityVal.textContent = Math.round(val * 100) + '%';
      chrome.storage.sync.set({ pipOpacity: val });
    });

    const sep = doc.createElement('div');
    sep.className = 'pip-sep';

    const closeBtn = doc.createElement('button');
    closeBtn.className = 'pip-btn';
    closeBtn.title = '\u5173\u95ED';
    closeBtn.innerHTML = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path d="M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z"/></svg>';
    closeBtn.addEventListener('click', () => pipWindow.close());

    row2.append(opacityLabel, opacitySlider, opacityVal, sep, closeBtn);
    controls.append(row1, row2);
    root.append(videoWrap, controls);
  } else {
    // 纯净模式：不渲染任何控制层，只保留视频区域
    root.append(videoWrap);
  }
  doc.body.appendChild(root);

  // ---- 视频事件（命名函数，便于移除） ----

  function updatePlayIcon() {
    if (video.paused) {
      playPauseBtn.innerHTML = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path d="M8 5v14l11-7z"/></svg>';
    } else {
      playPauseBtn.innerHTML = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path d="M6 19h4V5H6v14zm8-14v14h4V5h-4z"/></svg>';
    }
  }

  function onSeekInput() {
    isSeeking = true;
    video.currentTime = parseFloat(seekBar.value);
  }

  function onSeekChange() {
    isSeeking = false;
  }

  function onTimeUpdate() {
    if (!isSeeking) seekBar.value = String(Math.floor(video.currentTime));
    timeDisplay.textContent = fmt(video.currentTime) + ' / ' + fmt(video.duration);
  }

  function onDurationChange() {
    seekBar.max = String(Math.floor(video.duration) || 0);
    timeDisplay.textContent = fmt(video.currentTime) + ' / ' + fmt(video.duration);
  }

  function onLoadedMeta() {
    seekBar.max = String(Math.floor(video.duration) || 0);
  }

  // 若为纯净模式，跳过控制层相关逻辑，仅保留必要的时间/时长同步以便后续扩展
  let hideTimer = null;

  function bindVideoEvents(vid) {
    if (!pure) {
      vid.addEventListener('play', onPlay);
      vid.addEventListener('pause', onPause);
      root.addEventListener('mousemove', showControls);
      root.addEventListener('mouseenter', showControls);
    }
    vid.addEventListener('timeupdate', onTimeUpdate);
    vid.addEventListener('durationchange', onDurationChange);
    vid.addEventListener('loadedmetadata', onLoadedMeta);
  }

  function unbindVideoEvents(vid) {
    if (!pure) {
      vid.removeEventListener('play', onPlay);
      vid.removeEventListener('pause', onPause);
      root.removeEventListener('mousemove', showControls);
      root.removeEventListener('mouseenter', showControls);
    }
    vid.removeEventListener('timeupdate', onTimeUpdate);
    vid.removeEventListener('durationchange', onDurationChange);
    vid.removeEventListener('loadedmetadata', onLoadedMeta);
  }

  function updatePlayIcon() {}
  function onSeekInput() {}
  function onSeekChange() {}
  function onPause() { clearTimeout(hideTimer); if (!pure) controls.classList.remove('hidden'); }
  function onPlay() { if (!pure) showControls(); }
  function showControls() { if (pure) return; controls.classList.remove('hidden'); clearTimeout(hideTimer); hideTimer = setTimeout(() => { if (!video.paused) controls.classList.add('hidden'); }, 3000); }

  // 初始绑定
  bindVideoEvents(video);
  if (!pure) {
    // 只有在非纯净模式才操作这些控件
    const seekBar = controls.querySelector('input[type="range"][min="0"]');
    if (seekBar) {
      seekBar.addEventListener('input', onSeekInput);
      seekBar.addEventListener('change', onSeekChange);
    }
    updatePlayIcon();
    showControls();
  }

  // ---- 返回接口 ----
  return {
    setOpacity(val) {
      videoWrap.style.opacity = String(val);
      opacitySlider.value = String(val);
      opacityVal.textContent = Math.round(val * 100) + '%';
    },

    /** 替换视频元素（清晰度切换等场景） */
    replaceVideo(newVideo) {
      unbindVideoEvents(video);
      video = newVideo;
      videoWrap.innerHTML = '';
      videoWrap.appendChild(newVideo);
      bindVideoEvents(newVideo);
      if (!pure) {
        const seekBar = controls.querySelector('input[type="range"][min="0"]');
        const timeDisplay = controls.querySelector('.pip-time');
        if (seekBar) {
          seekBar.max = String(Math.floor(newVideo.duration) || 0);
          seekBar.value = String(Math.floor(newVideo.currentTime) || 0);
        }
        if (timeDisplay) {
          const fmt = (s) => { if (!isFinite(s) || s < 0) s = 0; const m = Math.floor(s/60); const sec = Math.floor(s%60); return String(m).padStart(2,'0')+':'+String(sec).padStart(2,'0'); };
          timeDisplay.textContent = fmt(newVideo.currentTime) + ' / ' + fmt(newVideo.duration);
        }
      }
    },

    /** 清理所有事件监听器 */
    destroy() {
      clearTimeout(hideTimer);
      unbindVideoEvents(video);
      if (!pure) {
        const seekBar = controls.querySelector('input[type="range"][min="0"]');
        if (seekBar) {
          seekBar.removeEventListener('input', onSeekInput);
          seekBar.removeEventListener('change', onSeekChange);
        }
        root.removeEventListener('mousemove', showControls);
        root.removeEventListener('mouseenter', showControls);
      }
    }
  };
}
