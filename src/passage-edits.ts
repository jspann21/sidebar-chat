import type {Edit} from './state';
import {stripCitationMarkers} from './citation-markers';

export function normalizeLineEndings(markdown: string) {
  return markdown.replace(/\r\n?/g, '\n');
}

export function cleanReplacement(markdown: string) {
  const replacement = stripCitationMarkers(normalizeLineEndings(markdown));
  if (markdown.trim() && !replacement.trim()) throw new Error('The proposed edit contained only a citation. Try the edit again.');
  return replacement;
}

export function uniquePassageStart(text: string, quote: string) {
  if (!quote) return -1;
  const start = text.indexOf(quote);
  return start >= 0 && text.indexOf(quote, start + 1) === -1 ? start : -1;
}

// Resolve every match against the same snapshot before constructing an atomic edit.
export function passageReplacement(text: string, changes: unknown): Pick<Edit, 'start' | 'before' | 'after' | 'passages'> | undefined {
  if (!Array.isArray(changes)) throw new Error('The proposal contains an incomplete passage change.');
  if (!changes.length) return;
  const matches = changes.map((change: {original?: unknown; replacement?: unknown; label?: unknown} | null) => {
    if (!change || typeof change.original !== 'string' || !change.original || typeof change.replacement !== 'string')
      throw new Error('The proposal contains an incomplete passage change.');
    const original = normalizeLineEndings(change.original), replacement = cleanReplacement(change.replacement);
    const start = uniquePassageStart(text, original);
    if (start < 0)
      throw new Error('A proposed passage could not be located uniquely. Select the intended passage and retry.');
    const label = typeof change.label === 'string' ? stripCitationMarkers(change.label).trim() : undefined;
    return {start, end: start + original.length, replacement, label};
  }).sort((a, b) => a.start - b.start);
  const start = matches[0].start;
  let cursor = start, after = '';
  const passages = [];
  for (const match of matches) {
    if (match.start < cursor) throw new Error('The proposed passages overlap. Request a single revision for the overlapping text.');
    after += text.slice(cursor, match.start);
    passages.push({beforeStart: match.start - start, beforeLength: match.end - match.start,
      afterStart: after.length, afterLength: match.replacement.length, label: match.label});
    after += match.replacement;
    cursor = match.end;
  }
  return {start, before: text.slice(start, cursor), after, passages};
}

export function editPassages(edit: Edit) {
  if (!edit.passages) return [{before: edit.before, after: edit.after, beforeStart: edit.start, afterStart: edit.start, label: edit.label}];
  return edit.passages.map(p => ({
    before: edit.before.slice(p.beforeStart, p.beforeStart + p.beforeLength),
    after: edit.after.slice(p.afterStart, p.afterStart + p.afterLength),
    beforeStart: edit.start + p.beforeStart, afterStart: edit.start + p.afterStart, label: p.label,
  }));
}

export function editPassageLabel({label, before, after}: ReturnType<typeof editPassages>[number]) {
  const title = (label?.trim() || after.trim() || before.trim() || 'Edited passage').replace(/\s+/g, ' ');
  return title.length > 58 ? title.slice(0, 57).trimEnd() + '…' : title;
}

export function changedLines(note: string, offset: number, current: string, other: string) {
  let first = 0, end = current.length, otherEnd = other.length;
  while (first < end && first < otherEnd && current[first] === other[first]) first++;
  while (end > first && otherEnd > first && current[end - 1] === other[otherEnd - 1]) { end--; otherEnd--; }
  while (first < end && /\s/.test(current[first])) first++;
  while (end > first && /\s/.test(current[end - 1])) end--;
  // Deletions point to the next line, or the previous line if the edit was at the end of the note.
  const start = Math.min(offset + first, Math.max(0, note.trimEnd().length - 1));
  const lineStart = start ? note.lastIndexOf('\n', start - 1) + 1 : 0;
  const lineEnd = note.indexOf('\n', Math.max(start, offset + end - 1));
  return {start: lineStart, quote: note.slice(lineStart, lineEnd < 0 ? note.length : lineEnd)};
}
