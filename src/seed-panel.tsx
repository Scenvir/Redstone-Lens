import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { simulationWorker, reviewText, type Session } from './playback'
import { seedList, spread, type SeedOptions, type SeedReport } from './seed-options'
import { seededRecording, type Recording } from './recording'
import type { Vec } from './litematic'
import { download } from './stage'
import type { ThrowChoice } from './compatibility'

function point(value: string) {
  const fields = value.trim().split(/\s*[,，]\s*|\s+/)
  return fields.map((v) => (/^-?\d+$/.test(v) ? Number(v) : NaN)) as Vec
}
const warningLabels: Record<string, string> = {
  ...reviewText,
  input: '输入目标已移走或正在移动',
  launch: '发射目标已消失',
  slot: '动态实体按槽位匹配，种子变化可能使目标不同',
  capacity: '实体容量不足',
  craft: '合成跳过',
}
function csv(name: string, rows: (string | number | undefined)[][]) {
  download(
    new Blob(['\ufeff' + rows.map((r) => r.join(',')).join('\r\n')], { type: 'text/csv' }),
    name + '.csv',
  )
}

function FrequencyMap({ report }: { report: SeedReport }) {
  const { frequencies, trials } = report
  const [chosen, setChosen] = useState(0)
  const [zIndex, setZIndex] = useState(0)
  const levels = useMemo(
    () => [...new Set(frequencies.map((f) => f.pos[1]))].sort((a, b) => b - a),
    [report],
  )
  const layer = useMemo(
    () =>
      frequencies
        .filter((f) => f.pos[1] === levels[zIndex])
        .sort(
          (a, b) => Math.abs(a.count - trials.length / 2) - Math.abs(b.count - trials.length / 2),
        ),
    [report, zIndex, levels],
  )
  const focus = layer[chosen]
  if (!focus) return null
  const [x, y, z] = focus.pos
  const percent = (n: number) => +((100 * n) / trials.length).toFixed(1) + '%'
  const bounds = layer.reduce(
    (r, { pos: p }) => [
      Math.min(r[0], p[0]),
      Math.max(r[1], p[0]),
      Math.min(r[2], p[2]),
      Math.max(r[3], p[2]),
    ],
    [x, x, z, z],
  )
  const width = bounds[1] - bounds[0] + 1,
    height = bounds[3] - bounds[2] + 1
  const side = Math.min(25, Math.max(5, width, height))
  const left = width > side ? x - 12 : bounds[0] - Math.floor((side - width) / 2)
  const top = height > side ? z - 12 : bounds[2] - Math.floor((side - height) / 2)
  return (
    <section className="damageMap">
      <div className="seedLine">
        <b>爆炸破坏频率</b>
        <select
          aria-label="爆坑高度"
          value={zIndex}
          onChange={(e) => {
            setZIndex(+e.target.value)
            setChosen(0)
          }}
        >
          {levels.map((n, i) => (
            <option key={n} value={i}>
              Y = {n}
            </option>
          ))}
        </select>
        <button
          onClick={() =>
            csv('blast-' + report.config.tick + 'gt', [
              ['x', 'y', 'z', 'hits', 'trials'],
              ...frequencies.map((f) => [...f.pos, f.count, trials.length]),
            ])
          }
        >
          坐标 CSV
        </button>
      </div>
      <svg role="img" aria-label="爆坑俯视图" viewBox={'0 0 ' + side + ' ' + side}>
        {layer.map(({ pos: p, count }, i) => {
          const a = p[0] - left,
            b = p[2] - top
          if (a < 0 || b < 0 || a >= side || b >= side) return null
          return (
            <rect
              key={i}
              x={a + 0.04}
              y={b + 0.04}
              width=".92"
              height=".92"
              rx=".12"
              fill="#5d45d7"
              fillOpacity={0.12 + (0.88 * count) / trials.length}
              stroke={chosen === i ? '#ff9d21' : 'none'}
              strokeWidth=".1"
              onClick={() => setChosen(i)}
            >
              <title>
                {p.join(', ')} · {percent(count)}
              </title>
            </rect>
          )
        })}
      </svg>
      <div className="seedLine">
        <button
          aria-label="上一个坐标"
          onClick={() => setChosen((chosen + layer.length - 1) % layer.length)}
        >
          ‹
        </button>
        <b>
          {x}, {y}, {z} · {focus.count}/{trials.length} ({percent(focus.count)})
        </b>
        <button aria-label="下一个坐标" onClick={() => setChosen((chosen + 1) % layer.length)}>
          ›
        </button>
      </div>
      <p>
        向右为 +X，向下为 +Z。颜色越深，经历破坏的样本越多。点击格子查看，箭头按接近 50%
        的顺序浏览。{Math.max(width, height) > side && '仅显示选中格附近 25 × 25 格。'}
      </p>
    </section>
  )
}

