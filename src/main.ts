import {editorInfoField, MarkdownView, Notice, Plugin, PluginSettingTab, requireApiVersion, type SettingDefinitionItem, TFile, WorkspaceLeaf} from 'obsidian';
import {getCurrentWebContents} from '@electron/remote';
import {shell} from 'electron';
import {Decoration, EditorView, ViewPlugin, type ViewUpdate} from '@codemirror/view';
import {createHash} from 'node:crypto';
import {Sidebar} from './sidebar';
import {PlanAccount} from './account';
import {listModels} from './api';
import {catalogLifetime, type ModelChoice} from './models';
import {accountSettings, confirmClearHistory, helpRows, modelSettings, type PreferenceRow, renderRows} from './options';
import {button, dialog, keepPickerEscape} from './ui';
import {appearanceLabels, defaults, newChat, type Appearance, type Connection, type Chat, type Edit, type Message, type NoteSnapshot, type Saved} from './state';
import {emptyHistory, expired, HistoryStore, HistoryKeyUnavailable, removeChats, retentionOptions, type ChatHistory, type Retention} from './history';
import {applyChanges, documentChange, editChanges, shiftRanges, type Change} from './edit-history';
import {editTargets, moveTarget} from './passage-targets';
import {currentSelection} from './context';
export const VIEW = 'sidebar-chat-view';
export const digest = (value: string) => createHash('sha256').update(value).digest('hex');
type HistoryIssue = 'key' | 'read' | 'write';

function checkApiSecret(id: string) {
  if (/^cg-(account|history)-/i.test(id))
    throw new Error('This entry protects local ChatGPT data. Choose an OpenAI project API key instead.');
}

