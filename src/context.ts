import type {Part} from './api';
import {MarkdownView, type App, type Editor, type TFile} from 'obsidian';

export function currentSelection(editor: Editor) {
  const from = editor.getCursor('from'), to = editor.getCursor('to');
  return from.line !== to.line || from.ch !== to.ch ? {from, to} : undefined;
}

export type Attachment = {file: File} | {note: TFile};
export function attachmentName(item: Attachment) { return 'note' in item ? item.note.path : item.file.name; }
export const fileTypes = '.md,.txt,.csv,.tsv,.json,.yaml,.yml,.xml,.html,.js,.ts,.py,.css,.pdf,.docx,.pptx,.xlsx,.png,.jpg,.jpeg,.webp,.gif';
const formats: Record<string, string> = {
  pdf: 'application/pdf', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp',
};
export async function readAttachments(app: App, attachments: Attachment[]) {
  const parts: Part[] = [];
  const names: string[] = [];
  let size = 0;
  for (const item of attachments) {
    const name = attachmentName(item);
    names.push(name);
    if ('note' in item) {
      if (app.vault.getAbstractFileByPath(item.note.path) !== item.note)
        throw new Error('The attached note was removed. Remove its chip and choose the reference again.');
      const open = app.workspace.getLeavesOfType('markdown').map(leaf => leaf.view)
        .find((view): view is MarkdownView => view instanceof MarkdownView && view.file === item.note && view.getMode() === 'source');
      const live = open?.editor.getValue();
      size += live === undefined ? item.note.stat.size : Buffer.byteLength(live, 'utf8');
      if (size > 45_000_000) throw new Error('Keep attached files under 45 MB per request.');
      parts.push({type: 'input_text', text: JSON.stringify({reference: name, contents: live ?? await app.vault.cachedRead(item.note)})});
      continue;
    }
    size += item.file.size;
    if (size > 45_000_000) throw new Error('Keep attached files under 45 MB per request.');
    const ext = name.split('.').pop()?.toLowerCase() ?? '';
    if (!fileTypes.split(',').includes('.' + ext)) throw new Error('Unsupported file type: ' + name);
    const mime = formats[ext];
    if (!mime) {
      parts.push({type: 'input_text', text: JSON.stringify({reference: name, contents: await item.file.text()})});
      continue;
    }
    const data = 'data:' + mime + ';base64,' + Buffer.from(await item.file.arrayBuffer()).toString('base64');
    if (mime.startsWith('image/')) parts.push({type: 'input_image', image_url: data});
    else parts.push({type: 'input_file', filename: name, file_data: data});
  }
  return {parts, names};
}