function Results({ report, save }: { report: SeedReport; save: (seed: number) => void }) {
  const { trials, config } = report
  const [failuresOnly, filter] = useState(false)
  const failures = trials.filter((t) => t.differences)
  const warned = trials.filter((t) => t.warnings.length)
  const destroyed = trials.map((t) => t.destroyed)
  const rows = failuresOnly ? failures : trials
  return (
    <div data-seed-results={trials.length}>
      <div className="seedLine">
        <b>
          {config.tick} gt · {trials.length} 次实验
        </b>
        <button
          onClick={() =>
            csv('seeds-' + config.tick + 'gt', [
              [
                'seed',
                'tick',
                'blasts',
                'destroyed',
                'remaining',
                'differences',
                'firstX',
                'firstY',
                'firstZ',
                'warnings',
              ],
              ...trials.map((t) => [
                t.seed,
                config.tick,
                t.blasts,
                t.destroyed,
                t.remaining,
                t.differences,
                ...(t.first ?? ['', '', '']),
                t.warnings.join('|'),
              ]),
            ])
          }
        >
          结果 CSV
        </button>
      </div>
      <p>
        本批从种子 {config.start} 开始，{config.stride === 1 ? '连续取样' : '分散取样'}
        。结果保留实验开始时的操作记录。
      </p>
      {config.goal && (
        <>
          <strong>
            满足条件 {trials.length - failures.length}/{trials.length} · 未满足 {failures.length}
          </strong>
          <progress value={trials.length - failures.length} max={trials.length} />
          <p>
            {config.goal.mode === 'clear' ? '清空' : '复位'} · {config.goal.from.join(', ')}
            {config.goal.to && ' 至 ' + config.goal.to.join(', ')}
          </p>
        </>
      )}
      <p>
        每次炸毁 {Math.min(...destroyed)}–{Math.max(...destroyed)} 格，平均{' '}
        {(destroyed.reduce((a, b) => a + b, 0) / trials.length).toFixed(1)} 格。
      </p>
      {!!warned.length && (
        <p className="simWarning">{warned.length} 次需复核，已计入统计。展开样本可查看原因。</p>
      )}
      {!!report.frequencies.length && <FrequencyMap report={report} />}
      <div className="seedLine">
        <b>单次回放</b>
        {!!failures.length && (
          <label>
            <input
              type="checkbox"
              checked={failuresOnly}
              onChange={(e) => filter(e.target.checked)}
            />{' '}
            仅未满足
          </label>
        )}
      </div>
      <div className="trialRows">
        {rows.map((t) => (
          <div key={t.seed} data-trial={t.seed}>
            <div className="seedLine">
              <b>{t.seed}</b>
              {config.goal && (
                <span className={t.differences ? 'miss' : 'pass'}>
                  {t.differences ? '未满足' : '满足'}
                </span>
              )}
              <button onClick={() => save(t.seed)}>另存 .lens</button>
            </div>
            <span>
              爆炸 {t.blasts} 次 · 破坏 {t.destroyed} 格
              {t.remaining !== undefined && ' · 剩余 ' + t.remaining + ' 格'}
            </span>
            {t.first && (
              <div>
                差异 {t.differences} 格 · 例 {t.first.join(', ')}
              </div>
            )}
            {!!t.warnings.length && (
              <details>
                <summary>需复核</summary>
                {t.warnings.map((k) => (
                  <p key={k}>{warningLabels[k] ?? k}</p>
                ))}
              </details>
            )}
          </div>
        ))}
      </div>
      <p>另存会复制投影和完整时间轴，不改变当前回放。分享前请检查容器和实体数据。</p>
    </div>
  )
}

