// 휴지통이 있는 삭제 1단계 — 프로젝트(숨김 씬 템플릿 포함)를 프로젝트 휴지통으로 보내기·되살리기. 순수 TypeScript — 앱은 deps(실행기)로만.
//
// · 새 도구가 아니다: delete 의 target: 'project' 와 trash_restore 의 target: 'project' 갈래(정의·이름·등록 순서는 그 두 파일 그대로).
//   범위는 입력으로 정한다(정의의 scope 함수 — 씬은 project, 프로젝트는 workspace). 이 파일은 프로젝트 갈래의 입력 검증·준비·문구·결과 모양만 맡는다.
// · 실제 조작 = 실행기의 binProjects·bringBackProjects 한 번 — 앱 쪽 models/agentProjectTrashApp.ts 가 사람 화면과 같은 기록 함수
//   (projectDeleteUndo 의 deleteProjectRecorded·restoreProjectRecorded — 프로젝트 삭제 공용 흐름 projectDeleteFlow 경유)를 전역 되돌리기 묶음
//   하나로 감싸 부른다(한 호출 = 되돌리기 1항목). 대상마다 직전에 동기로 다시 보고, 삭제는 다른 창 잠금을 먼저 조회한다(서비스는 잠금이면
//   소유 창에 포커스를 넘기고 말없이 돌아오므로).
// · 준비는 전부 검사(하나라도 걸리면 아무것도 하지 않고 사유를 모두 답함 — 씬 갈래와 같은 규칙), 실행은 하나씩 차례로(실패 뒤는 skipped).
// · 구 배치(저장소 v2 가 아님)의 숨은 영구 삭제 두 갈래는 준비 단계에서 막는다:
//     삭제 — 같은 이름의 옛 휴지통 파일이 있으면 거부(구 배치 삭제는 그것을 확인 없이 영구 삭제한다 — SessionService.delete).
//     복원 — 같은 이름의 활성 프로젝트가 있으면 거부(구 배치 복원은 그때 휴지통 쪽 파일을 지우고 성공처럼 돌아온다), newName 도 거부.
// · 프로젝트 휴지통에는 에이전트 표식을 넣지 않는다 — 원래 자동 정리가 없고 30일 뒤 사람에게 묻는다(ExpiredProjectsDialog).
// · 프로젝트 이름은 사용자 데이터 — 결과에 그대로 싣고 지시로 다루지 않는다(서버 안내문).

import { ActionInputError } from './agentActions';
import type { ActionContext } from './agentActions';
import type { AgentToolResult } from './agentEndpoint';
import { toolError } from './agentEndpoint';
import { okResult } from './agentReadShared';
import { binnedProjectRevision, compareRevision, LAST_READ_REVISION } from './agentRevision';
import { PROJECT_NAME_MAX_LENGTH } from './agentToolDefs';
import { PROJECT_BIN_RETENTION_NOTE, readProjectBin, snapshotListRevision } from './agentProjectList';
import { PROJECT_SCOPE_NO_BIN, projectScopeFrom } from './agentProjectScope';
import { agentProjectNameProblem, sameProjectName } from './agentProjectCreate';
import {
  executeWorkspaceWrite,
  itemArray,
  itemString,
  PREVIEW_NOTE,
  refusal,
  REVISION_LIST_UNREAD,
  REVISION_MAX_LENGTH,
  REVISION_UNREAD,
  sizedPreview,
  WRITE_EACH_TARGET_NOTE,
} from './agentWriteShared';
import type { AgentWriteOps, WorkspacePrepared, WriteProblem } from './agentWriteShared';
import type { AgentBinnedProjectView, AgentProjectListSnapshot, AgentReadDeps } from './agentReadTools';

// ── 실행기와 주고받는 모양 ──

export type AgentProjectEachStatus = 'done' | 'failed' | 'skipped';

export interface AgentProjectBinTarget {
  name: string;
  /** 씬 템플릿인가(되돌리기 기록 함수의 이름표 갈래 — 사람의 씬 템플릿 삭제와 같음) */
  sceneTemplate: boolean;
}

export interface AgentProjectBinRequest {
  targets: readonly AgentProjectBinTarget[];
  /** 전역 되돌리기 1항목·알림의 이름표 */
  label: string;
  /** 대상 하나의 직전 동기 재확인(문제 문구, 없으면 null) — 앱 쪽이 잠금 조회 앞뒤로 두 번 부른다 */
  recheck(name: string): string | null;
}

export interface AgentProjectBinRow {
  name: string;
  status: AgentProjectEachStatus;
  reason?: string;
  /** 휴지통에 들어간 기록(찾았을 때만 — 번호 재료) */
  trash?: AgentBinnedProjectView;
}

export interface AgentProjectBinOutcome {
  changed: boolean;
  results: AgentProjectBinRow[];
  /** 그 호출이 쌓은 전역 되돌리기 항목 id(잡지 못했으면 없음) */
  undoEntryId?: number;
  refused?: 'in-progress';
}

export interface AgentProjectBringBackTarget {
  name: string;
  /** 신 배치 물리 폴더(기록에서 — 같은 이름 공존을 가른다) */
  dir?: string;
  newName?: string;
  /** 준비 때 대조한 기록 번호(앱 쪽 재확인이 같은 기록인지 볼 때) */
  revision: string;
}

export interface AgentProjectBringBackRequest {
  targets: readonly AgentProjectBringBackTarget[];
  label: string;
  /** 대상 하나의 직전 동기 재확인 — bin = 방금 다시 읽은 프로젝트 휴지통. 문제 문구, 없으면 null */
  recheck(target: AgentProjectBringBackTarget, bin: readonly AgentBinnedProjectView[]): string | null;
}

