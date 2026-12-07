import { privateToken } from "./polls";

const DATABASE = "quick-poll";
const STORE = "proofs";
const STORAGE_DEADLINE_MS = 1500;
const privateTokenPattern = /^[0-9a-f]{64}$/;

function openProofs(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE, 1);
    let abandoned = false;
    const timer = window.setTimeout(() => abandon(), STORAGE_DEADLINE_MS);
    function abandon() {
      abandoned = true;
      window.clearTimeout(timer);
      reject(new Error("Browser storage unavailable"));
    }
    request.onblocked = abandon;
    request.onerror = abandon;
    request.onupgradeneeded = () => {
      if (abandoned) request.transaction?.abort();
      else request.result.createObjectStore(STORE);
    };
    request.onsuccess = () => {
      window.clearTimeout(timer);
      const database = request.result;
      if (abandoned) database.close();
      else resolve(database);
    };
  });
}

function transact<Result>(
  database: IDBDatabase,
  mode: IDBTransactionMode,
  action: (store: IDBObjectStore) => IDBRequest<Result>,
): Promise<Result> {
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(STORE, mode);
    const request = action(transaction.objectStore(STORE));
    const timer = window.setTimeout(() => {
      reject(new Error("Browser storage timed out"));
      try {
        transaction.abort();
      } catch {
        // The transaction may have completed before its callback was delivered.
      }
    }, STORAGE_DEADLINE_MS);
    transaction.onabort = () => {
      window.clearTimeout(timer);
      reject(transaction.error);
    };
    transaction.oncomplete = () => {
      window.clearTimeout(timer);
      resolve(request.result);
    };
  });
}

async function verifiedWrite(key: string, proof: string, probe = false): Promise<boolean> {
  try {
    const database = await openProofs();
    try {
      await transact(database, "readwrite", (store) => store.put(proof, key));
      const saved = await transact(database, "readonly", (store) => store.get(key));
      if (probe) await transact(database, "readwrite", (store) => store.delete(key));
      return saved === proof;
    } finally {
      database.close();
    }
  } catch {
    return false;
  }
}

export function canSaveProof(): Promise<boolean> {
  return verifiedWrite("probe:" + crypto.randomUUID(), "storage test", true);
}

export function saveCreatorProof(shareId: string, proof: string): Promise<boolean> {
  return verifiedWrite("creator:" + shareId, proof);
}

// An unreadable store is undefined. A successful read without valid proof is null.
export async function loadCreatorProof(pollId: string): Promise<string | null | undefined> {
  try {
    const database = await openProofs();
    try {
      const proof = await transact(database, "readonly", (store) => store.get("creator:" + pollId));
      return typeof proof === "string" && privateTokenPattern.test(proof) ? proof : null;
    } finally {
      database.close();
    }
  } catch {
    return undefined;
  }
}

export async function loadVotingMarker(pollId: string): Promise<string | null> {
  const key = "vote:" + pollId;
  try {
    const database = await openProofs();
    try {
      const candidate = privateToken();
      const existing = await transact(database, "readwrite", (store) => {
        const lookup = store.get(key);
        lookup.onsuccess = () => {
          // Queue the write in this transaction, before another tab can read the store.
          if (lookup.result === undefined) store.add(candidate, key);
        };
        return lookup;
      });
      const saved = await transact(database, "readonly", (store) => store.get(key));
      const expected = existing === undefined ? candidate : existing;
      return typeof saved === "string" && saved === expected && privateTokenPattern.test(saved)
        ? saved : null;
    } finally {
      database.close();
    }
  } catch {
    return null;
  }
}
