import {
  clearAllSessionPersistence,
  getEntryRevision,
  mergeSessionSnapshots,
  readIndexedDbSnapshot,
  readLocalStorageSnapshot,
  writeIndexedDbSnapshot,
  writeLocalStorageSnapshot,
  type StorageLike,
} from './autosave-store';
import type { AutosaveSyncStatus, OptionKey, StudentAnswerMap } from '../types/cbt';

export const DEFAULT_AUTOSAVE_INTERVAL_MS = 30_000;
export const DEFAULT_MAX_BACKOFF_MS = 30_000;
export const DEFAULT_BASE_BACKOFF_MS = 2_000;
export const DEFAULT_JITTER_WINDOW_MS = 5_000;

export interface SyncAnswerPayload {
  question_id: string;
  selected_option: OptionKey | null;
  answer_text?: string;
  is_doubtful: boolean;
  client_revision: number;
}

export interface SyncBatchTransportResponse {
  ok?: boolean;
  synced?: number;
  skipped_stale?: number;
  remaining_seconds?: number;
  server_time?: string;
}

export type SyncBatchTransport = (payload: {
  session_id: string;
  remaining_seconds: number;
  answers: SyncAnswerPayload[];
}) => Promise<SyncBatchTransportResponse | void>;

export interface AutosaveEngineSnapshot {
  status: AutosaveSyncStatus;
  pendingCount: number;
  lastSavedAt: string | null;
  retryAttempt: number;
  nextRetryInMs: number | null;
  errorMessage: string | null;
}

export interface AutosaveEngineOptions {
  sessionId: string;
  initialServerAnswers: StudentAnswerMap;
  transport: SyncBatchTransport;
  getRemainingSeconds: () => number;
  intervalMs?: number;
  baseBackoffMs?: number;
  maxBackoffMs?: number;
  jitterWindowMs?: number;
  storage?: StorageLike | null;
  enableIndexedDb?: boolean;
  isOnline?: () => boolean;
  random?: () => number;
  onStateChange?: (state: AutosaveEngineSnapshot) => void;
  onAnswersHydrated?: (answers: StudentAnswerMap) => void;
  onServerRemainingSeconds?: (remainingSeconds: number) => void;
  onTimeUp?: () => void;
}

export function computeExponentialBackoffMs(
  attempt: number,
  baseMs = DEFAULT_BASE_BACKOFF_MS,
  maxMs = DEFAULT_MAX_BACKOFF_MS,
  randomFn: () => number = Math.random
): number {
  const safeAttempt = Math.max(1, Math.floor(attempt));
  const raw = Math.min(maxMs, baseMs * Math.pow(2, safeAttempt - 1));
  // Add 0–25% jitter to prevent synchronized retry storms across 120+ clients
  const jitter = Math.floor(raw * 0.25 * Math.min(Math.max(randomFn(), 0), 1));
  return Math.min(maxMs + Math.floor(maxMs * 0.25), raw + jitter);
}

export class AutosaveEngine {
  private readonly sessionId: string;
  private readonly transport: SyncBatchTransport;
  private readonly getRemainingSeconds: () => number;
  private readonly intervalMs: number;
  private readonly baseBackoffMs: number;
  private readonly maxBackoffMs: number;
  private readonly jitterWindowMs: number;
  private readonly storage: StorageLike | null | undefined;
  private readonly enableIndexedDb: boolean;
  private readonly isOnlineFn: () => boolean;
  private readonly randomFn: () => number;
  private readonly onStateChange?: (state: AutosaveEngineSnapshot) => void;
  private readonly onAnswersHydrated?: (answers: StudentAnswerMap) => void;
  private readonly onServerRemainingSeconds?: (remainingSeconds: number) => void;
  private readonly onTimeUp?: () => void;

  private answers: StudentAnswerMap;
  private dirtyRevisions: Map<string, number>;
  private revisionCounter: number;

  private status: AutosaveSyncStatus = 'saved';
  private lastSavedAt: string | null = null;
  private retryAttempt = 0;
  private nextRetryInMs: number | null = null;
  private errorMessage: string | null = null;

  private inFlightPromise: Promise<boolean> | null = null;
  private periodicTimer: ReturnType<typeof setTimeout> | null = null;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private started = false;
  private disposed = false;
  private lockedForSubmit = false;

