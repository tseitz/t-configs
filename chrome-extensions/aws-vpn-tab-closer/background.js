const AUTH_PAGE = "http://127.0.0.1:35001/";

async function closeOpenAuthTabs() {
  const tabs = await chrome.tabs.query({ url: `${AUTH_PAGE}*` });
  if (tabs.length) await chrome.tabs.remove(tabs.map((tab) => tab.id));
}

chrome.runtime.onInstalled.addListener(closeOpenAuthTabs);
chrome.runtime.onStartup.addListener(closeOpenAuthTabs);

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (changeInfo.status === "complete" && tab.url?.startsWith(AUTH_PAGE)) {
    chrome.tabs.remove(tabId);
  }
});
