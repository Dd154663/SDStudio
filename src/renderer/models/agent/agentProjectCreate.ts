// AI 에이전트 덩어리 1 묶음 3 파트 3-5a — 프로젝트 만들기(project_create)·이미지 미포함 복제(옛 project_duplicate). 순수 TypeScript.
// 2026-12-04 통폐합 1군 — 복제는 project_create 의 source 인자로 부른다(정의 하나, 속의 준비·다시 확인·보고 함수는 그대로).
//
// · 실제 만들기 = 실행기(AgentWriteOps)의 createProject·duplicateProjectShallow 한 번 — 그 함수가 앱 쪽 models/agentProjectCreateApp.ts 에서
//   「목록 재스캔 → (같은 동기 구간에서) 같은 이름·대소문자만 다른 이름·등록된 물리 폴더 확인 → 서비스의 만들기 시작」을 한다.
//   이 파일은 입력 검증·준비(메모리 스냅숏으로 사전 검사·미리보기 내용)·동기 다시 확인·결과 모양만 맡는다.
// · 종류 create·범위 workspace·사람 확인 없음·되살릴 길 trash(사람이 프로젝트 삭제 → 30일 휴지통). 되돌리기 기록은 만들지 않는다.
// · 만든 프로젝트를 자동으로 열지 않는다(사람 흐름의 마지막 「열기」를 뺌).
// · 이름 규칙은 사람보다 엄격: 사람 규칙(nameRules.validateName — 경로 안전·같은 이름) + 대소문자만 다른 이름 거부 + 앞뒤 공백·끝 점 거부.
// · 프로젝트·폴더·템플릿 이름은 사용자 데이터 — 결과에 그대로 싣고 지시로 다루지 않는다(서버 안내문).

import { ActionInputError, optString, readArgs } from './agentActions';
import type { ActionContext, ActionDef } from './agentActions';
import type { AgentToolResult } from './agentEndpoint';
import { toolError } from './agentEndpoint';
import { okResult } from './agentReadShared';
import { CONFIRM_CANCELLED } from './agentConfirm';
import { PROJECT_FOLDER_MAX_LENGTH, PROJECT_NAME_MAX_LENGTH } from './agentToolDefs';
import { projectFolderMissing, snapshotListRevision } from './agentProjectList';
import {
  folderScopeMissing,
  PROJECT_SCOPE_NO_CREATE,
  projectScopeFrom,
  projectScopeMissing,
  scopeAllowsCreating,
  scopeAllowsFolder,
  scopeAllowsProject,
  scopeAllowsSource,
} from './agentProjectScope';
import { executeWorkspaceWrite, PREVIEW_NOTE, writerAvailable } from './agentWriteShared';
import type { AgentWriteOps, WorkspacePrepared } from './agentWriteShared';
import type { AgentProjectListSnapshot, AgentReadDeps } from './agentReadTools';
import { validateName } from '../nameRules';
import { suggestFolderCopyName } from '../copyName';
import {
  bytesText,
  DEEP_DUPLICATE_BLOCKS_SCREEN_NOTE,
  DEEP_DUPLICATE_JOB_KIND,
  DEEP_DUPLICATE_SCOPE_NOTE,
  DEEP_DUPLICATE_STARTED_NOTE,
  DEEP_DUPLICATE_SUGGESTED_NAME_NOTE,
  deepCopyNeededBytes,
  deepCopySpaceShort,
  humanBusyText,
  projectDeepDuplicateLabel,
} from './agentProjectDeepCopy';
import type { AgentDeepCopyInspection } from './agentProjectDeepCopy';

// ── 실행기와 주고받는 모양(앱 쪽 models/agentProjectCreateApp.ts 가 채운다) ──

/** 프로젝트 템플릿 하나(사람의 템플릿 고르기 창에 보이는 것) */
export interface AgentProjectTemplateRef {
  id: string;
  name: string;
}

/** project_create 의 준비 재료 — 템플릿(사람 흐름과 같은 조회) */
export interface AgentProjectTemplateInfo {
  /** 프로젝트 템플릿 목록을 읽었는가(못 읽었으면 template 지정은 거부) */
  loaded: boolean;
  /** 사람의 템플릿 고르기 창과 같은 목록·순서(폴더 전용 사본 제외) */
  templates: readonly AgentProjectTemplateRef[];
  /** 그 폴더(조상 포함)의 폴더 기본 템플릿 — 최상위는 조회하지 않음(사람 흐름과 같음) */
  folderDefault?: AgentProjectTemplateRef & { folder: string };
}

/** 쓸 템플릿 — 지정 / 폴더 기본(상속 표시) / 빈 기본값 */
export type AgentProjectTemplateChoice =
  | { source: 'given'; id: string; name: string }
  | { source: 'folder-default'; id: string; name: string; folder: string }
  | { source: 'blank' };

export interface AgentProjectCreateRequest {
  name: string;
  /** 폴더 경로('' = 최상위) */
  folder: string;
  template: AgentProjectTemplateChoice;
}

export interface AgentProjectDuplicateRequest {
  source: string;
  /** 사본 이름 — 없으면 앱 쪽이 재스캔 뒤 사람 경로와 같은 규칙(「X 복사본」)으로 정한다 */
  name?: string;
}

/** 이미지 포함 복제의 시작 요청(묶음 3 파트 3-6) — images = 준비 때 센 수·용량(진행률의 전체 수로 쓴다) */
export interface AgentProjectDeepDuplicateRequest extends AgentProjectDuplicateRequest {
  images: { files: number; bytes: number | null };
}

/**
 * 이미지 포함 복제의 시작 결과(앱 쪽 — 던지지 않는다). ok = 복사를 시작했음(아직 끝나지 않음 — changed false: 시작만 한 답은
 * 「만들었습니다」 기록·알림을 남기지 않는다. 기록·알림은 복사가 끝날 때 앱 쪽이 남긴다).
 */
export type AgentProjectDeepStartOutcome =
  | {
      ok: true;
      changed: false;
      jobId: string;
      /** 만들 사본 이름(시작 때 정한 것) */
      name: string;
      /** 넣을 폴더(원본 폴더 — '' = 최상위) */
      folder: string;
      images: { files: number; bytes: number | null };
    }
  | { ok: false; changed: false; refusal: AgentProjectMakeRefusal; detail?: string };

/** 만들기·복제의 거부·실패 사유(앱 쪽이 돌려주고 문구는 이 파일이 고른다) */
export type AgentProjectMakeRefusal =
  /** 다른 만들기·복제 호출이 아직 진행 중 */
  | 'in-progress'
  /** 같은 이름(대소문자만 다른 이름 포함)의 프로젝트가 목록에 있음 */
  | 'exists'
  /** 그 이름의 물리 폴더가 등록부에 이미 있음(목록에는 아직 없음) */
  | 'registered'
  /** 원본이 목록에 없음 */
  | 'not-found'
  /** 원본이 내부 프로젝트(숨김인데 씬 템플릿이 아님) */
  | 'internal'
  /** 원본이 숨김 씬 템플릿(사람 화면에서 복제할 수 없음) */
  | 'hidden-template'
  /** 원본·대상이 이름 변경·이동·삭제·불러오기 중 */
  | 'busy'
  /** 원본(또는 그 이름)이 다른 SDStudio 창에 열려 있음 */
  | 'other-window'
  /** 다른 창 잠금을 확인하지 못함 */
  | 'lock-unknown'
  /** 넣을 폴더가 없어짐 */
  | 'folder-missing'
  /** 쓸 템플릿이 없어짐(또는 템플릿 목록을 읽지 못함) */
  | 'template-missing'
  /** 목록 재스캔 실패 */
  | 'rescan-failed'
  /** 원본을 불러오지 못함 */
  | 'load-failed'
  /** 이름 규칙에 맞지 않음(제안 이름 포함) */
  | 'bad-name'
  /** 호출이 취소됨 */
  | 'cancelled'
  /** 서비스의 만들기가 던짐(서비스가 되감은 뒤 — 반쯤 남았을 수 있음) */
  | 'create-failed'
  /** (이미지 포함 복제) 다른 이미지 포함 복제 작업이 아직 진행 중 — detail = 그 작업 번호 */
  | 'job-running'
  /** (이미지 포함 복제) 사람이 SDStudio 에서 일하는 중 — detail = projectOpenBlocker 의 사유 */
  | 'human-busy'
  /** (이미지 포함 복제) 원본에 대기 중·진행 중인 예약 생성이 있음 */
  | 'queue-pending'
  /** (씬 템플릿 만들기 — 파트 3-8) 씬 템플릿 지정 목록을 저장할 수 없는 상태(읽기 실패·쓰기 충돌) */
  | 'not-writable';

