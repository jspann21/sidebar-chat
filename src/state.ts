export function modelLabel(id: string, displayName?: string) {
  if (!id) return 'Choose model';
  // Some catalogs return the capitalized slug in place of a readable name.
  const familySuffix = /-(luna|terra|sol|astra)(?=$|-\d{4}-\d{2}-\d{2}$)/;
  if (displayName && (displayName.toLowerCase() !== id || !familySuffix.test(id))) return displayName;
  return id.replace(/^gpt-/, 'GPT-').replace(familySuffix, (_, family: string) =>
    ' ' + family[0].toUpperCase() + family.slice(1));
}
export const efforts = {
  none: ['Instant', 'Fast replies for straightforward requests', 0],
  minimal: ['Minimal', 'A small amount of reasoning', 0.125],
  low: ['Low', 'Quick reasoning for simpler tasks', 0.25],
  medium: ['Medium', 'Balance of speed and reasoning', 0.4],
  high: ['High', 'More reasoning for challenging tasks', 0.65],
  xhigh: ['Extra High', 'Extended reasoning for complex analysis', 0.85],
  max: ['Max', 'Most reasoning available for this model', 1],
} as const;
export type Effort = keyof typeof efforts;
export function supportedEfforts(id: string | undefined, advertised?: string[]): Effort[] {
  const levels = Object.keys(efforts) as Effort[];
  if (advertised) return levels.filter(level => advertised.includes(level));
  if (!id) return [];
  if (/^gpt-6(?:\.\d+)*-(?:astra|sol|terra|luna)(?:-\d{4}-\d{2}-\d{2})?$/.test(id)) return ['low', 'medium', 'high', 'xhigh', 'max'];
  if (/^gpt-5\.6(?:-(?:astra|sol|terra|luna))?(?:-\d{4}-\d{2}-\d{2})?$/.test(id)) return ['none', 'low', 'medium', 'high', 'xhigh', 'max'];
  if (/^gpt-5\.[45](?:-(?:mini|nano))?(?:-\d{4}-\d{2}-\d{2})?$/.test(id)) return ['none', 'low', 'medium', 'high', 'xhigh'];
  if (/^gpt-5\.[456]-(?:astra|sol|terra|luna|mini|nano)(?:-\d{4}-\d{2}-\d{2})?$/.test(id)) return ['medium', 'high', 'xhigh'];
  if (/^(?:gpt-5(?:\.1)?(?:-mini|-nano)?|o3|o4-mini)(?:-\d{4}-\d{2}-\d{2})?$/.test(id)) return ['medium', 'high'];
  return [];
}
export const appearanceLabels = {Obsidian: 'Obsidian', Light: 'Light', Dark: 'Dark'} as const;
export type Appearance = keyof typeof appearanceLabels;
export const connectionLabels = {plan: 'ChatGPT with optional API features', 'plan-only': 'ChatGPT login only', api: 'API key only'};
export type Connection = keyof typeof connectionLabels;
export interface Settings {
  saveHistory: boolean;
  starterSuggestions: boolean; followupSuggestions: boolean;
  planStarterModel: string; apiStarterModel: string;
  connection: Connection; planModel: string;
  secret: string; model: string; effort: keyof typeof efforts;
  appearance: Appearance; zoom: number;
  auto: boolean; instructions: string;
  skills: {name: string; description?: string; instructions: string}[];
  webSearchByDefault: boolean;
}
export const defaults: Settings = {
  starterSuggestions: false, followupSuggestions: false, planStarterModel: '', apiStarterModel: '',
  saveHistory: false, connection: 'plan', planModel: '',
  secret: '', model: '', effort: 'xhigh', appearance: 'Obsidian', zoom: 100,
  auto: true, instructions: '', webSearchByDefault: false, skills: [],
};
export interface NoteSnapshot {
  path: string; text: string; start: number; end: number; selected: boolean; editable: boolean;
}
export interface Edit {
  path: string; hash: string; start: number; before: string; after: string; label?: string;
  status: 'pending' | 'applied' | 'dismissed' | 'undone';
  tracking?: {hash: string; ranges: {from: number; to: number}[]};
  targets?: PassageTarget[];
  passages?: {beforeStart: number; beforeLength: number; afterStart: number; afterLength: number; label?: string}[];
}
export interface PassageTarget {hash: string; from: number; to: number; typingEnd?: boolean}
export interface PassageCitation {label: string; target: PassageTarget}
export interface WebCitation {url: string; title?: string; end?: number}
export interface Message {
  thinkingSummary?: string;
  thinkingSeconds?: number;
  searchedWeb?: true;
  webCitations?: WebCitation[];
  role: 'user' | 'assistant'; text: string; context?: string[]; edit?: Edit;
  citations?: PassageCitation[];
}
export interface Chat {
  id: string; title: string; messages: Message[]; updated: number; skills?: string[];
  planModel?: string; model?: string;
  webSearch?: boolean;
  notePath: string | null; deleted?: boolean; draft?: string;
  allowEdits?: true;
}
export function automaticEdits(settings: Settings, chat: Chat) {
  return settings.auto || chat.allowEdits === true;
}
export function webSearchEnabled(settings: Settings, chat: Chat) {
  return chat.webSearch ?? settings.webSearchByDefault;
}
export interface Saved { settings: Settings; chats: Chat[]; currentByNote: Record<string, string> }
export function newChat(notePath: string | null): Chat {
  return {id: crypto.randomUUID(), title: 'New chat', messages: [], updated: Date.now(), notePath};
}
