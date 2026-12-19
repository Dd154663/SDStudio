// AI 에이전트 A2 — 행동 정의(ActionDef)와 등록부, 입력 검증 도우미. 순수 TypeScript(앱 상태를 불러오지 않는다).
//
// 행동 하나 = 앱이 할 수 있는 일 하나를 값으로 적은 것. 실행 여부는 관문(agentGate.ts 의 judge)이 정하고,
// 접속점(MCP)에 무엇을 내놓을지는 agentEndpoint.ts 가 정한다. 이 파일은 정의의 모양과 등록 검사만 맡는다.
// 구조 계획: guides/plans/2026-11-24-ai-agent-structure.md 4장 1절.

import type { PromptStyleMode } from './promptStyleCheck';
import type { AgentConnectionKind, AgentGenerationContext } from '../../../shared/agentSettings';
import type { HostGenerationStatus } from '../../../shared/agentPreview';

/**
 * 행동 종류. create = 새것을 만들기(프로젝트·사본·씬 템플릿 — 덩어리 1 묶음 3 파트 3-2). 아무것도 지우거나 덮지 않으므로 권한 종류는
 * 편집과 같다(agentPermission.permissionKindOf('create') = 'edit'). 되살릴 길은 정의마다 적는다(만든 프로젝트 = 사람이 프로젝트 삭제 →
 * 30일 휴지통이라 recovery 'trash') — 「복원 불필요」(RECOVERY_NONE_NEEDED_KINDS)에는 넣지 않는다.
 * reserve = 생성 예약을 넣고 빼기(묶음 4). 큐에 작업을 더하거나 자기가 넣은 몫을 뺄 뿐 생성을 시작하지 않고(시작은 사람),
 * 씬·파일을 바꾸지 않으므로 「복원 불필요」다. 이미지 생성(generate — Anlas 소비, 닫힘)과는 다른 권한 종류('reserve')를 받는다.
 */
export type ActionKind = 'read' | 'edit' | 'delete' | 'generate' | 'create' | 'reserve';
export const ACTION_KINDS: readonly ActionKind[] = ['read', 'edit', 'delete', 'generate', 'create', 'reserve'];

/**
 * 대상 범위(덩어리 1 묶음 3 파트 3-2). project = 이 창에 열린 프로젝트를 다룸(기본값 — 칸을 적지 않은 정의는 모두 이것).
 * workspace = 작업 공간(프로젝트 목록·폴더·새 프로젝트) — 관문이 「프로젝트가 열려 있음·그 프로젝트가 미러 아님·그 프로젝트의 잠금이
 * 이 창의 것·편집 중인 씬」을 요구하지 않는다(agentGate.blockedForWrite 의 갈래). 대상 프로젝트별 확인은 정의의 준비 단계가 한다.
 */
export type ActionScope = 'project' | 'workspace';
export const ACTION_SCOPES: readonly ActionScope[] = ['project', 'workspace'];

/**
 * 정의의 scope 칸 — 값, 또는 입력에 따라 정하는 함수(recovery 와 같은 꼴). 함수는 한 도구가 「열린 프로젝트 안의 대상」과
 * 「작업 공간의 대상」을 인자로 갈라 받을 때만 쓴다(휴지통으로 보내기·되살리기 — 씬은 project, 프로젝트는 workspace).
 * 함수는 parse 를 통과한 입력만 보고 정한다(환경을 보지 않음 — 같은 입력이면 늘 같은 범위).
 */
export type ActionScopeOf<I> = ActionScope | ((input: I) => ActionScope);

/**
 * 정의의 대상 범위(칸이 없으면 project). 칸이 함수면 그 입력으로 정한다 — 함수가 모르는 값을 내면 조심스러운 쪽(project:
 * 열림·미러·잠금·편집 중인 씬까지 본다)으로 본다.
 */
export function actionScopeOf<I>(def: { scope?: ActionScopeOf<I> }, input?: I): ActionScope {
  const scope = def.scope;
  if (typeof scope === 'function') {
    const resolved = scope(input as I);
    return resolved === 'workspace' ? 'workspace' : 'project';
  }
  return scope ?? 'project';
}

/** MCP annotations 의 칸(접속점이 종류에서 계산한 값 — agentEndpoint.annotationsForKind) */
export type ActionAnnotationKey = 'readOnlyHint' | 'destructiveHint' | 'idempotentHint' | 'openWorldHint';

