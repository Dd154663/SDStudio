// AI 에이전트 — 프로젝트 캐릭터 프리셋 읽기(preset_read 의 characterPresets: true)와 쓰기 character_preset_write(만들기·복제·글 고침·이름·순서·
// 적용·해제). 순수 TypeScript — 앱은 deps(실행기)로만 고친다.
//
// · 사용자 결정(2026-12-05): 적용·해제를 함께 넣는다 / 이지 모드 적용은 넣지 않는다(「캐릭터 프롬프트로 적용」만) / 적용 중인 프리셋의 글을 고쳐도
//   화면처럼 적용분은 그대로 두고 결과의 notes 로 알린다(같은 호출의 apply 에 그 이름이 있으면 다시 적용됨) / 삭제는 없다 — 2026-12-12 부터 delete 의 target: character_preset(목록에 없는 프리셋은
//   그대로) / 받지 않는 칸: vibes·characterReferences·representativeImage·fromGlobalId·fromGlobalRev. 글로벌 캐릭터 프리셋 자체는 고치지 않고,
//   import_global(2026-12-06 실기 빈 곳)로 화면 「프로젝트로 복사」와 같이 이 프로젝트에 불러오기만 한다(아래 4b — 혼자만 쓰는 칸).
// · 이름은 **준 그대로만** 만든다(화면의 복제·추가는 겹치면 숫자를 붙이지만 에이전트 쪽은 말없이 이름이 바뀌지 않게 거부). 이름 검사 = 화면의
//   이름 입력 창과 같은 nameRules.validateName(kind 'characterPreset', 대소문자만 다른 이름도 겹침으로) + 앞뒤 공백 거부 + **정수 꼴 이름 거부**
//   (저장할 때 Object.fromEntries 로 객체 키가 되는데, 정수 꼴 키는 JS 규칙상 늘 앞으로 몰려 다시 열면 순서가 바뀐다).
// · 이름 변경은 화면 저장과 같은 Session.updateCharacterPreset(적용 태그가 따라감). 그 함수는 Map 에서 지웠다 다시 넣어 바뀐 프리셋이 맨 뒤로
//   가지만, 에이전트 쪽은 **자리를 유지**한다(준비 단계가 끝 순서를 정해 order 단계로 다시 세움 — order 를 주면 그 순서).
// · 실행 순서: presets(적힌 순서, 뒤 항목은 앞 항목 뒤의 목록을 봄) → order → apply → unapply. 준비 단계(planCharacterPresetWrite — 순수)가
//   사본 위에서 끝까지 돌려 보고 문제를 모두 모은다. 하나라도 있으면 아무것도 바꾸지 않는다(전부 아니면 전무).
// · 개정 번호 하나(agentRevision.characterPresetListRevision — 읽기와 쓰기가 같은 함수, 지문도 이것).
// · 읽기의 references(2026-12-05 빈 곳 메우기 1차) = 레퍼런스 항목별 { index, referenceType, strength, enabled }(agentReadShared.referenceViewsOf —
//   경로·이미지는 내보내지 않음). image_attach 의 edit_references 가 이 번호로 고친다. 같은 값이 개정 번호 재료에도 들어간다.
// · 사람과의 충돌(거부): 캐릭터 프리셋 관리 창이 열려 있음(편집 폼이 사본을 들고 있다 저장 때 덮음) / apply·unapply 가 있으면 사전 세팅·공용
//   설정에 입력 중(targets.workflow) / 순차 생성 중(일시정지 포함)이면 **전부** 거부 — 도는 목록이 프리셋 객체를 쥐고 있고 끝날 때 적용
//   상태를 시작 전으로 되돌리는데, 이 도구의 되돌리기 기록은 공용 설정의 캐릭터 항목까지 통째로 담아(editCharacterPresets) 새로 만들기만
//   한 기록도 순차 생성이 바꿔 끼운 중간 상태를 품게 된다(나중에 되돌리면 그 중간 상태가 돌아옴). 사람도 순차 생성 중에는 관리 창에서
//   진행 화면만 본다(같은 범위). 관리 창·순차 생성은 준비 단계에서 보므로 관문 뒤 첫 준비와 대입 직전(두 번째 준비) 둘 다 본다.
// · 되돌리기: 실행기 applyCharacterPresetWrite 한 번 = editCharacterPresets 1항목(안쪽 적용·해제는 characterDepth 로 따로 기록하지 않음).
// · 작성 방식 검사: 바뀐 글 칸(characterPrompt·characterUC·backgroundPrompt)의 전/후. 새 프리셋은 before = ''(복제본은 원본의 글). 접두·접미는 대상 아님.
// · 배열·Map 변경 메서드를 쓰지 않는다(소스 검사).

import { appliedCharacterPresetNamesOf } from '../appliedCharacterPreset';
import { validateName } from '../nameRules';
import { ActionInputError, readArgs } from './agentActions';
import type { ActionContext, ActionDef, AgentSceneRef } from './agentActions';
import type { AgentToolResult } from './agentEndpoint';
import { okResult, referenceViewsOf, sanitizeForAgent, vibeViewsOf } from './agentReadShared';
import type { AgentReferenceView, AgentVibeView } from './agentReadShared';
import { characterPresetListRevision, isCreateRevision } from './agentRevision';
import { AGENT_BATCH_MAX_BYTES, AGENT_RESULT_MAX_BYTES, PRESET_NAME_MAX_LENGTH } from './agentToolDefs';
import {
  ALL_OR_NOTHING_HEAD,
  executeAsyncWrite,
  executeWrite,
  itemString,
  NO_WRITER,
  PARTIAL_CHANGE_NOTE,
  PREVIEW_NOTE,
  readItemArgs,
  refusal,
  requireWriteSession,
  REVISION_MAX_LENGTH,
  REVISION_OTHER_PROJECT,
  addOnlyRevisionProblem,
  CREATE_REVISION_NOT_ADD_ONLY,
  sizedPreview,
  leanResult,
  sizedResult,
  styleReport,
  WRITE_TEXT_MAX_LENGTH,
} from './agentWriteShared';
import type {
  AgentGlobalImportOutcome,
  AgentCharacterPresetBlock,
  AgentCharacterPresetStep,
  AgentCharacterPresetTextField,
  Prepared,
  WriteProblem,
} from './agentWriteShared';
import type { PromptFieldEdit, PromptStyleCheckResult } from './promptStyleCheck';
import type { AgentReadDeps, AgentSessionView } from './agentReadTools';

// ── 상한·칸 ──

/** presets[] 항목 수 상한 */
export const CHARACTER_PRESET_ITEMS_MAX = 50;
/** apply·unapply 이름 수 상한 */
export const CHARACTER_PRESET_APPLY_MAX = 50;
/** order 이름 수 상한(프리셋 전부의 순열) */
export const CHARACTER_PRESET_ORDER_MAX = 1000;
/** 파일명 접두·접미 글자 수 상한 */
export const CHARACTER_PRESET_AFFIX_MAX_LENGTH = 100;
/** 이름 글자 수 상한(사전 세팅 이름과 같은 값) */
export const CHARACTER_PRESET_NAME_MAX_LENGTH = PRESET_NAME_MAX_LENGTH;

export const CHARACTER_PRESET_TEXT_FIELDS: readonly AgentCharacterPresetTextField[] = [
  'characterPrompt',
  'characterUC',
  'backgroundPrompt',
  'filenamePrefix',
  'filenameSuffix',
];
/** 작성 방식 검사·적용 안내 대상(프롬프트 글) */
const PROMPT_FIELDS: readonly AgentCharacterPresetTextField[] = ['characterPrompt', 'characterUC', 'backgroundPrompt'];
const FIELD_LABEL: Readonly<Record<AgentCharacterPresetTextField, string>> = {
  characterPrompt: '캐릭터 프롬프트',
  characterUC: '캐릭터 네거티브',
  backgroundPrompt: '배경 프롬프트',
  filenamePrefix: '파일명 접두',
  filenameSuffix: '파일명 접미',
};
const fieldMax = (f: AgentCharacterPresetTextField) =>
  f === 'filenamePrefix' || f === 'filenameSuffix' ? CHARACTER_PRESET_AFFIX_MAX_LENGTH : WRITE_TEXT_MAX_LENGTH;

// ── 문구 ──