/** 앱 쪽 결과(던지지 않는다) */
export type AgentProjectMakeOutcome =
  | {
      ok: true;
      changed: true;
      /** 만든 프로젝트 이름 */
      name: string;
      /** 지금 들어 있는 폴더('' = 최상위) */
      folder: string;
      /** 폴더로 옮기지 못한 사유(옮길 폴더가 있었는데 못 옮겼을 때만 — 그때 프로젝트는 최상위) */
      moveError?: string;
      /** (씬 템플릿 만들기 — 파트 3-8) 숨김 씬 템플릿 지정을 저장했는가(false = 만들었지만 일반 프로젝트로 보임). 다른 갈래는 없음. */
      designated?: boolean;
      /** (씬 템플릿 만들기) 지정 저장이 던진 오류 */
      designateError?: string;
    }
  | { ok: false; changed: false; refusal: AgentProjectMakeRefusal; detail?: string };

// ── 이름 규칙(앱 쪽도 같은 함수로 다시 본다) ──

/** 같은 이름으로 보는가 — 대소문자·유니코드 정규화만 다른 이름도 같은 이름(구 배치에서 같은 파일이 됨) */
export function sameProjectName(a: string, b: string): boolean {
  return a.normalize('NFC').toLowerCase() === b.normalize('NFC').toLowerCase();
}

/** 이름의 문제(없으면 null). existing = 지금 목록. 대소문자만 다른 이름이면 그 이름을 함께 적는다. */
export function agentProjectNameProblem(name: string, existing: readonly string[]): string | null {
  if (name.length === 0 || name.trim().length === 0) return '이름이 비었습니다.';
  if (name !== name.trim()) return '이름의 앞이나 끝에 공백이 있습니다(잘라 내지 않습니다 — 공백 없이 다시 넣으세요).';
  if (name.endsWith('.')) return '이름이 점(.)으로 끝납니다(파일 이름으로 쓸 수 없어 거부합니다).';
  const human = validateName(name, { kind: 'project', pathSafe: true, existing: (n) => existing.includes(n) });
  if (human) return human;
  const similar = existing.find((n) => sameProjectName(n, name));
  if (similar !== undefined) return `대소문자만 다른 프로젝트 「${similar}」가 이미 있습니다(같은 이름으로 봅니다).`;
  return null;
}

// ── 문구 ──

export const PROJECT_MAKE_UNAVAILABLE =
  '이 창에서는 프로젝트를 만들 수 없어 실행하지 않았습니다. SDStudio의 문제일 수 있으니 사용자에게 알려 주세요. 아무것도 만들지 않았습니다.';
export const PROJECT_MAKE_NOTHING = '아무것도 만들지 않았습니다.';
export const PROJECT_MAKE_PARTIAL_NOTE =
  '만드는 도중 실패했습니다 — SDStudio가 되감았지만 반쯤 만든 프로젝트(폴더)가 남았을 수 있습니다. 따로 정리하지 않았으니 사용자에게 알려 주고, project_list로 다시 확인하세요.';
export const PROJECT_DUPLICATE_PARTIAL_NOTE =
  '복제하는 도중 실패했습니다 — 사본이 반쯤 남았을 수 있습니다(첨부 파일 복사 중 실패하면 되감지 않습니다). 따로 정리하지 않았으니 사용자에게 알려 주고, project_list로 다시 확인하세요.';
export const PROJECT_MAKE_NOT_OPENED_NOTE =
  '만든 프로젝트는 자동으로 열지 않았습니다(이 창의 프로젝트는 그대로) — 내용을 편집하려면 project_open으로 연 뒤 다른 도구를 쓰세요. ' +
  '이 만들기는 되돌리기 기록이 없습니다. 지우려면 사용자가 SDStudio에서 프로젝트를 삭제해야 합니다(휴지통에 30일 남음).';
export const PROJECT_DUPLICATE_SCOPE_NOTE =
  '이미지 미포함 복제입니다 — 씬·변형 씬·사전 세팅·조각·첨부 파일(원본·마스크·바이브·레퍼런스 등)은 옮기고, 생성된 이미지는 옮기지 않았습니다.';
export const PROJECT_MAKE_RESCAN_NOTE =
  '실행하면 SDStudio가 프로젝트 목록을 다시 훑은 뒤, 같은 이름(대소문자만 다른 이름 포함)이 생겼으면 만들지 않고 거부합니다.';

function refusalHead(refusal: AgentProjectMakeRefusal, detail: string | undefined, what: '만들기' | '복제'): string {
  const d = detail ? `(${detail})` : '';
  switch (refusal) {
    case 'in-progress':
      return '다른 project_create(만들기·복제) 호출이 아직 진행 중이라 실행하지 않았습니다. 그 호출이 끝난 뒤 다시 부르세요.';
    case 'exists':
      return `같은 이름(대소문자만 다른 이름 포함)의 프로젝트가 이미 있어 만들지 않았습니다${d} — project_list로 다시 읽고 다른 이름을 선택하세요.`;
    case 'registered':
      return `그 이름의 프로젝트 폴더가 이미 저장소에 있어 만들지 않았습니다(다른 SDStudio 창이 막 만들었을 수 있음) — 잠시 뒤 project_list로 다시 읽고 다른 이름을 선택하세요.`;
    case 'not-found':
      return `원본 프로젝트가 작업 공간 목록에 없어 복제하지 않았습니다${d} — project_list로 다시 읽고 name을 그대로 넣으세요.`;
    case 'internal':
      return '원본은 SDStudio가 내부에서 쓰는 프로젝트(퀵 생성 전용)라 복제하지 않았습니다 — 사용자의 프로젝트 목록에도 나오지 않습니다.';
    case 'hidden-template':
      return '원본은 숨김 씬 템플릿이라 복제하지 않았습니다(사용자의 프로젝트 화면에서도 복제할 수 없습니다).';
    case 'busy':
      return `그 프로젝트가 이름 변경·이동·삭제·불러오기 중이라 실행하지 않았습니다${d} — 잠시 뒤 다시 시도하세요.`;
    case 'other-window':
      return `그 프로젝트가 다른 SDStudio 창에 열려 있어 실행하지 않았습니다${d} — 사용자에게 그 창을 닫아 달라고 알려 주세요.`;
    case 'lock-unknown':
      return `다른 SDStudio 창에 열려 있는지 확인하지 못해 실행하지 않았습니다${d} — 잠시 뒤 다시 시도하세요.`;
    case 'folder-missing':
      return `넣을 폴더가 없어져 만들지 않았습니다${d} — project_list로 다시 읽으세요.`;
    case 'template-missing':
      return `쓸 프로젝트 템플릿을 찾지 못해 만들지 않았습니다${d} — project_list의 projectTemplates를 다시 읽으세요.`;
    case 'rescan-failed':
      return `프로젝트 목록을 다시 훑지 못해(같은 이름을 확인할 수 없음) 만들지 않았습니다${d} — 저장소 문제일 수 있으니 사용자에게 알려 주세요.`;
    case 'load-failed':
      return `원본 프로젝트를 불러오지 못해 복제하지 않았습니다${d} — 저장소 문제일 수 있으니 사용자에게 알려 주세요.`;
    case 'bad-name':
      return `이름이 규칙에 맞지 않아 만들지 않았습니다${d}.`;
    case 'cancelled':
      return CONFIRM_CANCELLED;
    case 'create-failed':
      return `프로젝트 ${what}에 실패했습니다${d}.`;
    case 'job-running':
      return `다른 이미지 포함 복제 작업${detail ? `(작업 번호 ${detail})` : ''}이 아직 진행 중이라 시작하지 않았습니다 — job_status로 그 작업이 끝난 것을 확인한 뒤 다시 부르세요(파일 복사 작업은 한 번에 하나).`;
    case 'human-busy':
      return `사용자가 SDStudio에서 작업 중이라(${humanBusyText(detail)}) 시작하지 않았습니다 — 이미지 포함 복제는 복사하는 동안 화면을 진행 창으로 막으므로, 사용자가 하던 일을 마친 뒤 다시 시도하세요.`;
    case 'queue-pending':
      return `원본 프로젝트에 대기 중이거나 진행 중인 예약 생성이 있어 복제하지 않았습니다${d} — 생성이 끝난 뒤 다시 부르세요(복사 도중 생긴 이미지는 사본에서 빠지므로).`;
    case 'not-writable':
      return `씬 템플릿 지정 목록을 저장할 수 없는 상태라(읽기 실패 또는 다른 창과의 쓰기 충돌) 만들지 않았습니다${d} — 사용자에게 알려 주세요(SDStudio의 씬 템플릿 관리 창을 열어 「다시 읽기」로 풀릴 수 있습니다).`;
    default:
      return `프로젝트 ${what}를 하지 않았습니다.`;
  }
}

