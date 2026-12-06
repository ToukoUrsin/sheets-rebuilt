// Decks live in this browser's IndexedDB, one record per deck. The original dossier is
// built into the app and never stored; the first edit makes a copy with its own id.
import type { Deck } from './model';

const DB = 'slides-rebuilt', STORE = 'decks';
export interface DeckRecord { id: string; deck: Deck; savedAt: number; from?: string }

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') return reject(new Error('This browser has no IndexedDB, so changes cannot be saved.'));
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: 'id' });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Could not open storage.'));
    req.onblocked = () => reject(new Error('Storage is blocked by another tab.'));
  });
}
let dbP: Promise<IDBDatabase> | null = null;
const db = () => (dbP ??= open().catch((e) => { dbP = null; throw e; }));

function run<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T> | void): Promise<T> {
  return db().then((d) => new Promise<T>((resolve, reject) => {
    const tx = d.transaction(STORE, mode);
    const req = fn(tx.objectStore(STORE));
    tx.oncomplete = () => resolve(req ? req.result : (undefined as T));
    tx.onerror = () => reject(tx.error || new Error('Storage failed.'));
    tx.onabort = () => reject(tx.error || new Error('Saving was aborted (storage may be full).'));
  }));
}

export const getDeck = (id: string) => run<DeckRecord | undefined>('readonly', (s) => s.get(id));
export const putDeck = (r: DeckRecord) => run<IDBValidKey>('readwrite', (s) => s.put(r)).then(() => undefined);
export const deleteDeck = (id: string) => run<undefined>('readwrite', (s) => s.delete(id) as IDBRequest<undefined>);
export const listDecks = () => run<DeckRecord[]>('readonly', (s) => s.getAll()).then((a) => a.sort((x, y) => y.savedAt - x.savedAt));

export const tabId = Math.random().toString(36).slice(2);
const ch = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('slides-rebuilt') : null;
export const announce = (id: string, savedAt: number) => ch?.postMessage({ tab: tabId, id, savedAt });
export function onOtherTab(fn: (id: string, savedAt: number) => void) {
  if (!ch) return () => {};
  const h = (e: MessageEvent) => { if (e.data?.tab !== tabId) fn(e.data.id, e.data.savedAt); };
  ch.addEventListener('message', h);
  return () => ch.removeEventListener('message', h);
}
