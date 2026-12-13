// AI 에이전트 A3 파트 4 — 「에이전트가 한 일」 기록(메모리만)과 고친 직후 알림·되돌리기 단추의 규칙. 가벼운 모듈(mobx·되돌리기 조회만).
//
// · 기록: 쓰기 도구가 **실제로 고친 뒤**에만 한 건(계획 모드 미리보기·거부·바뀐 것 없음은 기록하지 않음 — 부르는 쪽 executeWrite).
//   최근 것부터 최대 AGENT_ACTIVITY_MAX 건, 창을 닫으면 사라진다(파일에 쓰지 않음). 프롬프트 글 자체(전/후)는 넣지 않는다 —
//   이름표·바뀐 항목 수·대상 이름(짧게)만.
// · 알림: 창이 보이고 초점이 있으면 바로 띄우고, 아니면(사용자가 Claude 창에 있음) 초점을 받을 때까지 미뤘다가 띄운다.
//   그 사이 여러 건이 쌓였으면 한 알림으로 합친다(단추 없음). 한 건짜리 알림에만 「되돌리기」 단추.
// · 되돌리기 단추: 앱의 보통 되돌리기(undoService.undo — Ctrl+Z·하단 단추 바와 같은 길)를 한 번. 누르는 시점에 그 프로젝트가
//   열려 있고 프로젝트 스택 맨 위가 그 에이전트 항목(기록 시점에 잡은 UndoEntry.id)이며 그 항목이 「다음에 되돌아갈 항목」
//   (전역 스택 맨 위보다 최근 — undoService 의 고르기 규칙)일 때만. 판정 전에 열린 편집 세션을 확정한다(undo 가 실행 직전에
//   하는 확정과 같은 것 — 판정 뒤에 확정되면 사람의 입력이 맨 위가 되어 엉뚱한 것이 되돌아가므로).
// · 앱 배선(appState 알림·창 초점 이벤트·편집 세션 확정)은 agentActivityApp.ts — 이 파일은 주입받은 것만 쓴다(테스트용).
// · 작업 공간 범위의 기록(묶음 3 파트 3-2 — 프로젝트 만들기·폴더 등, 세션 없음): AgentWorkspaceActivityRecord. 기록 줄의 프로젝트 칸은
//   넘긴 이름(없으면 빈 칸). 알림의 모양·문구 틀은 같고, 「되돌리기」 단추는 **전역 되돌리기 스택(GLOBAL_UNDO_SCOPE)의 항목 id** 가 있을
//   때만 잇는다(없으면 단추 없는 알림). 누르는 시점에 그 항목이 「다음에 되돌아갈 항목」(전역 스택 맨 위이고, 열린 프로젝트 스택
//   맨 위보다 최근)일 때만 보통 되돌리기 한 번 — 열린 프로젝트가 바뀌었는지는 보지 않는다(전역 항목은 프로젝트에 매이지 않음).
// · 긴 작업의 끝 안내(묶음 3 파트 3-6 — 이미지 포함 복제의 중단·실패): reportNotice(문구). 기록 줄은 남기지 않고 알림만, 만들기 알림처럼
//   건마다 그대로 보이며(「N건 고쳤습니다 … 되돌리기」 건수에서 빠짐) 되돌리기 단추가 없다. 창을 보고 있지 않으면 같은 방식으로 미룬다.
import { makeObservable, observable, runInAction } from 'mobx';
import { GLOBAL_UNDO_SCOPE } from './undoService';
import type { UndoEntry, UndoScope } from './undoService';
import type { ToastAction } from './toastKind';

export const AGENT_ACTIVITY_MAX = 30;
/** 한 건에 남기는 대상 이름 수·이름 글자 수 상한(짧게) */
export const AGENT_ACTIVITY_TARGETS_MAX = 5;
export const AGENT_ACTIVITY_TARGET_LENGTH = 40;

export type AgentActivityTool =
  | 'scene_prompt_edit'
  | 'preset_edit'
  | 'prompt_insert'
  | 'scene_slots_edit'
  | 'scene_manage'
  | 'scene_rename'
  | 'preset_manage'
  | 'piece_edit'
  | 'prompt_replace'
  | 'delete'
  | 'trash_restore'
  | 'project_create'
  | 'project_manage'
  | 'project_batch_create'
  | 'scene_write'
  | 'character_preset_write'
  | 'image_attach'
  | 'inpaint_image'
  | 'queue_edit'
  // 시작 도구 묶음 — 생성 시작·멈춤(되돌리기 없음 — 알림 문구 그대로)과 큐가 스스로 멈춘 것(한도·범위 — agentRunNotice)
  | 'queue_run'
  // 묶음 5 파트 2 — 이미지 즐겨찾기·북마크 절대값(되돌리기 1항목)
  | 'image_mark'
  | 'image_derive';

