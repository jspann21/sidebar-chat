import {ItemView, type Modal, Notice, TFile, WorkspaceLeaf, prepareFuzzySearch, setIcon} from 'obsidian';
import ChatPlugin, {digest, VIEW} from './main';
import {respond, transcribe, editTool, passageEditTool, citeTool, noteTools, guidance, type Part, type ResponseUpdate} from './api';
import {isLuna, resolveModel, type ModelChoice} from './models';
import {editTargets} from './passage-targets';
import {cleanWebReply, stripCitationMarkers, visibleStreamText} from './citation-markers';
import {cleanReplacement, editPassageLabel, editPassages, normalizeLineEndings, passageReplacement, uniquePassageStart} from './passage-edits';
import {appearanceLabels, automaticEdits, webSearchEnabled, modelLabel, supportedEfforts, efforts, newChat, type Chat, type Edit, type Effort, type Message, type PassageCitation, type PassageTarget, type WebCitation} from './state';
import {button, dialog, effortIcon, enableTranscriptCopy, icon, rememberTranscriptSelection, sidebarPanel, type SidebarPanel} from './ui';
import {chooseStarterModel, finishFollowups, followupBoundary, followupInstructions, parseSuggestions, starterInput,
  starterInstructions, STARTER_DEADLINE, STARTER_OUTPUT_CAP, followupStreamFilter} from './suggestions';
import {markdown} from './reply-markdown';
import {clearHistoryPanel, credentials, dictationKey, instructions, skills} from './options';
import {attachmentName, currentSelection, fileTypes, readAttachments, type Attachment} from './context';
import {brand} from './brand';
import {renderWebSources, replyWithWebLinks, sourceUrl} from './web-search';

const starterCache = new WeakMap<ChatPlugin, Map<string, Promise<string[]>>>();
type MentionRange = {start: number; end: number; query: string};
type WebPreview = {element: HTMLElement; until: number};
const searchedWebLabel = 'Searched the web';
const sourcePreviewTime = 1200;

function thinkingLabel(seconds?: number) {
  if (seconds === undefined) return 'Thought';
  if (seconds <= 5) return 'Thought for a few seconds';
  return 'Thought for ' + seconds + ' seconds';
}

