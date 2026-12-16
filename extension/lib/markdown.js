// Minimal, safe Markdown subset -> small AST. Pure: no DOM. The side panel renders the AST
// with createElement/textContent, so model output is never interpreted as HTML.
//
// Blocks:  {type:'heading', level, inlines} | {type:'paragraph', inlines}
//          | {type:'list', ordered, start, items: inlines[]} | {type:'rule'}
// Inlines: {type:'text'|'strong'|'em'|'code', text}
// Partial input (mid-stream) must parse cleanly: unclosed markers stay literal text.

const MAX_HEADING_LEVEL = 6;
// Kept free of overlapping quantifiers (no backtracking blowup on long whitespace runs);
// closing hashes are stripped by stripClosingHashes instead.
const HEADING = new RegExp(`^(#{1,${MAX_HEADING_LEVEL}})\\s+(.*)$`);
const BULLET = /^\s*[-*+]\s+(.*)$/;
const ORDERED = /^\s*(\d{1,9})[.)]\s+(.*)$/;
const RULE = /^\s*([-*_])(?:\s*\1){2,}\s*$/;
const INDENTED = /^\s+\S/;
const BLANK = /^\s*$/;

// "Title ##" -> "Title"; a hash run not preceded by whitespace ("C#") is kept.
function stripClosingHashes(raw) {
  const text = raw.trim();
  let end = text.length;
  while (end > 0 && text[end - 1] === '#') end--;
  if (end === text.length) return text;
  if (end === 0) return '';
  return /\s/.test(text[end - 1]) ? text.slice(0, end).trimEnd() : text;
}

const STRONG_MARKERS = ['**', '__'];
const EM_MARKER = '*';
const CODE_MARKER = '`';

export function parseMarkdown(source) {
  const text = typeof source === 'string' ? source : '';
  const blocks = [];
  let open = null; // paragraph or list still accepting lines

  const close = () => {
    open = null;
  };

  for (const line of text.split(/\r?\n/)) {
    if (BLANK.test(line)) {
      close();
      continue;
    }
    const heading = HEADING.exec(line);
    if (heading) {
      close();
      blocks.push({ type: 'heading', level: heading[1].length, raw: stripClosingHashes(heading[2]) });
      continue;
    }
    if (RULE.test(line)) {
      close();
      blocks.push({ type: 'rule' });
      continue;
    }
    const bullet = BULLET.exec(line);
    const ordered = bullet ? null : ORDERED.exec(line);
    if (bullet || ordered) {
      const isOrdered = Boolean(ordered);
      const itemText = bullet ? bullet[1] : ordered[2];
      if (!(open?.type === 'list' && open.ordered === isOrdered)) {
        open = { type: 'list', ordered: isOrdered, start: isOrdered ? Number(ordered[1]) : 1, rawItems: [] };
        blocks.push(open);
      }
      open.rawItems.push(itemText);
      continue;
    }
    if (open?.type === 'list' && INDENTED.test(line)) {
      const last = open.rawItems.length - 1;
      open.rawItems[last] = `${open.rawItems[last]} ${line.trim()}`;
      continue;
    }
    if (open?.type === 'paragraph') {
      open.raw = `${open.raw} ${line.trim()}`;
      continue;
    }
    open = { type: 'paragraph', raw: line.trim() };
    blocks.push(open);
  }

  return blocks.map(finishBlock);
}

function finishBlock(block) {
  switch (block.type) {
    case 'heading':
      return { type: 'heading', level: block.level, inlines: parseInline(block.raw) };
    case 'paragraph':
      return { type: 'paragraph', inlines: parseInline(block.raw) };
    case 'list':
      return { type: 'list', ordered: block.ordered, start: block.start, items: block.rawItems.map(parseInline) };
    default:
      return block;
  }
}

export function parseInline(source) {
  const text = typeof source === 'string' ? source : '';
  const out = [];
  let buffer = '';
  const flush = () => {
    if (buffer) out.push({ type: 'text', text: buffer });
    buffer = '';
  };
  const push = (type, content) => {
    flush();
    out.push({ type, text: content });
  };

  let i = 0;
  while (i < text.length) {
    if (text.startsWith(CODE_MARKER, i)) {
      const end = text.indexOf(CODE_MARKER, i + CODE_MARKER.length);
      if (end > i + CODE_MARKER.length) {
        push('code', text.slice(i + CODE_MARKER.length, end));
        i = end + CODE_MARKER.length;
        continue;
      }
    }
    const strong = STRONG_MARKERS.find((marker) => text.startsWith(marker, i));
    if (strong) {
      const end = text.indexOf(strong, i + strong.length);
      const content = end === -1 ? '' : text.slice(i + strong.length, end);
      if (content.trim()) {
        push('strong', content);
        i = end + strong.length;
        continue;
      }
      buffer += strong;
      i += strong.length;
      continue;
    }
    if (text.startsWith(EM_MARKER, i) && text[i + 1] && !/\s/.test(text[i + 1])) {
      const end = text.indexOf(EM_MARKER, i + 1);
      if (end > i + 1 && !/\s/.test(text[end - 1])) {
        push('em', text.slice(i + 1, end));
        i = end + 1;
        continue;
      }
    }
    buffer += text[i];
    i += 1;
  }
  flush();
  return out;
}
