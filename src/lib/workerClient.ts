import type { WorkerRequest, WorkerResponse } from './protocol'
import { translate } from './i18n'

type JobRequest = Omit<Extract<WorkerRequest, { kind: 'reverse' }>, 'id'> | Omit<Extract<WorkerRequest, { kind: 'equivalents' }>, 'id'>

/** 一个任务对应一个 Worker：新任务会先终止旧任务，结束后 Worker 立即销毁。 */
export class SolverWorkerClient {
  private worker: Worker | null = null
  private sequence = 0
  private finishCurrent: ((value: WorkerResponse | null) => void) | null = null

  run(request: JobRequest): Promise<WorkerResponse | null> {
    this.cancel()
    const id = ++this.sequence
    return new Promise((resolve, reject) => {
      let worker: Worker
      try {
        worker = new Worker(new URL('./solver.worker.ts', import.meta.url), { type: 'module' })
      } catch (error) {
        reject(error instanceof Error ? error : new Error(String(error)))
        return
      }
      this.worker = worker
      let settled = false
      const finish = (value: WorkerResponse | null): void => {
        if (settled) return
        settled = true
        if (this.finishCurrent === finish) this.finishCurrent = null
        if (this.worker === worker) {
          this.worker = null
          this.sequence += 1
        }
        worker.onmessage = null
        worker.onerror = null
        worker.onmessageerror = null
        worker.terminate()
        resolve(value)
      }
      this.finishCurrent = finish
      worker.onmessage = (event: MessageEvent<WorkerResponse>) => {
        if (event.data.id !== id) return
        finish(event.data)
      }
      worker.onerror = (event) => {
        if (event.message) event.preventDefault()
        finish({
          id,
          kind: 'error',
          message: event.message || translate(request.locale, 'common.workerCrashed'),
        })
      }
      worker.onmessageerror = () =>
        finish({ id, kind: 'error', message: translate(request.locale, 'common.workerUnreadable') })
      worker.postMessage({ ...request, id } satisfies WorkerRequest)
    })
  }

  cancel(): void {
    this.sequence += 1
    const finish = this.finishCurrent
    this.finishCurrent = null
    if (finish) finish(null)
    const worker = this.worker
    this.worker = null
    if (worker) {
      worker.onmessage = null
      worker.onerror = null
      worker.onmessageerror = null
      worker.terminate()
    }
  }
}
