import {Menu, Modal, Notice, Scope, setIcon} from 'obsidian';
import type ChatPlugin from './main';
import {efforts, type Effort} from './state';
export function button(parent: HTMLElement, name: string, action: () => void, icon?: string, cls = '') {
  // Obsidian displays aria-label as a tooltip. A title would also show Chromium's tooltip.
  const el = parent.createEl('button', {cls: 'cg-button ' + cls, attr: {type: 'button', 'aria-label': name}});
  if (icon) setIcon(el, icon);
  else el.setText(name);
  el.onclick = action;
  return el;
}
export function icon(parent: HTMLElement, id: string) { const el = parent.createSpan({cls: 'cg-icon'}); setIcon(el, id); return el; }
function transcriptSelection(root: HTMLElement) {
  const selection = root.ownerDocument.getSelection();
  return selection?.rangeCount && !selection.isCollapsed && root.contains(selection.getRangeAt(0).commonAncestorContainer)
    ? selection : undefined;
}
// Markdown rendering replaces text nodes. Keep positions relative to each message,
// so changes to the activity label or the rest of the thread don't shift the highlight.
export function rememberTranscriptSelection(root: HTMLElement) {
  const selection = transcriptSelection(root);
  if (!selection) return;
  const messages = Array.from(root.querySelectorAll('.cg-message'));
  const point = (node: Node, offset: number) => {
    const index = messages.findIndex(message => message.contains(node));
    if (index < 0) return;
    const prefix = root.ownerDocument.createRange();
    prefix.selectNodeContents(messages[index]);
    prefix.setEnd(node, offset);
    const position = prefix.toString().length;
    return (updated: NodeListOf<Element>) => {
      if (!updated[index]) return;
      const walker = root.ownerDocument.createTreeWalker(updated[index], NodeFilter.SHOW_TEXT);
      let remaining = position;
      for (let text = walker.nextNode(); text; text = walker.nextNode()) {
        const length = text.nodeValue!.length;
        if (remaining <= length) return {text, offset: remaining};
        remaining -= length;
      }
      return undefined;
    };
  };
  const {anchorNode, focusNode} = selection;
  if (!anchorNode || !focusNode) return;
  const anchor = point(anchorNode, selection.anchorOffset);
  const focus = point(focusNode, selection.focusOffset);
  const original = selection.toString();
  const scrollTop = root.scrollTop;
  return () => {
    root.scrollTop = scrollTop;
    if ((anchorNode.isConnected && focusNode.isConnected) || !anchor || !focus) return;
    const updated = root.querySelectorAll('.cg-message');
    const a = anchor(updated), b = focus(updated);
    if (!a || !b) return;
    selection.setBaseAndExtent(a.text, a.offset, b.text, b.offset);
    if (selection.toString() !== original) selection.removeAllRanges();
  };
}
export function enableTranscriptCopy(root: HTMLElement) {
  root.tabIndex = -1;
  const copy = async (text: string) => {
    try { await root.ownerDocument.defaultView!.navigator.clipboard.writeText(text); }
    catch { new Notice('Could not copy the selected text.'); }
  };
  root.addEventListener('contextmenu', event => {
    const text = transcriptSelection(root)?.toString();
    if (!text) return;
    event.preventDefault();
    event.stopPropagation();
    new Menu().addItem(item => item.setTitle('Copy').setIcon('copy').onClick(() => copy(text)))
      .showAtMouseEvent(event);
  });
  root.addEventListener('keydown', event => {
    if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey || event.key.toLowerCase() !== 'c') return;
    const text = transcriptSelection(root)?.toString();
    if (!text) return;
    event.preventDefault();
    event.stopPropagation();
    void copy(text);
  });
}
export function effortIcon(parent: HTMLElement, effort?: Effort) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = parent.ownerDocument.createElementNS(ns, 'svg');
  svg.setAttribute('class', 'svg-icon cg-effort-icon');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  const dial = parent.ownerDocument.createElementNS(ns, 'circle');
  dial.setAttribute('cx', '12');
  dial.setAttribute('cy', '14');
  dial.setAttribute('r', '7');
  const fill = effort ? efforts[effort][2] : 0;
  const radius = 6.2;
  if (fill === 1) {
    const full = dial.cloneNode() as SVGCircleElement;
    full.setAttribute('r', String(radius));
    full.classList.add('cg-effort-fill');
    svg.append(full);
  } else if (fill > 0) {
    const sector = parent.ownerDocument.createElementNS(ns, 'path');
    const angle = 2 * Math.PI * fill;
    const x = 12 + radius * Math.sin(angle), y = 14 - radius * Math.cos(angle);
    sector.setAttribute('d', `M12 14 V${14 - radius} A${radius} ${radius} 0 ${fill > .5 ? 1 : 0} 1 ${x} ${y} Z`);
    sector.classList.add('cg-effort-fill');
    svg.append(sector);
  }
  const crown = parent.ownerDocument.createElementNS(ns, 'path');
  crown.setAttribute('d', 'M10 2h4m-2 0v2m5.75 4.25 1.5-1.5');
  svg.append(dial, crown);
  parent.append(svg);
}
export function keepPickerEscape(plugin: ChatPlugin, surface: HTMLElement) {
  const win = surface.ownerDocument.defaultView;
  if (!win || !CSS.supports('appearance: base-select') || !CSS.supports('selector(select:open)')) return () => {};
  const scope = new Scope();
  // Let Chromium dismiss the open picker before Obsidian handles Escape for the window.
  scope.register([], 'Escape', () => true);
  let frame = 0;
  let active = false;
  const stop = () => {
    win.cancelAnimationFrame(frame);
    if (active) plugin.app.keymap.popScope(scope);
    active = false;
  };
  const watch = (event: Event) => {
    const select = (event.target as Element | null)?.closest('select.dropdown');
    if (!select) return;
    win.cancelAnimationFrame(frame);
    const check = () => {
      if (!select.isConnected || !select.matches(':open')) { stop(); return; }
      if (!active) { plugin.app.keymap.pushScope(scope); active = true; }
      frame = win.requestAnimationFrame(check);
    };
    frame = win.requestAnimationFrame(check);
  };
  surface.addEventListener('pointerdown', watch);
  surface.addEventListener('keydown', watch);
  return () => {
    surface.removeEventListener('pointerdown', watch);
    surface.removeEventListener('keydown', watch);
    stop();
  };
}
export function openThemedModal(plugin: ChatPlugin, modal: Modal) {
  modal.modalEl.addClass('cg-dialog');
  const release = plugin.themeSurface(modal.modalEl);
  const releasePicker = keepPickerEscape(plugin, modal.modalEl);
  const close = modal.onClose.bind(modal);
  modal.onClose = () => { releasePicker(); release(); close(); };
  modal.open();
}
export function dialog(plugin: ChatPlugin, title: string, render: (body: HTMLElement, modal: Modal) => void) {
  const modal = new Modal(plugin.app);
  modal.setTitle(title);
  render(modal.contentEl, modal);
  openThemedModal(plugin, modal);
  return modal;
}
export interface SidebarPanel {
  body: HTMLElement;
  footer: HTMLElement;
  header: HTMLElement;
  close: () => void;
}

