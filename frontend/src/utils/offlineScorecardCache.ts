import type { LiveBall, LiveScoreboard } from '../types/match';

/**
 * Offline public scorecard cache backed by IndexedDB.
 * Strictly stores ONLY public match scoreboard and recent public deliveries.
 * NEVER persists JWT tokens, passwords, user profiles, private predictions, or push secrets.
 */
export interface CachedPublicScorecard {
  matchId: string;
  scoreboard: LiveScoreboard;
  recentBalls: LiveBall[];
  lastSeq: number;
  updatedAt: string;
}

const DB_NAME = 'krikbuzz-public-cache';
const DB_VERSION = 1;
const STORE_NAME = 'scorecards';
const MAX_CACHED_BALLS = 30;

const memoryFallback = new Map<string, CachedPublicScorecard>();

function openCacheDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    try {
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: 'matchId' });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function savePublicScorecardCache(
  matchId: string,
  scoreboard: LiveScoreboard,
  balls: LiveBall[],
  lastSeq: number,
): Promise<void> {
  const sanitizedBalls = balls.slice(0, MAX_CACHED_BALLS).map((b) => ({
    ...b,
    scoreboard: undefined,
  }));

  const record: CachedPublicScorecard = {
    matchId,
    scoreboard,
    recentBalls: sanitizedBalls,
    lastSeq,
    updatedAt: new Date().toISOString(),
  };

  memoryFallback.set(matchId, record);

  const db = await openCacheDb();
  if (!db) {
    return;
  }

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(record);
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

export async function loadPublicScorecardCache(
  matchId: string,
): Promise<CachedPublicScorecard | null> {
  const db = await openCacheDb();
  if (!db) {
    return memoryFallback.get(matchId) ?? null;
  }

  return new Promise<CachedPublicScorecard | null>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(matchId);
      req.onsuccess = () => {
        db.close();
        const result = req.result as CachedPublicScorecard | undefined;
        resolve(result ?? memoryFallback.get(matchId) ?? null);
      };
      req.onerror = () => {
        db.close();
        resolve(memoryFallback.get(matchId) ?? null);
      };
    } catch {
      db.close();
      resolve(memoryFallback.get(matchId) ?? null);
    }
  });
}

export async function clearPublicScorecardCache(): Promise<void> {
  memoryFallback.clear();
  const db = await openCacheDb();
  if (!db) {
    return;
  }
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).clear();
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
