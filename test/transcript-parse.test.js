import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

import { buildParams, parseGetPanel, toPlainText } from '../extension/lib/transcript-parse.js';
import {
  GET_PANEL_URL,
  INNERTUBE_CONTEXT_KEY,
  TRANSCRIPT_FETCH_TIMEOUT_MS,
  TRANSCRIPT_PANEL_ID,
  buildTranscriptRequest,
  isWatchUrl,
  titleFromTab,
  videoIdFromUrl,
} from '../extension/lib/youtube.js';
import { fetchTranscriptInPage } from '../extension/transcript.js';

const loadFixture = (name) => JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'));
const ZOO = loadFixture('get-panel-zoo.json');
const NONE = loadFixture('get-panel-none.json');
const EMPTY = { segments: [], chapters: [] };
const RICK_ID = 'dQw4w9WgXcQ';
const RICK_PARAMS = 'qgkPCgtkUXc0dzlXZ1hjURgC';

test('parseGetPanel: zoo fixture segments in document order', () => {
  const { segments } = parseGetPanel(ZOO);
  assert.deepEqual(
    segments.map((s) => s.timestamp),
    ['0:01', '0:07', '0:16'],
  );
  assert.equal(segments[1].text, "really really long trunks and that's cool (baaaaaaaaaaahhh!!)");
  assert.equal(segments[2].text, "and that's pretty much all there is to say");
});

test('parseGetPanel: chapters precede their segments, trailing empty chapter kept', () => {
  const { chapters, segments } = parseGetPanel(ZOO);
  assert.deepEqual(chapters, [
    { title: 'Chapter 1: Intro', beforeIndex: 0 },
    { title: 'Chapter 2: The cool thing', beforeIndex: 1 },
    { title: 'Chapter 3: End', beforeIndex: 3 },
  ]);
  assert.equal(chapters.at(-1).beforeIndex, segments.length);
});

test('toPlainText: zoo fixture formats chapters and timestamped lines', () => {
  const text = toPlainText(parseGetPanel(ZOO));
  const lines = text.split('\n');
  assert.equal(lines.length, 6);
  assert.equal(lines[0], '## Chapter 1: Intro');
  assert.match(lines[1], /^\[0:01\] All right, so here we are/);
  assert.equal(lines[2], '## Chapter 2: The cool thing');
  assert.equal(lines[3], "[0:07] really really long trunks and that's cool (baaaaaaaaaaahhh!!)");
  assert.equal(lines[4], "[0:16] and that's pretty much all there is to say");
  assert.equal(lines[5], '## Chapter 3: End');
});

test('parseGetPanel: response without transcript yields empty result', () => {
  assert.deepEqual(parseGetPanel(NONE), EMPTY);
  assert.equal(toPlainText(parseGetPanel(NONE)), '');
});

test('parseGetPanel: malformed input returns empty result without throwing', () => {
  for (const input of [null, undefined, 'str', 42, true, {}, [], { transcriptSegmentViewModel: null }, [[{ a: { b: 1 } }]]]) {
    assert.deepEqual(parseGetPanel(input), EMPTY, `input ${JSON.stringify(input)}`);
  }
});

test('parseGetPanel: skips segments without text, normalizes whitespace, tolerates missing timestamp', () => {
  const json = {
    a: [
      { transcriptSegmentViewModel: { timestamp: '0:01' } },
      { transcriptSegmentViewModel: { simpleText: '   ', timestamp: '0:02' } },
      { transcriptSegmentViewModel: { simpleText: 'two\n lines\t here', timestamp: '0:03' } },
      { transcriptSegmentViewModel: { simpleText: 'no time' } },
      { timelineChapterViewModel: { title: '' } },
    ],
  };
  const parsed = parseGetPanel(json);
  assert.deepEqual(parsed, {
    segments: [
      { timestamp: '0:03', text: 'two lines here' },
      { timestamp: '', text: 'no time' },
    ],
    chapters: [],
  });
  assert.equal(toPlainText(parsed), '[0:03] two lines here\nno time');
});

test('toPlainText: malformed parsed input returns empty string', () => {
  for (const input of [null, undefined, {}, { segments: 'x', chapters: 3 }]) {
    assert.equal(toPlainText(input), '');
  }
});

test('buildParams: matches YouTube known value', () => {
  assert.equal(buildParams(RICK_ID), RICK_PARAMS);
});

test('buildParams: rejects invalid video IDs', () => {
  for (const bad of ['', 'short', 'dQw4w9WgXcQx', 'dQw4w9WgX!Q', null, 12345678901]) {
    assert.throws(() => buildParams(bad), TypeError);
  }
});

