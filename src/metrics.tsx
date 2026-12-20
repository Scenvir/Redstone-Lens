import { useEffect, useState } from 'react'
import type { Stage } from './stage'
import type { Session } from './playback'

export function Metrics({ stage, run }: { stage: Stage; run?: Session }) {
  const [text, setText] = useState('')
  useEffect(() => {
    let frame = 0,
      pending = 0,
      first = 0,
      last = 0
    let sample = run?.snapshot()
    let start = performance.now()
    const unsubscribe = run?.subscribe(() => {
      const next = run.snapshot()
      if (
        !sample ||
        sample.running !== next.running ||
        !next.ready ||
        next.tick < sample.tick ||
        next.speed !== sample.speed
      ) {
        start = performance.now()
        sample = next
      }
    })
    // Count at most one visible update per animation frame, including orbit and simulation redraws.
    stage.onDraw = () => {
      if (!pending)
        pending = requestAnimationFrame((now) => {
          pending = 0
          if (!frame) first = now
          last = now
          frame++
        })
    }
    let previous = -1,
      blocks = 0
    const update = () => {
      const now = performance.now(),
        intervalMs = (last - first) / Math.max(1, frame - 1)
      const { calls, triangles, frame: serial } = stage.renderer.info.render
      if (previous !== serial) {
        blocks = stage.submittedBlocks()
        previous = serial
      }
      const status = run?.snapshot()
      const fps = !frame
        ? '待机 · 按需绘制'
        : intervalMs > 0
          ? (1000 / intervalMs).toFixed(1) + ' FPS · ' + intervalMs.toFixed(1) + ' ms/帧'
          : '单次绘制'
      const tps = !status
        ? '未模拟'
        : !status.ready
          ? '准备中'
          : !status.running
            ? '已暂停'
            : !sample || now - start < 200
              ? '采样中'
              : (((status.tick - sample.tick) * 1000) / (now - start)).toFixed(1) + ' TPS'
      const position = stage.flight.active
        ? '\nXYZ  ' +
          stage.camera.position
            .toArray()
            .map((n) => n.toFixed(2))
            .join('  ')
        : ''
      setText(
        fps +
          '\n' +
          tps +
          (status ? ' · ' + status.tick + ' gt' : '') +
          '\n提交方块 ' +
          blocks +
          ' · 绘制 ' +
          calls +
          ' 次\n三角形 ' +
          triangles +
          position,
      )
      frame = 0
      sample = status
      start = now
    }
    update()
    const interval = setInterval(update, 500)
    return () => {
      clearInterval(interval)
      unsubscribe?.()
      cancelAnimationFrame(pending)
      stage.onDraw = undefined
    }
  }, [stage, run])
  return (
    <output className="metrics" aria-live="off">
      {text}
    </output>
  )
}