type Props = {
  run: Session
  throwChoice: ThrowChoice
  scopeOpen: boolean
  save: (record: Recording) => void
}
export function SeedPanel({ run, throwChoice, scopeOpen, save }: Props) {
  // A long experiment can stay open while the main timeline plays.
  // Do not redraw hundreds of sample rows on every game tick.
  const active = useSyncExternalStore(run.subscribe, () => {
    const s = run.snapshot()
    return s.running || s.stepping ? 'busy' : s.ready ? s.tick + '/' + s.end : 'loading'
  })
  const { end, tick } = run.snapshot()
  const [start, setStart] = useState(String(run.seed ?? 0))
  const [count, setCount] = useState('16')
  const [target, setTarget] = useState<string>()
  const [mode, setMode] = useState(run.explosions ? 'stats' : 'restore')
  const [from, setFrom] = useState(''),
    [to, setTo] = useState('')
  const [consecutive, setConsecutive] = useState(false)
  const [completed, setCompleted] = useState<number>()
  const [result, setResult] = useState<{ report: SeedReport; record: Recording }>()
  const [error, fail] = useState('')
  const task = useRef<Worker | null>(null)
  const busy = completed !== undefined
  const stop = () => {
    task.current?.terminate()
    task.current = null
    setCompleted(undefined)
  }
  useEffect(() => {
    setStart(String(run.seed ?? 0))
    setMode(run.explosions ? 'stats' : 'restore')
    setTarget(undefined)
    setResult(undefined)
    setCompleted(undefined)
    fail('')
    return () => {
      task.current?.terminate()
      task.current = null
    }
  }, [run])
  const gt = target ?? String(end || 100)
  const config: SeedOptions = {
    start: /^\d+$/.test(start) ? +start : NaN,
    count: /^\d+$/.test(count) ? +count : NaN,
    tick: /^\d+$/.test(gt) ? +gt : NaN,
    stride: consecutive ? 1 : spread,
    goal:
      mode === 'stats'
        ? undefined
        : {
            mode: mode === 'clear' ? 'clear' : 'restore',
            from: point(from),
            to: to.trim() ? point(to) : undefined,
          },
  }
  let invalid = ''
  try {
    seedList(config)
  } catch (e) {
    invalid = (e as Error).message
  }
  async function begin() {
    fail('')
    setResult(undefined)
    try {
      const snapshot = run.seedSnapshot()
      const worker = simulationWorker()
      task.current = worker
      setCompleted(0)
      const record = await run.recording(throwChoice, scopeOpen)
      if (task.current !== worker) return
      worker.onmessage = ({ data }) => {
        if (task.current !== worker) return
        if (data.error) {
          fail(data.error)
          stop()
        } else if (data.report) {
          setResult({ report: data.report, record })
          stop()
        } else setCompleted(data.completed)
      }
      worker.onerror = () => {
        if (task.current === worker) {
          fail('种子实验中断。')
          stop()
        }
      }
      worker.postMessage({ ...snapshot, type: 'seeds', config })
    } catch (e) {
      fail(String(e))
      stop()
    }
  }
  return (
    <details className="placement seedLab">
      <summary>多种子实验</summary>
      <div className="originFields">
        <p>从 0 gt 重放相同操作，包含时间轴中已记录的后续操作。实验在独立线程中运行。</p>
        <fieldset disabled={busy}>
          <div className="originAxes">
            <label>
              起始种子
              <input inputMode="numeric" value={start} onChange={(e) => setStart(e.target.value)} />
            </label>
            <label>
              样本数
              <input inputMode="numeric" value={count} onChange={(e) => setCount(e.target.value)} />
            </label>
            <label>
              检查刻 (gt)
              <input inputMode="numeric" value={gt} onChange={(e) => setTarget(e.target.value)} />
            </label>
          </div>
          <div className="seedLine">
            <select
              aria-label="种子取样方式"
              value={+consecutive}
              onChange={(e) => setConsecutive(!!+e.target.value)}
            >
              <option value={0}>分散取样</option>
              <option value={1}>连续种子</option>
            </select>
            <button onClick={() => setTarget(String(tick))}>用当前刻</button>
            <button onClick={() => setTarget(String(end))}>用末刻</button>
          </div>
          <select aria-label="实验条件" value={mode} onChange={(e) => setMode(e.target.value)}>
            <option value="stats">仅统计爆炸和破坏频率</option>
            <option value="clear">指定区域已清空</option>
            <option value="restore">指定区域已复位</option>
          </select>
          {mode !== 'stats' && (
            <>
              <div className="seedPoints">
                <label>
                  起点 X,Y,Z
                  <input
                    placeholder="6,1,7"
                    value={from}
                    onChange={(e) => setFrom(e.target.value)}
                  />
                </label>
                <label>
                  终点 X,Y,Z
                  <input
                    placeholder="留空检查单格"
                    value={to}
                    onChange={(e) => setTo(e.target.value)}
                  />
                </label>
              </div>
              <p>
                投影局部坐标，包含两端。
                {mode === 'clear'
                  ? '检查刻末不能有方块或流体。'
                  : '对比首个操作前的方块、状态、信号和已知库存。忽略实体和待执行事件。'}
              </p>
            </>
          )}
        </fieldset>
        {!run.explosions && mode === 'stats' && (
          <p className="simWarning">本轮未开启爆炸破坏，可选择区域复位或清空检查。</p>
        )}
        {invalid && <p className="simWarning">{invalid}</p>}
        {error && <p className="simWarning">{error}</p>}
        {busy ? (
          <>
            <progress max={+count} value={completed} />
            <button onClick={stop}>
              停止实验 · {completed}/{count}
            </button>
          </>
        ) : (
          <button
            className="primary wide"
            disabled={
              !!invalid ||
              active === 'loading' ||
              active === 'busy' ||
              (!run.explosions && mode === 'stats')
            }
            onClick={begin}
          >
            开始实验
          </button>
        )}
        {active === 'busy' && <p>请先暂停模拟。</p>}
        {result && (
          <Results
            report={result.report}
            save={(seed) => save(seededRecording(result.record, seed, result.report.config.tick))}
          />
        )}
      </div>
    </details>
  )
}
