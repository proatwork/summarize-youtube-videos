import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { createClaudeStreamParser } from '../native-host/lib/claude-stream.js';

const fixture = (name) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');

function parseAll(input, chunkSize = input.length) {
  const parser = createClaudeStreamParser();
  const events = [];
  for (let i = 0; i < input.length; i += chunkSize) events.push(...parser.push(input.slice(i, i + chunkSize)));
  events.push(...parser.end());
  return events;
}

const deltas = (events) => events.filter((e) => e.type === 'delta').map((e) => e.text);
const results = (events) => events.filter((e) => e.type === 'result');

test('real CLI success output yields the streamed deltas then a success result', () => {
  const events = parseAll(fixture('claude-stream-success.ndjson'));
  assert.deepEqual(deltas(events), ['Hi there', ', friend!']);
  assert.deepEqual(results(events), [{ type: 'result', isError: false, subtype: 'success', text: 'Hi there, friend!' }]);
  assert.equal(events.at(-1).type, 'result');
});

test('real CLI output gives the same events when fed in tiny chunks', () => {
  const input = fixture('claude-stream-success.ndjson');
  assert.deepEqual(parseAll(input, 7), parseAll(input));
});

test('real CLI error output (subtype success, is_error true) is reported as an error with no deltas', () => {
  const events = parseAll(fixture('claude-stream-error.ndjson'));
  assert.deepEqual(deltas(events), []);
  const [result] = results(events);
  assert.equal(result.isError, true);
  assert.match(result.text, /issue with the selected model/);
});

test('a line split across chunks is parsed once complete', () => {
  const line = JSON.stringify({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'héllo 👋' } } });
  const parser = createClaudeStreamParser();
  assert.deepEqual(parser.push(line.slice(0, 20)), []);
  assert.deepEqual(parser.push(`${line.slice(20)}\n`), [{ type: 'delta', text: 'héllo 👋' }]);
});

test('a final line without a trailing newline is parsed by end()', () => {
  const parser = createClaudeStreamParser();
  assert.deepEqual(parser.push(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: '' })), []);
  assert.deepEqual(parser.end(), [{ type: 'result', isError: false, subtype: 'success', text: '' }]);
});

test('result text is emitted as a delta when nothing was streamed', () => {
  const events = parseAll(`${JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: 'Only result' })}\n`);
  assert.deepEqual(events, [
    { type: 'delta', text: 'Only result' },
    { type: 'result', isError: false, subtype: 'success', text: 'Only result' },
  ]);
});

test('result text is not repeated when deltas were streamed', () => {
  const input = [
    { type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'A' } } },
    { type: 'result', subtype: 'success', is_error: false, result: 'A' },
  ]
    .map((o) => JSON.stringify(o))
    .join('\n');
  assert.deepEqual(deltas(parseAll(input)), ['A']);
});

test('a non-success subtype is an error even without is_error', () => {
  const [result] = parseAll(`${JSON.stringify({ type: 'result', subtype: 'error_max_turns', result: 'x' })}\n`);
  assert.equal(result.type, 'result');
  assert.equal(result.isError, true);
});

test('garbage, blank, non-object and unrelated lines are ignored', () => {
  const input = [
    'not json at all',
    '',
    '   ',
    '42',
    'null',
    '"string"',
    JSON.stringify({ type: 'system', subtype: 'init' }),
    JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text: 'dup' }] } }),
    JSON.stringify({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'input_json_delta', partial_json: '{}' } } }),
    JSON.stringify({ type: 'stream_event', event: { type: 'message_stop' } }),
    JSON.stringify({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'ok' } } }),
    '{"truncated": ',
  ].join('\n');
  assert.deepEqual(parseAll(input), [{ type: 'delta', text: 'ok' }]);
});
