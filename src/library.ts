import { Pack } from './assets'
import { zipSync } from 'fflate'
export type RecordInfo = { title: string; version: number; key: string }
export type Library = { list: RecordInfo[]; selected: string; auto: boolean }
export const emptyLibrary: Library = { list: [], selected: '', auto: true }

async function transaction<T>(mode: IDBTransactionMode, fn: (store: IDBObjectStore) => IDBRequest<T>) {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open('RedstoneLensLocalResources', 1)
    req.onupgradeneeded = () => req.result.createObjectStore('resources')
    req.onerror = () => reject(req.error)
    req.onsuccess = () => resolve(req.result)
  })
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction('resources', mode)
      const request = fn(tx.objectStore('resources'))
      tx.oncomplete = () => resolve(request.result)
      tx.onabort = () => reject(tx.error)
    })
  } finally {
    db.close()
  }
}
export async function readLibrary(): Promise<Library> {
  return (await transaction('readonly', (s) => s.get('settings'))) ?? emptyLibrary
}
export async function saveLibrary(data: Library) {
  await transaction('readwrite', (s) => s.put(data, 'settings'))
  return data
}
export async function remember(lib: Library, pack: Pack) {
  const key = pack.version + '-' + pack.title
  const entry = { key, title: pack.title, version: pack.version }
  const next = { ...lib, selected: key, list: [entry, ...lib.list.filter((v) => v.key !== key)] }
  // Store only whitelisted resources, never the input JAR or a schematic.
  const filtered = zipSync(pack.files, { level: 0 })
  await transaction('readwrite', (s) => {
    s.put(filtered, key)
    return s.put(next, 'settings')
  })
  return next
}
export async function forget(lib: Library, key: string) {
  const next = {
    ...lib,
    selected: lib.selected === key ? '' : lib.selected,
    list: lib.list.filter((v) => v.key !== key),
  }
  await transaction('readwrite', (s) => {
    s.delete(key)
    return s.put(next, 'settings')
  })
  return next
}
export async function restore(info: RecordInfo) {
  const file = await transaction('readonly', (s) => s.get(info.key))
  if (!file) throw Error('本机材质缓存已失效，请重新导入')
  return new Pack(info.title, file)
}
