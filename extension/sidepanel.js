import { ERROR_CODES, MSG, NATIVE_HOST_NAME } from './lib/constants.js';
import { fontSizePx, readFontSize, saveFontSize } from './lib/font-size.js';
import { parseMarkdown } from './lib/markdown.js';
import { parseGetPanel, toPlainText } from './lib/transcript-parse.js';
import { buildTranscriptRequest, titleFromTab, videoIdFromUrl } from './lib/youtube.js';
import { fetchTranscriptInPage } from './transcript.js';

const COPY_FEEDBACK_MS = 1500;
const SETUP_COMMAND_PREFIX = 'npm run install-host -- ';
const UNTITLED = 'Untitled video';

const State = Object.freeze({
  NOT_WATCH: 'not-watch',
  IDLE: 'idle',
  FETCHING: 'fetching',
  NO_TRANSCRIPT: 'no-transcript',
  STREAMING: 'streaming',
  DONE: 'done',
  STOPPED: 'stopped',
  ERROR: 'error',
});

const Label = Object.freeze({
  SUMMARIZE: 'Summarize',
  AGAIN: 'Summarize again',
  RETRY: 'Try again',
  COPY: 'Copy',
  COPIED: 'Copied',
  COPY_FAILED: 'Copy failed',
});

// Per-state view: status line, Summarize button label (null = hidden), Stop visibility, spinner.
const VIEWS = Object.freeze({
  [State.NOT_WATCH]: { status: 'Open a YouTube video to summarize it.', summarize: null },
  [State.IDLE]: { status: '', summarize: Label.SUMMARIZE },
  [State.FETCHING]: { status: 'Reading transcript…', summarize: null, busy: true },
  [State.NO_TRANSCRIPT]: { status: 'This video has no transcript, so there is nothing to summarize.', summarize: Label.RETRY },
  [State.STREAMING]: { status: 'Summarizing…', summarize: null, stop: true, busy: true },
  [State.DONE]: { status: '', summarize: Label.AGAIN },
  [State.STOPPED]: { status: 'Stopped.', summarize: Label.AGAIN },
  [State.ERROR]: { status: '', summarize: Label.RETRY },
});
const COPYABLE_STATES = new Set([State.DONE, State.STOPPED, State.ERROR]);

const HOST_ERROR_TEXT = Object.freeze({
  [ERROR_CODES.CLAUDE_NOT_FOUND]: 'The claude CLI was not found. Install Claude Code and make sure claude is on your PATH.',
  [ERROR_CODES.CLAUDE_FAILED]: 'Claude could not produce a summary.',
  [ERROR_CODES.BAD_REQUEST]: 'The native host rejected the request.',
});

const $ = (id) => document.getElementById(id);
const ui = {
  title: $('video-title'),
  status: $('status'),
  summarize: $('summarize-button'),
  stop: $('stop-button'),
  copy: $('copy-button'),
  error: $('error'),
  errorMessage: $('error-message'),
  setup: $('setup'),
  setupCommand: $('setup-command'),
  summary: $('summary'),
  fontSize: $('font-size'),
};

// Bumped on every reset/new run; async results and port events from older runs are dropped.
let generation = 0;
let port = null;
let summaryText = '';
let renderQueued = false;
let copyTimer = null;
let current = { tabId: null, videoId: null };
let windowId = null;

// ---------- view ----------

function setState(state, { error = null, showSetup = false } = {}) {
  const view = VIEWS[state];
  ui.status.textContent = view.status;
  ui.status.classList.toggle('busy', Boolean(view.busy));
  ui.summarize.hidden = view.summarize === null;
  if (view.summarize) ui.summarize.textContent = view.summarize;
  ui.stop.hidden = !view.stop;
  ui.copy.hidden = !(COPYABLE_STATES.has(state) && summaryText);
  resetCopyLabel();

  ui.error.hidden = state !== State.ERROR;
  ui.errorMessage.textContent = error ?? '';
  ui.setup.hidden = !showSetup;
  ui.setupCommand.textContent = showSetup ? SETUP_COMMAND_PREFIX + chrome.runtime.id : '';

  ui.summary.hidden = !summaryText;
  renderSummaryNow();
}

