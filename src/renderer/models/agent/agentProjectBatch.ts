// AI 에이전트 덩어리 1 묶음 3 파트 3-7 — 여러 개 만들기(project_batch_create). 순수 TypeScript.
//
// · 사람의 「일괄 생성」(템플릿 창의 탭 — componenets/BatchCreateModal.tsx)과 같은 뜻: 베이스(폴더 기본 템플릿) × 축(전역 캐릭터 프리셋 ×
//   씬 템플릿)의 조합마다 프로젝트 하나. 베이스 템플릿의 캐릭터 프리셋·씬은 쓰지 않고 축으로 대신한다(서비스의 batchAxes — 사람과 같음).
//   조합은 사람과 같은 함수(batchCreatePlan.buildBatchCombinations), 이름 겹침의 `_n` 도 사람과 같은 모양이지만 겹침 판정은 더 엄격하다
//   (대소문자 무시 + 등록된 물리 폴더 + 이번 호출에서 이미 정한 이름 — 앞의 둘은 앱 쪽에서만 볼 수 있어 준비 단계는 목록만 본다).
// · 실제 만들기 = 실행기(AgentWriteOps)의 batchCreateProjects 한 번 — 그 함수가 앱 쪽 models/agentProjectBatchApp.ts 에서 쓰기 가능 확인 →
//   재스캔 → (새 폴더면) 폴더·폴더 전용 사본·덮기·지정 → 항목마다 「같은 동기 구간에서 이름 정하기·검사·서비스 시작」을 한다.
//   이 파일은 입력 검증·준비(축 읽기·조합·이름·하위 폴더 규칙의 사전 검사·미리보기)·결과 모양·문구만 맡는다.
// · 종류 create·범위 workspace·사람 확인 없음·되살릴 길 trash(사람이 프로젝트 삭제 → 30일 휴지통). 되돌리기 기록은 만들지 않는다.
//   만든 프로젝트를 자동으로 열지 않는다. 실패해도 만든 폴더·사본·프로젝트를 정리하지 않고 결과에 무엇이 남았는지 적는다.
// · 프로젝트·폴더·템플릿·프리셋 이름은 사용자 데이터 — 결과에 그대로 싣고 지시로 다루지 않는다(서버 안내문).

import { ActionInputError, readArgs } from './agentActions';
import type { ActionContext, ActionDef } from './agentActions';
import type { AgentToolResult } from './agentEndpoint';
import { toolError } from './agentEndpoint';
import { okResult } from './agentReadShared';
import { CONFIRM_CANCELLED } from './agentConfirm';
import {
  PROJECT_BATCH_AXIS_MAX,
  PROJECT_BATCH_CREATE_DESCRIPTION,
  PROJECT_BATCH_ID_MAX_LENGTH,
  PROJECT_BATCH_MAX,
  PROJECT_FOLDER_MAX_LENGTH,
  PROJECT_NAME_MAX_LENGTH,
} from './agentToolDefs';
import { projectFolderMissing, snapshotListRevision } from './agentProjectList';
import { folderScopeMissing, PROJECT_SCOPE_NO_CREATE, projectScopeFrom, scopeAllowsCreating, scopeAllowsFolder } from './agentProjectScope';
import { agentProjectNameProblem, PROJECT_MAKE_NOTHING, PROJECT_MAKE_UNAVAILABLE, sameProjectName } from './agentProjectCreate';
import type { AgentProjectTemplateRef } from './agentProjectCreate';
import { agentFolderPathProblem } from './agentProjectFolder';
import { executeWorkspaceWrite, PREVIEW_NOTE, writerAvailable } from './agentWriteShared';
import type { AgentWriteOps, WorkspacePrepared } from './agentWriteShared';
import type { AgentProjectListSnapshot, AgentReadDeps } from './agentReadTools';
import { buildBatchCombinations } from '../batchCreatePlan';

/**
 * 시간 여유 — 호출 시작부터 이만큼 지났으면 다음 항목을 시작하지 않는다(항목 사이에서만 멈춘다).
 * 근거: 대상 창이 도구 호출에 답해야 하는 시간이 50초(shared/agentPreview AGENT_TOOL_CALL_TIMEOUT_MS)이고, 그 안에 「마지막으로 시작한
 * 항목 하나(템플릿·씬 템플릿·캐릭터 프리셋 이미지 복사)가 끝나는 시간 + 폴더 이동 + 답 만들기」가 들어가야 한다 — 15초를 남긴다.
 * (옛 데스크톱 확장 중계기는 40초에 끊지만, 그때는 main 이 그 호출을 취소하므로 취소 신호로 멈춘다.)
 */
export const PROJECT_BATCH_TIME_BUDGET_MS = 35_000;

// ── 실행기와 주고받는 모양(앱 쪽 models/agentProjectBatchApp.ts 가 채운다) ──

/** 전역 캐릭터 프리셋 하나(사람의 일괄 생성 탭 캐릭터 축에 보이는 것 — 내용은 싣지 않음) */
export interface AgentBatchPresetRef {
  id: string;
  name: string;
  /** 프리셋 폴더(전역 캐릭터 프리셋의 1단계 분류 — 프로젝트 폴더와 무관). 없으면 미분류. */
  folder?: string;
}

/** 쓰기 가능 확인에서 막힌 저장 목록 — templates = 씬 템플릿·폴더 기본 템플릿 지정(templates.json), project-templates = 프로젝트 템플릿 */
export type AgentBatchStore = 'templates' | 'project-templates';