/** 거부·실패 결과(만들기 실패는 반쯤 남았을 수 있다는 안내를 붙인다) */
export function projectMakeRefusalText(
  refusal: AgentProjectMakeRefusal,
  detail: string | undefined,
  what: '만들기' | '복제',
): string {
  const head = refusalHead(refusal, detail, what);
  if (refusal === 'create-failed') return `${head} ${what === '복제' ? PROJECT_DUPLICATE_PARTIAL_NOTE : PROJECT_MAKE_PARTIAL_NOTE}`;
  if (refusal === 'cancelled') return head;
  return `${head} ${PROJECT_MAKE_NOTHING}`;
}

const errText = (e: unknown): string => (e instanceof Error && e.message ? e.message : String(e));

/** 알림·「최근 한 일」 이름표(머리 「에이전트: 」 — 「최근 한 일」은 머리를 뺀 말을 보인다) */
export function projectCreateLabel(name: string): string {
  return `에이전트: 프로젝트 만들기 「${name}」`;
}
export function projectDuplicateLabel(source: string, name: string): string {
  return `에이전트: 프로젝트 복제(이미지 미포함) 「${source}」 → 「${name}」`;
}

// ── 공용 준비 조각 ──

type SnapRead = { ok: true; snap: AgentProjectListSnapshot } | { ok: false; result: AgentToolResult };

function readSnapshot(deps: AgentReadDeps): SnapRead {
  if (!deps.projectList) return { ok: false, result: toolError(PROJECT_MAKE_UNAVAILABLE) };
  let snap: AgentProjectListSnapshot;
  try {
    snap = deps.projectList();
  } catch (e) {
    return { ok: false, result: toolError(`프로젝트 목록을 읽지 못해 실행하지 않았습니다(${errText(e)}). ${PROJECT_MAKE_NOTHING}`) };
  }
  if (snap.listState === 'loading') {
    return {
      ok: false,
      result: toolError(`SDStudio가 아직 프로젝트 목록을 처음 읽는 중입니다. 잠시 뒤 다시 부르세요. ${PROJECT_MAKE_NOTHING}`),
    };
  }
  return { ok: true, snap };
}

const folderHas = (snap: AgentProjectListSnapshot, folder: string): boolean =>
  folder === '' || snap.folders.some((f) => f.path === folder);

const no = <P>(text: string): WorkspacePrepared<P> => ({ ok: false, result: toolError(text) });

/** 만든 뒤의 새 listRevision(스냅숏을 다시 읽음 — 못 읽으면 null) */
function listRevisionNow(deps: AgentReadDeps): string | null {
  try {
    const snap = deps.projectList?.();
    return snap ? snapshotListRevision(snap) : null;
  } catch {
    return null;
  }
}

function templateView(t: AgentProjectTemplateChoice) {
  if (t.source === 'blank') return { source: 'blank' as const };
  if (t.source === 'given') return { source: 'given' as const, id: t.id, name: t.name };
  return { source: 'folder-default' as const, id: t.id, name: t.name, folder: t.folder };
}

const TEMPLATE_SOURCE_TEXT = {
  given: '지정한 템플릿',
  'folder-default': '폴더 기본 템플릿(사용자가 그 폴더에 만들 때와 같이 자동 적용 — 상속 표시가 남음)',
  blank: '빈 기본값(사용자의 「빈 프로젝트」와 같음)',
} as const;

// ── project_create ──

/** 만들기 갈래(source 없음)의 입력 */
export interface ProjectCreateInput {
  name: string;
  folder: string;
  template: string | undefined;
}

/**
 * project_create 의 입력 — source 가 있으면 복제 갈래(ProjectDuplicateInput — 2026-12-04 통폐합 1군 전의 project_duplicate),
 * sceneTemplate: true 면 씬 템플릿 갈래(ProjectSceneTemplateInput — 묶음 3 파트 3-8, source 유무와 함께)
 */
export type ProjectCreateCallInput = ProjectCreateInput | ProjectDuplicateInput | ProjectSceneTemplateInput;

/** 씬 템플릿 갈래의 입력(파트 3-8) — source 없음 = 빈 씬 템플릿(name 필수), 있음 = 그 프로젝트를 이미지 없이 복사(name 선택) */
export interface ProjectSceneTemplateInput {
  sceneTemplate: true;
  source?: string;
  name?: string;
}

const isSceneTemplateInput = (input: ProjectCreateCallInput): input is ProjectSceneTemplateInput => 'sceneTemplate' in input;
const isDuplicateInput = (input: ProjectCreateCallInput): input is ProjectDuplicateInput =>
  'source' in input && !isSceneTemplateInput(input);

export function parseProjectCreate(args: unknown): ProjectCreateCallInput {
  const obj = readArgs(args, ['name', 'folder', 'template', 'source', 'includeImages', 'sceneTemplate']);
  const sceneTemplate = obj.sceneTemplate;
  if (sceneTemplate !== undefined && typeof sceneTemplate !== 'boolean') {
    throw new ActionInputError('sceneTemplate은 true 또는 false여야 합니다(빼면 false — 보통 프로젝트).');
  }
  if (sceneTemplate === true) return parseSceneTemplate(obj);
  if (obj.source !== undefined) {
    if (obj.folder !== undefined) throw new ActionInputError('source(복제)와 folder는 함께 쓸 수 없습니다(사본은 원본과 같은 폴더에 들어갑니다).');
    if (obj.template !== undefined) throw new ActionInputError('source(복제)와 template은 함께 쓸 수 없습니다(사본은 원본의 내용을 그대로 씁니다).');
    return parseProjectDuplicate(obj);
  }
  if (obj.includeImages !== undefined) throw new ActionInputError('includeImages는 source(복제할 프로젝트)와 함께만 쓸 수 있습니다.');
  const name = obj.name;
  if (typeof name !== 'string' || name.length === 0 || name.length > PROJECT_NAME_MAX_LENGTH) {
    throw new ActionInputError(`name은 1~${PROJECT_NAME_MAX_LENGTH}자의 문자열이어야 합니다(복제면 source를 넣으세요).`);
  }
  const folder = optString(obj, 'folder', PROJECT_FOLDER_MAX_LENGTH) ?? '';
  const template = obj.template;
  if (template !== undefined && (typeof template !== 'string' || template.length === 0 || template.length > 200)) {
    throw new ActionInputError('template은 project_list의 projectTemplates에 있는 id(1~200자)여야 합니다.');
  }
  return { name, folder, template: template as string | undefined };
}

interface CreatePlan {
  name: string;
  folder: string;
  template: AgentProjectTemplateChoice;
}

