// AI 에이전트 — image_attach(이미지 붙이기). 순수 TypeScript — 파일 읽기·저장·대입은 실행기(deps.writer)로만, 실제 호출은 폴더 밖
// models/agentImageAttachApp.ts.
//
// · 사용자 결정(2026-12-05): 바깥 파일 불러오기를 **이미지 파일에 한해** 연다(실제로 이미지로 열리는 파일만, 복사만, 원본 불변, 크기 상한).
//   방식 = PC 의 절대 경로 인자. 자리 = 캐릭터 프리셋의 대표 이미지·레퍼런스, 공용 설정(지금 고른 작업 종류의 presetShareds)의 레퍼런스.
//   바이브·변형 씬 원본/마스크·글로벌 프리셋은 범위 밖. 삭제는 없다(레퍼런스는 더하기만, 대표 이미지는 바꾸기만 — 옛 파일은 디스크에
//   남고 되돌리기로 돌아옴). 그래서 정의에 바깥 파일 가져오기 예외(external-import)를 달지 않는다(달면 관문이 닫음).
// · 실행 순서(전부 아니면 전무, 한 호출 = 되돌리기 1항목 — executeAsyncWrite):
//     1 준비(동기 — 파일을 읽기 전에 거를 것 전부): 개정 번호 / 대상 프리셋 / 사람 충돌(순차 생성 중이면 전부 거부, 프리셋 대상은 캐릭터
//       프리셋 관리 창도) / 공용 설정 대상이면 지금 창의 프로젝트·고른 작업 종류에 공용 레퍼런스 칸(칸 정의에서 판정)·모델이 레퍼런스를
//       받음(화면의 레퍼런스 버튼 잠금과 같은 판정 — 프리셋 안 레퍼런스는 화면이 잠그지 않으므로 모델로 막지 않는다).
//     2 읽기·검사(기다림): 대표 이미지 → 레퍼런스 순서로 전부. 하나라도 실패하면 아무것도 저장하지 않고 칸별 사유.
//     3 동기 재확인(1 전부 + 같은 프로젝트·미러·바쁨) — 틀은 기다린 뒤 재확인을 해 주지 않으므로 여기서(scene_rename 의 자리).
//     4 저장(기다림, 사람 화면과 같은 저장 함수) → 5 동기 재확인 한 번 더(실패면 대입 없음 — 저장한 파일은 남음) → 6 대입(동기, 기록 하나).
// · 계획 모드는 1 만(파일을 읽지 않는다).
// · edit_references(2026-12-05 빈 곳 메우기 1차): 같은 대상 목록의 이미 붙은 레퍼런스의 종류·세기·켬끔 고치기(빼기·path·fidelity·같은 옷
//   직접 지정·변형 씬 프리셋은 범위 밖). index = 읽기의 번호(더하기 전 목록 — 공용 설정 = sanitizeForAgent 의 items, 캐릭터 프리셋 =
//   preset_detail(characterPresets) 의 references). 판정은 준비 단계(referenceEditProblems — 화면과 같이: 공용 설정의 fromPreset 항목은 켬끔
//   잠금, 의상은 받는 모델이거나 이미 의상일 때만, 세기는 모델 상한까지). 지금 값과 같은 칸은 빼고(referenceEditChanges) 바뀐 것이 없으면
//   실행기를 부르지 않는다(기록 없음). 파일 없이 고치기만 하는 호출도 같은 흐름(읽기·저장 단계가 비어 있음) — 붙이기와 같이 오면 한 기록.
// · 배열·Map 변경 메서드를 쓰지 않는다(소스 검사).

import { ActionInputError, readArgs } from './agentActions';
import type { ActionContext, ActionDef, AgentSceneRef } from './agentActions';
import type { AgentToolResult } from './agentEndpoint';
import { okResult, referenceViewsOf } from './agentReadShared';
import type { AgentReferenceView } from './agentReadShared';
import {
  CHARACTER_PRESET_CYCLING,
  CHARACTER_PRESET_MANAGER_OPEN,
  CHARACTER_PRESET_NAME_MAX_LENGTH,
  characterPresetRevisionOf,
  characterPresetRevisionOfSnapshot,
  characterPresetSnapshotOf,
} from './agentCharacterPresetWrite';
import { presetRevisionOfTarget, resolvePresetTarget } from './agentPromptTools';
import { WRITE_REASON_BUSY, WRITE_REASON_MIRROR } from './agentGate';
import {
  AGENT_REFERENCE_TYPES,
  ALL_OR_NOTHING_HEAD,
  executeAsyncWrite,
  humanConflictReason,
  itemString,
  NO_WRITER,
  PREVIEW_NOTE,
  refusal,
  requireWriteSession,
  REVISION_CHANGED,
  REVISION_MAX_LENGTH,
  REVISION_OTHER_PROJECT,
  revisionProblem,
  sizedPreview,
  UNDO_HINT,
} from './agentWriteShared';
import type {
  AgentImageAttachAssign,
  AgentImageAttachRunOutcome,
  AgentImageReadOutcome,
  AgentReferenceEdit,
  AgentReferenceModel,
  AgentReferenceType,
  AgentWriteOps,
  AsyncWriteOutcome,
  Prepared,
  WriteProblem,
} from './agentWriteShared';
import type { AgentReadDeps, AgentSessionView } from './agentReadTools';

// ── 상한 ──

/** 파일 하나의 크기 상한(바이트) — main 의 read-external-image 천장과 같은 값 */
export const IMAGE_ATTACH_MAX_BYTES = 20 * 1024 * 1024;
/** add_references 한 호출의 장 수 상한 */
export const IMAGE_ATTACH_REFERENCES_MAX = 8;
/** 경로 글자 수 상한 */
export const IMAGE_ATTACH_PATH_MAX_LENGTH = 1000;
/** edit_references 한 호출의 항목 수 상한 */
export const IMAGE_ATTACH_EDITS_MAX = 50;

// ── 문구 ──

export const IMAGE_ATTACH_CYCLING_SHARED =
  'SDStudio 에서 캐릭터 프리셋 순차 생성이 도는 중이라(일시정지 포함) 공용 설정에 붙이지 않았습니다(도는 동안 공용 설정의 캐릭터 항목을 바꿔 끼우고, 끝날 때 시작 전으로 되돌립니다). 순차 생성이 끝난 뒤 다시 읽고 시도하세요.';
export const IMAGE_ATTACH_NO_WORKFLOW =
  '지금 고른 작업 종류가 없어 공용 설정에 붙이지 않았습니다 — SDStudio 에서 사전 세팅 편집기를 한 번 열면 작업 종류가 정해집니다.';