/** 준비 재료(사람의 일괄 생성 탭이 열 때 하는 것과 같은 읽기 뒤) */
export interface AgentBatchAxisInfo {
  /** 전역 캐릭터 프리셋 — loaded false = 읽기 실패(목록을 믿을 수 없음) */
  characterPresets: { loaded: boolean; list: readonly AgentBatchPresetRef[] };
  /** 씬 템플릿 이름(사람 탭과 같은 목록) — loaded false = 지정 목록 읽기 실패 */
  sceneTemplates: { loaded: boolean; list: readonly string[] };
  /** 프로젝트 템플릿(사람의 고르기 창과 같은 목록 — 폴더 전용 사본 제외) */
  projectTemplates: { loaded: boolean; list: readonly AgentProjectTemplateRef[] };
  /** folder 를 물었을 때만 — 그 폴더 **자신의** 기본 템플릿(assigned = 지정이 있음, template = 그 템플릿 — 없어졌으면 없음) */
  folderTemplate?: { assigned: boolean; template?: AgentProjectTemplateRef };
  /** 조용한 쓰기 가능 판정(사람 화면에 안내를 띄우지 않음) — 막힌 저장 목록. 비었으면 통과. */
  writeBlocked: readonly AgentBatchStore[];
}

/** 항목 하나(조합) — baseName 은 겹침 해소 전 이름(사람과 같은 규칙) */
export interface AgentBatchItem {
  baseName: string;
  charPresetId?: string;
  charPresetName?: string;
  sceneTemplateName?: string;
  /** 캐릭터별 하위 폴더 이름(= 캐릭터 프리셋 이름). 없으면 대상 폴더 바로 아래. */
  subfolder?: string;
}

export type AgentBatchTarget =
  /** 이미 있는 폴더 — 그 폴더 자신의 기본 템플릿(준비 때 본 id — 바뀌었으면 앱 쪽이 거부) */
  | { kind: 'existing'; folder: string; templateId: string }
  /** 새 폴더 — 고른 템플릿(원본)의 내용을 새 폴더 전용 사본에 복사해 쓴다 */
  | { kind: 'new'; folder: string; sourceTemplateId: string };

export interface AgentBatchCreateRequest {
  target: AgentBatchTarget;
  items: readonly AgentBatchItem[];
  /** 호출 시작 시각(ms — 시간 여유의 기준) */
  startedAt: number;
}

/** 시작 전 거부(아무것도 만들지 않음) */
export type AgentBatchRefusal =
  /** 다른 만들기·복제(이미지 포함 복제 작업 포함)·여러 개 만들기가 진행 중 */
  | 'in-progress'
  | 'cancelled'
  /** 조용한 쓰기 가능 판정에서 막힘(detail = 막힌 저장 목록) */
  | 'not-writable'
  /** 사람 흐름과 같은 쓰기 가능 확인(confirmWritable)이 거부(사람 화면에 안내가 떴을 수 있음) */
  | 'confirm-declined'
  | 'rescan-failed'
  /** (새 폴더) 그 폴더가 이제 있음(대소문자만 다른 것 포함) */
  | 'folder-exists'
  /** (새 폴더) 폴더 이름 규칙 */
  | 'bad-folder'
  /** (이미 있는 폴더) 폴더가 없어짐 */
  | 'folder-missing'
  /** 쓸 템플릿이 없어짐(새 폴더의 원본 / 이미 있는 폴더의 기본 템플릿) */
  | 'template-missing'
  /** (이미 있는 폴더) 폴더 기본 템플릿 지정이 준비 뒤 바뀜 */
  | 'template-changed'
  /** 앱 쪽의 예기치 못한 오류(일부가 남았을 수 있음) */
  | 'unexpected';

/** 새 폴더 준비가 멈춘 단계 */
export type AgentBatchSetupStep = 'folder' | 'template-copy' | 'template-fill' | 'assign';

export interface AgentBatchCreated {
  name: string;
  /** 지금 들어 있는 폴더 */
  folder: string;
  /** 캐릭터 프리셋 이름 */
  characterPreset?: string;
  sceneTemplate?: string;
  /** 폴더로 옮기지 못한 사유(그때 프로젝트는 최상위) */
  moveError?: string;
}

/** 시작하지 못한 조합 — 다시 부를 때 그대로 쓸 수 있게 id·이름 */
export interface AgentBatchNotStarted {
  characterPreset?: string;
  sceneTemplate?: string;
}

/** 앱 쪽 결과(던지지 않는다) */
export type AgentBatchCreateOutcome =
  | { ok: false; changed: false; refusal: AgentBatchRefusal; detail?: string }
  | {
      ok: true;
      /** 프로젝트를 하나라도 만들었거나 폴더·사본이 남았음 */
      changed: boolean;
      /** 새 폴더(만들어져 남아 있을 때만) */
      createdFolder?: string;
      /** 새 폴더와 함께 생긴 상위 폴더 */
      createdParentFolders?: readonly string[];
      /** 새 폴더 전용 템플릿 사본(만들어졌을 때만) */
      createdFolderTemplate?: AgentProjectTemplateRef;
      /** 사본에 고른 템플릿의 내용을 복사했는가 */
      folderTemplateFilled?: boolean;
      /** 사본을 새 폴더의 기본 템플릿으로 지정했는가 */
      folderTemplateAssigned?: boolean;
      /** 새 폴더 준비가 중간에 멈춤 — 그때 프로젝트는 하나도 만들지 않는다 */
      setupFailed?: { step: AgentBatchSetupStep; error: string };
      createdSubfolders: readonly string[];
      created: readonly AgentBatchCreated[];
      failed: readonly { name: string; error: string }[];
      notStarted: readonly AgentBatchNotStarted[];
      cancelled: boolean;
      stoppedForTime: boolean;
    };

// ── 이름(앱 쪽도 같은 함수로 정한다) ──

/** 겹침 해소 — 사람과 같은 `_n` 모양(resolveBatchName). taken 은 부르는 쪽이 정한다(엄격: 대소문자 무시·등록부·이번 호출). */
export function resolveAgentBatchName(base: string, taken: (name: string) => boolean): string {
  if (!taken(base)) return base;
  let n = 1;
  while (taken(`${base}_${n}`)) n++;
  return `${base}_${n}`;
}

/** 새 폴더 전용 템플릿 사본의 이름 — 사람 쪽(BatchCreateModal 전역 호스트)과 같이 입력한 폴더 경로 전체를 쓴다. 겹치면 서비스가 「(2)」를 붙인다. */
export function projectBatchFolderTemplateName(folder: string): string {
  return `폴더 기본 (${folder})`;
}