const writerWith = <K extends keyof AgentWriteOps>(deps: AgentReadDeps, ...keys: K[]): AgentWriteOps | undefined => {
  const w = deps.writer;
  if (!w) return undefined;
  return keys.every((k) => typeof w[k] === 'function') ? w : undefined;
};

async function prepareCreate(input: ProjectCreateInput, deps: AgentReadDeps): Promise<WorkspacePrepared<CreatePlan>> {
  const writer = writerWith(deps, 'createProject', 'projectTemplatesFor');
  if (!writer) return no(PROJECT_MAKE_UNAVAILABLE);
  const read = readSnapshot(deps);
  if (!read.ok) return read;
  const snap = read.snap;
  const scope = projectScopeFrom(deps, snap);
  if (scope && !scopeAllowsCreating(scope)) return no(PROJECT_SCOPE_NO_CREATE);
  if (scope && !scopeAllowsFolder(scope, input.folder)) return no(`${folderScopeMissing(input.folder)} ${PROJECT_MAKE_NOTHING}`);
  const problem = agentProjectNameProblem(input.name, snap.names);
  if (problem) return no(`${problem} ${PROJECT_MAKE_NOTHING}`);
  if (!folderHas(snap, input.folder)) return no(`${projectFolderMissing(input.folder)} ${PROJECT_MAKE_NOTHING}`);

  let info: AgentProjectTemplateInfo;
  try {
    info = await writer.projectTemplatesFor!(input.folder);
  } catch (e) {
    return no(`프로젝트 템플릿을 읽지 못해 실행하지 않았습니다(${errText(e)}). ${PROJECT_MAKE_NOTHING}`);
  }
  let template: AgentProjectTemplateChoice;
  if (input.template !== undefined) {
    if (!info.loaded) {
      return no(`프로젝트 템플릿 목록을 읽지 못해 template을 쓸 수 없습니다 — template을 빼면 폴더 기본 템플릿이나 빈 기본값으로 만듭니다. ${PROJECT_MAKE_NOTHING}`);
    }
    const hit = info.templates.find((t) => t.id === input.template);
    if (!hit) {
      return {
        ok: false,
        result: {
          ...toolError(
            `프로젝트 템플릿 id 「${input.template}」가 없습니다 — 아래 projectTemplates의 id를 그대로 넣으세요(없으면 template을 빼세요). ${PROJECT_MAKE_NOTHING}`,
          ),
          structuredContent: { ok: false, changed: false, projectTemplates: info.templates.map((t) => ({ id: t.id, name: t.name })) },
        },
      };
    }
    template = { source: 'given', id: hit.id, name: hit.name };
  } else if (info.folderDefault) {
    template = { source: 'folder-default', ...info.folderDefault };
  } else {
    template = { source: 'blank' };
  }
  return { ok: true, plan: { name: input.name, folder: input.folder, template } };
}

/** 동기 다시 확인 — 메모리 목록으로 같은 이름·폴더(최종 방어선은 앱 쪽의 「재스캔 뒤 동기 검사」) */
function recheckCreate(plan: CreatePlan, deps: AgentReadDeps): AgentToolResult | null {
  const read = readSnapshot(deps);
  if (!read.ok) return read.result;
  const problem = agentProjectNameProblem(plan.name, read.snap.names);
  if (problem) return toolError(`${problem} ${PROJECT_MAKE_NOTHING}`);
  if (!folderHas(read.snap, plan.folder)) return toolError(`${projectFolderMissing(plan.folder)} ${PROJECT_MAKE_NOTHING}`);
  if (deps.writer?.projectBusyByName?.(plan.name)) return toolError(projectMakeRefusalText('busy', plan.name, '만들기'));
  return null;
}

function previewCreate(plan: CreatePlan): AgentToolResult {
  return okResult({
    preview: true,
    wouldCreate: { name: plan.name, folder: plan.folder },
    template: templateView(plan.template),
    note: [
      `${PREVIEW_NOTE} ${PROJECT_MAKE_NOTHING}`,
      `템플릿: ${TEMPLATE_SOURCE_TEXT[plan.template.source]}.`,
      PROJECT_MAKE_RESCAN_NOTE,
      '실행해도 만든 프로젝트를 자동으로 열지 않습니다.',
    ].join(' '),
  }).result;
}

function reportMade(
  deps: AgentReadDeps,
  outcome: AgentProjectMakeOutcome | null,
  what: '만들기' | '복제',
  extra: Record<string, unknown>,
  notes: readonly string[],
): AgentToolResult {
  if (!outcome) return toolError(`프로젝트 ${what}를 하지 않았습니다. ${PROJECT_MAKE_NOTHING}`);
  if (!outcome.ok) return toolError(projectMakeRefusalText(outcome.refusal, outcome.detail, what));
  const moveFailed = outcome.moveError !== undefined;
  return okResult({
    created: { name: outcome.name, folder: outcome.folder },
    ...extra,
    folderMoveFailed: moveFailed,
    ...(moveFailed ? { folderMoveError: outcome.moveError } : {}),
    listRevision: listRevisionNow(deps),
    note: [
      ...(moveFailed
        ? [`프로젝트는 만들었지만 폴더로 옮기지 못해 최상위에 있습니다(${outcome.moveError}).`]
        : []),
      ...notes,
      PROJECT_MAKE_NOT_OPENED_NOTE,
    ].join(' '),
  }).result;
}

function createSteps(ctx: ActionContext<AgentReadDeps>, input: ProjectCreateInput) {
  const deps = ctx.deps;
  return {
    prepare: () => prepareCreate(input, deps),
    recheck: (plan: CreatePlan) => recheckCreate(plan, deps),
    preview: (plan: CreatePlan) => previewCreate(plan),
    // 첫 await 전에 앱 쪽 함수가 시작된다(그 안의 재스캔 → 동기 검사 → 서비스 시작이 최종 방어선)
    apply: (plan: CreatePlan) =>
      deps.writer!.createProject!({ name: plan.name, folder: plan.folder, template: plan.template }, ctx.signal),
    report: (plan: CreatePlan, extra: { outcome: AgentProjectMakeOutcome | null }) =>
      reportMade(deps, extra.outcome, '만들기', { template: templateView(plan.template) }, [
        `템플릿: ${TEMPLATE_SOURCE_TEXT[plan.template.source]}.`,
      ]),
    reportFailure: (_plan: CreatePlan, error: unknown) =>
      toolError(`프로젝트 만들기에 실패했습니다(${errText(error)}). ${PROJECT_MAKE_PARTIAL_NOTE}`),
    activity: (_plan: CreatePlan, outcome: AgentProjectMakeOutcome) => {
      const name = outcome.ok ? outcome.name : _plan.name;
      return {
        tool: 'project_create' as const,
        label: projectCreateLabel(name),
        changedCount: 1,
        targets: [name],
        project: name,
        createdProject: name,
      };
    },
  };
}

// ── 복제(project_create 의 source 인자 — 2026-12-04 통폐합 1군 전의 project_duplicate. 이미지 미포함, 이미지 포함은 아래 「이미지 포함 복제」 절) ──

export interface ProjectDuplicateInput {
  source: string;
  name: string | undefined;
  /** 이미지 포함 복제(묶음 3 파트 3-6) — 있을 때만 true(없거나 false 면 이미지 미포함 — 종전과 같음) */
  includeImages?: true;
}

/** 복제 갈래의 칸(source·name·includeImages) — obj 는 parseProjectCreate 가 이미 읽고 folder·template 이 없음을 확인한 입력 */
function parseProjectDuplicate(obj: Record<string, unknown>): ProjectDuplicateInput {
  const source = obj.source;
  if (typeof source !== 'string' || source.length === 0 || source.length > PROJECT_NAME_MAX_LENGTH) {
    throw new ActionInputError(`source는 1~${PROJECT_NAME_MAX_LENGTH}자의 문자열이어야 합니다(project_list의 name 그대로).`);
  }
  const name = obj.name;
  if (name !== undefined && (typeof name !== 'string' || name.length === 0 || name.length > PROJECT_NAME_MAX_LENGTH)) {
    throw new ActionInputError(`name은 1~${PROJECT_NAME_MAX_LENGTH}자의 문자열이어야 합니다(빼면 「원본 이름 복사본」).`);
  }
  const includeImages = obj.includeImages;
  if (includeImages !== undefined && typeof includeImages !== 'boolean') {
    throw new ActionInputError('includeImages는 true 또는 false여야 합니다(빼면 false — 이미지 미포함).');
  }
  return { source, name: name as string | undefined, ...(includeImages === true ? { includeImages: true as const } : {}) };
}