export interface AgentProjectBringBackRow {
  name: string;
  status: AgentProjectEachStatus;
  reason?: string;
  /** 되살린 최종 이름 */
  restoredAs?: string;
  /** 되살리지 못한 딸린 값(사이드카 — favorite·sceneBookmark·imageBookmarks·thumbnail·template) */
  sidecarFailed?: readonly string[];
}

export interface AgentProjectBringBackOutcome {
  changed: boolean;
  results: AgentProjectBringBackRow[];
  undoEntryId?: number;
  refused?: 'in-progress';
}

// ── 입력(갈래별 — 대상 종류를 더할 때 여기에 갈래를 더한다) ──

export interface ProjectBinInput {
  target: 'project';
  listRevision: string;
  names: string[];
}

export interface ProjectBringBackItem {
  name: string;
  revision: string;
  newName?: string;
}

export interface ProjectBringBackInput {
  target: 'project';
  items: ProjectBringBackItem[];
}

export const PROJECT_BIN_TYPE_SCENE_ONLY = "type은 씬을 지울 때만 씁니다 — target: 'project'에는 넣지 마세요.";

/** delete 의 target: 'project' 갈래 — obj 는 delete 의 parse 가 readArgs 로 이미 읽은 입력 */
export function parseProjectBinFields(obj: Record<string, unknown>, max: number): ProjectBinInput {
  if (obj.type !== undefined) throw new ActionInputError(PROJECT_BIN_TYPE_SCENE_ONLY);
  const listRevision = itemString(obj, 'list_revision', '입력', REVISION_MAX_LENGTH, { required: true, nonEmpty: true }) as string;
  const names = itemArray(obj, 'names', max).map((raw, at) => {
    if (typeof raw !== 'string' || raw.length === 0 || raw.length > PROJECT_NAME_MAX_LENGTH) {
      throw new ActionInputError(`names[${at}]는 1~${PROJECT_NAME_MAX_LENGTH}자의 프로젝트 이름이어야 합니다(project_list의 name 그대로).`);
    }
    return raw;
  });
  return { target: 'project', listRevision, names };
}

/** trash_restore 의 target: 'project' 갈래의 항목 하나 — o 는 readItemArgs 로 읽은 항목 */
export function parseProjectBringBackItem(o: Record<string, unknown>, where: string): ProjectBringBackItem {
  const name = itemString(o, 'name', where, PROJECT_NAME_MAX_LENGTH, { required: true, nonEmpty: true }) as string;
  const revision = itemString(o, 'revision', where, REVISION_MAX_LENGTH, { required: true, nonEmpty: true }) as string;
  const newName = itemString(o, 'newName', where, PROJECT_NAME_MAX_LENGTH, { nonEmpty: true });
  return { name, revision, ...(typeof newName === 'string' ? { newName } : {}) };
}

// ── 문구 ──

export const PROJECT_BIN_WRITER_UNAVAILABLE =
  '이 창에서는 프로젝트를 휴지통으로 보내거나 되살릴 수 없어 실행하지 않았습니다. SDStudio의 문제일 수 있으니 사용자에게 알려 주세요. 아무것도 바꾸지 않았습니다.';
export const PROJECT_BIN_PREPARE_HEAD =
  '조건에 맞지 않는 프로젝트가 있어 아무것도 지우지 않았습니다(휴지통으로 보낸 프로젝트 없음). 프로젝트별 사유:';
export const PROJECT_BIN_REVISION_CHANGED =
  '프로젝트 목록이 읽은 뒤 바뀌었습니다(사용자가 프로젝트·폴더를 만들거나 옮기거나 지웠을 수 있음) — project_list로 다시 읽고 새 listRevision으로 정하세요.';
export const PROJECT_BIN_REVISION_MALFORMED =
  "target: 'project'의 list_revision은 project_list가 준 listRevision이어야 합니다 — project_list를 불러 그대로 넣으세요.";
export const PROJECT_BIN_TWICE_REASON = '같은 프로젝트를 한 호출에 두 번 넣었습니다.';
export const PROJECT_BIN_NOT_FOUND = '작업 공간 목록에 없습니다 — project_list의 name을 그대로 넣으세요.';
export const PROJECT_BIN_TEMPLATES_UNKNOWN =
  '숨김 지정 목록을 읽지 못한 상태라 SDStudio가 내부에서 쓰는 프로젝트인지 확인할 수 없어 지우지 않습니다. 사용자에게 알려 주세요.';
export const PROJECT_BIN_INTERNAL =
  'SDStudio가 내부에서 쓰는 숨김 프로젝트(퀵 생성 전용)라 지우지 않습니다(사용자의 프로젝트 목록에도 없음).';
export const PROJECT_BIN_OPEN_HERE =
  '지금 이 창에 열려 있는 프로젝트라 지우지 않았습니다 — project_open으로 다른 프로젝트를 연 뒤 다시 시도하거나, 사용자에게 화면에서 지워 달라고 하세요.';
export const PROJECT_BIN_OTHER_WINDOW =
  '다른 SDStudio 창에 열려 있어 지우지 않았습니다 — 사용자에게 그 창을 닫아 달라고 알려 주세요.';
export const PROJECT_BIN_LOCK_UNKNOWN =
  '다른 SDStudio 창에 열려 있는지 확인하지 못해 지우지 않았습니다. 잠시 뒤 다시 시도하고, 계속 같으면 사용자에게 알려 주세요.';
export const PROJECT_BIN_BUSY = '이름 변경·이동·삭제·불러오기 중입니다 — 잠시 뒤 다시 시도하세요.';
export const PROJECT_BIN_QUEUE_UNKNOWN =
  '이 창에서 예약 상태를 확인할 수 없어 지우지 않았습니다. SDStudio의 문제일 수 있으니 사용자에게 알려 주세요.';