  constructor(options: AutosaveEngineOptions) {
    this.sessionId = options.sessionId;
    this.transport = options.transport;
    this.getRemainingSeconds = options.getRemainingSeconds;
    this.intervalMs = options.intervalMs ?? DEFAULT_AUTOSAVE_INTERVAL_MS;
    this.baseBackoffMs = options.baseBackoffMs ?? DEFAULT_BASE_BACKOFF_MS;
    this.maxBackoffMs = options.maxBackoffMs ?? DEFAULT_MAX_BACKOFF_MS;
    this.jitterWindowMs = options.jitterWindowMs ?? DEFAULT_JITTER_WINDOW_MS;
    this.storage = options.storage;
    this.enableIndexedDb = options.enableIndexedDb ?? true;
    this.isOnlineFn =
      options.isOnline ??
      (() =>
        typeof navigator !== 'undefined' && typeof navigator.onLine === 'boolean'
          ? navigator.onLine
          : true);
    this.randomFn = options.random ?? Math.random;
    this.onStateChange = options.onStateChange;
    this.onAnswersHydrated = options.onAnswersHydrated;
    this.onServerRemainingSeconds = options.onServerRemainingSeconds;
    this.onTimeUp = options.onTimeUp;

    const localSnapshot = readLocalStorageSnapshot(this.sessionId, this.storage);
    const merged = mergeSessionSnapshots(options.initialServerAnswers, localSnapshot, null);
    this.answers = merged.answers;
    this.dirtyRevisions = merged.dirtyRevisions;
    this.revisionCounter = merged.revisionCounter;

    if (!this.isOnlineFn()) {
      this.status = 'offline';
    } else if (this.dirtyRevisions.size > 0) {
      this.status = 'pending';
    } else {
      this.status = 'saved';
    }
  }

  public getAnswers(): StudentAnswerMap {
    return { ...this.answers };
  }

  public getSnapshot(): AutosaveEngineSnapshot {
    return {
      status: this.status,
      pendingCount: this.dirtyRevisions.size,
      lastSavedAt: this.lastSavedAt,
      retryAttempt: this.retryAttempt,
      nextRetryInMs: this.nextRetryInMs,
      errorMessage: this.errorMessage,
    };
  }

  public getDirtyPayload(): SyncAnswerPayload[] {
    const batch: SyncAnswerPayload[] = [];
    for (const [questionId, revision] of this.dirtyRevisions.entries()) {
      const entry = this.answers[questionId];
      if (!entry) continue;
      batch.push({
        question_id: questionId,
        selected_option: entry.selected_option,
        answer_text: typeof entry.answer_text === 'string' ? entry.answer_text : '',
        is_doubtful: Boolean(entry.is_doubtful),
        client_revision: Math.max(revision, getEntryRevision(entry)),
      });
    }
    return batch;
  }

  public getAllAnswersPayload(): SyncAnswerPayload[] {
    return Object.entries(this.answers).map(([question_id, entry]) => ({
      question_id,
      selected_option: entry.selected_option,
      answer_text: typeof entry.answer_text === 'string' ? entry.answer_text : '',
      is_doubtful: Boolean(entry.is_doubtful),
      client_revision: getEntryRevision(entry),
    }));
  }

  public start(): void {
    if (this.started || this.disposed) return;
    this.started = true;
    this.emitState();

    // Hydrate IndexedDB asynchronously in case localStorage was cleared or older
    if (this.enableIndexedDb) {
      void this.hydrateFromIndexedDb();
    }

    // Stagger first 30s tick with 0..jitterWindowMs so 120 students don't align on the same second
    const initialDelay = this.intervalMs + Math.floor(this.randomFn() * this.jitterWindowMs);
    this.schedulePeriodicTick(initialDelay);
  }

  private async hydrateFromIndexedDb(): Promise<void> {
    const idbSnapshot = await readIndexedDbSnapshot(this.sessionId);
    if (!idbSnapshot || this.disposed) return;

    const currentLocal = readLocalStorageSnapshot(this.sessionId, this.storage);
    const merged = mergeSessionSnapshots(this.answers, currentLocal, idbSnapshot);

    let changed = false;
    for (const [qId, entry] of Object.entries(merged.answers)) {
      const prev = this.answers[qId];
      if (
        !prev ||
        prev.selected_option !== entry.selected_option ||
        (prev.answer_text || '') !== (entry.answer_text || '') ||
        Boolean(prev.is_doubtful) !== Boolean(entry.is_doubtful) ||
        getEntryRevision(prev) < getEntryRevision(entry)
      ) {
        changed = true;
        break;
      }
    }

    if (changed || merged.dirtyRevisions.size > this.dirtyRevisions.size) {
      this.answers = merged.answers;
      for (const [qId, rev] of merged.dirtyRevisions.entries()) {
        const existingRev = this.dirtyRevisions.get(qId) ?? -1;
        if (rev > existingRev) {
          this.dirtyRevisions.set(qId, rev);
        }
      }
      this.revisionCounter = Math.max(this.revisionCounter, merged.revisionCounter);
      this.persistLocalNow();
      this.onAnswersHydrated?.(this.getAnswers());
      if (this.dirtyRevisions.size > 0 && this.status === 'saved') {
        this.status = this.isOnlineFn() ? 'pending' : 'offline';
        this.emitState();
      }
    }
  }

