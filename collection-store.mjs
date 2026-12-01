/** Serialize changes and apply each operation to the latest stored collection. */
export function createCollectionStore({ key, normalize, storage = () => globalThis.localStorage, locks = globalThis.navigator?.locks }) {
  let current = normalize(null);
  // Stay visit-only after a storage failure: resuming writes could replace
  // permanent changes made in another tab with an unreconciled local list.
  let storageIssue = null;
  let queue = Promise.resolve();

  function read() {
    if (!storageIssue) {
      try {
        const raw = storage().getItem(key);
        let value = null;
        try { value = JSON.parse(raw); }
        catch {
          // Preserve the original damaged value for recovery. A later edit must
          // not silently replace unreadable saved collections with defaults.
          storageIssue = 'unreadable';
          return normalize(current);
        }
        current = normalize(value);
      } catch {
        storageIssue ??= 'unavailable';
      }
    }
    return normalize(current);
  }

  function apply(operation) {
    const latest = read();
    const previous = JSON.stringify(latest);
    const outcome = operation(latest);
    current = normalize(outcome.items);
    const serialized = JSON.stringify(current);
    const changed = serialized !== previous;
    if (changed && !storageIssue) {
      try { storage().setItem(key, serialized); }
      catch { storageIssue = 'unavailable'; }
    }
    return { ...outcome, items: normalize(current), stored: !storageIssue, changed };
  }

  async function withLock(operation) {
    if (storageIssue || typeof locks?.request !== 'function') return apply(operation);
    let acquired = false;
    try {
      return await locks.request(`turbobrowser-storage:${key}`, () => {
        acquired = true;
        return apply(operation);
      });
    } catch (error) {
      if (acquired) throw error;
      // Restricted browsers retain an ordered per-page queue and fresh reads.
      return apply(operation);
    }
  }

  return {
    read,
    getStorageIssue: () => storageIssue,
    update(operation) {
      const pending = queue.then(() => withLock(operation));
      queue = pending.catch(() => {});
      return pending;
    },
  };
}