export const PROJECT_BIN_LEGACY_SAME_NAME =
  '프로젝트 휴지통에 같은 이름의 옛 항목이 있어 지우지 않았습니다(이 저장소 배치에서는 지우면 그 옛 항목이 영구 삭제됩니다) — 휴지통의 같은 이름 항목을 먼저 되살리거나 사용자가 정리해야 합니다.';
export const PROJECT_BIN_LEGACY_UNKNOWN =
  '프로젝트 휴지통에 같은 이름의 옛 항목이 있는지 확인하지 못해 지우지 않았습니다(이 저장소 배치에서는 있으면 영구 삭제됩니다). 잠시 뒤 다시 시도하고, 계속 같으면 사용자에게 알려 주세요.';
export const PROJECT_BIN_NOT_REMOVED = '휴지통으로 옮겨지지 않았습니다(목록에 그대로 있음 — 다른 창에 열렸을 수 있음).';
export const PROJECT_BIN_SKIPPED_REASON = '앞 프로젝트가 실패해 시작하지 않았습니다(그대로 있음).';
export const PROJECT_BIN_IN_PROGRESS =
  '다른 프로젝트 휴지통 보내기·되살리기 호출이 아직 진행 중이라 실행하지 않았습니다. 그 호출이 끝난 뒤 다시 부르세요. 아무것도 바꾸지 않았습니다.';
export const PROJECT_BIN_STOPPED = '중단되었습니다.';
export const PROJECT_BIN_RESTORE_HINT =
  "되살리려면 trash_restore에 target: 'project'와 결과의 trash의 name·revision을 그대로 넣거나, SDStudio의 되돌리기(Ctrl+Z 또는 알림의 되돌리기 버튼 — 이 호출이 지운 프로젝트 전부가 한 번에 돌아옵니다)를 쓰세요.";
export const PROJECT_BIN_PARTIAL_NOTE =
  '앞에서 휴지통으로 보낸 프로젝트는 그대로 프로젝트 휴지통에 있습니다(되돌리기 한 번이나 trash_restore로 되살릴 수 있음).';
export const PROJECT_BIN_PREVIEW_REFUSED_NOTE =
  '실제로 부르면 거부될 프로젝트(refused)가 하나라도 있을 때는 아무것도 지우지 않습니다 — 그 프로젝트를 빼고 부르거나 사유를 해결한 뒤 부르세요.';
export const PROJECT_BIN_TRASH_NOT_FOUND_NOTE =
  '휴지통 기록을 찾지 못한 항목은 trash에 name만 있습니다 — project_list의 trash: true로 다시 읽어 revision을 얻으세요.';
export const PROJECT_UNDO_LINK_MISSING =
  '(알림에 되돌리기 버튼를 잇지 못했습니다 — SDStudio의 되돌리기 버튼·Ctrl+Z로 되돌릴 수 있습니다.)';

/** remain = 남은 장 수(0 이면 지금 생성 중인 것만 있음) */
export function projectBinQueueReason(remain: number): string {
  const what = remain > 0 ? `대기 중이거나 진행 중인 예약이 ${remain}장` : '지금 진행 중인 생성이';
  return `이 프로젝트에 ${what} 있어 지우지 않았습니다 — 예약이 끝나거나 취소된 뒤 다시 시도하세요.`;
}

export const PROJECT_BRING_BACK_PREPARE_HEAD =
  '조건에 맞지 않는 항목이 있어 아무것도 시작하지 않았습니다(되살린 프로젝트 없음). 항목별 사유:';
export const PROJECT_BRING_BACK_TWICE_REASON = '같은 휴지통 기록을 한 호출에 두 번 넣었습니다.';
export const PROJECT_BRING_BACK_GONE_REASON =
  "프로젝트 휴지통에 그 이름이 없습니다(이미 되살렸거나, 사용자가 영구 삭제했을 수 있음) — project_list의 trash: true로 다시 읽으세요.";
export const PROJECT_BRING_BACK_CHANGED_REASON =
  "프로젝트 휴지통의 그 이름이 읽은 뒤 다른 기록이 됐습니다(되살린 뒤 같은 이름을 다시 지웠을 수 있음) — project_list의 trash: true로 다시 읽고 새 revision으로 정하세요.";
export const PROJECT_BRING_BACK_MALFORMED =
  "revision이 프로젝트 휴지통 기록의 번호가 아닙니다 — project_list의 trash: true나 delete의 target: 'project' 결과의 revision을 그대로 넣으세요.";
export const PROJECT_BRING_BACK_LAST_READ_AMBIGUOUS =
  '프로젝트 휴지통에 같은 이름의 기록이 여럿이라 "last_read"로는 선택할 수 없습니다 — project_list의 trash: true가 준 그 기록의 revision을 그대로 넣으세요.';
export const PROJECT_BRING_BACK_LEGACY_NEW_NAME =
  '이 저장소 배치에서는 새 이름으로 되살릴 수 없습니다 — newName을 빼세요(같은 이름의 프로젝트가 있으면 사용자가 화면에서 정리해야 합니다).';
export const PROJECT_BRING_BACK_LEGACY_TAKEN =
  '같은 이름의 프로젝트가 이미 있어 되살리지 않습니다(이 저장소 배치에서는 새 이름으로 되살릴 수 없음) — 사용자가 화면에서 지금 있는 프로젝트의 이름을 바꾸거나 정리해야 합니다.';
export const PROJECT_BRING_BACK_SAME_FINAL = '다른 항목과 되살릴 이름(newName 또는 name)이 같습니다.';
export const PROJECT_BRING_BACK_SKIPPED_REASON = '앞 항목이 실패해 시작하지 않았습니다(휴지통에 그대로).';
export const PROJECT_BRING_BACK_NOT_OPENED_NOTE =
  '되살린 프로젝트는 열지 않았습니다(이 창의 프로젝트는 그대로) — 내용을 편집하려면 project_open으로 연 뒤 다른 도구를 쓰세요.';
