// AI 에이전트 덩어리 1 묶음 3 파트 3-6 — 이미지 포함 프로젝트 복제(project_create 의 source + includeImages: true — 옛 project_duplicate)를 실제 앱에 잇는 곳.
// 부르는 쪽은 agentWriteRuntime.ts 의 실행기 하나(넘기기만). 순수 정의는 models/agent/agentProjectCreate.ts(단계)·agentProjectDeepCopy.ts(문구).
//
// 사람 흐름과 같은 서비스 함수(BackupService 「복제 → 이미지 포함」의 sessionService.duplicateSessionDeep)를 쓰되 다른 점:
//   · 선택 인자(진행 알림·중단 — models/deepCopyHooks.ts)를 넘긴다. 사람 쪽 호출부는 넘기지 않아 종전과 같다.
//   · 화면을 막는 진행 창에 「중단」 단추와 실제 진행 수를 보인다(사람 쪽은 0/1 고정·중단 없음).
//   · 기다리지 않는다 — 복사를 시작하자마자 작업 번호로 답하고(긴 작업 등록부 models/agentJobsApp.ts), 끝맺음은 뒤에서 한다.
//   · 끝나도 사본을 열지 않는다(사람 쪽은 연다). 원본을 evict 하지 않는다(사람 쪽도 하지 않음).
//
// 시작 순서(3-5a 의 미포함 복제와 같은 틀 + 막는 화면에 맞춘 검사):
//   ① 진행 중 표시(만들기·복제와 공용 — agentProjectCreateApp) · 파일 복사 작업이 이미 도는 중이면 거절(그 작업 번호)
//   ② 「사람이 일하는 중」이면 거절 — project_open 의 projectOpenBlocker 그대로(확인·선택 창, 진행 창, 편집 창, 「크게 편집」, 입력 칸 초점,
//      사이클). 갑자기 화면을 진행 창으로 막지 않으려는 것.
//   ③ 원본 검사(없음·내부 프로젝트·바쁨) · 다른 창 잠금 · 원본의 예약 생성(대기 중·진행 중이면 「끝난 뒤 다시」)
//   ④ 원본 Session(이 창에 열려 있으면 그 객체, 아니면 get — evict 하지 않음) → 목록 재스캔(await)
//   ⑤ **같은 동기 구간(사이에 await 없음)**: 취소 → 원본·일하는 중·예약 다시 → 이름(없으면 제안)·목록(대소문자 무시)·물리 폴더·이름 규칙 →
//      작업 기록 → 진행 창 → 서비스의 복사 호출(기다리지 않음). 서비스는 첫 await 전에 사본 이름의 물리 폴더를 등록한다(ensureWorkspaceProject —
//      등록은 동기)이라 이 구간 뒤에 같은 이름이 끼어들지 못한다.
//   ⑥ 바로 답한다(changed false — 시작만 한 답은 「만들었습니다」 기록·알림을 남기지 않음).
// 끝맺음(어느 길로 끝나도 진행 창 닫기·진행 중 표시 내리기·작업 기록 끝맺음이 빠지지 않게 finally):
//   성공 = 원본 폴더로의 배치 확인(moveIntoFolder — 3-5a 와 같음) → 작업 done(결과에 created·listRevision) → 기록 한 줄 + 「만들었습니다」 알림.
//   중단 = 작업 cancelled → 중단 알림. 실패 = 작업 failed(사유) → 실패 알림. 사본은 서비스의 되감기가 지운다(여기서 따로 지우지 않음).
// 작업은 호출의 취소 신호(ctx.signal)에 묶이지 않는다 — 연결을 끄거나 권한 모드를 내려도 시작된 복사는 이어지고, 멈추는 길은 진행 창의
// 「중단」과 job_cancel(같은 중단 표시)뿐이다.
import { appState } from './AppService';
import { backend, sessionService, taskQueueService } from '.';
import { PROJECT_IMAGE_ROOTS, projectPath } from './projectPaths';
import {
  beginAgentProjectMaking,
  endAgentProjectMaking,
  errText,
  listNow,
  lockedElsewhere,
  moveIntoFolder,
  nameBlockedNow,
  sourceBlocked,
  suggestNow,
} from './agentProjectCreateApp';
import { projectOpenBlocker } from './agentProjectOpenApp';
import { requestAgentJobCancel, runningAgentJob, startAgentJob } from './agentJobsApp';
import type { AgentJobHandle } from './agentJobsApp';
import { recordAgentWorkspaceActivity, notifyAgentWorkspaceNotice } from './agentActivityApp';
import { AGENT_ACTIVITY_TEXT } from './agentActivity';
import { readAgentProjectList } from './agentProjectListApp';
import { isDeepCopyCancelled } from './deepCopyHooks';
import { agentProjectNameProblem } from './agent/agentProjectCreate';
import type {
  AgentProjectDeepDuplicateRequest,
  AgentProjectDeepStartOutcome,
  AgentProjectMakeOutcome,
  AgentProjectMakeRefusal,
} from './agent/agentProjectCreate';
import { DEEP_DUPLICATE_JOB_KIND, projectDeepDuplicateLabel } from './agent/agentProjectDeepCopy';
import type { AgentDeepCopyInspection } from './agent/agentProjectDeepCopy';
import { snapshotListRevision } from './agent/agentProjectList';
import type { ProgressDialog } from '../componenets/ProgressWindow';
import type { Session } from './types';

