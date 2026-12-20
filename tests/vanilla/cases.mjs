// Deterministic, self-contained circuits. The exact JSON is hashed by the capture runner.
export function cases() {
  let seed = 0x26_04_12_14
  const rand = (n) =>
    Math.floor(((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296) * n)
  const plan = []
  const directions = ['west', 'north', 'east', 'south']
  function build(group, label, turn = 0, end = 100) {
    const n = plan.length,
      col = Math.floor(n / 32)
    const c = {
      group,
      name: group + '_' + label,
      origin: [((col % 7) - 3) * 16, 20 + (n % 32) * 9, (Math.floor(col / 7) - 2) * 16],
      cells: [],
      inputs: [],
      end,
    }
    plan.push(c)
    function add(id, x, z, state = {}, y = 1, count = 0) {
      state = { ...state }
      for (let i = 0; i < turn; i++) [x, z] = [15 - z, x]
      if (state.facing && directions.includes(state.facing))
        state.facing = directions[(directions.indexOf(state.facing) + turn) % 4]
      for (const k of Object.keys(state)) state[k] = String(state[k])
      const spec =
        id +
        (Object.keys(state).length
          ? '[' +
            Object.entries(state)
              .map((p) => p.join('='))
              .join(',') +
            ']'
          : '')
      return (
        c.cells.push({
          id,
          pos: [x, y, z],
          state,
          spec,
          count,
          watch: !['stone', 'glass'].includes(id),
        }) - 1
      )
    }
    const lever = (x, z, times, y = 1) => {
      const i = add('lever', x, z, { face: 'floor', facing: 'north', powered: false }, y)
      for (let t of times) c.inputs.push([t, i])
    }
    const rep = (x, z, delay = 1, facing = 'west') =>
      add('repeater', x, z, { facing, delay, locked: false, powered: false })
    const cmp = (x, z, mode = 'compare', facing = 'west') =>
      add('comparator', x, z, { facing, mode, powered: false })
    const wire = (x, z, y = 1) =>
      add(
        'redstone_wire',
        x,
        z,
        { east: 'side', south: 'side', west: 'side', north: 'side', power: 0 },
        y,
      )
    const obs = (x, z, facing = 'west') => add('observer', x, z, { facing, powered: false })
    const lamp = (x, z) => add('redstone_lamp', x, z, { lit: false })
    const floor = () => {
      const used = new Set(c.cells.map((b) => b.pos.join()))
      for (const {
        pos: [x, y, z],
      } of c.cells.slice())
        if (y === 1 && !used.has([x, 0, z].join())) {
          let a = x,
            b = z
          for (let i = 0; i < turn; i++) [a, b] = [b, 15 - a]
          add('stone', a, b, {}, 0)
        }
      if (new Set(c.cells.map((b) => b.pos.join())).size !== c.cells.length) throw Error(c.name)
      c.inputs.sort((a, b) => a[0] - b[0])
    }
    return { add, lever, rep, cmp, wire, obs, lamp, floor }
  }
  for (let turn = 0; turn < 4; turn++) {
    for (let delay = 1; delay <= 4; delay++)
      for (const len of [1, 2, 3, 4, 5, 6, 7, 8, 9, 13]) {
        const { lever, rep, lamp, floor } = build('delay', [turn, delay, len], turn)
        lever(3, 4, [5, 5 + len, 42, 60])
        rep(4, 4, delay)
        lamp(5, 4)
        floor()
      }
    for (const group of ['lock', 'compare', 'subtract', 'handoff'])
      for (let dt = -10; dt <= 10; dt++) {
        const { add, lever, rep, cmp, wire, obs, lamp, floor } = build(group, [turn, dt], turn)
        if (group === 'handoff') {
          lever(7, 5, [20, 28, 60, 68])
          lever(8, 4, [20 + dt, 28 + dt, 60 + dt, 68 + dt])
          add('redstone_wall_torch', 5, 2, { facing: 'west', lit: true })
          add('repeater', 4, 2, { facing: 'east', delay: 2, locked: false, powered: true })
          cmp(6, 5, 'compare', 'east')
          cmp(9, 4)
          obs(6, 4, 'south')
          obs(9, 3, 'south')
          rep(5, 5, 1, 'east')
          rep(10, 4)
          for (let x = 6; x <= 9; x++) {
            add(x === 6 || x === 9 ? 'stone' : 'glass', x, 2)
            wire(x, 2, 2)
          }
          add('stone', 6, 3)
          wire(6, 3, 2)
        } else {
          lever(3, 6, [20, 30, 60, 76])
          lever(6, 3, [20 + dt, 30 + dt, 60 + dt, 76 + dt])
          if (group === 'lock') {
            rep(4, 6)
            rep(5, 6)
            rep(6, 6, 3)
            rep(6, 4, 1, 'north')
            rep(6, 5, 1, 'north')
          } else {
            wire(4, 6)
            wire(5, 6)
            wire(6, 4)
            wire(6, 5)
            cmp(6, 6, group)
          }
          rep(7, 6, 1)
          lamp(8, 6)
        }
        floor()
      }
    for (let len = 1; len <= 10; len++) {
      for (const id of [
        'piston',
        'sticky_piston',
        'dropper',
        'dispenser',
        'waxed_copper_bulb',
        'observer',
        'redstone_wall_torch',
      ]) {
        const { add, lever, rep, obs, lamp, floor } = build(id, [turn, len], turn)
        lever(3, 6, [10, 10 + len, 44, 62])
        if (id.includes('piston')) {
          add(id, 4, 6, { facing: 'east', extended: false })
          add('stone', 5, 6)
        } else if (id === 'dropper' || id === 'dispenser') {
          add(id, 4, 6, { facing: 'east', triggered: false }, 1, 8)
          if (id === 'dropper') add('barrel', 5, 6, { facing: 'up', open: false })
        } else if (id === 'observer') {
          obs(4, 6)
          obs(5, 6)
          lamp(6, 6)
        } else if (id === 'waxed_copper_bulb') {
          add(id, 4, 6, { powered: false, lit: false })
          obs(5, 6)
          lamp(6, 6)
        } else {
          add('stone', 4, 6)
          add('redstone_wall_torch', 5, 6, { facing: 'east', lit: true })
          add('repeater', 6, 6, { facing: 'west', powered: true, delay: 2, locked: false })
        }
        floor()
      }
    }
    for (const id of ['piston', 'dropper', 'dispenser']) {
      const { add, lever, floor } = build('qc', [id, turn], turn)
      add(
        id,
        5,
        5,
        { facing: 'east', ...(id === 'piston' ? { extended: false } : { triggered: false }) },
        1,
        id === 'piston' ? 0 : 4,
      )
      add('glass', 4, 5)
      lever(4, 5, [10, 30, 45, 60], 2)
      // The side lever notifies the device while quasi power is applied.
      lever(5, 4, [15, 17, 36, 38, 50, 52, 64, 66])
      floor()
    }
    for (const gap of [4, 5, 6, 7, 8, 9, 10]) {
      const { add, lever, floor } = build('burnout', [turn, gap], turn, 290)
      lever(
        3,
        6,
        Array.from({ length: 10 }, (_, i) => [6 + i * gap, 8 + i * gap])
          .flat()
          .concat([264, 272]),
      )
      add('stone', 4, 6)
      add('redstone_wall_torch', 5, 6, { facing: 'east', lit: true })
      floor()
    }
    for (const dt of [-5, -4, -3, -2, -1, 0, 1, 2, 3, 4, 5]) {
      const { add, lever, floor } = build('hopper', [turn, dt], turn)
      lever(3, 6, [10, 17, 35, 44, 60, 67])
      lever(5, 5, [14 + dt, 25 + dt, 38 + dt, 49 + dt])
      add('dropper', 4, 6, { facing: 'east', triggered: false }, 1, 8)
      add('hopper', 5, 6, { facing: 'east', enabled: true })
      add('barrel', 6, 6, { facing: 'up', open: false })
      floor()
    }
  }
  for (let n = 0; n < 512; n++) {
    const { add, lever, cmp, rep, obs, wire, lamp, floor } = build('random', n, rand(4), 132)
    function inputs() {
      let t = 5
      return Array.from({ length: 8 }, () => (t += rand(10) + 1))
    }
    lever(2, 7, inputs())
    const branch = rand(5) + 5
    lever(branch, 4, inputs())
    rep(branch, 5, 1 + rand(4), 'north')
    rep(branch, 6, 1 + rand(4), 'north')
    for (let x = 3; x <= 11; x++) {
      const variant = x === branch ? rand(3) : rand(7)
      if (variant === 0 || variant === 3) rep(x, 7, 1 + rand(4))
      else if (variant < 3) cmp(x, 7, variant === 1 ? 'compare' : 'subtract')
      else if (variant === 4) obs(x, 7)
      else if (variant === 5) wire(x, 7)
      else add('waxed_copper_bulb', x, 7, { lit: false, powered: false })
    }
    lamp(12, 7)
    floor()
  }
  // Change nonzero comparator output without changing the powered bit.
  for (let turn = 0; turn < 4; turn++) {
    for (const mode of ['compare', 'subtract'])
      for (let dt = -10; dt <= 10; dt++) {
        const { lever, cmp, wire, obs, lamp, floor } = build(
          'analogObserver',
          [turn, mode, dt],
          turn,
        )
        lever(2, 6, [20, 48])
        lever(5, 5, [26 + dt, 40 + dt])
        wire(3, 6)
        wire(4, 6)
        wire(5, 6)
        cmp(6, 6, mode)
        obs(7, 6)
        lamp(8, 6)
        floor()
      }
    for (const mode of ['compare', 'subtract'])
      for (const dt of [-3, -2, -1, 0, 1, 2, 3]) {
        const { lever, cmp, wire, rep, lamp, floor } = build('decay', [turn, mode, dt], turn, 154)
        lever(3, 6, [10, 14, 43, 50])
        lever(6, 4, [20 + dt, 30 + dt, 63 + dt, 69 + dt])
        rep(6, 5, 1, 'north')
        wire(4, 6)
        wire(5, 6)
        cmp(6, 6, mode)
        wire(7, 6)
        wire(7, 7)
        cmp(6, 7, 'compare', 'east')
        wire(5, 7)
        lamp(8, 6)
        floor()
      }
    for (const material of ['stone', 'glass'])
      for (const reverse of [false, true]) {
        const { add, lever, wire, lamp, floor } = build('stairs', [turn, material, reverse], turn)
        wire(4, 6)
        add(material, 5, 6)
        wire(5, 6, 2)
        add('stone', 6, 6)
        if (reverse) {
          lever(6, 6, [8, 20], 2)
          lamp(3, 6)
        } else {
          lever(3, 6, [8, 20])
          add('redstone_lamp', 6, 6, { lit: false }, 2)
        }
        floor()
      }
  }
  for (let n = 0; n < 256; n++) {
    const { lever, cmp, rep, obs, wire, lamp, floor } = build('randomLoop', n, rand(4), 150)
    const input = () => {
      let t = 3
      return Array.from({ length: 8 }, () => (t += 1 + rand(13)))
    }
    lever(3, 5, input())
    lever(10, 7, input())
    for (let z of [5, 7]) {
      const dir = z === 5 ? 'west' : 'east'
      for (let x of [4, 9]) wire(x, z)
      for (let x = 5; x <= 8; x++) {
        const k = rand(6)
        if (k < 2) rep(x, z, 1 + rand(4), dir)
        else if (k < 4) cmp(x, z, k === 2 ? 'compare' : 'subtract', dir)
        else if (k === 4) obs(x, z, dir)
        else wire(x, z)
      }
    }
    wire(4, 6)
    wire(9, 6)
    lamp(3, 7)
    lamp(10, 5)
    floor()
  }
  for (const id of [
    'oak_pressure_plate',
    'stone_pressure_plate',
    'heavy_weighted_pressure_plate',
    'light_weighted_pressure_plate',
  ]) {
    for (const speed of [0, 0.08, 0.16, 0.24]) {
      const { add, lamp, floor } = build('plate', [id, speed])
      add(id, 5, 5, id.includes('weighted') ? { power: 0 } : { powered: false })
      lamp(5, 6)
      for (let x = 6; x <= 13; x++) add('stone', x, 5, {}, 0)
      plan.at(-1).item = [5.5, 1.01, 5.5, speed, 0, 0]
      floor()
    }
  }
  for (let lock of [-4, -2, -1, 0, 1, 2, 3, 4, 6, 8]) {
    const { lever, add, floor } = build('eject', [lock])
    lever(4, 6, [10, 16, 40, 48, 66, 70], 2)
    add('stone', 4, 6)
    add('dropper', 5, 6, { facing: 'east', triggered: false }, 2, 8)
    add('hopper', 6, 6, { facing: 'east', enabled: true })
    add('barrel', 7, 6, { facing: 'up', open: false })
    lever(6, 5, [14 + lock, 19 + lock, 44 + lock, 49 + lock])
    for (let [x, z] of [
      [7, 6],
      [6, 5],
      [6, 7],
    ])
      if (z !== 5) add('glass', x, z, {}, 2)
    add('glass', 6, 6, {}, 3)
    floor()
  }
  // Separate sky columns above the other tests.
  for (const inverted of [true, false])
    for (const width of [0, 1, 3, 5]) {
      const { add, obs, lamp, floor } = build('sky', [inverted, width], 0, 90)
      const i = plan.length
      plan.at(-1).origin = [(i % 8) * 16, 312, 80]
      add('daylight_detector', 6, 6, { inverted, power: 0 })
      obs(7, 6)
      lamp(8, 6)
      for (let a = 0; a < width; a++)
        for (let b = 0; b < width; b++)
          add('stone', 6 + a - (width >> 1), 6 + b - (width >> 1), {}, 2)
      floor()
    }
  // Two levers, two dust, one comparator, a downstream consumer. No feedback.
  for (const consumer of ['observer', 'wire']) {
    const { lever, wire, cmp, obs, floor } = build('reduced', consumer)
    lever(3, 6, [4, 32])
    lever(5, 5, [12, 22])
    wire(4, 6)
    wire(5, 6)
    cmp(6, 6)
    if (consumer === 'observer') obs(7, 6)
    else wire(7, 6)
    floor()
  }

  return plan
}
