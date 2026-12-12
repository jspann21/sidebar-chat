import {editPassages} from './passage-edits';
import type {Edit} from './state';

export interface Change {from: number; to: number; insert: string; ambiguousFrom?: number}
type Tracking = NonNullable<Edit['tracking']>;

const word = /[\p{L}\p{M}\p{N}_]/u;
function joinsWord(left: string, right: string) {
  return !!left && !!right && word.test(left) && word.test(right);
}

// The model may quote unchanged context to locate an edit. Keep complete
// words, but exclude shared context from the part owned by Undo.
function trim(before: string, after: string, wholeWords: boolean) {
  let left = 0, right = 0;
  const limit = Math.min(before.length, after.length);
  while (left < limit && before[left] === after[left]) left++;
  if (left && /[\uD800-\uDBFF]/.test(before[left - 1])) left--;
  while (right < limit - left && before.at(-1 - right) === after.at(-1 - right)) right++;
  if (right && /[\uDC00-\uDFFF]/.test(before[before.length - right])) right--;
  if (wholeWords) {
    const splits = (s: string, at: number) => joinsWord(s[at - 1], s[at]);
    while (splits(before, left) || splits(after, left)) left--;
    while (splits(before, before.length - right) || splits(after, after.length - right)) right--;
  }
  return {left, right};
}

export function changedPart({before, after}: {before: string; after: string}) {
  const {left, right} = trim(before, after, true);
  return {left, before: before.slice(left, before.length - right), after: after.slice(left, after.length - right)};
}

// Some editor commands report a whole-document replacement for a small edit.
export function documentChange(before: string, after: string): Change {
  const {left, right} = trim(before, after, false);
  const change: Change = {from: left, to: before.length - right, insert: after.slice(left, after.length - right)};
  // For a whole-document update, "A" becoming "A A" could mean that a
  // copy was inserted on either side. Find the earliest equivalent splice.
  const limit = Math.min(before.length, after.length);
  if (left + right === limit) {
    let suffix = right;
    while (suffix < limit && before.at(-1 - suffix) === after.at(-1 - suffix)) suffix++;
    if (suffix > right) change.ambiguousFrom = limit - suffix;
  }
  return change;
}

export function uncertainPosition(change: Change, from: number, to: number) {
  return change.ambiguousFrom !== undefined && from < change.to && to > change.ambiguousFrom;
}

// Positions are relative to the document before the transaction. A change
// inside any one range retires the whole batch, including its redo.
export function shiftRanges(tracking: Tracking, text: string, changes: Change[]) {
  const ranges = [];
  for (const {from, to} of tracking.ranges) {
    let offset = 0;
    for (const change of changes) {
      if (uncertainPosition(change, from, to)) return;
      const {from: start, to: end, insert} = change;
      if (start === end && start === from && from === to) return;
      if (end <= from) {
        if (end === from && joinsWord(insert.at(-1) ?? '', text[from])) return;
        offset += insert.length - (end - start);
      } else if (start >= to) {
        if (start === to && joinsWord(text[to - 1], insert[0])) return;
        break;
      } else return;
    }
    ranges.push({from: from + offset, to: to + offset});
  }
  return ranges;
}

export function editChanges(edit: Edit, text: string, undo: boolean): Change[] {
  const passages = editPassages(edit).filter(p => p.before !== p.after);
  if (!passages.length || (edit.tracking && edit.tracking.ranges.length !== passages.length))
    throw new Error('The edit is incomplete. Request a fresh revision.');
  return passages.map((passage, index) => {
    const part = changedPart(passage);
    const original = undo ? part.after : part.before;
    const range = edit.tracking?.ranges[index];
    const from = range ? range.from : passage.beforeStart + part.left;
    const to = from + original.length;
    if ((range && range.to !== to) || text.slice(from, to) !== original)
      throw new Error('The edited passage has changed. Request a fresh revision.');
    return {from, to, insert: undo ? part.before : part.after};
  });
}

export function applyChanges(text: string, changes: Change[]) {
  let result = '', cursor = 0;
  const ranges = [];
  for (const {from, to, insert} of changes) {
    if (from < cursor || to < from || to > text.length) throw new Error('These edits can no longer be separated safely.');
    result += text.slice(cursor, from);
    ranges.push({from: result.length, to: result.length + insert.length});
    result += insert;
    cursor = to;
  }
  return {text: result + text.slice(cursor), ranges};
}