/** 진행 창을 다시 그리는 최소 간격(ms) — 작은 파일이 많으면 파일마다 그리기가 복사보다 비싸진다 */
export const DEEP_COPY_REDRAW_MS = 200;

const no = (refusal: AgentProjectMakeRefusal, detail?: string): AgentProjectDeepStartOutcome => ({
  ok: false,
  changed: false,
  refusal,
  ...(detail !== undefined ? { detail } : {}),
});

const fromMake = (o: AgentProjectMakeOutcome): AgentProjectDeepStartOutcome =>
  o.ok ? no('create-failed') : no(o.refusal, o.detail);

// ── 세기(준비 — 읽기만) ──

/**
 * 원본의 이미지 수·용량과 여유 공간. 서비스의 복사(copyDirRecursive)와 같은 범위를 같은 방법으로 센다: 뿌리마다 listFiles 가 던지면
 * (없음) 건너뛰고, 폴더마다 listFiles(파일+폴더)와 listFilesWithStats(파일만)로 파일·하위 폴더를 가른다 — 점으로 시작하는 항목도 그대로.
 * 아무것도 쓰지 않는다(ProjectSizeService.calculate 는 크기 사이드카를 써서 쓰지 않음). 하위 폴더를 읽지 못하면 던진다(복사도 같은 곳에서
 * 실패한다). 크기가 숫자가 아닌 파일이 있으면 bytes = null(용량 확인을 건너뜀). signal 이 abort 되면 그만두고 던진다.
 */
export async function inspectDeepCopyForAgent(source: string, signal?: AbortSignal): Promise<AgentDeepCopyInspection> {
  let files = 0;
  let bytes: number | null = 0;
  const stopIfCancelled = () => {
    if (signal?.aborted) throw new Error('호출이 취소되어 세기를 그만두었습니다');
  };
  const walk = async (dir: string): Promise<void> => {
    stopIfCancelled();
    const entries = await backend.listFiles(dir);
    if (!entries || entries.length === 0) return;
    const stats = await backend.listFilesWithStats(dir);
    const sizeOf = new Map<string, unknown>();
    for (const st of stats ?? []) sizeOf.set(st.name, st.size);
    for (const entry of entries) {
      if (sizeOf.has(entry)) {
        files += 1;
        const size = sizeOf.get(entry);
        bytes = bytes !== null && typeof size === 'number' && Number.isFinite(size) && size >= 0 ? bytes + size : null;
      } else {
        await walk(dir + '/' + entry);
      }
    }
  };
  for (const root of PROJECT_IMAGE_ROOTS) {
    stopIfCancelled();
    const src = projectPath(root, source);
    try {
      await backend.listFiles(src);
    } catch {
      continue; // 그 종류의 폴더가 없음(서비스도 건너뜀)
    }
    await walk(src);
  }
  let freeBytes: number | null = null;
  try {
    const free = await backend.getFreeSpace();
    freeBytes = typeof free === 'number' && Number.isFinite(free) ? free : null;
  } catch {
    freeBytes = null;
  }
  return { files, bytes, freeBytes };
}

// ── 시작 ──

/** 원본의 예약 생성(대기 중 + 진행 중)이 남아 있으면 사유, 없으면 null. 조회가 던지면 모름 → 거절(안전한 쪽). */
function queueBlocked(source: string): string | null {
  let snap: { remains: { [name: string]: number }; running: string | null };
  try {
    snap = taskQueueService.projectQueueSnapshot();
  } catch (e) {
    return `예약 상태를 확인하지 못함: ${errText(e)}`;
  }
  const remain = snap?.remains?.[source];
  if (typeof remain === 'number' && remain > 0) return `남은 ${remain}장`;
  if (snap?.running === source) return '진행 중';
  return null;
}