export const CHARACTER_PRESET_MANAGER_OPEN =
  'SDStudio에서 캐릭터 프리셋 관리 창이 열려 있어 편집하지 않았습니다(창의 편집 폼이 저장할 때 에이전트가 편집한 것을 덮을 수 있음). 사용자에게 그 창을 닫아 달라고 한 뒤 다시 시도하세요.';
export const CHARACTER_PRESET_CYCLING =
  'SDStudio에서 캐릭터 프리셋 순차 생성이 도는 중이라(일시정지 포함) 캐릭터 프리셋을 편집하지 않았습니다(도는 동안 적용 상태를 바꿔 끼우고, 끝날 때 시작 전으로 되돌립니다). 순차 생성이 끝난 뒤 다시 읽고 시도하세요.';
export const CHARACTER_PRESET_NO_WORKFLOW =
  '지금 선택한 작업 종류가 없어 적용·해제하지 않았습니다 — SDStudio에서 사전 세팅 편집기를 한 번 열면 작업 종류가 정해집니다.';
export const CHARACTER_PRESET_INTEGER_NAME =
  '숫자만으로 된 이름(정수 꼴 — 「1」·「12」 등)은 쓰지 않습니다. 프로젝트를 저장할 때 이 이름이 객체 키가 되는데 정수 꼴 키는 늘 맨 앞으로 몰려, 다시 열면 순서가 바뀝니다. 글자를 섞어 주세요(예: 「1번」).';
export const CHARACTER_PRESET_APPLIED_NOTE = '적용 중인 프리셋입니다 — 반영하려면 apply에 넣어 다시 부르세요';
export const CHARACTER_PRESET_EMPTY_APPLY_NOTE =
  '캐릭터 프롬프트·캐릭터 네거티브·바이브·레퍼런스가 모두 비어 있어 적용해도 실리는 항목이 없습니다(적용 중으로 표시되지 않음)';

const ORDER_PROBLEM_SHOW = 10;
const listed = (list: readonly string[]) => {
  const shown = list.slice(0, ORDER_PROBLEM_SHOW).map((n) => `「${n}」`).join(', ');
  return list.length > ORDER_PROBLEM_SHOW ? `${shown} 외 ${list.length - ORDER_PROBLEM_SHOW}개` : shown;
};

/** order 가 프리셋 이름 전부의 순열인가(sceneOrderProblem 과 같은 규칙·말투). 통과면 null. */
export function characterPresetOrderProblem(names: readonly string[], current: readonly string[]): string | null {
  const dup = Array.from(new Set(names.filter((n, i) => names.indexOf(n) !== i)));
  const unknown = names.filter((n) => !current.includes(n));
  const missing = current.filter((n) => !names.includes(n));
  if (dup.length === 0 && unknown.length === 0 && missing.length === 0) return null;
  const parts = [
    ...(dup.length > 0 ? [`두 번 넣은 이름: ${listed(dup)}`] : []),
    ...(unknown.length > 0 ? [`없는 이름: ${listed(unknown)}`] : []),
    ...(missing.length > 0 ? [`빠진 이름: ${listed(missing)}`] : []),
  ];
  return `order는 캐릭터 프리셋 이름 전부(같은 호출에서 만들거나 바꾼 이름 포함)를 한 번씩 넣은 순서여야 합니다 — ${parts.join(' / ')}. preset_read(characterPresets: true)의 순서를 편집해서 넣으세요.`;
}

/** 새 이름 검사(만들기·이름 변경). self = 이름을 바꾸는 그 프리셋(자기 자신과는 겹침으로 보지 않음). 통과면 null. */
export function characterPresetNameProblem(
  name: string,
  list: readonly { name: string }[],
  self?: { name: string },
): string | null {
  if (name.length > CHARACTER_PRESET_NAME_MAX_LENGTH) return `이름은 ${CHARACTER_PRESET_NAME_MAX_LENGTH}자 이하여야 합니다.`;
  if (name.trim() !== name) return '이름의 앞뒤에 공백을 두지 않습니다(준 이름 그대로 만들기 때문에 — 공백을 지운 이름으로 다시 주세요).';
  if (/^(0|[1-9][0-9]*)$/.test(name)) return CHARACTER_PRESET_INTEGER_NAME;
  const lower = name.toLowerCase();
  const caseOnly = list.find((x) => x !== self && x.name !== name && x.name.toLowerCase() === lower);
  if (caseOnly) return `대소문자만 다른 캐릭터 프리셋 「${caseOnly.name}」이 이미 있습니다 — 헷갈리지 않게 다른 이름을 쓰세요.`;
  return validateName(name, {
    kind: 'characterPreset',
    // 대소문자만 다른 이름도 겹침(화면의 저장은 같은 이름만 막지만, 에이전트는 헷갈리는 이름을 만들지 않는다)
    existing: (n) => list.some((x) => x !== self && (x.name === n || x.name.toLowerCase() === lower)),
  });
}

// ── 1. 읽기 재료(스냅숏) ──

export interface CharacterPresetSnapItem {
  name: string;
  characterPrompt: string;
  characterUC: string;
  backgroundPrompt: string;
  filenamePrefix: string;
  filenameSuffix: string;
  vibes: number;
  characterReferences: number;
  hasImage: boolean;
  fromGlobal: boolean;
  /** 대표 이미지 파일 이름(개정 번호 재료만 — 읽기 결과에는 내보내지 않음) */
  imageFile?: string;
  /** 레퍼런스 path 목록(개정 번호 재료만 — 읽기 결과에는 내보내지 않음) */
  referenceFiles?: string[];
  /** 레퍼런스 항목별 종류·세기·켬끔(읽기 결과의 references·개정 번호 재료 — agentReadShared.referenceViewsOf) */
  references?: AgentReferenceView[];
  /** 바이브 파일 이름 목록(개정 번호 재료만 — 읽기 결과에는 내보내지 않음, 2026-12-10) */
  vibeFiles?: string[];
  /** 바이브 항목별 정보 추출·세기(읽기 결과의 vibeItems·개정 번호 재료 — agentReadShared.vibeViewsOf, image_attach 의 edit_vibes 번호) */
  vibeItems?: AgentVibeView[];
}

export interface CharacterPresetSnapshot {
  presets: CharacterPresetSnapItem[];
  /** 지금 고른 작업 종류(없으면 null) */
  workflow: string | null;
  /** 적용 중인 이름(그 작업 종류 공용 설정의 fromPreset 태그 — 첫 등장 순서) */
  applied: string[];
}

const textOf = (v: unknown): string => (typeof v === 'string' ? v : '');

export function characterPresetSnapshotOf(session: AgentSessionView): CharacterPresetSnapshot {
  const entries = session.characterPresets ? Array.from(session.characterPresets.entries()) : [];
  return {
    presets: entries.map(([name, p]) => ({
      name,
      characterPrompt: textOf(p?.characterPrompt),
      characterUC: textOf(p?.characterUC),
      backgroundPrompt: textOf(p?.backgroundPrompt),
      filenamePrefix: textOf(p?.filenamePrefix),
      filenameSuffix: textOf(p?.filenameSuffix),
      vibes: Array.isArray(p?.vibes) ? p.vibes.length : 0,
      characterReferences: Array.isArray(p?.characterReferences) ? p.characterReferences.length : 0,
      hasImage: textOf(p?.representativeImage).length > 0,
      fromGlobal: textOf(p?.fromGlobalId).length > 0,
      imageFile: textOf(p?.representativeImage),
      referenceFiles: Array.isArray(p?.characterReferences)
        ? p.characterReferences.map((r) => textOf((r as { path?: unknown } | null)?.path))
        : [],
      references: Array.isArray(p?.characterReferences) ? referenceViewsOf(p.characterReferences) : [],
      vibeFiles: Array.isArray(p?.vibes) ? p.vibes.map((v) => textOf((v as { path?: unknown } | null)?.path)) : [],
      vibeItems: Array.isArray(p?.vibes) ? vibeViewsOf(p.vibes) : [],
    })),
    workflow: session.selectedWorkflow?.workflowType ?? null,
    applied: appliedCharacterPresetNamesOf(session),
  };
}