  private schedulePeriodicTick(delayMs: number): void {
    if (this.disposed) return;
    if (this.periodicTimer) clearTimeout(this.periodicTimer);
    this.periodicTimer = setTimeout(() => {
      if (this.disposed) return;
      if (this.dirtyRevisions.size > 0 && this.isOnlineFn() && !this.lockedForSubmit) {
        void this.flush('periodic');
      }
      this.schedulePeriodicTick(this.intervalMs);
    }, delayMs);
  }

  private scheduleRetry(): void {
    if (this.disposed || this.lockedForSubmit) return;
    if (this.retryTimer) clearTimeout(this.retryTimer);
    const delayMs = computeExponentialBackoffMs(
      this.retryAttempt,
      this.baseBackoffMs,
      this.maxBackoffMs,
      this.randomFn
    );
    this.nextRetryInMs = delayMs;
    this.emitState();
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      this.nextRetryInMs = null;
      if (this.disposed || this.lockedForSubmit) return;
      if (this.dirtyRevisions.size > 0 && this.isOnlineFn()) {
        void this.flush('retry');
      }
    }, delayMs);
  }

  private clearRetryTimer(): void {
    if (this.retryTimer) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
    this.nextRetryInMs = null;
  }

  private persistLocalNow(): void {
    const snapshot = writeLocalStorageSnapshot(
      this.sessionId,
      this.answers,
      Array.from(this.dirtyRevisions.keys()),
      this.revisionCounter,
      this.storage
    );
    if (this.enableIndexedDb) {
      void writeIndexedDbSnapshot(snapshot);
    }
  }

  /**
   * Records a student answer or doubtful toggle immediately in memory, localStorage, and IndexedDB.
   * Marks only the changed question as dirty — no redundant request is sent if unchanged.
   */
  public recordChange(
    questionId: string,
    selectedOption: OptionKey | null,
    isDoubtful: boolean,
    answerText?: string
  ): StudentAnswerMap {
    if (this.lockedForSubmit) {
      return this.getAnswers();
    }

    const existing = this.answers[questionId];
    const nextAnswerText =
      answerText !== undefined ? answerText : (existing?.answer_text ?? '');
    if (
      existing &&
      existing.selected_option === selectedOption &&
      (existing.answer_text ?? '') === nextAnswerText &&
      Boolean(existing.is_doubtful) === Boolean(isDoubtful)
    ) {
      return this.getAnswers();
    }

    this.revisionCounter += 1;
    const nextRevision = this.revisionCounter;
    const updatedEntry = {
      selected_option: selectedOption,
      answer_text: nextAnswerText,
      is_doubtful: Boolean(isDoubtful),
      updated_at: new Date().toISOString(),
      client_revision: nextRevision,
    };

    this.answers = {
      ...this.answers,
      [questionId]: updatedEntry,
    };
    this.dirtyRevisions.set(questionId, nextRevision);
    this.persistLocalNow();

    if (!this.isOnlineFn()) {
      this.status = 'offline';
      this.errorMessage = null;
    } else if (!this.inFlightPromise) {
      this.status = 'pending';
      this.errorMessage = null;
    }
    this.emitState();

    return this.getAnswers();
  }

  public handleOnline(): void {
    if (this.disposed || this.lockedForSubmit) return;
    this.retryAttempt = 0;
    this.clearRetryTimer();
    this.errorMessage = null;
    if (this.dirtyRevisions.size > 0) {
      void this.flush('online');
    } else {
      this.status = 'saved';
      this.emitState();
    }
  }

  public handleOffline(): void {
    if (this.disposed) return;
    this.clearRetryTimer();
    this.status = 'offline';
    this.errorMessage = null;
    this.emitState();
  }

  /**
   * Flushes only dirty answers in a single batched request.
   * Single-flight locked: concurrent callers reuse the active promise, and any mutation
   * made while a request is in-flight stays dirty and triggers a follow-up sync safely.
   */
  public async flush(_reason: 'periodic' | 'manual' | 'online' | 'retry' | 'visibility' = 'manual'): Promise<boolean> {
    if (this.disposed) return false;
    if (this.inFlightPromise) {
      return this.inFlightPromise;
    }
    if (this.dirtyRevisions.size === 0) {
      if (this.isOnlineFn() && this.status !== 'saved') {
        this.status = 'saved';
        this.errorMessage = null;
        this.emitState();
      }
      return true;
    }
    if (!this.isOnlineFn()) {
      this.status = 'offline';
      this.emitState();
      return false;
    }

    const batch = this.getDirtyPayload();
    if (batch.length === 0) return true;

    const sentRevisions = new Map<string, number>();
    for (const item of batch) {
      sentRevisions.set(item.question_id, item.client_revision);
    }

    this.clearRetryTimer();
    this.status = 'syncing';
    this.errorMessage = null;
    this.emitState();

    const run = async (): Promise<boolean> => {
      try {
        const res = await this.transport({
          session_id: this.sessionId,
          remaining_seconds: this.getRemainingSeconds(),
          answers: batch,
        });

        if (res && typeof res.remaining_seconds === 'number') {
          this.onServerRemainingSeconds?.(res.remaining_seconds);
        }

        // Only clear dirty entries whose revision was not superseded during in-flight request
        for (const [qId, syncedRev] of sentRevisions.entries()) {
          const latestDirtyRev = this.dirtyRevisions.get(qId);
          if (latestDirtyRev !== undefined && latestDirtyRev <= syncedRev) {
            this.dirtyRevisions.delete(qId);
          }
        }

        this.retryAttempt = 0;
        this.lastSavedAt = (res && res.server_time) || new Date().toISOString();
        this.errorMessage = null;
        this.persistLocalNow();

        if (this.dirtyRevisions.size > 0) {
          this.status = this.isOnlineFn() ? 'pending' : 'offline';
        } else {
          this.status = 'saved';
        }
        this.emitState();
        return true;
      } catch (err) {
        const typedErr = err as Error & { code?: string; status?: number };
        if (typedErr?.code === 'TIME_UP' || typedErr?.code === 'ALREADY_COMPLETED') {
          this.clearRetryTimer();
          this.status = 'error';
          this.errorMessage = typedErr.message || 'Waktu ujian telah berakhir.';
          this.emitState();
          this.onTimeUp?.();
          return false;
        }

        if (!this.isOnlineFn()) {
          this.status = 'offline';
          this.errorMessage = null;
          this.emitState();
          return false;
        }

        this.retryAttempt += 1;
        this.status = 'error';
        this.errorMessage = typedErr?.message || 'Gagal menyimpan jawaban ke server.';
        this.scheduleRetry();
        return false;
      } finally {
        this.inFlightPromise = null;
      }
    };

    this.inFlightPromise = run();
    return this.inFlightPromise;
  }

  /**
   * Waits for any in-flight autosave batch to settle and locks local edits during final submission.
   * Returns only dirty answers (or all answers when requested) so the atomic submit endpoint can
   * guarantee zero data loss.
   */
  public async prepareForSubmit(): Promise<SyncAnswerPayload[]> {
    this.lockedForSubmit = true;
    this.clearRetryTimer();
    if (this.inFlightPromise) {
      try {
        await this.inFlightPromise;
      } catch {
        // Proceed with dirty payload inside atomic submit
      }
    }
    return this.getDirtyPayload();
  }

  public unlockAfterFailedSubmit(): void {
    this.lockedForSubmit = false;
    if (!this.isOnlineFn()) {
      this.status = 'offline';
    } else if (this.dirtyRevisions.size > 0) {
      this.status = 'error';
      this.retryAttempt = Math.max(1, this.retryAttempt);
      this.scheduleRetry();
    }
    this.emitState();
  }

  /**
   * Clears localStorage and IndexedDB cache ONLY after the server has confirmed submission.
   */
  public async confirmSubmittedAndClearCache(): Promise<void> {
    this.lockedForSubmit = true;
    this.dirtyRevisions.clear();
    this.clearRetryTimer();
    if (this.periodicTimer) {
      clearTimeout(this.periodicTimer);
      this.periodicTimer = null;
    }
    await clearAllSessionPersistence(this.sessionId, this.storage);
    this.status = 'saved';
    this.emitState();
  }

  public dispose(): void {
    this.disposed = true;
    this.clearRetryTimer();
    if (this.periodicTimer) {
      clearTimeout(this.periodicTimer);
      this.periodicTimer = null;
    }
  }

  private emitState(): void {
    this.onStateChange?.(this.getSnapshot());
  }
}