export const IMAGE_ATTACH_PREVIEW_NOTE = '파일은 아직 읽지 않았습니다(형식·크기 검사는 실제 실행 때).';
export const IMAGE_ATTACH_APPLIED_NOTE =
  '적용 중인 프리셋입니다 — 적용분에는 반영되지 않습니다. character_preset_write 의 apply 에 넣어 다시 부르세요';
export const IMAGE_ATTACH_ANLAS_NOTE = '레퍼런스는 생성할 때 장마다 추가 Anlas 가 듭니다.';
export const IMAGE_ATTACH_FILES_LEFT =
  '이미 저장한 이미지 파일은 프로젝트 폴더에 남습니다(어디에도 쓰이지 않음 — 사람이 화면에서 이미지를 고른 뒤 취소한 때와 같음).';
export const IMAGE_ATTACH_UNDO_NOTE =
  'SDStudio 의 되돌리기 한 번으로 이 호출이 붙인 것 전부가 원래대로 돌아갑니다(저장한 이미지 파일은 프로젝트 폴더에 남습니다 — 사람이 화면에서 넣은 뒤 되돌린 때와 같음).';

export const READ_FAILED_HEAD = '읽지 못한 이미지가 있어 아무것도 저장하거나 바꾸지 않았습니다(전부 아니면 전무). 칸별 사유:';
export const RECHECK_BEFORE_STORE_HEAD = '파일을 읽는 사이 대상이 바뀌어 아무것도 저장하거나 바꾸지 않았습니다. 다시 읽고 시도하세요:';
export const STORE_FAILED_HEAD = '이미지를 프로젝트에 저장하지 못해 아무것도 바꾸지 않았습니다.';
export const RECHECK_AFTER_STORE_HEAD = '이미지를 저장하는 사이 대상이 바뀌어 붙이지 않았습니다(프로젝트 값은 그대로). 다시 읽고 시도하세요:';
export const ASSIGN_FAILED_HEAD = '붙이지 못해 아무것도 바꾸지 않았습니다(시작 전 상태로 되돌림).';

const MB = (n: number) => `${(n / (1024 * 1024)).toFixed(1)}MB`;

/** 읽기 실패 사유 → 문구 */
export function imageReadReasonText(out: Extract<AgentImageReadOutcome, { ok: false }>): string {
  switch (out.reason) {
    case 'not-absolute':
      return 'PC 의 절대 경로가 아닙니다(예: C:\\Users\\이름\\Pictures\\a.png).';
    case 'network':
      return '네트워크 경로(\\\\ 또는 // 로 시작)는 읽지 않습니다 — PC 안의 파일 경로를 주세요.';
    case 'extension':
      return '확장자가 png·jpg·jpeg·webp 가 아닙니다.';
    case 'missing':
      return '그 경로에 파일이 없습니다.';
    case 'not-file':
      return '보통 파일이 아닙니다(폴더 등).';
    case 'too-large':
      return `파일이 ${typeof out.bytes === 'number' ? MB(out.bytes) : '너무 커서'} 상한(${MB(IMAGE_ATTACH_MAX_BYTES)})을 넘습니다.`;
    case 'read-failed':
      return '파일을 읽지 못했습니다(권한·다른 프로그램의 잠금 등).';
    case 'unsupported':
      return '이 기기에서는 바깥 파일을 읽을 수 없습니다(PC 전용).';
    case 'not-image':
      return '내용이 PNG·JPEG·WebP 이미지가 아닙니다(확장자만 이미지).';
    case 'decode-failed':
      return '이미지로 열리지 않습니다(깨진 파일일 수 있음).';
    case 'empty-size':
      return '가로 또는 세로가 0 인 이미지입니다.';
    default:
      return '파일을 읽지 못했습니다.';
  }
}

/** 모델이 레퍼런스를 받지 않을 때의 사유(공용 설정 대상만) */
export function imageAttachModelReason(model: AgentReferenceModel, label: string | undefined): string {
  const name = label ?? model.version;
  const why =
    model.blockReason === 'v5-medium'
      ? `지금 생성 모델(${name})은 캐릭터 레퍼런스를 받지 않습니다(정밀 레퍼런스는 V5 Full(High)·Curated 에서만)`
      : `지금 생성 모델(${name}, V4 계열)은 캐릭터 레퍼런스를 받지 않습니다`;
  return `${why} — SDStudio 화면에서도 이 모델에서는 공용 설정의 레퍼런스 버튼이 잠겨 있어 붙이지 않았습니다. 캐릭터 프리셋에 붙이는 것(character_preset)은 모델과 무관합니다.`;
}

export const IMAGE_ATTACH_OPTIONS_NO_MODEL =
  '생성 모델을 확인하지 못해 종류·세기를 정할 수 없습니다 — referenceType·strength 를 빼면 SDStudio 의 기본값으로 붙습니다.';
export const IMAGE_ATTACH_EDIT_NO_MODEL =
  '생성 모델을 확인하지 못해 종류·세기를 고칠 수 없습니다 — enabled 만 고치거나, 사용자에게 알린 뒤 다시 시도하세요.';
export const IMAGE_ATTACH_ENABLE_NOTE = '켜진 레퍼런스는 생성 이미지 한 장마다 Anlas 를 더 씁니다.';
export const IMAGE_ATTACH_NO_CHANGE = 'edit_references 의 값이 모두 지금 값과 같아 바뀐 것이 없습니다(되돌리기 기록 없음).';

const costumeReason = (name: string) =>
  `지금 생성 모델(${name})은 의상(costume) 레퍼런스를 받지 않습니다 — SDStudio 화면에서도 이 모델에서는 종류에 「의상」이 없습니다. 다른 종류를 쓰세요.`;
const strengthReason = (value: number, name: string, max: number) => `${value} 는 지금 생성 모델(${name})의 세기 상한 ${max} 를 넘습니다.`;

/**
 * 항목이 준 종류·세기가 지금 모델에서 되는가(화면과 같은 판정 — 「의상」은 의상 레퍼런스를 받는 모델의 선택지에만 있고, 세기 슬라이더의
 * 상한은 모델마다 다르다). 주지 않은 항목은 보지 않는다(기본값은 그 계열의 값으로 이미 정리돼 있다).
 */
export function referenceOptionProblems(
  refs: readonly ImageAttachReference[],
  model: AgentReferenceModel | undefined,
  label: string | undefined,
): WriteProblem[] {
  const given = refs.some((r) => r.referenceType !== undefined || r.strength !== undefined);
  if (!given) return [];
  if (!model) return [{ item: '모델', reason: IMAGE_ATTACH_OPTIONS_NO_MODEL }];
  const name = label ?? model.version;
  return refs.flatMap((r, i): WriteProblem[] => [
    ...(r.referenceType === 'costume' && !model.outfit
      ? [{ item: `add_references[${i}].referenceType`, reason: costumeReason(name) }]
      : []),
    ...(r.strength !== undefined && r.strength > model.strengthMax
      ? [{ item: `add_references[${i}].strength`, reason: strengthReason(r.strength, name, model.strengthMax) }]
      : []),
  ]);
}

