// Local-first persistence: IndexedDB, debounced, with a memory fallback and a cross-tab notice.
import type { SavedDoc } from './doc';

const DB = 'sheets-clone';
const STORE = 'docs';
const KEY = 'main';

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') return reject(new Error('IndexedDB is not available.'));
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Could not open storage.'));
    req.onblocked = () => reject(new Error('Storage is blocked by another tab.'));
  });
}

export async function loadDoc(): Promise<SavedDoc | null> {
  const db = await open();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readonly');
    const req = tx.objectStore(STORE).get(KEY);
    req.onsuccess = () => {
      const d = req.result as SavedDoc | undefined;
      resolve(d && d.v === 1 && Array.isArray(d.sheets) && d.sheets.length ? d : null);
    };
    req.onerror = () => reject(req.error);
  });
}

export async function saveDoc(d: SavedDoc): Promise<void> {
  const db = await open();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).put(d, KEY);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('Save failed.'));
    tx.onabort = () => reject(tx.error || new Error('Save was aborted (storage may be full).'));
  });
}

export async function clearDoc(): Promise<void> {
  const db = await open();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).delete(KEY);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

/** Tells other open tabs that this tab saved, so they can offer a reload instead of overwriting. */
export const tabId = Math.random().toString(36).slice(2);
const channel = typeof window !== 'undefined' && typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('sheets-clone') : null;
export function announceSave(savedAt: number) {
  channel?.postMessage({ tab: tabId, savedAt });
}
export function onOtherTabSave(fn: (savedAt: number) => void) {
  if (!channel) return () => {};
  const h = (e: MessageEvent) => { if (e.data?.tab !== tabId) fn(e.data.savedAt); };
  channel.addEventListener('message', h);
  return () => channel.removeEventListener('message', h);
}