/** 스냅숏의 개정 번호(읽기·쓰기 공용 — agentRevision.characterPresetListRevision) */
export function characterPresetRevisionOfSnapshot(session: AgentSessionView, snap: CharacterPresetSnapshot): string {
  return characterPresetListRevision(
    { id: session.id, name: session.name },
    snap.presets.map(
      (p) =>
        [
          p.name,
          {
            characterPrompt: p.characterPrompt,
            characterUC: p.characterUC,
            backgroundPrompt: p.backgroundPrompt,
            filenamePrefix: p.filenamePrefix,
            filenameSuffix: p.filenameSuffix,
            // 바이브도 파일 이름 + 항목별 정보 추출·세기(edit_vibes, 2026-12-10) — 없으면(옛 스냅숏 모양) 개수만
            vibes: p.vibeFiles ? p.vibeFiles.map((path, i) => ({ ...(p.vibeItems?.[i] ?? {}), path })) : new Array(p.vibes).fill(0),
            // 레퍼런스 path·대표 이미지 파일 이름은 번호 재료로만(image_attach 가 갈아 끼움을 잡게) — 없으면(옛 스냅숏 모양) 개수·있음만.
            // 항목별 종류·세기·켬끔도 같이(edit_references — 읽은 뒤 사람이 세기를 바꾸면 번호가 달라지게)
            characterReferences: p.referenceFiles
              ? p.referenceFiles.map((path, i) => ({ ...(p.references?.[i] ?? {}), path }))
              : new Array(p.characterReferences).fill(0),
            representativeImage: p.imageFile ?? (p.hasImage ? 'y' : ''),
            fromGlobalId: p.fromGlobal ? 'y' : '',
          },
        ] as const,
    ),
    snap.workflow,
    snap.applied,
  );
}

export function characterPresetRevisionOf(session: AgentSessionView): string {
  return characterPresetRevisionOfSnapshot(session, characterPresetSnapshotOf(session));
}

/** 읽기 결과의 프리셋 한 줄(글 칸은 sanitizeForAgent — 2만 자를 넘으면 가림, 이미지 칸은 개수·있음만) */
function presetReadRow(p: CharacterPresetSnapItem, applied: readonly string[]) {
  return {
    name: p.name,
    characterPrompt: sanitizeForAgent(p.characterPrompt),
    characterUC: sanitizeForAgent(p.characterUC),
    backgroundPrompt: sanitizeForAgent(p.backgroundPrompt),
    ...(p.filenamePrefix ? { filenamePrefix: sanitizeForAgent(p.filenamePrefix) } : {}),
    ...(p.filenameSuffix ? { filenameSuffix: sanitizeForAgent(p.filenameSuffix) } : {}),
    vibes: p.vibes,
    ...(p.vibeItems && p.vibeItems.length > 0 ? { vibeItems: p.vibeItems } : {}),
    characterReferences: p.characterReferences,
    ...(p.references && p.references.length > 0 ? { references: p.references } : {}),
    hasImage: p.hasImage,
    fromGlobal: p.fromGlobal,
    applied: applied.includes(p.name),
  };
}

/**
 * preset_read 의 characterPresets: true — 이 프로젝트의 캐릭터 프리셋 목록(화면 순서)·지금 고른 작업 종류·개정 번호. 상한
 * (AGENT_RESULT_MAX_BYTES * 4 — preset_read 과 같은 값)을 넘게 되면 거기서 멈추고 나머지 이름을 notIncluded 로(조용히 자르지 않음).
 */
export function characterPresetsDetail(
  session: AgentSessionView,
  opts: { names?: readonly string[]; namesOnly?: boolean } = {},
): AgentToolResult {
  const snap = characterPresetSnapshotOf(session);
  const head = {
    project: session.name,
    appliedWorkflow: snap.workflow,
    // 번호는 늘 목록 전체 기준(고른 것만 읽어도 character_preset_write 에 그대로 쓴다)
    revision: characterPresetRevisionOfSnapshot(session, snap),
  };
  // 이름만(2026-12-14 골라 읽기) — 내용 없이 이름·적용·이미지 유무
  if (opts.namesOnly) {
    return okResult({
      project: head.project,
      characterPresets: snap.presets.map((p) => ({
        name: p.name,
        applied: snap.applied.includes(p.name),
        hasImage: p.hasImage,
        ...(p.fromGlobal ? { fromGlobal: p.fromGlobal } : {}),
      })),
      appliedWorkflow: head.appliedWorkflow,
      revision: head.revision,
    }).result;
  }
  // 이름 지정 — 그 프리셋만 싣고, 없는 이름은 notFound 로
  const wanted = opts.names;
  const picked = wanted ? snap.presets.filter((p) => wanted.includes(p.name)) : snap.presets;
  const notFound = wanted ? wanted.filter((n) => !snap.presets.some((p) => p.name === n)) : [];
  // 하나짜리 상한은 그대로, 여러 개를 묶을 때는 낮은 상한(넘으면 notIncluded — character_names 로 이어 읽는다)
  const limitFor = (count: number) => (count > 1 ? AGENT_BATCH_MAX_BYTES : AGENT_RESULT_MAX_BYTES * 4);
  const build = (list: ReturnType<typeof presetReadRow>[], rest: string[]) =>
    okResult({
      project: head.project,
      characterPresets: list,
      ...(notFound.length > 0 ? { notFound } : {}),
      appliedWorkflow: head.appliedWorkflow,
      revision: head.revision,
      ...(rest.length > 0
        ? {
            notIncluded: rest,
            note: `결과가 커서 프리셋 ${rest.length}개의 내용은 싣지 않았습니다(notIncluded — 이름만). 그 이름들을 character_names에 넣어 다시 읽으세요.`,
          }
        : {}),
    });
  let rows: ReturnType<typeof presetReadRow>[] = [];
  let notIncluded: string[] = [];
  for (let i = 0; i < picked.length; i++) {
    const next = rows.concat([presetReadRow(picked[i], snap.applied)]);
    // 남은 이름까지 notIncluded 로 실은 답 전체가 상한 안이어야 한다
    if (build(next, picked.slice(i + 1).map((p) => p.name)).bytes > limitFor(next.length)) {
      notIncluded = picked.slice(i).map((p) => p.name);
      break;
    }
    rows = next;
  }
  return build(rows, notIncluded).result;
}

// ── 2. 입력 검증 ──

export interface CharacterPresetItemInput {
  at: number;
  name: string;
  newName?: string;
  copyFrom?: string;
  fields: Partial<Record<AgentCharacterPresetTextField, string>>;
}

export interface CharacterPresetWriteInput {
  revision: string;
  presets: CharacterPresetItemInput[];
  order?: string[];
  apply: string[];
  unapply: string[];
  /** import_global — 프로젝트로 불러올 글로벌 캐릭터 프리셋 id(project_list 의 characterPresets). 이 칸은 혼자 쓴다 */
  globalIds?: string[];
}

/** import_global 의 id 수 상한 */
export const CHARACTER_PRESET_IMPORT_MAX = 20;
/** import_global 의 id 글자 수 상한 */
export const CHARACTER_PRESET_GLOBAL_ID_MAX_LENGTH = 200;
export const CHARACTER_PRESET_IMPORT_ALONE =
  'import_global은 혼자 씁니다 — presets·order·apply·unapply는 빼고, 불러온 뒤 결과의 imported[].name(프로젝트 안 이름)으로 다시 부르세요.';

const ITEM_KEYS = ['name', 'new_name', 'copy_from', ...CHARACTER_PRESET_TEXT_FIELDS];

function nameList(obj: Record<string, unknown>, key: string, max: number): string[] | undefined {
  const v = obj[key];
  if (v === undefined) return undefined;
  if (!Array.isArray(v) || v.length === 0) throw new ActionInputError(`${key}는 이름 1개 이상의 배열이어야 합니다(필요 없으면 빼세요).`);
  if (v.length > max) throw new ActionInputError(`${key}는 한 번에 ${max}개까지입니다.`);
  return v.map((n: unknown, i: number) => {
    if (typeof n !== 'string' || n.length === 0 || n.length > CHARACTER_PRESET_NAME_MAX_LENGTH) {
      throw new ActionInputError(`${key}[${i}]는 1~${CHARACTER_PRESET_NAME_MAX_LENGTH}자의 프리셋 이름이어야 합니다.`);
    }
    return n;
  });
}

