import { useEffect, useRef, useState } from 'react'
import { versions } from './compatibility'
import { volumeLimit, type Blank } from './schematic'
import type { Vec } from './litematic'

export function NewProject({
  initial,
  replace,
  close,
  create,
}: {
  initial?: number
  replace: boolean
  close: () => void
  create: (config: Blank, downloadOnly: boolean) => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [name, rename] = useState('未命名投影')
  const [author, credit] = useState('')
  const [size, resize] = useState(['16', '8', '16'])
  const [version, setVersion] = useState(initial && versions.has(initial) ? initial : 5136)
  const dims = size.map(Number) as Vec
  const cells = dims[0] * dims[1] * dims[2]
  const valid = dims.every((n) => Number.isSafeInteger(n) && n > 0) && cells <= volumeLimit
  const title = name
    .trim()
    .replace(/\.litematic$/i, '')
    .trim()
  const submit = (only: boolean) => {
    if (valid && title) create({ name: title, author: author.trim(), size: dims, version }, only)
  }
  useEffect(() => {
    const node = dialog.current!
    node.showModal()
    node.querySelector('input')?.select()
    return () => node.close()
  }, [])
  return (
    <dialog
      className="manager newProject"
      aria-label="新建投影"
      ref={dialog}
      onCancel={close}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault()
          submit(false)
        }}
      >
        <div className="head">
          <strong>新建空白投影</strong>
          <small>.litematic</small>
        </div>
        <label>
          投影名称
          <input required maxLength={128} value={name} onChange={(e) => rename(e.target.value)} />
        </label>
        <label>
          作者
          <input
            placeholder="可选"
            maxLength={128}
            value={author}
            onChange={(e) => credit(e.target.value)}
          />
        </label>
        <label>
          目标版本
          <select value={version} onChange={(e) => setVersion(+e.target.value)}>
            {[...versions].reverse().map(([v, title]) => (
              <option key={v} value={v}>
                Java {title}
              </option>
            ))}
          </select>
        </label>
        <div className="editCoords">
          {size.map((s, i) => (
            <label key={i}>
              {['宽 X', '高 Y', '长 Z'][i]}
              <input
                type="number"
                min="1"
                required
                value={s}
                onChange={(e) => resize(size.map((v, k) => (i === k ? e.target.value : v)))}
              />
            </label>
          ))}
        </div>
        <div className="editModes">
          {[
            [8, 8, 8],
            [16, 8, 16],
            [32, 16, 32],
          ].map((v) => (
            <button
              type="button"
              key={v.join()}
              aria-pressed={v.join() === size.join()}
              onClick={() => resize(v.map(String))}
            >
              {v.join(' × ')}
            </button>
          ))}
        </div>
        <p className={valid ? '' : 'warning'}>
          {valid
            ? cells.toLocaleString('zh-CN') + ' 格 · 从 (0, 0, 0) 开始，越界放置会扩展范围。'
            : '各边须为正整数，合计最多 1600 万格。'}
        </p>
        <p>
          版本决定文件的数据格式。请选用目标版本已有的方块和物品。创建后点网格放置，导出时再下载文件。
        </p>
        {replace && (
          <p className="warning">
            「创建并编辑」会替换当前工作区。需要保留进度时请先保存 .lens，或选择「仅下载空白文件」。
          </p>
        )}
        <div className="editActions">
          <button type="button" onClick={close}>
            取消
          </button>
          <button
            type="button"
            disabled={!valid || !title}
            onClick={() => submit(true)}
            title="仅下载 .litematic，不切换当前工作区"
          >
            仅下载空白文件
          </button>
          <button type="submit" className="primary" disabled={!valid || !title}>
            创建并编辑
          </button>
        </div>
      </form>
    </dialog>
  )
}