export default class ChatPlugin extends Plugin {
  data!: Saved;
  account!: PlanAccount;
  private lastNote: MarkdownView | null = null;
  private write = Promise.resolve();
  history!: HistoryStore;
  private savedSettings = '';
  private historyIssue?: HistoryIssue;
  private historyGeneration = 0;
  private historyListeners = new Set<() => void>();
  private appearanceSurfaces = new Set<HTMLElement>();
  private connectionListeners = new Set<(change: 'mode' | 'key') => void>();
  private projectCatalog?: {fingerprint: string; models: ModelChoice[]; until: number};
  private preferencesTab?: Preferences;
  private readonly linkedMessages = new Map<string, Set<Pick<Message, 'edit' | 'citations'>>>();
  private readonly latestEdits = new Map<string, Edit>();
  private writingEdit = false;
  private trackingTimer?: number;
  async onload() {
    const saved = await this.loadData() as Pick<Saved, 'settings'> | null;
    const settings = structuredClone(defaults);
    for (const key of Object.keys(defaults) as (keyof typeof defaults)[])
      if (saved?.settings && Object.hasOwn(saved.settings, key)) Object.assign(settings, {[key]: saved.settings[key]});
    this.data = {settings, ...emptyHistory()};
    this.savedSettings = JSON.stringify(settings);
    this.history = new HistoryStore(this.app, () => getCurrentWebContents().session.flushStorageData());
    await this.restoreHistory();
    this.registerInterval(window.setInterval(() => {
      if (this.history.retention !== 'forever' && !this.historyBlocked)
        void this.queueWrite(() => this.pruneHistory(), 'Could not remove expired chats on this device.');
    }, 86_400_000));
    this.account = new PlanAccount(this.app, this.manifest.dir ?? this.app.vault.configDir + '/plugins/' + this.manifest.id);
    this.register(() => this.account.close());
    if (this.preferences.connection !== 'api') await this.restorePlan();
    this.registerView(VIEW, leaf => new Sidebar(leaf, this));
    this.preferencesTab = new Preferences(this);
    this.addSettingTab(this.preferencesTab);
    this.addRibbonIcon('message-circle', 'Open sidebar chat', () => void this.open());
    this.addCommand({id: 'open', name: 'Open chat', callback: () => void this.open()});
    this.addCommand({id: 'selection', name: 'Ask about selection', editorCallback: (_editor, info) => {
      if (info instanceof MarkdownView) this.lastNote = info;
      void this.open();
    }});
    this.registerEvent(this.app.workspace.on('active-leaf-change', leaf => {
      if (leaf?.view instanceof MarkdownView) this.lastNote = leaf.view;
      else if (leaf && leaf.getRoot() === this.app.workspace.rootSplit && !(leaf.view instanceof Sidebar)) this.lastNote = null;
      this.refresh(true);
    }));
    this.registerEvent(this.app.workspace.on('file-open', () => this.refresh(true)));
    this.registerEvent(this.app.workspace.on('layout-change', () => this.refresh()));
    this.registerEvent(this.app.vault.on('rename', (file, oldPath) => this.updateChatPaths(oldPath, file.path)));
    this.registerEvent(this.app.vault.on('delete', file => this.updateChatPaths(file.path, null)));
    this.app.workspace.onLayoutReady(() => {
      const paths = new Set(this.data.chats.filter(c => !c.deleted).map(c => c.notePath));
      for (const path of paths) if (path && !(this.app.vault.getAbstractFileByPath(path) instanceof TFile))
        this.updateChatPaths(path, null);
      // An already loaded chat can render before the editor has its note text.
      this.refreshEdits();
    });
    this.registerEditorExtension(EditorView.decorations.compute(['selection', 'doc'], state => {
      const {from, to} = state.selection.main;
      if (from < 0 || from >= to || to > state.doc.length) return Decoration.none;
      return Decoration.set([Decoration.mark({class: 'cg-selection'}).range(from, to)]);
    }));
    this.registerEditorExtension(EditorView.updateListener.of(update => {
      if (update.docChanged && !this.writingEdit) this.trackTyping(update);
      if (update.selectionSet || update.docChanged || update.focusChanged) this.refresh();
    }));
    this.register(() => this.flushTracking());
    this.registerEvent(this.app.workspace.on('quit', tasks => {
      for (const leaf of this.app.workspace.getLeavesOfType(VIEW))
        if (leaf.view instanceof Sidebar) leaf.view.flushDraft();
      this.flushTracking();
      tasks.addPromise(this.write);
    }));
    // Reload skips the quit event and cannot wait for asynchronous file I/O.
    this.registerDomEvent(window, 'pagehide', () => {
      if (!this.history.enabled || this.historyBlocked) return;
      try { this.history.keepForReload(this.data); }
      catch { console.warn('Sidebar Chat could not preserve pending changes for reload.'); }
    });
    // Obsidian can reset an existing editor for another file before its batched file-open event.
    this.registerEditorExtension(ViewPlugin.define(() => {
      queueMicrotask(() => this.refresh(true));
      return {};
    }));
  }
  private async restoreHistory() {
    if (!this.history.enabled && this.history.retention === 'forever') return;
    try {
      const saved = await this.history.load();
      if (this.history.enabled) {
        try {
          if (await this.history.restoreAfterReload(saved)) await this.history.save(saved);
        } catch { new Notice('Could not restore all pending chat changes after reload.'); }
      }
      await this.pruneHistory(saved);
      if (this.history.enabled) this.replaceHistory(saved);
    } catch (error) {
      this.historyIssue = error instanceof HistoryKeyUnavailable ? 'key' : 'read';
      new Notice(this.historyWarning);
    }
  }
  get historyBlocked() { return this.historyIssue === 'key' || this.historyIssue === 'read'; }
  get historyWarning() {
    switch (this.historyIssue) {
      case 'key': return 'Session only. The key for saved chats is unavailable in Obsidian keychain.';
      case 'read': return 'Session only. Could not open the encrypted history on this device.';
      case 'write': return 'Chat changes could not be saved. Keep this session open until saving succeeds.';
      default: return '';
    }
  }
  onHistoryChange(listener: () => void) {
    this.historyListeners.add(listener);
    return () => { this.historyListeners.delete(listener); };
  }
  private setHistoryIssue(issue?: HistoryIssue) {
    if (this.historyIssue === issue) return;
    this.historyIssue = issue;
    for (const listener of [...this.historyListeners]) listener();
  }
  private async pruneHistory(history?: ChatHistory) {
    if (this.history.retention === 'forever') return;
    const saved = history ?? (this.history.enabled ? this.data : await this.history.load());
    const now = Date.now();
    const views = this.app.workspace.getLeavesOfType(VIEW).map(leaf => leaf.view).filter(view => view instanceof Sidebar);
    const old = saved.chats.filter(chat => expired(chat, this.history.retention, now) &&
      !views.some(view => view.busyWith(chat)));
    if (!old.length) return;
    removeChats(saved, new Set(old.map(chat => chat.id)));
    if (saved === this.data) {
      for (const chat of old) chat.deleted = true;
      this.indexHistory();
      for (const view of views) for (const chat of old) view.forgetChat(chat);
      await this.saveArchive();
    } else await this.history.save(saved);
  }
  setRetention(retention: Retention) {
    return this.queueWrite(async () => {
      this.history.configure(this.history.enabled, retention);
      if (!this.historyBlocked) await this.pruneHistory();
    }, 'Could not update chat retention or remove expired chats. Check the history settings.');
  }
  private replaceHistory(history: ChatHistory, reset = false) {
    if (reset) for (const chat of this.data.chats) chat.deleted = true;
    this.data.chats = history.chats;
    this.data.currentByNote = history.currentByNote;
    this.indexHistory();
    if (reset) for (const leaf of this.app.workspace.getLeavesOfType(VIEW))
      if (leaf.view instanceof Sidebar) leaf.view.resetHistory();
  }
  private queueWrite(action: () => Promise<void>, failure: string) {
    this.write = this.write.catch(() => {}).then(action);
    void this.write.catch(() => new Notice(failure));
    return this.write;
  }
  private async saveArchive() {
    try {
      await this.history.save(this.data);
      this.setHistoryIssue();
    } catch (error) {
      this.setHistoryIssue('write');
      throw error;
    }
  }
  setSaveHistory(enabled: boolean) {
    const generation = this.historyGeneration;
    return this.queueWrite(async () => {
      if ((enabled === this.history.enabled && !this.historyBlocked) || generation !== this.historyGeneration) return;
      // Include pending drafts and moved passage links before closing saved chats.
      const keepSession = !enabled && !!this.historyIssue;
      if (!enabled && !keepSession) await this.saveArchive();
      let history = emptyHistory();
      if (enabled) {
        try {
          history = await this.history.load();
          await this.pruneHistory(history);
        } catch (error) {
          this.setHistoryIssue(error instanceof HistoryKeyUnavailable ? 'key' : 'read');
          throw error;
        }
      }
      if (generation !== this.historyGeneration) return;
      this.history.configure(enabled);
      this.setHistoryIssue();
      if (!keepSession) this.replaceHistory(history, true);
    }, 'Could not change chat history mode. Check the local history folder and Obsidian keychain.');
  }
  clearHistory() {
    // Invalidate earlier queued writes without clearing a new draft a second time.
    this.historyGeneration++;
    const clearing = this.queueWrite(async () => {
      await this.history.clear();
      this.setHistoryIssue();
    }, 'Could not fully clear chat history. Try again before assuming the saved copy is gone.');
    this.replaceHistory(emptyHistory(), true);
    return clearing;
  }
  get preferences() { return this.data.settings; }
  onConnectionChange(listener: (change: 'mode' | 'key') => void) {
    this.connectionListeners.add(listener);
    return () => { this.connectionListeners.delete(listener); };
  }
  setConnection(mode: Connection) {
    if (this.preferences.connection === mode) return;
    this.preferences.connection = mode;
    if (mode === 'api') this.account.cancelLogin();
    for (const listener of [...this.connectionListeners]) listener('mode');
    void this.save();
    if (mode !== 'api' && this.account.session.status === 'disconnected') void this.restorePlan();
  }
  setApiSecret(id: string) {
    checkApiSecret(id);
    if (this.preferences.secret === id) return;
    this.preferences.secret = id;
    this.projectCatalog = undefined;
    for (const listener of [...this.connectionListeners]) listener('key');
    void this.save();
  }
  private async restorePlan() {
    try { await this.account.restore(); }
    catch { if (this.preferences.connection !== 'api') new Notice('ChatGPT could not restore the local connection. Open Account settings to reconnect.'); }
  }
  themeSurface(el: HTMLElement) {
    this.appearanceSurfaces.add(el);
    this.applyAppearance(el);
    return () => { this.appearanceSurfaces.delete(el); delete el.dataset.cgAppearance; };
  }
  private applyAppearance(el: HTMLElement) {
    const mode = this.preferences.appearance;
    if (mode === 'Light' || mode === 'Dark') el.dataset.cgAppearance = mode;
    else delete el.dataset.cgAppearance;
  }
  setAppearance(mode: Appearance) {
    this.preferences.appearance = mode;
    for (const el of this.appearanceSurfaces) this.applyAppearance(el);
    void this.save();
  }
  async signIn() {
    if (this.preferences.connection === 'api') return;
    await this.account.signIn();
    if (!this.account.session.sharing || this.data.settings.connection === 'api') return;
    if (this.app.loadLocalStorage('cg-plan-welcome')) return;
    this.app.saveLocalStorage('cg-plan-welcome', true);
    dialog(this, 'You’re using your ChatGPT plan', (body, modal) => {
      body.createEl('p', {text: 'Chat and note edits use your authorized ChatGPT plan or credits. You can manage usage in ChatGPT settings.'});
      button(body, 'Got it', () => modal.close());
    });
  }
  get key(): string {
    const id = this.preferences.secret;
    checkApiSecret(id);
    const secret = id && this.app.secretStorage.getSecret(id);
    if (!secret) throw new Error('Choose an OpenAI API key in Account settings.');
    return secret;
  }
  get modelChoices(): ModelChoice[] {
    return this.preferences.connection === 'api' ? this.projectCatalog?.models ?? [] : this.account.models;
  }
  modelsChanged() {
    this.preferencesTab?.refresh();
    for (const leaf of this.app.workspace.getLeavesOfType(VIEW))
      if (leaf.view instanceof Sidebar) leaf.view.modelsChanged();
  }
  async projectModels(key: string, refresh = false, signal?: AbortSignal) {
    const fingerprint = digest(key);
    const cached = this.projectCatalog;
    if (!refresh && cached?.fingerprint === fingerprint && Date.now() < cached.until) return cached.models;
    const timeout = AbortSignal.timeout(20_000);
    const models = await listModels(key, signal ? AbortSignal.any([timeout, signal]) : timeout);
    signal?.throwIfAborted();
    if (key !== this.key) throw new Error('The selected API key changed. Load models again.');
    this.projectCatalog = {fingerprint, models, until: Date.now() + catalogLifetime};
    return models;
  }
  currentChat(path: string | null) {
    const chats = this.data.chats.filter(c => !c.deleted && c.notePath === path);
    return chats.find(c => c.id === this.data.currentByNote[path ?? '']) ??
      chats.sort((a, b) => b.updated - a.updated)[0] ?? newChat(path);
  }
  async loadChat(chat: Chat) {
    if (this.history.loaded(chat)) return;
    try { await this.history.openChat(chat); }
    catch { throw new Error('Could not open this encrypted conversation. The saved file was left in place.'); }
    if (this.data.chats.includes(chat)) this.indexHistory();
  }
  remember(chat: Chat) {
    if (chat.deleted) return;
    if (!this.data.chats.includes(chat)) this.data.chats.push(chat);
    this.data.currentByNote[chat.notePath ?? ''] = chat.id;
  }
  deleteChat(chat: Chat) {
    chat.deleted = true;
    this.data.chats = this.data.chats.filter(c => c !== chat);
    this.indexHistory();
    const key = chat.notePath ?? '';
    if (this.data.currentByNote[key] === chat.id) delete this.data.currentByNote[key];
    for (const leaf of this.app.workspace.getLeavesOfType(VIEW))
      if (leaf.view instanceof Sidebar) leaf.view.forgetChat(chat);
    void this.save();
  }
  private updateChatPaths(oldPath: string, next: string | null) {
    let changed = false;
    for (const chat of this.data.chats) {
      const path = chat.notePath;
      if (!path || chat.deleted || (path !== oldPath && !path.startsWith(oldPath + '/'))) continue;
      const selected = this.data.currentByNote[path] === chat.id;
      if (selected) delete this.data.currentByNote[path];
      if (next === null || !(next + path.slice(oldPath.length)).toLowerCase().endsWith('.md')) chat.deleted = true;
      else {
        chat.notePath = next + path.slice(oldPath.length);
        if (selected) this.data.currentByNote[chat.notePath] = chat.id;
        for (const {edit} of this.history.links(chat)) if (edit?.path === path) edit.path = chat.notePath;
      }
      changed = true;
    }
    if (changed) { this.indexHistory(); void this.save(); }
    this.refresh(true);
  }
  save() {
    const generation = this.historyGeneration;
    return this.queueWrite(async () => {
      try {
        // Drafts and passage tracking must not rewrite the synced settings file.
        const serialized = JSON.stringify(this.preferences);
        if (serialized !== this.savedSettings) {
          await this.saveData({settings: structuredClone(this.preferences)});
          this.savedSettings = serialized;
        }
      } finally {
        // A settings write error should not silently skip a pending draft.
        if (generation === this.historyGeneration && this.history.enabled && !this.historyBlocked)
          await this.saveArchive();
      }
    }, 'ChatGPT could not save the chat settings or history.');
  }
  async open() {
    const ws = this.app.workspace;
    const active = ws.getActiveViewOfType(MarkdownView);
    if (active) this.lastNote = active;
    let leaf: WorkspaceLeaf | null = ws.getLeavesOfType(VIEW)[0] ?? null;
    if (!leaf) {
      leaf = ws.getRightLeaf(false);
      if (!leaf) return;
      await leaf.setViewState({type: VIEW, active: true});
    }
    await ws.revealLeaf(leaf);
    if (leaf.view instanceof Sidebar) leaf.view.focusInput();
  }
  openHelp() {
    const settings = (this.app as typeof this.app & {setting?: {
      open(): void; openTabById(id: string): void;
    }}).setting;
    if (!settings?.openTabById) {
      new Notice('Open Settings → Community plugins → Sidebar Chat.');
      return;
    }
    settings.open();
    settings.openTabById(this.manifest.id);
    this.preferencesTab?.focusHelp();
  }
  refresh(noteChanged = false) {
    for (const leaf of this.app.workspace.getLeavesOfType(VIEW)) {
      if (leaf.view instanceof Sidebar) leaf.view.scheduleContext(noteChanged);
    }
  }
  noteView() {
    const active = this.app.workspace.getActiveViewOfType(MarkdownView);
    const recent = this.app.workspace.getMostRecentLeaf(this.app.workspace.rootSplit)?.view;
    const view = active ?? (recent instanceof MarkdownView ? recent : this.lastNote);
    if (!view?.file || this.app.vault.getAbstractFileByPath(view.file.path) !== view.file ||
      !this.app.workspace.getLeavesOfType('markdown').some(leaf => leaf.view === view)) return null;
    return view;
  }
  snapshot(): NoteSnapshot | null {
    const view = this.noteView();
    if (!view?.file) return null;
    const editor = view.editor;
    const editable = view.getMode() === 'source';
    const text = editable ? editor.getValue() : view.getViewData();
    const selection = editable ? currentSelection(editor) : undefined;
    return {path: view.file.path, text, selected: !!selection, editable, start: selection ? editor.posToOffset(selection.from) : 0,
      end: selection ? editor.posToOffset(selection.to) : text.length};
  }
  private indexHistory() {
    this.latestEdits.clear();
    this.linkedMessages.clear();
    for (const chat of this.data.chats) {
      if (chat.deleted || !chat.notePath) continue;
      for (const message of this.history.links(chat)) {
        const edit = message.edit;
        if (edit?.tracking) this.latestEdits.set(edit.path, edit);
        this.indexMessage(chat.notePath, message);
      }
    }
  }
  indexMessage(path: string, message: Pick<Message, 'edit' | 'citations'>, source?: NoteSnapshot) {
    // Undone edits need to stay indexed so Redo can reattach their links,
    // including when a saved chat is reopened between Undo and Redo.
    if (!message.citations?.length && !message.edit) return;
    if (source) {
      const note = this.snapshot();
      if (note?.path === path && note.text !== source.text) {
        // The user may have continued typing while the reply was streaming.
        const changes = [documentChange(source.text, note.text)];
        const before = digest(source.text), after = digest(note.text);
        for (const target of this.messageTargets(message)) moveTarget(target, before, after, note.text, changes);
      }
    }
    let messages = this.linkedMessages.get(path);
    if (!messages) this.linkedMessages.set(path, messages = new Set());
    messages.add(message);
  }
  private messageTargets(message: Pick<Message, 'edit' | 'citations'>) {
    const targets = message.citations?.map(c => c.target).filter(Boolean) ?? [];
    if (message.edit?.targets) targets.push(...message.edit.targets);
    return targets;
  }
  private moveLinks(path: string, beforeHash: string, hash: string, after: string, changes: Change[]) {
    let visibilityChanged = false;
    for (const message of this.linkedMessages.get(path) ?? []) {
      for (const target of this.messageTargets(message)) {
        const active = target.hash === beforeHash;
        moveTarget(target, beforeHash, hash, after, changes);
        if (active !== (target.hash === hash)) visibilityChanged = true;
      }
    }
    return visibilityChanged;
  }
  canReverse(edit: Edit, hash: string | undefined) {
    return !!hash && this.latestEdits.get(edit.path) === edit && edit.tracking?.hash === hash;
  }
  private flushTracking() {
    if (this.trackingTimer === undefined) return;
    window.clearTimeout(this.trackingTimer);
    this.trackingTimer = undefined;
    if (this.history.enabled) void this.save();
  }
  private refreshEdits() {
    for (const leaf of this.app.workspace.getLeavesOfType(VIEW))
      if (leaf.view instanceof Sidebar) leaf.view.refreshEdits();
  }
  private trackTyping(update: ViewUpdate) {
    const info = update.state.field(editorInfoField, false);
    if (!(info instanceof MarkdownView) || !info.file) return;
    const path = info.file.path;
    const edit = this.latestEdits.get(path);
    if (!edit && !this.linkedMessages.has(path)) return;
    const before = update.startState.doc.toString();
    const after = update.state.doc.toString();
    if (before === after) return;
    const beforeHash = digest(before), hash = digest(after);
    const changes: Change[] = [];
    update.changes.iterChanges((from, to, _a, _b, inserted) => {
      changes.push(from === 0 && to === before.length ? documentChange(before, after) : {from, to, insert: inserted.toString()});
    });
    let refresh = this.moveLinks(path, beforeHash, hash, after, changes);
    if (edit?.tracking?.hash === beforeHash) {
      // Obsidian's own Undo/Redo can also reverse the entire chat transaction.
      const undo = edit.status === 'applied';
      const native = update.transactions.some(tr => tr.isUserEvent('undo') || tr.isUserEvent('redo'));
      const inverse = native && applyChanges(before, editChanges(edit, before, undo));
      if (inverse && inverse.text === after) {
        edit.status = undo ? 'undone' : 'applied';
        edit.tracking = {hash, ranges: inverse.ranges};
        edit.targets = undo ? undefined : editTargets(edit, after, hash);
        refresh = true;
      } else {
        const ranges = shiftRanges(edit.tracking, before, changes);
        if (ranges) edit.tracking = {hash, ranges};
        else {
          delete edit.tracking;
          this.latestEdits.delete(path);
          refresh = true;
        }
      }
    }
    this.history.trackingChanged(path);
    if (refresh) {
      queueMicrotask(() => this.refreshEdits());
      void this.save();
      return;
    }
    if (this.history.enabled) {
      window.clearTimeout(this.trackingTimer);
      this.trackingTimer = window.setTimeout(() => this.flushTracking(), 800);
    }
  }
  change(edit: Edit, action: 'apply' | 'undo' | 'redo' = 'apply') {
    const view = this.noteView();
    if (!view?.file || view.file.path !== edit.path || view.getMode() !== 'source')
      throw new Error('Open ' + edit.path + ' in editing view to change it.');
    const editor = view.editor;
    const text = editor.getValue(), hash = digest(text);
    const undo = action === 'undo';
    const status = undo ? 'applied' : action === 'redo' ? 'undone' : 'pending';
    if (edit.status !== status || (action === 'apply' ? hash !== edit.hash : !this.canReverse(edit, hash)))
      throw new Error('The note changed since this edit. Request a fresh revision.');
    const plan = editChanges(edit, text, undo);
    const {text: expected, ranges} = applyChanges(text, plan);
    const changes = plan.map(({from, to, insert}) => ({
      from: editor.offsetToPos(from), to: editor.offsetToPos(to), text: insert,
    }));
    this.writingEdit = true;
    try {
      editor.transaction({changes});
      // Live Preview can reject a multi-range transaction touching YAML properties.
      if (editor.getValue() === text) {
        const start = plan[0].from, end = plan.at(-1)!.to;
        editor.replaceRange(expected.slice(start, end + expected.length - text.length),
          editor.offsetToPos(start), editor.offsetToPos(end));
      }
      if (editor.getValue() !== expected) throw new Error('Obsidian could not ' + action + ' the edit.');
    } finally { this.writingEdit = false; }
    // Only a successful write replaces the one undo slot shared by all chats for this note.
    const previous = this.latestEdits.get(edit.path);
    if (previous) delete previous.tracking;
    edit.status = undo ? 'undone' : 'applied';
    edit.tracking = {hash: digest(expected), ranges};
    this.moveLinks(edit.path, hash, edit.tracking.hash, expected, plan);
    edit.targets = undo ? undefined : editTargets(edit, expected, edit.tracking.hash);
    this.latestEdits.set(edit.path, edit);
  }
}
class Preferences extends PluginSettingTab {
  constructor(private plugin: ChatPlugin) { super(plugin.app, plugin); }
  focusHelp() {
    this.containerEl.ownerDocument.defaultView?.requestAnimationFrame(() => {
      const target = this.containerEl.querySelector<HTMLElement>('.cg-help');
      target?.scrollIntoView({block: 'start'});
      target?.focus({preventScroll: true});
    });
  }
  private unsubscribe?: () => void;
  private queued = false;
  refresh() {
    if (!this.unsubscribe || this.queued) return;
    // Account and connection changes can fire together during sign-in.
    this.queued = true;
    queueMicrotask(() => {
      this.queued = false;
      if (!this.unsubscribe) return;
      if (requireApiVersion('1.13.0')) this.update();
      else this.renderPanel();
    });
  }
  private mount() {
    this.hide();
    const panel = this.containerEl;
    panel.addClass('cg-preferences');
    const releaseAppearance = this.plugin.themeSurface(panel);
    const releasePicker = keepPickerEscape(this.plugin, panel);
    const refresh = () => this.refresh();
    const session = this.plugin.account.subscribe(refresh);
    const connection = this.plugin.onConnectionChange(refresh);
    const history = this.plugin.onHistoryChange(refresh);
    const release = () => {
      if (this.unsubscribe !== release) return;
      this.unsubscribe = undefined;
      session(); connection(); history(); releasePicker(); releaseAppearance();
      panel.removeClass('cg-preferences');
    };
    this.unsubscribe = release;
    return release;
  }
  getSettingDefinitions(): SettingDefinitionItem[] {
    return this.rows().map(({render, ...item}, index) => ({
      ...item,
      render: row => {
        const cleanup = index === 0 ? this.mount() : undefined;
        render?.(row);
        return cleanup;
      },
    }));
  }
  // Obsidian 1.11 and 1.12 invoke display directly.
  display() { this.renderPanel(); }
  private renderPanel() {
    this.mount();
    this.containerEl.empty();
    renderRows(this.containerEl, this.rows());
  }
  hide() { this.unsubscribe?.(); }
  private rows(): PreferenceRow[] {
    const plugin = this.plugin, blocked = plugin.historyBlocked;
    const history = plugin.history;
    const size = history.bytes < 1024 * 1024 ? Math.ceil(history.bytes / 1024) + ' KB' : (history.bytes / 1048576).toFixed(1) + ' MB';
    return [
      ...accountSettings(plugin), ...modelSettings(plugin),
      {
        name: 'Appearance', desc: 'Set the theme for the ChatGPT sidebar, settings, and dialogs.',
        render(row) {
          row.settingEl.addClass('cg-stacked-control');
          row.addDropdown(d => d.addOptions(appearanceLabels).setValue(plugin.preferences.appearance)
            .onChange(value => plugin.setAppearance(value as Appearance)));
        },
      }, {
        name: 'Web search by default',
        desc: 'Allow ChatGPT to search the web when your model and workspace support it. Use the + menu to change this for one chat.',
        render(row) {
          row.addToggle(toggle => {
            toggle.toggleEl.setAttribute('aria-label', 'Web search by default');
            toggle.setValue(plugin.preferences.webSearchByDefault).onChange(value => {
              plugin.preferences.webSearchByDefault = value;
              plugin.refresh();
              void plugin.save();
            });
          });
        },
      }, {
        name: 'Chat history',
        desc: plugin.historyWarning || 'Save encrypted chats for this vault outside the synced folder. Each device has its own history. Switching modes closes current chats. Turning saving off keeps saved chats.',
        render: row => {
          row.settingEl.addClass('cg-stacked-control');
          row.addDropdown(d => d.addOptions({session: 'Session only', saved: 'Save on this device'})
            .setValue(history.enabled ? 'saved' : 'session')
            .onChange(value => { void plugin.setSaveHistory(value === 'saved').then(() => this.refresh(), () => this.refresh()); }));
          if (history.enabled && !blocked) row.addButton(b => b.setButtonText('Open history folder').onClick(async () => {
            try {
              if (await shell.openPath(history.directory)) new Notice('Could not open the history folder.');
            } catch { new Notice('Could not open the history folder.'); }
          }));
        },
      }, {
        name: 'Keep chat history',
        desc: 'Applies to saved chats on this device, even when saving is off. Age is measured from the last message or draft change.',
        render: row => {
          row.settingEl.addClass('cg-stacked-control');
          row.addDropdown(d => d.addOptions(retentionOptions).setValue(history.retention).onChange(value => {
            d.setValue(history.retention);
            const apply = () => { void plugin.setRetention(value as Retention).then(() => this.refresh(), () => this.refresh()); };
            if (value === 'forever') return apply();
            dialog(plugin, 'Change chat retention?', (body, modal) => {
              body.createEl('p', {text: 'Saved chats older than ' + retentionOptions[value as Retention] +
                ' will be permanently deleted on this device now and during daily cleanup. Edits to notes will stay.'});
              const actions = body.createDiv({cls: 'cg-stacked-actions'});
              button(actions, 'Change retention', () => { modal.close(); apply(); }, undefined, 'cg-danger');
              button(actions, 'Cancel', () => modal.close(), undefined, 'cg-outline');
            });
          }));
        },
      }, {
        name: 'Clear chat history',
        desc: (history.enabled && !blocked ? 'Encrypted storage: ' + size + '. ' : '') +
          'Remove current and saved chats for this vault on this device. Keeps notes, settings, sign-in, and chats on other devices.',
        render(row) { row.addButton(b => b.setButtonText('Clear history…').onClick(() => confirmClearHistory(plugin))); },
      }, {
        name: 'ChatGPT sidebar', aliases: ['Open chat'],
        render: row => {
          row.addButton(button => button.setButtonText('Open chat').onClick(() => {
            (this.app as typeof this.app & {setting?: {close(): void}}).setting?.close();
            void plugin.open();
          }));
        },
      },
      ...helpRows,
    ];
  }
}