export function parseCharacterPresetWrite(args: unknown): CharacterPresetWriteInput {
  const obj = readArgs(args, ['revision', 'presets', 'order', 'apply', 'unapply', 'import_global']);
  const revision = itemString(obj, 'revision', '입력', REVISION_MAX_LENGTH, { required: true, nonEmpty: true }) as string;
  if (obj.import_global !== undefined) {
    const raw = obj.import_global;
    if (!Array.isArray(raw) || raw.length === 0) {
      throw new ActionInputError('import_global은 글로벌 캐릭터 프리셋 id 1개 이상의 배열이어야 합니다(project_list의 characterPresets의 id).');
    }
    if (raw.length > CHARACTER_PRESET_IMPORT_MAX) throw new ActionInputError(`import_global은 한 번에 ${CHARACTER_PRESET_IMPORT_MAX}개까지입니다. 나눠서 부르세요.`);
    const globalIds = raw.map((v: unknown, i: number) => {
      if (typeof v !== 'string' || v.length === 0 || v.length > CHARACTER_PRESET_GLOBAL_ID_MAX_LENGTH) {
        throw new ActionInputError(`import_global[${i}]는 project_list의 characterPresets에 있는 id(1~${CHARACTER_PRESET_GLOBAL_ID_MAX_LENGTH}자)여야 합니다.`);
      }
      return v;
    });
    const dup = globalIds.find((v, i) => globalIds.indexOf(v) !== i);
    if (dup !== undefined) throw new ActionInputError(`import_global에 「${dup}」를 두 번 넣었습니다.`);
    if (obj.presets !== undefined || obj.order !== undefined || obj.apply !== undefined || obj.unapply !== undefined) {
      throw new ActionInputError(CHARACTER_PRESET_IMPORT_ALONE);
    }
    return { revision, presets: [], apply: [], unapply: [], globalIds };
  }
  let presets: CharacterPresetItemInput[] = [];
  if (obj.presets !== undefined) {
    const list = obj.presets;
    if (!Array.isArray(list) || list.length === 0) throw new ActionInputError('presets는 1개 이상의 배열이어야 합니다(필요 없으면 빼세요).');
    if (list.length > CHARACTER_PRESET_ITEMS_MAX) {
      throw new ActionInputError(`presets는 한 번에 ${CHARACTER_PRESET_ITEMS_MAX}개까지입니다. 나눠서 부르세요.`);
    }
    presets = list.map((raw, at): CharacterPresetItemInput => {
      const where = `presets[${at}]`;
      const o = readItemArgs(raw, where, ITEM_KEYS);
      const name = itemString(o, 'name', where, CHARACTER_PRESET_NAME_MAX_LENGTH, { required: true, nonEmpty: true }) as string;
      const newName = itemString(o, 'new_name', where, CHARACTER_PRESET_NAME_MAX_LENGTH, { nonEmpty: true });
      const copyFrom = itemString(o, 'copy_from', where, CHARACTER_PRESET_NAME_MAX_LENGTH, { nonEmpty: true });
      let fields: Partial<Record<AgentCharacterPresetTextField, string>> = {};
      for (const f of CHARACTER_PRESET_TEXT_FIELDS) {
        const v = itemString(o, f, where, fieldMax(f));
        if (v !== undefined) fields = { ...fields, [f]: v };
      }
      return {
        at,
        name,
        ...(newName !== undefined ? { newName } : {}),
        ...(copyFrom !== undefined ? { copyFrom } : {}),
        fields,
      };
    });
  }
  const order = nameList(obj, 'order', CHARACTER_PRESET_ORDER_MAX);
  const apply = nameList(obj, 'apply', CHARACTER_PRESET_APPLY_MAX) ?? [];
  const unapply = nameList(obj, 'unapply', CHARACTER_PRESET_APPLY_MAX) ?? [];
  for (const [key, list] of [['apply', apply], ['unapply', unapply]] as const) {
    const dup = list.find((n, i) => list.indexOf(n) !== i);
    if (dup !== undefined) throw new ActionInputError(`${key}에 「${dup}」를 두 번 넣었습니다.`);
  }
  if (presets.length === 0 && order === undefined && apply.length === 0 && unapply.length === 0) {
    throw new ActionInputError('presets·order·apply·unapply 중 하나 이상을 넣으세요(글로벌 불러오기는 import_global 하나만).');
  }
  return { revision, presets, ...(order !== undefined ? { order } : {}), apply, unapply };
}

// ── 3. 준비(순수 — 사본 위에서 끝까지 돌려 보기) ──

export type CharacterPresetAction = 'created' | 'copied' | 'edited' | 'renamed' | 'unchanged';

export interface CharacterPresetItemView {
  name: string;
  action: CharacterPresetAction;
  /** 이름 변경·복제의 원래 이름 */
  from?: string;
  /** 바뀐 글 칸 */
  changed?: AgentCharacterPresetTextField[];
}

export interface CharacterPresetPlan {
  steps: AgentCharacterPresetStep[];
  views: CharacterPresetItemView[];
  /** order 를 줬고 그것이 순서를 바꾸는가 */
  ordered: boolean;
  /** 끝난 뒤 이름 순서 */
  finalNames: string[];
  applied: string[];
  unapplied: string[];
  notes: string[];
  edits: PromptFieldEdit[];
  /** 되돌리기 이름표에 쓰는 「다룬 프리셋」(순서만이면 빈 목록) */
  touched: string[];
}

export type CharacterPresetPlanResult = { ok: true; plan: CharacterPresetPlan } | { ok: false; problems: WriteProblem[] };

interface SimPreset {
  name: string;
  fields: Record<AgentCharacterPresetTextField, string>;
  /** 원래 목록에 있던 프리셋이면 그 이름(새로 만든 것은 undefined) */
  original?: string;
  /** 바이브 + 레퍼런스 개수(복제본은 원본의 것, 새것은 0) — 적용해도 실리는 항목이 없는지 알릴 때만 쓴다 */
  media: number;
}

const sameList = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x, i) => x === b[i]);
const fieldsOf = (p: CharacterPresetSnapItem): Record<AgentCharacterPresetTextField, string> => ({
  characterPrompt: p.characterPrompt,
  characterUC: p.characterUC,
  backgroundPrompt: p.backgroundPrompt,
  filenamePrefix: p.filenamePrefix,
  filenameSuffix: p.filenameSuffix,
});
const EMPTY_FIELDS: Record<AgentCharacterPresetTextField, string> = {
  characterPrompt: '',
  characterUC: '',
  backgroundPrompt: '',
  filenamePrefix: '',
  filenameSuffix: '',
};

/**
 * 준비 단계의 계산(순수). 스냅숏·입력·사람 충돌 재료만 보고 단계 목록과 결과 모양을 정한다. 문제가 하나라도 있으면 모두 모아 ok false.
 * 개정 번호 대조는 부르는 쪽(prepareCharacterPresetWrite)이 먼저 한다.
 */
