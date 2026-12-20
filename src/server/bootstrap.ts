import { dbEnabled, initDb } from './db.ts';
import { hydrateAuth } from './auth.ts';
import { initStore } from './store.ts';
import { hydrateTech } from './techAuth.ts';

let ready: Promise<void> | null = null;

/** Connects to MySQL and loads data once; retries on the next request if it failed. */
export function ensureReady(): Promise<void> {
  if (!dbEnabled()) return Promise.resolve();
  if (!ready) {
    ready = (async () => {
      await initDb();
      await initStore();
      await hydrateAuth();
      await hydrateTech();
    })().catch((err) => {
      ready = null;
      throw err;
    });
  }
  return ready;
}