/** 이미지 포함 복제 시작(열지 않음, 원본을 evict 하지 않음). 던지지 않고 결과로 답한다. 복사는 답한 뒤에도 이어진다. */
export async function startDeepDuplicateForAgent(
  req: AgentProjectDeepDuplicateRequest,
  signal?: AbortSignal,
): Promise<AgentProjectDeepStartOutcome> {
  if (signal?.aborted) return no('cancelled');
  const running = runningAgentJob(DEEP_DUPLICATE_JOB_KIND);
  if (running) return no('job-running', running.jobId);
  if (!beginAgentProjectMaking()) return no('in-progress');
  // 복사를 넘겨받은 끝맺음(settle)이 진행 중 표시를 내린다 — 넘기기 전에 돌아가는 모든 길에서는 여기서 내린다
  let handedOff = false;
  try {
    return await startNow(req, signal, () => {
      handedOff = true;
    });
  } catch (e) {
    return no('create-failed', errText(e));
  } finally {
    if (!handedOff) endAgentProjectMaking();
  }
}

async function startNow(
  req: AgentProjectDeepDuplicateRequest,
  signal: AbortSignal | undefined,
  handOff: () => void,
): Promise<AgentProjectDeepStartOutcome> {
  const { source } = req;
  const busy = projectOpenBlocker();
  if (busy) return no('human-busy', busy);
  const first = sourceBlocked(source);
  if (first) return fromMake(first);
  try {
    if (await lockedElsewhere(source)) return no('other-window', source);
    if (req.name !== undefined && (await lockedElsewhere(req.name))) return no('other-window', req.name);
  } catch (e) {
    return no('lock-unknown', errText(e));
  }
  if (signal?.aborted) return no('cancelled');
  const queued = queueBlocked(source);
  if (queued) return no('queue-pending', queued);

  // 원본 Session — 이 창에 열려 있으면 그 객체 그대로(저장 전 편집 포함), 아니면 get(evict 하지 않음)
  const openNow = appState.curSession;
  let fetched: Session | undefined;
  if (!openNow || openNow.name !== source) {
    try {
      fetched = (await sessionService.get(source)) as Session | undefined;
    } catch (e) {
      return no('load-failed', errText(e));
    }
    if (!fetched) return no('load-failed');
  }
  try {
    await sessionService.update();
  } catch (e) {
    return no('rescan-failed', errText(e));
  }

  // ── 재스캔 뒤 같은 동기 구간: 검사 → 작업 기록·진행 창 → 서비스 시작(사이에 await 없음) ──
  if (signal?.aborted) return no('cancelled');
  const again = sourceBlocked(source);
  if (again) return fromMake(again);
  const busyNow = projectOpenBlocker();
  if (busyNow) return no('human-busy', busyNow);
  const queuedNow = queueBlocked(source);
  if (queuedNow) return no('queue-pending', queuedNow);
  const cur = appState.curSession;
  const live: Session | undefined = cur && cur.name === source ? cur : fetched;
  if (!live || live.name !== source) return no('load-failed');
  const list = listNow();
  const name = req.name ?? suggestNow(source, list);
  const blocked = nameBlockedNow(name, list);
  if (blocked) return fromMake(blocked);
  const problem = agentProjectNameProblem(name, list);
  if (problem) return no('bad-name', problem);
  const folder = sessionService.getFolderOf(source) ?? '';
  const total = Math.max(0, Math.floor(req.images.files));
  const started = startAgentJob(DEEP_DUPLICATE_JOB_KIND, { progress: { done: 0, total, unit: 'files' } });
  if (!started.ok) return no('job-running', started.runningJobId);
  const job = started.job;
  const view = deepCopyProgressView(source, total, job);
  view.show();
  let copying: Promise<void>;
  try {
    copying = sessionService.duplicateSessionDeep(live, name, {
      onProgress: view.progress,
      shouldCancel: view.shouldCancel,
    });
  } catch (e) {
    copying = Promise.reject(e);
  }
  // ── 동기 구간 끝 ── 여기부터는 서비스 안의 일. 끝맺음은 settle 이 맡는다(진행 중 표시도 그쪽이 내림).
  handOff();
  void settleDeepCopy(copying, { job, view, source, name, folder, images: req.images }).catch(() => {});
  return { ok: true, changed: false, jobId: job.jobId, name, folder, images: { files: req.images.files, bytes: req.images.bytes } };
}

// ── 진행 창 ──

export interface DeepCopyProgressView {
  show(): void;
  progress(copiedFiles: number): void;
  shouldCancel(): boolean;
  close(): void;
}

/**
 * 화면을 막는 진행 창(appState.progressDialog). 「중단」 = 작업 등록부의 중단 표시(job_cancel 과 같은 것)를 세운다. 중단을 받은 뒤에는
 * 단추를 숨긴다(ProgressWindow 의 약속). 지금 떠 있는 것이 우리 것일 때만 고치고 닫는다(다른 진행 창을 덮거나 닫지 않게).
 */
