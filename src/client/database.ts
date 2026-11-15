export const STORES = ['history', 'recovery', 'metrics', 'audio', 'meta'] as const
export const localDatabase = (): Promise<IDBDatabase> => new Promise((resolve, reject) => {
  let abandoned = false
  const req = indexedDB.open('dsh-better-voice', 3)
  req.onupgradeneeded = () => {
    for (const name of STORES) if (!req.result.objectStoreNames.contains(name)) req.result.createObjectStore(name, { keyPath: name === 'history' || name === 'recovery' ? 'id' : ['scope', 'id'] })
    const history = req.transaction!.objectStore('history')
    if (!history.indexNames.contains('scopeCreated')) history.createIndex('scopeCreated', ['scope', 'createdAt'])
  }
  req.onsuccess = () => { if (abandoned) { req.result.close(); return }; req.result.onversionchange = () => req.result.close(); resolve(req.result) }
  req.onerror = () => reject(req.error)
  req.onblocked = () => { abandoned = true; reject(new Error('请关闭其它听写页面后重试本地保存')) }
})
export const idbRequest = <T>(req: IDBRequest<T>): Promise<T> => new Promise((resolve, reject) => { req.onsuccess = () => resolve(req.result); req.onerror = () => reject(req.error) })
export async function transact<T>(stores: readonly string[], write: boolean, run: (tx: IDBTransaction) => Promise<T> | T): Promise<T> {
  const db = await localDatabase()
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction([...stores], write ? 'readwrite' : 'readonly'); let result: T, failure: unknown
    tx.oncomplete = () => { db.close(); resolve(result) }
    tx.onabort = tx.onerror = () => { db.close(); reject(failure ?? tx.error ?? new Error('本地存储不可用')) }
    void Promise.resolve().then(() => run(tx)).then(value => { result = value }).catch(error => { failure = error; try { tx.abort() } catch { db.close(); reject(error) } })
  })
}