function thinkingStep(text: string) {
  text = stripCitationMarkers(visibleStreamText(text));
  const heading = [...text.matchAll(/^[ \t]*(?:#{1,6}[ \t]+([^\r\n]+)|\*\*([^\r\n]+?)\*\*(?=[ \t:]|$))/gm)].at(-1);
  const line = heading?.[1] ?? heading?.[2] ?? text.trim().split(/\r?\n/, 1)[0];
  return line.replace(/^(?:#{1,6}[ \t]+|\*\*)/, '').trim() || 'Thinking…';
}

function replyTitle(message: Message, prompt: string) {
  const passages = message.edit ? editPassages(message.edit) : [];
  const label = passages.length === 1 ? passages[0].label : undefined;
  const heading = message.text.trimStart().match(/^#{1,6}[ \t]+([^\r\n]+)/)?.[1];
  const title = (label || heading || prompt).replace(/\s+/g, ' ').trim();
  return title.length > 60 ? title.slice(0, 59).trimEnd() + '…' : title;
}

function chatAge(updated: number) {
  const minutes = Math.max(0, Math.floor((Date.now() - updated) / 60_000));
  if (minutes < 1) return 'Just now';
  if (minutes < 60) return minutes + ' min ago';
  if (minutes < 1440) return Math.floor(minutes / 60) + ' hr ago';
  if (minutes < 10080) return Math.floor(minutes / 1440) + ' d ago';
  const date = new Date(updated);
  return date.toLocaleDateString(undefined, {month: 'short', day: 'numeric',
    ...(date.getFullYear() === new Date().getFullYear() ? {} : {year: 'numeric'})});
}

export class Sidebar extends ItemView {
  private chat!: Chat;
  private file: TFile | null = null;
  private boundPath: string | null = null;
  private draftTimer?: number;
  private chatFiles = new Map<string, Attachment[]>();
  private historyModal?: Modal;
  private closePanel?: (restoreFocus?: boolean) => void;
  private panel!: HTMLElement;
  private composer!: HTMLElement;
  private thread!: HTMLElement;
  private suggest!: HTMLElement;
  private starterIdentity = '';
  private starterPrompts: string[] = [];
  private starterController?: AbortController;
  private starterTimer?: number;
  private followupPrompts: string[] = [];
  private chips!: HTMLElement;
  private title!: HTMLElement;
  private noteLabel!: HTMLElement;
  private input!: HTMLTextAreaElement;
  private sendButton!: HTMLButtonElement;
  private mic!: HTMLButtonElement;
  private model!: HTMLElement;
  private modelButton!: HTMLButtonElement;
  private modelEffort!: HTMLElement;
  private status!: HTMLElement;
  private connectionEl!: HTMLElement;
  private picker!: HTMLInputElement;
  private pickingFor?: Chat;
  private menu?: HTMLElement;
  private menuResize?: ResizeObserver;
  private trigger?: HTMLElement;
  private mention?: {menu: HTMLElement; range: MentionRange; options: HTMLButtonElement[]; selected: number};
  private modelMenuIntent?: {anchor: HTMLElement};
  private frame = 0;
  private signature = '';
  private closed = true;
  private pending?: AbortController;
  private workingTimer?: number;
  private statusTimer?: number;
  private recorder?: MediaRecorder;
  private voice?: AbortController;
  private activeCredentials?: 'api' | 'plan';
  private catalogRevision = 0;
  private files: Attachment[] = [];
  private enabledSkills = new Set<string>();
  constructor(leaf: WorkspaceLeaf, private plugin: ChatPlugin) { super(leaf); }
  getViewType() { return VIEW; }
  getDisplayText() { return 'Sidebar Chat'; }
  getIcon() { return 'message-circle'; }
  focusInput() { this.input?.focus(); }
  async onOpen() {
    this.closed = false;
    this.file = this.plugin.noteView()?.file ?? null;
    this.boundPath = this.file?.path ?? null;
    this.chat = this.plugin.currentChat(this.boundPath);
    this.restoreSkills();
    this.contentEl.empty();
    this.contentEl.addClass('cg-host');
    this.register(this.plugin.themeSurface(this.contentEl));
    const chrome = this.contentEl.createDiv({cls: 'cg-chrome'});
    chrome.createSpan({text: 'Sidebar Chat'});
    const dock = () => [this.app.workspace.leftSplit, this.app.workspace.rightSplit].find(split => split === this.leaf.getRoot());
    const collapse = () => dock()?.collapse();
    const chromeMenu = button(chrome, 'Pane options', () => this.popup(chromeMenu, 'settings', m => {
      if (dock()) this.row(m, 'Collapse sidebar', collapse);
      this.row(m, 'Close pane', () => this.leaf.detach());
    }), 'chevron-down');
    button(chrome, 'Close pane', () => this.leaf.detach(), 'x');
    this.panel = this.contentEl.createDiv({cls: 'cg-panel'});
    let host = this.panel.ownerDocument.body;
    host.addClass('cg-chat-open');
    const release = () => {
      if (!Array.from(host.querySelectorAll('.cg-panel')).some(panel => panel !== this.panel))
        host.removeClass('cg-chat-open');
    };
    this.register(this.panel.onWindowMigrated(win => {
      release();
      host = win.document.body;
      host.addClass('cg-chat-open');
    }));
    this.register(release);
    const head = this.panel.createDiv({cls: 'cg-head'});
    const heading = head.createDiv({cls: 'cg-heading'});
    this.title = heading.createDiv({cls: 'cg-title'});
    this.noteLabel = heading.createDiv({cls: 'cg-note-label'});
    button(head, 'New chat', () => {
      this.syncNote();
      if (this.pending || this.voice || this.chat.messages.length || this.input.value || this.files.length || this.chat.webSearch !== undefined || this.chat.model || this.chat.planModel || this.enabledSkills.size) {
        const fresh = this.plugin.data.chats.find(c => c !== this.chat && c.notePath === this.boundPath && !c.deleted &&
          this.plugin.history.loaded(c) && !c.messages.length && !c.draft && c.webSearch === undefined && !c.model && !c.planModel && !c.skills?.length && !this.chatFiles.get(c.id)?.length) ?? newChat(this.boundPath);
        this.plugin.remember(fresh); this.switchChat(fresh, true); void this.plugin.save();
      } else this.focusInput();
    }, 'square-pen');
    const gear = button(head, 'Settings', () => this.settingsMenu(gear), 'settings');
    this.thread = this.panel.createDiv({cls: 'cg-thread'});
    enableTranscriptCopy(this.thread);
    this.suggest = this.panel.createDiv({cls: 'cg-suggestions'});
    const composer = this.composer = this.panel.createDiv({cls: 'cg-composer'});
    const entry = composer.createDiv({cls: 'cg-composer-entry'});
    const meta = entry.createDiv({cls: 'cg-composer-meta'});
    this.connectionEl = meta.createDiv({cls: 'cg-connection'});
    const warning = meta.createDiv({cls: 'cg-history-warning', attr: {role: 'status'}});
    const updateHistory = () => {
      warning.setText(this.plugin.historyWarning);
      this.menu?.querySelector<HTMLElement>('.cg-history-warning')?.setText(this.plugin.historyWarning);
    };
    updateHistory();
    this.register(this.plugin.onHistoryChange(updateHistory));
    this.status = meta.createDiv({cls: 'cg-status', attr: {role: 'status', 'aria-live': 'polite'}});
    this.chips = meta.createDiv({cls: 'cg-chips'});
    this.input = entry.createEl('textarea', {cls: 'cg-input', attr: {placeholder: 'Ask anything, @ for context', rows: '1', 'aria-label': 'Message'}});
    this.input.onbeforeinput = () => { this.syncNote(); };
    this.input.oninput = event => {
      this.storeDraft();
      this.resizeInput();
      this.updateStarter(this.boundPath ?? '');
      this.renderPromptSuggestions();
      if (!('isComposing' in event && event.isComposing)) this.updateMention(this.input.value[this.input.selectionStart - 1] === '@');
    };
    this.registerDomEvent(this.input, 'compositionend', () => this.updateMention(this.input.value[this.input.selectionStart - 1] === '@'));
    this.input.onselect = () => { if (this.mention) this.updateMention(); };
    this.input.onclick = () => { if (this.mention) this.updateMention(); };
    this.input.onkeyup = event => {
      if (this.mention && ['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) this.updateMention();
    };
    this.input.onblur = event => {
      if (this.mention && event.relatedTarget && !this.mention.menu.contains(event.relatedTarget as Node)) this.dismiss();
    };
    this.input.onkeydown = event => {
      if (event.isComposing) return;
      if (this.mention) {
        const {options, selected} = this.mention;
        if (event.key === 'Escape' || (event.key === 'Enter' && !event.shiftKey) ||
          event.key === 'ArrowDown' || event.key === 'ArrowUp') {
          event.preventDefault();
          event.stopPropagation();
          if (event.key === 'Escape') this.dismiss();
          if (event.key === 'Enter') options[selected]?.click();
          if (event.key === 'ArrowDown') this.highlightMention(selected + 1);
          if (event.key === 'ArrowUp') this.highlightMention(selected - 1);
          return;
        }
        if (event.key === 'Tab') this.dismiss();
      }
      if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
        event.preventDefault(); if (!this.pending) void this.send();
      }
    };
    const bar = composer.createDiv({cls: 'cg-toolbar'});
    const plus = button(bar, 'Add', () => this.addMenu(plus), 'plus', 'cg-round');
    const modelBtn = this.modelButton = button(bar, 'Model and thinking effort', () => { void this.modelMenu(modelBtn); }, undefined, 'cg-model');
    modelBtn.empty();
    this.modelEffort = modelBtn.createSpan({cls: 'cg-icon'});
    this.model = modelBtn.createSpan();
    icon(modelBtn, 'chevron-down');
    bar.createDiv({cls: 'cg-spacer'});
    this.mic = button(bar, 'Dictate', () => void this.dictate(), 'mic', 'cg-round');
    this.sendButton = button(bar, 'Send message', () => {
      if (this.pending) this.stopResponse('Response stopped.');
      else void this.send();
    }, 'arrow-up', 'cg-send');
    this.picker = composer.createEl('input', {type: 'file', attr: {accept: fileTypes, multiple: '', hidden: ''}});
    this.picker.onchange = () => {
      if (this.pickingFor !== this.chat || this.syncNote()) { this.picker.value = ''; return; }
      this.pickingFor = undefined;
      for (const file of Array.from(this.picker.files ?? [])) this.files.push({file});
      if (this.files.length) this.plugin.remember(this.chat);
      this.picker.value = ''; this.context(true);
    };
    this.registerDomEvent(this.panel.ownerDocument, 'pointerdown', e => {
      const anchor = this.trigger ?? this.modelMenuIntent?.anchor;
      if (anchor && !e.composedPath().includes(anchor) && (!this.menu || !e.composedPath().includes(this.menu))) this.dismiss();
    }, true);
    this.registerDomEvent(this.panel, 'keydown', e => {
      if (this.mention || e.isComposing) return;
      if (e.key === 'Escape') {
        const anchor = this.trigger ?? this.modelMenuIntent?.anchor;
        if (anchor) { e.preventDefault(); anchor.focus(); this.dismiss(); }
      }
      if (this.menu && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
        e.preventDefault();
        const rows = Array.from(this.menu.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'));
        const index = rows.indexOf(this.panel.ownerDocument.activeElement as HTMLButtonElement);
        rows[(index + (e.key === 'ArrowDown' ? 1 : -1) + rows.length) % rows.length]?.focus();
      }
    });
    this.input.value = this.chat.draft ?? '';
    this.appearance(); this.resizeInput();
    if (!this.loadTranscript(this.chat)) { this.context(true); this.renderChat(); }
    let inputWidth = this.input.clientWidth;
    const composerResize = new ResizeObserver(() => {
      if (this.input.clientWidth === inputWidth) return;
      inputWidth = this.input.clientWidth;
      this.resizeInput();
    });
    composerResize.observe(this.input);
    this.register(() => composerResize.disconnect());
    this.register(this.plugin.onConnectionChange(change => {
      if (!this.closed) this.connectionChanged(change === 'mode' || this.activeCredentials === 'api');
    }));
    let session = this.plugin.account.session;
    this.register(this.plugin.account.subscribe(() => {
      const next = this.plugin.account.session;
      const changed = session.profileId !== next.profileId || session.sharing !== next.sharing;
      session = next;
      if (this.closed || this.plugin.preferences.connection === 'api') return;
      if (changed) this.connectionChanged(this.activeCredentials === 'plan');
      else this.connection();
    }));
    const hostWindow = this.contentEl.ownerDocument.defaultView!;
    const statusBar = this.contentEl.ownerDocument.querySelector<HTMLElement>('.status-bar');
    if (statusBar) {
      const adjust = () => {
        const host = this.contentEl.getBoundingClientRect(), bar = statusBar.getBoundingClientRect();
        const overlap = bar.width && host.right > bar.left && host.left < bar.right ? Math.min(bar.height, Math.max(0, host.bottom - bar.top)) : 0;
        this.contentEl.style.setProperty('--cg-bottom', overlap + 'px');
      };
      const resize = new ResizeObserver(adjust);
      resize.observe(this.contentEl); resize.observe(statusBar);
      this.register(() => resize.disconnect());
      this.registerDomEvent(hostWindow, 'resize', adjust); adjust();
    }
    // Obsidian can open a saved chat in a hidden pane. Wait for the first
    // visible layout, including the space reserved for the status bar.
    let firstLayout = true;
    const visibility = new ResizeObserver(() => {
      this.scheduleContext();
      if (firstLayout && this.thread.clientHeight) {
        firstLayout = false;
        hostWindow.requestAnimationFrame(() => {
          if (!this.closed) this.thread.scrollTop = this.thread.scrollHeight;
        });
      }
    });
    visibility.observe(this.panel);
    this.register(() => visibility.disconnect());
  }
  async onClose() {
    this.closePanel?.(false);
    this.historyModal?.close(); this.historyModal = undefined;
    this.closed = true;
    this.followupPrompts = [];
    this.clearStarter();
    this.flushDraft();
    window.clearInterval(this.workingTimer); this.workingTimer = undefined;
    window.clearTimeout(this.statusTimer); this.statusTimer = undefined;
    this.pending?.abort(); this.pending = undefined; this.activeCredentials = undefined;
    this.stopVoice(); this.dismiss();
    this.pickingFor = undefined; this.files = []; this.chatFiles.clear();
    window.cancelAnimationFrame(this.frame);
    this.contentEl.empty();
  }
  private resizeInput() {
    this.input.style.removeProperty('height');
    this.input.style.height = Math.min(140, this.input.scrollHeight) + 'px';
    this.updateComposer();
  }
  private updateComposer() {
    this.sendButton.disabled = !this.pending && (!!this.voice || !this.input.value.trim());
    const planOnly = this.plugin.preferences.connection === 'plan-only';
    this.mic.disabled = planOnly || !!this.pending || (!!this.voice && this.recorder?.state !== 'recording');
    const label = planOnly ? 'Dictation requires API access' : this.recorder?.state === 'recording' ? 'Finish dictation' : 'Dictate';
    this.mic.setAttribute('aria-label', label);
  }
  private info(text: string, durationMs?: number) {
    window.clearTimeout(this.statusTimer);
    this.statusTimer = durationMs ? window.setTimeout(() => this.info(''), durationMs) : undefined;
    this.status.setText(text);
  }
  private failure(error: unknown) {
    const message = error instanceof Error ? error.message : 'The request could not be completed.';
    this.info(message);
  }
  private appearance() {
    this.panel.style.setProperty('--cg-scale', String(this.plugin.preferences.zoom / 100));
    this.connection();
  }
  private stopResponse(message: string) {
    const controller = this.pending;
    if (!controller) return;
    // Release the composer even if a shared model lookup or a file read
    // has not finished. Its late result no longer owns the draft.
    this.pending = undefined;
    this.activeCredentials = undefined;
    controller.abort();
    this.input.value = this.chat.draft ?? '';
    this.resizeInput(); this.busy(false); this.info(message); this.context(true); this.renderChat();
  }
  private connectionChanged(stop: boolean) {
    this.catalogRevision++;
    this.clearStarter();
    this.dismiss();
    if (stop) {
      this.stopResponse('Connection changed. Send the draft to continue.');
      if (this.voice) { this.stopVoice(); this.info('Connection changed. Dictation stopped.'); }
    }
    this.context(true); this.updateComposer();
  }
  private chatModel() {
    const field = this.usesPlan() ? 'planModel' : 'model';
    return this.chat[field] ?? this.plugin.preferences[field];
  }
  private connection() {
    const {account, preferences} = this.plugin;
    const plan = this.usesPlan();
    const id = resolveModel(this.plugin.modelChoices, this.chatModel());
    const accountModel = plan ? account.models.find(m => m.slug === id) : undefined;
    const label = modelLabel(id, accountModel?.displayName);
    const effort = id && plan && !accountModel ? preferences.effort : this.effectiveEffort(supportedEfforts(id, accountModel?.efforts));
    this.model.setText(label);
    this.modelEffort.empty();
    effortIcon(this.modelEffort, effort);
    this.modelButton.setAttribute('aria-label', effort ? label + ' · ' + efforts[effort][0] + ' effort' : label);
    this.connectionEl.empty();
    if (plan && !account.session.sharing) {
      const connecting = account.session.status === 'connecting';
      button(this.connectionEl, connecting ? 'Cancel sign-in' : 'Continue with ChatGPT', () => {
        if (connecting) account.cancelLogin();
        else void this.plugin.signIn().catch(e => this.failure(e));
      }, undefined, 'cg-action');
    } else if (!plan && !preferences.secret) {
      button(this.connectionEl, 'Choose API key', () => credentials(this.plugin, () => void this.refreshModels()), undefined, 'cg-action');
    }
  }
  scheduleContext(noteChanged = false) {
    if (this.closed || !this.sendButton) return;
    if (noteChanged) this.syncNote();
    if (this.frame) return;
    this.frame = window.requestAnimationFrame(() => { this.frame = 0; this.context(); });
  }
  private context(force = false) {
    if (this.syncNote() || !this.plugin.history.loaded(this.chat)) return;
    const view = this.plugin.noteView();
    const editable = view?.getMode() === 'source';
    this.panel.toggleClass('cg-note-editable', editable);
    const selection = editable ? currentSelection(view.editor) : undefined;
    const selected = selection && view ? view.editor.getRange(selection.from, selection.to) : '';
    const path = view?.file?.path ?? '';
    const signature = JSON.stringify([path, selected, this.files.map(attachmentName), this.chat.messages.length, this.plugin.preferences.connection, this.plugin.preferences.secret,
      this.plugin.preferences.planModel, this.plugin.preferences.model,
      this.plugin.preferences.starterSuggestions, this.plugin.preferences.followupSuggestions,
      this.plugin.preferences.planStarterModel, this.plugin.preferences.apiStarterModel]);
    this.updateStarter(path);
    if (!force && signature === this.signature) return;
    this.signature = signature;
    this.connection();
    this.chips.empty();
    if (selected) {
      const quote = this.chips.createSpan({cls: 'cg-chip'});
      icon(quote, 'quote');
      quote.createSpan({cls: 'cg-chip-label', text: selected});
    }
    const chip = (name: string, action: () => void) => {
      const element = button(this.chips, 'Remove ' + name, action, undefined, 'cg-chip');
      element.empty();
      element.createSpan({cls: 'cg-chip-label', text: name});
      icon(element, 'x');
    };
    this.files.forEach((item, i) => chip(attachmentName(item), () => { this.files.splice(i, 1); this.context(true); }));
    for (const name of this.enabledSkills) chip(name, () => { this.enabledSkills.delete(name); this.saveSkills(); });
    this.renderPromptSuggestions();
  }
  private clearStarter() {
    window.clearTimeout(this.starterTimer);
    this.starterTimer = undefined;
    this.starterController?.abort();
    this.starterController = undefined;
    this.starterPrompts = [];
    this.starterIdentity = '';
  }
  private updateStarter(path: string) {
    const prefs = this.plugin.preferences;
    const plan = prefs.connection !== 'api';
    const requested = (plan ? prefs.planStarterModel : prefs.apiStarterModel) || '';
    const owner = this.chat;
    const profile = plan ? this.plugin.account.session.profileId : prefs.secret;
    const allowed = prefs.starterSuggestions === true && path && !owner.messages.length && !this.pending &&
      !this.input.value.trim() && this.panel.getClientRects().length > 0 &&
      (plan ? this.plugin.account.session.sharing : !!prefs.secret);
    const identity = allowed ? JSON.stringify([path, owner.id, plan, requested, profile]) : '';
    if (this.starterIdentity === identity) return;
    this.clearStarter();
    if (!identity) return;
    this.starterIdentity = identity;
    const controller = new AbortController();
    this.starterController = controller;
    const valid = () => {
      const now = this.plugin.preferences;
      return !controller.signal.aborted && !this.closed && this.starterIdentity === identity &&
        this.panel.getClientRects().length > 0 && !this.input.value.trim() &&
        this.chat === owner && !owner.messages.length && !this.pending && this.plugin.noteView()?.file?.path === path &&
        now.starterSuggestions === true && ((now.connection !== 'api') === plan) &&
        (plan ? now.planStarterModel === requested && this.plugin.account.session.profileId === profile && this.plugin.account.session.sharing
          : now.apiStarterModel === requested && now.secret === profile);
    };
    const loadStarters = async () => {
      this.starterTimer = undefined;
      try {
        if (!valid() || this.input.value.trim()) return;
        const note = this.plugin.snapshot();
        const text = note?.path === path ? starterInput(note.text) : '';
        if (!text) return;
        const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(STARTER_DEADLINE)]);
        const apiKey = plan ? '' : this.plugin.key;
        const models = plan ? await this.plugin.account.catalog() : await this.plugin.projectModels(apiKey, false, signal);
        signal.throwIfAborted();
        if (!valid() || this.input.value.trim() || (!plan && apiKey !== this.plugin.key)) return;
        this.connection();
        const model = chooseStarterModel(requested, models.map(m => m.slug));
        if (!model) return;
        if (!requested) {
          // Pin once, then let the usual context refresh use the saved ID.
          prefs[plan ? 'planStarterModel' : 'apiStarterModel'] = model;
          this.plugin.modelsChanged();
          void this.plugin.save();
          return;
        }
        let cached = starterCache.get(this.plugin);
        if (!cached) starterCache.set(this.plugin, cached = new Map<string, Promise<string[]>>());
        const key = JSON.stringify([plan, plan ? profile : digest(apiKey), model, path, digest(text)]);
        let result = cached.get(key);
        if (!result) {
          const accountModel = plan ? this.plugin.account.models.find(m => m.slug === model) : undefined;
          const useLow = isLuna(model) && (!plan || accountModel?.efforts?.includes('low'));
          const payload = {model, input: [
            {role: 'developer', content: starterInstructions},
            {role: 'user', content: JSON.stringify({note_title: path.split('/').at(-1), markdown: text})},
          ], tools: [], ...(useLow ? {reasoning: {effort: 'low'}} : {}),
            ...(plan ? {} : {max_output_tokens: STARTER_OUTPUT_CAP})};
          result = (plan ? this.plugin.account.respond(payload, signal, () => {}) : respond(apiKey, payload, signal, () => {}))
            .then(response => {
              if (response.incomplete) return [];
              const parts = response.output.filter(item => item.type === 'message').flatMap(item => item.content ?? []);
              if (parts.some(part => part.type === 'refusal')) return [];
              return parseSuggestions(parts.filter(part => part.type === 'output_text').map(part => part.text ?? '').join(''));
            }, () => []);
          cached.set(key, result);
          const cache = cached, attempt = result;
          void attempt.then(labels => {
            if (!labels.length && cache.get(key) === attempt) cache.delete(key);
          });
          if (cached.size > 32) cached.delete(cached.keys().next().value!);
        }
        const prompts = await result;
        const current = this.plugin.snapshot();
        if (valid() && current && starterInput(current.text) === text) {
          this.starterPrompts = prompts;
          this.renderPromptSuggestions();
        }
      } catch { /* Optional feature: no silent fallback or retry. */ }
    };
    this.starterTimer = window.setTimeout(() => { void loadStarters(); }, 650);
  }
  private renderPromptSuggestions() {
    this.suggest.empty();
    const prefs = this.plugin.preferences;
    // Once the user starts a new draft, clearing it must not revive the previous reply's prompts.
    if (!prefs.followupSuggestions || this.input.value || this.pending) this.followupPrompts = [];
    if (this.pending || this.voice || this.input.value.trim()) return;
    const followup = this.chat.messages.length > 0;
    const labels = followup ? this.followupPrompts : (prefs.starterSuggestions === true ? this.starterPrompts : []);
    if (!labels.length) return;
    const heading = this.suggest.createDiv({text: followup ? 'Follow-up suggestions' : 'Starter suggestions'});
    if (followup) {
      this.thread.append(this.suggest);
      button(heading, 'Dismiss follow-up suggestions', () => {
        this.followupPrompts = [];
        this.suggest.empty();
        this.focusInput();
      }, 'x', 'cg-dismiss-suggestions');
    } else this.composer.before(this.suggest);
    for (const label of labels) {
      const b = button(this.suggest, label, () => {
        if (this.syncNote() || this.input.value.trim() || this.pending) return;
        this.input.value = label;
        this.storeDraft(); this.resizeInput(); this.renderPromptSuggestions(); this.focusInput();
      }, undefined, 'cg-suggestion');
      b.empty(); icon(b, 'corner-down-right'); b.createSpan({text: label});
    }
  }
  private mentionRange(): MentionRange | undefined {
    const end = this.input.selectionStart;
    if (this.input.selectionEnd !== end || this.pending) return;
    const match = /(?:^|\s)@([^@\r\n]*)$/.exec(this.input.value.slice(0, end));
    return match ? {start: end - match[1].length - 1, end, query: match[1]} : undefined;
  }
  private updateMention(open = false) {
    if (!this.mention && !open) return;
    const range = this.mentionRange();
    if (!range) { if (this.mention) this.dismiss(); return; }
    const previous = this.mention?.range;
    if (previous?.start === range.start && previous.end === range.end && previous.query === range.query) return;
    const menu = this.mention?.menu ?? this.popup(this.input, 'mentions', list => {
      list.id = 'cg-mentions-' + crypto.randomUUID();
      list.setAttribute('role', 'listbox');
      list.setAttribute('aria-label', 'Add note context');
      this.input.setAttribute('aria-controls', list.id);
      this.input.setAttribute('aria-haspopup', 'listbox');
    });
    if (!menu) return;
    menu.empty();
    menu.scrollTop = 0;
    const options: HTMLButtonElement[] = [];
    const active = this.file;
    const query = range.query.trim();
    const search = query ? prepareFuzzySearch(query) : undefined;
    const headings = active ? this.app.metadataCache.getFileCache(active)?.headings ?? [] : [];
    const visibleHeadings = headings.filter(item => !search || search(item.heading)).slice(0, 30);
    const notes = this.app.vault.getMarkdownFiles()
      .flatMap(file => {
        const score = search ? search(file.path)?.score : 0;
        return score === undefined ? [] : [{file, score}];
      })
      .sort((a, b) => b.score - a.score || a.file.path.localeCompare(b.file.path)).slice(0, 30);
    const add = (label: string, file: TFile, heading?: string) => {
      const row = button(menu, label, () => this.selectMention(range, file, heading), undefined, 'cg-row');
      row.id = menu.id + '-' + options.length;
      row.tabIndex = -1;
      row.setAttribute('role', 'option');
      row.setAttribute('aria-selected', 'false');
      row.onmousedown = event => event.preventDefault();
      options.push(row);
    };
    if (active && visibleHeadings.length) {
      menu.createDiv({cls: 'cg-caption', text: 'Headings', attr: {role: 'presentation'}});
      for (const {heading} of visibleHeadings) add(heading, active, heading);
    }
    if (notes.length) {
      menu.createDiv({cls: 'cg-caption', text: 'Notes', attr: {role: 'presentation'}});
      for (const {file} of notes) add(file.path, file);
    }
    if (!options.length) menu.createDiv({cls: 'cg-caption', text: 'No matching headings or notes', attr: {role: 'status'}});
    this.mention = {range, menu, options, selected: -1};
    this.highlightMention(0);
  }
  private highlightMention(index: number) {
    const mention = this.mention;
    if (!mention) return;
    this.input.removeAttribute('aria-activedescendant');
    mention.options[mention.selected]?.setAttribute('aria-selected', 'false');
    if (!mention.options.length) return;
    mention.selected = (index + mention.options.length) % mention.options.length;
    const row = mention.options[mention.selected];
    row.setAttribute('aria-selected', 'true');
    this.input.setAttribute('aria-activedescendant', row.id);
    const bounds = mention.menu.getBoundingClientRect(), rect = row.getBoundingClientRect();
    const scale = this.plugin.preferences.zoom / 100;
    if (rect.top < bounds.top) mention.menu.scrollTop += (rect.top - bounds.top) / scale;
    else if (rect.bottom > bounds.bottom) mention.menu.scrollTop += (rect.bottom - bounds.bottom) / scale;
  }
  private selectMention(range: MentionRange, file: TFile, heading?: string) {
    if (this.closed || this.syncNote() || this.app.vault.getAbstractFileByPath(file.path) !== file) return;
    const current = this.mentionRange();
    this.dismiss();
    if (current?.start !== range.start || current.end !== range.end || current.query !== range.query) return;
    let replacement = '';
    if (heading !== undefined) {
      replacement = this.app.fileManager.generateMarkdownLink(file, file.path, '#' + heading);
      if (!/^\s/.test(this.input.value.slice(range.end))) replacement += ' ';
    } else if (file === this.file) this.info('The open note is already included.', 2000);
    else if (!this.files.some(a => 'note' in a && a.note === file)) this.files.push({note: file});
    this.input.setRangeText(replacement, range.start, range.end, 'end');
    this.plugin.remember(this.chat); this.storeDraft(); this.resizeInput();
    this.context(true); this.focusInput();
  }
  private dismiss() {
    this.modelMenuIntent = undefined;
    this.menuResize?.disconnect(); this.menuResize = undefined;
    this.menu?.remove(); this.menu = undefined;
    if (this.mention) {
      this.input.removeAttribute('aria-controls');
      this.input.removeAttribute('aria-haspopup');
      this.input.removeAttribute('aria-activedescendant');
      this.mention = undefined;
    }
    this.trigger?.removeClass('is-open'); this.trigger?.setAttribute('aria-expanded', 'false'); this.trigger = undefined;
  }
  private popup(anchor: HTMLElement, kind: string, fill: (menu: HTMLElement) => void, replace = false) {
    const same = this.trigger === anchor;
    this.dismiss();
    if (same && !replace) return;
    const menu = this.panel.createDiv({cls: 'cg-menu cg-' + kind, attr: {'aria-label': kind}});
    this.menu = menu; this.trigger = anchor; anchor.addClass('is-open'); anchor.setAttribute('aria-expanded', 'true');
    fill(menu);
    const position = () => {
      if (this.menu !== menu) return;
      const bounds = this.panel.getBoundingClientRect(), rect = anchor.getBoundingClientRect();
      const scale = this.plugin.preferences.zoom / 100;
      const below = kind === 'settings';
      if (kind === 'mentions') menu.style.width = rect.width / scale + 'px';
      const left = ((below ? rect.right : rect.left) - bounds.left) / scale - (below ? menu.offsetWidth : 0);
      menu.style.left = Math.max(4, Math.min(left, this.panel.clientWidth - menu.offsetWidth - 4)) + 'px';
      const topInset = below ? Math.max(4, (rect.bottom - bounds.top) / scale + 4) : 4;
      const bottomEdge = (below ? this.composer.getBoundingClientRect().top : rect.top) - bounds.top;
      const bottomInset = bottomEdge / scale - 4;
      menu.style[below ? 'top' : 'bottom'] = (below ? topInset : this.panel.clientHeight - bottomInset) + 'px';
      const room = Math.max(0, bottomInset - topInset);
      menu.style.maxHeight = (kind === 'mentions' ? Math.min(room, 320) : room) + 'px';
    };
    position();
    this.menuResize = new ResizeObserver(position);
    this.menuResize.observe(this.panel);
    this.menuResize.observe(this.composer);
    if (kind === 'mentions') this.menuResize.observe(anchor);
    else menu.querySelector('button')?.focus({preventScroll: true});
    return menu;
  }
  private row(menu: HTMLElement, label: string, action: () => void, trailing = '', symbol?: string, sub?: string) {
    const b = button(menu, label, () => { this.dismiss(); action(); }, undefined, 'cg-row');
    b.empty();
    if (symbol) icon(b, symbol);
    const text = b.createSpan({cls: 'cg-row-text', text: label});
    if (sub) text.createEl('small', {text: sub});
    if (trailing) b.createSpan({cls: 'cg-trailing', text: trailing});
    return b;
  }
  private showPanel(anchor: HTMLElement, title: string, render: (panel: SidebarPanel) => void) {
    this.closePanel?.(false);
    this.dismiss();
    const {panel, close} = sidebarPanel(this.panel, title, anchor, () => { this.closePanel = undefined; });
    this.closePanel = close;
    render(panel);
  }
  private webSearchRow(menu: HTMLElement) {
    const chat = this.chat;
    const row = menu.createDiv({cls: 'cg-web-controls'});
    const toggle = button(row, 'Use Web search in this chat', () => {
      chat.webSearch = !webSearchEnabled(this.plugin.preferences, chat);
      update();
      this.sourcesChanged(chat);
    }, 'globe', 'cg-row');
    toggle.createSpan({cls: 'cg-row-text', text: 'Web search'});
    toggle.setAttribute('role', 'switch');
    toggle.createSpan({cls: 'cg-switch'});
    const reset = button(row, 'Use vault default', () => {
      delete chat.webSearch;
      update();
      toggle.focus();
      this.sourcesChanged(chat);
    }, 'rotate-ccw', 'cg-web-default cg-outline');
    const update = () => {
      toggle.setAttribute('aria-checked', String(webSearchEnabled(this.plugin.preferences, chat)));
      reset.disabled = reset.hidden = chat.webSearch === undefined;
    };
    update();
  }
  private addMenu(anchor: HTMLElement) {
    this.popup(anchor, 'add', m => {
      this.row(m, 'Upload files', () => { this.pickingFor = this.chat; this.picker.click(); }, '', 'paperclip'); m.createEl('hr');
      this.row(m, 'Skills', () => this.skillMenu(anchor), '', 'layers-3');
      this.webSearchRow(m); m.createEl('hr');
      this.row(m, 'Custom instructions', () => this.showPanel(anchor, 'Custom instructions', p => instructions(this.plugin, p)), '', 'square-pen');
    });
  }
  private skillMenu(anchor: HTMLElement) {
    this.popup(anchor, 'add', menu => {
      menu.createDiv({cls: 'cg-caption cg-submenu-title', text: 'Skills'});
      for (const skill of this.plugin.preferences.skills) {
        const enabled = this.enabledSkills.has(skill.name);
        const row = this.row(menu, skill.name, () => {
          if (enabled) this.enabledSkills.delete(skill.name);
          else this.enabledSkills.add(skill.name);
          this.saveSkills();
          this.focusInput();
        }, enabled ? '✓' : '', 'layers-3', skill.description);
        row.setAttribute('aria-pressed', String(enabled));
      }
      this.row(menu, 'Manage skills', () => this.skillDialog(anchor), '', 'settings-2');
    });
  }
  private async modelMenu(anchor: HTMLElement) {
    const toggleOff = this.trigger === anchor || this.modelMenuIntent?.anchor === anchor;
    this.dismiss();
    if (toggleOff) return;
    const revision = this.catalogRevision;
    const plan = this.usesPlan();
    if (plan && !this.plugin.account.session.sharing) { credentials(this.plugin); return; }
    if (!plan && !this.plugin.preferences.secret) { credentials(this.plugin, () => void this.refreshModels()); return; }
    const intent = {anchor};
    this.modelMenuIntent = intent;
    const stillOpen = () => !this.closed && this.modelMenuIntent === intent &&
      revision === this.catalogRevision && plan === this.usesPlan();
    let choices: ModelChoice[];
    try {
      choices = plan ? await this.plugin.account.catalog() : await this.plugin.projectModels(this.plugin.key);
    } catch (error) {
      if (stillOpen()) this.failure(error);
      if (this.modelMenuIntent === intent) this.modelMenuIntent = undefined;
      return;
    }
    if (!stillOpen()) {
      if (this.modelMenuIntent === intent) this.modelMenuIntent = undefined;
      return;
    }
    this.modelMenuIntent = undefined;
    const field = plan ? 'planModel' : 'model';
    const owner = this.chat;
    const requested = this.chatModel();
    const selected = resolveModel(choices, requested);
    const fallback = resolveModel(choices, this.plugin.preferences[field]);
    this.connection();
    const choose = (slug?: string) => {
      if (this.activeChat() !== owner || plan !== this.usesPlan()) return;
      if (slug) owner[field] = slug;
      else delete owner[field];
      this.plugin.remember(owner);
      this.info('');
      this.connection();
      void this.plugin.save();
      this.focusInput();
    };
    const levels = supportedEfforts(selected, choices.find(c => c.slug === selected)?.efforts);
    const effort = this.effectiveEffort(levels);
    this.popup(anchor, 'models', m => {
      m.createDiv({cls: 'cg-caption', text: 'Model for this chat'});
      if (requested && !selected) m.createDiv({cls: 'cg-menu-note', text: modelLabel(requested) + ' is unavailable. Choose another model.'});
      if (fallback) this.row(m, 'Use vault default', () => choose(), owner[field] ? '' : '✓', undefined, modelLabel(fallback));
      for (const choice of choices) this.row(m, modelLabel(choice.slug, choice.displayName),
        () => choose(choice.slug), choice.slug === owner[field] ? '✓' : '');
      if (levels.length) { m.createEl('hr'); m.createDiv({cls: 'cg-caption', text: 'Thinking effort'}); }
      for (const key of levels) {
        const [label, hint] = efforts[key];
        const row = this.row(m, label, () => {
          this.plugin.preferences.effort = key;
          this.connection();
          void this.plugin.save();
        }, effort === key ? '✓' : '', undefined, hint);
        row.setAttribute('aria-pressed', String(effort === key));
        const dial = row.createSpan({cls: 'cg-icon'});
        effortIcon(dial, key);
        row.prepend(dial);
      }
    });
  }
  private settingsMenu(anchor: HTMLElement, keepFocus?: HTMLButtonElement) {
    const s = this.plugin.preferences;
    const scrollTop = this.menu?.scrollTop ?? 0;
    const menu = this.popup(anchor, 'settings', m => {
      const profile = m.createDiv({cls: 'cg-profile'}); brand(profile);
      const name = s.connection === 'api' ? 'API project' : this.plugin.account.session.identity?.email ?? 'ChatGPT account';
      const account = profile.createEl('button', {cls: 'cg-button cg-account', text: name, attr: {type: 'button'}});
      account.onclick = () => {
        this.dismiss();
        credentials(this.plugin, () => void this.refreshModels());
      };
      m.createEl('hr');
      this.row(m, 'Previous chats', () => this.history(anchor), '›', 'history');
      this.webSearchRow(m);
      this.row(m, 'Skills', () => this.skillDialog(anchor), '', 'layers-3');
      m.createEl('hr');
      this.row(m, 'Appearance', () => this.appearanceMenu(anchor), appearanceLabels[s.appearance] + '  ›', 'palette');
      m.createEl('hr');
      const zoom = m.createDiv({cls: 'cg-row cg-zoom'}); zoom.createSpan({text: 'Zoom'});
      const changeZoom = (step: number, trigger: HTMLButtonElement) => {
        s.zoom = Math.max(75, Math.min(150, s.zoom + step));
        this.appearance(); this.settingsMenu(anchor, trigger); void this.plugin.save();
      };
      const zoomOut = button(zoom, 'Zoom out', () => changeZoom(-10, zoomOut), 'minus');
      zoom.createSpan({text: s.zoom + '%'});
      const zoomIn = button(zoom, 'Zoom in', () => changeZoom(10, zoomIn), 'plus'); m.createEl('hr');
      this.row(m, 'Custom instructions', () => this.showPanel(anchor, 'Custom instructions', p => instructions(this.plugin, p)), '', 'square-pen');
      const autoEdits = button(m, 'Apply edits automatically', () => {
        s.auto = !s.auto;
        void this.plugin.save();
        this.settingsMenu(anchor, autoEdits);
        if (!this.pending) this.renderChat();
      }, undefined, 'cg-row');
      autoEdits.setAttribute('role', 'switch');
      autoEdits.setAttribute('aria-checked', String(s.auto));
      autoEdits.setAttribute('aria-label', 'Apply edits automatically in every chat in this vault');
      autoEdits.createSpan({cls: 'cg-switch'});
      const owner = this.chat;
      if (!s.auto && owner.allowEdits) this.row(m, 'Ask before edits in this chat', () => {
        if (this.closed || this.activeChat() !== owner) return;
        delete owner.allowEdits;
        void this.plugin.save();
      });
      m.createEl('hr');
      this.row(m, 'Help', () => this.settingsSubmenu(anchor, 'Help', sub => {
        this.row(sub, 'Using the sidebar', () => this.plugin.openHelp(), '', 'circle-help');
        this.row(sub, 'Account and usage', () => credentials(this.plugin, () => void this.refreshModels()), '', 'user-round');
        this.row(sub, 'Clear chat history', () => this.showPanel(anchor, 'Clear all chat history?', p => clearHistoryPanel(this.plugin, p)), '', 'trash-2');
      }), '›', 'circle-help');
      m.createEl('hr');
      this.row(m, 'Account settings', () => credentials(this.plugin, () => void this.refreshModels()));
    }, !!keepFocus);
    if (menu && keepFocus) {
      menu.scrollTop = scrollTop;
      const control = Array.from(menu.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'))
        .find(b => b.getAttribute('aria-label') === keepFocus.getAttribute('aria-label'));
      if (control) {
        control.focus({preventScroll: true});
        const relativeTop = (control.getBoundingClientRect().top - menu.getBoundingClientRect().top) / (s.zoom / 100);
        const relativeBottom = relativeTop + control.offsetHeight;
        if (relativeTop < 0) menu.scrollTop += relativeTop;
        else if (relativeBottom > menu.clientHeight) menu.scrollTop += relativeBottom - menu.clientHeight;
      }
    }
  }
  private settingsSubmenu(anchor: HTMLElement, title: string | null, fill: (menu: HTMLElement) => void) {
    return this.popup(anchor, 'settings', menu => {
      this.row(menu, 'Back', () => this.settingsMenu(anchor), '', 'chevron-left').addClass('cg-menu-back');
      menu.createEl('hr');
      if (title) menu.createDiv({cls: 'cg-caption cg-submenu-title', text: title});
      fill(menu);
    }, true);
  }
  private appearanceMenu(anchor: HTMLElement) {
    this.settingsSubmenu(anchor, null, menu => {
      menu.createDiv({cls: 'cg-caption cg-theme-title', text: 'Theme'});
      const choices = menu.createDiv({cls: 'cg-theme-choices', attr: {role: 'group', 'aria-label': 'Theme'}});
      for (const choice of ['Obsidian', 'Light', 'Dark'] as const) {
        const select = button(choices, appearanceLabels[choice], () => {
          this.plugin.setAppearance(choice);
          this.dismiss();
          anchor.focus();
        });
        select.setAttribute('aria-pressed', String(this.plugin.preferences.appearance === choice));
      }
    });
  }
  private usesPlan() {
    return this.plugin.preferences.connection !== 'api';
  }
  modelsChanged() {
    if (this.closed || !this.sendButton) return;
    this.clearStarter();
    this.context(true);
  }
  private effectiveEffort(levels: Effort[], saved = this.plugin.preferences.effort) {
    return levels.includes(saved) ? saved : levels.includes('medium') ? 'medium' : levels[0];
  }
  private async refreshModels() {
    const revision = this.catalogRevision;
    const plan = this.usesPlan();
    try {
      const models = plan ? await this.plugin.account.catalog(true) : await this.plugin.projectModels(this.plugin.key, true);
      if (!this.closed && revision === this.catalogRevision && plan === this.usesPlan()) {
        this.plugin.modelsChanged();
        new Notice(models.length + ' models loaded into the model menu.');
      }
    } catch (e) { if (!this.closed && revision === this.catalogRevision && plan === this.usesPlan()) { this.failure(e); new Notice(this.status.textContent ?? 'Could not load models.'); } }
  }
  private history(anchor: HTMLElement, all = false) {
    this.syncNote();
    const path = this.boundPath;
    this.settingsSubmenu(anchor, null, menu => {
      menu.setAttribute('aria-label', all ? 'All vault chats' : 'Previous chats');
      menu.createDiv({cls: 'cg-history-warning', text: this.plugin.historyWarning});
      const chats = this.plugin.data.chats.filter(c => all || (!c.deleted && c.notePath === path));
      if (!chats.length && !this.plugin.historyBlocked) menu.createDiv({cls: 'cg-menu-note', text: 'No chats here yet.'});
      for (const chat of chats.sort((a, b) => b.updated - a.updated)) {
        const line = menu.createDiv({cls: 'cg-history-row'});
        const name = this.plugin.history.label(chat);
        const open = this.row(line, name, () => {
          void this.openHistoryChat(chat).catch(error => new Notice((error as Error).message));
        }, chatAge(chat.updated));
        if (chat === this.chat) open.setAttribute('aria-current', 'true');
        button(line, 'Delete chat', () => {
          this.plugin.deleteChat(chat);
          this.history(anchor, all);
        }, 'trash-2', 'cg-delete-chat');
      }
      menu.createEl('hr');
      this.row(menu, all ? (path ? 'Show current note only' : 'Show general chats') : 'Show all vault chats',
        () => this.history(anchor, !all), '', 'list-filter');
    });
  }
  busyWith(chat: Chat) {
    return this.chat === chat && !!(this.pending || this.voice || this.recorder);
  }
  resetHistory() {
    starterCache.delete(this.plugin);
    if (this.closed) return;
    this.historyModal?.close(); this.historyModal = undefined;
    this.switchChat(this.plugin.currentChat(this.boundPath));
    this.chatFiles.clear();
    this.picker.value = '';
  }
  forgetChat(chat: Chat) {
    if (this.chat === chat) this.switchChat(this.plugin.currentChat(this.boundPath));
    this.chatFiles.delete(chat.id);
  }
  private async openHistoryChat(chat: Chat) {
    const available = () => !this.closed && this.plugin.data.chats.includes(chat);
    if (!available()) return;
    await this.plugin.loadChat(chat);
    if (!available()) return;
    const ws = this.app.workspace;
    const path = chat.notePath;
    const file = path ? this.app.vault.getAbstractFileByPath(path) : null;
    if (chat.deleted || (path ? !(file instanceof TFile) : !!this.plugin.noteView())) {
      this.historyModal?.close();
      this.historyModal = dialog(this.plugin, chat.title, body => {
        enableTranscriptCopy(body);
        if (path === null) body.createEl('p', {text: 'Open a tab without a Markdown note to continue this general chat.'});
        for (const msg of chat.messages) {
          body.createEl('strong', {text: msg.role === 'user' ? 'You' : 'ChatGPT'});
          if (msg.role === 'assistant') this.showActivity(body, msg, chat.notePath);
          if (msg.role === 'assistant') markdown(body.createDiv(), msg.text, this.app, chat.notePath, msg.webCitations);
          else body.createDiv({text: msg.text, cls: 'cg-user'});
          if (msg.edit) { body.createEl('pre', {text: msg.edit.before}); body.createEl('pre', {text: msg.edit.after}); }
        }
        if (chat.draft) { body.createEl('strong', {text: 'Draft'}); body.createEl('pre', {text: chat.draft}); }
      });
      return;
    }
    if (file instanceof TFile && this.plugin.noteView()?.file !== file) {
      const leaf = ws.getLeavesOfType('markdown').find(l => l.getViewState().state?.file === path) ??
        ws.getMostRecentLeaf(ws.rootSplit) ?? ws.getLeaf('tab');
      await leaf.openFile(file, {active: true});
      if (!available() || chat.deleted) return;
      ws.setActiveLeaf(leaf);
    }
    if (!available() || (this.plugin.noteView()?.file?.path ?? null) !== path || chat.deleted) return;
    this.syncNote(); this.plugin.remember(chat); this.switchChat(chat, true); void this.plugin.save();
  }
  private storeDraft() {
    const draft = this.input.value;
    if ((this.chat.draft ?? '') === draft) return;
    this.chat.draft = draft; this.chat.updated = Date.now();
    this.plugin.history.changed(this.chat);
    this.plugin.remember(this.chat);
    window.clearTimeout(this.draftTimer);
    this.draftTimer = window.setTimeout(() => this.flushDraft(), 400);
  }
  private clearDraftTimer() {
    window.clearTimeout(this.draftTimer); this.draftTimer = undefined;
  }
  private flushDraft() {
    if (this.draftTimer === undefined) return;
    this.clearDraftTimer(); void this.plugin.save();
  }
  private syncNote() {
    const file = this.plugin.noteView()?.file ?? null;
    const path = file?.path ?? null;
    if (file === this.file && path === this.boundPath && !this.chat.deleted) return false;
    this.file = file; this.boundPath = path;
    this.switchChat(this.plugin.currentChat(path));
    return true;
  }
  private activeChat() { this.syncNote(); return this.chat; }
  private loadTranscript(chat: Chat, focus = false) {
    this.panel.inert = !this.plugin.history.loaded(chat);
    if (!this.panel.inert) return false;
    this.input.value = '';
    this.thread.empty();
    this.info('Opening chat…');
    void this.plugin.loadChat(chat).then(() => {
      if (!this.closed && this.chat === chat) this.switchChat(chat, focus);
    }, error => {
      if (this.closed || this.chat !== chat) return;
      this.switchChat(newChat(this.boundPath));
      this.failure(error);
    });
    return true;
  }
  private switchChat(chat: Chat, focus = false) {
    if (chat !== this.chat) this.followupPrompts = [];
    this.suggest.empty();
    this.closePanel?.(false);
    this.flushDraft();
    if (this.files.length) this.chatFiles.set(this.chat.id, this.files);
    else this.chatFiles.delete(this.chat.id);
    this.clearStarter();
    this.pickingFor = undefined; this.pending?.abort(); this.pending = undefined; this.activeCredentials = undefined;
    this.stopVoice(); this.dismiss();
    this.chat = chat; this.files = this.chatFiles.get(chat.id) ?? [];
    if (this.loadTranscript(chat, focus)) return;
    this.restoreSkills();
    this.input.value = chat.draft ?? ''; this.resizeInput(); this.info(''); this.busy(false); this.context(true); this.renderChat();
    if (focus) this.focusInput();
  }
  private restoreSkills() {
    this.enabledSkills = new Set(this.chat.skills?.filter(name => this.plugin.preferences.skills.some(skill => skill.name === name)));
  }
  private skillDialog(anchor: HTMLElement) {
    const owner = this.chat;
    const selected = this.enabledSkills;
    this.showPanel(anchor, 'Skills', panel => skills(this.plugin, panel, selected, () => {
      owner.skills = [...selected];
      if (!this.closed && owner === this.chat) this.restoreSkills();
      this.sourcesChanged(owner);
    }));
  }
  private saveSkills() {
    this.chat.skills = [...this.enabledSkills];
    this.sourcesChanged(this.chat);
  }
  private sourcesChanged(owner: Chat) {
    if (!this.closed && owner === this.chat) {
      this.plugin.remember(owner);
      this.context(true);
    } else if (!this.plugin.data.chats.includes(owner)) return;
    this.plugin.refresh();
    void this.plugin.save();
  }
  private showActivity(parent: HTMLElement, message: Message, path: string | null) {
    const cited = message.citations?.length ?? 0;
    const citations = !cited ? '' : cited === 1 ? 'Located a supporting passage' : 'Located ' + cited + ' supporting passages';
    const thought = message.thinkingSummary || message.thinkingSeconds !== undefined;
    if (!thought && !citations && !message.searchedWeb) return;
    const label = message.searchedWeb ? searchedWebLabel : thought ? thinkingLabel(message.thinkingSeconds) : citations;
    if (!message.thinkingSummary && !(citations && (thought || message.searchedWeb))) {
      parent.createDiv({cls: 'cg-activity', text: label});
      return;
    }
    const details = parent.createEl('details', {cls: 'cg-activity'});
    details.createEl('summary', {text: label});
    const body = details.createDiv();
    if (message.searchedWeb && thought) body.createDiv({text: thinkingLabel(message.thinkingSeconds)});
    if (message.thinkingSummary) markdown(body.createDiv(), message.thinkingSummary, this.app, path);
    if (citations) body.createDiv({text: citations});
  }
  private nearBottom() {
    return this.thread.scrollHeight - this.thread.scrollTop - this.thread.clientHeight < 32;
  }
  refreshEdits() {
    if (this.closed || this.pending) return;
    this.renderChat({scrollTop: this.thread.scrollTop});
  }
  private renderChat({pendingUser, preview, scrollTop}: {pendingUser?: Message; preview?: WebPreview; scrollTop?: number} = {}) {
    this.thread.empty();
    if (!this.pending) { this.title.setText(this.chat.title); this.title.title = this.chat.title; }
    this.noteLabel.setText(this.boundPath ?? 'General chat'); this.noteLabel.title = this.noteLabel.textContent ?? '';
    const messages = pendingUser ? [...this.chat.messages, pendingUser] : this.chat.messages;
    if (!messages.length) brand(this.thread.createDiv({cls: 'cg-watermark'}));
    const note = this.boundPath && messages.some(m => m.citations?.length || m.edit?.targets?.length || m.edit?.tracking)
      ? this.plugin.snapshot() : null;
    const hash = note && note.path === this.boundPath ? digest(note.text) : undefined;
    for (const message of messages) {
      const turn = this.thread.createDiv({cls: 'cg-turn cg-' + message.role});
      const context = (message.context ?? []).filter(source => message.role !== 'user' || source !== 'Web search');
      if (context.length) {
        const sources = this.boundPath && message.role === 'user'
          ? context.filter(source => source !== this.boundPath && source !== this.boundPath + ' · selection')
          : context;
        if (sources.length < context.length) turn.title = context.join(' · ');
        if (sources.length) turn.createEl('small', {cls: 'cg-sources', text: sources.join(' · ')});
      }
      if (message.role === 'user') {
        turn.createDiv({cls: 'cg-message', text: message.text});
      } else {
        const remaining = preview && message === messages.at(-1) ? preview.until - performance.now() : 0;
        if (preview && remaining > 0) {
          turn.append(preview.element);
          const activity = turn.createDiv({attr: {hidden: ''}});
          this.showActivity(activity, message, this.boundPath);
          window.setTimeout(() => { preview.element.remove(); activity.hidden = false; }, remaining);
        } else this.showActivity(turn, message, this.boundPath);
        const reply = turn.createDiv({cls: 'cg-message'});
        markdown(reply, message.text, this.app, this.boundPath, message.webCitations);
        const citations = message.citations;
        const edit = message.edit;
        const reversible = !!edit && edit.path === this.boundPath && this.plugin.canReverse(edit, hash);
        const revised = edit?.status === 'applied' && edit.path === this.boundPath && edit.targets?.length;
        if (this.boundPath && (citations?.length || revised)) {
          const last = reply.lastElementChild as HTMLElement | null;
          const links = last?.matches('p') ? last.createSpan({cls: 'cg-citations'}) : turn.createDiv({cls: 'cg-citations'});
          for (const cite of citations ?? [])
            this.passageLink(links, cite.label, cite.target, hash, 'Show passage in ' + this.boundPath);
          if (revised) for (const [i, passage] of editPassages(edit).filter(p => p.before !== p.after).entries())
            this.passageLink(links, editPassageLabel(passage), edit.targets?.[i], hash, 'Jump to the edit in the note');
        }
        const toggleEdit = edit && this.editCard(turn, edit, reversible, hash);
        if (message.text || toggleEdit) {
          const actions = turn.createDiv({cls: 'cg-reply-actions'});
          if (message.text) button(actions, 'Copy reply', () => {
            void turn.ownerDocument.defaultView!.navigator.clipboard.writeText(replyWithWebLinks(message.text, message.webCitations))
              .then(() => new Notice('Reply copied.'), () => new Notice('Could not copy the reply.'));
          }, 'copy');
          if (toggleEdit) {
            const redo = edit.status === 'undone';
            button(actions, redo ? 'Redo' : 'Undo', toggleEdit, redo ? 'redo-2' : 'undo-2', 'cg-edit-action').disabled = !!this.pending;
          }
        }
      }
    }
    this.renderPromptSuggestions();
    // Keep the answer visible even when several long prompts follow it.
    const overflow = this.followupPrompts.length ? Math.max(0, this.suggest.offsetHeight - this.thread.clientHeight / 3) : 0;
    this.thread.scrollTop = scrollTop ?? (this.thread.scrollHeight - this.thread.clientHeight - overflow);
  }
  private passageLink(parent: HTMLElement, label: string, target: PassageTarget | undefined, hash: string | undefined, hint: string) {
    const active = !!target && target.hash === hash && target.from < target.to;
    const link = button(parent, label, () => {
      if (!active || this.syncNote()) return;
      const view = this.plugin.noteView(), note = this.plugin.snapshot();
      if (!view || !note || note.path !== this.boundPath) return;
      if (target.hash !== digest(note.text) || target.from < 0 || target.to > note.text.length) {
        this.info('This passage is no longer available in the note.');
        return;
      }
      this.app.workspace.setActiveLeaf(view.leaf, {focus: true});
      if (view.getMode() === 'source') {
        const from = view.editor.offsetToPos(target.from), to = view.editor.offsetToPos(target.to);
        view.editor.setSelection(from, to); view.editor.scrollIntoView({from, to}, true); view.editor.focus();
      } else view.setEphemeralState({line: note.text.slice(0, target.from).split('\n').length - 1});
    }, undefined, 'cg-passage');
    link.disabled = !active;
    link.setAttribute('aria-label', label + ' · ' + (active ? hint : 'Passage no longer available in this note'));
  }
  private editCard(parent: HTMLElement, edit: Edit, reversible: boolean, hash?: string): (() => void) | undefined {
    const owner = this.chat;
    const details = parent.createEl('details', {cls: 'cg-edit'});
    details.createEl('summary', {text: 'Review changes'});
    const passages = editPassages(edit).filter(passage => passage.before !== passage.after);
    for (const [i, passage] of passages.entries()) {
      if (edit.status === 'pending' && edit.path === this.boundPath) {
        this.passageLink(details, editPassageLabel(passage), edit.targets?.[i], hash, 'Show original in the note');
      } else if (passages.length > 1) {
        details.createEl('small', {text: editPassageLabel(passage)});
      }
      details.createEl('small', {text: 'Original'}); details.createEl('pre', {cls: 'cg-edit-before', text: passage.before});
      details.createEl('small', {text: 'Replacement'}); details.createEl('pre', {cls: 'cg-edit-after', text: passage.after});
    }
    if (edit.status === 'dismissed') {
      parent.createDiv({cls: 'cg-edit-status', text: 'Edit denied'});
    }
    if (edit.path !== this.boundPath) return;
    const isCurrent = () => !this.closed && this.activeChat() === owner && edit.path === this.boundPath;
    if ((edit.status === 'applied' || edit.status === 'undone') && !reversible) return;
    const change = (choice: 'always' | 'chat' | 'undo' | 'redo') => {
      if (!isCurrent() || this.pending) return;
      try {
        this.plugin.change(edit, choice === 'always' || choice === 'chat' ? 'apply' : choice);
        if (choice === 'always') this.plugin.preferences.auto = true;
        if (choice === 'chat') owner.allowEdits = true;
        void this.plugin.save();
        this.info(''); this.refreshEdits();
      }
      catch (e) { this.failure(e); }
    };
    if (edit.status === 'applied') return () => change('undo');
    if (edit.status === 'undone') return () => change('redo');
    if (edit.status === 'pending') {
      parent.createDiv({cls: 'cg-approval-title cg-edit-action', text: 'Allow ChatGPT to edit this note?'});
      const choices = parent.createDiv({cls: 'cg-approval-choices'});
      button(choices, 'Always allow', () => change('always'), undefined, 'cg-action cg-edit-action').disabled = !!this.pending;
      button(choices, 'Allow for this chat', () => change('chat'), undefined, 'cg-edit-action').disabled = !!this.pending;
      button(choices, 'Deny', () => {
        if (!isCurrent() || this.pending || edit.status !== 'pending') return;
        edit.status = 'dismissed'; void this.plugin.save(); this.info(''); this.renderChat();
      }).disabled = !!this.pending;
    }
    return undefined;
  }
  private busy(value: boolean) {
    window.clearInterval(this.workingTimer);
    this.workingTimer = undefined;
    if (value) {
      const started = performance.now();
      this.title.setText('Working');
      this.title.removeAttribute('title');
      const time = this.title.createSpan({cls: 'cg-working-time', attr: {'aria-hidden': 'true'}});
      const tick = () => {
        const seconds = Math.floor((performance.now() - started) / 1000);
        time.setText('· ' + seconds + 's');
      };
      tick();
      this.workingTimer = window.setInterval(tick, 1000);
    }
    setIcon(this.sendButton, value ? 'square' : 'arrow-up');
    const label = value ? 'Stop response' : 'Send message';
    this.sendButton.setAttribute('aria-label', label);
    this.input.readOnly = value;
    this.updateComposer();
  }
  private async send() {
    if (this.syncNote()) return;
    const prompt = this.input.value.trim();
    if (!prompt || this.pending || this.voice) return;
    const model = this.chatModel();
    if (!resolveModel(this.plugin.modelChoices, model)) {
      this.focusInput();
      await this.modelMenu(this.modelButton);
      return;
    }
    const controller = new AbortController();
    const chat = this.chat;
    const prior = chat.messages.slice();
    const originalDraft = this.input.value;
    let thinkingTime = 0;
    let streamTimer: number | undefined;
    let previewTimer: number | undefined;
    let webPreview: WebPreview | undefined;
    let replySaved = false;
    this.storeDraft();
    this.activeCredentials = undefined;
    this.pending = controller; this.clearStarter(); this.renderPromptSuggestions();
    this.dismiss(); this.busy(true); this.info('');
    try {
      const s = structuredClone(this.plugin.preferences);
      const boundary = s.followupSuggestions === true ? followupBoundary(crypto.randomUUID()) : '';
      const auto = automaticEdits(s, chat);
      const note = this.plugin.snapshot();
      const noteHash = note ? digest(note.text) : undefined;
      const canEdit = note?.editable === true;
      const writeTool = canEdit ? (note.selected || !note.text.trim() ? editTool : passageEditTool) : undefined;
      const webSearch = webSearchEnabled(s, chat);
      const attachments = this.files.filter(item => !('note' in item && item.note.path === note?.path));
      const selectedSkills = s.skills.filter(skill => this.enabledSkills.has(skill.name));
      const plan = this.usesPlan();
      const sourceLabels = selectedSkills.map(skill => skill.name);
      if (webSearch) sourceLabels.push('Web search');
      const noteLabel = note ? [note.path + (note.selected ? ' · selection' : '')] : [];
      const user: Message = {role: 'user', text: prompt, context: [...noteLabel, ...attachments.map(attachmentName), ...sourceLabels]};
      this.input.value = ''; this.resizeInput(); this.context(true); this.renderChat({pendingUser: user});
      const live = this.thread.createDiv({cls: 'cg-turn cg-assistant cg-stream'});
      const liveSources = live.createDiv({cls: 'cg-web-preview', attr: {hidden: ''}});
      const thinking = live.createDiv({cls: 'cg-live-status cg-thinking', text: 'Thinking…', attr: {role: 'status'}});
      const liveActivity = live.createEl('details', {cls: 'cg-activity', attr: {hidden: ''}});
      const liveLabel = liveActivity.createEl('summary').createSpan({cls: 'cg-thinking', text: 'Thinking…'});
      const liveSummary = liveActivity.createDiv();
      this.thread.scrollTop = this.thread.scrollHeight;
      let key = '';
      let catalog: ModelChoice[];
      if (plan) {
        this.activeCredentials = 'plan';
        if (!this.plugin.account.session.sharing) throw new Error('Continue with ChatGPT and allow plan usage to send this message.');
        catalog = await this.plugin.account.catalog();
      } else {
        key = this.plugin.key;
        this.activeCredentials = 'api';
        catalog = await this.plugin.projectModels(key, false, controller.signal);
      }
      controller.signal.throwIfAborted();
      const choice = catalog.find(m => m.slug === model);
      if (!choice) throw new Error(modelLabel(model) + ' is unavailable. Choose another model to send your draft.');
      const advertised = choice.efforts;
      this.connection();
      const content: Part[] = [];
      if (note) content.push({type: 'input_text', text: JSON.stringify({open_note: note.path, markdown: note.text,
        edit_mode: !canEdit ? 'read only' : auto ? 'apply automatically' : 'review before applying',
        edit_target: note.selected ? {selection: note.text.slice(note.start, note.end), start_offset: note.start, end_offset: note.end} : 'active note'})});
      const tools: object[] = [];
      if (note) {
        const functions = writeTool ? [writeTool, citeTool] : [citeTool];
        if (plan) tools.push({...noteTools, tools: functions}); else tools.push(...functions);
      }
      if (webSearch) tools.push({type: 'web_search'});
      const references = await readAttachments(this.app, attachments);
      user.context = [...noteLabel, ...references.names, ...sourceLabels];
      content.push(...references.parts);
      this.syncNote(); controller.signal.throwIfAborted();
      content.push({type: 'input_text', text: prompt});
      const editGuidance = note && !canEdit && 'The open note is read-only. For an edit request, give the suggested replacement in an ordinary chat message. Identify it as a suggestion.';
      const input: object[] = [
        {role: 'developer', content: [guidance, editGuidance, boundary && followupInstructions(boundary), s.instructions && 'Vault custom instructions\n' + s.instructions,
          ...selectedSkills.map(skill => 'Enabled skill: ' + skill.name + '\n' + skill.instructions)].filter(Boolean).join('\n\n')},
        ...prior.map(m => {
          const edit = m.edit;
          const content = m.role === 'assistant' ? stripCitationMarkers(m.text) : m.text;
          if (!edit) return {role: m.role, content};
          // Keep the saved history and undo data. Avoid serializing the current note a second time.
          const matchesCurrent = edit.status === 'applied' && edit.path === note?.path &&
            edit.start === 0 && edit.after.length > 256 && edit.after === note?.text;
          const revision = matchesCurrent ? 'The replacement is the current open_note Markdown.'
            : editPassages(edit).map(p => p.after).join('\n…\n');
          return {role: m.role, content: content + '\nRevision (' + edit.status + ') for ' + edit.path + ':\n' + revision};
        }),
        {role: 'user', content},
      ];
      let currentSummary = '', displayedSummary = '', latestSummaryPart = '', streamed = '';
      let streamingAnswer = false;
      const webSources = new Set<string>();
      const searchesInProgress = new Set<string>();
      let searchedWeb = false;
      let searchStep = '';
      const liveAnswer = live.createDiv({cls: 'cg-message'});
      const paintStream = () => {
        if (streamTimer !== undefined) return;
        streamTimer = window.setTimeout(() => {
          streamTimer = undefined;
          if (controller.signal.aborted || !live.isConnected) return;
          const restoreSelection = rememberTranscriptSelection(this.thread);
          const bottom = this.nearBottom();
          const summary = visibleStreamText(currentSummary);
          liveActivity.hidden = !summary || !liveSources.hidden;
          thinking.hidden = !liveSources.hidden || !!summary || (!searchStep && !!streamed.trim());
          thinking.setText(searchStep || 'Thinking…');
          thinking.toggleClass('cg-thinking', searchStep !== searchedWebLabel);
          if (summary) {
            liveLabel.toggleClass('cg-thinking', !streamingAnswer && searchStep !== searchedWebLabel);
            const label = searchStep || (streamingAnswer ? thinkingLabel(Math.round(thinkingTime / 1000)) : thinkingStep(latestSummaryPart));
            if (liveLabel.textContent !== label) liveLabel.setText(label);
            if (displayedSummary !== summary) {
              markdown(liveSummary, summary, this.app, chat.notePath);
              displayedSummary = summary;
            }
          }
          if (streamed.trim()) markdown(liveAnswer, visibleStreamText(streamed), this.app, chat.notePath);
          if (restoreSelection) restoreSelection();
          else if (bottom) this.thread.scrollTop = this.thread.scrollHeight;
        }, 100);
      };
      const onUpdate = (update: ResponseUpdate) => {
        if (controller.signal.aborted || this.syncNote()) return;
        if (update.type === 'summary') {
          if (currentSummary !== update.text && !searchesInProgress.size) searchStep = '';
          currentSummary = update.text;
          latestSummaryPart = update.latestPart;
        } else if (update.type === 'text') streamed += update.text;
        else {
          if (update.status === 'searching') searchesInProgress.add(update.id);
          else {
            searchesInProgress.delete(update.id);
            searchedWeb = true;
          }
          searchStep = searchesInProgress.size ? 'Searching the web…' : searchedWebLabel;
          const previousCount = webSources.size;
          for (const value of update.sources ?? []) {
            const url = sourceUrl(value);
            if (url) webSources.add(url.href);
          }
          if (webSources.size > previousCount) {
            const bottom = this.nearBottom();
            renderWebSources(liveSources, webSources);
            liveSources.hidden = false;
            liveActivity.hidden = true;
            thinking.hidden = true;
            if (bottom) this.thread.scrollTop = this.thread.scrollHeight;
            webPreview = {element: liveSources, until: performance.now() + sourcePreviewTime};
            window.clearTimeout(previewTimer);
            previewTimer = window.setTimeout(() => { liveSources.hidden = true; paintStream(); }, sourcePreviewTime);
          }
        }
        paintStream();
      };
      const effort = this.effectiveEffort(supportedEfforts(model, advertised), s.effort);
      const include = plan ? [] : ['reasoning.encrypted_content'];
      if (webSearch) include.push('web_search_call.action.sources');
      const payload = {model, ...(effort ? {reasoning: effort === 'none' ? {effort} : {effort, summary: 'auto' as const}} : {}),
        input, tools, ...(include.length ? {include} : {})};
      controller.signal.throwIfAborted();
      if (!plan && key !== this.plugin.key) throw new Error('The selected API key changed. Send the draft to continue.');
      const started = performance.now();
      const filter = boundary ? followupStreamFilter(boundary) : undefined;
      const answerDelta = (update: ResponseUpdate) => {
        if (update.type !== 'text') { onUpdate(update); return; }
        const visible = filter ? filter(update.text) : update.text;
        if (visible.trim() && !streamingAnswer) {
          thinkingTime = performance.now() - started;
          streamingAnswer = true;
        }
        if (visible) onUpdate({type: 'text', text: visible});
      };
      const result = plan ? await this.plugin.account.respond(payload, controller.signal, answerDelta) : await respond(key, payload, controller.signal, answerDelta);
      this.syncNote(); controller.signal.throwIfAborted();
      if (result.incomplete) throw new Error('OpenAI stopped before finishing. Try a smaller request.');
      if (!streamingAnswer) thinkingTime = performance.now() - started;
      const {output} = result;
      const noteCalls = output.filter(i => i.type === 'function_call' && (!i.status || i.status === 'completed') &&
        (!i.namespace || (plan && i.namespace === noteTools.name)));
      const messages = output.filter(i => i.type === 'message').flatMap(i => i.content ?? [])
        .filter(part => part.type === 'output_text' || part.type === 'refusal');
      const webCitations: WebCitation[] = [];
      let textOffset = 0;
      const allText = messages.flatMap(part => {
        const raw = part.text || part.refusal;
        if (!raw) return [];
        const text = normalizeLineEndings(raw);
        for (const annotation of part.annotations ?? []) {
          if (annotation.type !== 'url_citation' || !annotation.url) continue;
          const url = sourceUrl(annotation.url);
          if (!url) continue;
          const end = annotation.end_index;
          const position = end !== undefined && Number.isSafeInteger(end) && end >= 0
            ? textOffset + normalizeLineEndings([...raw].slice(0, end).join('')).length : undefined;
          webCitations.push({url: url.href, title: annotation.title, end: position});
        }
        textOffset += text.length + 2;
        return [text];
      }).join('\n\n');
      const clean = cleanWebReply(allText, webCitations);
      const parsed = boundary ? finishFollowups(clean.text, boundary) : {answer: clean.text, suggestions: []};
      const message: Message = {role: 'assistant', text: parsed.answer.trim() ? parsed.answer : ''};
      const summary = stripCitationMarkers(result.summary ?? currentSummary);
      if (summary) message.thinkingSummary = summary;
      if (summary || output.some(item => item.type === 'reasoning')) message.thinkingSeconds = Math.round(thinkingTime / 1000);
      if (searchedWeb) message.searchedWeb = true;
      if (clean.webCitations?.length) message.webCitations = clean.webCitations;
      const citations = noteCalls.filter(i => i.name === citeTool.name);
      if (note && noteHash && citations.length) {
        const answers = new Set<string>();
        const passages = new Map<string, PassageCitation>();
        for (const call of citations) {
          let cite: {answer?: unknown; passages?: unknown} | null;
          try { cite = JSON.parse(call.arguments || '{}') as typeof cite; } catch { continue; }
          const answer = typeof cite?.answer === 'string' ? stripCitationMarkers(cite.answer).trim() : '';
          if (answer) answers.add(answer);
          if (!Array.isArray(cite?.passages)) continue;
          for (const source of cite.passages as {quote?: unknown; label?: unknown}[]) {
            if (typeof source?.quote !== 'string' || typeof source.label !== 'string') continue;
            const label = stripCitationMarkers(source.label).trim();
            const quote = normalizeLineEndings(source.quote);
            const from = uniquePassageStart(note.text, quote);
            if (label && from >= 0)
              passages.set(quote, {label, target: {hash: noteHash, from, to: from + quote.length}});
          }
        }
        message.text ||= [...answers].join('\n\n');
        if (passages.size) message.citations = [...passages.values()];
      }
      const edits = noteCalls.filter(i => i.name === editTool.name || i.name === passageEditTool.name);
      if (edits.length > 1) throw new Error('Received competing edits for one selection. Ask for a single revision.');
      let status = '';
      if (edits.length && note && canEdit && noteHash) {
        const args = JSON.parse(edits[0].arguments || '{}') as Record<string, unknown>;
        const targeted = edits[0].name === passageEditTool.name;
        if (edits[0].name !== writeTool?.name) throw new Error('The proposal does not match the current editing target.');
        if (typeof args.summary !== 'string' || (!targeted && typeof args.replacement !== 'string')) throw new Error('OpenAI returned an incomplete edit.');
        const editSummary = stripCitationMarkers(args.summary).trim();
        const range = targeted ? passageReplacement(note.text, args.changes)
          : {start: note.start, before: note.text.slice(note.start, note.end), after: cleanReplacement(String(args.replacement)),
            label: typeof args.label === 'string' ? stripCitationMarkers(args.label).trim() : undefined};
        if (!range) {
          message.text ||= editSummary || 'No changes were proposed.';
        } else if (range.before === range.after) {
          message.text ||= 'The proposal matches the current note.';
        } else {
          const edit: Edit = {path: note.path, hash: noteHash, ...range, status: 'pending'};
          edit.targets = editTargets(edit, note.text, noteHash);
          message.edit = edit; message.text ||= editSummary;
        }
      }
      if (note) this.plugin.indexMessage(note.path, message, note);
      if (message.edit && auto && automaticEdits(this.plugin.preferences, chat)) {
        try { this.plugin.change(message.edit); } catch (e) { status = e instanceof Error ? e.message : 'Review the pending edit.'; }
      }
      if (!message.text && !message.edit) throw new Error(status || 'No answer returned. Check the selected model and try again.');
      this.followupPrompts = this.plugin.preferences.followupSuggestions === true && !messages.some(m => m.type === 'refusal')
        ? parsed.suggestions : [];
      chat.messages.push(user, message);
      this.plugin.history.changed(chat);
      replySaved = true;
      if (!prior.length) chat.title = replyTitle(message, prompt);
      chat.updated = Date.now();
      delete chat.draft; this.clearDraftTimer(); this.plugin.remember(chat); void this.plugin.save(); this.info(status);
    } catch (e) {
      if (this.pending === controller && !this.closed) {
        this.input.value = originalDraft; this.resizeInput();
        this.failure(e);
      }
    } finally {
      window.clearTimeout(streamTimer);
      window.clearTimeout(previewTimer);
      if (this.pending === controller && !this.closed) {
        this.activeCredentials = undefined; this.pending = undefined; this.busy(false);
        const restoreSelection = rememberTranscriptSelection(this.thread);
        // Keep the reader's place if they scrolled up while the reply streamed.
        const scrollTop = replySaved && !this.nearBottom() ? this.thread.scrollTop : undefined;
        this.context(true);
        this.renderChat({preview: replySaved ? webPreview : undefined, scrollTop});
        if (restoreSelection) restoreSelection();
        else this.focusInput();
      }
    }
  }
  private stopVoice() {
    if (this.voice) this.activeCredentials = undefined;
    this.voice?.abort(); this.voice = undefined;
    if (this.recorder?.state === 'recording') this.recorder.stop();
    this.recorder?.stream.getTracks().forEach(track => track.stop()); this.recorder = undefined;
    this.mic?.removeClass('is-recording');
    if (this.mic) this.updateComposer();
  }
  private async dictate() {
    if (this.syncNote() || this.plugin.preferences.connection === 'plan-only') return;
    if (this.recorder?.state === 'recording') { this.recorder.stop(); return; }
    if (this.voice || this.pending) return;
    const controller = new AbortController();
    this.activeCredentials = undefined;
    this.voice = controller; this.updateComposer(); this.renderPromptSuggestions();
    let stream: MediaStream | undefined;
    try {
      const key = this.plugin.preferences.connection === 'api' ? this.plugin.key : await dictationKey(this.plugin, controller.signal);
      controller.signal.throwIfAborted();
      if (key === undefined) { this.info('Dictation cancelled.', 2000); return; }
      this.activeCredentials = 'api';
      stream = await navigator.mediaDevices.getUserMedia({audio: true});
      controller.signal.throwIfAborted();
      const recorder = new MediaRecorder(stream);
      this.recorder = recorder;
      const parts: Blob[] = [];
      const audio = new Promise<Blob>((resolve, reject) => {
        let size = 0;
        recorder.ondataavailable = e => { parts.push(e.data); size += e.data.size; if (size > 24_000_000 && recorder.state === 'recording') recorder.stop(); };
        recorder.onstop = () => resolve(new Blob(parts, {type: recorder.mimeType}));
        recorder.onerror = () => reject(new Error('Microphone recording failed.'));
      });
      this.mic.addClass('is-recording');
      recorder.start(1000); this.updateComposer(); this.info('Recording… Click the microphone to finish.');
      const blob = await audio;
      stream.getTracks().forEach(t => t.stop());
      controller.signal.throwIfAborted();
      this.info('Transcribing…'); this.mic.removeClass('is-recording'); this.updateComposer();
      if (key !== this.plugin.key) throw new Error('The selected API key changed. Start dictation again.');
      const text = await transcribe(key, blob, controller.signal);
      this.syncNote(); controller.signal.throwIfAborted();
      const {value, selectionStart, selectionEnd} = this.input;
      const prefix = selectionStart > 0 && !/\s/.test(value[selectionStart - 1]) ? ' ' : '';
      const suffix = selectionEnd < value.length && /[\p{L}\p{N}]/u.test(value[selectionEnd]) ? ' ' : '';
      this.input.setRangeText(prefix + text.trim() + suffix, selectionStart, selectionEnd, 'end');
      this.storeDraft(); this.resizeInput(); this.focusInput(); this.info('');
    } catch (e) { if (!controller.signal.aborted) this.failure(e); }
    finally {
      stream?.getTracks().forEach(t => t.stop());
      if (this.voice === controller) {
        this.stopVoice();
        this.updateStarter(this.boundPath ?? '');
        this.renderPromptSuggestions();
      }
    }
  }
}