export function planCharacterPresetWrite(
  snap: CharacterPresetSnapshot,
  input: CharacterPresetWriteInput,
  block: AgentCharacterPresetBlock,
  /** 글로벌 캐릭터 프리셋(읽을 수 있었을 때만) — copy_from 이 글로벌 이름·id 와 맞으면 사유에 import_global 을 알린다 */
  globals?: readonly { id: string; name: string }[],
): CharacterPresetPlanResult {
  let problems: WriteProblem[] = [];
  const problem = (item: string, reason: string) => {
    problems = problems.concat([{ item, reason }]);
  };
  // 자리 유지 목록(이름 변경은 그 자리, 새것은 끝)과 Map 의 실제 순서(이름 변경 = 지우고 끝에 넣음, 새것 = 끝)
  let list: SimPreset[] = snap.presets.map((p) => ({
    name: p.name,
    fields: fieldsOf(p),
    original: p.name,
    media: p.vibes + p.characterReferences,
  }));
  let natural: string[] = snap.presets.map((p) => p.name);
  let steps: AgentCharacterPresetStep[] = [];
  let views: CharacterPresetItemView[] = [];
  let edits: PromptFieldEdit[] = [];
  let touched: string[] = [];
  let handled: string[] = [];
  /** 적용 중인 이름(이름 변경을 따라감) */
  let applied = snap.applied.slice();
  /** 글(프롬프트 칸)을 고친 적용 중 프리셋의 끝 이름 */
  let editedApplied: string[] = [];
  const touch = (n: string) => {
    if (!touched.includes(n)) touched = touched.concat([n]);
  };

  if (block.managerOpen) problem('캐릭터 프리셋 관리 창', CHARACTER_PRESET_MANAGER_OPEN);
  if (block.cycling) problem('순차 생성', CHARACTER_PRESET_CYCLING);

  for (const it of input.presets) {
    const where = `presets[${it.at}] 「${it.name}」`;
    if (handled.includes(it.name) || (it.newName !== undefined && handled.includes(it.newName))) {
      problem(where, '같은 호출에서 이미 다룬 프리셋(이름)입니다 — 한 항목으로 합치세요.');
      continue;
    }
    handled = handled.concat([it.name].concat(it.newName !== undefined ? [it.newName] : []));
    const given = CHARACTER_PRESET_TEXT_FIELDS.filter((f) => it.fields[f] !== undefined);
    const existing = list.find((x) => x.name === it.name);
    if (existing) {
      if (it.copyFrom !== undefined) {
        problem(where, `이미 있는 이름에는 copy_from을 쓰지 않습니다 — 복제하려면 name에 없는 새 이름을, 편집하려면 copy_from을 빼세요.`);
        continue;
      }
      const renaming = it.newName !== undefined && it.newName !== it.name;
      const changed = given.filter((f) => it.fields[f] !== existing.fields[f]);
      if (renaming) {
        const bad = characterPresetNameProblem(it.newName as string, list, existing);
        if (bad) {
          problem(where, `new_name 「${it.newName}」: ${bad}`);
          continue;
        }
      }
      const finalName = renaming ? (it.newName as string) : it.name;
      if (changed.length === 0 && !renaming) {
        views = views.concat([{ name: it.name, action: 'unchanged' }]);
        continue;
      }
      const nextFields = { ...existing.fields };
      let stepFields: Partial<Record<AgentCharacterPresetTextField, string>> = {};
      for (const f of changed) {
        const after = it.fields[f] as string;
        if (PROMPT_FIELDS.includes(f)) edits = edits.concat([{ field: `${finalName}:${FIELD_LABEL[f]}`, before: existing.fields[f], after }]);
        nextFields[f] = after;
        stepFields = { ...stepFields, [f]: after };
      }
      const updated: SimPreset = { ...existing, name: finalName, fields: nextFields };
      list = list.map((x) => (x === existing ? updated : x));
      if (renaming) {
        natural = natural.filter((n) => n !== it.name).concat([finalName]);
        applied = applied.map((n) => (n === it.name ? finalName : n));
        handled = handled.concat([finalName]);
      }
      if (changed.some((f) => PROMPT_FIELDS.includes(f)) && applied.includes(finalName) && !editedApplied.includes(finalName)) {
        editedApplied = editedApplied.concat([finalName]);
      }
      steps = steps.concat([{ kind: 'edit', name: it.name, ...(renaming ? { newName: finalName } : {}), fields: stepFields }]);
      touch(finalName);
      views = views.concat([
        {
          name: finalName,
          action: renaming ? 'renamed' : 'edited',
          ...(renaming ? { from: it.name } : {}),
          ...(changed.length > 0 ? { changed } : {}),
        },
      ]);
      continue;
    }
    // 없는 이름 = 새로 만들기
    if (it.newName !== undefined) {
      problem(where, '없는 프리셋에는 new_name을 쓰지 않습니다 — 새로 만들 때는 name이 새 이름입니다(이름을 바꾸려면 name에 지금 이름을).');
      continue;
    }
    const bad = characterPresetNameProblem(it.name, list);
    if (bad) {
      problem(where, bad);
      continue;
    }
    let base = EMPTY_FIELDS;
    let media = 0;
    if (it.copyFrom !== undefined) {
      const src = list.find((x) => x.name === it.copyFrom);
      if (!src) {
        const global = globals?.find((g) => g.id === it.copyFrom || g.name === it.copyFrom);
        problem(
          where,
          `copy_from 「${it.copyFrom}」 프리셋이 (그 항목 직전의) 목록에 없습니다. ` +
            (global
              ? `글로벌 캐릭터 프리셋 「${global.name}」(id ${global.id})과 맞습니다 — 글로벌 프리셋은 import_global에 id를 넣어 먼저 프로젝트로 불러오세요.`
              : 'preset_read(characterPresets: true)로 이름을 확인하세요.'),
        );
        continue;
      }
      base = src.fields;
      media = src.media;
    }
    const nextFields = { ...base };
    let stepFields: Partial<Record<AgentCharacterPresetTextField, string>> = {};
    for (const f of given) {
      const after = it.fields[f] as string;
      if (PROMPT_FIELDS.includes(f)) edits = edits.concat([{ field: `${it.name}:${FIELD_LABEL[f]}`, before: base[f], after }]);
      nextFields[f] = after;
      stepFields = { ...stepFields, [f]: after };
    }
    list = list.concat([{ name: it.name, fields: nextFields, media }]);
    natural = natural.concat([it.name]);
    steps = steps.concat([{ kind: 'create', name: it.name, ...(it.copyFrom !== undefined ? { copyFrom: it.copyFrom } : {}), fields: stepFields }]);
    touch(it.name);
    const changed = given.filter((f) => nextFields[f] !== base[f]);
    views = views.concat([
      {
        name: it.name,
        action: it.copyFrom !== undefined ? 'copied' : 'created',
        ...(it.copyFrom !== undefined ? { from: it.copyFrom } : {}),
        ...(changed.length > 0 ? { changed } : {}),
      },
    ]);
  }

  // 순서 — 준 순서(전부의 순열)가 있으면 그것, 없으면 자리 유지 목록. Map 의 실제 순서와 다르면 다시 세우는 단계 하나.
  const kept = list.map((x) => x.name);
  let finalNames = kept;
  let ordered = false;
  if (input.order !== undefined) {
    const bad = characterPresetOrderProblem(input.order, kept);
    if (bad) problem('order', bad);
    else {
      finalNames = input.order.slice();
      ordered = !sameList(finalNames, kept);
    }
  }
  if (!sameList(finalNames, natural)) steps = steps.concat([{ kind: 'order', names: finalNames }]);

  // 적용·해제 — 지금 고른 작업 종류에, 끝 이름 기준
  const overlap = input.apply.filter((n) => input.unapply.includes(n));
  for (const n of overlap) problem(`apply·unapply 「${n}」`, '같은 이름을 apply와 unapply에 함께 넣었습니다 — 하나만 넣으세요.');
  if ((input.apply.length > 0 || input.unapply.length > 0) && !snap.workflow) problem('apply·unapply', CHARACTER_PRESET_NO_WORKFLOW);
  let appliedNow: string[] = [];
  let notes: string[] = [];
  for (const n of input.apply) {
    if (overlap.includes(n)) continue;
    if (!finalNames.includes(n)) {
      problem(`apply 「${n}」`, '그 이름의 캐릭터 프리셋이 (presets·order를 마친 뒤의) 목록에 없습니다.');
      continue;
    }
    appliedNow = appliedNow.concat([n]);
    steps = steps.concat([{ kind: 'apply', name: n }]);
    touch(n);
    const sim = list.find((x) => x.name === n);
    if (sim && sim.media === 0 && !sim.fields.characterPrompt && !sim.fields.characterUC) {
      notes = notes.concat([`「${n}」: ${CHARACTER_PRESET_EMPTY_APPLY_NOTE}.`]);
    }
  }
  let unapplied: string[] = [];
  for (const n of input.unapply) {
    if (overlap.includes(n)) continue;
    if (applied.includes(n)) {
      unapplied = unapplied.concat([n]);
      steps = steps.concat([{ kind: 'unapply', name: n }]);
      touch(n);
    } else if (finalNames.includes(n)) {
      notes = notes.concat([`「${n}」은 적용 중이 아니어서 그대로 둡니다(unapply 바뀐 것 없음).`]);
    } else {
      problem(`unapply 「${n}」`, '그 이름의 캐릭터 프리셋이 없고 적용 중인 항목도 없습니다.');
    }
  }
  for (const n of editedApplied) {
    if (!appliedNow.includes(n) && !unapplied.includes(n)) notes = notes.concat([`「${n}」: ${CHARACTER_PRESET_APPLIED_NOTE}.`]);
  }
  if (problems.length > 0) return { ok: false, problems };
  return {
    ok: true,
    plan: { steps, views, ordered, finalNames, applied: appliedNow, unapplied, notes, edits, touched },
  };
}

interface CharacterPresetWritePlan extends CharacterPresetPlan {
  session: AgentSessionView;
  revision: string;
}

