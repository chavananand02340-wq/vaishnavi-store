/**
 * Tiny IndexedDB key-value store for the billing computer (no library).
 * Holds the item catalogue (~28,000 items, too big for localStorage) and bills
 * waiting to be sent while the internet is down. Every call fails soft: if the
 * browser blocks storage, billing still works online.
 */

const DB_NAME = "vs-pos";
const STORE = "kv";
let opening: Promise<IDBDatabase | null> | null = null;

function open(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === "undefined") return Promise.resolve(null);
  opening ??= new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(STORE);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return opening;
}

function run<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest): Promise<T | undefined> {
  return open().then(
    (db) =>
      new Promise<T | undefined>((resolve) => {
        if (!db) return resolve(undefined);
        try {
          const req = fn(db.transaction(STORE, mode).objectStore(STORE));
          req.onsuccess = () => resolve(req.result as T);
          req.onerror = () => resolve(undefined);
        } catch {
          resolve(undefined);
        }
      }),
  );
}

export const idbGet = <T>(key: string) => run<T>("readonly", (s) => s.get(key));
export const idbSet = (key: string, value: unknown) => run<IDBValidKey>("readwrite", (s) => s.put(value, key)).then((r) => r !== undefined);
export const idbDel = (key: string) => run<undefined>("readwrite", (s) => s.delete(key)).then(() => undefined);
