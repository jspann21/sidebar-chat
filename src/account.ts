import {App, FileSystemAdapter} from 'obsidian';
import {shell} from 'electron';
import {utilityProcess} from '@electron/remote';
import {randomBytes, randomUUID} from 'node:crypto';
import {join} from 'node:path';
import type {SessionState, ChatGPTModel} from '../vendor/siwc/src/types';
import type {ResponseResult, ResponsePayload, ResponseUpdate, StreamUpdate} from './api';
import {catalogLifetime} from './models';

const signedOut: SessionState = {status: 'disconnected', sharing: false};
const localId = 'sidebar-chat-account-installation';
type Helper = ReturnType<typeof utilityProcess.fork>;
interface Answer {
  id: number; session?: SessionState; authorize?: string; result?: unknown; error?: string;
  update?: ResponseUpdate;
}
export class PlanAccount {
  session = signedOut;
  models: ChatGPTModel[] = [];
  private worker?: Helper;
  private login?: AbortController;
  private listeners = new Set<() => void>();
  private sequence = 0;
  private active = new Map<number, (reply: Answer) => void>();
  private modelRequest?: Promise<ChatGPTModel[]>;
  private modelsUntil = 0;
  private browserError?: Error;
  constructor(private app: App, private dir: string) {}
  subscribe(listener: () => void) {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }
  private update(session: SessionState) {
    if (!session.sharing || session.profileId !== this.session.profileId) {
      this.models = []; this.modelRequest = undefined;
    }
    this.session = session;
    for (const listener of this.listeners) listener();
  }
  private async openSignIn(url: string) {
    if (new URL(url).origin !== 'https://auth.openai.com') throw new Error('Unexpected OpenAI sign-in address.');
    await shell.openExternal(url);
  }
  private start() {
    if (this.worker) return this.worker;
    const adapter = this.app.vault.adapter;
    if (!(adapter instanceof FileSystemAdapter)) throw new Error('Sign-in requires Obsidian Desktop.');
    let id = this.app.loadLocalStorage(localId) as string | null;
    if (!id) {
      id = randomUUID();
      this.app.secretStorage.setSecret('cg-account-' + id, randomBytes(32).toString('base64'));
      this.app.saveLocalStorage(localId, id);
    }
    if (!/^[a-f0-9-]{36}$/.test(id)) throw new Error('Invalid local ChatGPT installation ID.');
    const encryptionKey = this.app.secretStorage.getSecret('cg-account-' + id);
    if (!encryptionKey) throw new Error('Unlock or restore the Obsidian keychain entry for this ChatGPT connection.');
    const worker = utilityProcess.fork(join(adapter.getBasePath(), this.dir, 'main.js'), [], {
      stdio: 'ignore', execArgv: [], serviceName: 'Sidebar Chat account',
    });
    this.worker = worker;
    worker.on('message', raw => {
      if (this.worker !== worker) return;
      const msg = JSON.parse(raw) as Answer;
      if (msg.authorize) {
        if (this.login && !this.login.signal.aborted) void this.openSignIn(msg.authorize).catch(() => {
          this.browserError = new Error('Could not open your default browser for ChatGPT sign-in.');
          this.cancelLogin();
        });
      } else if (msg.session) this.update(msg.session);
      else this.active.get(msg.id)?.(msg);
    });
    const stopped = () => {
      if (this.worker !== worker) return;
      this.worker = undefined;
      for (const [id, done] of this.active) done({id, error: 'The sign-in helper stopped. Reopen the connection and try again.'});
      this.update(signedOut);
    };
    worker.once('exit', stopped);
    worker.postMessage(JSON.stringify({action: 'init', installation: id, encryptionKey}));
    return worker;
  }
  private async call<T>(action: string, signal?: AbortSignal, payload?: ResponsePayload, delta?: StreamUpdate): Promise<T> {
    signal?.throwIfAborted();
    const worker = this.start();
    const id = ++this.sequence;
    return new Promise<T>((resolve, reject) => {
      const cancel = () => {
        fail(new Error('Request cancelled.'));
        try { worker.postMessage(JSON.stringify({id, action: 'cancel'})); }
        catch { /* The worker may already have exited. */ }
      };
      const cleanup = () => {
        this.active.delete(id); signal?.removeEventListener('abort', cancel);
      };
      const fail = (error: Error) => { cleanup(); reject(error); };
      signal?.addEventListener('abort', cancel, {once: true});
      this.active.set(id, msg => {
        if (msg.update) { delta?.(msg.update); return; }
        cleanup(); if (msg.error) reject(new Error(msg.error)); else resolve(msg.result as T);
      });
      try { worker.postMessage(JSON.stringify({id, action, payload})); }
      catch { fail(new Error('Cannot reach the sign-in helper.')); }
    });
  }
  async restore() {
    if (this.app.loadLocalStorage(localId)) this.update(await this.call<SessionState>('session'));
  }
  async signIn() {
    if (this.login) return;
    const controller = new AbortController(); this.login = controller; this.browserError = undefined;
    try { this.update(await this.call<SessionState>('login', controller.signal)); }
    catch (error) { throw this.browserError ?? error; }
    finally { this.login = undefined; }
  }
  cancelLogin() { this.login?.abort(); }
  async logout() { await this.call<void>('logout'); this.update(signedOut); }
  async catalog(refresh = false) {
    if (!this.session.sharing) throw new Error('Continue with ChatGPT and allow plan usage to load models.');
    if (!refresh && this.models.length && Date.now() < this.modelsUntil) return this.models;
    if (!this.modelRequest) {
      const profile = this.session.profileId;
      const request = this.call<ChatGPTModel[]>('models').then(catalog => {
        if (!this.session.sharing || this.session.profileId !== profile) throw new Error('The selected ChatGPT account changed.');
        const models = catalog.filter(m => !/^(?:gpt-)?auto$/i.test(m.slug) && !/^auto$/i.test(m.displayName));
        if (!models.length) throw new Error('No models are available to this ChatGPT account.');
        this.modelsUntil = Date.now() + catalogLifetime;
        return this.models = models;
      }).finally(() => { if (this.modelRequest === request) this.modelRequest = undefined; });
      this.modelRequest = request;
    }
    return this.modelRequest;
  }
  respond(payload: ResponsePayload, signal: AbortSignal, onDelta: StreamUpdate) {
    return this.call<ResponseResult>('respond', signal, payload, onDelta);
  }
  close() {
    this.cancelLogin();
    for (const [id, done] of this.active) done({id, error: 'Plugin closed.'});
    this.listeners.clear(); this.worker?.kill(); this.worker = undefined;
  }
}