export interface AgentActivityItem {
  readonly id: number;
  /** 고친 시각(ms) */
  readonly at: number;
  /** 프로젝트 이름 */
  readonly project: string;
  readonly tool: AgentActivityTool;
  /** 되돌리기 이름표 그대로(「에이전트: …」) */
  readonly label: string;
  /** 바뀐 항목 수 */
  readonly changedCount: number;
  /** 씬 이름들 또는 사전 세팅 이름(짧게) */
  readonly targets: readonly string[];
}

/** 쓰기 도구가 고친 뒤 실행기에 넘기는 것(agentWriteShared.executeWrite → agentWriteRuntime.recordApplied) */
export interface AgentActivityRecord {
  /** 고친 프로젝트(Session) — 되돌리기 단추가 「프로젝트가 바뀌었는가」를 볼 때만 쓴다(기록에는 이름만) */
  session: object;
  project: string;
  tool: AgentActivityTool;
  label: string;
  changedCount: number;
  targets: readonly string[];
  /** 그 호출이 쌓은 되돌리기 항목(UndoEntry.id) — 잡지 못했으면 없음(단추 없이 안내만) */
  undoEntryId?: number;
  /**
   * 알림 문구 그대로(묶음 4 queue_edit — 예약 넣기·빼기). 있으면 되돌리기 안내가 붙는 「고쳤습니다」 알림 대신 이 문구 한 건을 단추 없이
   * 띄운다(되돌리기 기록이 없는 일이라 — 「N건 고쳤습니다」에 세지 않음). 「최근 한 일」 기록은 종전대로 남는다.
   */
  notice?: string;
}

/**
 * 작업 공간 범위의 쓰기가 실제로 한 뒤 넘기는 것(세션 없음 — 묶음 3 파트 3-2). label = 알림·「최근 한 일」에 보일 요약
 * (되돌리기 이름표가 있으면 그것 그대로, 머리 「에이전트: 」는 있어도 없어도 됨).
 */
export interface AgentWorkspaceActivityRecord {
  tool: AgentActivityTool;
  label: string;
  /** 바뀐 항목 수(없으면 1) */
  changedCount?: number;
  /** 대상 이름(만든 프로젝트 이름 등 — 없으면 빈 목록) */
  targets?: readonly string[];
  /** 「최근 한 일」의 프로젝트 칸(만든 프로젝트 이름 등 — 없으면 빈 칸) */
  project?: string;
  /** 그 호출이 쌓은 **전역** 되돌리기 스택의 항목(UndoEntry.id) — 없으면 단추 없는 알림 */
  undoEntryId?: number;
  /** 만들기 종류의 기록이면 만든 프로젝트 이름 — 한 건짜리 알림이 AGENT_ACTIVITY_TEXT.created(되돌리기 단추·안내 없음) */
  createdProject?: string;
  /**
   * 여러 개 만들기(묶음 3 파트 3-7)의 기록이면 — 알림 한 건 AGENT_ACTIVITY_TEXT.createdMany(만든 프로젝트가 없고 폴더·사본만 남았으면
   * createdFoldersOnly). createdProject 처럼 되돌리기 단추·안내가 없고 「N건 고쳤습니다」 건수에 세지 않는다.
   */
  createdBatch?: AgentCreatedBatchNotice;
}

/** 여러 개 만들기 알림의 재료 */
export interface AgentCreatedBatchNotice {
  /** 만든 프로젝트 수 */
  projects: number;
  /** 새로 만든 대상 폴더(있을 때만 — 알림 뒤에 「 · 폴더 「이름」」) */
  newFolder?: string;
  /** 만든 폴더 전부(새 폴더·하위 폴더) — 프로젝트가 0개일 때 문구에 */
  folders: readonly string[];
  /** 만든 폴더 전용 템플릿 사본 이름 — 프로젝트가 0개일 때 문구에 */
  folderTemplate?: string;
}

