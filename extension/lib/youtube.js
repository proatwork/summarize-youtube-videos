// YouTube URL helpers and get_panel request building. Pure: no chrome.* or DOM.

export const WATCH_HOST = 'www.youtube.com';
export const WATCH_PROTOCOL = 'https:';
export const WATCH_PATH = '/watch';
export const VIDEO_ID_PARAM = 'v';
export const VIDEO_ID_PATTERN = /^[\w-]{11}$/;

export const GET_PANEL_URL = '/youtubei/v1/get_panel?prettyPrint=false';
export const TRANSCRIPT_PANEL_ID = 'PAmodern_transcript_view';
export const INNERTUBE_CONTEXT_KEY = 'INNERTUBE_CONTEXT';
export const TRANSCRIPT_FETCH_TIMEOUT_MS = 20_000;

const TITLE_SUFFIX = /\s+-\s+YouTube$/;
const NOTIFICATION_COUNT_PREFIX = /^\(\d+\+?\)\s+/;

// Protobuf bytes for params = {149: {1: videoId, 3: 2}}.
const PB_TAG_FIELD_149_LEN = [0xaa, 0x09]; // field 149, wire type 2 (varint-encoded tag)
const PB_TAG_FIELD_1_LEN = 0x0a; // field 1, wire type 2
const PB_TAG_FIELD_3_VARINT = 0x18; // field 3, wire type 0
const PB_TRANSCRIPT_MODE = 2; // value YouTube's own client sends for field 3
const PB_MAX_SINGLE_BYTE_LENGTH = 0x7f;

/** Returns the 11-char video ID for a YouTube watch URL, or null. */
export function videoIdFromUrl(url) {
  if (typeof url !== 'string') return null;
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol !== WATCH_PROTOCOL || parsed.hostname !== WATCH_HOST || parsed.pathname !== WATCH_PATH) {
    return null;
  }
  const id = parsed.searchParams.get(VIDEO_ID_PARAM);
  return id && VIDEO_ID_PATTERN.test(id) ? id : null;
}

export function isWatchUrl(url) {
  return videoIdFromUrl(url) !== null;
}

/** Tab title minus YouTube's " - YouTube" suffix and "(3) " notification prefix. */
export function titleFromTab(tabTitle) {
  if (typeof tabTitle !== 'string') return '';
  return tabTitle.replace(TITLE_SUFFIX, '').replace(NOTIFICATION_COUNT_PREFIX, '').trim();
}

/** base64 protobuf params for the transcript get_panel request. */
export function buildParams(videoId) {
  if (typeof videoId !== 'string' || !VIDEO_ID_PATTERN.test(videoId)) {
    throw new TypeError(`Invalid YouTube video ID: ${videoId}`);
  }
  const id = new TextEncoder().encode(videoId);
  const inner = [PB_TAG_FIELD_1_LEN, id.length, ...id, PB_TAG_FIELD_3_VARINT, PB_TRANSCRIPT_MODE];
  if (inner.length > PB_MAX_SINGLE_BYTE_LENGTH) throw new RangeError('Video ID too long for params encoding');
  return btoa(String.fromCharCode(...PB_TAG_FIELD_149_LEN, inner.length, ...inner));
}

/** Everything the injected page function needs, so it has no outer-scope references. */
export function buildTranscriptRequest(videoId) {
  return {
    url: GET_PANEL_URL,
    panelId: TRANSCRIPT_PANEL_ID,
    contextKey: INNERTUBE_CONTEXT_KEY,
    params: buildParams(videoId),
    timeoutMs: TRANSCRIPT_FETCH_TIMEOUT_MS,
  };
}