export function sidebarPanel(host: HTMLElement, title: string, anchor: HTMLElement, dismissed: () => void) {
  const background = Array.from(host.querySelectorAll<HTMLElement>(':scope > :not([inert])'));
  for (const element of background) element.inert = true;
  const overlay = host.createDiv({cls: 'cg-panel-overlay'});
  const surface = overlay.createDiv({cls: 'cg-sidebar-panel', attr: {role: 'dialog', 'aria-label': title}});
  const header = surface.createDiv({cls: 'cg-sidebar-panel-header'});
  header.createEl('h2', {text: title});
  const close = (restoreFocus = true) => {
    if (!overlay.isConnected) return;
    overlay.remove();
    for (const element of background) element.inert = false;
    dismissed();
    if (restoreFocus) (anchor.isConnected ? anchor : host.querySelector<HTMLElement>('.cg-input'))?.focus({preventScroll: true});
  };
  const closeButton = button(header, 'Close ' + title, () => close(), 'x');
  const panel: SidebarPanel = {
    header,
    body: surface.createDiv({cls: 'cg-sidebar-panel-body'}),
    footer: surface.createDiv({cls: 'cg-sidebar-panel-footer'}),
    close,
  };
  overlay.addEventListener('click', event => { if (event.target === overlay) close(); });
  overlay.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || event.isComposing) return;
    event.preventDefault();
    event.stopPropagation();
    close();
  });
  closeButton.focus({preventScroll: true});
  return {panel, close};
}
