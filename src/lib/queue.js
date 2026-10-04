// Offline submission queue in IndexedDB. Photos are stored as blobs so they survive a closed tab.
const DB = 'collation-queue', STORE = 'submissions'

const open = () => new Promise((res, rej) => {
  const r = indexedDB.open(DB, 1)
  r.onupgradeneeded = () => r.result.createObjectStore(STORE, { keyPath: 'id' })
  r.onsuccess = () => res(r.result)
  r.onerror = () => rej(r.error)
})
const tx = async (mode, fn) => {
  const db = await open()
  return new Promise((res, rej) => {
    const t = db.transaction(STORE, mode)
    const req = fn(t.objectStore(STORE))
    t.oncomplete = () => res(req.result)
    t.onerror = () => rej(t.error)
  })
}
export const enqueue = (item) => tx('readwrite', (s) => s.put(item))
export const listQueue = () => tx('readonly', (s) => s.getAll())
export const removeItem = (id) => tx('readwrite', (s) => s.delete(id))
