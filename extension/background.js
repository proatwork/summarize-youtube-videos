// Opens the side panel on toolbar click and enables it only on YouTube watch pages.
// URL checks only: nothing is fetched or injected here.
import { isWatchUrl } from './lib/youtube.js';

const PANEL_PATH = 'sidepanel.html';

chrome.sidePanel
  .setPanelBehavior({ openPanelOnActionClick: true })
  .catch((err) => console.error('setPanelBehavior failed:', err));

// Disabled by default; only watch tabs get a per-tab enable. Without this, the manifest's
// default_path would open the panel on any tab a per-tab sync missed.
chrome.sidePanel
  .setOptions({ enabled: false })
  .catch((err) => console.error('Default side panel disable failed:', err));

function syncPanel(tabId, url) {
  return chrome.sidePanel
    .setOptions({ tabId, path: PANEL_PATH, enabled: isWatchUrl(url) })
    .catch((err) => console.error(`setOptions failed for tab ${tabId}:`, err));
}

async function syncAllTabs() {
  const tabs = await chrome.tabs.query({});
  await Promise.all(tabs.map((tab) => syncPanel(tab.id, tab.url)));
}

chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (changeInfo.url) syncPanel(tabId, changeInfo.url);
});

chrome.tabs.onCreated.addListener((tab) => {
  syncPanel(tab.id, tab.url || tab.pendingUrl);
});

// Runs on every service-worker start (install, update, browser start, re-enable, wake-up).
// Idempotent and URL-check only, so re-running it is cheap.
syncAllTabs().catch((err) => console.error('Side panel sync failed:', err));
