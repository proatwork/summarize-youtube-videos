#!/usr/bin/env node
// Chrome native messaging host: reads one summarize request, runs the local
// claude CLI on the transcript and streams the text back.
// stdout carries native-messaging frames only. Diagnostics go to stderr.

import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { MSG, ERROR_CODES } from '../extension/lib/constants.js';
import { createDecoder, encode, splitTextForFrames } from './lib/framing.js';
import { createClaudeStreamParser } from './lib/claude-stream.js';
import { buildClaudeArgs, buildUserInput } from './lib/prompt.js';

const DEFAULT_CLAUDE_BIN = 'claude';
const TEMP_DIR_PREFIX = 'transcript-summary-';
const KILL_GRACE_MS = 2000;
const STDERR_TAIL_CHARS = 2048;
const ERROR_MESSAGE_MAX_CHARS = 4000;

const state = {
  started: false,
  settled: false,
  disconnected: false,
  child: null,
  childClosed: false,
  killTimer: null,
  tempDir: null,
  exiting: false,
};

function log(...args) {
  process.stderr.write(`[transcript-summary-host] ${args.join(' ')}\n`);
}

function writeFrame(obj, callback) {
  if (state.disconnected) {
    callback?.();
    return;
  }
  process.stdout.write(encode(obj), callback);
}

function sendDelta(text) {
  for (const piece of splitTextForFrames(text, MSG.DELTA)) writeFrame({ type: MSG.DELTA, text: piece });
}

// Send the single terminal message (done or error), then shut down.
function settle(message) {
  if (state.settled) return;
  state.settled = true;
  writeFrame(message, () => shutdown(0));
}

function sendError(code, message) {
  settle({ type: MSG.ERROR, code, message: truncate(message, ERROR_MESSAGE_MAX_CHARS) });
}

function truncate(text, max) {
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

async function shutdown(exitCode) {
  if (state.exiting) return;
  state.exiting = true;
  if (state.child && !state.childClosed) {
    await killChild();
  }
  if (state.tempDir) {
    await rm(state.tempDir, { recursive: true, force: true }).catch((err) => log('temp dir cleanup failed:', err.message));
  }
  process.exit(exitCode);
}

function killChild() {
  return new Promise((resolve) => {
    const child = state.child;
    child.once('close', resolve);
    if (state.childClosed) {
      resolve();
      return;
    }
    child.kill('SIGTERM');
    state.killTimer = setTimeout(() => {
      if (!state.childClosed) child.kill('SIGKILL');
    }, KILL_GRACE_MS);
  });
}

function onDisconnect() {
  if (state.disconnected) return;
  state.disconnected = true;
  state.settled = true;
  shutdown(0);
}

function validateRequest(msg) {
  if (!msg || typeof msg !== 'object' || Array.isArray(msg)) return 'Request must be an object';
  if (msg.type !== MSG.SUMMARIZE) return `Unsupported message type: ${String(msg.type)}`;
  if (typeof msg.videoId !== 'string' || !msg.videoId.trim()) return 'videoId must be a non-empty string';
  for (const field of ['title', 'lang']) {
    if (msg[field] != null && typeof msg[field] !== 'string') return `${field} must be a string`;
  }
  if (typeof msg.transcript !== 'string') return 'transcript must be a string';
  if (!msg.transcript.trim()) return 'transcript is empty';
  return null;
}

async function summarize(request) {
  const claudeBin = process.env.CLAUDE_BIN || DEFAULT_CLAUDE_BIN;
  // Synchronous so a disconnect can never land between creating the dir and recording it.
  state.tempDir = mkdtempSync(join(tmpdir(), TEMP_DIR_PREFIX));

  const child = spawn(claudeBin, buildClaudeArgs(), {
    cwd: state.tempDir,
    stdio: ['pipe', 'pipe', 'pipe'],
    env: process.env,
  });
  state.child = child;

  const parser = createClaudeStreamParser();
  let stderrTail = '';
  let result = null;
  let sawDelta = false;

  const handleEvents = (events) => {
    if (state.settled) return;
    for (const event of events) {
      if (event.type === 'delta') {
        sawDelta = true;
        if (!state.settled) sendDelta(event.text);
      } else if (event.type === 'result') {
        result = event;
      }
    }
  };

  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (chunk) => {
    try {
      handleEvents(parser.push(chunk));
    } catch (err) {
      log('failed to forward output:', err.stack || err.message);
      sendError(ERROR_CODES.CLAUDE_FAILED, `Could not forward claude output: ${err.message}`);
    }
  });

  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (chunk) => {
    stderrTail = (stderrTail + chunk).slice(-STDERR_TAIL_CHARS);
  });

  // EPIPE when the child exits early or never started; the close/error handlers report it.
  child.stdin.on('error', () => {});

  child.on('error', (err) => {
    // A spawn failure leaves no pid; 'close' may or may not follow, so report it here.
    if (child.pid !== undefined) {
      log('child process error:', err.message);
      return;
    }
    state.childClosed = true;
    if (err.code === 'ENOENT') {
      sendError(ERROR_CODES.CLAUDE_NOT_FOUND, `claude CLI not found (${claudeBin}). Run "npm run install-host" again or set CLAUDE_BIN.`);
    } else {
      sendError(ERROR_CODES.CLAUDE_FAILED, `Could not start claude: ${err.message}`);
    }
  });

  child.on('close', (code, signal) => {
    state.childClosed = true;
    clearTimeout(state.killTimer);
    if (state.settled) return;
    handleEvents(parser.end());

    if (result?.isError) {
      sendError(ERROR_CODES.CLAUDE_FAILED, result.text || stderrTail.trim() || 'claude reported an error');
      return;
    }
    if (code !== 0) {
      const how = signal ? `was killed by ${signal}` : `exited with code ${code}`;
      sendError(ERROR_CODES.CLAUDE_FAILED, `claude ${how}${stderrTail.trim() ? `: ${stderrTail.trim()}` : ''}`);
      return;
    }
    if (!sawDelta) {
      sendError(ERROR_CODES.CLAUDE_FAILED, 'claude produced no output');
      return;
    }
    settle({ type: MSG.DONE });
  });

  child.stdin.end(buildUserInput(request), 'utf8');
}

function onRequest(msg) {
  if (state.started) return;
  state.started = true;
  const problem = validateRequest(msg);
  if (problem) {
    sendError(ERROR_CODES.BAD_REQUEST, problem);
    return;
  }
  summarize(msg).catch((err) => {
    log('unexpected error:', err.stack || err.message);
    sendError(ERROR_CODES.CLAUDE_FAILED, err.message);
  });
}

function main() {
  const decoder = createDecoder();

  process.stdout.on('error', (err) => {
    // Chrome closed the pipe; nobody is listening any more.
    if (err.code !== 'EPIPE') log('stdout error:', err.message);
    onDisconnect();
  });

  process.stdin.on('data', (chunk) => {
    if (state.started) return;
    let messages;
    try {
      messages = decoder.push(chunk);
    } catch (err) {
      state.started = true;
      sendError(ERROR_CODES.BAD_REQUEST, `Invalid message: ${err.message}`);
      return;
    }
    if (messages.length) onRequest(messages[0]);
  });
  process.stdin.on('end', onDisconnect);
  process.stdin.on('close', onDisconnect);

  for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.on(signal, onDisconnect);
}

main();
