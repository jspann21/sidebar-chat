import {createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID} from 'node:crypto';
import {mkdir, open, readFile, readdir, rename, unlink} from 'node:fs/promises';
import {homedir} from 'node:os';
import {isAbsolute, join} from 'node:path';
import lockfile from 'proper-lockfile';
import type {App} from 'obsidian';
import type {Chat, Edit, Message, Saved} from './state';

export type ChatHistory = Pick<Saved, 'chats' | 'currentByNote'>;
export const emptyHistory = (): ChatHistory => ({chats: [], currentByNote: {}});
export class HistoryKeyUnavailable extends Error {}
export const retentionOptions = {forever: 'Forever', year: '1 year', quarter: '90 days', month: '30 days'};
export type Retention = keyof typeof retentionOptions;
const localKey = 'sidebar-chat-history';
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
type LocalSettings = {id: string; enabled: boolean; retention: Retention};
type Summary = Omit<Chat, 'messages' | 'draft'>;
type Link = Pick<Message, 'citations' | 'edit'> & {position: number};
type Entry = {summary: Summary; preview?: string; links: Link[]; file: string; bytes: number};
type Index = {entries: Entry[]; currentByNote: Record<string, string>};
type Transcript = Pick<Chat, 'id' | 'draft' | 'messages'>;
type ReloadDraft = {summary: Summary; draft: string; current: boolean; existing: boolean};
type ReloadLink = Pick<Link, 'position' | 'citations'> & {edit?: Pick<Edit, 'status' | 'tracking' | 'targets'>};
type ReloadState = {drafts: ReloadDraft[]; links: {id: string; file: string; updates: ReloadLink[]}[]};
type Pending = {chats: Set<Chat>; paths: Set<string>};
const pendingChanges = (): Pending => ({chats: new Set(), paths: new Set()});

export function expired(chat: Summary, retention: Retention, now: number) {
  if (retention === 'forever') return false;
  const days = {year: 365, quarter: 90, month: 30}[retention];
  return chat.updated <= now - days * 86_400_000;
}

export function removeChats(history: ChatHistory, removed: Set<string>) {
  history.chats = history.chats.filter(chat => !removed.has(chat.id));
  for (const [path, id] of Object.entries(history.currentByNote))
    if (removed.has(id)) delete history.currentByNote[path];
}

function fingerprint(raw: Buffer | undefined) {
  return raw ? createHash('sha256').update(raw).digest('hex') : null;
}
async function remove(file: string) {
  try { await unlink(file); } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e; }
}
async function writeNew(path: string, bytes: Buffer) {
  const handle = await open(path, 'wx', 0o600);
  try { await handle.writeFile(bytes); await handle.sync(); }
  finally { await handle.close(); }
}

// Keep live passage anchors in the index. Only the reversible edit needs its
// original text here, so native editor undo works even with the sidebar closed.
function linksFor(messages: Message[]) {
  const links: Link[] = [];
  messages.forEach(({edit, citations}, position) => {
    if (!edit && !citations?.length) return;
    links.push({position, citations, edit: edit && !edit.tracking
      ? {...edit, before: '', after: '', passages: undefined} : edit});
  });
  return links;
}

function restoreLink(message: Pick<Message, 'citations' | 'edit'>, {citations, edit}: ReloadLink) {
  message.citations = citations;
  if (edit && message.edit) {
    const {status, targets, tracking} = edit;
    Object.assign(message.edit, {status, targets, tracking});
  }
}