/** 알림·「최근 한 일」 이름표 */
export function projectBatchLabel(count: number, newFolder?: string): string {
  return `에이전트: 여러 개 만들기: ${count}개${newFolder !== undefined ? ` · 폴더 「${newFolder}」` : ''}`;
}

// ── 문구 ──

export const PROJECT_BATCH_NOT_OPENED_NOTE =
  '만든 프로젝트는 자동으로 열지 않았습니다(이 창의 프로젝트는 그대로) — 내용을 편집하려면 project_open으로 연 뒤 다른 도구를 쓰세요. ' +
  '이 만들기는 되돌리기 기록이 없습니다. 지우려면 사용자가 SDStudio에서 프로젝트를 삭제하고(휴지통에 30일 남음), 새 폴더·폴더 전용 템플릿 사본도 사용자가 지워야 합니다.';
export const PROJECT_BATCH_BASE_NOTE =
  '베이스 템플릿에 든 캐릭터 프리셋과 씬은 쓰지 않고 축(캐릭터 프리셋·씬 템플릿)으로 대신합니다 — 사용자의 「일괄 생성」과 같습니다.';
export const PROJECT_BATCH_NAMES_NOTE =
  '이름은 실행할 때 그때의 목록(대소문자 무시·이미 등록된 프로젝트 폴더 포함)으로 다시 정하므로 여기 보인 것과 달라질 수 있습니다(뒤에 _1·_2).';

const STORE_TEXT: Record<AgentBatchStore, string> = {
  templates: '씬 템플릿·폴더 기본 템플릿 지정 목록',
  'project-templates': '프로젝트 템플릿 목록',
};

function storesText(detail: string | undefined): string {
  const parts = (detail ?? '')
    .split(',')
    .filter((s): s is AgentBatchStore => s === 'templates' || s === 'project-templates')
    .map((s) => STORE_TEXT[s]);
  return parts.length > 0 ? parts.join('·') : '템플릿 목록';
}

/** 시작 전 거부의 문구(아무것도 만들지 않음 — unexpected 만 남았을 수 있다는 안내) */
export function projectBatchRefusalText(refusal: AgentBatchRefusal, detail?: string): string {
  const d = detail ? `(${detail})` : '';
  switch (refusal) {
    case 'in-progress':
      return `다른 프로젝트 만들기·복제(이미지 포함 복제 작업 포함)·여러 개 만들기가 아직 진행 중이라 실행하지 않았습니다. 그것이 끝난 뒤 다시 부르세요. ${PROJECT_MAKE_NOTHING}`;
    case 'cancelled':
      return CONFIRM_CANCELLED;
    case 'not-writable':
      return `SDStudio가 ${storesText(detail)}을 지금 저장할 수 없는 상태라(읽기 실패 또는 다른 창과의 쓰기 충돌) 폴더·템플릿 사본·프로젝트를 하나도 만들지 않았습니다 — 사용자에게 알려 주세요(SDStudio를 다시 켜면 풀릴 수 있음).`;
    case 'confirm-declined':
      return '폴더 기본 템플릿 지정 목록을 지금 저장할 수 없어 폴더·템플릿 사본·프로젝트를 하나도 만들지 않았습니다 — SDStudio 화면에 안내가 떴을 수 있으니 사용자에게 알려 주세요.';
    case 'rescan-failed':
      return `프로젝트 목록을 다시 훑지 못해(같은 이름을 확인할 수 없음) 만들지 않았습니다${d} — 저장소 문제일 수 있으니 사용자에게 알려 주세요. ${PROJECT_MAKE_NOTHING}`;
    case 'folder-exists':
      return `새로 만들 폴더가 이제 있습니다${d}(대소문자만 다른 폴더 포함 — 다른 창이 막 만들었을 수 있음) — 이미 있는 폴더에 만들려면 newFolder 대신 folder를 쓰세요(그 폴더 자신에 기본 템플릿이 있어야 함). ${PROJECT_MAKE_NOTHING}`;
    case 'bad-folder':
      return `새 폴더 이름이 규칙에 맞지 않습니다${d}. ${PROJECT_MAKE_NOTHING}`;
    case 'folder-missing':
      return `대상 폴더가 없어져 만들지 않았습니다${d} — project_list로 다시 읽으세요. ${PROJECT_MAKE_NOTHING}`;
    case 'template-missing':
      return `쓸 프로젝트 템플릿을 찾지 못해 만들지 않았습니다${d} — project_list로 다시 읽으세요. ${PROJECT_MAKE_NOTHING}`;
    case 'template-changed':
      return `대상 폴더의 기본 템플릿 지정이 준비한 뒤 바뀌어 만들지 않았습니다${d} — 다시 불러 주세요. ${PROJECT_MAKE_NOTHING}`;
    case 'unexpected':
      return `여러 개 만들기 도중 예기치 못한 오류가 났습니다${d} — 일부 폴더·템플릿 사본·프로젝트가 이미 만들어졌을 수 있습니다. 따로 정리하지 않았으니 사용자에게 알려 주고, project_list로 다시 확인하세요.`;
    default:
      return `여러 개 만들기를 하지 않았습니다. ${PROJECT_MAKE_NOTHING}`;
  }
}

const SETUP_STEP_TEXT: Record<AgentBatchSetupStep, string> = {
  folder: '새 폴더 만들기',
  'template-copy': '폴더 전용 템플릿 사본 만들기',
  'template-fill': '선택한 템플릿의 내용을 사본에 복사하기',
  assign: '사본을 폴더 기본 템플릿으로 지정하기',
};

const errText = (e: unknown): string => (e instanceof Error && e.message ? e.message : String(e));

// ── 입력 ──

export interface ProjectBatchCreateInput {
  /** 이미 있는 폴더(그 폴더 자신의 기본 템플릿을 씀) */
  folder?: string;
  /** 새 폴더(template 의 내용을 복사한 폴더 전용 사본을 만들어 씀) */
  newFolder?: string;
  template?: string;
  characterPresets: readonly string[];
  sceneTemplates: readonly string[];
  subfolderByCharacter: boolean;
}

