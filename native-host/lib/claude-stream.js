// Parser for `claude -p --output-format stream-json --verbose --include-partial-messages` stdout.
// Feed it decoded string chunks; it returns events:
//   {type: 'delta', text}                          streamed text
//   {type: 'result', isError, subtype, text}       final result line
// Non-JSON lines and unrelated event types are ignored.

export function createClaudeStreamParser() {
  let pending = '';
  let sawDelta = false;

  function parseLine(line) {
    const trimmed = line.trim();
    if (!trimmed) return [];
    let obj;
    try {
      obj = JSON.parse(trimmed);
    } catch {
      return [];
    }
    if (!obj || typeof obj !== 'object') return [];

    if (obj.type === 'stream_event') {
      const event = obj.event;
      if (
        event?.type === 'content_block_delta' &&
        event.delta?.type === 'text_delta' &&
        typeof event.delta.text === 'string' &&
        event.delta.text
      ) {
        sawDelta = true;
        return [{ type: 'delta', text: event.delta.text }];
      }
      return [];
    }

    if (obj.type === 'result') {
      const isError = obj.is_error === true || (typeof obj.subtype === 'string' && obj.subtype !== 'success');
      const text = typeof obj.result === 'string' ? obj.result : '';
      const events = [];
      // Fallback: nothing was streamed but the final result carries the text.
      if (!isError && !sawDelta && text) events.push({ type: 'delta', text });
      events.push({ type: 'result', isError, subtype: obj.subtype ?? null, text });
      return events;
    }

    return [];
  }

  return {
    push(chunk) {
      pending += chunk;
      const lines = pending.split('\n');
      pending = lines.pop();
      return lines.flatMap(parseLine);
    },
    end() {
      const last = pending;
      pending = '';
      return parseLine(last);
    },
  };
}