function setTitle(title) {
  ui.title.textContent = title || UNTITLED;
  ui.title.hidden = current.videoId === null;
}

function scheduleRender() {
  if (renderQueued) return;
  renderQueued = true;
  requestAnimationFrame(renderSummaryNow);
}

function renderSummaryNow() {
  renderQueued = false;
  ui.summary.hidden = !summaryText;
  ui.summary.replaceChildren(...parseMarkdown(summaryText).map(renderBlock));
}

function renderBlock(block) {
  switch (block.type) {
    case 'heading':
      return withInlines(document.createElement(`h${block.level}`), block.inlines);
    case 'list': {
      const list = document.createElement(block.ordered ? 'ol' : 'ul');
      if (block.ordered && block.start !== 1) list.start = block.start;
      for (const item of block.items) list.append(withInlines(document.createElement('li'), item));
      return list;
    }
    case 'rule':
      return document.createElement('hr');
    default:
      return withInlines(document.createElement('p'), block.inlines);
  }
}

const INLINE_TAGS = Object.freeze({ strong: 'strong', em: 'em', code: 'code' });

function withInlines(element, inlines) {
  for (const inline of inlines) {
    const tag = INLINE_TAGS[inline.type];
    if (!tag) {
      element.append(document.createTextNode(inline.text));
      continue;
    }
    const child = document.createElement(tag);
    child.textContent = inline.text;
    element.append(child);
  }
  return element;
}

function resetCopyLabel() {
  clearTimeout(copyTimer);
  ui.copy.textContent = Label.COPY;
}

// ---------- run lifecycle ----------

function closePort() {
  if (!port) return;
  const old = port;
  port = null;
  old.disconnect(); // our own disconnect does not fire our onDisconnect
}

/** Cancels any running work and returns the new run token. */
function newGeneration() {
  closePort();
  generation += 1;
  return generation;
}

function resetForTab(tab) {
  newGeneration();
  summaryText = '';
  current = { tabId: tab?.id ?? null, videoId: videoIdFromUrl(tab?.url) };
  setTitle(titleFromTab(tab?.title));
  setState(current.videoId ? State.IDLE : State.NOT_WATCH);
}

function fail(message, options) {
  closePort();
  setState(State.ERROR, { error: message, ...options });
}

async function summarize() {
  const run = newGeneration();
  const isStale = () => run !== generation;
  summaryText = '';
  setState(State.FETCHING);

  let tab;
  try {
    tab = await chrome.tabs.get(current.tabId);
  } catch (err) {
    if (!isStale()) fail(`Could not read the current tab: ${err.message}`);
    return;
  }
  if (isStale()) return;
  const videoId = videoIdFromUrl(tab.url);
  if (videoId !== current.videoId) {
    resetForTab(tab);
    return;
  }
  // SPA navigation updates the title after the URL, so read it fresh at click time.
  const title = titleFromTab(tab.title);
  setTitle(title);

  let injection;
  try {
    [injection] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      world: 'MAIN',
      func: fetchTranscriptInPage,
      args: [buildTranscriptRequest(videoId)],
    });
  } catch (err) {
    if (!isStale()) fail(`Could not read the transcript from the page: ${err.message}`);
    return;
  }
  if (isStale()) return;

  const response = injection?.result;
  if (!response || typeof response !== 'object') {
    fail('The page returned no transcript data. Reload the page and try again.');
    return;
  }
  if (typeof response.error === 'string') {
    fail(response.error);
    return;
  }
  const parsed = parseGetPanel(response);
  if (parsed.segments.length === 0) {
    setState(State.NO_TRANSCRIPT);
    return;
  }

  startNativeSummary(run, { videoId, title, transcript: toPlainText(parsed) });
}

