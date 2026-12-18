import type { GenerationSettingsSnapshot } from '../backends/imageGen';
import type { Task, TaskQueueService } from './TaskQueueService';
import type { AgentJobRecord } from './agent/agentJobs';
import { startAgentJob, type AgentJobHandle } from './agentJobsApp';
import { remainingImageCount } from './queueWorkerPool';

type Generation = ReturnType<NonNullable<AgentJobRecord['generation']>>;

// queue_edit 한 번의 실제 삽입분. 큐를 다시 쌓는 동안의 임시 제거는 progress가 오기 전에 끝난다.
export class AgentGenerationJob {
  private handle?: AgentJobHandle;
  private tasks = new Set<Task>();
  private files: NonNullable<Generation['files']> = [];
  private project = '';
  private started = false;
  private total = 0;
  private failed = 0;
  private cancelled = 0;
  private skipped = 0;
  private remaining = 0;

  constructor(private readonly queue: TaskQueueService) {}

  get jobId() { return this.handle?.jobId; }
  get images() { return this.total; }

  async batch<T>(snapshot: GenerationSettingsSnapshot, run: () => Promise<T>): Promise<T> {
    this.queue.agentReservations.set(snapshot, this.add);
    try {
      return await this.queue.withProgressBatch(run);
    } finally {
      this.queue.agentReservations.delete(snapshot);
      if (this.handle) {
        for (const event of ['progress', 'start', 'stop']) this.queue.addEventListener(event, this.update);
        this.update();
      }
    }
  }

  private add = (task: Task) => {
    if (!this.handle) {
      const entry = startAgentJob('queue_edit', { exclusive: false, generation: this.describe });
      if (!entry.ok) return;
      this.handle = entry.job;
      this.project = task.params.session.name;
      this.started = this.queue.isRunning();
    }
    task.agentJobId = this.handle.jobId;
    this.tasks.add(task);
    this.total += task.total;
    const previous = task.params.onComplete;
    task.params.onComplete = (path) => {
      previous?.(path);
      const { scene } = task.params;
      // 저장 폴더 전체 경로 대신 image_view가 받는 씬·파일 이름만 남긴다.
      this.files.push({ scene: scene.name, type: scene.type, name: path.split(/[\\/]/).pop()! });
    };
  };

  private update = () => {
    const job = this.handle!;
    this.started ||= this.queue.isRunning();
    let done = 0, skipped = 0, failed = 0, cancelled = 0;
    for (const task of this.tasks) {
      done += task.done;
      skipped += task.skipped ?? 0;
      if (!(task.id! in this.queue.taskSet)) {
        if (task.failedRemainder) failed += remainingImageCount(task);
        else cancelled += remainingImageCount(task);
      }
    }
    this.skipped = skipped;
    this.failed = failed;
    this.cancelled = cancelled;
    this.remaining = this.total - done - skipped - failed - cancelled;
    job.progress(done, this.total, 'images');
    if (this.remaining > 0) return;
    for (const event of ['progress', 'start', 'stop']) this.queue.removeEventListener(event, this.update);
    this.tasks.clear();
    if (failed || skipped) job.finish('failed', { error: '생성 실패 또는 건너뛴 이미지가 있습니다.' });
    else if (cancelled) job.finish('cancelled');
    else job.finish('done');
  };

  // 조회할 때만 앞선 예약을 포함해 마지막 대상까지 계산한다. 뒤의 무관한 예약은 제외한다.
  private estimateSeconds(): number | null {
    let elapsed = 0, left = this.remaining;
    for (const task of this.queue.queue) {
      if (!task) continue;
      const count = remainingImageCount(task);
      if (!count) continue;
      const estimator = this.queue.timeEstimators[task.cls];
      if (!estimator.samples.some((v) => v !== undefined)) return null;
      elapsed += estimator.estimateMean() * count;
      if (this.tasks.has(task)) left -= count;
      if (!left) return Math.ceil(elapsed / this.queue.boostWorkerCount() / 1000);
    }
    return null;
  }

  private describe = (offset?: number): Generation => {
    const running = this.remaining > 0 && this.queue.isRunning();
    const end = offset === undefined ? 0 : offset + 20;
    return {
      project: this.project,
      phase: !this.remaining ? 'finished' : running ? 'running' : this.started ? 'paused' : 'queued',
      ...(this.remaining && !running && this.started ? { pauseReason: this.queue.pauseReason } : {}),
      remaining: this.remaining,
      failed: this.failed,
      skipped: this.skipped,
      cancelled: this.cancelled,
      etaSeconds: !this.remaining ? 0 : running && offset !== undefined ? this.estimateSeconds() : null,
      ...(offset === undefined ? {} : {
        files: this.files.slice(offset, end),
        ...(end < this.files.length ? { nextOffset: end } : {}),
      }),
    };
  };
}