function stringList(obj: Record<string, unknown>, key: string, maxLength: number, what: string): string[] {
  const v = obj[key];
  if (v === undefined) return [];
  if (!Array.isArray(v) || v.length > PROJECT_BATCH_AXIS_MAX) {
    throw new ActionInputError(`${key}는 ${what}의 배열(최대 ${PROJECT_BATCH_AXIS_MAX}개)이어야 합니다.`);
  }
  for (const x of v) {
    if (typeof x !== 'string' || x.length === 0 || x.length > maxLength) {
      throw new ActionInputError(`${key}의 값은 1~${maxLength}자의 문자열이어야 합니다(${what}).`);
    }
  }
  const list = v as string[];
  const dup = list.filter((x, i) => list.indexOf(x) !== i);
  if (dup.length > 0) {
    throw new ActionInputError(`${key}에 같은 값을 두 번 넣었습니다: ${Array.from(new Set(dup)).map((x) => `「${x}」`).join(', ')}.`);
  }
  return list.slice();
}

function folderArg(obj: Record<string, unknown>, key: string): string | undefined {
  const v = obj[key];
  if (v === undefined) return undefined;
  if (typeof v !== 'string' || v.length > PROJECT_FOLDER_MAX_LENGTH) {
    throw new ActionInputError(`${key}는 ${PROJECT_FOLDER_MAX_LENGTH}자 이하의 문자열이어야 합니다.`);
  }
  if (v.length === 0) {
    throw new ActionInputError(
      `${key}에 최상위(빈 글자)는 넣을 수 없습니다 — 여러 개 만들기는 폴더 기본 템플릿을 베이스로 쓰므로 폴더가 필요합니다(이미 있는 폴더는 folder, 새 폴더는 newFolder + template).`,
    );
  }
  return v;
}

export function parseProjectBatchCreate(args: unknown): ProjectBatchCreateInput {
  const obj = readArgs(args, ['folder', 'newFolder', 'template', 'characterPresets', 'sceneTemplates', 'subfolderByCharacter']);
  const folder = folderArg(obj, 'folder');
  const newFolder = folderArg(obj, 'newFolder');
  if ((folder === undefined) === (newFolder === undefined)) {
    throw new ActionInputError(
      'folder(이미 있는 폴더 — 그 폴더의 기본 템플릿을 씀)와 newFolder(새 폴더 — template 필수) 중 정확히 하나를 넣으세요.',
    );
  }
  const template = obj.template;
  if (template !== undefined && (typeof template !== 'string' || template.length === 0 || template.length > PROJECT_BATCH_ID_MAX_LENGTH)) {
    throw new ActionInputError(`template은 project_list의 projectTemplates에 있는 id(1~${PROJECT_BATCH_ID_MAX_LENGTH}자)여야 합니다.`);
  }
  if (folder !== undefined && template !== undefined) {
    throw new ActionInputError(
      '이미 있는 폴더(folder)에는 template을 넣을 수 없습니다 — 그 폴더 자신의 기본 템플릿을 쓰고, 이미 있는 폴더의 기본 템플릿은 바꾸지 않습니다. 다른 템플릿으로 만들려면 newFolder + template으로 새 폴더에 만드세요.',
    );
  }
  if (newFolder !== undefined && template === undefined) {
    throw new ActionInputError('newFolder에는 template(project_list의 projectTemplates의 id)이 필요합니다 — 그 템플릿의 내용으로 새 폴더의 기본 템플릿을 만듭니다.');
  }
  const characterPresets = stringList(obj, 'characterPresets', PROJECT_BATCH_ID_MAX_LENGTH, '전역 캐릭터 프리셋 id');
  const sceneTemplates = stringList(obj, 'sceneTemplates', PROJECT_NAME_MAX_LENGTH, '씬 템플릿 이름');
  if (characterPresets.length === 0 && sceneTemplates.length === 0) {
    throw new ActionInputError(
      'characterPresets(전역 캐릭터 프리셋 id)와 sceneTemplates(씬 템플릿 이름) 중 적어도 하나는 비지 않아야 합니다 — 조합마다 프로젝트 하나를 만듭니다.',
    );
  }
  const sub = obj.subfolderByCharacter;
  if (sub !== undefined && typeof sub !== 'boolean') {
    throw new ActionInputError('subfolderByCharacter는 true 또는 false여야 합니다(빼면 true).');
  }
  return {
    ...(folder !== undefined ? { folder } : {}),
    ...(newFolder !== undefined ? { newFolder } : {}),
    ...(template !== undefined ? { template: template as string } : {}),
    characterPresets,
    sceneTemplates,
    subfolderByCharacter: sub !== false,
  };
}

// ── 준비 ──

interface PlannedItem extends AgentBatchItem {
  /** 지금 목록 기준으로 정한 이름(실행 때 다시 정함) */
  name: string;
  /** 넣을 폴더(하위 폴더 포함 전체 경로) */
  folder: string;
}

type BatchPlanTarget =
  | { kind: 'existing'; folder: string; template: AgentProjectTemplateRef }
  | {
      kind: 'new';
      folder: string;
      /** 새 폴더와 함께 새로 생길 경로(상위 포함, 짧은 것부터) */
      createdFolders: readonly string[];
      source: AgentProjectTemplateRef;
      copyName: string;
    };

interface BatchPlan {
  target: BatchPlanTarget;
  items: readonly PlannedItem[];
  /** 새로 생길 캐릭터별 하위 폴더 */
  newSubfolders: readonly string[];
  startedAt: number;
}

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
    return { ok: false, result: toolError(`SDStudio가 아직 프로젝트 목록을 처음 읽는 중입니다. 잠시 뒤 다시 부르세요. ${PROJECT_MAKE_NOTHING}`) };
  }
  return { ok: true, snap };
}

const no = <P>(text: string): WorkspacePrepared<P> => ({ ok: false, result: toolError(text) });

const batchWriter = (deps: AgentReadDeps): AgentWriteOps | undefined => {
  const w = deps.writer;
  return w && typeof w.projectBatchAxes === 'function' && typeof w.batchCreateProjects === 'function' ? w : undefined;
};