export function prepareCharacterPresetWrite(
  session: AgentSessionView,
  deps: AgentReadDeps,
  input: CharacterPresetWriteInput,
  globals?: readonly { id: string; name: string }[],
): Prepared<CharacterPresetWritePlan> {
  const blockNow = deps.writer?.characterPresetBlockNow;
  if (!blockNow || !deps.writer?.applyCharacterPresetWrite) return { ok: false, result: refusal(NO_WRITER, []) };
  const snap = characterPresetSnapshotOf(session);
  const current = characterPresetRevisionOfSnapshot(session, snap);
  // 새 프리셋을 만들기만 하는 호출은 목록을 읽지 않아도 된다 — 개요의 createRevision. 더하기만 하는지는 계획을 세운 뒤에 본다
  const bad = addOnlyRevisionProblem(input.revision, current, true);
  if (bad) return { ok: false, result: refusal(ALL_OR_NOTHING_HEAD, [{ item: '캐릭터 프리셋 목록', reason: bad }]) };
  const planned = planCharacterPresetWrite(snap, input, blockNow(), globals);
  if (!planned.ok) return { ok: false, result: refusal(ALL_OR_NOTHING_HEAD, planned.problems) };
  if (isCreateRevision(input.revision)) {
    // 표식으로는 새로 만들기와 그 새 프리셋의 적용만 — 있던 프리셋의 편집·이름 바꾸기·순서·해제는 읽은 번호가 있어야 한다
    const made = planned.plan.steps.filter((s) => s.kind === 'create').map((s) => s.name);
    const other = planned.plan.steps.find((s) => !(s.kind === 'create' || (s.kind === 'apply' && made.includes(s.name))));
    if (other || planned.plan.views.some((v) => v.action === 'unchanged')) {
      const reason =
        other && (other.kind === 'edit' || other.kind === 'apply' || other.kind === 'unapply')
          ? `「${other.name}」은 이미 있는 프리셋입니다. ${CREATE_REVISION_NOT_ADD_ONLY}`
          : CREATE_REVISION_NOT_ADD_ONLY;
      return { ok: false, result: refusal(ALL_OR_NOTHING_HEAD, [{ item: '캐릭터 프리셋 목록', reason }]) };
    }
  }
  return {
    ok: true,
    plan: { ...planned.plan, session, revision: current },
    edits: planned.plan.edits,
    // 바뀔 내용은 지금 번호와 입력으로 정해진다
    fingerprint: current,
  };
}

// ── 4. 실행·결과 ──

function labelOf(deps: AgentReadDeps, plan: CharacterPresetWritePlan): string {
  return deps.writer?.undoLabels.characterPresetWrite?.(plan.touched) ?? '';
}

const FAILED_HEAD = '캐릭터 프리셋을 편집하지 못해 아무것도 바꾸지 않았습니다(시작 전 상태로 되돌림).';

function runOutcomeText(o: { reason: string; detail?: string }): string {
  switch (o.reason) {
    case 'not-current':
      return '대상 프로젝트가 지금 창의 프로젝트가 아닙니다 — 다시 읽고 시도하세요.';
    case 'no-workflow':
      return CHARACTER_PRESET_NO_WORKFLOW;
    case 'shrank':
      return '실행 중 있던 캐릭터 프리셋이 사라져 통째로 되돌렸습니다(이 도구는 프리셋을 지우지 않습니다). SDStudio의 문제이니 사용자에게 알려 주세요.';
    default:
      return `실행 중 오류: ${o.detail ?? '알 수 없음'}`;
  }
}

function previewCharacterPresetWrite(plan: CharacterPresetWritePlan, style: PromptStyleCheckResult): AgentToolResult {
  return sizedPreview({
    ok: true,
    preview: true,
    note: PREVIEW_NOTE,
    project: plan.session.name,
    presets: plan.views,
    ordered: plan.ordered,
    characterPresetNames: plan.finalNames,
    applied: plan.applied,
    unapplied: plan.unapplied,
    revision: plan.revision,
    styleCheck: styleReport(style, 'preview'),
    ...(plan.notes.length > 0 ? { notes: plan.notes } : {}),
  });
}

function reportCharacterPresetWrite(
  deps: AgentReadDeps,
  plan: CharacterPresetWritePlan,
  style: PromptStyleCheckResult,
  changed: boolean,
  extra: { savedNow: boolean },
): AgentToolResult {
  const base = {
    ok: true,
    project: plan.session.name,
    ordered: plan.ordered,
    applied: plan.applied,
    unapplied: plan.unapplied,
    revision: characterPresetRevisionOf(plan.session),
    undo:
      changed && deps.writer
        ? { label: labelOf(deps, plan) }
        : { label: null, note: '바뀐 값이 없어 되돌리기 기록도 없습니다.' },
    styleCheck: styleReport(style),
    ...(plan.notes.length > 0 ? { notes: plan.notes } : {}),
    ...(extra.savedNow ? { savedNow: true } : {}),
  };
  return leanResult({ ...base, presets: plan.views }, () => ({
    ...base,
    presets: plan.views.map(({ name, action }) => ({ name, action })),
  }));
}

function steps(ctx: ActionContext<AgentReadDeps>, input: CharacterPresetWriteInput, globals?: readonly { id: string; name: string }[]) {
  const session = requireWriteSession(ctx.deps);
  // 실행기가 돌려준 「실제로 바뀌었는가」(결과의 되돌리기 칸) — 이 호출 하나 안에서만
  let changedNow = false;
  return {
    session,
    prepare: () => prepareCharacterPresetWrite(session, ctx.deps, input, globals),
    preview: previewCharacterPresetWrite,
    apply: (plan: CharacterPresetWritePlan) => {
      const writer = ctx.deps.writer;
      if (!writer?.applyCharacterPresetWrite) throw new Error(NO_WRITER);
      const out = writer.applyCharacterPresetWrite(plan.session, plan.steps, labelOf(ctx.deps, plan));
      // 실패면 앱 쪽이 이미 통째로 되돌렸다 — 던져서 기록·알림 없이 실패로 답한다(executeWrite 는 apply 가 던지면 기록하지 않음)
      if (!out.ok) throw new Error(`${FAILED_HEAD} ${runOutcomeText(out)}`);
      changedNow = out.changed;
    },
    report: (plan: CharacterPresetWritePlan, style: PromptStyleCheckResult, extra: { savedNow: boolean }) =>
      reportCharacterPresetWrite(ctx.deps, plan, style, changedNow, extra),
    hasChanges: (plan: CharacterPresetWritePlan) => plan.steps.length > 0,
    // 적용·해제는 공용 설정을 고친다 — 사람이 사전 세팅·공용 설정 칸에서 입력 중이면 거부(preset_edit 와 같은 판정)
    targets: (plan: CharacterPresetWritePlan) => ({
      scenes: [] as AgentSceneRef[],
      workflow: plan.applied.length > 0 || plan.unapplied.length > 0 || input.apply.length > 0 || input.unapply.length > 0,
    }),
    activity: (plan: CharacterPresetWritePlan) => ({
      tool: 'character_preset_write' as const,
      label: labelOf(ctx.deps, plan),
      changedCount: Math.max(plan.touched.length, plan.ordered ? 1 : 0),
      targets: plan.touched,
    }),
  };
}

// ── 4b. 글로벌 불러오기(import_global — 기다림이 끼는 길, 혼자만) ──
//
// 화면 「프로젝트로 복사」(CharacterPresetEditor.handleLoadGlobal)와 같은 길: 실행기 instantiateGlobalCharacterPresets(앱 쪽
// instantiateGlobalCharacterPresetsRecorded + instantiateIntoSession — 되돌리기 1항목). 뜻은 서비스 그대로(겹치면 「X (글로벌)」, 같은 글로벌
// 사본이 그대로면 unchanged·바뀌었으면 updated·없으면 added, 바이브·레퍼런스·대표 이미지 복사 — 되돌려도 복사한 파일은 남음).
// 글로벌 목록은 executeAsyncWrite 앞에서 읽어 둔다(안 읽혔으면 load). 준비 단계는 개정 번호·사람 충돌(관리 창·순차 생성)·모르는 id 를 본다.
// 첫 복사는 확인이 끝난 동기 흐름에서 시작되고, 둘째부터는 시작 전에 같은 판정(지금 창의 프로젝트·관리 창·순차 생성)을 다시 본다 — 문제면
// 그 항목부터 실패로 답한다(앞 항목은 이미 들어감 — 결과에 항목별로).

