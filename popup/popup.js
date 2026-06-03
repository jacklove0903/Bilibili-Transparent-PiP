/**
 * popup.js - 弹出窗口逻辑
 * 管理透明度滑块、PiP 状态显示、与 content script 通信
 */

const slider = document.getElementById('opacity-slider');
const opacityValue = document.getElementById('opacity-value');
const statusDot = document.getElementById('status-dot');
const statusText = document.getElementById('status-text');
const hint = document.getElementById('hint');
const overlaySwitch = document.getElementById('overlay-switch');

// ============================================================
// 初始化
// ============================================================

function init() {
  // 从 storage 加载保存的透明度值
  chrome.storage.sync.get(['pipOpacity', 'forceOverlay'], (stored) => {
    const opacity = stored && stored.pipOpacity !== undefined ? stored.pipOpacity : 1.0;
    setSliderValue(opacity);
    overlaySwitch.checked = stored && Object.prototype.hasOwnProperty.call(stored, 'forceOverlay') ? !!stored.forceOverlay : true;

    // 查询当前标签页的 PiP 状态
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      const tab = tabs && tabs[0];

      if (!tab || !tab.url || tab.url.indexOf('bilibili.com') === -1) {
        showStatus('not-bilibili');
        slider.disabled = true;
        hint.textContent = '\u8BF7\u5728 bilibili.com \u89C6\u9891\u9875\u9762\u4F7F\u7528';
        hint.className = 'hint';
        return;
      }

      try {
        chrome.tabs.sendMessage(tab.id, { type: 'GET_PIP_STATE' }, (response) => {
          const err = chrome.runtime.lastError;
          if (err) {
            // content script 未注入（页面可能刚加载）
            showStatus('no-script');
            hint.textContent = '\u5185\u5BB9\u811A\u672C\u672A\u52A0\u8F7D\uFF0C\u8BF7\u5237\u65B0\u9875\u9762';
            hint.className = 'hint warning';
            return;
          }

          if (response) {
            if (response.active) {
              showStatus('active');
            } else if (response.available) {
              showStatus('ready');
              hint.innerHTML = '\u70B9\u51FB\u64AD\u653E\u5668\u4E0A\u7684 <b>\u900F\u660E\u753B\u4E2D\u753B</b> \u6309\u94AE\u542F\u52A8';
              hint.className = 'hint';
            } else {
              showStatus('unavailable');
              slider.disabled = true;
              hint.textContent = 'documentPictureInPicture API \u4E0D\u53EF\u7528\uFF0C\u8BF7\u786E\u4FDD Edge \u7248\u672C >= 116';
              hint.className = 'hint warning';
            }
          }
        });
      } catch (_) {
        showStatus('no-script');
        hint.textContent = '\u5185\u5BB9\u811A\u672C\u672A\u52A0\u8F7D\uFF0C\u8BF7\u5237\u65B0\u9875\u9762';
        hint.className = 'hint warning';
      }
    });
  });
}

// ============================================================
// 状态显示
// ============================================================

function showStatus(state) {
  statusDot.className = 'status-dot';
  switch (state) {
    case 'active':
      statusDot.classList.add('active');
      statusText.textContent = '\u900F\u660E\u753B\u4E2D\u753B\u5DF2\u542F\u52A8';
      statusText.style.color = '#00e676';
      slider.disabled = false;
      break;
    case 'ready':
      statusText.textContent = '\u5C31\u7EEA\uFF0C\u7B49\u5F85\u542F\u52A8';
      statusText.style.color = '#aaa';
      slider.disabled = true;
      break;
    case 'unavailable':
      statusDot.classList.add('unavailable');
      statusText.textContent = 'API \u4E0D\u53EF\u7528';
      statusText.style.color = '#ff5252';
      slider.disabled = true;
      break;
    case 'not-bilibili':
      statusText.textContent = '\u672A\u5728 B\u7AD9\u89C6\u9891\u9875\u9762';
      statusText.style.color = '#aaa';
      slider.disabled = true;
      break;
    case 'no-script':
      statusDot.classList.add('unavailable');
      statusText.textContent = '\u811A\u672C\u672A\u52A0\u8F7D';
      statusText.style.color = '#ff9800';
      slider.disabled = true;
      break;
  }
}

// ============================================================
// 滑块控制
// ============================================================

function setSliderValue(opacity) {
  const pct = Math.round(opacity * 100);
  slider.value = pct;
  opacityValue.textContent = pct + '%';
  slider.style.setProperty('--val', pct + '%');
}

slider.addEventListener('input', () => {
  const val = parseInt(slider.value, 10) / 100;
  opacityValue.textContent = slider.value + '%';
  slider.style.setProperty('--val', slider.value + '%');

  // 保存到 storage
  chrome.storage.sync.set({ pipOpacity: val });

  // 发送给 content script（实时同步到 PiP 窗口）
  chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
    const tab = tabs && tabs[0];
    if (!tab) return;
    try {
      chrome.tabs.sendMessage(tab.id, { type: 'SET_OPACITY', value: val }, () => {
        // 忽略没有监听者等错误
        void chrome.runtime.lastError;
      });
    } catch (_) {}
  });
});

// 无顶栏（浮层）开关
overlaySwitch.addEventListener('change', () => {
  const forceOverlay = overlaySwitch.checked;
  chrome.storage.sync.set({ forceOverlay });
  chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
    const tab = tabs && tabs[0];
    if (!tab) return;
    try {
      chrome.tabs.sendMessage(tab.id, { type: 'TOGGLE_OVERLAY', force: forceOverlay }, () => {
        void chrome.runtime.lastError;
      });
    } catch (_) {}
  });
});

// 监听 storage 变化（PiP 窗口内滑块修改时同步到 popup）
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'sync' && changes.pipOpacity) {
    setSliderValue(changes.pipOpacity.newValue);
  }
  if (area === 'sync' && changes.forceOverlay) {
    overlaySwitch.checked = !!changes.forceOverlay.newValue;
  }
});

// 启动
init();