/** 씬 템플릿 갈래의 칸(sceneTemplate: true — source·name). folder·template·includeImages: true 는 입력 오류. */
function parseSceneTemplate(obj: Record<string, unknown>): ProjectSceneTemplateInput {
  if (obj.folder !== undefined) throw new ActionInputError('sceneTemplate과 folder는 함께 쓸 수 없습니다(씬 템플릿은 숨김 프로젝트라 폴더에 넣지 않습니다).');
  if (obj.template !== undefined) throw new ActionInputError('sceneTemplate과 template은 함께 쓸 수 없습니다(빈 씬 템플릿 또는 source의 사본만 만듭니다).');
  if (obj.includeImages === true) throw new ActionInputError('sceneTemplate과 includeImages: true는 함께 쓸 수 없습니다(씬 템플릿은 이미지 없이 만듭니다).');
  if (obj.includeImages !== undefined && obj.includeImages !== false) {
    throw new ActionInputError('includeImages는 true 또는 false여야 합니다(빼면 false — 이미지 미포함).');
  }
  if (obj.includeImages === false && obj.source === undefined) {
    throw new ActionInputError('includeImages는 source(복제할 프로젝트)와 함께만 쓸 수 있습니다.');
  }
  const source = obj.source;
  if (source !== undefined && (typeof source !== 'string' || source.length === 0 || source.length > PROJECT_NAME_MAX_LENGTH)) {
    throw new ActionInputError(`source는 1~${PROJECT_NAME_MAX_LENGTH}자의 문자열이어야 합니다(project_list의 name 그대로).`);
  }
  const name = obj.name;
  if (source === undefined) {
    if (typeof name !== 'string' || name.length === 0 || name.length > PROJECT_NAME_MAX_LENGTH) {
      throw new ActionInputError(`빈 씬 템플릿은 name이 필요합니다(1~${PROJECT_NAME_MAX_LENGTH}자 — 프로젝트를 복사해 만들려면 source를 넣으세요).`);
    }
    return { sceneTemplate: true, name };
  }
  if (name !== undefined && (typeof name !== 'string' || name.length === 0 || name.length > PROJECT_NAME_MAX_LENGTH)) {
    throw new ActionInputError(`name은 1~${PROJECT_NAME_MAX_LENGTH}자의 문자열이어야 합니다(빼면 「원본 이름 복사본」).`);
  }
  return { sceneTemplate: true, source: source as string, ...(name !== undefined ? { name: name as string } : {}) };
}

interface DuplicatePlan {
  source: string;
  /** 사본 이름(지정 또는 지금 목록 기준의 제안) */
  name: string;
  nameGiven: boolean;
  folder: string;
}

/** 지금 목록 기준의 사본 이름 제안(사람 경로와 같은 규칙 — 겹침은 대소문자 무시로 더 엄격하게) */
export function suggestDuplicateName(source: string, existing: readonly string[]): string {
  return suggestFolderCopyName(source, (n) => existing.some((e) => sameProjectName(e, n)));
}

/** 원본 확인(메모리 스냅숏 + 바쁨) — 문제면 거부 결과 */
function sourceProblem(source: string, snap: AgentProjectListSnapshot, writer: AgentWriteOps): AgentToolResult | null {
  if (!snap.names.includes(source)) return toolError(projectMakeRefusalText('not-found', source, '복제'));
  if (snap.hidden.includes(source)) {
    return toolError(projectMakeRefusalText(snap.sceneTemplates.includes(source) ? 'hidden-template' : 'internal', undefined, '복제'));
  }
  if (writer.projectBusyByName?.(source)) return toolError(projectMakeRefusalText('busy', source, '복제'));
  return null;
}

async function prepareDuplicate(
  input: ProjectDuplicateInput,
  deps: AgentReadDeps,
  need: keyof AgentWriteOps = 'duplicateProjectShallow',
): Promise<WorkspacePrepared<DuplicatePlan>> {
  const writer = writerWith(deps, need);
  if (!writer) return no(PROJECT_MAKE_UNAVAILABLE);
  const read = readSnapshot(deps);
  if (!read.ok) return read;
  const snap = read.snap;
  // 열람 범위: 사본은 원본의 폴더에 놓인다. 지금 프로젝트 하나로 제한된 범위에서는 사본이 범위 밖이 되므로 만들지 않는다
  const scope = projectScopeFrom(deps, snap);
  if (scope && !scopeAllowsCreating(scope)) return no(PROJECT_SCOPE_NO_CREATE);
  if (scope && !scopeAllowsProject(scope, snap, input.source)) return no(`${projectScopeMissing(input.source)} ${PROJECT_MAKE_NOTHING}`);
  if (scope && !scopeAllowsFolder(scope, typeof snap.folderOf[input.source] === 'string' ? (snap.folderOf[input.source] as string) : '')) {
    return no(PROJECT_SCOPE_NO_CREATE);
  }
  const bad = sourceProblem(input.source, snap, writer);
  if (bad) return { ok: false, result: bad };
  // 다른 창에 열림(읽기만 — 앱 쪽이 시작 전에 다시 본다). 모르면 앱 쪽에 맡긴다.
  if (deps.projectOpenElsewhere) {
    let elsewhere: boolean | undefined;
    try {
      elsewhere = await deps.projectOpenElsewhere(input.source);
    } catch {
      elsewhere = undefined;
    }
    if (elsewhere === true) return no(projectMakeRefusalText('other-window', input.source, '복제'));
  }
  const nameGiven = input.name !== undefined;
  const name = input.name ?? suggestDuplicateName(input.source, snap.names);
  const problem = agentProjectNameProblem(name, snap.names);
  if (problem) return no(`${nameGiven ? '' : `제안한 사본 이름 「${name}」 이 맞지 않습니다 — name 을 직접 넣으세요. `}${problem} ${PROJECT_MAKE_NOTHING}`);
  const f = snap.folderOf[input.source];
  return { ok: true, plan: { source: input.source, name, nameGiven, folder: typeof f === 'string' ? f : '' } };
}

function recheckDuplicate(plan: DuplicatePlan, deps: AgentReadDeps): AgentToolResult | null {
  const writer = deps.writer;
  if (!writer) return toolError(PROJECT_MAKE_UNAVAILABLE);
  const read = readSnapshot(deps);
  if (!read.ok) return read.result;
  const bad = sourceProblem(plan.source, read.snap, writer);
  if (bad) return bad;
  // 제안 이름은 앱 쪽이 재스캔 뒤 다시 정한다 — 지정 이름만 여기서 다시 본다
  if (plan.nameGiven) {
    const problem = agentProjectNameProblem(plan.name, read.snap.names);
    if (problem) return toolError(`${problem} ${PROJECT_MAKE_NOTHING}`);
  }
  return null;
}

function previewDuplicate(plan: DuplicatePlan): AgentToolResult {
  return okResult({
    preview: true,
    wouldCreate: { name: plan.name, folder: plan.folder },
    source: plan.source,
    nameSuggested: !plan.nameGiven,
    images: false,
    note: [
      `${PREVIEW_NOTE} ${PROJECT_MAKE_NOTHING}`,
      PROJECT_DUPLICATE_SCOPE_NOTE,
      ...(plan.nameGiven ? [] : ['사본 이름은 실행 때의 목록으로 다시 정하므로 달라질 수 있습니다.']),
      PROJECT_MAKE_RESCAN_NOTE,
      '실행해도 사본을 자동으로 열지 않습니다.',
    ].join(' '),
  }).result;
}