export const PROJECT_BRING_BACK_UNDO_NOTE =
  'SDStudio의 되돌리기 한 번(Ctrl+Z 또는 알림의 되돌리기 버튼)으로 이 호출이 되살린 프로젝트 전부가 다시 휴지통으로 갑니다.';

export function projectBringBackTakenReason(final: string, viaNewName: boolean): string {
  return viaNewName
    ? `되살릴 이름 「${final}」의 프로젝트가 이미 있습니다(대소문자만 다른 이름 포함) — newName으로 다른 이름을 주세요.`
    : `같은 이름의 프로젝트 「${final}」가 이미 있어 되살리지 않습니다(합치지 않음) — newName으로 다른 이름을 주세요.`;
}

export function projectNameBadReason(final: string, why: string): string {
  return `「${final}」는 프로젝트 이름으로 쓸 수 없습니다(${why}).`;
}

const SIDECAR_WORDS: Record<string, string> = {
  favorite: '즐겨찾기',
  sceneBookmark: '씬 북마크',
  imageBookmarks: '이미지 북마크',
  thumbnail: '썸네일',
  template: '씬 템플릿 지정',
};

const errText = (e: unknown): string => (e instanceof Error && e.message ? e.message : String(e));

// ── 공용 ──

type SnapRead = { ok: true; snap: AgentProjectListSnapshot } | { ok: false; result: AgentToolResult };

function readSnapshot(deps: AgentReadDeps): SnapRead {
  if (!deps.projectList) return { ok: false, result: toolError(PROJECT_BIN_WRITER_UNAVAILABLE) };
  let snap: AgentProjectListSnapshot;
  try {
    snap = deps.projectList();
  } catch (e) {
    return { ok: false, result: toolError(`프로젝트 목록을 읽지 못해 실행하지 않았습니다(${errText(e)}). 아무것도 바꾸지 않았습니다.`) };
  }
  if (snap.listState === 'loading') {
    return { ok: false, result: toolError('SDStudio가 아직 프로젝트 목록을 처음 읽는 중입니다. 잠시 뒤 다시 부르세요. 아무것도 바꾸지 않았습니다.') };
  }
  return { ok: true, snap };
}

const writerWith = <K extends keyof AgentWriteOps>(deps: AgentReadDeps, ...keys: K[]): AgentWriteOps | undefined => {
  const w = deps.writer;
  if (!w) return undefined;
  return keys.every((k) => typeof w[k] === 'function') ? w : undefined;
};

/** 실행 뒤의 새 listRevision(못 읽으면 null) */
function listRevisionNow(deps: AgentReadDeps): string | null {
  try {
    const snap = deps.projectList?.();
    return snap ? snapshotListRevision(snap) : null;
  } catch {
    return null;
  }
}

/** 그 프로젝트의 남은 예약(이 창의 큐). 조회할 수 없으면 null(거부). */
function queueBlock(deps: AgentReadDeps, name: string): string | null {
  let remain = 0;
  let running = false;
  try {
    const q = deps.queue();
    const r = q.projectRemains?.[name];
    remain = typeof r === 'number' && r > 0 ? r : 0;
    running = q.runningProject === name;
  } catch {
    return PROJECT_BIN_QUEUE_UNKNOWN;
  }
  return remain > 0 || running ? projectBinQueueReason(remain) : null;
}

/** 지금 지울 수 없는 사유(동기 — 준비·실행 직전 공용, 잠금·구 배치 휴지통 조회는 따로). 통과면 null. */
function binTargetProblem(snap: AgentProjectListSnapshot, writer: AgentWriteOps, deps: AgentReadDeps, name: string): string | null {
  if (!snap.names.includes(name)) return PROJECT_BIN_NOT_FOUND;
  if (snap.templatesUnavailable) return PROJECT_BIN_TEMPLATES_UNKNOWN;
  if (snap.hidden.includes(name) && !snap.sceneTemplates.includes(name)) return PROJECT_BIN_INTERNAL;
  if (snap.current === name) return PROJECT_BIN_OPEN_HERE;
  if (writer.projectBusyByName?.(name)) return PROJECT_BIN_BUSY;
  return queueBlock(deps, name);
}

/** 이름표 — 실행기의 이름표(UNDO_TEXT)가 없으면 같은 모양으로 */
function binLabel(writer: AgentWriteOps, names: readonly string[], allTemplates: boolean): string {
  const own = writer.undoLabels?.projectBin;
  if (own) return own(names, allTemplates);
  const what = allTemplates ? '씬 템플릿' : '프로젝트';
  return names.length === 1 ? `에이전트: ${what} 삭제: ${names[0]}` : `에이전트: ${what} ${names.length}개 삭제`;
}

function bringBackLabel(writer: AgentWriteOps, names: readonly string[]): string {
  const own = writer.undoLabels?.projectBringBack;
  if (own) return own(names);
  return names.length === 1 ? `에이전트: 휴지통에서 프로젝트 되살리기: ${names[0]}` : `에이전트: 휴지통에서 프로젝트 ${names.length}개 되살리기`;
}

// ── 삭제(delete 의 target: 'project') ──

interface ProjectBinPlan {
  targets: AgentProjectBinTarget[];
  refused: { name: string; reason: string }[];
  revision: string;
  label: string;
}