/**
 * 정의 단위로 annotations 를 덮어쓸 때 허용되는 값 = 조심스러운 쪽뿐(등록 검사). 덮어쓰기는 호스트가 확인 없이 부르지 않게 하려는
 * 쪽으로만 쓴다 — 예: 데이터는 안 바꾸지만 화면을 바꾸는 read 도구(project_open)를 readOnlyHint false 로.
 */
export const ACTION_ANNOTATION_CAUTIOUS: Readonly<Record<ActionAnnotationKey, boolean>> = {
  readOnlyHint: false,
  destructiveHint: true,
  idempotentHint: false,
  openWorldHint: true,
};

/**
 * 되살릴 방법.
 * none-needed = 바꾸는 것이 없음(read·generate·reserve 전용 — reserve 는 큐만 바꾸고 씬·파일은 그대로) / undo = 되돌리기 기록 / trash = 앱 휴지통 /
 * os-trash = 운영체제 휴지통(Android 에는 없음) / none = 되살릴 방법 없음.
 */
export type ActionRecovery = 'none-needed' | 'undo' | 'trash' | 'os-trash' | 'none';
export const ACTION_RECOVERIES: readonly ActionRecovery[] = ['none-needed', 'undo', 'trash', 'os-trash', 'none'];

/** 예외 영역 — 있으면 에이전트에게 닫힌다. */
export type ActionException = 'settings' | 'external-import' | 'scene-merge' | 'permanent-delete' | 'account';
export const ACTION_EXCEPTION_LABELS: Readonly<Record<ActionException, string>> = {
  settings: '설정',
  'external-import': '외부 파일 가져오기',
  'scene-merge': '씬 합치기',
  'permanent-delete': '영구 삭제',
  account: '계정',
};

/** none-needed 를 쓸 수 있는 종류. */
export const RECOVERY_NONE_NEEDED_KINDS: readonly ActionKind[] = ['read', 'generate', 'reserve'];

export type AgentPlatform = 'desktop' | 'android';

export interface AgentSceneRef {
  type: 'scene' | 'inpaint';
  name: string;
}

/**
 * 쓰기 가능 판정의 재료 — 관문은 이 값만 본다(순수). 앱에서 실제로 모으는 일은 실행기 쪽(A2 파트 4).
 * 값이 없으면(undefined) 관문은 쓰기 종류를 실행하지 않는다.
 */
export interface AgentWriteReadiness {
  /** 이 창에 프로젝트가 열려 있음 */
  projectOpen: boolean;
  /** 읽기 전용 미러로 열린 프로젝트 */
  readOnlyMirror: boolean;
  /** 프로젝트 잠금이 이 창의 것 */
  lockMine: boolean;
  /**
   * 잠금을 아무 창도 잡지 않음(선택 — A3 파트 3). lockMine 이 false 일 때 사유를 가른다: true = 「아직 잠금을 잡는 중」,
   * 없음·false = 「다른 창이 쓰고 있음」(종전 문구). 조회에 실패하면 채우지 않는다.
   */
  lockFree?: boolean;
  /** 프로젝트 리소스가 다른 작업(저장·이동 등)으로 바쁨 */
  resourceBusy: boolean;
  /** 사람이 지금 편집 중인 씬(편집 창이 열린 씬 등) */
  editingScenes: readonly AgentSceneRef[];
}

/**
 * 확인 모드(ask)의 사람 답(A3 파트 5). allow = 「허용」 / deny = 「거부」·Esc / timeout = 기다리는 시간 안에 답 없음 /
 * busy = 다른 창이 열려 있거나 다른 확인이 대기 중이라 묻지 않음 / cancelled = 호출이 취소됨(main 이 포기함).
 * allow 말고는 모두 실행하지 않는다.
 */
export type AgentConfirmAnswer = 'allow' | 'deny' | 'timeout' | 'busy' | 'cancelled';

export interface AgentConfirmRequest {
  /** 도구 이름 */
  tool: string;
  /** 정의의 title */
  title: string;
  /** 정의의 describe(관문 판정의 summary) */
  summary: string;
  /** 확인 창에 그대로 보일 글(agentConfirm.ts buildAgentConfirmText — 글자로만 그린다) */
  text: string;
  /** 그 호출의 취소 신호(다리) — abort 되면 열린 확인 창을 닫고 cancelled 로 답한다 */
  signal?: AbortSignal;
}

