// Shared by the homepage and My night. Persist only the existing event-scoped IDs.
export function createBookmarks(edition, host=globalThis) {
  const key='showdown.saved.'+edition;
  const valid=id=>typeof id==='string' && /^dj-[a-z0-9-]{1,64}$/.test(id);
  const changes=new Map();
  let ids=new Set(), readable=false;

  function sync(event) {
    if (event && event.key!==null && event.key!==key) return false;
    if (event?.storageArea) {
      try { if (event.storageArea!==host.localStorage) return false; }
      catch { return false; }
    }
    if (event?.newValue===null) {
      // Respect an explicit clear from another tab, even during a storage outage.
      ids.clear();
      changes.clear();
    }
    try {
      const stored=host.localStorage.getItem(key);
      const raw=stored===null ? [] : JSON.parse(stored);
      if (!Array.isArray(raw)) throw Error('Unreadable bookmarks');
      ids=new Set(raw.filter(valid));
      readable=true;
    } catch {
      readable=false;
    }
    for (const [id,active] of changes) {
      if (active) ids.add(id);
      else ids.delete(id);
    }
    return true;
  }

  function commit() {
    sync();
    if (!readable || !changes.size) return;
    try {
      host.localStorage.setItem(key,JSON.stringify([...ids]));
      changes.clear();
    } catch {
      // Keep only the edits pending. Retry on the next explicit save.
    }
  }

  async function set(id,active) {
    if (!valid(id)) return;
    changes.set(id,active);
    // Serialise writers when available. Always re-read inside the lock, even
    // if a background tab has missed every storage notification.
    try {
      const locks=host.navigator?.locks;
      if (locks) return await locks.request(key,commit);
    } catch {
      // Private browsing may deny access to the lock manager.
    }
    commit();
  }

  sync();
  return {sync,set,has:id=>ids.has(id),get temporary(){return !readable || changes.size>0;}};
}