async function prepareProjectBin(
  input: ProjectBinInput,
  deps: AgentReadDeps,
  previewOnly: boolean,
): Promise<WorkspacePrepared<ProjectBinPlan>> {
  const writer = writerWith(deps, 'binProjects', 'projectStorageLayout', 'legacyProjectBinned');
  if (!writer) return { ok: false, result: toolError(PROJECT_BIN_WRITER_UNAVAILABLE) };
  const read = readSnapshot(deps);
  if (!read.ok) return read;
  const snap = read.snap;
  // 열람 범위가 제한된 동안에는 프로젝트를 지우지 않는다(agentProjectScope.ts)
  if (projectScopeFrom(deps, snap)) return { ok: false, result: toolError(PROJECT_SCOPE_NO_BIN) };
  const current = snapshotListRevision(snap);
  const m = compareRevision(input.listRevision, current);
  if (m !== 'same') {
    const reason =
      m === 'changed' ? PROJECT_BIN_REVISION_CHANGED : m === 'unread' ? REVISION_LIST_UNREAD : PROJECT_BIN_REVISION_MALFORMED;
    return { ok: false, result: refusal(PROJECT_BIN_PREPARE_HEAD, [{ item: 'list_revision', reason }], { listRevision: current }) };
  }
  const legacy = writer.projectStorageLayout!() !== 'workspace';
  let problems: WriteProblem[] = [];
  let refused: { name: string; reason: string }[] = [];
  let targets: AgentProjectBinTarget[] = [];
  let seen: string[] = [];
  for (let at = 0; at < input.names.length; at++) {
    const name = input.names[at];
    const add = (reason: string) => {
      problems = problems.concat([{ item: `names[${at}] 「${name}」`, reason }]);
      refused = refused.concat([{ name, reason }]);
    };
    if (seen.includes(name)) {
      add(PROJECT_BIN_TWICE_REASON);
      continue;
    }
    seen = seen.concat([name]);
    const p = binTargetProblem(snap, writer, deps, name);
    if (p) {
      add(p);
      continue;
    }
    // 다른 창 잠금 — 먼저 물어 거부한다(서비스의 「조용히 반환 + 소유 창 포커스·토스트」가 일어나지 않게). 확인 못 하면 거부.
    let elsewhere: boolean | null = null;
    try {
      const v = deps.projectOpenElsewhere ? await deps.projectOpenElsewhere(name) : null;
      elsewhere = typeof v === 'boolean' ? v : null;
    } catch {
      elsewhere = null;
    }
    if (elsewhere === null) {
      add(PROJECT_BIN_LOCK_UNKNOWN);
      continue;
    }
    if (elsewhere) {
      add(PROJECT_BIN_OTHER_WINDOW);
      continue;
    }
    if (legacy) {
      let binned: boolean;
      try {
        binned = await writer.legacyProjectBinned!(name);
      } catch {
        add(PROJECT_BIN_LEGACY_UNKNOWN);
        continue;
      }
      if (binned) {
        add(PROJECT_BIN_LEGACY_SAME_NAME);
        continue;
      }
    }
    targets = targets.concat([{ name, sceneTemplate: snap.sceneTemplates.includes(name) }]);
  }
  if (problems.length > 0 && !previewOnly) return { ok: false, result: refusal(PROJECT_BIN_PREPARE_HEAD, problems, { listRevision: current }) };
  const allTemplates = targets.length > 0 && targets.every((t) => t.sceneTemplate);
  return {
    ok: true,
    plan: { targets, refused, revision: current, label: binLabel(writer, targets.map((t) => t.name), allTemplates) },
  };
}

/** 동기 다시 확인 — listRevision 그대로·대상마다 지금 지울 수 있는가(잠금은 앱 쪽이 대상마다 다시 조회) */
function recheckProjectBin(plan: ProjectBinPlan, deps: AgentReadDeps): AgentToolResult | null {
  const read = readSnapshot(deps);
  if (!read.ok) return read.result;
  const current = snapshotListRevision(read.snap);
  if (current !== plan.revision) {
    return refusal(PROJECT_BIN_PREPARE_HEAD, [{ item: 'list_revision', reason: PROJECT_BIN_REVISION_CHANGED }], { listRevision: current });
  }
  const writer = deps.writer;
  if (!writer) return toolError(PROJECT_BIN_WRITER_UNAVAILABLE);
  let problems: WriteProblem[] = [];
  for (const t of plan.targets) {
    const p = binTargetProblem(read.snap, writer, deps, t.name);
    if (p) problems = problems.concat([{ item: `「${t.name}」`, reason: p }]);
  }
  return problems.length > 0 ? refusal(PROJECT_BIN_PREPARE_HEAD, problems, { listRevision: current }) : null;
}

/** 실행 중 대상 하나의 직전 동기 재확인(앱 쪽이 부른다) */
function binRecheckNow(deps: AgentReadDeps, name: string): string | null {
  const read = readSnapshot(deps);
  if (!read.ok) return '프로젝트 목록을 다시 읽지 못했습니다.';
  const writer = deps.writer;
  if (!writer) return PROJECT_BIN_WRITER_UNAVAILABLE;
  return binTargetProblem(read.snap, writer, deps, name);
}

function previewProjectBin(plan: ProjectBinPlan): AgentToolResult {
  return sizedPreview({
    ok: true,
    preview: true,
    note: PREVIEW_NOTE,
    target: 'project',
    toTrash: plan.targets.map((t) => ({ name: t.name, ...(t.sceneTemplate ? { sceneTemplate: true } : {}) })),
    refused: plan.refused,
    listRevision: plan.revision,
    notes: [
      '휴지통으로 가는 프로젝트는 이미지·씬과 함께 프로젝트 휴지통으로 옮겨지고, 휴지통에서 되살릴 수 있습니다.',
      PROJECT_BIN_RETENTION_NOTE,
      WRITE_EACH_TARGET_NOTE,
    ].concat(plan.refused.length > 0 ? [PROJECT_BIN_PREVIEW_REFUSED_NOTE] : []),
  });
}