/** 확인 실행기 — 실제 앱 쪽(models/agentConfirmApp.ts)이 확인 창을 띄운다. 이 폴더는 확인 창을 모른다. */
export type AgentConfirmRunner = (request: AgentConfirmRequest) => Promise<AgentConfirmAnswer>;

export interface ActionContext<D = unknown> {
  platform: AgentPlatform;
  /** 앱 상태를 보는 창(읽기 도구는 AgentReadDeps) */
  deps: D;
  write?: AgentWriteReadiness;
  /** 프롬프트 작성 방식(쓰기 도구의 작성 방식 검사). 없으면 기본값(DEFAULT_PROMPT_STYLE_MODE). 다리가 요청의 context 에서 넣는다. */
  promptStyle?: PromptStyleMode;
  /**
   * 확인 실행기(A3 파트 5, 선택). 없으면 확인 모드(ask)는 실행하지 않는다 — 확인 없이 실행되는 길은 없다.
   * 다리가 deps.confirm 에서 넣는다.
   */
  confirm?: AgentConfirmRunner;
  /**
   * 그 호출의 취소 신호(A3 파트 5, 선택 — 다리가 호출마다 만든다). main 이 호출을 포기하면 abort 된다.
   * 취소된 호출은 고치지 않는다: 실행기 시작·확인 뒤·executeWrite 의 동기 구간(대입 직전)에서 본다.
   */
  signal?: AbortSignal;
  /**
   * 호출이 들어온 연결 종류(덩어리 1 파트 1-3, 선택). 다리가 요청의 context(main 이 채우는 칸 — MCP 요청 내용으로 바꿀 수 없음)에서 넣는다.
   * 'mcp' 면 권한 판정의 「묻기」를 거부로 읽는다(agentPermission.agentModeDecision). 없으면 판정표 그대로.
   */
  connection?: AgentConnectionKind;
  hostGeneration?: HostGenerationStatus;
  /**
   * 생성 맡기기(시작 도구 묶음, 2026-12-06, 선택) — 스위치·범위·한도. 다리가 요청의 context(main 이 사람의 설정에서 채우는 칸 —
   * MCP 요청 내용으로 바꿀 수 없음)에서 넣는다. 없으면 스위치가 꺼진 것으로 본다.
   */
  generation?: AgentGenerationContext;
}

export type ActionRecoveryOf<I, D> = ActionRecovery | ((input: I, ctx: ActionContext<D>) => ActionRecovery);

