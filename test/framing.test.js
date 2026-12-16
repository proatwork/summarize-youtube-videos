import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  createDecoder,
  encode,
  splitTextForFrames,
  FrameTooLargeError,
  HEADER_BYTES,
  MAX_OUTBOUND_BYTES,
} from '../native-host/lib/framing.js';

test('encode writes a little-endian length header followed by UTF-8 JSON', () => {
  const frame = encode({ type: 'done' });
  const body = JSON.stringify({ type: 'done' });
  assert.equal(frame.readUInt32LE(0), Buffer.byteLength(body));
  assert.equal(frame.subarray(HEADER_BYTES).toString('utf8'), body);
});

test('round-trips a message', () => {
  const msg = { type: 'summarize', videoId: 'abc', title: 't', lang: null, transcript: 'hello' };
  assert.deepEqual(createDecoder().push(encode(msg)), [msg]);
});

test('round-trips unicode, with the length counted in bytes', () => {
  const msg = { text: 'héllo wörld 👋 日本語' };
  const frame = encode(msg);
  assert.equal(frame.readUInt32LE(0), Buffer.byteLength(JSON.stringify(msg), 'utf8'));
  assert.deepEqual(createDecoder().push(frame), [msg]);
});

test('decodes a frame split across many chunks, including inside the header and a multi-byte char', () => {
  const msg = { text: '👋 split me' };
  const frame = encode(msg);
  const decoder = createDecoder();
  const out = [];
  for (let i = 0; i < frame.length; i++) out.push(...decoder.push(frame.subarray(i, i + 1)));
  assert.deepEqual(out, [msg]);
  assert.equal(decoder.pendingBytes, 0);
});

test('decodes multiple frames in one chunk and keeps the partial tail', () => {
  const a = { n: 1 };
  const b = { n: 2 };
  const c = { n: 3 };
  const frameC = encode(c);
  const decoder = createDecoder();
  const first = decoder.push(Buffer.concat([encode(a), encode(b), frameC.subarray(0, 5)]));
  assert.deepEqual(first, [a, b]);
  assert.deepEqual(decoder.push(frameC.subarray(5)), [c]);
});

test('decoder rejects an absurd length as soon as the header arrives', () => {
  const decoder = createDecoder({ maxBytes: 1024 });
  const header = Buffer.alloc(HEADER_BYTES);
  header.writeUInt32LE(1025, 0);
  assert.throws(() => decoder.push(header), FrameTooLargeError);
});

test('decoder default limit rejects a 0xFFFFFFFF length', () => {
  assert.throws(() => createDecoder().push(Buffer.from([0xff, 0xff, 0xff, 0xff])), FrameTooLargeError);
});

test('decoder accepts inbound messages larger than the 1 MB outbound limit', () => {
  const msg = { transcript: 'a'.repeat(3 * 1024 * 1024) };
  const frame = encode(msg, Infinity);
  assert.deepEqual(createDecoder().push(frame), [msg]);
});

test('decoder throws SyntaxError on invalid JSON', () => {
  const body = Buffer.from('{nope', 'utf8');
  const header = Buffer.alloc(HEADER_BYTES);
  header.writeUInt32LE(body.length, 0);
  assert.throws(() => createDecoder().push(Buffer.concat([header, body])), SyntaxError);
});

test('encode rejects a message over the outbound limit', () => {
  assert.throws(() => encode({ text: 'a'.repeat(MAX_OUTBOUND_BYTES) }), FrameTooLargeError);
});

test('splitTextForFrames keeps short text in one piece', () => {
  assert.deepEqual(splitTextForFrames('hi', 'delta'), ['hi']);
});

test('splitTextForFrames splits large text into frames under the limit that rejoin exactly', () => {
  const text = 'abc\n"quoted"\u0001'.repeat(300_000); // control chars inflate to 6 bytes in JSON
  const pieces = splitTextForFrames(text, 'delta');
  assert.ok(pieces.length > 1);
  assert.equal(pieces.join(''), text);
  for (const piece of pieces) assert.doesNotThrow(() => encode({ type: 'delta', text: piece }));
});

test('splitTextForFrames never splits a surrogate pair', () => {
  const text = '👋'.repeat(50);
  const maxBytes = 60;
  const pieces = splitTextForFrames(text, 'delta', maxBytes);
  assert.equal(pieces.join(''), text);
  for (const piece of pieces) {
    assert.ok(piece.length > 0);
    assert.equal(Buffer.from(piece, 'utf8').toString('utf8'), piece, 'piece has no lone surrogate');
    assert.ok(Buffer.byteLength(JSON.stringify({ type: 'delta', text: piece })) <= maxBytes);
  }
});