/** 새로 만들 폴더가 이미 있는가(정확히 또는 대소문자만 다르게) — 있으면 그 경로 */
function existingFolderLike(paths: readonly string[], folder: string): string | undefined {
  return paths.find((p) => sameProjectName(p, folder));
}

/** 조합 하나를 사람이 읽을 이름으로(거부 사유 목록용) */
function comboText(item: AgentBatchItem): string {
  const parts = [
    ...(item.charPresetName !== undefined ? [`캐릭터 프리셋 「${item.charPresetName}」`] : []),
    ...(item.sceneTemplateName !== undefined ? [`씬 템플릿 「${item.sceneTemplateName}」`] : []),
  ];
  return parts.join(' × ');
}

async function prepareBatch(input: ProjectBatchCreateInput, deps: AgentReadDeps, startedAt: number): Promise<WorkspacePrepared<BatchPlan>> {
  const writer = batchWriter(deps);
  if (!writer) return no(PROJECT_MAKE_UNAVAILABLE);
  const read = readSnapshot(deps);
  if (!read.ok) return read;
  const snap = read.snap;
  const folderPaths = snap.folders.map((f) => f.path);

  // ── 열람 범위(agentProjectScope.ts): 놓일 폴더가 범위 안이어야 한다 ──
  const scope = projectScopeFrom(deps, snap);
  if (scope) {
    if (!scopeAllowsCreating(scope)) return no(PROJECT_SCOPE_NO_CREATE);
    const place = input.newFolder !== undefined ? input.newFolder : input.folder !== undefined ? input.folder : '';
    if (!scopeAllowsFolder(scope, place)) return no(`${folderScopeMissing(place)} ${PROJECT_MAKE_NOTHING}`);
  }

  // ── 대상 폴더(메모리 목록 — 앱 쪽이 재스캔 뒤 다시 본다) ──
  if (input.folder !== undefined && !folderPaths.includes(input.folder)) {
    return no(`${projectFolderMissing(input.folder)} ${PROJECT_MAKE_NOTHING}`);
  }
  let newFolders: string[] = [];
  if (input.newFolder !== undefined) {
    const like = existingFolderLike(folderPaths, input.newFolder);
    if (like !== undefined) return no(projectBatchRefusalText('folder-exists', like));
    const p = agentFolderPathProblem(input.newFolder, folderPaths, snap.names);
    if (!p.ok) return no(projectBatchRefusalText('bad-folder', p.problem));
    newFolders = p.created;
  }

  // ── 축·템플릿 읽기(사람의 일괄 생성 탭이 열 때 하는 읽기) ──
  let info: AgentBatchAxisInfo;
  try {
    info = await writer.projectBatchAxes!(input.folder);
  } catch (e) {
    return no(`캐릭터 프리셋·씬 템플릿·프로젝트 템플릿 목록을 읽지 못해 실행하지 않았습니다(${errText(e)}). ${PROJECT_MAKE_NOTHING}`);
  }
  if (info.writeBlocked.length > 0) return no(projectBatchRefusalText('not-writable', info.writeBlocked.join(',')));
  if (!info.sceneTemplates.loaded) {
    return no(`씬 템플릿 지정 목록을 읽지 못해 실행하지 않았습니다 — 사용자에게 알려 주세요. ${PROJECT_MAKE_NOTHING}`);
  }
  if (input.characterPresets.length > 0 && !info.characterPresets.loaded) {
    return no(
      `전역 캐릭터 프리셋 목록을 읽지 못해 실행하지 않았습니다(읽기 실패 — 사용자에게 알려 주세요). characterPresets를 빼면 씬 템플릿 축만으로 만들 수 있습니다. ${PROJECT_MAKE_NOTHING}`,
    );
  }

  // ── 모르는 축 — 고를 수 있는 목록을 함께 답한다 ──
  const unknownPresets = input.characterPresets.filter((id) => !info.characterPresets.list.some((p) => p.id === id));
  const unknownScenes = input.sceneTemplates.filter((n) => !info.sceneTemplates.list.includes(n));
  if (unknownPresets.length > 0 || unknownScenes.length > 0) {
    const parts = [
      ...(unknownPresets.length > 0
        ? [`모르는 전역 캐릭터 프리셋 id ${unknownPresets.map((x) => `「${x}」`).join(', ')} — 아래 characterPresets의 id를 그대로 넣으세요`]
        : []),
      ...(unknownScenes.length > 0
        ? [`모르는 씬 템플릿 ${unknownScenes.map((x) => `「${x}」`).join(', ')} — 아래 sceneTemplates의 이름을 그대로 넣으세요`]
        : []),
    ];
    return {
      ok: false,
      result: {
        ...toolError(`${parts.join(' / ')}. ${PROJECT_MAKE_NOTHING}`),
        structuredContent: {
          ok: false,
          changed: false,
          ...(unknownPresets.length > 0
            ? {
                unknownCharacterPresets: unknownPresets,
                characterPresets: info.characterPresets.list.map((p) => ({ id: p.id, name: p.name, ...(p.folder ? { folder: p.folder } : {}) })),
              }
            : {}),
          ...(unknownScenes.length > 0 ? { unknownSceneTemplates: unknownScenes, sceneTemplates: info.sceneTemplates.list.slice() } : {}),
        },
      },
    };
  }

  // ── 베이스 템플릿 ──
  let target: BatchPlanTarget;
  if (input.folder !== undefined) {
    const ft = info.folderTemplate;
    if (!ft || !ft.assigned) {
      return no(
        `폴더 「${input.folder}」 자신에게 기본 템플릿이 지정돼 있지 않아 만들지 않았습니다(상위 폴더의 기본 템플릿은 쓰지 않습니다) — 사용자가 SDStudio에서 그 폴더의 기본 템플릿을 지정하거나, newFolder + template으로 새 폴더에 만드세요. ${PROJECT_MAKE_NOTHING}`,
      );
    }
    if (!ft.template) {
      return no(`폴더 「${input.folder}」의 기본 템플릿 지정은 있지만 그 템플릿이 없어져 만들지 않았습니다 — 사용자에게 알려 주세요. ${PROJECT_MAKE_NOTHING}`);
    }
    target = { kind: 'existing', folder: input.folder, template: { id: ft.template.id, name: ft.template.name } };
  } else {
    if (!info.projectTemplates.loaded) {
      return no(`프로젝트 템플릿 목록을 읽지 못해 template을 쓸 수 없습니다 — 사용자에게 알려 주세요. ${PROJECT_MAKE_NOTHING}`);
    }
    const hit = info.projectTemplates.list.find((t) => t.id === input.template);
    if (!hit) {
      return {
        ok: false,
        result: {
          ...toolError(`프로젝트 템플릿 id 「${input.template}」가 없습니다 — 아래 projectTemplates의 id를 그대로 넣으세요. ${PROJECT_MAKE_NOTHING}`),
          structuredContent: { ok: false, changed: false, projectTemplates: info.projectTemplates.list.map((t) => ({ id: t.id, name: t.name })) },
        },
      };
    }
    target = {
      kind: 'new',
      folder: input.newFolder!,
      createdFolders: newFolders,
      source: { id: hit.id, name: hit.name },
      copyName: projectBatchFolderTemplateName(input.newFolder!),
    };
  }

  // ── 조합(사람과 같은 함수) ──
  const chars = input.characterPresets.map((id) => ({ id, name: info.characterPresets.list.find((p) => p.id === id)!.name }));
  const combos = buildBatchCombinations(chars, input.sceneTemplates.slice(), input.subfolderByCharacter && chars.length > 0);
  if (combos.length > PROJECT_BATCH_MAX) {
    const a = chars.length;
    const b = input.sceneTemplates.length;
    const shape = a > 0 && b > 0 ? `캐릭터 프리셋 ${a}개 × 씬 템플릿 ${b}개` : a > 0 ? `캐릭터 프리셋 ${a}개` : `씬 템플릿 ${b}개`;
    return no(
      `조합이 ${combos.length}개(${shape})라 한 번에 만들 수 있는 ${PROJECT_BATCH_MAX}개를 넘습니다 — 축을 나눠 여러 번 부르세요(예: 캐릭터 프리셋을 몇 개씩 나눠 같은 씬 템플릿과). ${PROJECT_MAKE_NOTHING}`,
    );
  }

  // ── 하위 폴더 이름(엄격 규칙 — 새로 생길 것만) ──
  const base = target.folder;
  const knownFolders = folderPaths.concat(newFolders);
  let newSubfolders: string[] = [];
  let subProblems: string[] = [];
  for (const c of combos) {
    if (c.subfolder === undefined) continue;
    const path = `${base}/${c.subfolder}`;
    if (knownFolders.includes(path) || newSubfolders.includes(path)) continue;
    if (c.subfolder.includes('/')) {
      subProblems = subProblems.concat([`캐릭터 프리셋 「${c.subfolder}」: 이름에 / 가 있어 하위 폴더 이름으로 쓸 수 없습니다`]);
      continue;
    }
    const r = agentFolderPathProblem(path, knownFolders.concat(newSubfolders), snap.names);
    if (!r.ok) {
      if (!subProblems.some((s) => s.startsWith(`캐릭터 프리셋 「${c.subfolder}」`))) {
        subProblems = subProblems.concat([`캐릭터 프리셋 「${c.subfolder}」의 하위 폴더 「${path}」: ${r.problem}`]);
      }
      continue;
    }
    newSubfolders = newSubfolders.concat(r.created);
  }

  // ── 이름(지금 목록 기준 — 실행 때 다시 정함) ──
  let chosen: string[] = [];
  let nameProblems: string[] = [];
  let items: PlannedItem[] = [];
  for (const c of combos) {
    const item: AgentBatchItem = {
      baseName: c.name,
      ...(c.charPresetId !== undefined ? { charPresetId: c.charPresetId, charPresetName: chars.find((x) => x.id === c.charPresetId)!.name } : {}),
      ...(c.sceneTemplateName !== undefined ? { sceneTemplateName: c.sceneTemplateName } : {}),
      ...(c.subfolder !== undefined ? { subfolder: c.subfolder } : {}),
    };
    const taken = (n: string) => snap.names.some((e) => sameProjectName(e, n)) || chosen.some((e) => sameProjectName(e, n));
    const name = resolveAgentBatchName(c.name, taken);
    const problem = agentProjectNameProblem(name, snap.names.concat(chosen));
    if (problem) nameProblems = nameProblems.concat([`${comboText(item)} → 이름 「${name}」: ${problem}`]);
    chosen = chosen.concat([name]);
    items = items.concat([{ ...item, name, folder: c.subfolder !== undefined ? `${base}/${c.subfolder}` : base }]);
  }

  if (subProblems.length > 0 || nameProblems.length > 0) {
    const lines = subProblems.concat(nameProblems).map((s) => `· ${s}`);
    const hint =
      subProblems.length > 0
        ? ' 하위 폴더 이름이 문제면 subfolderByCharacter: false로 하위 폴더 없이 대상 폴더에 바로 만들 수 있습니다.'
        : ' 이름은 축의 이름(캐릭터 프리셋 이름·씬 템플릿 이름)에서 자동으로 정해지므로, 걸린 조합을 빼고 다시 부르세요.';
    return no(`다음 조합이 규칙에 맞지 않아 하나도 만들지 않았습니다:\n${lines.join('\n')}\n${hint.trim()} ${PROJECT_MAKE_NOTHING}`);
  }

  return { ok: true, plan: { target, items, newSubfolders, startedAt } };
}

