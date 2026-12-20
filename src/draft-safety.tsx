import { useEffect, useRef, useState } from 'react'
import type { Draft } from './editing'

type Backup = { name: string; time: number; revision?: string }

// The backup is opt-in, separate from the resource library. Read only its
// small header on startup, not the potentially large embedded schematic.
async function store<T>(mode: IDBTransactionMode, use: (s: IDBObjectStore) => IDBRequest<T>) {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open('RedstoneLensDraft', 1)
    req.onupgradeneeded = () => req.result.createObjectStore('draft')
    req.onerror = () => reject(req.error)
    req.onsuccess = () => resolve(req.result)
  })
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction('draft', mode)
      const request = use(tx.objectStore('draft'))
      tx.oncomplete = () => resolve(request.result)
      tx.onabort = () => reject(tx.error)
    })
  } finally {
    db.close()
  }
}

export function useDraftSafety(draft: Draft, encode: () => Promise<Uint8Array>) {
  const [saved, markSaved] = useState<Draft | undefined>(draft)
  const dirty =
    !saved ||
    draft.base !== saved.base ||
    draft.past.length !== saved.past.length ||
    draft.past.some((step, i) => step !== saved.past[i])
  const [backup, setBackup] = useState<Backup>()
  const known = useRef<Backup | undefined>(undefined)
  function remember(value?: Backup) {
    known.current = value
    setBackup(value)
  }
  const [enabled, enable] = useState(false)
  const [unavailable, disable] = useState(false)
  const [message, notify] = useState('')
  const encodeLatest = useRef(encode)
  encodeLatest.current = encode
  const key = location.pathname
  const meta = key + '/info'
  // Read and compare the revision in the same transaction as the update.
  // Two tabs of the same offline file may share a draft. Never overwrite
  // or delete a revision this tab has not seen. Older drafts lack a revision.
  async function updateBackup(next?: { info: Backup; bytes: Uint8Array }, canceled = () => false) {
    let conflict = false,
      applied = false
    const previous: Backup | undefined = await store('readwrite', (s) => {
      const read = s.get(meta)
      read.onsuccess = () => {
        if (canceled()) return
        const current: Backup | undefined = read.result
        const expected = known.current
        if (
          current?.revision !== expected?.revision ||
          current?.time !== expected?.time ||
          current?.name !== expected?.name
        ) {
          conflict = true
          return
        }
        try {
          if (next) {
            s.put(next.bytes, key)
            s.put(next.info, meta)
          } else {
            s.delete(key)
            s.delete(meta)
          }
          applied = true
        } catch {
          // A synchronous storage error after the first write must roll
          // back the payload as well as its metadata.
          s.transaction.abort()
        }
      }
      return read
    })
    if (conflict) {
      remember(previous)
      if (!canceled()) {
        enable(false)
        notify('其他窗口已修改本机草稿，已停止备份。请先下载 .lens 副本。')
      }
      return false
    }
    if (applied) remember(next?.info)
    return applied
  }
  useEffect(() => {
    if (!dirty) return
    const leave = (e: BeforeUnloadEvent) => {
      e.preventDefault()
      e.returnValue = true
    }
    window.addEventListener('beforeunload', leave)
    return () => window.removeEventListener('beforeunload', leave)
  }, [dirty])
  useEffect(() => {
    void store('readonly', (s) => s.get(meta)).then(remember, () => disable(true))
  }, [meta])
  useEffect(() => {
    if (!enabled) return
    let canceled = false
    notify('等待备份…')
    const timer = setTimeout(async () => {
      try {
        const bytes = await encodeLatest.current()
        if (canceled) return
        const info = { name: draft.base.name, time: Date.now(), revision: crypto.randomUUID() }
        if ((await updateBackup({ info, bytes }, () => canceled)) && !canceled)
          notify('本机草稿已更新')
      } catch {
        if (!canceled) {
          enable(false)
          notify('备份失败，请下载 .lens 副本')
        }
      }
    }, 1200)
    return () => {
      canceled = true
      clearTimeout(timer)
    }
  }, [enabled, draft, key, meta])
  function reset(next: Draft, recovered = false) {
    enable(false)
    notify('')
    // A restored backup should still be saved to a user-chosen file.
    markSaved(recovered ? undefined : next)
  }
  function toggle() {
    if (!enabled && backup && !window.confirm('启用后将替换本页已有的本机草稿。继续吗？')) return
    enable(!enabled)
    notify('')
  }
  async function recover() {
    try {
      const bytes = await store('readonly', (s) => s.get(key))
      if (!(bytes instanceof Uint8Array)) throw Error()
      return new File([new Uint8Array(bytes)], '本机草稿.lens')
    } catch {
      notify('草稿无法读取，当前投影已保留。')
    }
  }
  async function forget() {
    if (!window.confirm('删除本机草稿并停止备份？已下载的文件和当前工作区会保留。')) return
    enable(false)
    try {
      if (await updateBackup()) notify('本机草稿已删除')
    } catch {
      notify('未能删除本机草稿。')
    }
  }
  return { dirty, markSaved, reset, backup, enabled, unavailable, message, toggle, recover, forget }
}

