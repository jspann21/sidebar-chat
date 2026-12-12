import {changedPart, uncertainPosition, type Change} from './edit-history';
import {changedLines, editPassages} from './passage-edits';
import type {Edit, PassageTarget} from './state';

// An edit link points at the readable passage, which can include more
// context than the smaller span owned by Undo.
export function editTargets(edit: Edit, text: string, hash: string): PassageTarget[] {
  const applied = edit.status === 'applied';
  return editPassages(edit).filter(p => p.before !== p.after).map((passage, index) => {
    let current = applied ? passage.after : passage.before;
    const other = applied ? passage.before : passage.after;
    const range = edit.tracking?.ranges[index];
    let from = passage.beforeStart;
    if (range) {
      from = range.from - changedPart(passage).left;
      if (from < 0 || text.slice(from, from + current.length) !== current) {
        from = range.from;
        current = text.slice(from, range.to);
      }
    }
    if (!current.trim() || (edit.passages && (current.includes('\n') || other.includes('\n')))) {
      const line = changedLines(text, from, current, other);
      from = line.start;
      current = line.quote;
    }
    return {hash, from, to: from + current.length};
  });
}

// Follow the original occurrence through each editor transaction. If it is
// deleted, retain the last valid version so native Undo can restore the link.
// Searching the rest of the note could silently select an unrelated copy.
export function moveTarget(target: PassageTarget, beforeHash: string, afterHash: string, after: string, changes: Change[]) {
  if (target.hash !== beforeHash) return;
  let {from, to} = target;
  let typingEnd = false, touched = false;
  let prefix = '', suffix = '';
  for (let i = changes.length - 1; i >= 0; i--) {
    if (uncertainPosition(changes[i], from, to)) return;
    const {from: start, to: end, insert} = changes[i];
    const delta = insert.length - (end - start);
    if (end <= from) {
      if (start === end && end === from) prefix = insert;
      from += delta;
      to += delta;
    } else if (start >= to) {
      if (start === to && start === end) suffix = insert;
    } else {
      touched = true;
      // A replacement spanning beyond both edges has no clear subrange.
      if (start <= from && end >= to && (start < from || end > to)) return;
      if (end >= to) {
        to = start + insert.length;
        typingEnd = insert.length === 1;
      } else to += delta;
      if (start < from) from = start + insert.length;
    }
  }
  if (from >= to || (touched && !after.slice(from, to).trim())) return;
  // Include letters added to the first or last word. Separate sentences
  // beside the passage are outside it. Keep following a typed replacement.
  const word = /[\p{L}\p{M}\p{N}_]/u;
  if (prefix && word.test(after[from]))
    from -= prefix.match(/[\p{L}\p{M}\p{N}_]+$/u)?.[0].length ?? 0;
  if (target.typingEnd && suffix.length === 1 && suffix !== '\n') {
    to++;
    typingEnd = true;
  } else if (suffix && word.test(after[to - 1])) {
    to += suffix.match(/^[\p{L}\p{M}\p{N}_]+/u)?.[0].length ?? 0;
  }
  Object.assign(target, {hash: afterHash, from, to, typingEnd});
}