/**
 * edit_references 의 검사(화면 CharacterReferenceEditor 와 같은 판정). current = 대상 목록의 지금 값(더하기 전, referenceViewsOf).
 *   · 번호가 목록 밖이면 사유.
 *   · 공용 설정의 fromPreset 항목(캐릭터 프리셋 적용으로 실린 것)은 화면에서 켬끔 대신 잠금 버튼 — enabled 가 오면 거부.
 *     세기·종류는 화면이 그대로 보이고 고치게 하므로 받는다.
 *   · 종류 「의상」은 의상을 받는 모델에서만 — 다만 이미 의상인 항목은 화면의 선택지에도 남으므로(referenceTypeOptions) 그대로 둘 수 있다.
 *   · 세기는 모델 상한까지. 종류·세기를 고치려면 모델을 알아야 한다(enabled 만이면 모델과 무관).
 */
export function referenceEditProblems(
  edits: readonly ImageAttachEdit[],
  current: readonly AgentReferenceView[],
  shared: boolean,
  model: AgentReferenceModel | undefined,
  label: string | undefined,
): WriteProblem[] {
  const name = label ?? model?.version ?? '';
  const needsModel = edits.some((e) => e.referenceType !== undefined || e.strength !== undefined);
  const head: WriteProblem[] = needsModel && !model ? [{ item: '모델', reason: IMAGE_ATTACH_EDIT_NO_MODEL }] : [];
  return head.concat(
    edits.flatMap((e, i): WriteProblem[] => {
      const where = `edit_references[${i}]`;
      const cur = current[e.index];
      if (!cur) {
        return [
          {
            item: `${where}.index`,
            reason:
              current.length === 0
                ? `${e.index} 번 레퍼런스가 없습니다 — 이 목록에는 레퍼런스가 없습니다.`
                : `${e.index} 번 레퍼런스가 없습니다 — 지금 ${current.length}개(0~${current.length - 1}). 다시 읽어 번호를 확인하세요.`,
          },
        ];
      }
      return [
        ...(shared && cur.fromPreset !== undefined && e.enabled !== undefined
          ? [
              {
                item: `${where}.enabled`,
                reason: `캐릭터 프리셋 「${cur.fromPreset}」 적용으로 실린 레퍼런스라 켜고 끄지 않습니다(SDStudio 화면에서도 잠김). 빼려면 character_preset_write 의 unapply, 다시 실으려면 apply 를 쓰세요.`,
              },
            ]
          : []),
        ...(model && e.referenceType === 'costume' && !model.outfit && cur.referenceType !== 'costume'
          ? [{ item: `${where}.referenceType`, reason: costumeReason(name) }]
          : []),
        ...(model && e.strength !== undefined && e.strength > model.strengthMax
          ? [{ item: `${where}.strength`, reason: strengthReason(e.strength, name, model.strengthMax) }]
          : []),
      ];
    }),
  );
}

/** 편집 중 지금 값과 다른 칸만 남긴 것(바뀌는 칸이 없는 항목은 빠짐) */
export function referenceEditChanges(edits: readonly ImageAttachEdit[], current: readonly AgentReferenceView[]): AgentReferenceEdit[] {
  return edits.flatMap((e): AgentReferenceEdit[] => {
    const cur = current[e.index];
    if (!cur) return [];
    const change: AgentReferenceEdit = {
      index: e.index,
      ...(e.referenceType !== undefined && e.referenceType !== cur.referenceType ? { referenceType: e.referenceType } : {}),
      ...(e.strength !== undefined && e.strength !== cur.strength ? { strength: e.strength } : {}),
      ...(e.enabled !== undefined && e.enabled !== cur.enabled ? { enabled: e.enabled } : {}),
    };
    return Object.keys(change).length > 1 ? [change] : [];
  });
}

// ── 1. 입력 검증 ──

/** 더할 레퍼런스 하나 — 종류·세기를 주지 않으면 SDStudio 의 새 레퍼런스 기본값 */
export interface ImageAttachReference {
  path: string;
  referenceType?: AgentReferenceType;
  strength?: number;
}

/** 이미 붙은 레퍼런스 하나 고치기 — index = 읽기의 번호(더하기 전 목록), 나머지 칸은 하나 이상 */
export interface ImageAttachEdit {
  index: number;
  referenceType?: AgentReferenceType;
  strength?: number;
  enabled?: boolean;
}

export interface ImageAttachInput {
  revision: string;
  characterPreset?: string;
  representativeImage?: string;
  addReferences: ImageAttachReference[];
  /** 고치기(없으면 칸 자체가 없음 — 옛 모양과 같은 값) */
  editReferences?: ImageAttachEdit[];
}

/** 같은 경로 판정용 열쇠(Windows 는 대소문자·구분자를 가리지 않음) */
const pathKey = (p: string) => p.replace(/\\/g, '/').toLowerCase();

function pathOf(value: unknown, where: string): string {
  if (typeof value !== 'string' || value.length === 0 || value.length > IMAGE_ATTACH_PATH_MAX_LENGTH) {
    throw new ActionInputError(`${where} 는 1~${IMAGE_ATTACH_PATH_MAX_LENGTH}자의 파일 경로여야 합니다.`);
  }
  return value;
}

const REFERENCE_KEYS: readonly string[] = ['path', 'referenceType', 'strength'];
const REFERENCE_TYPE_LIST = AGENT_REFERENCE_TYPES.join('·');
const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * add_references 의 항목 하나. 스키마는 객체({ path, referenceType?, strength? })만 싣지만 경로 문자열도 받는다(처음 모양 — { path } 와 같음).
 * 여기서는 모양·값의 꼴만 본다 — 「의상」을 받는 모델인가·세기 상한은 모델을 아는 준비 단계에서.
 */
function referenceOf(value: unknown, where: string): ImageAttachReference {
  if (typeof value === 'string') return { path: pathOf(value, where) };
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new ActionInputError(`${where} 는 { path, referenceType?, strength? } 여야 합니다.`);
  }
  const o = value as Record<string, unknown>;
  const extra = Object.keys(o).find((k) => !REFERENCE_KEYS.includes(k));
  if (extra !== undefined) {
    throw new ActionInputError(`${where} 에 모르는 칸 「${extra}」가 있습니다 — 쓸 수 있는 칸은 path·referenceType·strength.`);
  }
  const path = pathOf(o.path, `${where}.path`);
  return { path, ...typeAndStrengthOf(o, where) };
}

