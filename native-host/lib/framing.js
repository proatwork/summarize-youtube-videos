// Chrome native messaging framing: 4-byte little-endian uint32 length + UTF-8 JSON.

export const HEADER_BYTES = 4;
// Chrome rejects host->browser messages of 1 MB or more.
export const MAX_OUTBOUND_BYTES = 1024 * 1024 - 1;
// Browser->host messages can be large (multi-MB transcripts); anything above this is treated as corrupt.
export const MAX_INBOUND_BYTES = 64 * 1024 * 1024;

export class FrameTooLargeError extends Error {
  constructor(length, limit) {
    super(`Frame length ${length} exceeds limit ${limit}`);
    this.name = 'FrameTooLargeError';
    this.length = length;
    this.limit = limit;
  }
}

export function encode(obj, maxBytes = MAX_OUTBOUND_BYTES) {
  const body = Buffer.from(JSON.stringify(obj), 'utf8');
  if (body.length > maxBytes) throw new FrameTooLargeError(body.length, maxBytes);
  const header = Buffer.alloc(HEADER_BYTES);
  header.writeUInt32LE(body.length, 0);
  return Buffer.concat([header, body]);
}

// Streaming decoder: push() arbitrary chunks, get back every complete message.
// Throws FrameTooLargeError on an absurd length and SyntaxError on invalid JSON.
export function createDecoder({ maxBytes = MAX_INBOUND_BYTES } = {}) {
  let buffered = Buffer.alloc(0);

  return {
    push(chunk) {
      buffered = buffered.length ? Buffer.concat([buffered, chunk]) : Buffer.from(chunk);
      const messages = [];
      while (buffered.length >= HEADER_BYTES) {
        const length = buffered.readUInt32LE(0);
        if (length > maxBytes) throw new FrameTooLargeError(length, maxBytes);
        if (buffered.length < HEADER_BYTES + length) break;
        const body = buffered.subarray(HEADER_BYTES, HEADER_BYTES + length);
        messages.push(JSON.parse(body.toString('utf8')));
        buffered = buffered.subarray(HEADER_BYTES + length);
      }
      return messages;
    },
    get pendingBytes() {
      return buffered.length;
    },
  };
}

// Split text into pieces whose encoded {type, text} frame stays under maxBytes.
// Never splits a surrogate pair.
export function splitTextForFrames(text, type, maxBytes = MAX_OUTBOUND_BYTES) {
  const pieces = [];
  let rest = text;
  while (rest.length) {
    let end = rest.length;
    while (frameSize({ type, text: rest.slice(0, end) }) > maxBytes) {
      end = Math.floor(end / 2);
      if (end === 0) throw new FrameTooLargeError(frameSize({ type, text: rest.slice(0, 1) }), maxBytes);
    }
    end = avoidSurrogateSplit(rest, end);
    pieces.push(rest.slice(0, end));
    rest = rest.slice(end);
  }
  return pieces;
}

function frameSize(obj) {
  return Buffer.byteLength(JSON.stringify(obj), 'utf8');
}

function avoidSurrogateSplit(str, end) {
  if (end >= str.length) return end;
  const code = str.charCodeAt(end - 1);
  const isHighSurrogate = code >= 0xd800 && code <= 0xdbff;
  // A lone leading high surrogate cannot be split further; keep the pair together.
  if (isHighSurrogate) return end === 1 ? 2 : end - 1;
  return end;
}
