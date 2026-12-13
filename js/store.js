// 紙（線の座標）は IndexedDB、設定は localStorage
let dbp;
const db = () => dbp ||= new Promise((ok, ng) => {
  const r = indexedDB.open('pensaki', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('pages', { keyPath: 'id' });
  r.onsuccess = () => ok(r.result); r.onerror = () => ng(r.error);
});
const tx = async (mode, f) => { const d = await db(); return new Promise((ok, ng) => { const t = d.transaction('pages', mode), q = f(t.objectStore('pages')); t.oncomplete = () => ok(q && q.result); t.onerror = t.onabort = () => ng(t.error); }); };
export const savePage = p => tx('readwrite', s => s.put(p));
export const loadPage = id => tx('readonly', s => s.get(id));
export const listPages = () => tx('readonly', s => s.getAll());
export const deletePage = id => tx('readwrite', s => s.delete(id));
const K = 'pensaki.v1';
export const loadPrefs = () => { try { return JSON.parse(localStorage.getItem(K)) || {}; } catch { return {}; } };
export const savePrefs = p => { try { localStorage.setItem(K, JSON.stringify(p)); } catch { /* 容量なし・禁止のときは覚えないだけ */ } };