function duplicateSteps(ctx: ActionContext<AgentReadDeps>, input: ProjectDuplicateInput) {
  const deps = ctx.deps;
  return {
    prepare: () => prepareDuplicate(input, deps),
    recheck: (plan: DuplicatePlan) => recheckDuplicate(plan, deps),
    preview: (plan: DuplicatePlan) => previewDuplicate(plan),
    apply: (plan: DuplicatePlan) =>
      deps.writer!.duplicateProjectShallow!(
        plan.nameGiven ? { source: plan.source, name: plan.name } : { source: plan.source },
        ctx.signal,
      ),
    report: (plan: DuplicatePlan, extra: { outcome: AgentProjectMakeOutcome | null }) =>
      reportMade(deps, extra.outcome, '복제', { source: plan.source, images: false }, [PROJECT_DUPLICATE_SCOPE_NOTE]),
    reportFailure: (_plan: DuplicatePlan, error: unknown) =>
      toolError(`프로젝트 복제에 실패했습니다(${errText(error)}). ${PROJECT_DUPLICATE_PARTIAL_NOTE}`),
    activity: (plan: DuplicatePlan, outcome: AgentProjectMakeOutcome) => {
      const name = outcome.ok ? outcome.name : plan.name;
      return {
        tool: 'project_create' as const,
        label: projectDuplicateLabel(plan.source, name),
        changedCount: 1,
        targets: [name],
        project: name,
        createdProject: name,
      };
    },
  };
}

// ── 씬 템플릿 만들기(묶음 3 파트 3-8 — project_create 의 sceneTemplate: true) ──
//
// 사람의 씬 템플릿 만들기와 같은 범위: source 없음 = 빈 씬 템플릿(사람의 「빈 씬 템플릿」 — 사람은 만든 뒤 열지만 에이전트는 열지 않는다),
// source 있음 = 그 프로젝트의 얕은 사본(생성 씬·사전 세팅·조각 — 이미지·변형 씬 없음)을 숨김 씬 템플릿으로(관리 창 「현재 씬 전체로 만들기」·
// 「복제」, 서랍 「씬 템플릿으로 만들기」). 원본이 씬 템플릿이어도 된다(관리 창 「복제」). 폴더에 넣지 않는다(사람도 넣지 않음 — 최상위).
// 실제 만들기·지정은 실행기 makeSceneTemplate 한 번(앱 쪽 models/agentSceneTemplateApp.ts — 쓰기 가능 확인 → 재스캔 → 같은 동기 구간의 이름
// 확인 → 서비스 시작 → 지정). 되돌리기 기록 없음·recovery trash(사람은 씬 템플릿 관리 창에서 삭제 → 프로젝트 휴지통 30일).

export const SCENE_TEMPLATE_SCOPE_NOTE =
  '씬 템플릿은 이미지 없는 숨김 프로젝트입니다 — 생성 씬·사전 세팅·조각 같은 설정만 옮기고 변형 씬·생성 이미지·바이브 같은 첨부 파일은 옮기지 않습니다(사용자의 「씬 템플릿으로 만들기」와 같은 범위). 사용자의 프로젝트 목록에는 보이지 않고 씬 템플릿 관리 창에 나옵니다.';
export const SCENE_TEMPLATE_EMPTY_NOTE =
  '빈 씬 템플릿입니다(씬 없음) — 씬을 채우려면 project_open으로 연 뒤 scene_manage 등으로 편집하세요.';
export const SCENE_TEMPLATE_NOT_DESIGNATED_NOTE =
  '프로젝트는 만들었지만 씬 템플릿 지정 목록을 저장하지 못해 일반 프로젝트로 보입니다(사용자가 만들 때와 같은 드문 경우 — 다른 창과의 쓰기 충돌 등). 사용자에게 알려 주세요.';

export function sceneTemplateCreateLabel(name: string, source?: string): string {
  return source === undefined ? `에이전트: 빈 씬 템플릿 만들기 「${name}」` : `에이전트: 씬 템플릿 만들기 「${source}」 → 「${name}」`;
}

interface SceneTemplatePlan {
  source?: string;
  name: string;
  nameGiven: boolean;
}

const TEMPLATES_UNAVAILABLE_TEXT = `씬 템플릿 지정 목록을 읽지 못한 상태라 만들지 않았습니다 — 사용자에게 알려 주세요(SDStudio의 씬 템플릿 관리 창을 열어 「다시 읽기」로 풀릴 수 있습니다). ${PROJECT_MAKE_NOTHING}`;

/** 씬 템플릿의 원본 확인(메모리 스냅숏 + 바쁨) — 씬 템플릿 원본은 허용, 숨김인데 씬 템플릿이 아니면 내부 프로젝트로 거부 */
function templateSourceProblem(source: string, snap: AgentProjectListSnapshot, writer: AgentWriteOps): AgentToolResult | null {
  if (!snap.names.includes(source)) return toolError(projectMakeRefusalText('not-found', source, '만들기'));
  if (snap.hidden.includes(source) && !snap.sceneTemplates.includes(source)) {
    return toolError(projectMakeRefusalText('internal', undefined, '만들기'));
  }
  if (writer.projectBusyByName?.(source)) return toolError(projectMakeRefusalText('busy', source, '만들기'));
  return null;
}

async function prepareSceneTemplate(input: ProjectSceneTemplateInput, deps: AgentReadDeps): Promise<WorkspacePrepared<SceneTemplatePlan>> {
  const writer = writerWith(deps, 'makeSceneTemplate');
  if (!writer) return no(PROJECT_MAKE_UNAVAILABLE);
  const read = readSnapshot(deps);
  if (!read.ok) return read;
  const snap = read.snap;
  const scope = projectScopeFrom(deps, snap);
  if (scope && !scopeAllowsCreating(scope)) return no(PROJECT_SCOPE_NO_CREATE);
  if (scope && input.source !== undefined && !scopeAllowsSource(scope, snap, input.source)) {
    return no(`${projectScopeMissing(input.source)} ${PROJECT_MAKE_NOTHING}`);
  }
  if (snap.templatesUnavailable) return no(TEMPLATES_UNAVAILABLE_TEXT);
  if (input.source !== undefined) {
    const bad = templateSourceProblem(input.source, snap, writer);
    if (bad) return { ok: false, result: bad };
    // 다른 창에 열림(읽기만 — 앱 쪽이 시작 전에 다시 본다). 모르면 앱 쪽에 맡긴다.
    if (deps.projectOpenElsewhere) {
      let elsewhere: boolean | undefined;
      try {
        elsewhere = await deps.projectOpenElsewhere(input.source);
      } catch {
        elsewhere = undefined;
      }
      if (elsewhere === true) return no(projectMakeRefusalText('other-window', input.source, '만들기'));
    }
  }
  const nameGiven = input.name !== undefined;
  const name = input.name ?? suggestDuplicateName(input.source as string, snap.names);
  const problem = agentProjectNameProblem(name, snap.names);
  if (problem) return no(`${nameGiven ? '' : `제안한 이름 「${name}」 이 맞지 않습니다 — name 을 직접 넣으세요. `}${problem} ${PROJECT_MAKE_NOTHING}`);
  return { ok: true, plan: { ...(input.source !== undefined ? { source: input.source } : {}), name, nameGiven } };
}

function recheckSceneTemplate(plan: SceneTemplatePlan, deps: AgentReadDeps): AgentToolResult | null {
  const writer = deps.writer;
  if (!writer) return toolError(PROJECT_MAKE_UNAVAILABLE);
  const read = readSnapshot(deps);
  if (!read.ok) return read.result;
  if (read.snap.templatesUnavailable) return toolError(TEMPLATES_UNAVAILABLE_TEXT);
  if (plan.source !== undefined) {
    const bad = templateSourceProblem(plan.source, read.snap, writer);
    if (bad) return bad;
  }
  // 제안 이름은 앱 쪽이 재스캔 뒤 다시 정한다 — 지정 이름만 여기서 다시 본다
  if (plan.nameGiven) {
    const problem = agentProjectNameProblem(plan.name, read.snap.names);
    if (problem) return toolError(`${problem} ${PROJECT_MAKE_NOTHING}`);
    if (writer.projectBusyByName?.(plan.name)) return toolError(projectMakeRefusalText('busy', plan.name, '만들기'));
  }
  return null;
}