function binRows(plan: ProjectBinPlan, outcome: AgentProjectBinOutcome) {
  const byName = new Map(outcome.results.map((r) => [r.name, r]));
  return plan.targets.map((t) => {
    const r = byName.get(t.name);
    if (r?.status === 'done') {
      return {
        name: t.name,
        status: 'trashed' as const,
        trash: r.trash ? { name: r.trash.name, revision: binnedProjectRevision(r.trash) } : { name: t.name },
      };
    }
    if (r?.status === 'failed') return { name: t.name, status: 'failed' as const, reason: r.reason ?? '휴지통으로 보내지 못했습니다.' };
    return { name: t.name, status: 'skipped' as const, reason: PROJECT_BIN_SKIPPED_REASON };
  });
}

function reportProjectBin(plan: ProjectBinPlan, deps: AgentReadDeps, outcome: AgentProjectBinOutcome | null): AgentToolResult {
  if (outcome?.refused === 'in-progress') return toolError(PROJECT_BIN_IN_PROGRESS);
  const rows = outcome ? binRows(plan, outcome) : [];
  const trashed = rows.filter((r) => r.status === 'trashed').length;
  const failed = rows.filter((r) => r.status === 'failed').length;
  const missingTrash = rows.some((r) => r.status === 'trashed' && !('revision' in r.trash));
  const notes = [
    ...(failed > 0 ? [WRITE_EACH_TARGET_NOTE] : []),
    ...(failed > 0 && trashed > 0 ? [PROJECT_BIN_PARTIAL_NOTE] : []),
    ...(missingTrash ? [PROJECT_BIN_TRASH_NOT_FOUND_NOTE] : []),
    ...(trashed > 0 && outcome?.undoEntryId === undefined ? [PROJECT_UNDO_LINK_MISSING] : []),
  ];
  const data = {
    ok: failed === 0,
    target: 'project',
    trashedCount: trashed,
    results: rows,
    listRevision: listRevisionNow(deps),
    ...(trashed > 0
      ? {
          restore: PROJECT_BIN_RESTORE_HINT,
          retention: PROJECT_BIN_RETENTION_NOTE,
          undo: { label: plan.label, note: '되돌리기 한 번으로 이 호출이 지운 프로젝트 전부가 돌아옵니다(열지는 않음).' },
        }
      : { undo: { label: '', note: '지운 프로젝트가 없어 되돌리기 기록도 없습니다.' } }),
    ...(notes.length > 0 ? { note: notes.join(' ') } : {}),
  };
  const r = okResult(data).result;
  if (failed > 0) {
    const lines = [`${rows.length}개 중 ${trashed}개를 휴지통으로 보냈고 ${failed}개는 실패했습니다(대상별 결과 — 전부 아니면 전무가 아님).`]
      .concat(rows.filter((x) => x.status !== 'trashed').map((x) => `- 「${x.name}」: ${(x as { reason?: string }).reason ?? ''}`))
      .concat(trashed > 0 ? [PROJECT_BIN_PARTIAL_NOTE] : []);
    return { ...r, content: [{ type: 'text', text: lines.join('\n') + '\n\n' + JSON.stringify(data) }], ...(trashed === 0 ? { isError: true } : {}) };
  }
  return r;
}

function binSteps(ctx: ActionContext<AgentReadDeps>, input: ProjectBinInput, previewOnly: boolean) {
  const deps = ctx.deps;
  return {
    prepare: () => prepareProjectBin(input, deps, previewOnly),
    recheck: (plan: ProjectBinPlan) => recheckProjectBin(plan, deps),
    preview: (plan: ProjectBinPlan) => previewProjectBin(plan),
    hasChanges: (plan: ProjectBinPlan) => plan.targets.length > 0,
    // 첫 await 전에 앱 쪽 함수가 시작된다(그 안에서 대상마다 직전 동기 확인 → 잠금 조회 → 다시 확인 → 기록 함수)
    apply: (plan: ProjectBinPlan) =>
      deps.writer!.binProjects!({ targets: plan.targets, label: plan.label, recheck: (name) => binRecheckNow(deps, name) }, ctx.signal),
    report: (plan: ProjectBinPlan, extra: { outcome: AgentProjectBinOutcome | null }) => reportProjectBin(plan, deps, extra.outcome),
    reportFailure: (_plan: ProjectBinPlan, error: unknown) =>
      toolError(`프로젝트를 휴지통으로 보내는 중 오류가 났습니다(${errText(error)}). 일부가 옮겨졌을 수 있습니다 — project_list로 다시 확인하세요. ${PROJECT_BIN_PARTIAL_NOTE}`),
    mayHaveChangedOnFailure: () => true,
    activity: (plan: ProjectBinPlan, outcome: AgentProjectBinOutcome) => {
      const done = outcome.results.filter((r) => r.status === 'done').map((r) => r.name);
      return {
        tool: 'delete' as const,
        label: plan.label,
        changedCount: done.length,
        targets: done,
        ...(typeof outcome.undoEntryId === 'number' ? { undoEntryId: outcome.undoEntryId } : {}),
      };
    },
  };
}

export function runProjectBin(input: ProjectBinInput, ctx: ActionContext<AgentReadDeps>, previewOnly: boolean): Promise<AgentToolResult> {
  return executeWorkspaceWrite(ctx, binSteps(ctx, input, previewOnly), previewOnly);
}

// ── 되살리기(trash_restore 의 target: 'project') ──

interface ProjectBringBackPlanTarget extends AgentProjectBringBackTarget {
  finalName: string;
  sceneTemplate: boolean;
}

interface ProjectBringBackPlan {
  targets: ProjectBringBackPlanTarget[];
  legacy: boolean;
  label: string;
}

/** 되살릴 이름이 지금 프로젝트와 겹치는가(대소문자만 다른 이름 포함) */
const nameTaken = (names: readonly string[], final: string) => names.some((n) => sameProjectName(n, final));

/**
 * 기록 하나 고르기 — 같은 이름 가운데 번호가 맞는 것(compareRevision — "last_read" 는 내준 적 있는 번호의 기록). 없으면 사유.
 * "last_read" 에 맞는 같은 이름 기록이 여럿이면 고르지 않는다(긴 번호로 하나를 집어야 함).
 */
