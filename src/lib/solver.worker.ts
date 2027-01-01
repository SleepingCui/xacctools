// 在独立线程里运行反推 / 等效组合，避免大物量时锁住界面。
import type { WorkerRequest, WorkerResponse } from './protocol'
import { xaccEquivalents, xaccReverseSearch } from './solver'

interface WorkerScope {
  onmessage: ((event: MessageEvent<WorkerRequest>) => void) | null
  postMessage: (message: WorkerResponse) => void
}

const scope = self as unknown as WorkerScope

scope.onmessage = (event: MessageEvent<WorkerRequest>) => {
  const request = event.data
  try {
    if (request.kind === 'reverse') {
      scope.postMessage({
        id: request.id,
        kind: 'reverse',
        result: xaccReverseSearch(request.input, request.locale),
      })
    } else {
      scope.postMessage({
        id: request.id,
        kind: 'equivalents',
        result: xaccEquivalents(request.input, request.maxSolutions, request.locale),
      })
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    scope.postMessage({ id: request.id, kind: 'error', message })
  }
}