/** 동기 다시 확인 — 메모리 목록으로 대상 폴더(최종 방어선은 앱 쪽의 「재스캔 뒤 동기 검사」) */
function recheckBatch(plan: BatchPlan, deps: AgentReadDeps): AgentToolResult | null {
  const read = readSnapshot(deps);
  if (!read.ok) return read.result;
  const paths = read.snap.folders.map((f) => f.path);
  if (plan.target.kind === 'existing') {
    if (!paths.includes(plan.target.folder)) return toolError(`${projectFolderMissing(plan.target.folder)} ${PROJECT_MAKE_NOTHING}`);
    return null;
  }
  const like = existingFolderLike(paths, plan.target.folder);
  if (like !== undefined) return toolError(projectBatchRefusalText('folder-exists', like));
  return null;
}

function itemView(i: PlannedItem) {
  return {
    name: i.name,
    folder: i.folder,
    ...(i.charPresetName !== undefined ? { characterPreset: i.charPresetName } : {}),
    ...(i.sceneTemplateName !== undefined ? { sceneTemplate: i.sceneTemplateName } : {}),
  };
}

function baseTemplateView(t: BatchPlanTarget) {
  return t.kind === 'existing'
    ? { source: 'folder-default' as const, id: t.template.id, name: t.template.name, folder: t.folder }
    : { source: 'new-folder-copy' as const, from: { id: t.source.id, name: t.source.name }, name: t.copyName, folder: t.folder };
}