export type CharacterPresetImportStatus = 'added' | 'updated' | 'unchanged';

interface ImportItemPlan {
  id: string;
  globalName: string;
  status: CharacterPresetImportStatus;
  /** 이미 있는 사본(updated·unchanged)의 지금 이름 */
  name?: string;
}

interface ImportPlan {
  session: AgentSessionView;
  revision: string;
  items: ImportItemPlan[];
}

type GlobalsLoad =
  | { ok: true; list: readonly { id: string; name: string; updatedAt: number }[] }
  | { ok: false; result: AgentToolResult };

export const CHARACTER_PRESET_GLOBALS_UNREADABLE =
  '글로벌 캐릭터 프리셋 목록을 읽지 못해 불러오지 않았습니다(읽기 실패 — 사용자에게 알려 주세요).';

async function loadGlobals(deps: AgentReadDeps): Promise<GlobalsLoad> {
  const read = deps.writer?.characterPresetGlobals;
  if (!read || !deps.writer?.instantiateGlobalCharacterPresets) return { ok: false, result: refusal(NO_WRITER, []) };
  try {
    const r = await read();
    if (!r.loaded) return { ok: false, result: refusal(ALL_OR_NOTHING_HEAD, [{ item: 'import_global', reason: CHARACTER_PRESET_GLOBALS_UNREADABLE }]) };
    return { ok: true, list: r.list };
  } catch (e) {
    const d = e instanceof Error && e.message ? `(${e.message})` : '';
    return { ok: false, result: refusal(ALL_OR_NOTHING_HEAD, [{ item: 'import_global', reason: `${CHARACTER_PRESET_GLOBALS_UNREADABLE}${d}` }]) };
  }
}

export function prepareCharacterPresetImport(
  session: AgentSessionView,
  deps: AgentReadDeps,
  input: CharacterPresetWriteInput,
  globals: readonly { id: string; name: string; updatedAt: number }[],
): Prepared<ImportPlan> {
  const blockNow = deps.writer?.characterPresetBlockNow;
  if (!blockNow || !deps.writer?.instantiateGlobalCharacterPresets) return { ok: false, result: refusal(NO_WRITER, []) };
  const snap = characterPresetSnapshotOf(session);
  const current = characterPresetRevisionOfSnapshot(session, snap);
  // 글로벌에서 복사해 오기는 더하기만 한다 — 개요의 createRevision 도 받는다
  const bad = addOnlyRevisionProblem(input.revision, current, true);
  if (bad) return { ok: false, result: refusal(ALL_OR_NOTHING_HEAD, [{ item: '캐릭터 프리셋 목록', reason: bad }]) };
  const block = blockNow();
  let problems: WriteProblem[] = [];
  if (block.managerOpen) problems = problems.concat([{ item: '캐릭터 프리셋 관리 창', reason: CHARACTER_PRESET_MANAGER_OPEN }]);
  if (block.cycling) problems = problems.concat([{ item: '순차 생성', reason: CHARACTER_PRESET_CYCLING }]);
  const ids = input.globalIds ?? [];
  const unknown = ids.filter((id) => !globals.some((g) => g.id === id));
  if (unknown.length > 0) {
    problems = problems.concat([
      {
        item: 'import_global',
        reason: `모르는 글로벌 캐릭터 프리셋 id ${unknown.map((x) => `「${x}」`).join(', ')} — 아래 globalCharacterPresets의 id를 그대로 넣으세요`,
      },
    ]);
  }
  if (problems.length > 0) {
    return {
      ok: false,
      result: refusal(
        ALL_OR_NOTHING_HEAD,
        problems,
        unknown.length > 0 ? { unknownGlobalIds: unknown, globalCharacterPresets: globals.map((g) => ({ id: g.id, name: g.name })) } : {},
      ),
    };
  }
  const local = session.characterPresets ? Array.from(session.characterPresets.values()) : [];
  // 서비스 instantiateIntoSession 과 같은 판정(fromGlobalId 링크 사본 — 글로벌의 updatedAt 과 fromGlobalRev 가 같으면 그대로)
  const items = ids.map((id): ImportItemPlan => {
    const g = globals.find((x) => x.id === id)!;
    const existing = local.find((p) => p?.fromGlobalId === id);
    if (!existing) return { id, globalName: g.name, status: 'added' };
    return { id, globalName: g.name, status: existing.fromGlobalRev === g.updatedAt ? 'unchanged' : 'updated', name: existing.name };
  });
  return { ok: true, plan: { session, revision: current, items }, edits: [], fingerprint: JSON.stringify([current, items]) };
}

const importChanges = (plan: ImportPlan) => plan.items.some((it) => it.status !== 'unchanged');

function globalCopySteps(ctx: ActionContext<AgentReadDeps>, input: CharacterPresetWriteInput, globals: GlobalsLoad & { ok: true }) {
  const session = requireWriteSession(ctx.deps);
  const deps = ctx.deps;
  const fromGlobalLabel = (names: readonly string[]) => deps.writer?.undoLabels.characterPresetFromGlobal?.(names) ?? '';
  const okNames = (o: AgentGlobalImportOutcome) => o.items.flatMap((it) => (it.ok ? [it.name] : []));
  /** 둘째 복사부터 시작 전에 보는 같은 판정(동기) — 문제면 사유 */
  const recheck = (plan: ImportPlan) => (): string | null => {
    if (deps.getSession() !== plan.session) return REVISION_OTHER_PROJECT;
    const b = deps.writer?.characterPresetBlockNow?.();
    if (!b) return NO_WRITER;
    if (b.managerOpen) return CHARACTER_PRESET_MANAGER_OPEN;
    if (b.cycling) return CHARACTER_PRESET_CYCLING;
    return null;
  };
  const report = (plan: ImportPlan, outcome: AgentGlobalImportOutcome | null, savedNow: boolean) => {
    const imported = outcome
      ? outcome.items.flatMap((it) => (it.ok ? [{ id: it.id, name: it.name, status: it.status }] : []))
      : plan.items.map((it) => ({ id: it.id, name: it.name ?? it.globalName, status: it.status }));
    const failed = outcome ? outcome.items.flatMap((it) => (it.ok ? [] : [{ id: it.id, reason: it.reason }])) : [];
    const changed = !!outcome?.changed;
    if (imported.length === 0 && failed.length > 0) {
      return refusal(
        '글로벌 캐릭터 프리셋을 하나도 불러오지 못했습니다(프리셋 목록은 그대로입니다).',
        failed.map((f) => ({ item: `import_global 「${f.id}」`, reason: f.reason })),
        { project: plan.session.name, revision: characterPresetRevisionOf(plan.session) },
      );
    }
    return sizedResult(
      {
        ok: true,
        project: plan.session.name,
        imported,
        ...(failed.length > 0 ? { failed, note: '일부를 불러오지 못했습니다 — 앞의 항목은 이미 들어갔습니다(failed의 사유를 보고 다시 부르세요).' } : {}),
        revision: characterPresetRevisionOf(plan.session),
        undo: changed
          ? { label: fromGlobalLabel(outcome ? okNames(outcome) : []), note: '복사한 이미지 파일은 되돌려도 남습니다.' }
          : { label: null, note: '바뀐 값이 없어 되돌리기 기록도 없습니다.' },
        ...(savedNow ? { savedNow: true } : {}),
      },
      () => ({ ok: true, project: plan.session.name, imported: imported.map(({ name, status }) => ({ name, status })), failedCount: failed.length }),
    );
  };
  return {
    session,
    prepare: () => prepareCharacterPresetImport(session, deps, input, globals.list),
    preview: (plan: ImportPlan) =>
      sizedPreview({
        ok: true,
        preview: true,
        note: `${PREVIEW_NOTE} added의 이름은 겹치면 「이름 (글로벌)」처럼 바뀝니다.`,
        project: plan.session.name,
        imported: plan.items.map((it) => ({ id: it.id, name: it.name ?? it.globalName, status: it.status })),
        revision: plan.revision,
      }),
    hasChanges: importChanges,
    // 씬·공용 설정을 건드리지 않는다(프로젝트 캐릭터 프리셋 목록만) — 대상 없음
    targets: () => ({ scenes: [] as AgentSceneRef[], workflow: false }),
    // 첫 await 전에 실행기 호출(그 안의 첫 복사)이 시작된다(executeAsyncWrite 규칙 1)
    applyAsync: (plan: ImportPlan) => {
      const run = deps.writer?.instantiateGlobalCharacterPresets;
      if (!run) return Promise.reject(new Error(NO_WRITER));
      return run(plan.session, plan.items.map((it) => it.id), recheck(plan));
    },
    report: (plan: ImportPlan, _style: PromptStyleCheckResult, extra: { savedNow: boolean; outcome: AgentGlobalImportOutcome | null }) =>
      report(plan, extra.outcome, extra.savedNow),
    reportFailure: (plan: ImportPlan, error: unknown) =>
      refusal(
        `글로벌 캐릭터 프리셋을 불러오지 못했습니다: ${error instanceof Error && error.message ? error.message : String(error)} ${PARTIAL_CHANGE_NOTE}`,
        [],
        { project: plan.session.name },
      ),
    mayHaveChangedOnFailure: () => true,
    activity: (plan: ImportPlan, outcome: AgentGlobalImportOutcome) => {
      const names = okNames(outcome);
      return { tool: 'character_preset_write' as const, label: fromGlobalLabel(names), changedCount: names.length, targets: names };
    },
  };
}