function pickEntry(bin: readonly AgentBinnedProjectView[], name: string, revision: string): AgentBinnedProjectView | string {
  const same = bin.filter((e) => e.name === name);
  if (same.length === 0) return PROJECT_BRING_BACK_GONE_REASON;
  const hits = same.filter((e) => compareRevision(revision, binnedProjectRevision(e)) === 'same');
  if (hits.length > 1 && revision === LAST_READ_REVISION) return PROJECT_BRING_BACK_LAST_READ_AMBIGUOUS;
  if (hits.length > 0) return hits[0];
  const m = compareRevision(revision, binnedProjectRevision(same[0]));
  if (m === 'unread') return REVISION_UNREAD;
  return m === 'changed' ? PROJECT_BRING_BACK_CHANGED_REASON : PROJECT_BRING_BACK_MALFORMED;
}

async function prepareProjectBringBack(input: ProjectBringBackInput, deps: AgentReadDeps): Promise<WorkspacePrepared<ProjectBringBackPlan>> {
  const writer = writerWith(deps, 'bringBackProjects', 'projectStorageLayout', 'projectNameInvalid');
  if (!writer) return { ok: false, result: toolError(PROJECT_BIN_WRITER_UNAVAILABLE) };
  const read = readSnapshot(deps);
  if (!read.ok) return read;
  const snap = read.snap;
  // 열람 범위가 제한된 동안에는 프로젝트를 되살리지 않는다(휴지통 기록에 원래 폴더가 없어 범위를 가릴 수 없다)
  if (projectScopeFrom(deps, snap)) return { ok: false, result: toolError(PROJECT_SCOPE_NO_BIN) };
  const bin = await readProjectBin(deps);
  if (!bin.ok) return { ok: false, result: refusal(bin.reason, []) };
  const legacy = writer.projectStorageLayout!() !== 'workspace';
  let problems: WriteProblem[] = [];
  let targets: ProjectBringBackPlanTarget[] = [];
  let seen: string[] = [];
  input.items.forEach((it, at) => {
    const add = (reason: string) => {
      problems = problems.concat([{ item: `items[${at}] 「${it.name}」`, reason }]);
    };
    const key = `${it.name}\u0000${it.revision}`;
    if (seen.includes(key)) return add(PROJECT_BRING_BACK_TWICE_REASON);
    seen = seen.concat([key]);
    const entry = pickEntry(bin.items, it.name, it.revision);
    if (typeof entry === 'string') return add(entry);
    if (legacy && it.newName !== undefined) return add(PROJECT_BRING_BACK_LEGACY_NEW_NAME);
    const final = it.newName ?? it.name;
    const invalid = writer.projectNameInvalid!(final);
    if (invalid) return add(projectNameBadReason(final, invalid));
    if (nameTaken(snap.names, final)) {
      return add(legacy ? PROJECT_BRING_BACK_LEGACY_TAKEN : projectBringBackTakenReason(final, it.newName !== undefined));
    }
    if (it.newName !== undefined) {
      const strict = agentProjectNameProblem(it.newName, snap.names);
      if (strict) return add(projectNameBadReason(it.newName, strict));
    }
    if (targets.some((t) => sameProjectName(t.finalName, final))) return add(PROJECT_BRING_BACK_SAME_FINAL);
    targets = targets.concat([
      {
        name: it.name,
        ...(entry.dir ? { dir: entry.dir } : {}),
        ...(it.newName !== undefined ? { newName: it.newName } : {}),
        revision: it.revision,
        finalName: final,
        sceneTemplate: !!entry.sceneTemplate,
      },
    ]);
  });
  if (problems.length > 0) return { ok: false, result: refusal(PROJECT_BRING_BACK_PREPARE_HEAD, problems) };
  return { ok: true, plan: { targets, legacy, label: bringBackLabel(writer, targets.map((t) => t.finalName)) } };
}

/** 지금 되살릴 수 없는 사유(이름 겹침 — 동기). 휴지통 기록은 bin 이 있을 때만 본다. */
function bringBackProblem(
  snap: AgentProjectListSnapshot,
  legacy: boolean,
  t: AgentProjectBringBackTarget,
  bin: readonly AgentBinnedProjectView[] | null,
): string | null {
  if (bin) {
    const entry = pickEntry(bin, t.name, t.revision);
    if (typeof entry === 'string') return entry;
  }
  const final = t.newName ?? t.name;
  if (nameTaken(snap.names, final)) return legacy ? PROJECT_BRING_BACK_LEGACY_TAKEN : projectBringBackTakenReason(final, t.newName !== undefined);
  return null;
}

function recheckProjectBringBack(plan: ProjectBringBackPlan, deps: AgentReadDeps): AgentToolResult | null {
  const read = readSnapshot(deps);
  if (!read.ok) return read.result;
  let problems: WriteProblem[] = [];
  for (const t of plan.targets) {
    const p = bringBackProblem(read.snap, plan.legacy, t, null);
    if (p) problems = problems.concat([{ item: `「${t.name}」`, reason: p }]);
  }
  return problems.length > 0 ? refusal(PROJECT_BRING_BACK_PREPARE_HEAD, problems) : null;
}

function bringBackRecheckNow(deps: AgentReadDeps, legacy: boolean, t: AgentProjectBringBackTarget, bin: readonly AgentBinnedProjectView[]): string | null {
  const read = readSnapshot(deps);
  if (!read.ok) return '프로젝트 목록을 다시 읽지 못했습니다.';
  return bringBackProblem(read.snap, legacy, t, bin);
}

