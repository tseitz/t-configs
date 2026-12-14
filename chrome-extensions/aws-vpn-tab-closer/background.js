const AUTH_PAGE = "http://127.0.0.1:35001/";

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (changeInfo.status === "complete" && tab.url?.startsWith(AUTH_PAGE)) {
    chrome.tabs.remove(tabId);
  }
});