async function runCharacterPresetWrite(
  input: CharacterPresetWriteInput,
  ctx: ActionContext<AgentReadDeps>,
  previewOnly: boolean,
): Promise<AgentToolResult> {
  if (input.globalIds !== undefined) {
    const globals = await loadGlobals(ctx.deps);
    if (!globals.ok) return globals.result;
    return executeAsyncWrite(ctx, globalCopySteps(ctx, input, globals), previewOnly);
  }
  // copy_from 이 프로젝트에 없을 때 글로벌과 맞는지 알리려고 목록을 읽어 둔다(읽을 수 있을 때만 — 못 읽으면 지금 사유 그대로)
  let globals: readonly { id: string; name: string }[] | undefined;
  const read = ctx.deps.writer?.characterPresetGlobals;
  if (read && input.presets.some((it) => it.copyFrom !== undefined)) {
    try {
      const r = await read();
      if (r.loaded) globals = r.list;
    } catch {
      globals = undefined;
    }
  }
  return executeWrite(ctx, steps(ctx, input, globals), previewOnly);
}

// ── 5. 행동 정의 ──

// 속성 설명 = 그 칸 하나에만 해당하는 내용(상한 100자), 본문 = 칸을 가로지르는 규칙(처리 순서·이름 기준).
// 레거시 화면(이지 모드)의 이름은 설명에 꺼내지 않는다 — 에이전트가 알아야 할 것은 「이 칸은 apply 에 실리지 않는다」는 결과뿐.
const withDescription = <T extends object>(prop: T, description?: string) =>
  description !== undefined ? { ...prop, description } : prop;
const NAME_PROP = (description?: string) =>
  withDescription({ type: 'string', minLength: 1, maxLength: CHARACTER_PRESET_NAME_MAX_LENGTH }, description);
const NAMES_PROP = (max: number, description?: string) =>
  withDescription({ type: 'array', minItems: 1, maxItems: max, items: NAME_PROP() }, description);
const TEXT_PROP = (max: number, description?: string) => withDescription({ type: 'string', maxLength: max }, description);

export const CHARACTER_PRESET_WRITE_DESCRIPTION =
  '이 프로젝트의 캐릭터 프리셋 만들기·편집. revision과 지금 목록 = preset_read의 characterPresets: true. presets에 없는 프리셋은 그대로 둠. 처리 순서: presets(적힌 차례) → order → apply → unapply. order·apply·unapply에는 presets를 마친 뒤의 이름(new_name을 줬으면 새 이름)을 쓸 것. 적용 중인 프리셋을 편집했으면 apply에 다시 넣어야 반영됨. import_global = 글로벌 프리셋을 이 프로젝트에 복사. 레퍼런스·바이브·대표 이미지는 image_attach, 삭제는 delete.';

export const CHARACTER_PRESET_WRITE_DEF: ActionDef<CharacterPresetWriteInput, AgentToolResult, AgentReadDeps> = {
  name: 'character_preset_write',
  title: '캐릭터 프리셋 쓰기',
  description: CHARACTER_PRESET_WRITE_DESCRIPTION,
  kind: 'edit',
  inputSchema: {
    type: 'object',
    properties: {
      revision: {
        type: 'string',
        minLength: 1,
        maxLength: REVISION_MAX_LENGTH,
        description: '새 프리셋 만들기(와 그 적용)·import_global만 하는 호출은 project_overview의 createRevision도 됨.',
      },
      presets: {
        type: 'array',
        minItems: 1,
        maxItems: CHARACTER_PRESET_ITEMS_MAX,
        items: {
          type: 'object',
          properties: {
            name: NAME_PROP('있는 이름 = 적은 칸만 고침, 없는 이름 = 그 이름으로 새로 만듦.'),
            new_name: NAME_PROP('있는 프리셋의 이름 변경(목록의 자리는 그대로).'),
            copy_from: NAME_PROP('새로 만들 때만. 그 프리셋을 복제(바이브·레퍼런스·대표 이미지 포함)한 뒤 적은 칸으로 덮음.'),
            characterPrompt: TEXT_PROP(WRITE_TEXT_MAX_LENGTH),
            characterUC: TEXT_PROP(WRITE_TEXT_MAX_LENGTH),
            backgroundPrompt: TEXT_PROP(WRITE_TEXT_MAX_LENGTH, '배경 프롬프트. 보관만 되고 apply에는 실리지 않음.'),
            filenamePrefix: TEXT_PROP(
              CHARACTER_PRESET_AFFIX_MAX_LENGTH,
              '내보내는 이미지 파일 이름 앞에 붙는 글. 구분자는 앱이 넣으니 끝에 _를 붙이지 않음(마지막으로 적용한 프리셋의 것이 쓰임).',
            ),
            filenameSuffix: TEXT_PROP(
              CHARACTER_PRESET_AFFIX_MAX_LENGTH,
              '내보내는 이미지 파일 이름 뒤에 붙는 글. 구분자는 앱이 넣으니 앞에 _를 붙이지 않음(마지막으로 적용한 프리셋의 것이 쓰임).',
            ),
          },
          required: ['name'],
          additionalProperties: false,
        },
      },
      order: NAMES_PROP(CHARACTER_PRESET_ORDER_MAX, '프리셋 이름 전부를 새 순서로.'),
      apply: NAMES_PROP(
        CHARACTER_PRESET_APPLY_MAX,
        '지금 선택한 작업 종류에 적용(캐릭터 프롬프트·UC와 그 프리셋의 바이브·레퍼런스가 실림).',
      ),
      unapply: NAMES_PROP(CHARACTER_PRESET_APPLY_MAX, '그 프리셋으로 적용된 항목만 뺌.'),
      import_global: {
        type: 'array',
        minItems: 1,
        maxItems: CHARACTER_PRESET_IMPORT_MAX,
        items: { type: 'string', minLength: 1, maxLength: CHARACTER_PRESET_GLOBAL_ID_MAX_LENGTH },
        description: 'project_list의 characterPresets id(혼자만).',
      },
    },
    required: ['revision'],
    additionalProperties: false,
  },
  parse: parseCharacterPresetWrite,
  humanConfirm: false,
  recovery: 'undo',
  // 씬을 건드리지 않는다 — 대상 씬 없음
  targetScenes: (): readonly AgentSceneRef[] => [],
  available: (ctx) =>
    ctx.deps.writer?.applyCharacterPresetWrite && ctx.deps.writer.characterPresetBlockNow ? true : NO_WRITER,
  describe: (input) => {
    const parts = [
      ...(input.globalIds ? [`글로벌 불러오기 ${input.globalIds.length}개`] : []),
      ...(input.presets.length > 0 ? [`프리셋 ${input.presets.length}개`] : []),
      ...(input.order ? ['순서'] : []),
      ...(input.apply.length > 0 ? [`적용 ${input.apply.length}개`] : []),
      ...(input.unapply.length > 0 ? [`해제 ${input.unapply.length}개`] : []),
    ];
    return `캐릭터 프리셋 쓰기(${parts.join('·')})`;
  },
  run: (input, ctx) => runCharacterPresetWrite(input, ctx, false),
  preview: (input, ctx) => runCharacterPresetWrite(input, ctx, true),
};