export function WorkspaceHelp({
  safety,
  close,
  restore,
}: {
  safety: ReturnType<typeof useDraftSafety>
  close: () => void
  restore: (file: File) => void
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const el = ref.current!
    el.showModal()
    return () => el.close()
  }, [])
  return (
    <dialog
      ref={ref}
      className="manager newProject workspaceHelp"
      aria-label="快捷键与本机草稿"
      onCancel={close}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <div className="head">
        <strong>快捷键与本机草稿</strong>
        <button onClick={close} autoFocus>
          关闭
        </button>
      </div>
      <h3>查看与漫游</h3>
      <dl>
        <dt>F / Esc</dt>
        <dd>切换漫游 / 释放鼠标</dd>
        <dt>W A S D</dt>
        <dd>移动 · 空格上升 · Shift 下降</dd>
        <dt>F3</dt>
        <dd>查看帧率和渲染统计</dd>
      </dl>
      <h3>编辑与保存</h3>
      <dl>
        <dt>右键 / Shift + 右键</dt>
        <dd>操作元件 / 贴面放置</dd>
        <dt>E / 1–9</dt>
        <dd>物品栏 / 快捷栏选槽</dd>
        <dt>P / L / R</dt>
        <dd>放置预览 / 直线 / 旋转</dd>
        <dt>Ctrl + Z / Y</dt>
        <dd>撤销 / 重做</dd>
        <dt>Ctrl + S</dt>
        <dd>下载 .lens 副本，漫游时先释放鼠标</dd>
      </dl>
      <h3>本机草稿</h3>
      <p>
        仅为当前投影开启。停止编辑约 1.2
        秒后，在浏览器中保存一份含完整投影、库存与编辑的副本。切换文件即停止备份，保留最后一份草稿。模拟进度请另存
        .lens。
      </p>
      <p>
        「未保存」只跟踪投影编辑，发起下载后消失。请确认下载成功。本机备份不会清除该标记，清除浏览器数据可能丢失草稿。
      </p>
      {safety.unavailable ? (
        <p>浏览器未提供本机存储，请使用文件下载。</p>
      ) : (
        <label>
          <input type="checkbox" checked={safety.enabled} onChange={safety.toggle} />
          自动备份当前投影
        </label>
      )}
      {safety.message && <p role="status">{safety.message}</p>}
      {safety.backup && (
        <>
          <p>
            {safety.backup.name} · {new Date(safety.backup.time).toLocaleString()}
          </p>
          <div className="editActions">
            <button
              onClick={async () => {
                const file = await safety.recover()
                if (file) restore(file)
              }}
            >
              恢复草稿
            </button>
            <button onClick={safety.forget}>删除草稿</button>
          </div>
        </>
      )}
    </dialog>
  )
}
