const DATABASE = "quick-poll";
const STORE = "proofs";
const STORAGE_DEADLINE_MS = 1500;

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