/** 종류·세기 칸의 꼴(붙이기·고치기 공용) — 세기는 화면 슬라이더와 같이 소수 둘째 자리까지 */
function typeAndStrengthOf(o: Record<string, unknown>, where: string): { referenceType?: AgentReferenceType; strength?: number } {
  const rawType = o.referenceType;
  if (rawType !== undefined && (typeof rawType !== 'string' || !(AGENT_REFERENCE_TYPES as readonly string[]).includes(rawType))) {
    throw new ActionInputError(`${where}.referenceType 은 ${REFERENCE_TYPE_LIST} 중 하나여야 합니다.`);
  }
  const rawStrength = o.strength;
  if (rawStrength !== undefined && (typeof rawStrength !== 'number' || !Number.isFinite(rawStrength) || rawStrength < 0)) {
    throw new ActionInputError(`${where}.strength 는 0 이상의 수여야 합니다.`);
  }
  return {
    ...(rawType !== undefined ? { referenceType: rawType as AgentReferenceType } : {}),
    ...(rawStrength !== undefined ? { strength: round2(rawStrength as number) } : {}),
  };
}

const EDIT_KEYS: readonly string[] = ['index', 'referenceType', 'strength', 'enabled'];

/** edit_references 의 항목 하나(꼴만 — 번호가 목록 안인가·모델 판정은 준비 단계에서) */
function editOf(value: unknown, where: string): ImageAttachEdit {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new ActionInputError(`${where} 는 { index, referenceType?, strength?, enabled? } 여야 합니다.`);
  }
  const o = value as Record<string, unknown>;
  const extra = Object.keys(o).find((k) => !EDIT_KEYS.includes(k));
  if (extra !== undefined) {
    throw new ActionInputError(`${where} 에 모르는 칸 「${extra}」가 있습니다 — 쓸 수 있는 칸은 index·referenceType·strength·enabled(빼기·path 바꾸기는 없음).`);
  }
  const index = o.index;
  if (typeof index !== 'number' || !Number.isInteger(index) || index < 0) {
    throw new ActionInputError(`${where}.index 는 0 이상의 정수여야 합니다(읽기의 레퍼런스 번호).`);
  }
  if (o.enabled !== undefined && typeof o.enabled !== 'boolean') {
    throw new ActionInputError(`${where}.enabled 는 true·false 여야 합니다.`);
  }
  const ts = typeAndStrengthOf(o, where);
  if (ts.referenceType === undefined && ts.strength === undefined && o.enabled === undefined) {
    throw new ActionInputError(`${where} 에 고칠 칸이 없습니다 — referenceType·strength·enabled 중 하나 이상을 넣으세요.`);
  }
  return { index, ...ts, ...(o.enabled !== undefined ? { enabled: o.enabled as boolean } : {}) };
}

export function parseImageAttach(args: unknown): ImageAttachInput {
  const obj = readArgs(args, ['revision', 'character_preset', 'representative_image', 'add_references', 'edit_references']);
  const revision = itemString(obj, 'revision', '입력', REVISION_MAX_LENGTH, { required: true, nonEmpty: true }) as string;
  const characterPreset = itemString(obj, 'character_preset', '입력', CHARACTER_PRESET_NAME_MAX_LENGTH, { nonEmpty: true });
  const representativeImage = obj.representative_image === undefined ? undefined : pathOf(obj.representative_image, 'representative_image');
  let addReferences: ImageAttachReference[] = [];
  if (obj.add_references !== undefined) {
    const list = obj.add_references;
    if (!Array.isArray(list) || list.length === 0) {
      throw new ActionInputError('add_references 는 항목 1개 이상의 배열이어야 합니다(필요 없으면 빼세요).');
    }
    if (list.length > IMAGE_ATTACH_REFERENCES_MAX) {
      throw new ActionInputError(`add_references 는 한 번에 ${IMAGE_ATTACH_REFERENCES_MAX}개까지입니다. 나눠서 부르세요.`);
    }
    addReferences = list.map((p: unknown, i: number) => referenceOf(p, `add_references[${i}]`));
  }
  let editReferences: ImageAttachEdit[] = [];
  if (obj.edit_references !== undefined) {
    const list = obj.edit_references;
    if (!Array.isArray(list) || list.length === 0) {
      throw new ActionInputError('edit_references 는 항목 1개 이상의 배열이어야 합니다(필요 없으면 빼세요).');
    }
    if (list.length > IMAGE_ATTACH_EDITS_MAX) {
      throw new ActionInputError(`edit_references 는 한 번에 ${IMAGE_ATTACH_EDITS_MAX}개까지입니다. 나눠서 부르세요.`);
    }
    editReferences = list.map((e: unknown, i: number) => editOf(e, `edit_references[${i}]`));
    const twice = editReferences.find((e, i) => editReferences.findIndex((q) => q.index === e.index) !== i);
    if (twice !== undefined) {
      throw new ActionInputError(`edit_references 에 같은 index(${twice.index})를 두 번 넣었습니다 — 한 항목에 고칠 칸을 모아 주세요.`);
    }
  }
  if (representativeImage === undefined && addReferences.length === 0 && editReferences.length === 0) {
    throw new ActionInputError('representative_image·add_references·edit_references 중 하나 이상을 넣으세요.');
  }
  if (representativeImage !== undefined && characterPreset === undefined) {
    throw new ActionInputError('representative_image 는 character_preset 과 함께만 씁니다(공용 설정에는 대표 이미지가 없습니다).');
  }
  // 같은 그림을 대표 이미지와 레퍼런스 둘 다에 쓰는 것은 받는다(화면의 「바이브/레퍼런스에서 선택」과 같은 쓰임). 레퍼런스끼리도 종류가
  // 다르면 받는다(같은 그림을 캐릭터와 의상으로) — 같은 경로를 같은 종류로 두 번 넣은 것만 실수로 보고 거부한다.
  const refKey = (r: ImageAttachReference) => `${pathKey(r.path)}\n${r.referenceType ?? ''}`;
  const dup = addReferences.find((r, i) => addReferences.findIndex((q) => refKey(q) === refKey(r)) !== i);
  if (dup !== undefined) {
    throw new ActionInputError(`add_references 에 같은 경로를 같은 종류로 두 번 넣었습니다: ${dup.path}`);
  }
  return {
    revision,
    ...(characterPreset !== undefined ? { characterPreset } : {}),
    ...(representativeImage !== undefined ? { representativeImage } : {}),
    addReferences,
    ...(editReferences.length > 0 ? { editReferences } : {}),
  };
}

// ── 2. 준비(동기 — 파일을 읽기 전에 거를 것 전부) ──

export type ImageAttachTarget =
  | { kind: 'preset'; name: string }
  | { kind: 'shared'; workflowType: string; title: string; field: string };

interface TargetCheck {
  target: ImageAttachTarget;
  /** 지금 개정 번호(대조 통과한 값) */
  revision: string;
  /** 프리셋 대상이 지금 적용 중인가 */
  applied: boolean;
  /** edit_references 가운데 지금 값과 다른 칸만(대입 요청의 edits) */
  changes: AgentReferenceEdit[];
}

