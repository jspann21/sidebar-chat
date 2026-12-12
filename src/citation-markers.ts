import type {WebCitation} from './state';

// Search references in tool arguments can arrive as private-use delimiters
// around one or more result IDs. Only URL annotations carry usable links.
const marker = /\uE200cite(?:\uE202[^\uE200-\uE202\r\n]+)+\uE201/g;

export function cleanWebReply(text: string, webCitations?: WebCitation[]) {
  if (!text.includes('\uE200')) return {text, webCitations};
  let clean = '', cursor = 0;
  const removed: {start: number; end: number}[] = [];
  for (const match of text.matchAll(marker)) {
    let start = match.index;
    const end = start + match[0].length;
    // Drop the separator before a trailing citation, preserving Markdown indentation.
    if (start > cursor && text[start - 1] === ' ' && /\S/.test(text[start - 2] ?? '') &&
        (end === text.length || /[\s.,;:!?)]/.test(text[end]))) start--;
    clean += text.slice(cursor, start);
    removed.push({start, end});
    cursor = end;
  }
  if (!cursor) return {text, webCitations};
  // Offsets already use JS string positions here. Keep each URL on its original block.
  const adjusted = webCitations?.map(citation => {
    const position = citation.end;
    if (position === undefined) return citation;
    let end = position;
    for (const range of removed) {
      if (position <= range.start) break;
      end -= Math.min(position, range.end) - range.start;
    }
    return {...citation, end};
  });
  return {text: clean + text.slice(cursor), webCitations: adjusted};
}

export function stripCitationMarkers(text: string) {
  return cleanWebReply(text).text;
}

// A streaming frame may end midway through the marker, even before "cite".
export function visibleStreamText(text: string) {
  const start = text.lastIndexOf('\uE200');
  if (start === -1) return text;
  const tail = text.slice(start);
  const prefix = '\uE200cite\uE202';
  return prefix.startsWith(tail) || (tail.startsWith(prefix) && !tail.includes('\uE201'))
    ? text.slice(0, start) : text;
}