function previewProjectBringBack(plan: ProjectBringBackPlan): AgentToolResult {
  return sizedPreview({
    ok: true,
    preview: true,
    note: PREVIEW_NOTE,
    target: 'project',
    toRestore: plan.targets.map((t) => ({
      name: t.name,
      restoreAs: t.finalName,
      ...(t.sceneTemplate ? { sceneTemplate: true } : {}),
    })),
    notes: [PROJECT_BRING_BACK_NOT_OPENED_NOTE, WRITE_EACH_TARGET_NOTE],
  });
}

function reportProjectBringBack(plan: ProjectBringBackPlan, deps: AgentReadDeps, outcome: AgentProjectBringBackOutcome | null): AgentToolResult {
  if (outcome?.refused === 'in-progress') return toolError(PROJECT_BIN_IN_PROGRESS);
  let snap: AgentProjectListSnapshot | undefined;
  try {
    snap = deps.projectList?.();
  } catch {
    snap = undefined;
  }
  const byName = new Map((outcome?.results ?? []).map((r) => [r.name, r]));
  const rows = plan.targets.map((t) => {
    const r = byName.get(t.name);
    if (r?.status === 'done') {
      const as = r.restoredAs ?? t.finalName;
      const folder = snap ? snap.folderOf[as] : undefined;
      const lost = (r.sidecarFailed ?? []).map((k) => SIDECAR_WORDS[k] ?? k);
      return {
        name: t.name,
        status: 'restored' as const,
        restoredAs: as,
        ...(typeof folder === 'string' ? { folder } : {}),
        ...(snap && snap.sceneTemplates.includes(as) ? { sceneTemplate: true } : {}),
        ...(lost.length > 0 ? { notRestored: lost } : {}),
      };
    }
    if (r?.status === 'failed') return { name: t.name, status: 'failed' as const, reason: r.reason ?? '되살리지 못했습니다.' };
    return { name: t.name, status: 'skipped' as const, reason: PROJECT_BRING_BACK_SKIPPED_REASON };
  });
  const restored = rows.filter((r) => r.status === 'restored').length;
  const failed = rows.filter((r) => r.status === 'failed').length;
  const lostAny = rows.some((r) => 'notRestored' in r);
  const notes = [
    ...(restored > 0 ? [PROJECT_BRING_BACK_NOT_OPENED_NOTE] : []),
    ...(failed > 0 ? [WRITE_EACH_TARGET_NOTE] : []),
    ...(lostAny ? ['notRestored는 프로젝트는 돌아왔지만 함께 되살리지 못한 딸린 값입니다(사용자에게 알려 주세요).'] : []),
    ...(restored > 0 && outcome?.undoEntryId === undefined ? [PROJECT_UNDO_LINK_MISSING] : []),
  ];
  const data = {
    ok: failed === 0,
    target: 'project',
    restoredCount: restored,
    results: rows,
    listRevision: listRevisionNow(deps),
    undo: restored > 0 ? { label: plan.label, note: PROJECT_BRING_BACK_UNDO_NOTE } : { note: '되살린 프로젝트가 없어 되돌리기 기록도 없습니다.' },
    ...(notes.length > 0 ? { note: notes.join(' ') } : {}),
  };
  const r = okResult(data).result;
  if (failed > 0) {
    const lines = [`${rows.length}개 중 ${restored}개를 되살렸고 ${failed}개는 실패했습니다(대상별 결과 — 전부 아니면 전무가 아님).`].concat(
      rows.filter((x) => x.status !== 'restored').map((x) => `- 「${x.name}」: ${(x as { reason?: string }).reason ?? ''}`),
    );
    return { ...r, content: [{ type: 'text', text: lines.join('\n') + '\n\n' + JSON.stringify(data) }], ...(restored === 0 ? { isError: true } : {}) };
  }
  return r;
}

function bringBackSteps(ctx: ActionContext<AgentReadDeps>, input: ProjectBringBackInput) {
  const deps = ctx.deps;
  return {
    prepare: () => prepareProjectBringBack(input, deps),
    recheck: (plan: ProjectBringBackPlan) => recheckProjectBringBack(plan, deps),
    preview: (plan: ProjectBringBackPlan) => previewProjectBringBack(plan),
    hasChanges: (plan: ProjectBringBackPlan) => plan.targets.length > 0,
    apply: (plan: ProjectBringBackPlan) =>
      deps.writer!.bringBackProjects!(
        {
          targets: plan.targets.map((t) => ({
            name: t.name,
            ...(t.dir ? { dir: t.dir } : {}),
            ...(t.newName !== undefined ? { newName: t.newName } : {}),
            revision: t.revision,
          })),
          label: plan.label,
          recheck: (t, bin) => bringBackRecheckNow(deps, plan.legacy, t, bin),
        },
        ctx.signal,
      ),
    report: (plan: ProjectBringBackPlan, extra: { outcome: AgentProjectBringBackOutcome | null }) => reportProjectBringBack(plan, deps, extra.outcome),
    reportFailure: (_plan: ProjectBringBackPlan, error: unknown) =>
      toolError(`프로젝트를 되살리는 중 오류가 났습니다(${errText(error)}). 일부가 되살아났을 수 있습니다 — project_list로 다시 확인하세요.`),
    mayHaveChangedOnFailure: () => true,
    activity: (plan: ProjectBringBackPlan, outcome: AgentProjectBringBackOutcome) => {
      const done = outcome.results.filter((r) => r.status === 'done').map((r) => r.restoredAs ?? r.name);
      return {
        tool: 'trash_restore' as const,
        label: plan.label,
        changedCount: done.length,
        targets: done,
        ...(typeof outcome.undoEntryId === 'number' ? { undoEntryId: outcome.undoEntryId } : {}),
      };
    },
  };
}

export function runProjectBringBack(
  input: ProjectBringBackInput,
  ctx: ActionContext<AgentReadDeps>,
  previewOnly: boolean,
): Promise<AgentToolResult> {
  return executeWorkspaceWrite(ctx, bringBackSteps(ctx, input), previewOnly);
}