function previewSceneTemplate(plan: SceneTemplatePlan): AgentToolResult {
  return okResult({
    preview: true,
    wouldCreate: { name: plan.name, folder: '' },
    sceneTemplate: true,
    ...(plan.source !== undefined ? { source: plan.source } : {}),
    nameSuggested: !plan.nameGiven,
    note: [
      `${PREVIEW_NOTE} ${PROJECT_MAKE_NOTHING}`,
      plan.source === undefined ? SCENE_TEMPLATE_EMPTY_NOTE : SCENE_TEMPLATE_SCOPE_NOTE,
      ...(plan.nameGiven ? [] : ['이름은 실행 때의 목록으로 다시 정하므로 달라질 수 있습니다.']),
      PROJECT_MAKE_RESCAN_NOTE,
      '실행해도 만든 씬 템플릿을 자동으로 열지 않습니다.',
    ].join(' '),
  }).result;
}

function reportSceneTemplate(deps: AgentReadDeps, plan: SceneTemplatePlan, outcome: AgentProjectMakeOutcome | null): AgentToolResult {
  if (outcome && outcome.ok) {
    const designated = outcome.designated === true;
    return reportMade(
      deps,
      outcome,
      '만들기',
      {
        sceneTemplate: designated,
        ...(plan.source !== undefined ? { source: plan.source } : {}),
        ...(designated ? {} : { sceneTemplateDesignated: false, ...(outcome.designateError ? { designateError: outcome.designateError } : {}) }),
      },
      [
        ...(designated ? [] : [SCENE_TEMPLATE_NOT_DESIGNATED_NOTE]),
        plan.source === undefined ? SCENE_TEMPLATE_EMPTY_NOTE : SCENE_TEMPLATE_SCOPE_NOTE,
      ],
    );
  }
  return reportMade(deps, outcome, '만들기', {}, []);
}

function sceneTemplateSteps(ctx: ActionContext<AgentReadDeps>, input: ProjectSceneTemplateInput) {
  const deps = ctx.deps;
  return {
    prepare: () => prepareSceneTemplate(input, deps),
    recheck: (plan: SceneTemplatePlan) => recheckSceneTemplate(plan, deps),
    preview: (plan: SceneTemplatePlan) => previewSceneTemplate(plan),
    // 첫 await 전에 앱 쪽 함수가 시작된다(그 안의 쓰기 가능 확인 → 재스캔 → 같은 동기 구간의 이름 확인 → 서비스 시작이 최종 방어선)
    apply: (plan: SceneTemplatePlan) =>
      deps.writer!.makeSceneTemplate!(
        {
          ...(plan.source !== undefined ? { source: plan.source } : {}),
          ...(plan.nameGiven || plan.source === undefined ? { name: plan.name } : {}),
        },
        ctx.signal,
      ),
    report: (plan: SceneTemplatePlan, extra: { outcome: AgentProjectMakeOutcome | null }) => reportSceneTemplate(deps, plan, extra.outcome),
    reportFailure: (_plan: SceneTemplatePlan, error: unknown) =>
      toolError(`씬 템플릿 만들기에 실패했습니다(${errText(error)}). ${PROJECT_MAKE_PARTIAL_NOTE}`),
    activity: (plan: SceneTemplatePlan, outcome: AgentProjectMakeOutcome) => {
      const name = outcome.ok ? outcome.name : plan.name;
      return {
        tool: 'project_create' as const,
        label: sceneTemplateCreateLabel(name, plan.source),
        changedCount: 1,
        targets: [name],
        project: name,
        createdProject: name,
      };
    },
  };
}

// ── 이미지 포함 복제(묶음 3 파트 3-6 — project_create 의 source + includeImages: true, 옛 project_duplicate 의 그것. 긴 작업) ──
//
// 준비(prepare): 미포함 복제와 같은 검사 + 원본의 예약 생성·진행 중인 복제 작업 확인 + 이미지 수·용량 세기(실행기 inspectDeepCopy — 읽기만)
// + 여유 공간 확인. 시작(apply): 실행기 duplicateProjectDeep 한 번 — 앱 쪽이 「사람이 일하는 중」·원본·예약을 다시 보고, 같은 동기 구간에서
// 이름을 정해 작업 기록·진행 창·서비스의 복사를 시작한 뒤 **기다리지 않고** 작업 번호를 답한다(changed false — 이 답에서는 기록·알림 없음).
// 끝맺음(폴더 배치·기록·알림·작업 기록)은 앱 쪽이 복사가 끝난 뒤에 한다. 결과는 job_status.

interface DeepDuplicatePlan extends DuplicatePlan {
  images: AgentDeepCopyInspection;
}

/** 원본의 예약 생성(대기 중 + 진행 중) — 남아 있으면 그 수(모르면 0) */
function sourceQueueRemain(deps: AgentReadDeps, source: string): { remain: number; running: boolean } {
  try {
    const q = deps.queue();
    const r = q.projectRemains?.[source];
    return { remain: typeof r === 'number' && r > 0 ? r : 0, running: q.runningProject === source };
  } catch {
    return { remain: 0, running: false };
  }
}

function queueProblem(deps: AgentReadDeps, source: string): AgentToolResult | null {
  const q = sourceQueueRemain(deps, source);
  if (q.remain === 0 && !q.running) return null;
  return toolError(projectMakeRefusalText('queue-pending', q.remain > 0 ? `남은 ${q.remain}장` : '진행 중', '복제'));
}

/** 같은 종류의 진행 중 작업(등록부를 못 읽으면 앱 쪽에 맡김) */
function runningDeepJob(deps: AgentReadDeps): string | undefined {
  try {
    return deps.jobs?.list().find((r) => r.kind === DEEP_DUPLICATE_JOB_KIND && r.status === 'running')?.jobId;
  } catch {
    return undefined;
  }
}

async function prepareDeepDuplicate(
  input: ProjectDuplicateInput,
  deps: AgentReadDeps,
  signal: AbortSignal | undefined,
): Promise<WorkspacePrepared<DeepDuplicatePlan>> {
  const writer = writerWith(deps, 'duplicateProjectDeep', 'inspectDeepCopy');
  if (!writer) return no(PROJECT_MAKE_UNAVAILABLE);
  const base = await prepareDuplicate(input, deps, 'duplicateProjectDeep');
  if (!base.ok) return base;
  const running = runningDeepJob(deps);
  if (running !== undefined) return no(projectMakeRefusalText('job-running', running, '복제'));
  const queued = queueProblem(deps, input.source);
  if (queued) return { ok: false, result: queued };
  let images: AgentDeepCopyInspection;
  try {
    images = await writer.inspectDeepCopy!(input.source, signal);
  } catch (e) {
    return no(`원본의 이미지를 세지 못해 복제하지 않았습니다(${errText(e)}) — 저장소 문제일 수 있으니 사용자에게 알려 주세요. ${PROJECT_MAKE_NOTHING}`);
  }
  if (signal?.aborted) return { ok: false, result: toolError(CONFIRM_CANCELLED) };
  if (deepCopySpaceShort(images)) {
    return no(
      `저장소의 여유 공간이 모자라 복제하지 않았습니다(복사할 이미지 ${images.files}개 ${bytesText(images.bytes)}, 여유 공간 ${bytesText(images.freeBytes)}, 필요한 공간 약 ${bytesText(deepCopyNeededBytes(images.bytes))} — 복사할 크기에 여유분을 더한 값). 사용자에게 공간을 비워 달라고 알려 주세요. ${PROJECT_MAKE_NOTHING}`,
    );
  }
  return { ok: true, plan: { ...base.plan, images } };
}

function recheckDeepDuplicate(plan: DeepDuplicatePlan, deps: AgentReadDeps): AgentToolResult | null {
  const base = recheckDuplicate(plan, deps);
  if (base) return base;
  const running = runningDeepJob(deps);
  if (running !== undefined) return toolError(projectMakeRefusalText('job-running', running, '복제'));
  return queueProblem(deps, plan.source);
}

