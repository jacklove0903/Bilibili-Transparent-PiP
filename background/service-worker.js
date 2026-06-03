// Service Worker - 存储初始化

chrome.runtime.onInstalled.addListener(() => {
  chrome.storage.sync.get(['pipOpacity'], (result) => {
    if (result.pipOpacity === undefined) {
      chrome.storage.sync.set({ pipOpacity: 1.0 });
    }
  });
});

// popup 和 content script 通过 chrome.tabs.sendMessage 直接通信
// service worker 仅处理安装初始化
