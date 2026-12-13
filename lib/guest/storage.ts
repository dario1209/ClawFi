/** The small slice of browser storage the guest account needs, so tests can swap in memory. */
export interface KeyValueStore {
  get(key: string): string | null;
  set(key: string, value: string): void;
  remove(key: string): void;
}

export class StorageUnavailableError extends Error {
  constructor() {
    super("Browser storage is not available");
    this.name = "StorageUnavailableError";
  }
}

export function memoryStore(initial: Record<string, string> = {}): KeyValueStore {
  const data = new Map(Object.entries(initial));
  return {
    get: (key) => data.get(key) ?? null,
    set: (key, value) => void data.set(key, value),
    remove: (key) => void data.delete(key),
  };
}

/** Browser storage, or a clear error when the browser blocks it (some private modes do). */
export function browserStore(): KeyValueStore {
  try {
    const probe = "clawfi.probe";
    window.localStorage.setItem(probe, "1");
    window.localStorage.removeItem(probe);
  } catch {
    throw new StorageUnavailableError();
  }
  return {
    get: (key) => window.localStorage.getItem(key),
    set: (key, value) => window.localStorage.setItem(key, value),
    remove: (key) => window.localStorage.removeItem(key),
  };
}