type TargetCheckResult = { ok: true; check: TargetCheck } | { ok: false; problems: WriteProblem[] };

/** 사람 충돌 재료가 없으면(실행기가 없음) 거부 — 모르면 안전한 쪽 */
function blockOf(writer: AgentWriteOps | undefined) {
  const fn = writer?.characterPresetBlockNow;
  return fn ? fn() : { managerOpen: true, cycling: true };
}

/**
 * 대상·개정 번호·사람 충돌·공용 설정 조건 판정(순수 계산 + 동기 조회). 준비와 두 번의 재확인이 같은 함수를 부른다.
 * 문제는 모두 모은다.
 */
export function checkImageAttachTarget(
  session: AgentSessionView,
  deps: AgentReadDeps,
  input: ImageAttachInput,
  model: AgentReferenceModel | undefined,
): TargetCheckResult {
  let problems: WriteProblem[] = [];
  const add = (item: string, reason: string) => {
    problems = problems.concat([{ item, reason }]);
  };
  const block = blockOf(deps.writer);
  if (input.characterPreset !== undefined) {
    const name = input.characterPreset;
    if (block.managerOpen) add('캐릭터 프리셋 관리 창', CHARACTER_PRESET_MANAGER_OPEN);
    if (block.cycling) add('순차 생성', CHARACTER_PRESET_CYCLING);
    const snap = characterPresetSnapshotOf(session);
    const current = characterPresetRevisionOfSnapshot(session, snap);
    const bad = revisionProblem(input.revision, current, 'list');
    if (bad) add('캐릭터 프리셋 목록', bad);
    if (!snap.presets.some((p) => p.name === name)) {
      add(
        `character_preset 「${name}」`,
        `이 프로젝트(${session.name})의 캐릭터 프리셋 목록에 없습니다. preset_detail(characterPresets: true)로 이름을 확인하세요.`,
      );
    }
    const label = model ? deps.modelLabel(model.version) : undefined;
    problems = problems.concat(referenceOptionProblems(input.addReferences, model, label));
    const views = snap.presets.find((p) => p.name === name)?.references ?? [];
    const edits = input.editReferences ?? [];
    // 프리셋이 없으면 위에서 이미 알렸다 — 번호 판정은 프리셋이 있을 때만
    if (edits.length > 0 && snap.presets.some((p) => p.name === name)) {
      problems = problems.concat(referenceEditProblems(edits, views, false, model, label));
    }
    if (problems.length > 0) return { ok: false, problems };
    return {
      ok: true,
      check: {
        target: { kind: 'preset', name },
        revision: current,
        applied: snap.applied.includes(name),
        changes: referenceEditChanges(edits, views),
      },
    };
  }
  // 공용 설정의 레퍼런스
  if (block.cycling) add('순차 생성', IMAGE_ATTACH_CYCLING_SHARED);
  if (deps.getSession() !== session) add('프로젝트', REVISION_OTHER_PROJECT);
  const sel = session.selectedWorkflow;
  if (!sel?.workflowType) {
    add('공용 설정', IMAGE_ATTACH_NO_WORKFLOW);
    return { ok: false, problems };
  }
  const def = deps.workflowDef(sel.workflowType);
  const field = def && !def.i2i ? def.sharedVars.find((v) => v.type === 'characterReferences') : undefined;
  if (!def || !field) {
    add(
      '공용 설정',
      `지금 고른 작업 종류(「${def?.title ?? sel.workflowType}」)의 공용 설정에는 레퍼런스 칸이 없습니다(이미지생성 작업 종류만 — 변형 씬은 범위 밖). 캐릭터 프리셋에 붙이려면 character_preset 을 넣으세요.`,
    );
    return { ok: false, problems };
  }
  const resolved = resolvePresetTarget(session, deps, { workflow: undefined, name: undefined });
  if (!resolved.ok) {
    const first = resolved.error.content?.[0];
    const text = first?.type === 'text' ? first.text : undefined;
    add('공용 설정', typeof text === 'string' ? text : '지금 고른 사전 세팅을 찾지 못했습니다.');
    return { ok: false, problems };
  }
  const t = resolved.target;
  const list = t.shared ? t.shared[field.name] : undefined;
  if (!Array.isArray(list)) {
    add('공용 설정', '공용 설정의 레퍼런스 칸을 찾지 못했습니다. SDStudio 에서 사전 세팅 편집기를 한 번 연 뒤 다시 시도하세요.');
  }
  const views = Array.isArray(list) ? referenceViewsOf(list) : [];
  const edits = input.editReferences ?? [];
  const current = presetRevisionOfTarget(session, t);
  const bad = revisionProblem(input.revision, current);
  if (bad) add('사전 세팅', bad);
  if (!model) add('모델', '생성 모델을 확인하지 못해 붙이지 않았습니다. SDStudio 의 문제일 수 있으니 사용자에게 알려 주세요.');
  else if (!model.supported) add('모델', imageAttachModelReason(model, deps.modelLabel(model.version)));
  // 모델을 못 읽었으면 위에서 이미 알렸다 — 종류·세기 판정은 모델이 있을 때만
  else {
    const label = deps.modelLabel(model.version);
    problems = problems.concat(referenceOptionProblems(input.addReferences, model, label));
    if (edits.length > 0 && Array.isArray(list)) problems = problems.concat(referenceEditProblems(edits, views, true, model, label));
  }
  if (problems.length > 0) return { ok: false, problems };
  return {
    ok: true,
    check: {
      target: { kind: 'shared', workflowType: t.type, title: t.def.title, field: field.name },
      revision: current,
      applied: false,
      changes: referenceEditChanges(edits, views),
    },
  };
}

interface ImageAttachPlan extends TargetCheck {
  session: AgentSessionView;
  input: ImageAttachInput;
  model: AgentReferenceModel | undefined;
  fingerprint: string;
}

const fingerprintOf = (c: TargetCheck) =>
  JSON.stringify([c.target.kind, c.target.kind === 'preset' ? c.target.name : c.target.workflowType, c.revision]);

function writerReady(w: AgentWriteOps | undefined): w is AgentWriteOps {
  return !!(w && w.imageAttachRead && w.imageAttachStore && w.imageAttachAssign && w.characterPresetBlockNow);
}

export function prepareImageAttach(
  session: AgentSessionView,
  deps: AgentReadDeps,
  input: ImageAttachInput,
  model: AgentReferenceModel | undefined,
): Prepared<ImageAttachPlan> {
  if (!writerReady(deps.writer)) return { ok: false, result: refusal(NO_WRITER, []) };
  const checked = checkImageAttachTarget(session, deps, input, model);
  if (!checked.ok) return { ok: false, result: refusal(ALL_OR_NOTHING_HEAD, checked.problems) };
  const fingerprint = fingerprintOf(checked.check);
  return {
    ok: true,
    plan: { ...checked.check, session, input, model, fingerprint },
    // 이미지는 프롬프트가 아니다 — 작성 방식 검사 대상 없음
    edits: [],
    fingerprint,
  };
}