const imagesView = (ins: AgentDeepCopyInspection) => ({ files: ins.files, bytes: ins.bytes });

function previewDeepDuplicate(plan: DeepDuplicatePlan): AgentToolResult {
  return okResult({
    preview: true,
    wouldCreate: { name: plan.name, folder: plan.folder },
    source: plan.source,
    nameSuggested: !plan.nameGiven,
    includeImages: true,
    images: imagesView(plan.images),
    note: [
      `${PREVIEW_NOTE} ${PROJECT_MAKE_NOTHING}`,
      DEEP_DUPLICATE_SCOPE_NOTE,
      `복사할 파일 ${plan.images.files}개, 약 ${bytesText(plan.images.bytes)}.`,
      ...(plan.nameGiven ? [] : [DEEP_DUPLICATE_SUGGESTED_NAME_NOTE]),
      `실행하면 바로 작업 번호를 답하고 복사는 SDStudio 안에서 이어집니다(job_status로 확인). ${DEEP_DUPLICATE_BLOCKS_SCREEN_NOTE}`,
      '사용자가 SDStudio에서 작업 중이면(확인 창·편집 창·입력 칸 등) 실행해도 시작하지 않습니다.',
      PROJECT_MAKE_RESCAN_NOTE,
      '끝나도 사본을 자동으로 열지 않습니다.',
    ].join(' '),
  }).result;
}

/** 시작 답(시작했으면 작업 번호, 아니면 거부 — 시작 전이라 아무것도 만들지 않음) */
function reportDeepStart(plan: DeepDuplicatePlan, outcome: AgentProjectDeepStartOutcome | null): AgentToolResult {
  if (!outcome) return toolError(`프로젝트 복제를 시작하지 않았습니다. ${PROJECT_MAKE_NOTHING}`);
  if (!outcome.ok) {
    const head = refusalHead(outcome.refusal, outcome.detail, '복제');
    return toolError(outcome.refusal === 'cancelled' ? head : `${head} ${PROJECT_MAKE_NOTHING}`);
  }
  return okResult({
    started: true,
    job: { id: outcome.jobId, status: 'running' },
    wouldCreate: { name: outcome.name, folder: outcome.folder },
    source: plan.source,
    includeImages: true,
    images: { files: outcome.images.files, bytes: outcome.images.bytes },
    note: [DEEP_DUPLICATE_STARTED_NOTE, DEEP_DUPLICATE_SCOPE_NOTE].join(' '),
  }).result;
}

function deepDuplicateSteps(ctx: ActionContext<AgentReadDeps>, input: ProjectDuplicateInput) {
  const deps = ctx.deps;
  return {
    prepare: () => prepareDeepDuplicate(input, deps, ctx.signal),
    recheck: (plan: DeepDuplicatePlan) => recheckDeepDuplicate(plan, deps),
    preview: (plan: DeepDuplicatePlan) => previewDeepDuplicate(plan),
    // 첫 await 전에 앱 쪽 함수가 시작된다(그 안의 「일하는 중·원본·예약 다시 → 재스캔 → 같은 동기 구간의 이름 확인 → 복사 시작」이 최종 방어선)
    apply: (plan: DeepDuplicatePlan) =>
      deps.writer!.duplicateProjectDeep!(
        {
          source: plan.source,
          ...(plan.nameGiven ? { name: plan.name } : {}),
          images: imagesView(plan.images),
        },
        ctx.signal,
      ),
    report: (plan: DeepDuplicatePlan, extra: { outcome: AgentProjectDeepStartOutcome | null }) =>
      reportDeepStart(plan, extra.outcome),
    reportFailure: (_plan: DeepDuplicatePlan, error: unknown) =>
      toolError(`프로젝트 복제를 시작하지 못했습니다(${errText(error)}). ${PROJECT_MAKE_NOTHING}`),
    // 시작 답은 changed false 라 불리지 않는다(만든 뒤의 기록은 앱 쪽이 복사가 끝난 뒤 남김) — 모양만 맞춘다
    activity: (plan: DeepDuplicatePlan) => ({
      tool: 'project_create' as const,
      label: projectDeepDuplicateLabel(plan.source, plan.name),
      changedCount: 1,
      targets: [plan.name],
      project: plan.name,
      createdProject: plan.name,
    }),
  };
}

// ── project_create 정의(만들기 + source 인자의 복제 — 2026-12-04 통폐합 1군) ──

export const PROJECT_CREATE_DESCRIPTION =
  '프로젝트 만들기·복제(열지 않음, 되돌리기 없음). ① 새로: name 필수, folder·template(project_list의 projectTemplates[].id) 선택. ② 복제: source = 같은 폴더에 이미지 없이(name 기본 「원본 이름 복사본」), includeImages: true면 이미지까지(긴 작업 — 결과의 job.id를 job_status에). ③ 숨김 씬 템플릿: sceneTemplate: true + source(이미지·변형 씬 없이 복사) 또는 name(빈 것). ②·③은 folder·template 없이. 씬 템플릿은 ②의 source로 쓸 수 없음 — 씬 템플릿의 씬은 만든 프로젝트를 연 뒤(project_open) scene_manage의 add_from으로 가져올 것.';

/** 실행·미리보기 — source 유무로 만들기·복제(이미지 미포함·포함)의 단계가 갈린다(단계 함수는 종전 그대로) */
function runProjectCreate(input: ProjectCreateCallInput, ctx: ActionContext<AgentReadDeps>, previewOnly: boolean) {
  if (isSceneTemplateInput(input)) return executeWorkspaceWrite(ctx, sceneTemplateSteps(ctx, input), previewOnly);
  if (!isDuplicateInput(input)) return executeWorkspaceWrite(ctx, createSteps(ctx, input), previewOnly);
  return input.includeImages
    ? executeWorkspaceWrite(ctx, deepDuplicateSteps(ctx, input), previewOnly)
    : executeWorkspaceWrite(ctx, duplicateSteps(ctx, input), previewOnly);
}

export const PROJECT_CREATE_DEF: ActionDef<ProjectCreateCallInput, AgentToolResult, AgentReadDeps> = {
  name: 'project_create',
  title: '프로젝트 만들기',
  description: PROJECT_CREATE_DESCRIPTION,
  kind: 'create',
  scope: 'workspace',
  inputSchema: {
    type: 'object',
    properties: {
      name: { type: 'string', minLength: 1, maxLength: PROJECT_NAME_MAX_LENGTH },
      folder: {
        type: 'string',
        maxLength: PROJECT_FOLDER_MAX_LENGTH,
      },
      template: {
        type: 'string',
        minLength: 1,
        maxLength: 200,
      },
      source: {
        type: 'string',
        minLength: 1,
        maxLength: PROJECT_NAME_MAX_LENGTH,
      },
      includeImages: {
        type: 'boolean',
      },
      sceneTemplate: {
        type: 'boolean',
      },
    },
    // name 은 만들기(source 없음)에서만 필수 — 평평한 스키마로는 적을 수 없어 parse 가 본다
    additionalProperties: false,
  },
  parse: parseProjectCreate,
  // 사람이 만들거나 복제할 때 확인 창이 없다(이름 입력·템플릿 고르기, 이미지 포함/미포함 고르기만).
  // 되살릴 길 = 사람이 프로젝트 삭제 → 30일 휴지통(표 A8·A9·A10·A12)
  humanConfirm: false,
  recovery: 'trash',
  available: writerAvailable,
  describe: (input) =>
    isSceneTemplateInput(input)
      ? input.source !== undefined
        ? `씬 템플릿 만들기(「${input.source}」 복사)`
        : `빈 씬 템플릿 「${input.name ?? ''}」 만들기`
      : isDuplicateInput(input)
      ? `프로젝트 「${input.source}」 복제(${input.includeImages ? '이미지 포함' : '이미지 미포함'})`
      : `프로젝트 「${input.name}」 만들기`,
  run: (input, ctx) => runProjectCreate(input, ctx, false),
  preview: (input, ctx) => runProjectCreate(input, ctx, true),
};