export const AGENT_ACTIVITY_TEXT = {
  undoButton: '되돌리기',
  single: (what: string) => `에이전트가 편집했습니다: ${what}`,
  singleNoButton: (what: string) => `에이전트가 편집했습니다: ${what}. 아래 되돌리기 버튼으로 되돌릴 수 있습니다.`,
  many: (count: number) =>
    `에이전트가 ${count}건 편집했습니다. 환경설정 → 에이전트 → 권한의 「최근 한 일」에서 볼 수 있고, 아래 되돌리기 버튼으로 차례대로 되돌릴 수 있습니다.`,
  notTop:
    '그 뒤에 다른 편집이 있어 여기서는 되돌리지 않았습니다. 아래 되돌리기 버튼으로 차례대로 되돌릴 수 있습니다.',
  alreadyUndone: '이미 되돌린 편집이라 여기서는 다시 되돌리지 않았습니다.',
  gone: '되돌리기 기록에서 그 편집을 찾을 수 없어 되돌리지 않았습니다.',
  otherProject: '다른 프로젝트가 열려 있어 여기서는 되돌리지 않았습니다.',
  recentGroup: '최근 한 일',
  recentFold: (n: number) => `${n}건 보기`,
  recentNote: '이 목록은 앱을 켜 둔 동안만 남습니다. 되돌리기는 아래 되돌리기 버튼(Ctrl+Z)로 합니다.',
  changed: (count: number) => `${count}곳`,
  /** 만들기 종류(project_create — 만들기·복제)의 한 건짜리 알림 — 되돌리기가 없으므로 단추·안내 없음 */
  created: (name: string) => `에이전트가 만들었습니다: 프로젝트 「${name}」`,
  /** 여러 개 만들기(묶음 3 파트 3-7)의 알림 한 건 — 프로젝트마다 띄우지 않는다. 새 폴더를 만들었으면 뒤에 그 폴더 */
  createdMany: (count: number, newFolder?: string) =>
    `에이전트가 만들었습니다: 프로젝트 ${count}개${newFolder !== undefined ? ` · 폴더 「${newFolder}」` : ''}`,
  /** 여러 개 만들기가 프로젝트는 하나도 못 만들고 폴더·폴더 전용 템플릿 사본만 남겼을 때 */
  createdFoldersOnly: (folders: readonly string[], folderTemplate?: string) =>
    `에이전트가 ${[
      ...(folders.length > 0 ? [`폴더 ${folders.map((f) => `「${f}」`).join('·')}`] : []),
      ...(folderTemplate !== undefined ? [`폴더 전용 템플릿 사본 「${folderTemplate}」`] : []),
    ].join('와 ')}를 만들었지만 프로젝트는 하나도 만들지 못했습니다`,
  /** 이미지 포함 복제(묶음 3 파트 3-6)의 진행 창 문구 */
  duplicateProgress: (source: string) => `에이전트: 프로젝트 「${source}」 복제 중`,
  /** 중단을 받은 뒤의 진행 창 문구(「중단」 단추는 숨긴다) */
  duplicateStopping: (source: string) => `에이전트: 프로젝트 「${source}」 복제를 중단하는 중`,
  /** 이미지 포함 복제의 끝 안내 — 중단·실패(단추 없음, 「N건 고쳤습니다」에 세지 않음) */
  duplicateCancelled: (source: string) => `에이전트의 프로젝트 복제를 중단했습니다: 「${source}」`,
  duplicateFailed: (source: string, reason: string) => `에이전트의 프로젝트 복제가 실패했습니다: 「${source}」 (${reason})`,
} as const;

const LABEL_HEAD = '에이전트: ';

/** 이름표에서 머리 「에이전트: 」를 뺀 말 */
export function agentLabelBody(label: string): string {
  return label.startsWith(LABEL_HEAD) ? label.slice(LABEL_HEAD.length) : label;
}

/** 대상 이름을 짧게(개수·글자 수 상한) */
export function shortTargets(names: readonly string[]): string[] {
  return names
    .slice(0, AGENT_ACTIVITY_TARGETS_MAX)
    .map((n) => (n.length > AGENT_ACTIVITY_TARGET_LENGTH ? n.slice(0, AGENT_ACTIVITY_TARGET_LENGTH - 1) + '…' : n));
}