/**
 * 기다림 뒤 동기 재확인(틀이 해 주지 않음 — scene_rename 의 recheckBeforeCall 자리). 같은 프로젝트·미러·바쁨·준비 단계의 판정 전부·
 * 개정 번호가 그대로인가·사람 충돌. 통과면 빈 목록.
 */
export function recheckImageAttach(deps: AgentReadDeps, plan: ImageAttachPlan): WriteProblem[] {
  const w = deps.writer;
  const one = (reason: string): WriteProblem[] => [{ item: '대상', reason }];
  if (!w) return one(NO_WRITER);
  if (deps.getSession() !== plan.session) return one(REVISION_OTHER_PROJECT);
  if (w.mirrorNow(plan.session)) return one(WRITE_REASON_MIRROR);
  if (w.resourceBusyNow(plan.session)) return one(WRITE_REASON_BUSY);
  const again = checkImageAttachTarget(plan.session, deps, plan.input, plan.model);
  if (!again.ok) return again.problems;
  if (fingerprintOf(again.check) !== plan.fingerprint) return one(REVISION_CHANGED);
  const conflict = humanConflictReason(w.humanEditOwner(), w.editingScenesNow(), targetsOf(plan));
  return conflict ? one(conflict) : [];
}

const targetsOf = (plan: ImageAttachPlan) => ({ scenes: [] as AgentSceneRef[], workflow: plan.target.kind === 'shared' });

// ── 3. 실행 ──

interface AttachedImage {
  source: string;
  width: number;
  height: number;
  bytes: number;
}

interface ImageAttachOutcome extends AsyncWriteOutcome {
  failure?: { head: string; problems: WriteProblem[]; filesLeft: boolean };
  representative?: AttachedImage;
  references?: (AttachedImage & { referenceType: string; strength: number })[];
  edited?: readonly { index: number; referenceType: string; strength: number; enabled: boolean }[];
  referenceCount?: number;
}

/** 무엇인가 붙이는가(대표 이미지·더하기) — 아니면 고치기만 */
const attaching = (input: ImageAttachInput) => input.representativeImage !== undefined || input.addReferences.length > 0;
const planHasChanges = (plan: { input: ImageAttachInput; changes: readonly AgentReferenceEdit[] }) =>
  attaching(plan.input) || plan.changes.length > 0;

const errText = (e: unknown): string => (e instanceof Error && e.message ? e.message : typeof e === 'string' && e ? e : '알 수 없는 오류');

function labelOf(deps: AgentReadDeps, plan: ImageAttachPlan): string {
  const fn = deps.writer?.undoLabels.imageAttach;
  if (!fn) return '';
  return fn(
    plan.target.kind === 'preset' ? plan.target.name : null,
    plan.input.addReferences.length,
    attaching(plan.input) ? 0 : plan.changes.length,
  );
}

function assignReasonText(out: Extract<AgentImageAttachRunOutcome, { ok: false }>): string {
  switch (out.reason) {
    case 'gone':
      return '붙일 대상(캐릭터 프리셋 또는 공용 설정의 레퍼런스 칸)이 그사이 없어졌습니다 — 다시 읽고 시도하세요.';
    case 'not-current':
      return '대상 프로젝트가 지금 창의 프로젝트가 아닙니다 — 다시 읽고 시도하세요.';
    case 'shrank':
      return '대입 중 있던 프리셋이나 레퍼런스 항목이 빠져 통째로 되돌렸습니다(이 도구는 아무것도 지우지 않습니다). SDStudio 의 문제이니 사용자에게 알려 주세요.';
    default:
      return `대입 중 오류: ${out.detail ?? '알 수 없음'}`;
  }
}

interface ReadSlot {
  where: string;
  path: string;
  kind: 'representative' | 'reference';
  /** 레퍼런스 자리면 그 항목(종류·세기를 대입 요청에 싣는다) */
  ref?: ImageAttachReference;
}

function slotsOf(input: ImageAttachInput): ReadSlot[] {
  const head: ReadSlot[] =
    input.representativeImage !== undefined
      ? [{ where: 'representative_image', path: input.representativeImage, kind: 'representative' }]
      : [];
  return head.concat(
    input.addReferences.map((ref, i) => ({ where: `add_references[${i}]`, path: ref.path, kind: 'reference' as const, ref })),
  );
}

async function readOne(w: AgentWriteOps, path: string): Promise<AgentImageReadOutcome> {
  try {
    // 첫 await 전에 읽기를 시작한다(executeAsyncWrite 규칙 1)
    return await (w.imageAttachRead as NonNullable<AgentWriteOps['imageAttachRead']>)(path, IMAGE_ATTACH_MAX_BYTES);
  } catch {
    return { ok: false, reason: 'read-failed' };
  }
}