function previewBatch(plan: BatchPlan): AgentToolResult {
  const t = plan.target;
  const newFolders = (t.kind === 'new' ? t.createdFolders : []).concat(plan.newSubfolders);
  return okResult({
    preview: true,
    count: plan.items.length,
    wouldCreate: plan.items.map(itemView),
    newFolders,
    newFolderTemplate: t.kind === 'new' ? { name: t.copyName, copiedFrom: t.source.name } : null,
    baseTemplate: baseTemplateView(t),
    note: [
      `${PREVIEW_NOTE} ${PROJECT_MAKE_NOTHING}`,
      t.kind === 'new'
        ? `실행하면 새 폴더 「${t.folder}」를 만들고, 폴더 전용 템플릿 사본 「${t.copyName}」(이름이 겹치면 SDStudio가 뒤에 번호를 붙임)에 템플릿 「${t.source.name}」의 내용을 복사해 그 폴더의 기본 템플릿으로 지정한 뒤 그 안에 만듭니다.`
        : `베이스는 폴더 「${t.folder}」의 기본 템플릿 「${t.template.name}」입니다.`,
      PROJECT_BATCH_BASE_NOTE,
      PROJECT_BATCH_NAMES_NOTE,
      '실행하면 하나씩 차례로 만들고, 시간이 오래 걸리면 남은 조합을 시작하지 않고 멈출 수 있습니다.',
      '실행해도 만든 프로젝트를 자동으로 열지 않고, 되돌리기 기록이 없습니다.',
    ].join(' '),
  }).result;
}

// ── 결과 ──

function listRevisionNow(deps: AgentReadDeps): string | null {
  try {
    const snap = deps.projectList?.();
    return snap ? snapshotListRevision(snap) : null;
  } catch {
    return null;
  }
}

function leftText(o: Extract<AgentBatchCreateOutcome, { ok: true }>): string {
  if (o.createdFolder === undefined) return '없음(폴더도 만들어지지 않음)';
  const folder = `폴더 「${o.createdFolder}」`;
  if (!o.createdFolderTemplate) return `${folder}만(폴더 전용 템플릿 사본은 만들지 않음)`;
  const state = o.folderTemplateFilled ? '내용 복사됨' : '빈 사본';
  return `${folder} + 폴더 전용 템플릿 사본 「${o.createdFolderTemplate.name}」(${state}, 폴더 기본 템플릿으로 지정 안 됨)`;
}

function reportBatch(plan: BatchPlan, outcome: AgentBatchCreateOutcome | null, deps: AgentReadDeps): AgentToolResult {
  if (!outcome) return toolError(`여러 개 만들기를 하지 않았습니다. ${PROJECT_MAKE_NOTHING}`);
  if (!outcome.ok) return toolError(projectBatchRefusalText(outcome.refusal, outcome.detail));
  const requested = plan.items.length;
  const made = outcome.created.length;
  const notes: string[] = outcome.setupFailed
    ? [
        `새 폴더를 준비하는 도중(${SETUP_STEP_TEXT[outcome.setupFailed.step]}) 실패해 프로젝트는 하나도 만들지 않았습니다(${outcome.setupFailed.error}). 남은 것: ${leftText(outcome)}. 따로 정리하지 않았으니 사용자에게 알려 주세요.`,
        PROJECT_BATCH_NOT_OPENED_NOTE,
      ]
    : [
        made < requested ? `${requested}개 중 ${made}개를 만들었습니다(일부만 만듦 — 전부 아니면 전무가 아님).` : `${made}개를 모두 만들었습니다.`,
        ...(outcome.failed.length > 0
          ? [`실패 ${outcome.failed.length}개는 failed에 사유가 있습니다(실패한 것이 반쯤 남았을 수 있으니 project_list로 확인하세요 — 따로 정리하지 않았습니다).`]
          : []),
        ...(outcome.stoppedForTime
          ? [
              `시간 여유(약 ${Math.round(PROJECT_BATCH_TIME_BUDGET_MS / 1000)}초)를 넘겨 남은 ${outcome.notStarted.length}개는 시작하지 않았습니다 — notStarted의 characterPreset(id)·sceneTemplate으로 다시 부르세요(남은 것이 모든 짝이 아니면 characterPreset 하나씩 나눠서)` +
                (plan.target.kind === 'new' ? `(새 폴더는 이미 만들어졌으니 다음에는 folder: 「${plan.target.folder}」로).` : '.'),
            ]
          : []),
        ...(outcome.cancelled ? [`호출이 취소되어 남은 ${outcome.notStarted.length}개는 시작하지 않았습니다(이미 만든 것은 남아 있음).`] : []),
        ...(outcome.created.some((c) => c.moveError !== undefined)
          ? ['일부 프로젝트는 폴더로 옮기지 못해 최상위에 있습니다(created의 moveError).']
          : []),
        PROJECT_BATCH_BASE_NOTE,
        PROJECT_BATCH_NOT_OPENED_NOTE,
      ];
  const data = {
    count: made,
    created: outcome.created.map((c) => ({ ...c })),
    failed: outcome.failed.map((f) => ({ ...f })),
    notStarted: outcome.notStarted.map((n) => ({ ...n })),
    cancelled: outcome.cancelled,
    stoppedForTime: outcome.stoppedForTime,
    createdFolder: outcome.createdFolder ?? null,
    ...(outcome.createdParentFolders && outcome.createdParentFolders.length > 0
      ? { createdParentFolders: outcome.createdParentFolders.slice() }
      : {}),
    createdFolderTemplate: outcome.createdFolderTemplate ? { ...outcome.createdFolderTemplate } : null,
    ...(outcome.setupFailed
      ? {
          setupFailed: { ...outcome.setupFailed },
          folderTemplateFilled: outcome.folderTemplateFilled === true,
          folderTemplateAssigned: outcome.folderTemplateAssigned === true,
        }
      : {}),
    createdSubfolders: outcome.createdSubfolders.slice(),
    baseTemplate: baseTemplateView(plan.target),
    listRevision: listRevisionNow(deps),
    note: notes.join(' '),
  };
  const { result } = okResult(data);
  // 프로젝트를 하나도 못 만들었으면 오류 표시(폴더·사본만 남았어도 — 모양은 그대로 싣는다)
  return made === 0 ? { ...result, isError: true } : result;
}

