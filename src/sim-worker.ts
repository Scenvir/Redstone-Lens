import { DebuggerCore } from './tracing'
import type { Request } from './circuit'
import { scanPositions, type Scan } from './scan'

import { traceTick } from './micro-replay'
import type { MicroQuery } from './micro'

const core = new DebuggerCore()
self.onmessage = ({ data }: MessageEvent<Request | Scan | MicroQuery>) => {
  try {
    if (data.type === 'micro') self.postMessage(traceTick(data))
    else if (data.type === 'scan') {
      for (const result of scanPositions(data)) self.postMessage(result)
    } else self.postMessage(core.request(data))
  } catch (err) {
    self.postMessage({ error: String(err) })
  }
}