export function deepCopyProgressView(source: string, total: number, job: AgentJobHandle): DeepCopyProgressView {
  let shown: ProgressDialog | undefined;
  let closed = false;
  let done = 0;
  let lastAt = 0;
  let stopping = false;
  const render = () => {
    if (closed) return;
    if (shown !== undefined && appState.progressDialog !== shown) return;
    const bar = Math.max(total, done, 1);
    const d: ProgressDialog = stopping
      ? { text: AGENT_ACTIVITY_TEXT.duplicateStopping(source), done, total: bar }
      : { text: AGENT_ACTIVITY_TEXT.duplicateProgress(source), done, total: bar, onCancel };
    appState.setProgressDialog(d);
    // 넣은 객체가 아니라 **다시 읽은 값**을 기억한다 — progressDialog 는 MobX 의 깊은 관찰 칸이라 넣은 객체를 관찰 객체로 바꿔 담는다
    // (넣은 것과 읽은 것이 다른 객체). 넣은 객체로 견주면 「우리 것이 아님」으로 읽혀 진행이 멈춰 보이고 창이 닫히지 않는다.
    shown = appState.progressDialog;
  };
  function onCancel() {
    requestAgentJobCancel(job.jobId);
    stopping = true;
    render();
  }
  return {
    show: render,
    progress(copiedFiles) {
      done = copiedFiles;
      job.progress(copiedFiles, Math.max(total, copiedFiles), 'files');
      const t = Date.now();
      if (t - lastAt >= DEEP_COPY_REDRAW_MS || copiedFiles >= total) {
        lastAt = t;
        render();
      }
    },
    shouldCancel() {
      const c = job.shouldCancel();
      // job_cancel 로 온 중단도 진행 창에 보인다(단추 숨김)
      if (c && !stopping) {
        stopping = true;
        render();
      }
      return c;
    },
    close() {
      if (!closed && shown !== undefined && appState.progressDialog === shown) appState.setProgressDialog(undefined);
      closed = true;
      shown = undefined;
    },
  };
}

// ── 끝맺음 ──

interface SettleContext {
  job: AgentJobHandle;
  view: DeepCopyProgressView;
  source: string;
  name: string;
  folder: string;
  images: { files: number; bytes: number | null };
}

const listRevisionNow = (): string | null => {
  try {
    return snapshotListRevision(readAgentProjectList());
  } catch {
    return null;
  }
};

/** 복사가 끝난 뒤 — 어느 길로 끝나도 진행 창 닫기·진행 중 표시 내리기·작업 기록 끝맺음을 한다(그 순서 — 끝을 기다리던 호출이 곧바로 다음 일을 시작해도 막히지 않게). */
export async function settleDeepCopy(copying: Promise<void>, c: SettleContext): Promise<void> {
  let status: 'done' | 'failed' | 'cancelled' = 'failed';
  let error: string | undefined;
  let result: Record<string, unknown> | undefined;
  try {
    try {
      await copying;
      status = 'done';
    } catch (e) {
      if (isDeepCopyCancelled(e)) {
        status = 'cancelled';
        error = '중단 요청으로 그만두었습니다';
      } else {
        status = 'failed';
        error = errText(e);
      }
    }
    if (status === 'done') {
      // 서비스가 원본 폴더로 미리 등록하지만 사람 흐름과 같이 결과로 확인한다(실패는 던지지 않고 사유로)
      const moved = await moveIntoFolder(c.name, c.folder);
      const moveFailed = moved.moveError !== undefined;
      result = {
        created: { name: c.name, folder: moved.folder },
        source: c.source,
        images: { files: c.images.files, bytes: c.images.bytes },
        folderMoveFailed: moveFailed,
        ...(moveFailed ? { folderMoveError: moved.moveError } : {}),
        listRevision: listRevisionNow(),
      };
    } else {
      result = { source: c.source, name: c.name };
    }
  } catch (e) {
    status = 'failed';
    error = errText(e);
    result = { source: c.source, name: c.name };
  } finally {
    try {
      c.view.close();
    } catch {
      /* 진행 창 닫기 실패는 끝맺음과 무관 */
    }
    endAgentProjectMaking();
    c.job.finish(status, { ...(result ? { result } : {}), ...(error !== undefined ? { error } : {}) });
  }
  if (status === 'done') {
    recordAgentWorkspaceActivity({
      tool: 'project_create',
      label: projectDeepDuplicateLabel(c.source, c.name),
      changedCount: 1,
      targets: [c.name],
      project: c.name,
      createdProject: c.name,
    });
  } else if (status === 'cancelled') {
    notifyAgentWorkspaceNotice(AGENT_ACTIVITY_TEXT.duplicateCancelled(c.source));
  } else {
    notifyAgentWorkspaceNotice(AGENT_ACTIVITY_TEXT.duplicateFailed(c.source, error ?? '알 수 없는 오류'));
  }
}