function batchSteps(ctx: ActionContext<AgentReadDeps>, input: ProjectBatchCreateInput) {
  const deps = ctx.deps;
  // 시간 여유의 기준 = 이 호출의 실행이 시작된 때(준비의 읽기 시간도 셈)
  const startedAt = Date.now();
  return {
    prepare: () => prepareBatch(input, deps, startedAt),
    recheck: (plan: BatchPlan) => recheckBatch(plan, deps),
    preview: (plan: BatchPlan) => previewBatch(plan),
    // 첫 await 전에 앱 쪽 함수가 시작된다(그 안의 쓰기 가능 확인 → 재스캔 → 동기 검사 → 서비스 시작이 최종 방어선)
    apply: (plan: BatchPlan) =>
      deps.writer!.batchCreateProjects!(
        {
          target:
            plan.target.kind === 'existing'
              ? { kind: 'existing', folder: plan.target.folder, templateId: plan.target.template.id }
              : { kind: 'new', folder: plan.target.folder, sourceTemplateId: plan.target.source.id },
          items: plan.items.map((i) => ({
            baseName: i.baseName,
            ...(i.charPresetId !== undefined ? { charPresetId: i.charPresetId } : {}),
            ...(i.charPresetName !== undefined ? { charPresetName: i.charPresetName } : {}),
            ...(i.sceneTemplateName !== undefined ? { sceneTemplateName: i.sceneTemplateName } : {}),
            ...(i.subfolder !== undefined ? { subfolder: i.subfolder } : {}),
          })),
          startedAt: plan.startedAt,
        },
        ctx.signal,
      ),
    report: (plan: BatchPlan, extra: { outcome: AgentBatchCreateOutcome | null }) => reportBatch(plan, extra.outcome, deps),
    reportFailure: (_plan: BatchPlan, error: unknown) => toolError(projectBatchRefusalText('unexpected', errText(error))),
    activity: (_plan: BatchPlan, outcome: AgentBatchCreateOutcome) => {
      const o = outcome.ok ? outcome : undefined;
      const names = o ? o.created.map((c) => c.name) : [];
      const folders = o ? (o.createdFolder !== undefined ? [o.createdFolder] : []).concat(o.createdSubfolders) : [];
      const newFolder = o?.createdFolder;
      return {
        tool: 'project_batch_create' as const,
        label: projectBatchLabel(names.length, newFolder),
        changedCount: names.length > 0 ? names.length : Math.max(1, folders.length),
        targets: names.length > 0 ? names : folders,
        createdBatch: {
          projects: names.length,
          ...(newFolder !== undefined ? { newFolder } : {}),
          folders,
          ...(o?.createdFolderTemplate ? { folderTemplate: o.createdFolderTemplate.name } : {}),
        },
      };
    },
  };
}

export const PROJECT_BATCH_CREATE_DEF: ActionDef<ProjectBatchCreateInput, AgentToolResult, AgentReadDeps> = {
  name: 'project_batch_create',
  title: '프로젝트 여러 개 만들기',
  description: PROJECT_BATCH_CREATE_DESCRIPTION,
  kind: 'create',
  scope: 'workspace',
  inputSchema: {
    type: 'object',
    properties: {
      folder: {
        type: 'string',
        minLength: 1,
        maxLength: PROJECT_FOLDER_MAX_LENGTH,
      },
      newFolder: {
        type: 'string',
        minLength: 1,
        maxLength: PROJECT_FOLDER_MAX_LENGTH,
      },
      template: {
        type: 'string',
        minLength: 1,
        maxLength: PROJECT_BATCH_ID_MAX_LENGTH,
      },
      characterPresets: {
        type: 'array',
        items: { type: 'string', minLength: 1, maxLength: PROJECT_BATCH_ID_MAX_LENGTH },
        maxItems: PROJECT_BATCH_AXIS_MAX,
      },
      sceneTemplates: {
        type: 'array',
        items: { type: 'string', minLength: 1, maxLength: PROJECT_NAME_MAX_LENGTH },
        maxItems: PROJECT_BATCH_AXIS_MAX,
      },
      subfolderByCharacter: {
        type: 'boolean',
        description: '캐릭터 프리셋마다 하위 폴더(대상 폴더/프리셋 이름)에 넣을지. 기본 true.',
      },
    },
    additionalProperties: false,
  },
  parse: parseProjectBatchCreate,
  // 사람의 일괄 생성은 프롬프트가 비었거나 50개 이상일 때만 확인 창을 띄운다(이 도구는 20개 상한). 되살릴 길 = 사람이 프로젝트 삭제 → 30일 휴지통(표 A11)
  humanConfirm: false,
  recovery: 'trash',
  available: writerAvailable,
  describe: (input) =>
    input.newFolder !== undefined ? `새 폴더 「${input.newFolder}」에 프로젝트 여러 개 만들기` : `폴더 「${input.folder}」에 프로젝트 여러 개 만들기`,
  run: (input, ctx) => executeWorkspaceWrite(ctx, batchSteps(ctx, input), false),
  preview: (input, ctx) => executeWorkspaceWrite(ctx, batchSteps(ctx, input), true),
};
