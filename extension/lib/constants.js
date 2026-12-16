// Shared between the side panel and (by convention) the native host.
export const NATIVE_HOST_NAME = 'com.proatwork.transcript_summary';

export const MSG = Object.freeze({
  SUMMARIZE: 'summarize',
  DELTA: 'delta',
  DONE: 'done',
  ERROR: 'error',
});

export const ERROR_CODES = Object.freeze({
  CLAUDE_NOT_FOUND: 'CLAUDE_NOT_FOUND',
  CLAUDE_FAILED: 'CLAUDE_FAILED',
  BAD_REQUEST: 'BAD_REQUEST',
});
