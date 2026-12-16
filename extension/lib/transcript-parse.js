// Parses a YouTube get_panel (PAmodern_transcript_view) response. Pure: no chrome.* or DOM.

export { buildParams } from './youtube.js';

const SEGMENT_KEY = 'transcriptSegmentViewModel';
const CHAPTER_KEY = 'timelineChapterViewModel';
// Section objects list `contents` before `header`, but a chapter header precedes its segments.
const HEADER_KEY = 'header';
const CHAPTER_PREFIX = '## ';
const WHITESPACE_RUN = /\s+/g;

const cleanText = (value) => (typeof value === 'string' ? value.replace(WHITESPACE_RUN, ' ').trim() : '');

/**
 * @returns {{segments: {timestamp: string, text: string}[], chapters: {title: string, beforeIndex: number}[]}}
 * Never throws; anything unrecognized yields empty arrays.
 */
export function parseGetPanel(json) {
  const segments = [];
  const chapters = [];

  const visit = (node) => {
    if (Array.isArray(node)) {
      for (const item of node) visit(item);
      return;
    }
    if (!node || typeof node !== 'object') return;
    const keys = Object.keys(node);
    if (keys.includes(HEADER_KEY)) keys.sort((a, b) => (b === HEADER_KEY) - (a === HEADER_KEY));
    for (const key of keys) {
      const value = node[key];
      if (key === SEGMENT_KEY) addSegment(value);
      else if (key === CHAPTER_KEY) addChapter(value);
      else visit(value);
    }
  };

  const addSegment = (vm) => {
    const text = cleanText(vm?.simpleText);
    if (!text) return;
    const timestamp = typeof vm.timestamp === 'string' ? vm.timestamp.trim() : '';
    segments.push({ timestamp, text });
  };

  const addChapter = (vm) => {
    const title = cleanText(vm?.title);
    if (title) chapters.push({ title, beforeIndex: segments.length });
  };

  visit(json);
  return { segments, chapters };
}

/** One line per chapter ("## title") and segment ("[0:07] text"), chapters before their segments. */
export function toPlainText(parsed) {
  const segments = Array.isArray(parsed?.segments) ? parsed.segments : [];
  const chapters = Array.isArray(parsed?.chapters) ? parsed.chapters : [];
  const lines = [];
  let next = 0;
  const flushChaptersUpTo = (index) => {
    while (next < chapters.length && chapters[next].beforeIndex <= index) {
      lines.push(CHAPTER_PREFIX + chapters[next].title);
      next += 1;
    }
  };
  segments.forEach((segment, index) => {
    flushChaptersUpTo(index);
    lines.push(segment.timestamp ? `[${segment.timestamp}] ${segment.text}` : segment.text);
  });
  flushChaptersUpTo(Infinity);
  return lines.join('\n');
}
