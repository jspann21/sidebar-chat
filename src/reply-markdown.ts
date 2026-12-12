import {sanitizeHTMLToDom, Notice, parseLinktext, TFile, type App} from 'obsidian';
import MarkdownIt from 'markdown-it';
import type {WebCitation} from './state';
import {prependSourceIcon, sourceDomain, sourceUrl} from './web-search';
import {cleanWebReply} from './citation-markers';

const md = new MarkdownIt({html: false, linkify: false, breaks: true});
md.validateLink = url => !!sourceUrl(url);
md.renderer.rules.image = (tokens, i) => md.utils.escapeHtml(tokens[i].content || 'Image');
md.renderer.rules.link_open = (tokens, i, options, _env, renderer) => {
  tokens[i].attrJoin('class', 'cg-web-source cg-external-link');
  tokens[i].attrSet('target', '_blank');
  tokens[i].attrSet('rel', 'noopener noreferrer');
  return renderer.renderToken(tokens, i, options);
};

md.inline.ruler.before('link', 'wiki_link', (state, silent) => {
  const start = state.pos;
  const embed = state.src.startsWith('![[', start);
  if (!embed && !state.src.startsWith('[[', start)) return false;
  const contentStart = start + (embed ? 3 : 2);
  const end = state.src.indexOf(']]', contentStart);
  if (end < 0 || end + 2 > state.posMax) return false;
  const content = state.src.slice(contentStart, end);
  if (/[\n[\]]/.test(content)) return false;
  const pipe = content.indexOf('|');
  const path = (pipe < 0 ? content : content.slice(0, pipe)).trim();
  if (!path) return false;
  if (!silent) {
    const token = state.push(embed ? 'text' : 'wiki_link', '', 0);
    token.content = embed ? state.src.slice(start, end + 2) : (pipe < 0 ? path : content.slice(pipe + 1).trim() || path);
    token.meta = path;
  }
  state.pos = end + 2;
  return true;
});
md.renderer.rules.wiki_link = (tokens, i) => {
  const token = tokens[i];
  return '<span data-cg-wiki="' + md.utils.escapeHtml(String(token.meta)) + '">' + md.utils.escapeHtml(token.content) + '</span>';
};

// Inspect block tokens so examples inside fences, inline code, and escaped markers stay literal.
md.core.ruler.before('inline', 'callout', state => {
  state.tokens.forEach((token, i, tokens) => {
    const inline = tokens[i + 2];
    if (token.type !== 'blockquote_open' || tokens[i + 1]?.type !== 'paragraph_open' || inline?.type !== 'inline') return;
    const match = /^\[!([\w-]+)\]([+-]?)[ \t]*([^\n]*)(?:\n|$)/.exec(inline.content);
    if (!match) return;
    token.attrSet('data-callout', match[1].toLowerCase());
    token.attrSet('data-fold', match[2]);
    token.attrSet('data-title', match[3].trim() || match[1][0].toUpperCase() + match[1].slice(1));
    inline.content = inline.content.slice(match[0].length);
  });
});
md.core.ruler.after('inline', 'task_checkbox', state => {
  state.tokens.forEach((token, i, tokens) => {
    const inline = tokens[i + 2], first = inline?.children?.[0];
    if (token.type !== 'list_item_open' || tokens[i + 1]?.type !== 'paragraph_open' || inline?.type !== 'inline' || first?.type !== 'text') return;
    const match = /^\[([ xX])\](?:[ \t]+|$)/.exec(inline.content);
    if (!match || !first.content.startsWith(match[0])) return;
    token.attrJoin('class', 'cg-task');
    const box = new state.Token('task_checkbox', 'input', 0);
    box.attrSet('type', 'checkbox'); box.attrSet('disabled', ''); box.attrSet('aria-label', match[1] === ' ' ? 'Incomplete' : 'Complete');
    if (match[1] !== ' ') box.attrSet('checked', '');
    first.content = first.content.slice(match[0].length);
    inline.children!.unshift(box);
  });
});

function sourceKey(url: URL) {
  if (url.searchParams.get('utm_source') !== 'openai') return url.href;
  const key = new URL(url.href);
  key.searchParams.delete('utm_source');
  return key.href;
}

function tableCellBoundaries(line: string) {
  const prefix = line.match(/^(?:[ \t]*>[ \t]?)*[ \t]*(?:(?:[-+*]|\d+[.)])[ \t]+)?/)?.[0].length ?? 0;
  const first = line[prefix] === '|' ? prefix + 1 : prefix;
  const boundaries = [...line.slice(first).matchAll(/(?<!\\)\|/g)].map(match => first + match.index + 1);
  return [first, ...boundaries, line.length + 1];
}