async function runImageAttach(ctx: ActionContext<AgentReadDeps>, plan: ImageAttachPlan): Promise<ImageAttachOutcome> {
  const deps = ctx.deps;
  const w = deps.writer;
  const fail = (head: string, problems: WriteProblem[], filesLeft: boolean): ImageAttachOutcome => ({
    changed: false,
    failure: { head, problems, filesLeft },
  });
  if (!writerReady(w)) return fail(NO_WRITER, [], false);
  const slots = slotsOf(plan.input);
  // 2. 읽기·검사 — 전부(실패 사유를 모두 모은다)
  let read: { slot: ReadSlot; out: Extract<AgentImageReadOutcome, { ok: true }> }[] = [];
  let problems: WriteProblem[] = [];
  for (const slot of slots) {
    const out = await readOne(w, slot.path);
    if (out.ok) read = read.concat([{ slot, out }]);
    else problems = problems.concat([{ item: `${slot.where} 「${slot.path}」`, reason: imageReadReasonText(out) }]);
  }
  if (problems.length > 0) return fail(READ_FAILED_HEAD, problems, false);
  // 3. 동기 재확인
  const before = recheckImageAttach(deps, plan);
  if (before.length > 0) return fail(RECHECK_BEFORE_STORE_HEAD, before, false);
  // 4. 저장(사람 화면과 같은 저장 함수 — 프로젝트 상태는 바뀌지 않음, 새 파일만)
  const store = w.imageAttachStore as NonNullable<AgentWriteOps['imageAttachStore']>;
  let stored: { slot: ReadSlot; out: Extract<AgentImageReadOutcome, { ok: true }>; path: string; srcWidth: number; srcHeight: number }[] = [];
  for (const r of read) {
    try {
      const s = await store(plan.session, r.slot.kind, r.out.base64);
      stored = stored.concat([{ ...r, path: s.path, srcWidth: s.srcWidth, srcHeight: s.srcHeight }]);
    } catch (e) {
      return fail(
        stored.length > 0 ? `${STORE_FAILED_HEAD} ${IMAGE_ATTACH_FILES_LEFT}` : STORE_FAILED_HEAD,
        [{ item: `${r.slot.where} 「${r.slot.path}」`, reason: `저장 중 오류: ${errText(e)}` }],
        stored.length > 0,
      );
    }
  }
  // 5. 동기 재확인 한 번 더 — 실패면 대입하지 않는다(저장한 파일은 남음)
  const after = recheckImageAttach(deps, plan);
  if (after.length > 0) return fail(`${RECHECK_AFTER_STORE_HEAD}`, after, true);
  // 6. 대입(동기, 기록 하나)
  const rep = stored.find((s) => s.slot.kind === 'representative');
  const refs = stored.filter((s) => s.slot.kind === 'reference');
  const assign: AgentImageAttachAssign = {
    target:
      plan.target.kind === 'preset'
        ? { kind: 'preset', name: plan.target.name }
        : { kind: 'shared', workflowType: plan.target.workflowType, field: plan.target.field },
    ...(rep ? { representativeImage: rep.path } : {}),
    references: refs.map((s) => ({
      path: s.path,
      srcWidth: s.srcWidth,
      srcHeight: s.srcHeight,
      ...(s.slot.ref?.referenceType !== undefined ? { referenceType: s.slot.ref.referenceType } : {}),
      ...(s.slot.ref?.strength !== undefined ? { strength: s.slot.ref.strength } : {}),
    })),
    modelVersion: plan.model?.version ?? '',
    ...(plan.changes.length > 0 ? { edits: plan.changes } : {}),
  };
  const out = (w.imageAttachAssign as NonNullable<AgentWriteOps['imageAttachAssign']>)(plan.session, assign, labelOf(deps, plan));
  if (!out.ok) return fail(`${ASSIGN_FAILED_HEAD} ${IMAGE_ATTACH_FILES_LEFT}`, [{ item: '대입', reason: assignReasonText(out) }], true);
  const imageOf = (s: (typeof stored)[number]): AttachedImage => ({
    source: s.slot.path,
    width: s.out.width,
    height: s.out.height,
    bytes: s.out.bytes,
  });
  return {
    changed: true,
    ...(rep ? { representative: imageOf(rep) } : {}),
    references: refs.map((s, i) => ({
      ...imageOf(s),
      referenceType: out.added[i]?.referenceType ?? '',
      strength: out.added[i]?.strength ?? 0,
    })),
    ...(out.edited && out.edited.length > 0 ? { edited: out.edited } : {}),
    referenceCount: out.referenceCount,
  };
}

// ── 4. 결과 ──

function targetView(plan: ImageAttachPlan) {
  return plan.target.kind === 'preset'
    ? { kind: 'character_preset', name: plan.target.name }
    : { kind: 'shared', workflow: plan.target.workflowType };
}

function notesOf(plan: ImageAttachPlan): string[] {
  return [
    ...(plan.target.kind === 'preset' && plan.applied ? [`「${plan.target.name}」: ${IMAGE_ATTACH_APPLIED_NOTE}.`] : []),
    ...(plan.input.addReferences.length > 0 ? [IMAGE_ATTACH_ANLAS_NOTE] : []),
    // 끈 레퍼런스를 켜는 편집(바뀐 칸만 남겨 있으므로 enabled true = false → true)
    ...(plan.changes.some((c) => c.enabled === true) ? [IMAGE_ATTACH_ENABLE_NOTE] : []),
  ];
}

/** 붙인 뒤의 새 개정 번호(대상이 읽기에서 받는 번호와 같은 재료) */
function newRevisionOf(deps: AgentReadDeps, plan: ImageAttachPlan): string | null {
  if (plan.target.kind === 'preset') return characterPresetRevisionOf(plan.session);
  const t = resolvePresetTarget(plan.session, deps, { workflow: undefined, name: undefined });
  return t.ok ? presetRevisionOfTarget(plan.session, t.target) : null;
}

function previewImageAttach(plan: ImageAttachPlan): AgentToolResult {
  return sizedPreview({
    ok: true,
    preview: true,
    note: PREVIEW_NOTE,
    project: plan.session.name,
    target: targetView(plan),
    ...(plan.input.representativeImage !== undefined ? { representativeImage: plan.input.representativeImage } : {}),
    ...(plan.input.addReferences.length > 0 ? { addReferences: plan.input.addReferences } : {}),
    // 고치기는 지금 값과 다른 칸만(같은 값은 빠짐)
    ...(plan.input.editReferences ? { editReferences: plan.changes } : {}),
    revision: plan.revision,
    notes: (attaching(plan.input) ? [IMAGE_ATTACH_PREVIEW_NOTE] : [])
      .concat(planHasChanges(plan) ? [] : [IMAGE_ATTACH_NO_CHANGE])
      .concat(notesOf(plan)),
  });
}

function reportImageAttach(
  ctx: ActionContext<AgentReadDeps>,
  plan: ImageAttachPlan,
  extra: { savedNow: boolean; outcome: ImageAttachOutcome | null },
): AgentToolResult {
  const outcome = extra.outcome;
  // 바뀌는 것이 없어 실행기를 부르지 않음(고치기만 — 값이 모두 지금 값과 같음)
  if (outcome === null && !planHasChanges(plan)) {
    return okResult({
      ok: true,
      changed: false,
      project: plan.session.name,
      target: targetView(plan),
      note: IMAGE_ATTACH_NO_CHANGE,
      revision: plan.revision,
    }).result;
  }
  if (!outcome || outcome.failure || !outcome.changed) {
    const f = outcome?.failure ?? { head: ASSIGN_FAILED_HEAD, problems: [], filesLeft: false };
    return refusal(f.head, f.problems, { project: plan.session.name, target: targetView(plan), ...(f.filesLeft ? { filesLeft: true } : {}) });
  }
  const notes = notesOf(plan);
  return okResult({
    ok: true,
    project: plan.session.name,
    target: targetView(plan),
    ...(outcome.representative ? { representativeImage: outcome.representative } : {}),
    ...(outcome.references && outcome.references.length > 0 ? { addedReferences: outcome.references } : {}),
    ...(outcome.edited && outcome.edited.length > 0 ? { editedReferences: outcome.edited } : {}),
    referenceCount: outcome.referenceCount ?? 0,
    revision: newRevisionOf(ctx.deps, plan),
    undo: { label: labelOf(ctx.deps, plan), note: attaching(plan.input) ? IMAGE_ATTACH_UNDO_NOTE : UNDO_HINT },
    ...(notes.length > 0 ? { notes } : {}),
    ...(extra.savedNow ? { savedNow: true } : {}),
  }).result;
}

