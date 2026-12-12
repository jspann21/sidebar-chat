import type {WebCitation} from './state';
import {icon} from './ui';
import {stripCitationMarkers} from './citation-markers';

export function sourceUrl(value: string) {
  const url = URL.parse(value);
  return url && (url.protocol === 'https:' || url.protocol === 'http:') && !url.username && !url.password ? url : undefined;
}

export function sourceDomain(url: URL) { return url.hostname.replace(/^www\./, ''); }

export function prependSourceIcon(chip: HTMLElement, domain: string) {
  const fallback = icon(chip, 'globe');
  fallback.setAttribute('aria-hidden', 'true');
  chip.prepend(fallback);

  const host = domain.replace(/\.$/, '');
  if (!/^[a-z\d.-]+\.[a-z][a-z\d-]+$/i.test(host) || /\.(?:localhost|local|example|invalid|test)$/i.test(host)) return;
  const favicon = createEl('img');
  favicon.className = 'cg-web-favicon';
  favicon.alt = '';
  favicon.draggable = false;
  favicon.referrerPolicy = 'no-referrer';
  favicon.decoding = 'async';
  favicon.fetchPriority = 'low';
  favicon.addEventListener('load', () => fallback.replaceWith(favicon), {once: true});
  favicon.src = 'https://icons.duckduckgo.com/ip3/' + host + '.ico';
}

export function renderWebSources(preview: HTMLElement, sources: ReadonlySet<string>) {
  const domains = new Map<string, number>();
  for (const source of sources) {
    const url = sourceUrl(source);
    if (!url) continue;
    const domain = sourceDomain(url);
    domains.set(domain, (domains.get(domain) ?? 0) + 1);
  }
  preview.empty();
  preview.createDiv({cls: 'cg-web-count', text: 'Searched ' + sources.size + (sources.size === 1 ? ' source' : ' sources')});
  const chips = preview.createDiv({cls: 'cg-web-chips'});
  let remaining = sources.size;
  for (const [domain, count] of [...domains].slice(0, 6)) {
    const chip = chips.createSpan({cls: 'cg-web-source'});
    prependSourceIcon(chip, domain);
    chip.createSpan({text: domain});
    if (count > 1) chip.createSpan({cls: 'cg-web-extra', text: '+' + (count - 1)});
    remaining -= count;
  }
  if (remaining) chips.createSpan({cls: 'cg-web-source cg-web-extra', text: '+' + remaining + ' more'});
}

export function replyWithWebLinks(text: string, citations?: WebCitation[]) {
  text = stripCitationMarkers(text);
  if (!citations?.length) return text;
  const links = new Map<string, string>();
  for (const citation of citations) {
    const url = sourceUrl(citation.url);
    if (url) links.set(url.href, stripCitationMarkers(citation.title ?? '') || sourceDomain(url));
  }
  return links.size ? text + '\n\n' + Array.from(links, ([url, title]) =>
    '[' + title.replace(/[[\]]/g, '') + '](<' + url.replace(/[<>]/g, '') + '>)').join(' · ') : text;
}
