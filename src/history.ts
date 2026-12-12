import {createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID} from 'node:crypto';
import {open, readFile, readdir, rename, unlink} from 'node:fs/promises';
import {basename, dirname, join} from 'node:path';
import type {Saved} from './state';

export type ChatHistory = Pick<Saved, 'chats' | 'currentByNote'>;
export const emptyHistory = (): ChatHistory => ({chats: [], currentByNote: {}});
export class HistoryKeyUnavailable extends Error {}
const magic = Buffer.from('CGH!');
const name = (id: Buffer) => 'cg-history-' + id.toString('hex');
type Keychain = {getSecret(id: string): string | null; setSecret(id: string, value: string): void};

function isMissing(e: unknown) { return (e as NodeJS.ErrnoException)?.code === 'ENOENT'; }
function fingerprint(raw: Buffer | undefined) { return raw ? createHash('sha256').update(raw).digest('hex') : null; }

export class HistoryFile {
  // undefined before the first load; null after observing an absent archive.
  private revision?: string | null;
  constructor(private file: string, private keys: Keychain, private flushKeychain: () => void) {}
  private async read() {
    try { return await readFile(this.file); }
    catch (e) { if (!isMissing(e)) throw e; return undefined; }
  }
  private key(id: Buffer) {
    const value = this.keys.getSecret(name(id));
    if (!value || !/^[a-f0-9]{64}$/.test(value)) throw new HistoryKeyUnavailable('Chat history key is unavailable.');
    return Buffer.from(value, 'hex');
  }
  private header(raw: Buffer) {
    if (raw.length < 48 || !raw.subarray(0, 4).equals(magic)) throw new Error('Unrecognized chat history file.');
    return raw.subarray(0, 20);
  }
  private decode(raw: Buffer): ChatHistory {
    const header = this.header(raw);
    const decipher = createDecipheriv('aes-256-gcm', this.key(header.subarray(4)), raw.subarray(20, 32));
    decipher.setAAD(header);
    decipher.setAuthTag(raw.subarray(32, 48));
    const value = JSON.parse(Buffer.concat([decipher.update(raw.subarray(48)), decipher.final()]).toString('utf8')) as ChatHistory;
    if (!Array.isArray(value.chats) || !value.currentByNote || typeof value.currentByNote !== 'object')
      throw new Error('Invalid chat history.');
    return value;
  }
  async load() {
    const raw = await this.read();
    const history = raw ? this.decode(raw) : undefined;
    this.revision = fingerprint(raw);
    return history;
  }
  async save(history: ChatHistory) {
    const old = await this.read();
    const revision = fingerprint(old);
    // If another copy appeared or changed since load, do not overwrite it with stale in-memory history.
    if (this.revision !== undefined && this.revision !== revision) throw new Error('Chat history changed on disk.');
    if (this.revision === undefined && old) this.decode(old);
    if (!old && !history.chats.length) return;
    const id = old ? this.header(old).subarray(4) : randomBytes(16);
    if (!old) {
      this.keys.setSecret(name(id), randomBytes(32).toString('hex'));
      // Persist the desktop keychain entry before saving the archive that uses it.
      this.flushKeychain();
    }
    const header = Buffer.concat([magic, id]);
    const nonce = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.key(id), nonce);
    cipher.setAAD(header);
    const encrypted = Buffer.concat([cipher.update(JSON.stringify(history), 'utf8'), cipher.final()]);
    const archive = Buffer.concat([header, nonce, cipher.getAuthTag(), encrypted]);
    const tmp = this.file + '.' + randomUUID() + '.tmp';
    try {
      const file = await open(tmp, 'wx', 0o600);
      try { await file.writeFile(archive); await file.sync(); }
      finally { await file.close(); }
      if (fingerprint(await this.read()) !== revision) throw new Error('Chat history changed on disk.');
      await rename(tmp, this.file);
      this.revision = fingerprint(archive);
    } finally {
      await unlink(tmp).catch(e => { if (!isMissing(e)) throw e; });
    }
  }
  async clear() {
    try { await unlink(this.file); } catch (e) { if (!isMissing(e)) throw e; }
    this.revision = null;
    // An interrupted write can leave an encrypted temporary archive. Clear those copies too.
    const dir = dirname(this.file);
    const prefix = basename(this.file) + '.';
    for (const entry of await readdir(dir, {withFileTypes: true})) {
      if (!entry.isFile() || !entry.name.startsWith(prefix) ||
          !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\.tmp$/.test(entry.name.slice(prefix.length))) continue;
      try { await unlink(join(dir, entry.name)); } catch (e) { if (!isMissing(e)) throw e; }
    }
  }
}