function steps(ctx: ActionContext<AgentReadDeps>, input: ImageAttachInput, model: AgentReferenceModel | undefined) {
  const session = requireWriteSession(ctx.deps);
  return {
    session,
    prepare: () => prepareImageAttach(session, ctx.deps, input, model),
    preview: (plan: ImageAttachPlan) => previewImageAttach(plan),
    hasChanges: (plan: ImageAttachPlan) => planHasChanges(plan),
    targets: (plan: ImageAttachPlan) => targetsOf(plan),
    applyAsync: (plan: ImageAttachPlan) => runImageAttach(ctx, plan),
    report: (plan: ImageAttachPlan, _style: unknown, extra: { savedNow: boolean; outcome: ImageAttachOutcome | null }) =>
      reportImageAttach(ctx, plan, extra),
    reportFailure: (plan: ImageAttachPlan, error: unknown) =>
      refusal(`이미지 붙이기 처리 중 오류가 났습니다: ${errText(error)} 프로젝트 값은 바꾸지 않았습니다. ${IMAGE_ATTACH_FILES_LEFT}`, [], {
        project: plan.session.name,
      }),
    // 대입은 실행기가 던지지 않고 결과로 답한다(실패면 되돌림) — 던졌다면 대입 전이다
    mayHaveChangedOnFailure: () => false,
    activity: (plan: ImageAttachPlan) => ({
      tool: 'image_attach' as const,
      label: labelOf(ctx.deps, plan),
      changedCount: (plan.input.representativeImage !== undefined ? 1 : 0) + plan.input.addReferences.length + plan.changes.length,
      targets: [plan.target.kind === 'preset' ? plan.target.name : plan.target.title],
    }),
  };
}

/** 레퍼런스 모델 사정(공용 설정 대상의 판정·새 항목 기본값) — 준비 전에 한 번 읽는다(설정 읽기가 비동기라). 못 읽으면 undefined. */
async function modelOf(deps: AgentReadDeps): Promise<AgentReferenceModel | undefined> {
  const fn = deps.writer?.imageAttachModel;
  if (!fn) return undefined;
  try {
    return await fn();
  } catch {
    return undefined;
  }
}

async function runOrPreview(input: ImageAttachInput, ctx: ActionContext<AgentReadDeps>, previewOnly: boolean): Promise<AgentToolResult> {
  requireWriteSession(ctx.deps);
  const model = await modelOf(ctx.deps);
  return executeAsyncWrite(ctx, steps(ctx, input, model), previewOnly);
}

// ── 5. 행동 정의 ──

export const IMAGE_ATTACH_DESCRIPTION =
  'PC 의 이미지 파일(절대 경로, PNG·JPEG·WebP, 20MB 이하)을 프로젝트로 복사해 붙입니다(원본은 그대로). character_preset = 이 프로젝트의 캐릭터 프리셋: representative_image 는 대표 이미지를 바꾸고, add_references 는 레퍼런스 목록 뒤에 더합니다(같은 파일을 둘 다에 써도 됨). character_preset 을 생략하면 지금 고른 작업 종류의 공용 설정 레퍼런스 뒤에 더합니다. revision = character_preset 이 있으면 preset_detail(characterPresets: true)의 revision, 없으면 preset_detail 의 revision. edit_references 는 이미 붙은 레퍼런스의 종류·세기·켬끔만 고칩니다(index = 읽기의 번호, 파일 없이 고치기만 해도 됨). 빼지는 못하고, 바이브는 붙이지 못합니다.';

const PATH_PROP = () => ({ type: 'string', minLength: 1, maxLength: IMAGE_ATTACH_PATH_MAX_LENGTH });
// 스키마에는 객체 꼴만 싣는다(파싱은 경로 문자열도 받음 — referenceOf)
const REFERENCE_PROP = () => ({
  type: 'object',
  properties: {
    path: PATH_PROP(),
    referenceType: {
      type: 'string',
      enum: AGENT_REFERENCE_TYPES.slice(),
      description: '종류. 생략 = SDStudio 의 새 레퍼런스 기본값. costume(의상)은 받는 모델에서만.',
    },
    strength: { type: 'number', minimum: 0, description: '세기. 생략 = SDStudio 의 기본값. 상한은 모델마다 다름.' },
  },
  required: ['path'],
  additionalProperties: false,
});

export const IMAGE_ATTACH_DEF: ActionDef<ImageAttachInput, AgentToolResult, AgentReadDeps> = {
  name: 'image_attach',
  title: '이미지 붙이기',
  description: IMAGE_ATTACH_DESCRIPTION,
  kind: 'edit',
  inputSchema: {
    type: 'object',
    properties: {
      revision: { type: 'string', minLength: 1, maxLength: REVISION_MAX_LENGTH },
      character_preset: { type: 'string', minLength: 1, maxLength: CHARACTER_PRESET_NAME_MAX_LENGTH },
      representative_image: PATH_PROP(),
      add_references: { type: 'array', minItems: 1, maxItems: IMAGE_ATTACH_REFERENCES_MAX, items: REFERENCE_PROP() },
      edit_references: {
        type: 'array',
        minItems: 1,
        maxItems: IMAGE_ATTACH_EDITS_MAX,
        description: '대상 목록 읽기의 references·items 번호(add_references 로 더하기 전). 종류·세기·켬끔 중 하나 이상.',
        items: {
          type: 'object',
          properties: {
            index: { type: 'integer', minimum: 0 },
            referenceType: { type: 'string', enum: AGENT_REFERENCE_TYPES.slice() },
            strength: { type: 'number', minimum: 0 },
            enabled: { type: 'boolean' },
          },
          required: ['index'],
          additionalProperties: false,
        },
      },
    },
    required: ['revision'],
    additionalProperties: false,
  },
  parse: parseImageAttach,
  humanConfirm: false,
  recovery: 'undo',
  // 씬을 건드리지 않는다 — 대상 씬 없음
  targetScenes: (): readonly AgentSceneRef[] => [],
  available: (ctx) => (writerReady(ctx.deps.writer) ? true : NO_WRITER),
  describe: (input) => {
    const parts = [
      ...(input.representativeImage !== undefined ? ['대표 이미지'] : []),
      ...(input.addReferences.length > 0 ? [`레퍼런스 ${input.addReferences.length}장`] : []),
      ...(input.editReferences ? [`레퍼런스 고침 ${input.editReferences.length}개`] : []),
    ];
    const where = input.characterPreset !== undefined ? `캐릭터 프리셋 「${input.characterPreset}」` : '공용 설정';
    return `이미지 붙이기(${where}: ${parts.join('·')})`;
  },
  run: (input, ctx) => runOrPreview(input, ctx, false),
  preview: (input, ctx) => runOrPreview(input, ctx, true),
};