export class HistoryStore {
  private local: LocalSettings;
  private revision: string | null = null;
  private entries = new Map<string, Entry>();
  private deferred = new WeakMap<Chat, Entry>();
  private dirty = pendingChanges();
  private saving?: Pending;
  private indexHash?: string;
  private indexBytes = 0;
  private cleanup = new Set<string>();
  private keyHash?: string;
  constructor(private app: Pick<App, 'loadLocalStorage' | 'saveLocalStorage' | 'secretStorage'>,
    private flush: () => void) {
    const local = app.loadLocalStorage(localKey) as LocalSettings | null;
    this.local = local ? {id: local.id, enabled: local.enabled === true,
      retention: Object.hasOwn(retentionOptions, local.retention) ? local.retention : 'forever'}
      : {id: randomUUID(), enabled: false, retention: 'forever'};
  }
  get enabled() { return this.local.enabled; }
  get retention() { return this.local.retention; }
  get bytes() {
    let size = this.indexBytes;
    for (const entry of this.entries.values()) size += entry.bytes;
    return size;
  }
  get directory() {
    const id = this.local.id;
    if (typeof id !== 'string' || !uuid.test(id)) throw new Error('Invalid history ID.');
    const base = process.platform === 'win32' ? join(process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local'), 'Sidebar Chat')
      : process.platform === 'darwin' ? join(homedir(), 'Library', 'Application Support', 'Sidebar Chat')
      : join(process.env.XDG_DATA_HOME || join(homedir(), '.local', 'share'), 'sidebar-chat');
    if (!isAbsolute(base)) throw new Error('Invalid local storage folder.');
    return join(base, 'history', id);
  }
  configure(enabled: boolean, retention = this.retention) {
    const next = {...this.local, enabled, retention};
    this.app.saveLocalStorage(localKey, next);
    this.flush();
    this.local = next;
  }
  private key(create = false) {
    const name = 'cg-history-' + this.local.id;
    let value = this.app.secretStorage.getSecret(name);
    if (value == null && create) {
      this.app.secretStorage.setSecret(name, randomBytes(32).toString('hex'));
      this.flush();
      value = this.app.secretStorage.getSecret(name);
    }
    if (!value || !/^[a-f0-9]{64}$/.test(value)) throw new HistoryKeyUnavailable();
    const key = Buffer.from(value, 'hex');
    const hash = fingerprint(key);
    if (this.keyHash && this.keyHash !== hash) throw new HistoryKeyUnavailable();
    return key;
  }
  private seal(key: Buffer, file: string, json: string) {
    const nonce = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', key, nonce);
    cipher.setAAD(Buffer.from(file));
    const data = Buffer.concat([cipher.update(json, 'utf8'), cipher.final()]);
    return Buffer.concat([nonce, cipher.getAuthTag(), data]);
  }
  private decode(key: Buffer, file: string, raw: Buffer) {
    const cipher = createDecipheriv('aes-256-gcm', key, raw.subarray(0, 12));
    cipher.setAAD(Buffer.from(file));
    cipher.setAuthTag(raw.subarray(12, 28));
    return Buffer.concat([cipher.update(raw.subarray(28)), cipher.final()]);
  }
  private async readIndex() {
    try { return await readFile(join(this.directory, 'index.enc')); }
    catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e; return undefined; }
  }
  private async locked<T>(action: (check: () => void) => Promise<T>) {
    await mkdir(this.directory, {recursive: true, mode: 0o700});
    let compromised = false;
    const release = await lockfile.lock(this.directory, {
      stale: 30_000, retries: 0, onCompromised: () => { compromised = true; },
    });
    try {
      return await action(() => { if (compromised) throw new Error('History lock lost.'); });
    } finally { await release(); }
  }
  private async files() {
    return (await readdir(this.directory)).filter(file =>
      (file.endsWith('.enc') || file.endsWith('.tmp')) && uuid.test(file.slice(0, -4)));
  }
  private async clean() {
    for (const file of this.cleanup) {
      await remove(join(this.directory, file));
      this.cleanup.delete(file);
    }
  }
  async load(): Promise<ChatHistory> {
    return this.locked(async check => {
      const raw = await this.readIndex();
      const files = await this.files();
      if (!raw && files.some(file => file.endsWith('.enc'))) throw new Error('Missing history index.');
      this.keyHash = undefined;
      const key = this.key(!raw);
      const json = raw && this.decode(key, 'index.enc', raw);
      const index: Index = json ? JSON.parse(json.toString('utf8')) as Index : {entries: [], currentByNote: {}};
      const entries = new Map<string, Entry>();
      const chats: Chat[] = [];
      const referenced = new Set<string>();
      for (const entry of index.entries) {
        const {summary, file} = entry;
        if (!uuid.test(summary.id) || entries.has(summary.id) || !file.endsWith('.enc') ||
            !uuid.test(file.slice(0, -4)) || referenced.has(file) || !Number.isFinite(summary.updated))
          throw new Error('Invalid history index.');
        const chat = {...summary, messages: []};
        this.deferred.set(chat, entry);
        chats.push(chat);
        entries.set(chat.id, entry);
        referenced.add(file);
      }
      check();
      this.keyHash = fingerprint(key) ?? undefined;
      this.entries = entries;
      this.dirty = pendingChanges();
      this.indexHash = json ? fingerprint(json) ?? undefined : undefined;
      this.revision = fingerprint(raw);
      this.indexBytes = raw?.length ?? 0;
      this.cleanup = new Set(files.filter(file => !referenced.has(file)));
      await this.clean();
      return {chats, currentByNote: index.currentByNote};
    });
  }
  loaded(chat: Chat) { return !this.deferred.has(chat); }
  label(chat: Chat) {
    return this.deferred.get(chat)?.preview || (chat.messages.length ? chat.title : chat.draft?.trim().slice(0, 60) || chat.title);
  }
  links(chat: Chat) { return this.deferred.get(chat)?.links ?? chat.messages; }
  changed(chat: Chat) {
    if (this.enabled && this.loaded(chat)) this.dirty.chats.add(chat);
  }
  trackingChanged(path: string) {
    if (this.enabled) this.dirty.paths.add(path);
  }
  private get reloadKey() { return localKey + '-reload-' + this.local.id; }
  keepForReload(history: ChatHistory) {
    const state: ReloadState = {drafts: [], links: []};
    for (const chat of history.chats) {
      if (chat.deleted) continue;
      const entry = this.entries.get(chat.id);
      const path = chat.notePath;
      if (entry && path && (this.dirty.paths.has(path) || this.saving?.paths.has(path))) {
        // Keep positions only. The transcript and original edit text stay on disk.
        const links = this.deferred.get(chat)?.links ?? linksFor(chat.messages);
        const updates = links.map(({position, citations, edit}) => ({position, citations,
          edit: edit && {status: edit.status, tracking: edit.tracking, targets: edit.targets}}));
        if (updates.length) state.links.push({id: chat.id, file: entry.file, updates});
      }
      if (chat.draft === undefined || (!this.dirty.chats.has(chat) && !this.saving?.chats.has(chat))) continue;
      const {messages, draft, ...summary} = chat;
      state.drafts.push({summary, draft, current: history.currentByNote[path ?? ''] === chat.id,
        existing: !!entry || messages.length > 0});
    }
    if (!state.drafts.length && !state.links.length) return;
    const name = this.reloadKey;
    const encrypted = this.seal(this.key(), name, JSON.stringify(state));
    window.sessionStorage.setItem(name, encrypted.toString('base64'));
  }
  async restoreAfterReload(history: ChatHistory) {
    const name = this.reloadKey;
    const raw = window.sessionStorage.getItem(name);
    if (!raw) return false;
    window.sessionStorage.removeItem(name);
    const {drafts, links} = JSON.parse(this.decode(this.key(), name, Buffer.from(raw, 'base64')).toString('utf8')) as ReloadState;
    for (const {id, file, updates} of links) {
      const entry = this.entries.get(id);
      if (!entry || entry.file !== file) continue;
      const byPosition = new Map(updates.map(update => [update.position, update]));
      for (const link of entry.links) {
        const update = byPosition.get(link.position);
        if (update) restoreLink(link, update);
      }
    }
    for (const {summary, draft, current, existing} of drafts) {
      let chat = history.chats.find(c => c.id === summary.id);
      if (chat) {
        if (chat.deleted || chat.updated > summary.updated) continue;
        await this.openChat(chat);
      } else {
        if (existing) continue;
        chat = {...summary, messages: []};
        history.chats.push(chat);
      }
      chat.draft = draft;
      chat.updated = summary.updated;
      if (current) history.currentByNote[chat.notePath ?? ''] = chat.id;
      this.changed(chat);
    }
    return true;
  }
  async openChat(chat: Chat) {
    const entry = this.deferred.get(chat);
    if (!entry) return;
    const raw = await readFile(join(this.directory, entry.file));
    const body = JSON.parse(this.decode(this.key(), entry.file, raw).toString('utf8')) as Transcript;
    if (body.id !== chat.id || !Array.isArray(body.messages)) throw new Error('Invalid conversation.');
    if (!this.deferred.has(chat)) return;
    for (const link of entry.links) {
      const message = body.messages[link.position];
      restoreLink(message, link);
      if (message.edit && chat.notePath) message.edit.path = chat.notePath;
    }
    chat.draft = body.draft;
    chat.messages = body.messages;
    this.deferred.delete(chat);
  }
  async save(history: ChatHistory) {
    // Snapshot before the first await. A new edit during I/O belongs to the next save.
    const dirty = this.dirty;
    const writes = new Map<string, string>();
    const entries = new Map<string, Entry>();
    const obsolete = new Set(this.entries.keys());
    for (const chat of history.chats) {
      const previous = this.entries.get(chat.id);
      const {messages, draft, ...summary} = chat;
      let location: Pick<Entry, 'file' | 'bytes'>;
      if (!previous || dirty.chats.has(chat)) {
        if (!this.loaded(chat)) throw new Error('Conversation has not been opened.');
        const json = JSON.stringify({id: chat.id, messages, draft});
        location = {file: randomUUID() + '.enc', bytes: Buffer.byteLength(json) + 28};
        writes.set(location.file, json);
      } else {
        location = {file: previous.file, bytes: previous.bytes};
        obsolete.delete(chat.id);
      }
      const deferred = this.deferred.get(chat);
      entries.set(chat.id, {summary, ...location, preview: deferred?.preview ?? (messages.length ? undefined : draft?.trim().slice(0, 60)),
        links: deferred?.links ?? linksFor(messages)});
    }
    const index = JSON.stringify({entries: [...entries.values()], currentByNote: history.currentByNote});
    const hash = fingerprint(Buffer.from(index));
    this.dirty = pendingChanges();
    this.saving = dirty;
    try {
      if (hash === this.indexHash && !this.cleanup.size) return;
      await this.locked(async check => {
        if (fingerprint(await this.readIndex()) !== this.revision) throw new Error('History changed on disk.');
        const key = this.key(this.revision === null);
        this.keyHash = fingerprint(key) ?? undefined;
        // An interrupted first save must still leave a valid index to recover from.
        if (this.revision === null && writes.size) {
          const empty = this.seal(key, 'index.enc', JSON.stringify({entries: [], currentByNote: {}}));
          await this.publish(empty, check);
        }
        // The encrypted index is the commit point. Never overwrite the last
        // good transcript before the new index has been safely installed.
        for (const [file, json] of writes) {
          this.cleanup.add(file);
          await writeNew(join(this.directory, file), this.seal(key, file, json));
        }
        const archive = this.seal(key, 'index.enc', index);
        await this.publish(archive, check);
        for (const file of writes.keys()) this.cleanup.delete(file);
        for (const id of obsolete) this.cleanup.add(this.entries.get(id)!.file);
        this.entries = entries;
        this.indexHash = hash ?? undefined;
        await this.clean();
      });
    } catch (error) {
      for (const chat of dirty.chats) this.dirty.chats.add(chat);
      for (const path of dirty.paths) this.dirty.paths.add(path);
      throw error;
    } finally {
      this.saving = undefined;
    }
  }
  private async publish(archive: Buffer, check: () => void) {
    const tmp = randomUUID() + '.tmp';
    this.cleanup.add(tmp);
    await writeNew(join(this.directory, tmp), archive);
    if (fingerprint(await this.readIndex()) !== this.revision) throw new Error('History changed on disk.');
    check();
    await rename(join(this.directory, tmp), join(this.directory, 'index.enc'));
    this.cleanup.delete(tmp);
    this.revision = fingerprint(archive);
    this.indexBytes = archive.length;
  }
  async clear() {
    window.sessionStorage.removeItem(this.reloadKey);
    if (!this.app.loadLocalStorage(localKey)) return;
    await this.locked(async check => {
      this.cleanup = new Set(await this.files());
      check();
      await this.clean();
      await remove(join(this.directory, 'index.enc'));
      this.keyHash = undefined;
      this.revision = null;
      this.indexHash = undefined;
      this.indexBytes = 0;
      this.entries.clear();
      this.dirty = pendingChanges();
    });
  }
}