md.core.ruler.after('inline', 'web_citations', state => {
  const citations = (state.env as {webCitations?: WebCitation[]} | undefined)?.webCitations;
  if (!citations?.length) return;
  const citedUrls = citations.flatMap(citation => {
    const url = sourceUrl(citation.url);
    return url ? [{url, end: citation.end, key: sourceKey(url)}] : [];
  });
  const citedKeys = new Set(citedUrls.map(citation => citation.key));
  const linkedSources = new Set<string>();
  const lines = state.src.split('\n');
  let offset = 0;
  const lineStarts = lines.map(line => {
    const start = offset;
    offset += line.length + 1;
    return start;
  });
  lineStarts.push(offset);
  type Block = {start: number; end: number; children: typeof state.tokens; sources: Set<string>};
  const blocks: Block[] = [];
  let tableRow: {start: number; boundaries: number[]; column: number} | undefined;
  for (const token of state.tokens) {
    if (token.type === 'tr_open' && token.map) {
      const line = token.map[0];
      tableRow = {start: lineStarts[line], boundaries: tableCellBoundaries(lines[line]), column: 0};
    }
    if (token.type === 'tr_close') tableRow = undefined;
    if (token.type !== 'inline' || !token.children) continue;
    const children = token.children;
    if (tableRow) {
      const {start, boundaries, column} = tableRow;
      const left = boundaries[column], right = boundaries[column + 1];
      if (left !== undefined && right !== undefined) blocks.push({start: start + left, end: start + right, children, sources: new Set()});
      tableRow.column++;
    } else if (token.map) {
      const [first, last] = token.map;
      blocks.push({start: lineStarts[first], end: lineStarts[last], children, sources: new Set()});
    }
    for (const [index, child] of children.entries()) {
      if (child.type !== 'link_open') continue;
      const url = sourceUrl(child.attrGet('href') ?? '');
      if (!url) continue;
      const key = sourceKey(url);
      if (!citedKeys.has(key)) continue;
      linkedSources.add(key);
      child.attrJoin('class', 'cg-web-citation');
      child.attrSet('data-cg-source-domain', sourceDomain(url));
      const before = children[index - 1];
      if (before?.type !== 'text' || !before.content.endsWith('(')) continue;
      const close = children.findIndex((token, position) => position > index && token.type === 'link_close');
      const after = close < 0 ? undefined : children[close + 1];
      if (after?.type === 'text' && after.content.startsWith(')')) {
        before.content = before.content.slice(0, -1).replace(/\S$/, '$& ');
        after.content = after.content.slice(1);
      }
    }
  }
  const unplacedSources = new Set<string>();
  for (const {url, end, key} of citedUrls) {
    if (linkedSources.has(key)) continue;
    const position = end === undefined ? undefined : Math.max(0, end - 1);
    const block = position === undefined ? blocks.at(-1) : blocks.find(block => position >= block.start && position < block.end);
    const sources = block?.sources ?? unplacedSources;
    if (sources.has(key)) continue;
    sources.add(key);
    const chip = new state.Token('web_citation', 'a', 0);
    chip.attrSet('class', 'cg-web-source cg-external-link cg-web-citation');
    chip.attrSet('href', url.href);
    chip.attrSet('target', '_blank');
    chip.attrSet('rel', 'noopener noreferrer');
    const domain = sourceDomain(url);
    chip.attrSet('aria-label', 'Open source from ' + domain);
    chip.attrSet('data-cg-source-domain', domain);
    chip.content = domain;
    (block?.children ?? state.tokens).push(chip);
  }
});
md.renderer.rules.web_citation = (tokens, index, _options, _env, renderer) =>
  ' <a' + renderer.renderAttrs(tokens[index]) + '>' + md.utils.escapeHtml(tokens[index].content) + '</a>';

export function markdown(parent: HTMLElement, value: string, app: App, source: string | null, webCitations?: WebCitation[]) {
  parent.addClass('cg-markdown');
  const clean = cleanWebReply(value, webCitations);
  parent.replaceChildren(sanitizeHTMLToDom(md.render(clean.text, {webCitations: clean.webCitations})));
  for (const chip of parent.querySelectorAll<HTMLAnchorElement>('a[data-cg-source-domain]')) {
    prependSourceIcon(chip, chip.dataset.cgSourceDomain!);
  }
  for (const quote of parent.querySelectorAll<HTMLElement>('blockquote[data-callout]')) {
    const fold = quote.dataset.fold;
    const callout = createEl(fold ? 'details' : 'div');
    callout.className = 'callout'; callout.dataset.callout = quote.dataset.callout;
    if (fold === '+') callout.setAttribute('open', '');
    const title = callout.createEl(fold ? 'summary' : 'div', {cls: 'callout-title'});
    title.append(sanitizeHTMLToDom(md.renderInline(quote.dataset.title ?? '')));
    const content = callout.createDiv({cls: 'callout-content'});
    if (quote.firstElementChild?.matches('p:empty')) quote.firstElementChild.remove();
    content.append(...quote.childNodes);
    quote.replaceWith(callout);
  }
  for (const span of parent.querySelectorAll<HTMLElement>('[data-cg-wiki]')) {
    if (span.closest('a')) continue;
    const target = span.dataset.cgWiki!;
    const {path, subpath} = parseLinktext(target);
    const resolve = () => path ? app.metadataCache.getFirstLinkpathDest(path, source ?? '') : source && app.vault.getAbstractFileByPath(source);
    const file = resolve();
    span.title = target;
    if (!(file instanceof TFile) || file.extension !== 'md') continue;
    const link = createEl('button');
    link.type = 'button'; link.className = 'cg-wikilink'; link.textContent = span.textContent; link.title = target;
    link.onclick = event => {
      const current = resolve();
      if (!(current instanceof TFile) || current.extension !== 'md') { new Notice('This note is no longer available.'); return; }
      void app.workspace.openLinkText(current.path + subpath, source ?? '', event.ctrlKey || event.metaKey)
        .catch(() => new Notice('Could not open the linked note.'));
    };
    span.replaceWith(link);
  }
}