function startNativeSummary(run, { videoId, title, transcript }) {
  const isStale = () => run !== generation;
  let finished = false;

  try {
    port = chrome.runtime.connectNative(NATIVE_HOST_NAME);
  } catch (err) {
    fail(`Could not start the native host: ${err.message}`, { showSetup: true });
    return;
  }
  const myPort = port;

  myPort.onMessage.addListener((msg) => {
    if (isStale() || finished) return;
    switch (msg?.type) {
      case MSG.DELTA:
        if (typeof msg.text === 'string') {
          summaryText += msg.text;
          ui.summary.hidden = false;
          scheduleRender();
        }
        break;
      case MSG.DONE:
        finished = true;
        closePort();
        setState(State.DONE);
        break;
      case MSG.ERROR: {
        finished = true;
        const lead = HOST_ERROR_TEXT[msg.code] ?? 'The native host reported an error.';
        fail(msg.message ? `${lead} ${msg.message}` : lead);
        break;
      }
      default:
        break;
    }
  });

  myPort.onDisconnect.addListener(() => {
    // Reading lastError also marks it handled so Chrome does not log it as unchecked.
    const reason = chrome.runtime.lastError?.message;
    if (port === myPort) port = null;
    if (isStale() || finished) return;
    finished = true;
    const detail = reason ? ` (${reason})` : '';
    fail(`The native host is not installed or stopped unexpectedly${detail}.`, { showSetup: true });
  });

  try {
    myPort.postMessage({ type: MSG.SUMMARIZE, videoId, title, lang: null, transcript });
  } catch (err) {
    // onDisconnect will usually report this; only surface it if it has not.
    if (!finished && !isStale()) {
      finished = true;
      fail(`Could not send the transcript to the native host: ${err.message}`, { showSetup: true });
    }
    return;
  }
  setState(State.STREAMING);
}

function stop() {
  newGeneration();
  setState(State.STOPPED);
}

async function copySummary() {
  clearTimeout(copyTimer);
  try {
    await navigator.clipboard.writeText(summaryText);
    ui.copy.textContent = Label.COPIED;
  } catch {
    ui.copy.textContent = Label.COPY_FAILED;
  }
  copyTimer = setTimeout(resetCopyLabel, COPY_FEEDBACK_MS);
}

// ---------- text size ----------

function applyFontSize(key) {
  document.documentElement.style.setProperty('--font-size', fontSizePx(key));
  const radio = ui.fontSize.querySelector(`input[value="${key}"]`);
  if (radio) radio.checked = true;
}

function initFontSize() {
  applyFontSize(readFontSize(localStorage));
  ui.fontSize.addEventListener('change', (event) => {
    const key = event.target.value;
    saveFontSize(localStorage, key);
    applyFontSize(key);
  });
}

// ---------- tab tracking ----------

// Bumped per tab activation; a slower, older tabs.get/query result must not win.
let activationToken = 0;

function applyTab(tab) {
  if (!tab) return;
  const videoId = videoIdFromUrl(tab.url);
  if (videoId !== current.videoId) {
    resetForTab(tab);
    return;
  }
  current.tabId = tab.id;
  setTitle(titleFromTab(tab.title));
}

async function init() {
  ui.summarize.addEventListener('click', summarize);
  ui.stop.addEventListener('click', stop);
  ui.copy.addEventListener('click', copySummary);

  windowId = (await chrome.windows.getCurrent()).id;

  chrome.tabs.onActivated.addListener((info) => {
    if (info.windowId !== windowId) return;
    const token = ++activationToken;
    chrome.tabs.get(info.tabId).then((tab) => {
      if (token === activationToken) applyTab(tab);
    }, () => {});
  });
  chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
    if (tabId !== current.tabId) return;
    if ('url' in changeInfo || 'title' in changeInfo) applyTab(tab);
  });

  const token = ++activationToken;
  const [tab] = await chrome.tabs.query({ active: true, windowId });
  if (token === activationToken) resetForTab(tab);
}

initFontSize();
init().catch((err) => fail(`The side panel failed to start: ${err.message}`));