export interface ActionDef<I = unknown, O = unknown, D = unknown> {
  /** 접속점 도구 이름(영문 소문자·숫자·밑줄). 배포 뒤 바꾸지 않는다. */
  name: string;
  /** 한국어 표시 이름 */
  title: string;
  /** 모델에게 주는 설명 */
  description: string;
  kind: ActionKind;
  /** 대상 범위(선택 — 없으면 project, 열린 프로젝트). 값 또는 입력에 따른 함수. 위 ActionScope·ActionScopeOf 참고. */
  scope?: ActionScopeOf<I>;
  /**
   * MCP annotations 를 정의 단위로 덮어쓰는 칸(선택). 접속점은 종류의 값에 이 칸을 덮는다. 값은 ACTION_ANNOTATION_CAUTIOUS 의
   * 조심스러운 쪽만 허용된다(등록 검사).
   */
  annotations?: Readonly<Partial<Record<ActionAnnotationKey, boolean>>>;
  /** 평평한 JSON Schema(type object·additionalProperties false·$ref/oneOf/anyOf/allOf/nullable 없음) */
  inputSchema: Record<string, unknown>;
  /** 실행 전 입력 검증. 맞지 않으면 ActionInputError(사유)를 던진다. */
  parse(args: unknown): I;
  /** 사람이 같은 일을 할 때 앱이 확인 창을 띄우는가(조건부면 뜨는 쪽으로). */
  humanConfirm: boolean;
  /** 되살릴 방법 — 값, 또는 입력·환경에 따라 정하는 함수 */
  recovery: ActionRecoveryOf<I, D>;
  exception?: ActionException;
  /** 건드리는 씬(사람이 편집 중인 씬 거부에 쓴다). 쓰기 종류에서 씬을 건드리면 반드시 채운다. */
  targetScenes?(input: I, ctx: ActionContext<D>): readonly AgentSceneRef[];
  /** 지금 할 수 있는가(안 되면 사람이 읽을 사유 한 문장) */
  available(ctx: ActionContext<D>): true | string;
  /** 사람에게 보여 줄 한 줄 요약 */
  describe(input: I, ctx: ActionContext<D>): string;
  run(input: I, ctx: ActionContext<D>): Promise<O>;
  /**
   * 계획 모드 미리보기(선택) — run 과 같은 검증·대조·작성 방식 검사를 하고 **고치지 않은 채** 바뀔 내용을 답한다.
   * 관문이 preview 로 판정했을 때만 불린다. 없으면 접속점은 「미리보기 미지원」 오류로 답한다.
   */
  preview?(input: I, ctx: ActionContext<D>): Promise<O>;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type AnyActionDef<D = unknown> = ActionDef<any, any, D>;

// ── 입력 검증 도우미(스키마 검증 라이브러리 없이 직접) ──

/** 입력이 맞지 않음 — 사유는 그대로 모델에게 돌려준다. */
export class ActionInputError extends Error {}

export function readArgs(args: unknown, allowed: readonly string[]): Record<string, unknown> {
  if (args === undefined || args === null) return {};
  if (typeof args !== 'object' || Array.isArray(args)) throw new ActionInputError('입력은 객체여야 합니다.');
  const obj = args as Record<string, unknown>;
  for (const key of Object.keys(obj)) {
    if (!allowed.includes(key)) {
      throw new ActionInputError(`알 수 없는 입력 「${key}」 — 받는 입력: ${allowed.join(', ') || '없음'}`);
    }
  }
  return obj;
}

export function optInt(obj: Record<string, unknown>, key: string, def: number, min: number, max: number): number {
  const v = obj[key];
  if (v === undefined) return def;
  if (typeof v !== 'number' || !Number.isInteger(v) || v < min || v > max) {
    throw new ActionInputError(`${key}는 ${min}~${max} 사이의 정수여야 합니다.`);
  }
  return v;
}

export function optString(obj: Record<string, unknown>, key: string, maxLength: number): string | undefined {
  const v = obj[key];
  if (v === undefined) return undefined;
  if (typeof v !== 'string' || v.length > maxLength) {
    throw new ActionInputError(`${key}는 ${maxLength}자 이하의 문자열이어야 합니다.`);
  }
  return v;
}

// ── 등록부 ──

export class ActionRegistryError extends Error {}

export interface ActionRegistry<D = unknown> {
  /** 등록 순서 그대로(접속점 목록 순서) */
  readonly defs: readonly AnyActionDef<D>[];
  find(name: unknown): AnyActionDef<D> | undefined;
}

const NAME_PATTERN = /^[a-z][a-z0-9_]*$/;
const FORBIDDEN_SCHEMA_WORDS = /\$ref|oneOf|anyOf|allOf|nullable/;

/** 정의 하나의 등록 검사. 어긋나면 ActionRegistryError. */
export function validateActionDef(def: AnyActionDef<unknown>): void {
  const where = `행동 정의 「${String((def as any)?.name)}」`;
  if (!def || typeof def !== 'object') throw new ActionRegistryError('행동 정의가 객체가 아닙니다.');
  if (typeof def.name !== 'string' || !NAME_PATTERN.test(def.name)) {
    throw new ActionRegistryError(`${where}: name은 영문 소문자·숫자·밑줄이어야 합니다.`);
  }
  if (typeof def.title !== 'string' || !def.title.trim()) throw new ActionRegistryError(`${where}: title이 비었습니다.`);
  if (typeof def.description !== 'string' || !def.description.trim()) {
    throw new ActionRegistryError(`${where}: description이 비었습니다.`);
  }
  if (!ACTION_KINDS.includes(def.kind)) throw new ActionRegistryError(`${where}: kind가 없거나 알 수 없습니다.`);
  if (typeof def.humanConfirm !== 'boolean') throw new ActionRegistryError(`${where}: humanConfirm이 없습니다.`);
  if (typeof def.recovery === 'string') {
    if (!ACTION_RECOVERIES.includes(def.recovery)) {
      throw new ActionRegistryError(`${where}: recovery를 알 수 없습니다.`);
    }
    if (def.recovery === 'none-needed' && !RECOVERY_NONE_NEEDED_KINDS.includes(def.kind)) {
      throw new ActionRegistryError(`${where}: none-needed는 read·generate·reserve 종류에만 쓸 수 있습니다.`);
    }
  } else if (typeof def.recovery !== 'function') {
    throw new ActionRegistryError(`${where}: recovery가 없습니다.`);
  }
  if (def.scope !== undefined && typeof def.scope !== 'function' && !ACTION_SCOPES.includes(def.scope)) {
    throw new ActionRegistryError(`${where}: scope는 'project' 또는 'workspace', 또는 입력에 따라 그 둘 중 하나를 내는 함수여야 합니다.`);
  }
  if (def.scope === 'workspace' && def.targetScenes !== undefined) {
    // 작업 공간 범위는 「편집 중인 씬」 판정을 하지 않는다 — 씬을 건드리는 정의는 열린 프로젝트 범위여야 한다.
    // (scope 가 함수인 정의는 targetScenes 를 둘 수 있다 — 관문은 그 입력의 범위가 project 일 때만 targetScenes 를 본다.)
    throw new ActionRegistryError(`${where}: 작업 공간(workspace) 범위에는 targetScenes를 둘 수 없습니다.`);
  }
  if (def.annotations !== undefined) {
    const a = def.annotations as unknown;
    if (!a || typeof a !== 'object' || Array.isArray(a)) {
      throw new ActionRegistryError(`${where}: annotations는 객체여야 합니다.`);
    }
    for (const [key, value] of Object.entries(a as Record<string, unknown>)) {
      if (!Object.prototype.hasOwnProperty.call(ACTION_ANNOTATION_CAUTIOUS, key)) {
        throw new ActionRegistryError(`${where}: annotations의 「${key}」를 알 수 없습니다.`);
      }
      if (value !== ACTION_ANNOTATION_CAUTIOUS[key as ActionAnnotationKey]) {
        throw new ActionRegistryError(
          `${where}: annotations의 ${key}는 조심스러운 쪽(${String(ACTION_ANNOTATION_CAUTIOUS[key as ActionAnnotationKey])})으로만 덮어쓸 수 있습니다.`,
        );
      }
    }
  }
  if (def.exception !== undefined && !Object.prototype.hasOwnProperty.call(ACTION_EXCEPTION_LABELS, def.exception)) {
    throw new ActionRegistryError(`${where}: exception을 알 수 없습니다.`);
  }
  for (const fn of ['parse', 'available', 'describe', 'run'] as const) {
    if (typeof def[fn] !== 'function') throw new ActionRegistryError(`${where}: ${fn}가 없습니다.`);
  }
  if (def.targetScenes !== undefined && typeof def.targetScenes !== 'function') {
    throw new ActionRegistryError(`${where}: targetScenes는 함수여야 합니다.`);
  }
  if (def.preview !== undefined && typeof def.preview !== 'function') {
    throw new ActionRegistryError(`${where}: preview는 함수여야 합니다.`);
  }
  const schema = def.inputSchema;
  if (!schema || schema.type !== 'object' || schema.additionalProperties !== false) {
    throw new ActionRegistryError(`${where}: inputSchema는 type object·additionalProperties false여야 합니다.`);
  }
  if (FORBIDDEN_SCHEMA_WORDS.test(JSON.stringify(schema))) {
    throw new ActionRegistryError(`${where}: inputSchema는 평평해야 합니다($ref·oneOf·anyOf·allOf·nullable 금지).`);
  }
}

/** 정의 목록을 검사해 등록부로 묶는다(이름 중복 금지). */
export function createActionRegistry<D>(defs: readonly AnyActionDef<D>[]): ActionRegistry<D> {
  const seen = new Set<string>();
  for (const def of defs) {
    validateActionDef(def as AnyActionDef<unknown>);
    if (seen.has(def.name)) throw new ActionRegistryError(`행동 이름 「${def.name}」이 두 번 등록됐습니다.`);
    seen.add(def.name);
  }
  const frozen = Object.freeze([...defs]);
  const byName = new Map(frozen.map((d) => [d.name, d] as const));
  return {
    defs: frozen,
    find: (name) => (typeof name === 'string' ? byName.get(name) : undefined),
  };
}