test('buildTranscriptRequest: bundles url, panel id and params', () => {
  assert.deepEqual(buildTranscriptRequest(RICK_ID), {
    url: GET_PANEL_URL,
    panelId: TRANSCRIPT_PANEL_ID,
    contextKey: INNERTUBE_CONTEXT_KEY,
    params: RICK_PARAMS,
    timeoutMs: TRANSCRIPT_FETCH_TIMEOUT_MS,
  });
});

test('videoIdFromUrl / isWatchUrl', () => {
  assert.equal(videoIdFromUrl(`https://www.youtube.com/watch?v=${RICK_ID}`), RICK_ID);
  assert.equal(videoIdFromUrl(`https://www.youtube.com/watch?list=PL1&v=${RICK_ID}&t=42s`), RICK_ID);
  for (const url of [
    `http://www.youtube.com/watch?v=${RICK_ID}`,
    `https://m.youtube.com/watch?v=${RICK_ID}`,
    `https://www.youtube.com/shorts/${RICK_ID}`,
    'https://www.youtube.com/watch?v=tooShort',
    'https://www.youtube.com/watch',
    'https://www.youtube.com/',
    'not a url',
    undefined,
  ]) {
    assert.equal(videoIdFromUrl(url), null, String(url));
    assert.equal(isWatchUrl(url), false, String(url));
  }
  assert.equal(isWatchUrl(`https://www.youtube.com/watch?v=${RICK_ID}`), true);
});

test('titleFromTab strips suffix and notification count', () => {
  assert.equal(titleFromTab('Some Video - YouTube'), 'Some Video');
  assert.equal(titleFromTab('(3) Some Video - YouTube'), 'Some Video');
  assert.equal(titleFromTab('A - B'), 'A - B');
  assert.equal(titleFromTab(undefined), '');
});

// Run the injected function the way executeScript would: from its source text, in a realm
// with no access to this module. Proves it is self-contained.
function runInjected({ ytcfg, fetchImpl }) {
  const calls = [];
  const fetch = async (url, init) => {
    calls.push({ url, init });
    return fetchImpl(url, init);
  };
  const context = vm.createContext({ window: { ytcfg }, fetch, JSON, AbortSignal });
  const fn = vm.runInContext(`(${fetchTranscriptInPage.toString()})`, context);
  return { calls, result: fn(buildTranscriptRequest(RICK_ID)) };
}

const INNERTUBE_CONTEXT = { client: { clientName: 'WEB', clientVersion: '2.20261206.00.00' } };
const ytcfgKeys = [];
const ytcfgStub = {
  get: (key) => {
    ytcfgKeys.push(key);
    return key === 'INNERTUBE_CONTEXT' ? INNERTUBE_CONTEXT : undefined;
  },
};

test('fetchTranscriptInPage: self-contained, posts expected body, returns JSON', async () => {
  const { calls, result } = runInjected({
    ytcfg: ytcfgStub,
    fetchImpl: async () => ({ ok: true, status: 200, json: async () => ZOO }),
  });
  assert.equal(await result, ZOO);
  assert.deepEqual(ytcfgKeys, ['INNERTUBE_CONTEXT']);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, GET_PANEL_URL);
  assert.equal(calls[0].init.method, 'POST');
  assert.equal(calls[0].init.headers['content-type'], 'application/json');
  assert.ok(calls[0].init.signal instanceof AbortSignal, 'fetch has a timeout signal');
  assert.deepEqual(JSON.parse(calls[0].init.body), {
    context: INNERTUBE_CONTEXT,
    panelId: TRANSCRIPT_PANEL_ID,
    params: RICK_PARAMS,
  });
});

test('fetchTranscriptInPage: error when ytcfg missing or has no context', async () => {
  const noFetch = async () => assert.fail('fetch must not be called');
  for (const ytcfg of [undefined, {}, { get: () => undefined }]) {
    const { result } = runInjected({ ytcfg, fetchImpl: noFetch });
    assert.equal(typeof (await result).error, 'string');
  }
});

test('fetchTranscriptInPage: error on non-200, network failure, bad JSON', async () => {
  const cases = [
    [async () => ({ ok: false, status: 403, json: async () => ({}) }), /403/],
    [async () => { throw new Error('offline'); }, /offline/],
    [async () => ({ ok: true, status: 200, json: async () => { throw new SyntaxError('bad'); } }), /not valid JSON/],
  ];
  for (const [fetchImpl, pattern] of cases) {
    const { result } = runInjected({ ytcfg: ytcfgStub, fetchImpl });
    assert.match((await result).error, pattern);
  }
});
