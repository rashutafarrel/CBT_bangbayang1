import type { StudentAnswerEntry, StudentAnswerMap } from '../types/cbt';

export const LOCAL_CACHE_PREFIX = 'madrasah_cbt_session_';
const IDB_DB_NAME = 'cbt_smart_school_autosave_v1';
const IDB_STORE_NAME = 'session_snapshots';
const IDB_VERSION = 1;

export interface LocalSessionSnapshot {
  session_id: string;
  answers: StudentAnswerMap;
  pendingSyncIds: string[];
  revisionCounter: number;
  savedAt: number;
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

function getDefaultStorage(): StorageLike | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

export function getEntryRevision(entry?: StudentAnswerEntry | null): number {
  const rev = entry?.client_revision;
  return typeof rev === 'number' && Number.isFinite(rev) && rev >= 0 ? Math.floor(rev) : 0;
}

export function computeMaxRevision(answers: StudentAnswerMap): number {
  let maxRev = 0;
  for (const entry of Object.values(answers)) {
    const rev = getEntryRevision(entry);
    if (rev > maxRev) maxRev = rev;
  }
  return maxRev;
}

/**
 * Deterministic winner selection between two snapshots of the same question:
 * 1. Higher client_revision always wins.
 * 2. Tie-breaker: newer ISO updated_at timestamp wins.
 */
export function isCandidateNewer(
  candidate: StudentAnswerEntry,
  baseline?: StudentAnswerEntry | null
): boolean {
  if (!baseline) return true;
  const candRev = getEntryRevision(candidate);
  const baseRev = getEntryRevision(baseline);
  if (candRev !== baseRev) return candRev > baseRev;
  return (candidate.updated_at || '') > (baseline.updated_at || '');
}

export function readLocalStorageSnapshot(
  sessionId: string,
  storage: StorageLike | null = getDefaultStorage()
): LocalSessionSnapshot | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(`${LOCAL_CACHE_PREFIX}${sessionId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<LocalSessionSnapshot>;
    const answers =
      parsed && typeof parsed.answers === 'object' && parsed.answers !== null
        ? (parsed.answers as StudentAnswerMap)
        : {};
    const pendingSyncIds = Array.isArray(parsed?.pendingSyncIds)
      ? parsed.pendingSyncIds.filter((id): id is string => typeof id === 'string' && id.length > 0)
      : [];
    const computedMax = computeMaxRevision(answers);
    const revisionCounter =
      typeof parsed?.revisionCounter === 'number' && Number.isFinite(parsed.revisionCounter)
        ? Math.max(Math.floor(parsed.revisionCounter), computedMax)
        : computedMax;
    const savedAt =
      typeof parsed?.savedAt === 'number' && Number.isFinite(parsed.savedAt)
        ? parsed.savedAt
        : Date.now();
    return {
      session_id: sessionId,
      answers,
      pendingSyncIds,
      revisionCounter,
      savedAt,
    };
  } catch {
    return null;
  }
}

export function writeLocalStorageSnapshot(
  sessionId: string,
  answers: StudentAnswerMap,
  pendingSyncIds: string[],
  revisionCounter?: number,
  storage: StorageLike | null = getDefaultStorage()
): LocalSessionSnapshot {
  const snapshot: LocalSessionSnapshot = {
    session_id: sessionId,
    answers,
    pendingSyncIds: Array.from(new Set(pendingSyncIds)),
    revisionCounter: Math.max(revisionCounter ?? 0, computeMaxRevision(answers)),
    savedAt: Date.now(),
  };
  if (storage) {
    try {
      storage.setItem(`${LOCAL_CACHE_PREFIX}${sessionId}`, JSON.stringify(snapshot));
    } catch {
      // Ignore storage quota / private mode errors; IndexedDB mirror still runs
    }
  }
  return snapshot;
}

export function removeLocalStorageSnapshot(
  sessionId: string,
  storage: StorageLike | null = getDefaultStorage()
): void {
  if (!storage) return;
  try {
    storage.removeItem(`${LOCAL_CACHE_PREFIX}${sessionId}`);
  } catch {
    // Ignore
  }
}

function openAutosaveIdb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const request = indexedDB.open(IDB_DB_NAME, IDB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(IDB_STORE_NAME)) {
          db.createObjectStore(IDB_STORE_NAME, { keyPath: 'session_id' });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
      request.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function readIndexedDbSnapshot(
  sessionId: string
): Promise<LocalSessionSnapshot | null> {
  const db = await openAutosaveIdb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE_NAME, 'readonly');
      const store = tx.objectStore(IDB_STORE_NAME);
      const req = store.get(sessionId);
      req.onsuccess = () => {
        db.close();
        const result = req.result as LocalSessionSnapshot | undefined;
        resolve(result && typeof result.answers === 'object' ? result : null);
      };
      req.onerror = () => {
        db.close();
        resolve(null);
      };
    } catch {
      db.close();
      resolve(null);
    }
  });
}

export async function writeIndexedDbSnapshot(snapshot: LocalSessionSnapshot): Promise<boolean> {
  const db = await openAutosaveIdb();
  if (!db) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE_NAME, 'readwrite');
      tx.objectStore(IDB_STORE_NAME).put(snapshot);
      tx.oncomplete = () => {
        db.close();
        resolve(true);
      };
      tx.onerror = () => {
        db.close();
        resolve(false);
      };
    } catch {
      db.close();
      resolve(false);
    }
  });
}

export async function removeIndexedDbSnapshot(sessionId: string): Promise<void> {
  const db = await openAutosaveIdb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE_NAME, 'readwrite');
      tx.objectStore(IDB_STORE_NAME).delete(sessionId);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    } catch {
      db.close();
      resolve();
    }
  });
}

/**
 * Merges server answers with localStorage + optional IndexedDB snapshots.
 * Returns the merged answer map, any question IDs that still need syncing to server,
 * and the highest monotonic client_revision across all sources.
 */
export function mergeSessionSnapshots(
  serverAnswers: StudentAnswerMap,
  localSnapshot: LocalSessionSnapshot | null,
  idbSnapshot: LocalSessionSnapshot | null = null
): {
  answers: StudentAnswerMap;
  dirtyRevisions: Map<string, number>;
  revisionCounter: number;
} {
  const merged: StudentAnswerMap = {};
  for (const [qId, entry] of Object.entries(serverAnswers || {})) {
    merged[qId] = {
      selected_option: entry.selected_option,
      answer_text: typeof entry.answer_text === 'string' ? entry.answer_text : '',
      is_doubtful: Boolean(entry.is_doubtful),
      updated_at: entry.updated_at || '',
      client_revision: getEntryRevision(entry),
    };
  }

  const dirtyRevisions = new Map<string, number>();

  const applyLocalSource = (snapshot: LocalSessionSnapshot | null) => {
    if (!snapshot) return;
    const pendingSet = new Set(snapshot.pendingSyncIds);
    for (const [qId, localEntry] of Object.entries(snapshot.answers || {})) {
      const current = merged[qId];
      const serverEntry = serverAnswers?.[qId];
      if (isCandidateNewer(localEntry, current)) {
        merged[qId] = {
          selected_option: localEntry.selected_option,
          answer_text: typeof localEntry.answer_text === 'string' ? localEntry.answer_text : '',
          is_doubtful: Boolean(localEntry.is_doubtful),
          updated_at: localEntry.updated_at || new Date().toISOString(),
          client_revision: getEntryRevision(localEntry),
        };
      }
      const winner = merged[qId];
      const differsFromServer =
        !serverEntry ||
        winner.selected_option !== serverEntry.selected_option ||
        (winner.answer_text || '') !== (serverEntry.answer_text || '') ||
        Boolean(winner.is_doubtful) !== Boolean(serverEntry.is_doubtful) ||
        getEntryRevision(winner) > getEntryRevision(serverEntry);

      if (differsFromServer || (pendingSet.has(qId) && isCandidateNewer(winner, serverEntry))) {
        dirtyRevisions.set(qId, getEntryRevision(winner));
      }
    }
  };

  applyLocalSource(localSnapshot);
  applyLocalSource(idbSnapshot);

  const revisionCounter = Math.max(
    computeMaxRevision(merged),
    localSnapshot?.revisionCounter ?? 0,
    idbSnapshot?.revisionCounter ?? 0
  );

  return { answers: merged, dirtyRevisions, revisionCounter };
}

export async function clearAllSessionPersistence(
  sessionId: string,
  storage: StorageLike | null = getDefaultStorage()
): Promise<void> {
  removeLocalStorageSnapshot(sessionId, storage);
  await removeIndexedDbSnapshot(sessionId);
}
