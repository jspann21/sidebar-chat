import {homedir} from 'node:os';
import {join} from 'node:path';
import {createCipheriv, createDecipheriv, randomBytes} from 'node:crypto';
import {createChatGPT, ChatGPTError} from '../vendor/siwc/src';
import type {ResponsePayload} from './api';

// Electron utility processes receive messages via process.parentPort.
const port = process.parentPort;
if (!port) throw new Error('The account helper requires an Electron utility process.');
function createAccount(id: string, encryptionKey: string) {
  const key = Buffer.from(encryptionKey, 'base64');
  return createChatGPT({
  appName: 'Sidebar Chat', appId: 'sidebar-chat', redirectPort: 0,
  storageDir: join(homedir(), '.config', 'sidebar-chat', id), sendHostId: true,
  openBrowser: url => send({authorize: url}),
  credentialEncryption: {
    id: 'obsidian-keychain-aes256gcm-v1', isAvailable: () => key.length === 32,
    encrypt(text) {
      const iv = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', key, iv);
      const body = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
      return Buffer.concat([iv, cipher.getAuthTag(), body]);
    },
    decrypt(value) {
      const bytes = Buffer.from(value);
      const cipher = createDecipheriv('aes-256-gcm', key, bytes.subarray(0, 12));
      cipher.setAuthTag(bytes.subarray(12, 28));
      return Buffer.concat([cipher.update(bytes.subarray(28)), cipher.final()]).toString('utf8');
    },
  },
  });
}
let account: ReturnType<typeof createAccount>;
const running = new Map<number, AbortController>();
const send = (msg: object) => port.postMessage(JSON.stringify(msg));
port.on('message', ({data}) => { void handleMessage(data); });
async function handleMessage(data: string) {
  const {id, action, payload, installation, encryptionKey} = JSON.parse(data) as {
    id: number; action: string; payload?: ResponsePayload; installation: string; encryptionKey: string;
  };
  if (action === 'init') {
    account = createAccount(installation, encryptionKey);
    account.subscribe(session => send({session}));
    return;
  }
  if (action === 'cancel') { running.get(id)?.abort(); return; }
  const controller = new AbortController();
  running.set(id, controller);
  try {
    let result: unknown;
    switch (action) {
      case 'session': result = await account.getSession(); break;
      case 'login': {
        const current = await account.getSession();
        const pending = current.profileId ? undefined : (await account.listProfiles()).find(p => p.pending);
        result = await account.signIn({signal: controller.signal, profileId: pending?.id, reconsent: true}); break;
      }
      case 'logout': await account.disconnect(); break;
      case 'models': result = await account.listModels({signal: controller.signal}); break;
      case 'respond':
        if (!payload) throw new Error('Missing request');
        result = await account.streamResponse({...payload, signal: controller.signal, onDelta: update => send({id, update})});
        break;
      default: throw new Error('Unknown account action');
    }
    send({id, result});
  } catch (e) {
    send({id, error: e instanceof ChatGPTError ? e.message : 'The ChatGPT account operation could not be completed.'});
  } finally { running.delete(id); }
}