/** 시:분(두 자리) */
export function activityTimeText(at: number): string {
  const d = new Date(at);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

// ── 기록(메모리만) ──

export class AgentActivityLog {
  /** 최근 것부터 */
  @observable.ref accessor items: readonly AgentActivityItem[] = [];
  #nextId = 1;
  readonly max: number;

  constructor(max: number = AGENT_ACTIVITY_MAX, readonly now: () => number = () => Date.now()) {
    this.max = max;
    makeObservable(this);
  }

  add(rec: Pick<AgentActivityRecord, 'project' | 'tool' | 'label' | 'changedCount' | 'targets'>): AgentActivityItem {
    const item: AgentActivityItem = Object.freeze({
      id: this.#nextId++,
      at: this.now(),
      project: rec.project,
      tool: rec.tool,
      label: rec.label,
      changedCount: rec.changedCount,
      targets: Object.freeze(shortTargets(rec.targets)),
    });
    runInAction(() => {
      this.items = [item, ...this.items].slice(0, this.max);
    });
    return item;
  }
}

/** 작업 공간 기록을 기록 줄의 모양으로(없는 칸은 빈 값 — 화면이 같은 모양을 그린다) */
export function workspaceActivityFields(
  rec: AgentWorkspaceActivityRecord,
): Pick<AgentActivityRecord, 'project' | 'tool' | 'label' | 'changedCount' | 'targets'> {
  return {
    project: typeof rec.project === 'string' ? rec.project : '',
    tool: rec.tool,
    label: rec.label,
    changedCount: typeof rec.changedCount === 'number' ? rec.changedCount : 1,
    targets: Array.isArray(rec.targets) ? rec.targets : [],
  };
}

/** 앱의 기록(창을 닫으면 사라짐) — 「권한」 구역의 「최근 한 일」이 읽는다 */
export const agentActivityLog = new AgentActivityLog();

// ── 되돌리기 항목 식별(undoService 의 공개 조회 entries 만 — 스택을 만지지 않음) ──

/** 읽기만 하는 되돌리기 서비스 모양(entries 는 스택 사본을 돌려준다) */
export interface UndoEntriesReader {
  entries(scope: UndoScope): { past: readonly UndoEntry[]; future: readonly UndoEntry[] };
}

const lastOf = <T>(list: readonly T[]): T | undefined => (list.length > 0 ? list[list.length - 1] : undefined);

/** 이 프로젝트 스택 맨 위 항목의 id(없으면 undefined) */
export function topUndoEntryId(service: UndoEntriesReader, session: object): number | undefined {
  return lastOf(service.entries(session as UndoScope).past)?.id;
}

/**
 * 묶음 편집 직후 — 맨 위가 새로 쌓인 항목(편집 전 맨 위와 다름)이고 이름표가 같으면 그 id. 아니면 undefined
 * (예: 되돌리기 실행 중이라 기록이 대기열에 들어감 — 그때는 단추를 달지 않는다).
 */
export function newTopUndoEntryId(
  service: UndoEntriesReader,
  session: object,
  beforeId: number | undefined,
  label: string,
): number | undefined {
  const top = lastOf(service.entries(session as UndoScope).past);
  if (!top || top.id === beforeId || top.label !== label) return undefined;
  return top.id;
}

export type AgentUndoState = 'next' | 'buried' | 'undone' | 'gone';

/**
 * 그 항목이 지금 어디에 있는가 — next = 보통 되돌리기 한 번이 바로 그것을 되돌린다(프로젝트 스택 맨 위이고 전역 스택 맨 위보다 최근),
 * buried = 아직 되돌릴 수 있는 기록에 있지만 그 뒤에 다른 항목이 있음, undone = 이미 되돌림(다시 실행 쪽), gone = 기록에 없음.
 */
export function agentUndoState(service: UndoEntriesReader, session: object, entryId: number): AgentUndoState {
  const st = service.entries(session as UndoScope);
  const top = lastOf(st.past);
  if (top && top.id === entryId) {
    const g = lastOf(service.entries(GLOBAL_UNDO_SCOPE).past);
    return !g || g.seq < top.seq ? 'next' : 'buried';
  }
  if (st.past.some((e) => e.id === entryId)) return 'buried';
  if (st.future.some((e) => e.id === entryId)) return 'undone';
  return 'gone';
}

/**
 * 전역 스택 항목이 지금 어디에 있는가(작업 공간 기록의 단추 — 묶음 3 파트 3-2). next = 전역 스택 맨 위이고 열린 프로젝트 스택 맨 위보다
 * 최근(보통 되돌리기가 고르는 쪽 — undoService 의 고르기 규칙) / buried / undone / gone 은 agentUndoState 와 같은 뜻.
 * 열린 프로젝트가 미러면 undoService 는 그 프로젝트 스택을 고르지 않지만, 여기서는 그래도 견준다(맞지 않으면 「그 뒤에 다른 편집」
 * 안내로 끝남 — 엉뚱한 것을 되돌리지 않는 쪽).
 */
export function agentGlobalUndoState(
  service: UndoEntriesReader,
  curSession: object | undefined,
  entryId: number,
): AgentUndoState {
  const st = service.entries(GLOBAL_UNDO_SCOPE);
  const top = lastOf(st.past);
  if (top && top.id === entryId) {
    const p = curSession ? lastOf(service.entries(curSession as UndoScope).past) : undefined;
    return !p || p.seq < top.seq ? 'next' : 'buried';
  }
  if (st.past.some((e) => e.id === entryId)) return 'buried';
  if (st.future.some((e) => e.id === entryId)) return 'undone';
  return 'gone';
}

// ── 알림(초점이 없으면 미루고 합침) ──

export interface AgentActivityNotifierDeps {
  /** 창이 보이고 초점이 있는가(사용자가 SDStudio 를 보고 있음) */
  attended(): boolean;
  /** 초점을 받거나 보이게 될 때 부를 함수를 건다 — 반환 = 떼기 */
  onAttend(listener: () => void): () => void;
  /** 알림 하나(단추 선택) */
  notify(text: string, action?: ToastAction): void;
  /** 지금 열린 프로젝트(Session) */
  curSession(): object | undefined;
  /** 되돌리기 서비스(조회) */
  service: UndoEntriesReader;
  /** 열린 편집 세션 확정 — 보통 되돌리기가 실행 직전에 하는 확정을 판정 전에 */
  flushEdit(): void;
  /** 앱의 보통 되돌리기 한 번(Ctrl+Z·하단 단추 바와 같은 길). 작업 공간 기록은 열린 프로젝트가 없으면 undefined 로 부른다. */
  undo(session: object | undefined): unknown;
}

/** 미뤄 둔 알림 — project = 프로젝트 스택 항목(session 필수), workspace = 전역 스택 항목(세션 없음), notice = 긴 작업의 끝 안내(문구 그대로) */
type PendingNotice =
  | { scope: 'project'; session: object; label: string; undoEntryId?: number }
  | { scope: 'workspace'; label: string; undoEntryId?: number; createdProject?: string; createdBatch?: AgentCreatedBatchNotice }
  | { scope: 'notice'; text: string };

/** 되돌리기 단추를 달 수 있는 알림(끝 안내 제외) */
type EditNotice = Exclude<PendingNotice, { scope: 'notice' }>;

export interface AgentActivityNotifier {
  report(rec: AgentActivityRecord): void;
  /** 작업 공간 범위의 기록(세션 없음 — 묶음 3 파트 3-2). 알림 모양은 report 와 같다. */
  reportWorkspace(rec: AgentWorkspaceActivityRecord): void;
  /** 긴 작업의 끝 안내 한 건(문구 그대로 — 단추 없음, 「N건 고쳤습니다」에 세지 않음). 묶음 3 파트 3-6. */
  reportNotice(text: string): void;
  /** 미뤄 둔 알림 수(테스트·진단용) */
  pendingCount(): number;
}

export function createAgentActivityNotifier(deps: AgentActivityNotifierDeps): AgentActivityNotifier {
  let pending: PendingNotice[] = [];
  let detach: (() => void) | undefined;

  const runUndo = (n: EditNotice & { undoEntryId: number }) => {
    const cur = deps.curSession();
    if (n.scope === 'workspace') {
      // 전역 항목 — 열린 프로젝트와 무관(프로젝트가 없어도 된다). 판정 전 확정은 프로젝트 쪽과 같다.
      deps.flushEdit();
      const g = agentGlobalUndoState(deps.service, deps.curSession(), n.undoEntryId);
      if (g === 'next') {
        void deps.undo(deps.curSession());
        return;
      }
      deps.notify(
        g === 'buried' ? AGENT_ACTIVITY_TEXT.notTop : g === 'undone' ? AGENT_ACTIVITY_TEXT.alreadyUndone : AGENT_ACTIVITY_TEXT.gone,
      );
      return;
    }
    if (!cur || cur !== n.session) {
      deps.notify(AGENT_ACTIVITY_TEXT.otherProject);
      return;
    }
    deps.flushEdit();
    const state = agentUndoState(deps.service, cur, n.undoEntryId);
    if (state === 'next') {
      void deps.undo(cur);
      return;
    }
    deps.notify(
      state === 'buried'
        ? AGENT_ACTIVITY_TEXT.notTop
        : state === 'undone'
          ? AGENT_ACTIVITY_TEXT.alreadyUndone
          : AGENT_ACTIVITY_TEXT.gone,
    );
  };

  /** 만들기 기록이면 그 알림 문구(되돌리기가 없어 「고쳤습니다 … 되돌리기 단추로」 문구에 섞지 않는다) */
  const createdOf = (n: PendingNotice): string | undefined => {
    if (n.scope !== 'workspace') return undefined;
    if (typeof n.createdProject === 'string') return AGENT_ACTIVITY_TEXT.created(n.createdProject);
    const b = n.createdBatch;
    if (!b) return undefined;
    return b.projects > 0 ? AGENT_ACTIVITY_TEXT.createdMany(b.projects, b.newFolder) : AGENT_ACTIVITY_TEXT.createdFoldersOnly(b.folders, b.folderTemplate);
  };

  const show = (all: readonly PendingNotice[]) => {
    // 만들기·긴 작업의 끝 안내는 건마다 따로(되돌리기 안내가 붙는 「N건 고쳤습니다」에 세지 않는다), 나머지는 종전대로
    for (const n of all) {
      if (n.scope === 'notice') {
        deps.notify(n.text);
        continue;
      }
      const made = createdOf(n);
      if (made !== undefined) deps.notify(made);
    }
    const list = all.filter((n): n is EditNotice => n.scope !== 'notice' && createdOf(n) === undefined);
    if (list.length === 0) return;
    if (list.length > 1) {
      deps.notify(AGENT_ACTIVITY_TEXT.many(list.length));
      return;
    }
    const n = list[0];
    const what = agentLabelBody(n.label);
    const entryId = n.undoEntryId;
    if (entryId === undefined) {
      deps.notify(AGENT_ACTIVITY_TEXT.singleNoButton(what));
      return;
    }
    deps.notify(AGENT_ACTIVITY_TEXT.single(what), {
      label: AGENT_ACTIVITY_TEXT.undoButton,
      run: () => runUndo({ ...n, undoEntryId: entryId }),
    });
  };

  const flush = () => {
    if (!deps.attended()) return;
    const list = pending;
    pending = [];
    if (detach) {
      const d = detach;
      detach = undefined;
      d();
    }
    show(list);
  };

  const enqueue = (n: PendingNotice) => {
    pending = pending.concat([n]);
    if (deps.attended()) {
      flush();
      return;
    }
    if (!detach) detach = deps.onAttend(flush);
  };

  return {
    report(rec) {
      if (typeof rec.notice === 'string') {
        enqueue({ scope: 'notice', text: rec.notice });
        return;
      }
      enqueue({ scope: 'project', session: rec.session, label: rec.label, undoEntryId: rec.undoEntryId });
    },
    reportWorkspace(rec) {
      enqueue({
        scope: 'workspace',
        label: rec.label,
        ...(typeof rec.undoEntryId === 'number' ? { undoEntryId: rec.undoEntryId } : {}),
        ...(typeof rec.createdProject === 'string' ? { createdProject: rec.createdProject } : {}),
        ...(rec.createdBatch && typeof rec.createdBatch.projects === 'number'
          ? {
              createdBatch: {
                projects: rec.createdBatch.projects,
                ...(typeof rec.createdBatch.newFolder === 'string' ? { newFolder: rec.createdBatch.newFolder } : {}),
                folders: Array.isArray(rec.createdBatch.folders) ? rec.createdBatch.folders.slice() : [],
                ...(typeof rec.createdBatch.folderTemplate === 'string' ? { folderTemplate: rec.createdBatch.folderTemplate } : {}),
              },
            }
          : {}),
      });
    },
    reportNotice(text) {
      enqueue({ scope: 'notice', text });
    },
    pendingCount: () => pending.length,
  };
}
