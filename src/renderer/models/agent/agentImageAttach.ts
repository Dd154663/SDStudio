// AI 에이전트 — image_attach(이미지 붙이기). 순수 TypeScript — 파일 읽기·저장·대입은 실행기(deps.writer)로만, 실제 호출은 폴더 밖
// models/agentImageAttachApp.ts.
//
// · 사용자 결정(2026-12-05): 바깥 파일 불러오기를 **이미지 파일에 한해** 연다(실제로 이미지로 열리는 파일만, 복사만, 원본 불변, 크기 상한).
//   방식 = PC 의 절대 경로 인자. 자리 = 캐릭터 프리셋의 대표 이미지·레퍼런스, 공용 설정(지금 고른 작업 종류의 presetShareds)의 레퍼런스.
//   글로벌 프리셋은 범위 밖(변형 씬 원본·마스크·Focused 영역은 아래 ③ — variant). 파일 삭제는 없다(대표 이미지는 바꾸기만, 레퍼런스·바이브의
//   빼기는 목록 항목만 — 아래 ④. 옛 파일은 디스크에 남고 되돌리기로 돌아옴). 그래서 정의에 바깥 파일 가져오기 예외(external-import)를 달지
//   않는다(달면 관문이 닫음).
// · 사용자 결정(2026-12-12): ④ 이미 붙은 레퍼런스·바이브 빼기(remove_references·remove_vibes) — 사전 세팅·프리셋에 붙은 상태만 빼는 약한
//   동작(원본 이미지 파일·인코딩 캐시 파일은 지우지 않음 — 사람 화면 CharacterReferenceEditor·VibeEditor·캐릭터 프리셋 편집기의 삭제 버튼과
//   같이 목록에서 거르기만). 자리 = 붙이기·고치기가 되는 곳 전부. 번호 = 읽기의 번호(더하기 전 목록 — edit_* 와 같음), 같은 번호를 edit 와
//   remove 에 함께 주면 거부. 처리 순서 = 고치기 → 빼기 → 더하기(한 기록). 공용 설정의 fromPreset 항목은 화면이 삭제 버튼 대신 잠금(프리셋
//   해제)이므로 거부(unapply 안내).
// · 사용자 결정(2026-12-12): ⑤ 캐릭터 프리셋의 대표 이미지 비우기(clear_representative_image: true) — 사람 화면 캐릭터 프리셋 편집 창의
//   대표 이미지 「삭제」와 같이 참조만 비운다(이미지 파일은 지우지 않음 — 되돌리기로 다시 붙음). representative_image 와 함께 쓰면 입력 오류,
//   대표 이미지가 없으면 준비 단계에서 거절(전부 아니면 전무). 다른 칸(레퍼런스·바이브 고치기·빼기·더하기)과 한 호출 = 같은 기록 1항목.
// · 사용자 결정(2026-12-10): ① 출처에 「생성 이미지」를 더한다 — 경로를 받던 자리(representative_image·add_references·add_vibes) 모두에서
//   { scene, name, type? }(그 씬의 지금 이미지 목록에 있는 맨 파일 이름 — 묶음 5 와 같은 부작용 없는 읽기 deps.getOutputs, 휴지통의 것은
//   목록에 없음). 한 항목은 경로 아니면 생성 이미지 하나만. 경로는 앱 쪽이 경로 관문(projectPath)으로 만들고 프로젝트 데이터 읽기로 읽는다
//   (main 의 read-external-image 길이 아님). 읽은 뒤의 검사·저장·대입은 바깥 파일과 같은 흐름(원본은 복사만).
//   ② 바이브를 연다(add_vibes·edit_vibes — 레퍼런스와 같은 모양, 빼기는 ④). 대상 = 사람 화면이 바이브를 받는 곳 전부: 공용 설정
//   (이미지생성 작업 종류의 vibeSet 칸)과 캐릭터 프리셋(편집기의 바이브 칸). 판정은 화면과 같이(vibeEditorSpec — 앱 쪽이 model.vibe 로
//   넘김): 공용 설정은 바이브를 받지 않는 모델(V5 계열)이면 거부, V4.5 계열은 이 호출 뒤 보낼 캐릭터 레퍼런스가 있으면 거부(화면의 바이브
//   버튼 잠금). 캐릭터 프리셋의 바이브 칸은 화면이 잠그지 않으므로 모델로 막지 않는다. 세기·정보 추출은 0~1·소수 둘째 자리(슬라이더).
//   켬끔 칸·장 수 상한은 화면에 없다(한 호출 장 수 상한만). 바이브 인코딩 비용은 결과의 사실 한 줄(IMAGE_ATTACH_VIBE_NOTE)뿐 — 경고·
//   확인·거절 사유로 쓰지 않는다.
// · 사용자 결정(2026-12-10): ③ 변형 씬 대상(variant — 원본 이미지·마스크·Focused 영역)을 연다. 다른 칸과 섞지 않는 별도 입력이고
//   (섞으면 입력 단계에서 거부 — parseImageAttachCall), 준비·실행·결과는 agentImageAttachVariant.ts(출처 읽기·검사는 이 파일의 readOne).
//   사람 화면 「일괄 이미지 첨부」의 씬 대입 알맹이(i2iBatchFlow.assignAttachedImageToScene)를 앱 쪽이 같이 쓴다.
// · 실행 순서(전부 아니면 전무, 한 호출 = 되돌리기 1항목 — executeAsyncWrite):
//     1 준비(동기 — 파일을 읽기 전에 거를 것 전부): 개정 번호 / 대상 프리셋 / 사람 충돌(순차 생성 중이면 전부 거부, 프리셋 대상은 캐릭터
//       프리셋 관리 창도) / 공용 설정 대상이면 지금 창의 프로젝트·고른 작업 종류에 공용 레퍼런스 칸(칸 정의에서 판정)·모델이 레퍼런스를
//       받음(화면의 레퍼런스 버튼 잠금과 같은 판정 — 프리셋 안 레퍼런스는 화면이 잠그지 않으므로 모델로 막지 않는다)·바이브 판정(위 ②)·
//       생성 이미지 출처가 지금 목록에 있음(준비 때만 — 재확인에서는 보지 않음, 읽기가 실패하면 그때 사유).
//     2 읽기·검사(기다림): 대표 이미지 → 레퍼런스 → 바이브 순서로 전부. 하나라도 실패하면 아무것도 저장하지 않고 칸별 사유.
//     3 동기 재확인(1 전부 + 같은 프로젝트·미러·바쁨) — 틀은 기다린 뒤 재확인을 해 주지 않으므로 여기서(scene_rename 의 자리).
//     4 저장(기다림, 사람 화면과 같은 저장 함수) → 5 동기 재확인 한 번 더(실패면 대입 없음 — 저장한 파일은 남음) → 6 대입(동기, 기록 하나).
// · 계획 모드는 1 만(파일을 읽지 않는다).
// · edit_references(2026-12-05 빈 곳 메우기 1차): 같은 대상 목록의 이미 붙은 레퍼런스의 종류·세기·켬끔 고치기(path·fidelity·같은 옷
//   직접 지정·변형 씬 프리셋은 범위 밖). index = 읽기의 번호(더하기 전 목록 — 공용 설정 = sanitizeForAgent 의 items, 캐릭터 프리셋 =
//   preset_read(characterPresets) 의 references). 판정은 준비 단계(referenceEditProblems — 화면과 같이: 공용 설정의 fromPreset 항목은 켬끔
//   잠금, 의상은 받는 모델이거나 이미 의상일 때만, 세기는 모델 상한까지). 지금 값과 같은 칸은 빼고(referenceEditChanges) 바뀐 것이 없으면
//   실행기를 부르지 않는다(기록 없음). 파일 없이 고치기만 하는 호출도 같은 흐름(읽기·저장 단계가 비어 있음) — 붙이기와 같이 오면 한 기록.
// · 배열·Map 변경 메서드를 쓰지 않는다(소스 검사).

import { ActionInputError, readArgs } from './agentActions';
import type { ActionContext, ActionDef, AgentSceneRef } from './agentActions';
import type { AgentToolResult } from './agentEndpoint';
import { okResult, referenceViewsOf, vibeViewsOf } from './agentReadShared';
import type { AgentReferenceView, AgentVibeView } from './agentReadShared';
import { IMAGE_NAME_MAX_LENGTH } from './agentImageView';
import { SCENE_NAME_MAX_LENGTH } from './agentToolDefs';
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
} from './agentWriteShared';
import type {
  AgentImageAttachAssign,
  AgentImageAttachRunOutcome,
  AgentImageReadOutcome,
  AgentReferenceEdit,
  AgentReferenceModel,
  AgentReferenceType,
  AgentVibeEdit,
  AgentWriteOps,
  AsyncWriteOutcome,
  Prepared,
  WriteProblem,
} from './agentWriteShared';
import type { AgentReadDeps, AgentSceneView, AgentSessionView } from './agentReadTools';
import { MASK_RECTS_MAX } from './agentMaskRects';
import { PROJECT_SCOPE_PATH_REASON } from './agentProjectScope';
import { attachedNameOfFile, attachedNameOfOutput } from '../attachedImageName';
import {
  describeImageAttachVariant,
  parseInpaintImage,
  runImageAttachVariant,
  variantTargetScenes,
  variantWriterReady,
} from './agentImageAttachVariant';
import type { ImageAttachVariantInput } from './agentImageAttachVariant';

// ── 상한 ──

/** 파일 하나의 크기 상한(바이트) — main 의 read-external-image 천장과 같은 값 */
export const IMAGE_ATTACH_MAX_BYTES = 20 * 1024 * 1024;
/** add_references 한 호출의 장 수 상한 */
export const IMAGE_ATTACH_REFERENCES_MAX = 8;
/** 경로 글자 수 상한 */
export const IMAGE_ATTACH_PATH_MAX_LENGTH = 1000;
/** edit_references·edit_vibes·remove_references·remove_vibes 한 호출의 항목 수 상한 */
export const IMAGE_ATTACH_EDITS_MAX = 50;
/** add_vibes 한 호출의 장 수 상한(화면에는 장 수 상한이 없다 — 한 호출의 읽기 양만 묶음, add_references 와 같은 수) */
export const IMAGE_ATTACH_VIBES_MAX = 8;
/** 바이브 세기·정보 추출의 범위 — 화면 슬라이더(vibeEditorSpec.VIBE_VALUE_MIN·MAX)와 같은 값(테스트가 대조) */
export const IMAGE_ATTACH_VIBE_VALUE_MIN = 0;
export const IMAGE_ATTACH_VIBE_VALUE_MAX = 1;
/** variant(변형 씬) 한 호출의 항목 수 상한 */
export const IMAGE_ATTACH_VARIANT_MAX = 20;
/** 생성 이미지 출처의 씬 종류 */
export const IMAGE_ATTACH_OUTPUT_TYPES = ['scene', 'inpaint'] as const;

// ── 문구 ──

export const IMAGE_ATTACH_CYCLING_SHARED =
  'SDStudio에서 캐릭터 프리셋 순차 생성이 도는 중이라(일시정지 포함) 공용 설정에 붙이지 않았습니다(도는 동안 공용 설정의 캐릭터 항목을 바꿔 끼우고, 끝날 때 시작 전으로 되돌립니다). 순차 생성이 끝난 뒤 다시 읽고 시도하세요.';
export const IMAGE_ATTACH_NO_WORKFLOW =
  '지금 선택한 작업 종류가 없어 공용 설정에 붙이지 않았습니다 — SDStudio에서 사전 세팅 편집기를 한 번 열면 작업 종류가 정해집니다.';
export const IMAGE_ATTACH_PREVIEW_NOTE = '파일은 아직 읽지 않았습니다(형식·크기 검사는 실제 실행 때).';
export const IMAGE_ATTACH_APPLIED_NOTE =
  '적용 중인 프리셋입니다 — 적용분에는 반영되지 않습니다. character_preset_write의 apply에 넣어 다시 부르세요';
export const IMAGE_ATTACH_ANLAS_NOTE = '레퍼런스는 생성할 때 장마다 추가 Anlas가 듭니다.';
/** 바이브 비용의 사실 한 줄(2026-12-10 — 경고·확인·거절 사유로 쓰지 않는다). 인코딩 캐시 열쇠 = 파일 + 정보 추출 값(TaskHandlers) */
export const IMAGE_ATTACH_VIBE_NOTE =
  '바이브는 붙일 때가 아니라 그 바이브로 처음 생성할 때(정보 추출 값을 바꾸면 다시) 한 번 인코딩하며, 그때 Anlas가 듭니다.';
export const IMAGE_ATTACH_FILES_LEFT =
  '이미 저장한 이미지 파일은 프로젝트 폴더에 남습니다(어디에도 쓰이지 않음 — 사용자가 화면에서 이미지를 선택한 뒤 취소한 때와 같음).';
export const IMAGE_ATTACH_UNDO_NOTE =
  '저장한 이미지 파일은 되돌려도 프로젝트 폴더에 남습니다(사용자가 화면에서 넣은 뒤 되돌린 때와 같음).';

export const READ_FAILED_HEAD = '읽지 못한 이미지가 있어 아무것도 저장하거나 바꾸지 않았습니다(전부 아니면 전무). 칸별 사유:';
export const RECHECK_BEFORE_STORE_HEAD = '파일을 읽는 사이 대상이 바뀌어 아무것도 저장하거나 바꾸지 않았습니다. 다시 읽고 시도하세요:';
export const STORE_FAILED_HEAD = '이미지를 프로젝트에 저장하지 못해 아무것도 바꾸지 않았습니다.';
export const RECHECK_AFTER_STORE_HEAD = '이미지를 저장하는 사이 대상이 바뀌어 붙이지 않았습니다(프로젝트 값은 그대로). 다시 읽고 시도하세요:';
export const ASSIGN_FAILED_HEAD = '붙이지 못해 아무것도 바꾸지 않았습니다(시작 전 상태로 되돌림).';

const MB = (n: number) => `${(n / (1024 * 1024)).toFixed(1)}MB`;

/** 읽기 실패 사유 → 문구(출처의 꼴에 맞게) */
export function imageSourceReadReasonText(out: Extract<AgentImageReadOutcome, { ok: false }>, source: ImageAttachSource): string {
  if (source.attachment !== undefined) {
    if (out.reason === 'unsupported') return IMAGE_ATTACH_ATTACHMENT_ONLY_IN_APP;
    if (out.reason === 'missing') return IMAGE_ATTACH_ATTACHMENT_MISSING;
    if (out.reason === 'read-failed') return '붙인 이미지를 읽지 못했습니다.';
    return imageReadReasonText(out, true);
  }
  return imageReadReasonText(out, !!source.output);
}

/** 읽기 실패 사유 → 문구. output = 생성 이미지 출처({ scene, name }) */
export function imageReadReasonText(out: Extract<AgentImageReadOutcome, { ok: false }>, output = false): string {
  if (output && out.reason === 'missing') return '그 씬의 이미지 폴더에 그 파일이 없습니다(그사이 지워졌을 수 있음). 이미지 목록을 다시 읽으세요.';
  if (output && out.reason === 'not-image') return '내용이 PNG·JPEG·WebP 이미지가 아닙니다.';
  switch (out.reason) {
    case 'scope':
      return PROJECT_SCOPE_PATH_REASON;
    case 'not-absolute':
      return 'PC의 절대 경로가 아닙니다(예: C:\\Users\\이름\\Pictures\\a.png).';
    case 'network':
      return '네트워크 경로(\\\\ 또는 // 로 시작)는 읽지 않습니다 — PC 안의 파일 경로를 주세요.';
    case 'extension':
      return '확장자가 png·jpg·jpeg·webp가 아닙니다.';
    case 'missing':
      return '그 경로에 파일이 없습니다.';
    case 'not-file':
      return '보통 파일이 아닙니다(폴더 등).';
    case 'too-large':
      return `파일이 ${typeof out.bytes === 'number' ? MB(out.bytes) : '너무 커서'} 상한(${MB(IMAGE_ATTACH_MAX_BYTES)})을 넘습니다.`;
    case 'read-failed':
      return '파일을 읽지 못했습니다(권한·다른 프로그램의 잠금 등).';
    case 'unsupported':
      return '이 기기에서는 외부 파일을 읽을 수 없습니다(PC 전용).';
    case 'not-image':
      return '내용이 PNG·JPEG·WebP 이미지가 아닙니다(확장자만 이미지).';
    case 'decode-failed':
      return '이미지로 열리지 않습니다(깨진 파일일 수 있음).';
    case 'empty-size':
      return '가로 또는 세로가 0인 이미지입니다.';
    default:
      return '파일을 읽지 못했습니다.';
  }
}

/** 모델이 레퍼런스를 받지 않을 때의 사유(공용 설정 대상만) */
export function imageAttachModelReason(model: AgentReferenceModel, label: string | undefined): string {
  const name = label ?? model.version;
  const why =
    model.blockReason === 'v5-medium'
      ? `지금 생성 모델(${name})은 캐릭터 레퍼런스를 받지 않습니다(정밀 레퍼런스는 V5 Full(High)·Curated에서만)`
      : `지금 생성 모델(${name}, V4 계열)은 캐릭터 레퍼런스를 받지 않습니다`;
  return `${why} — SDStudio 화면에서도 이 모델에서는 공용 설정의 레퍼런스 버튼이 잠겨 있어 붙이지 않았습니다. 캐릭터 프리셋에 붙이는 것(character_preset)은 모델과 무관합니다.`;
}

export const IMAGE_ATTACH_OPTIONS_NO_MODEL =
  '생성 모델을 확인하지 못해 종류·강도를 정할 수 없습니다 — referenceType·strength를 빼면 SDStudio의 기본값으로 붙습니다.';
export const IMAGE_ATTACH_EDIT_NO_MODEL =
  '생성 모델을 확인하지 못해 종류·강도를 편집할 수 없습니다 — enabled만 편집하거나, 사용자에게 알린 뒤 다시 시도하세요.';
export const IMAGE_ATTACH_ENABLE_NOTE = '켜진 레퍼런스는 생성 이미지 한 장마다 Anlas를 더 씁니다.';
export const IMAGE_ATTACH_NO_CHANGE = 'edit_references·edit_vibes의 값이 모두 지금 값과 같아 바뀐 것이 없습니다(되돌리기 기록 없음).';
/** 빼기의 사실 한 줄(2026-12-12) */
export const IMAGE_ATTACH_REMOVE_NOTE =
  '목록에서만 뺐습니다 — 이미지 파일은 프로젝트 폴더에 남고, 되돌리기로 다시 붙습니다(바이브는 새로 붙이면 정보 추출을 다시 하므로 되살릴 때는 되돌리기를 쓰세요). 남은 항목의 번호가 당겨졌으니 다시 읽은 번호를 쓰세요.';
/** 대표 이미지 비우기의 사실 한 줄(2026-12-12) */
export const IMAGE_ATTACH_CLEAR_NOTE =
  '대표 이미지는 캐릭터 프리셋에서만 비웁니다 — 이미지 파일은 프로젝트 폴더에 남고, 되돌리기로 다시 붙습니다.';
/** 비울 대표 이미지가 없을 때의 사유 */
export const imageAttachNoRepresentative = (name: string): string =>
  `캐릭터 프리셋 「${name}」에는 대표 이미지가 이미 없습니다(preset_read(characterPresets: true)의 hasImage가 false) — clear_representative_image를 빼세요.`;

/**
 * remove_references·remove_vibes 의 검사(화면과 같은 판정). current = 대상 목록의 지금 값(더하기 전).
 *   · 번호가 목록 밖이면 사유.
 *   · 공용 설정의 fromPreset 항목(캐릭터 프리셋 적용으로 실린 것)은 화면에 삭제 버튼 대신 프리셋 해제 버튼 — 거부(unapply 안내).
 */
export function removalProblems(
  key: 'remove_references' | 'remove_vibes',
  indices: readonly number[],
  current: readonly { fromPreset?: string }[],
  shared: boolean,
): WriteProblem[] {
  const word = key === 'remove_references' ? '레퍼런스' : '바이브';
  return indices.flatMap((index, i): WriteProblem[] => {
    const item = `${key}[${i}]`;
    const cur = current[index];
    if (!cur) {
      return [
        {
          item,
          reason:
            current.length === 0
              ? `${index} 번 ${word}가 없습니다 — 이 목록에는 ${word}가 없습니다.`
              : `${index} 번 ${word}가 없습니다 — 지금 ${current.length}개(0~${current.length - 1}). 다시 읽어 번호를 확인하세요.`,
        },
      ];
    }
    if (shared && cur.fromPreset !== undefined) {
      return [
        {
          item,
          reason: `캐릭터 프리셋 「${cur.fromPreset}」 적용으로 실린 ${word}라 따로 빼지 않습니다(SDStudio 화면에서도 삭제 대신 프리셋 해제). 빼려면 character_preset_write의 unapply를 쓰세요.`,
        },
      ];
    }
    return [];
  });
}

const costumeReason = (name: string) =>
  `지금 생성 모델(${name})은 의상(costume) 레퍼런스를 받지 않습니다 — SDStudio 화면에서도 이 모델에서는 종류에 「의상」이 없습니다. 다른 종류를 쓰세요.`;
const strengthReason = (value: number, name: string, max: number) => `${value}는 지금 생성 모델(${name})의 강도 상한 ${max}를 넘습니다.`;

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
                reason: `캐릭터 프리셋 「${cur.fromPreset}」 적용으로 실린 레퍼런스라 켜고 끄지 않습니다(SDStudio 화면에서도 잠김). 빼려면 character_preset_write의 unapply, 다시 실으려면 apply를 쓰세요.`,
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

// ── 바이브 판정(화면과 같은 판정 — vibeEditorSpec) ──

export const IMAGE_ATTACH_VIBE_NO_MODEL =
  '생성 모델이 바이브를 받는지 확인하지 못해 공용 설정의 바이브를 붙이거나 편집하지 않았습니다. 캐릭터 프리셋의 바이브(character_preset)는 모델과 무관합니다.';

/** 공용 설정의 바이브 버튼이 잠기는 사유(화면 VibeButton 의 잠금과 같음) */
export function imageAttachVibeLockReason(kind: 'no-vibe' | 'references', name: string): string {
  return kind === 'no-vibe'
    ? `지금 생성 모델(${name})은 바이브를 받지 않습니다 — SDStudio 화면에서도 이 모델에서는 공용 설정의 바이브 버튼이 잠겨 있어 붙이거나 편집하지 않았습니다. 캐릭터 프리셋의 바이브(character_preset)는 모델과 무관합니다.`
    : `지금 생성 모델(${name})은 켜진 캐릭터 레퍼런스가 있으면 바이브를 쓰지 않습니다 — SDStudio 화면에서도 그때는 공용 설정의 바이브 버튼이 잠겨 있어 붙이거나 편집하지 않았습니다(이 호출로 더하거나 편집하거나 뺀 레퍼런스까지 셈). 공용 설정의 레퍼런스를 모두 끈 뒤 하거나, 캐릭터 프리셋(character_preset)에 붙이세요.`;
}

/**
 * 이 호출 뒤 공용 설정에서 이 모델로 실제 보낼 캐릭터 레퍼런스 수(화면의 referencesForModel 과 같은 조건 — 모델이 레퍼런스를 받고, 켜져 있고,
 * 의상은 의상을 받는 모델에서만). current = 더하기 전 목록, changes = 고칠 칸, added = 더할 항목(종류를 안 주면 기본 종류 — 의상이 아님),
 * removed = 뺄 번호(세지 않음).
 */
export function activeReferencesAfter(
  current: readonly AgentReferenceView[],
  changes: readonly AgentReferenceEdit[],
  added: readonly ImageAttachReference[],
  model: AgentReferenceModel,
  removed: readonly number[] = [],
): number {
  if (!model.supported) return 0;
  const sendable = (type: string | undefined, enabled: boolean) => enabled && (type !== 'costume' || model.outfit);
  const kept = current.filter((v) => {
    if (removed.includes(v.index)) return false;
    const c = changes.find((x) => x.index === v.index);
    return sendable(c?.referenceType ?? v.referenceType, c?.enabled ?? v.enabled);
  }).length;
  return kept + added.filter((r) => sendable(r.referenceType, true)).length;
}

/** edit_vibes 의 검사 — 번호가 목록 안인가(값의 범위는 입력 단계에서 봤다) */
export function vibeEditProblems(edits: readonly ImageAttachVibeEdit[], current: readonly AgentVibeView[]): WriteProblem[] {
  return edits.flatMap((e, i): WriteProblem[] =>
    current[e.index]
      ? []
      : [
          {
            item: `edit_vibes[${i}].index`,
            reason:
              current.length === 0
                ? `${e.index} 번 바이브가 없습니다 — 이 목록에는 바이브가 없습니다.`
                : `${e.index} 번 바이브가 없습니다 — 지금 ${current.length}개(0~${current.length - 1}). 다시 읽어 번호를 확인하세요.`,
          },
        ],
  );
}

/** 바이브 편집 중 지금 값과 다른 칸만 남긴 것(바뀌는 칸이 없는 항목은 빠짐) */
export function vibeEditChanges(edits: readonly ImageAttachVibeEdit[], current: readonly AgentVibeView[]): AgentVibeEdit[] {
  return edits.flatMap((e): AgentVibeEdit[] => {
    const cur = current[e.index];
    if (!cur) return [];
    const change: AgentVibeEdit = {
      index: e.index,
      ...(e.strength !== undefined && e.strength !== cur.strength ? { strength: e.strength } : {}),
      ...(e.info !== undefined && e.info !== cur.info ? { info: e.info } : {}),
    };
    return Object.keys(change).length > 1 ? [change] : [];
  });
}

// ── 1. 입력 검증 ──

/** 생성 이미지 출처 — 그 씬(type 의 목록)의 지금 이미지 목록에 있는 맨 파일 이름 */
export interface ImageAttachOutput {
  scene: string;
  name: string;
  type: (typeof IMAGE_ATTACH_OUTPUT_TYPES)[number];
}

/**
 * 이미지 출처 — PC 파일 경로, 생성 이미지, 대화에 붙인 이미지(앱 안 대화의 번호 — 2026-12-13) 가운데 하나.
 * 붙인 이미지는 앱 안 대화에서만 읽을 수 있다(실행기의 imageAttachReadAttachment 가 그 입구에서만 있다 — MCP 연결에서는 거부).
 */
export type ImageAttachSource =
  | { path: string; output?: undefined; attachment?: undefined }
  | { output: ImageAttachOutput; path?: undefined; attachment?: undefined }
  | { attachment: number; path?: undefined; output?: undefined };

/** 대화에 붙인 이미지의 번호 상한(shared/agentChat 의 AGENT_CHAT_ATTACHMENT_INDEX_MAX 와 같은 값) */
export const IMAGE_ATTACH_ATTACHMENT_MAX = 9999;
export const IMAGE_ATTACH_ATTACHMENT_ONLY_IN_APP =
  '대화에 붙인 이미지는 SDStudio 앱 안 대화에서만 쓸 수 있습니다 — 이 연결에서는 PC 파일 경로({path})나 생성 이미지({scene, name})를 주세요.';
export const IMAGE_ATTACH_ATTACHMENT_MISSING =
  '그 번호의 이미지가 이 대화에 없습니다 — 사용자가 글에 붙인 이미지의 번호(attachment N)를 쓰세요.';

/** 더할 레퍼런스 하나 — 종류·세기를 주지 않으면 SDStudio 의 새 레퍼런스 기본값 */
export type ImageAttachReference = ImageAttachSource & {
  referenceType?: AgentReferenceType;
  strength?: number;
};

/** 더할 바이브 하나 — 세기·정보 추출을 주지 않으면 SDStudio 의 새 바이브 기본값 */
export type ImageAttachVibe = ImageAttachSource & {
  strength?: number;
  info?: number;
};

/** 이미 붙은 바이브 하나 고치기 — index = 읽기의 번호(더하기 전 목록), 세기·정보 추출 중 하나 이상(화면에 켬끔 칸은 없다) */
export interface ImageAttachVibeEdit {
  index: number;
  strength?: number;
  info?: number;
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
  representativeImage?: ImageAttachSource;
  /** 캐릭터 프리셋의 대표 이미지 비우기(2026-12-12 — 없으면 칸 자체가 없음, 있으면 true 만) */
  clearRepresentativeImage?: true;
  addReferences: ImageAttachReference[];
  /** 고치기(없으면 칸 자체가 없음 — 옛 모양과 같은 값) */
  editReferences?: ImageAttachEdit[];
  /** 바이브 더하기·고치기(2026-12-10 — 없으면 칸 자체가 없음) */
  addVibes?: ImageAttachVibe[];
  editVibes?: ImageAttachVibeEdit[];
  /** 빼기(2026-12-12 — 읽기의 번호, 없으면 칸 자체가 없음) */
  removeReferences?: number[];
  removeVibes?: number[];
}

/** 같은 경로 판정용 열쇠(Windows 는 대소문자·구분자를 가리지 않음) */
const pathKey = (p: string) => p.replace(/\\/g, '/').toLowerCase();

/** 같은 출처 판정용 열쇠(경로는 대소문자·구분자 무시, 생성 이미지는 종류·씬·파일 이름) */
const sourceKey = (s: ImageAttachSource) =>
  s.output
    ? `output\n${s.output.type}\n${s.output.scene}\n${s.output.name}`
    : s.attachment !== undefined
      ? `attachment\n${s.attachment}`
      : `path\n${pathKey(s.path)}`;

/** 결과·문구에 보일 출처(경로는 그대로, 생성 이미지는 { scene, name, type }) */
export function sourceView(s: ImageAttachSource): string | ImageAttachOutput | { attachment: number } {
  if (s.attachment !== undefined) return { attachment: s.attachment };
  return s.output ? { ...s.output } : s.path;
}

/** 칸별 사유 앞에 붙일 출처 글 */
export function sourceLabel(s: ImageAttachSource): string {
  if (s.attachment !== undefined) return `대화에 붙인 이미지 ${s.attachment}`;
  if (!s.output) return s.path;
  return `${s.output.type === 'inpaint' ? '변형 씬' : '씬'} ${s.output.scene} / ${s.output.name}`;
}

function pathOf(value: unknown, where: string): string {
  if (typeof value !== 'string' || value.length === 0 || value.length > IMAGE_ATTACH_PATH_MAX_LENGTH) {
    throw new ActionInputError(`${where}는 1~${IMAGE_ATTACH_PATH_MAX_LENGTH}자의 파일 경로여야 합니다.`);
  }
  return value;
}

const SOURCE_KEYS: readonly string[] = ['path', 'scene', 'name', 'type', 'attachment'];
const REFERENCE_KEYS: readonly string[] = SOURCE_KEYS.concat(['referenceType', 'strength']);
const VIBE_KEYS: readonly string[] = SOURCE_KEYS.concat(['strength', 'info']);
const REFERENCE_TYPE_LIST = AGENT_REFERENCE_TYPES.join('·');
const round2 = (n: number) => Math.round(n * 100) / 100;

/** 생성 이미지의 파일 이름 — 맨 이름만(경로 구분자·상위 폴더 거부). 목록에 있는가는 준비 단계에서 */
function outputNameOf(value: unknown, where: string): string {
  if (typeof value !== 'string' || value.length === 0 || value.length > IMAGE_NAME_MAX_LENGTH) {
    throw new ActionInputError(`${where}.name은 1~${IMAGE_NAME_MAX_LENGTH}자의 이미지 파일 이름이어야 합니다.`);
  }
  if (/[\\/]/.test(value) || value === '.' || value === '..') {
    throw new ActionInputError(`${where}.name은 파일 이름만 씁니다(경로 구분자·상위 폴더 없이 — scene_read의 images가 주는 이름).`);
  }
  return value;
}

/**
 * 출처 꼴 — { path }, { scene, name, type? }, { attachment } 가운데 하나만. 문자열은 경로({ path } 와 같음 — 처음 모양).
 * 모르는 칸은 부르는 쪽이 먼저 걸렀다.
 */
function sourceOf(o: Record<string, unknown>, where: string): ImageAttachSource {
  const hasOutput = o.scene !== undefined || o.name !== undefined || o.type !== undefined;
  if (o.attachment !== undefined) {
    if (o.path !== undefined || hasOutput) {
      throw new ActionInputError(`${where}에는 path(PC 파일)·scene·name(생성 이미지)·attachment(대화에 붙인 이미지) 중 하나만 넣으세요.`);
    }
    const n = o.attachment;
    if (typeof n !== 'number' || !Number.isInteger(n) || n < 1 || n > IMAGE_ATTACH_ATTACHMENT_MAX) {
      throw new ActionInputError(`${where}.attachment는 사용자가 대화에 붙인 이미지의 번호(1 이상의 정수)여야 합니다.`);
    }
    return { attachment: n };
  }
  if (o.path !== undefined) {
    if (o.scene === undefined && o.name === undefined && o.type !== undefined) {
      throw new ActionInputError(`${where}.type은 생성 이미지(scene·name)의 씬 종류입니다 — 레퍼런스 종류는 referenceType에 넣으세요.`);
    }
    if (hasOutput) {
      throw new ActionInputError(`${where}에는 path(PC 파일) 아니면 scene·name(생성 이미지) 중 하나만 넣으세요.`);
    }
    return { path: pathOf(o.path, `${where}.path`) };
  }
  if (!hasOutput) {
    throw new ActionInputError(`${where}.path(PC 파일) 또는 ${where}.scene·name(생성 이미지)을 넣으세요.`);
  }
  const scene = o.scene;
  if (typeof scene !== 'string' || scene.length === 0 || scene.length > SCENE_NAME_MAX_LENGTH) {
    throw new ActionInputError(`${where}.scene은 1~${SCENE_NAME_MAX_LENGTH}자의 씬 이름이어야 합니다(생성 이미지는 scene과 name을 함께).`);
  }
  const name = outputNameOf(o.name, where);
  const type = o.type ?? 'scene';
  if (typeof type !== 'string' || !(IMAGE_ATTACH_OUTPUT_TYPES as readonly string[]).includes(type)) {
    throw new ActionInputError(`${where}.type은 scene·inpaint 중 하나여야 합니다(생략 = scene).`);
  }
  return { output: { scene, name, type: type as ImageAttachOutput['type'] } };
}

/** 객체 항목의 공통 앞부분 — 객체인가·모르는 칸 */
function itemObjectOf(value: unknown, where: string, keys: readonly string[], shape: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new ActionInputError(`${where}는 ${shape}여야 합니다.`);
  }
  const o = value as Record<string, unknown>;
  const extra = Object.keys(o).find((k) => !keys.includes(k));
  if (extra !== undefined) {
    throw new ActionInputError(`${where}에 모르는 칸 「${extra}」가 있습니다 — 쓸 수 있는 칸은 ${keys.join('·')}.`);
  }
  return o;
}

/** 이미지 출처 칸 하나 — 경로 문자열 또는 출처 객체(representative_image·variant[].image 공용) */
export function imageSourceArg(value: unknown, where: string): ImageAttachSource {
  if (typeof value === 'string') return { path: pathOf(value, where) };
  return sourceOf(itemObjectOf(value, where, SOURCE_KEYS, '경로 문자열이나 { path }, { scene, name, type? }, { attachment } 중 하나'), where);
}

/** representative_image — 경로 문자열 또는 출처 객체 */
function representativeOf(value: unknown): ImageAttachSource {
  return imageSourceArg(value, 'representative_image');
}

/**
 * add_references 의 항목 하나. 스키마는 객체만 싣지만 경로 문자열도 받는다(처음 모양 — { path } 와 같음).
 * 여기서는 모양·값의 꼴만 본다 — 「의상」을 받는 모델인가·세기 상한은 모델을 아는 준비 단계에서.
 */
function referenceOf(value: unknown, where: string): ImageAttachReference {
  if (typeof value === 'string') return { path: pathOf(value, where) };
  const o = itemObjectOf(value, where, REFERENCE_KEYS, '{ path, referenceType?, strength? } 또는 { scene, name, type?, referenceType?, strength? }');
  return { ...sourceOf(o, where), ...typeAndStrengthOf(o, where) };
}

/** 바이브 값 하나(세기·정보 추출) — 화면 슬라이더와 같이 0~1, 소수 둘째 자리까지 */
function vibeValueOf(o: Record<string, unknown>, key: 'strength' | 'info', where: string): number | undefined {
  const v = o[key];
  if (v === undefined) return undefined;
  if (typeof v !== 'number' || !Number.isFinite(v) || v < IMAGE_ATTACH_VIBE_VALUE_MIN || v > IMAGE_ATTACH_VIBE_VALUE_MAX) {
    throw new ActionInputError(
      `${where}.${key}는 ${IMAGE_ATTACH_VIBE_VALUE_MIN}~${IMAGE_ATTACH_VIBE_VALUE_MAX}의 수여야 합니다(SDStudio 화면의 바이브 슬라이더와 같은 범위).`,
    );
  }
  return round2(v);
}

function vibeValuesOf(o: Record<string, unknown>, where: string): { strength?: number; info?: number } {
  const strength = vibeValueOf(o, 'strength', where);
  const info = vibeValueOf(o, 'info', where);
  return { ...(strength !== undefined ? { strength } : {}), ...(info !== undefined ? { info } : {}) };
}

/** add_vibes 의 항목 하나(경로 문자열도 받음) */
function vibeOf(value: unknown, where: string): ImageAttachVibe {
  if (typeof value === 'string') return { path: pathOf(value, where) };
  const o = itemObjectOf(value, where, VIBE_KEYS, '{ path, strength?, info? } 또는 { scene, name, type?, strength?, info? }');
  return { ...sourceOf(o, where), ...vibeValuesOf(o, where) };
}

const VIBE_EDIT_KEYS: readonly string[] = ['index', 'strength', 'info'];

/** edit_vibes 의 항목 하나(꼴만 — 번호가 목록 안인가는 준비 단계에서) */
function vibeEditOf(value: unknown, where: string): ImageAttachVibeEdit {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new ActionInputError(`${where}는 { index, strength?, info? }여야 합니다.`);
  }
  const o = value as Record<string, unknown>;
  const extra = Object.keys(o).find((k) => !VIBE_EDIT_KEYS.includes(k));
  if (extra !== undefined) {
    throw new ActionInputError(`${where}에 모르는 칸 「${extra}」가 있습니다 — 쓸 수 있는 칸은 index·strength·info(바이브에는 켬끔이 없고, 빼기는 remove_vibes).`);
  }
  const index = o.index;
  if (typeof index !== 'number' || !Number.isInteger(index) || index < 0) {
    throw new ActionInputError(`${where}.index는 0 이상의 정수여야 합니다(읽기의 바이브 번호).`);
  }
  const values = vibeValuesOf(o, where);
  if (values.strength === undefined && values.info === undefined) {
    throw new ActionInputError(`${where}에 편집할 칸이 없습니다 — strength·info 중 하나 이상을 넣으세요.`);
  }
  return { index, ...values };
}

/** 배열 칸의 공통 꼴(1개 이상·상한) */
function listOf(obj: Record<string, unknown>, key: string, max: number): unknown[] | undefined {
  const list = obj[key];
  if (list === undefined) return undefined;
  if (!Array.isArray(list) || list.length === 0) {
    throw new ActionInputError(`${key}는 항목 1개 이상의 배열이어야 합니다(필요 없으면 빼세요).`);
  }
  if (list.length > max) {
    throw new ActionInputError(`${key}는 한 번에 ${max}개까지입니다. 나눠서 부르세요.`);
  }
  return list;
}

/** 종류·세기 칸의 꼴(붙이기·고치기 공용) — 세기는 화면 슬라이더와 같이 소수 둘째 자리까지 */
function typeAndStrengthOf(o: Record<string, unknown>, where: string): { referenceType?: AgentReferenceType; strength?: number } {
  const rawType = o.referenceType;
  if (rawType !== undefined && (typeof rawType !== 'string' || !(AGENT_REFERENCE_TYPES as readonly string[]).includes(rawType))) {
    throw new ActionInputError(`${where}.referenceType은 ${REFERENCE_TYPE_LIST} 중 하나여야 합니다.`);
  }
  const rawStrength = o.strength;
  if (rawStrength !== undefined && (typeof rawStrength !== 'number' || !Number.isFinite(rawStrength) || rawStrength < 0)) {
    throw new ActionInputError(`${where}.strength는 0 이상의 수여야 합니다.`);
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
    throw new ActionInputError(`${where}는 { index, referenceType?, strength?, enabled? }여야 합니다.`);
  }
  const o = value as Record<string, unknown>;
  const extra = Object.keys(o).find((k) => !EDIT_KEYS.includes(k));
  if (extra !== undefined) {
    throw new ActionInputError(`${where}에 모르는 칸 「${extra}」가 있습니다 — 쓸 수 있는 칸은 index·referenceType·strength·enabled(빼기는 remove_references, path 바꾸기는 없음).`);
  }
  const index = o.index;
  if (typeof index !== 'number' || !Number.isInteger(index) || index < 0) {
    throw new ActionInputError(`${where}.index는 0 이상의 정수여야 합니다(읽기의 레퍼런스 번호).`);
  }
  if (o.enabled !== undefined && typeof o.enabled !== 'boolean') {
    throw new ActionInputError(`${where}.enabled는 true·false여야 합니다.`);
  }
  const ts = typeAndStrengthOf(o, where);
  if (ts.referenceType === undefined && ts.strength === undefined && o.enabled === undefined) {
    throw new ActionInputError(`${where}에 편집할 칸이 없습니다 — referenceType·strength·enabled 중 하나 이상을 넣으세요.`);
  }
  return { index, ...ts, ...(o.enabled !== undefined ? { enabled: o.enabled as boolean } : {}) };
}

/**
 * remove_references·remove_vibes — 읽기의 번호 목록(꼴만 — 목록 안인가는 준비 단계에서). 번호 정수 또는 { index }(edit_* 항목과 같은 꼴)를
 * 받는다. 같은 번호 두 번·같은 번호를 edit 에도 넣은 것은 거부.
 */
function removalListOf(obj: Record<string, unknown>, key: 'remove_references' | 'remove_vibes', edited: readonly { index: number }[]): number[] {
  const editKey = key === 'remove_references' ? 'edit_references' : 'edit_vibes';
  const indices = (listOf(obj, key, IMAGE_ATTACH_EDITS_MAX) ?? []).map((v, i): number => {
    const raw = v && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length === 1 ? (v as Record<string, unknown>).index : v;
    if (typeof raw !== 'number' || !Number.isInteger(raw) || raw < 0) {
      throw new ActionInputError(`${key}[${i}]는 0 이상의 정수(읽기의 번호)여야 합니다.`);
    }
    return raw;
  });
  const twice = indices.find((n, i) => indices.indexOf(n) !== i);
  if (twice !== undefined) throw new ActionInputError(`${key}에 같은 번호(${twice})를 두 번 넣었습니다.`);
  const both = indices.find((n) => edited.some((e) => e.index === n));
  if (both !== undefined) {
    throw new ActionInputError(`${both} 번을 ${editKey}와 ${key}에 함께 넣었습니다 — 뺄 항목은 편집하지 않습니다. 하나만 남기세요.`);
  }
  return indices;
}

export function parseImageAttach(args: unknown): ImageAttachInput {
  const obj = readArgs(args, [
    'revision',
    'character_preset',
    'representative_image',
    'clear_representative_image',
    'add_references',
    'edit_references',
    'remove_references',
    'add_vibes',
    'edit_vibes',
    'remove_vibes',
  ]);
  const revision = itemString(obj, 'revision', '입력', REVISION_MAX_LENGTH, { required: true, nonEmpty: true }) as string;
  const characterPreset = itemString(obj, 'character_preset', '입력', CHARACTER_PRESET_NAME_MAX_LENGTH, { nonEmpty: true });
  const representativeImage = obj.representative_image === undefined ? undefined : representativeOf(obj.representative_image);
  const clearRaw = obj.clear_representative_image;
  if (clearRaw !== undefined && clearRaw !== true) {
    throw new ActionInputError('clear_representative_image는 true만 넣습니다(비우지 않으려면 칸을 빼세요).');
  }
  const clearRepresentativeImage = clearRaw === true;
  const addReferences: ImageAttachReference[] = (listOf(obj, 'add_references', IMAGE_ATTACH_REFERENCES_MAX) ?? []).map((p, i) =>
    referenceOf(p, `add_references[${i}]`),
  );
  const editReferences: ImageAttachEdit[] = (listOf(obj, 'edit_references', IMAGE_ATTACH_EDITS_MAX) ?? []).map((e, i) =>
    editOf(e, `edit_references[${i}]`),
  );
  const twice = editReferences.find((e, i) => editReferences.findIndex((q) => q.index === e.index) !== i);
  if (twice !== undefined) {
    throw new ActionInputError(`edit_references에 같은 index(${twice.index})를 두 번 넣었습니다 — 한 항목에 편집할 칸을 모아 주세요.`);
  }
  const addVibes: ImageAttachVibe[] = (listOf(obj, 'add_vibes', IMAGE_ATTACH_VIBES_MAX) ?? []).map((v, i) => vibeOf(v, `add_vibes[${i}]`));
  const editVibes: ImageAttachVibeEdit[] = (listOf(obj, 'edit_vibes', IMAGE_ATTACH_EDITS_MAX) ?? []).map((e, i) =>
    vibeEditOf(e, `edit_vibes[${i}]`),
  );
  const twiceVibe = editVibes.find((e, i) => editVibes.findIndex((q) => q.index === e.index) !== i);
  if (twiceVibe !== undefined) {
    throw new ActionInputError(`edit_vibes에 같은 index(${twiceVibe.index})를 두 번 넣었습니다 — 한 항목에 편집할 칸을 모아 주세요.`);
  }
  const removeReferences = removalListOf(obj, 'remove_references', editReferences);
  const removeVibes = removalListOf(obj, 'remove_vibes', editVibes);
  if (
    representativeImage === undefined &&
    !clearRepresentativeImage &&
    addReferences.length === 0 &&
    editReferences.length === 0 &&
    removeReferences.length === 0 &&
    addVibes.length === 0 &&
    editVibes.length === 0 &&
    removeVibes.length === 0
  ) {
    throw new ActionInputError(
      'representative_image·add_references·edit_references·remove_references·add_vibes·edit_vibes·remove_vibes 중 하나 이상을 넣으세요(캐릭터 프리셋의 대표 이미지를 비우려면 clear_representative_image: true).',
    );
  }
  if (clearRepresentativeImage && representativeImage !== undefined) {
    throw new ActionInputError('representative_image(바꾸기)와 clear_representative_image(비우기)는 함께 쓰지 않습니다 — 하나만 남기세요.');
  }
  if (clearRepresentativeImage && characterPreset === undefined) {
    throw new ActionInputError('clear_representative_image는 character_preset과 함께만 씁니다(공용 설정에는 대표 이미지가 없습니다).');
  }
  if (representativeImage !== undefined && characterPreset === undefined) {
    throw new ActionInputError('representative_image는 character_preset과 함께만 씁니다(공용 설정에는 대표 이미지가 없습니다).');
  }
  // 같은 그림을 대표 이미지·레퍼런스·바이브에 함께 쓰는 것은 받는다(화면의 「바이브/레퍼런스에서 선택」과 같은 쓰임). 레퍼런스끼리도 종류가
  // 다르면 받는다(같은 그림을 캐릭터와 의상으로) — 같은 출처를 같은 종류로 두 번 넣은 것, 바이브에 같은 출처를 두 번 넣은 것만 실수로 보고
  // 거부한다.
  const refKey = (r: ImageAttachReference) => `${sourceKey(r)}\n${r.referenceType ?? ''}`;
  const dup = addReferences.find((r, i) => addReferences.findIndex((q) => refKey(q) === refKey(r)) !== i);
  if (dup !== undefined) {
    throw new ActionInputError(`add_references에 같은 ${dup.output ? '이미지' : '경로'}를 같은 종류로 두 번 넣었습니다: ${sourceLabel(dup)}`);
  }
  const dupVibe = addVibes.find((v, i) => addVibes.findIndex((q) => sourceKey(q) === sourceKey(v)) !== i);
  if (dupVibe !== undefined) {
    throw new ActionInputError(`add_vibes에 같은 ${dupVibe.output ? '이미지' : '경로'}를 두 번 넣었습니다: ${sourceLabel(dupVibe)}`);
  }
  return {
    revision,
    ...(characterPreset !== undefined ? { characterPreset } : {}),
    ...(representativeImage !== undefined ? { representativeImage } : {}),
    ...(clearRepresentativeImage ? { clearRepresentativeImage: true as const } : {}),
    addReferences,
    ...(editReferences.length > 0 ? { editReferences } : {}),
    ...(addVibes.length > 0 ? { addVibes } : {}),
    ...(editVibes.length > 0 ? { editVibes } : {}),
    ...(removeReferences.length > 0 ? { removeReferences } : {}),
    ...(removeVibes.length > 0 ? { removeVibes } : {}),
  };
}

/** 이 호출이 바이브를 건드리는가 */
const touchesVibes = (input: ImageAttachInput) =>
  (input.addVibes?.length ?? 0) > 0 || (input.editVibes?.length ?? 0) > 0 || (input.removeVibes?.length ?? 0) > 0;
/** 이 호출이 레퍼런스를 건드리는가 */
const touchesReferences = (input: ImageAttachInput) =>
  input.addReferences.length > 0 || (input.editReferences?.length ?? 0) > 0 || (input.removeReferences?.length ?? 0) > 0;

// ── 2. 준비(동기 — 파일을 읽기 전에 거를 것 전부) ──

export type ImageAttachTarget =
  | { kind: 'preset'; name: string }
  | { kind: 'shared'; workflowType: string; title: string; field: string; vibeField?: string };

interface TargetCheck {
  target: ImageAttachTarget;
  /** 지금 개정 번호(대조 통과한 값) */
  revision: string;
  /** 프리셋 대상이 지금 적용 중인가 */
  applied: boolean;
  /** edit_references 가운데 지금 값과 다른 칸만(대입 요청의 edits) */
  changes: AgentReferenceEdit[];
  /** edit_vibes 가운데 지금 값과 다른 칸만(대입 요청의 vibeEdits) */
  vibeChanges: AgentVibeEdit[];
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
        `이 프로젝트(${session.name})의 캐릭터 프리셋 목록에 없습니다. preset_read(characterPresets: true)로 이름을 확인하세요.`,
      );
    } else if (input.clearRepresentativeImage && !snap.presets.some((p) => p.name === name && p.hasImage)) {
      add('clear_representative_image', imageAttachNoRepresentative(name));
    }
    const label = model ? deps.modelLabel(model.version) : undefined;
    problems = problems.concat(referenceOptionProblems(input.addReferences, model, label));
    const views = snap.presets.find((p) => p.name === name)?.references ?? [];
    const edits = input.editReferences ?? [];
    // 바이브(캐릭터 프리셋 편집기의 바이브 칸 — 화면이 모델로 잠그지 않으므로 모델 판정 없음, 번호만)
    const vibeViews = snap.presets.find((p) => p.name === name)?.vibeItems ?? [];
    const vibeEdits = input.editVibes ?? [];
    // 프리셋이 없으면 위에서 이미 알렸다 — 번호 판정은 프리셋이 있을 때만
    if (snap.presets.some((p) => p.name === name)) {
      if (edits.length > 0) problems = problems.concat(referenceEditProblems(edits, views, false, model, label));
      if (vibeEdits.length > 0) problems = problems.concat(vibeEditProblems(vibeEdits, vibeViews));
      problems = problems
        .concat(removalProblems('remove_references', input.removeReferences ?? [], views, false))
        .concat(removalProblems('remove_vibes', input.removeVibes ?? [], vibeViews, false));
    }
    if (problems.length > 0) return { ok: false, problems };
    return {
      ok: true,
      check: {
        target: { kind: 'preset', name },
        revision: current,
        applied: snap.applied.includes(name),
        changes: referenceEditChanges(edits, views),
        vibeChanges: vibeEditChanges(vibeEdits, vibeViews),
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
      `지금 선택한 작업 종류(「${def?.title ?? sel.workflowType}」)의 공용 설정에는 레퍼런스 칸이 없습니다(이미지생성 작업 종류만 — 변형 씬은 범위 밖). 캐릭터 프리셋에 붙이려면 character_preset을 넣으세요.`,
    );
    return { ok: false, problems };
  }
  const vibes = touchesVibes(input);
  const vibeField = vibes ? def.sharedVars.find((v) => v.type === 'vibeSet') : undefined;
  if (vibes && !vibeField) {
    add('공용 설정', `지금 선택한 작업 종류(「${def.title}」)의 공용 설정에는 바이브 칸이 없습니다.`);
    return { ok: false, problems };
  }
  const resolved = resolvePresetTarget(session, deps, { workflow: undefined, name: undefined });
  if (!resolved.ok) {
    const first = resolved.error.content?.[0];
    const text = first?.type === 'text' ? first.text : undefined;
    add('공용 설정', typeof text === 'string' ? text : '지금 선택한 사전 세팅을 찾지 못했습니다.');
    return { ok: false, problems };
  }
  const t = resolved.target;
  const list = t.shared ? t.shared[field.name] : undefined;
  if (!Array.isArray(list)) {
    add('공용 설정', '공용 설정의 레퍼런스 칸을 찾지 못했습니다. SDStudio에서 사전 세팅 편집기를 한 번 연 뒤 다시 시도하세요.');
  }
  const views = Array.isArray(list) ? referenceViewsOf(list) : [];
  const edits = input.editReferences ?? [];
  const changes = referenceEditChanges(edits, views);
  const vibeList = vibeField && t.shared ? t.shared[vibeField.name] : undefined;
  if (vibes && !Array.isArray(vibeList)) {
    add('공용 설정', '공용 설정의 바이브 칸을 찾지 못했습니다. SDStudio에서 사전 세팅 편집기를 한 번 연 뒤 다시 시도하세요.');
  }
  const vibeViews = Array.isArray(vibeList) ? vibeViewsOf(vibeList) : [];
  const vibeEdits = input.editVibes ?? [];
  const current = presetRevisionOfTarget(session, t);
  const bad = revisionProblem(input.revision, current);
  if (bad) add('사전 세팅', bad);
  if (!model) add('모델', '생성 모델을 확인하지 못해 붙이지 않았습니다. SDStudio의 문제일 수 있으니 사용자에게 알려 주세요.');
  // 모델을 못 읽었으면 위에서 이미 알렸다 — 아래 판정은 모델이 있을 때만
  else {
    const label = deps.modelLabel(model.version);
    // 레퍼런스 판정은 레퍼런스를 건드리는 호출만(바이브만이면 레퍼런스를 받지 않는 V4 에서도 된다 — 화면과 같음)
    if (touchesReferences(input)) {
      if (!model.supported) add('모델', imageAttachModelReason(model, label));
      else {
        problems = problems.concat(referenceOptionProblems(input.addReferences, model, label));
        if (edits.length > 0 && Array.isArray(list)) problems = problems.concat(referenceEditProblems(edits, views, true, model, label));
        if (Array.isArray(list)) problems = problems.concat(removalProblems('remove_references', input.removeReferences ?? [], views, true));
      }
    }
    // 바이브 판정(화면의 바이브 버튼 잠금과 같음 — 이 호출 뒤의 레퍼런스로 셈)
    if (vibes) {
      const lock = !model.vibe
        ? undefined
        : !model.vibe.supported
          ? 'no-vibe'
          : model.vibe.exclusiveWithReferences &&
              activeReferencesAfter(views, changes, input.addReferences, model, input.removeReferences ?? []) > 0
            ? 'references'
            : undefined;
      if (!model.vibe) add('모델', IMAGE_ATTACH_VIBE_NO_MODEL);
      else if (lock) add('모델', imageAttachVibeLockReason(lock, label ?? model.version));
      else if (Array.isArray(vibeList)) {
        if (vibeEdits.length > 0) problems = problems.concat(vibeEditProblems(vibeEdits, vibeViews));
        problems = problems.concat(removalProblems('remove_vibes', input.removeVibes ?? [], vibeViews, true));
      }
    }
  }
  if (problems.length > 0) return { ok: false, problems };
  return {
    ok: true,
    check: {
      target: {
        kind: 'shared',
        workflowType: t.type,
        title: t.def.title,
        field: field.name,
        ...(vibeField ? { vibeField: vibeField.name } : {}),
      },
      revision: current,
      applied: false,
      changes,
      vibeChanges: vibeEditChanges(vibeEdits, vibeViews),
    },
  };
}

/**
 * 생성 이미지 출처 확인(준비 때만 — 동기, 부작용 없는 읽기 deps.getOutputs). 씬이 그 종류 목록에 있고, 파일 이름이 그 씬의 지금 이미지 목록
 * (사람 화면의 보이는 목록 — 휴지통의 것은 없음)에 있어야 한다. 실행기에 생성 이미지 읽기가 없으면 사유.
 */
export function outputSourceProblems(session: AgentSessionView, deps: AgentReadDeps, input: ImageAttachInput): WriteProblem[] {
  const slots = slotsOf(input).filter((s) => s.source.output);
  if (slots.length === 0) return [];
  if (!deps.writer?.imageAttachReadOutput) return [{ item: '생성 이미지', reason: NO_WRITER }];
  return slots.flatMap((slot): WriteProblem[] => {
    const out = slot.source.output as ImageAttachOutput;
    const scene = outputSceneOf(session, out);
    const item = `${slot.where} 「${sourceLabel(slot.source)}」`;
    if (!scene) {
      return [{ item, reason: `${out.type === 'inpaint' ? '변형 씬(type inpaint)' : '씬(type scene)'} 목록에 「${out.scene}」이(가) 없습니다.` }];
    }
    if (!deps.getOutputs(session, scene).includes(out.name)) {
      return [
        {
          item,
          reason: `씬 「${out.scene}」의 지금 이미지 목록에 「${out.name}」이(가) 없습니다(휴지통의 이미지는 쓰지 않음). scene_read의 images로 이름을 확인하세요.`,
        },
      ];
    }
    return [];
  });
}

/** 생성 이미지 출처의 씬(없으면 undefined) */
function outputSceneOf(session: AgentSessionView, out: ImageAttachOutput): AgentSceneView | undefined {
  const map = out.type === 'scene' ? session.scenes : session.inpaints;
  return map.get(out.scene) as AgentSceneView | undefined;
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
  // 생성 이미지 출처는 준비 때만 본다(재확인에서는 보지 않음 — 읽은 뒤 원본이 지워져도 이미 읽은 것으로 붙인다)
  const sources = outputSourceProblems(session, deps, input);
  if (!checked.ok || sources.length > 0) {
    return { ok: false, result: refusal(ALL_OR_NOTHING_HEAD, (checked.ok ? [] : checked.problems).concat(sources)) };
  }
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
  /** 경로 그대로, 생성 이미지는 { scene, name, type } */
  source: string | ImageAttachOutput | { attachment: number };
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
  vibes?: (AttachedImage & { strength: number; info: number })[];
  editedVibes?: readonly { index: number; strength: number; info: number }[];
  vibeCount?: number;
}

/** 무엇인가 붙이는가(대표 이미지·더하기) — 아니면 고치기만 */
const attaching = (input: ImageAttachInput) =>
  input.representativeImage !== undefined || input.addReferences.length > 0 || (input.addVibes?.length ?? 0) > 0;
/** 빼는 수(레퍼런스·바이브) */
const removalCounts = (input: ImageAttachInput) => [input.removeReferences?.length ?? 0, input.removeVibes?.length ?? 0] as const;
const removing = (input: ImageAttachInput) => removalCounts(input)[0] + removalCounts(input)[1] > 0;
const planHasChanges = (plan: { input: ImageAttachInput; changes: readonly AgentReferenceEdit[]; vibeChanges: readonly AgentVibeEdit[] }) =>
  attaching(plan.input) || removing(plan.input) || plan.input.clearRepresentativeImage === true || plan.changes.length > 0 || plan.vibeChanges.length > 0;

const errText = (e: unknown): string => (e instanceof Error && e.message ? e.message : typeof e === 'string' && e ? e : '알 수 없는 오류');

function labelOf(deps: AgentReadDeps, plan: ImageAttachPlan): string {
  const fn = deps.writer?.undoLabels.imageAttach;
  if (!fn) return '';
  const adding = attaching(plan.input);
  const [refRemoves, vibeRemoves] = removalCounts(plan.input);
  return fn(
    plan.target.kind === 'preset' ? plan.target.name : null,
    plan.input.addReferences.length,
    adding ? 0 : plan.changes.length,
    plan.input.addVibes?.length ?? 0,
    adding ? 0 : plan.vibeChanges.length,
    adding ? 0 : refRemoves,
    adding ? 0 : vibeRemoves,
    adding ? false : plan.input.clearRepresentativeImage === true,
  );
}

function assignReasonText(out: Extract<AgentImageAttachRunOutcome, { ok: false }>): string {
  switch (out.reason) {
    case 'gone':
      return '붙일 대상(캐릭터 프리셋 또는 공용 설정의 레퍼런스·바이브 칸)이 그사이 없어졌습니다 — 다시 읽고 시도하세요.';
    case 'not-current':
      return '대상 프로젝트가 지금 창의 프로젝트가 아닙니다 — 다시 읽고 시도하세요.';
    case 'shrank':
      return '대입 중 있던 프리셋이나 레퍼런스·바이브 항목이 빠져 통째로 되돌렸습니다(이 도구는 remove_* 로 선택한 항목 밖은 빼지 않습니다). SDStudio의 문제이니 사용자에게 알려 주세요.';
    default:
      return `대입 중 오류: ${out.detail ?? '알 수 없음'}`;
  }
}

interface ReadSlot {
  where: string;
  source: ImageAttachSource;
  kind: 'representative' | 'reference' | 'vibe';
  /** 레퍼런스 자리면 그 항목(종류·세기를 대입 요청에 싣는다) */
  ref?: ImageAttachReference;
  /** 바이브 자리면 그 항목(세기·정보 추출을 대입 요청에 싣는다) */
  vibe?: ImageAttachVibe;
}

/** 읽을 자리 — 대표 이미지 → 레퍼런스 → 바이브 순서 */
function slotsOf(input: ImageAttachInput): ReadSlot[] {
  const head: ReadSlot[] =
    input.representativeImage !== undefined
      ? [{ where: 'representative_image', source: input.representativeImage, kind: 'representative' }]
      : [];
  return head
    .concat(input.addReferences.map((ref, i) => ({ where: `add_references[${i}]`, source: ref, kind: 'reference' as const, ref })))
    .concat((input.addVibes ?? []).map((vibe, i) => ({ where: `add_vibes[${i}]`, source: vibe, kind: 'vibe' as const, vibe })));
}

/** 출처 하나 읽기·검사(바깥 파일·생성 이미지 — variant 의 원본 이미지도 같은 길). 던지지 않는다. */
export async function readOne(w: AgentWriteOps, session: AgentSessionView, source: ImageAttachSource): Promise<AgentImageReadOutcome> {
  try {
    // 첫 await 전에 읽기를 시작한다(executeAsyncWrite 규칙 1)
    if (source.attachment !== undefined) {
      // 앱 안 대화의 입구에서만 있는 기능(그 밖의 연결에서는 unsupported)
      const readAttachment = w.imageAttachReadAttachment;
      if (!readAttachment) return { ok: false, reason: 'unsupported' };
      return await readAttachment(source.attachment, IMAGE_ATTACH_MAX_BYTES);
    }
    if (!source.output) return await (w.imageAttachRead as NonNullable<AgentWriteOps['imageAttachRead']>)(source.path, IMAGE_ATTACH_MAX_BYTES);
    const read = w.imageAttachReadOutput;
    const scene = outputSceneOf(session, source.output);
    if (!read) return { ok: false, reason: 'unsupported' };
    if (!scene) return { ok: false, reason: 'missing' };
    return await read(session, scene, source.output.name, IMAGE_ATTACH_MAX_BYTES);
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
    const out = await readOne(w, plan.session, slot.source);
    if (out.ok) read = read.concat([{ slot, out }]);
    else
      problems = problems.concat([
        { item: `${slot.where} 「${sourceLabel(slot.source)}」`, reason: imageSourceReadReasonText(out, slot.source) },
      ]);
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
        [{ item: `${r.slot.where} 「${sourceLabel(r.slot.source)}」`, reason: `저장 중 오류: ${errText(e)}` }],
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
  const vibes = stored.filter((s) => s.slot.kind === 'vibe');
  const assign: AgentImageAttachAssign = {
    target:
      plan.target.kind === 'preset'
        ? { kind: 'preset', name: plan.target.name }
        : {
            kind: 'shared',
            workflowType: plan.target.workflowType,
            field: plan.target.field,
            ...(plan.target.vibeField !== undefined ? { vibeField: plan.target.vibeField } : {}),
          },
    ...(rep ? { representativeImage: rep.path } : {}),
    ...(plan.input.clearRepresentativeImage ? { clearRepresentativeImage: true } : {}),
    references: refs.map((s) => ({
      path: s.path,
      srcWidth: s.srcWidth,
      srcHeight: s.srcHeight,
      ...(s.slot.ref?.referenceType !== undefined ? { referenceType: s.slot.ref.referenceType } : {}),
      ...(s.slot.ref?.strength !== undefined ? { strength: s.slot.ref.strength } : {}),
      ...sourceNameOf(s.slot.source),
    })),
    modelVersion: plan.model?.version ?? '',
    ...(plan.changes.length > 0 ? { edits: plan.changes } : {}),
    ...(vibes.length > 0
      ? {
          vibes: vibes.map((s) => ({
            path: s.path,
            ...sourceNameOf(s.slot.source),
            ...(s.slot.vibe?.strength !== undefined ? { strength: s.slot.vibe.strength } : {}),
            ...(s.slot.vibe?.info !== undefined ? { info: s.slot.vibe.info } : {}),
          })),
        }
      : {}),
    ...(plan.vibeChanges.length > 0 ? { vibeEdits: plan.vibeChanges } : {}),
    ...(plan.input.removeReferences ? { removeReferences: plan.input.removeReferences } : {}),
    ...(plan.input.removeVibes ? { removeVibes: plan.input.removeVibes } : {}),
  };
  const out = (w.imageAttachAssign as NonNullable<AgentWriteOps['imageAttachAssign']>)(plan.session, assign, labelOf(deps, plan));
  if (!out.ok) return fail(`${ASSIGN_FAILED_HEAD} ${IMAGE_ATTACH_FILES_LEFT}`, [{ item: '대입', reason: assignReasonText(out) }], true);
  const imageOf = (s: (typeof stored)[number]): AttachedImage => ({
    source: sourceView(s.slot.source),
    width: s.out.width,
    height: s.out.height,
    bytes: s.out.bytes,
  });
  const touchedVibes = vibes.length > 0 || plan.vibeChanges.length > 0 || (plan.input.removeVibes?.length ?? 0) > 0;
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
    vibes: vibes.map((s, i) => ({ ...imageOf(s), strength: out.addedVibes?.[i]?.strength ?? 0, info: out.addedVibes?.[i]?.info ?? 0 })),
    ...(out.editedVibes && out.editedVibes.length > 0 ? { editedVibes: out.editedVibes } : {}),
    ...(touchedVibes && out.vibeCount !== undefined ? { vibeCount: out.vibeCount } : {}),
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
    // 바이브를 더하거나 정보 추출 값을 바꾸면(다시 인코딩) 사실 한 줄만
    ...((plan.input.addVibes?.length ?? 0) > 0 || plan.vibeChanges.some((c) => c.info !== undefined) ? [IMAGE_ATTACH_VIBE_NOTE] : []),
    ...(removing(plan.input) ? [IMAGE_ATTACH_REMOVE_NOTE] : []),
    ...(plan.input.clearRepresentativeImage ? [IMAGE_ATTACH_CLEAR_NOTE] : []),
  ];
}

/** 붙인 뒤의 새 개정 번호(대상이 읽기에서 받는 번호와 같은 재료) */
function newRevisionOf(deps: AgentReadDeps, plan: ImageAttachPlan): string | null {
  if (plan.target.kind === 'preset') return characterPresetRevisionOf(plan.session);
  const t = resolvePresetTarget(plan.session, deps, { workflow: undefined, name: undefined });
  return t.ok ? presetRevisionOfTarget(plan.session, t.target) : null;
}

/** 미리보기에 되돌려 보일 항목 — 입력과 같은 꼴(생성 이미지 출처는 scene·name·type 을 펼침) */
function inputFormOf<T extends ImageAttachSource>(item: T): Record<string, unknown> {
  const { output, ...rest } = item;
  return output ? { ...output, ...rest } : rest;
}

function previewImageAttach(plan: ImageAttachPlan): AgentToolResult {
  return sizedPreview({
    ok: true,
    preview: true,
    note: PREVIEW_NOTE,
    project: plan.session.name,
    target: targetView(plan),
    ...(plan.input.representativeImage !== undefined ? { representativeImage: sourceView(plan.input.representativeImage) } : {}),
    ...(plan.input.clearRepresentativeImage ? { clearRepresentativeImage: true } : {}),
    ...(plan.input.addReferences.length > 0 ? { addReferences: plan.input.addReferences.map(inputFormOf) } : {}),
    // 고치기는 지금 값과 다른 칸만(같은 값은 빠짐)
    ...(plan.input.editReferences ? { editReferences: plan.changes } : {}),
    ...(plan.input.addVibes ? { addVibes: plan.input.addVibes.map(inputFormOf) } : {}),
    ...(plan.input.editVibes ? { editVibes: plan.vibeChanges } : {}),
    ...(plan.input.removeReferences ? { removeReferences: plan.input.removeReferences } : {}),
    ...(plan.input.removeVibes ? { removeVibes: plan.input.removeVibes } : {}),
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
    // 비운 대표 이미지(대입이 성공했으면 비었다 — 파일은 남음)
    ...(plan.input.clearRepresentativeImage ? { representativeImageCleared: true } : {}),
    ...(outcome.references && outcome.references.length > 0 ? { addedReferences: outcome.references } : {}),
    ...(outcome.edited && outcome.edited.length > 0 ? { editedReferences: outcome.edited } : {}),
    // 뺀 항목 = 읽기의 번호(입력 그대로 — 대입이 성공했으면 모두 빠졌다)
    ...(plan.input.removeReferences ? { removedReferences: plan.input.removeReferences } : {}),
    referenceCount: outcome.referenceCount ?? 0,
    ...(outcome.vibes && outcome.vibes.length > 0 ? { addedVibes: outcome.vibes } : {}),
    ...(outcome.editedVibes && outcome.editedVibes.length > 0 ? { editedVibes: outcome.editedVibes } : {}),
    ...(plan.input.removeVibes ? { removedVibes: plan.input.removeVibes } : {}),
    ...(outcome.vibeCount !== undefined ? { vibeCount: outcome.vibeCount } : {}),
    revision: newRevisionOf(ctx.deps, plan),
    undo: attaching(plan.input) ? { label: labelOf(ctx.deps, plan), note: IMAGE_ATTACH_UNDO_NOTE } : { label: labelOf(ctx.deps, plan) },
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
      changedCount:
        (plan.input.representativeImage !== undefined || plan.input.clearRepresentativeImage ? 1 : 0) +
        plan.input.addReferences.length +
        plan.changes.length +
        (plan.input.addVibes?.length ?? 0) +
        plan.vibeChanges.length +
        removalCounts(plan.input)[0] +
        removalCounts(plan.input)[1],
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

/** 붙이는 항목에 적을 원래 이름(읽기의 source 로 나온다) — 생성 이미지 = 씬 이름/파일 이름, PC 파일 = 파일 이름만 */
function sourceNameOf(source: ImageAttachSource): { srcName?: string } {
  if (source.attachment !== undefined) return { srcName: `대화에 붙인 이미지 ${source.attachment}` };
  const name = source.output ? attachedNameOfOutput(source.output.scene, source.output.name) : attachedNameOfFile(source.path);
  return name ? { srcName: name } : {};
}

// ── 5. 행동 정의 ──

export const IMAGE_ATTACH_DESCRIPTION =
  '이미지를 프로젝트로 복사해 붙임(원본은 그대로). 이미지 = {path}(PC의 절대 경로, PNG·JPEG·WebP, 20MB 이하), {scene, name, type?}(생성 이미지, 이름은 scene_read의 images), {attachment}(앱 안 대화에 붙인 이미지의 번호) 중 하나. character_preset = 이 프로젝트의 캐릭터 프리셋(representative_image = 대표 이미지 교체), 생략 = 선택한 작업 종류의 공용 설정. add_references·add_vibes는 뒤에 더하고, edit_references(종류·강도·켬끔)·edit_vibes(강도·정보 추출)는 편집, remove_references·remove_vibes는 목록에서만 뺌(파일은 남음). 번호는 읽기의 것(편집 → 빼기 → 더하기 순, 같은 번호를 편집하고 빼면 거부). revision = character_preset이 있으면 preset_read(characterPresets: true)의, 없으면 preset_read의 것. 변형 씬의 원본 이미지·마스크·Focused 영역은 inpaint_image.';

const PATH_PROP = () => ({ type: 'string', minLength: 1, maxLength: IMAGE_ATTACH_PATH_MAX_LENGTH });
/** 출처 칸(경로 아니면 생성 이미지 — 「둘 중 하나」는 파싱이 본다, 스키마에 oneOf 를 싣지 않음) */
const SOURCE_PROPS = () => ({
  path: PATH_PROP(),
  scene: { type: 'string', minLength: 1, maxLength: SCENE_NAME_MAX_LENGTH },
  name: { type: 'string', minLength: 1, maxLength: IMAGE_NAME_MAX_LENGTH },
  type: { type: 'string', enum: IMAGE_ATTACH_OUTPUT_TYPES.slice() },
  attachment: { type: 'integer', minimum: 1 },
});
const VIBE_VALUE_PROP = () => ({ type: 'number', minimum: IMAGE_ATTACH_VIBE_VALUE_MIN, maximum: IMAGE_ATTACH_VIBE_VALUE_MAX });
// 스키마에는 객체 꼴만 싣는다(파싱은 경로 문자열도 받음 — representativeOf·referenceOf·vibeOf)
const REFERENCE_PROP = () => ({
  type: 'object',
  properties: {
    ...SOURCE_PROPS(),
    referenceType: {
      type: 'string',
      enum: AGENT_REFERENCE_TYPES.slice(),
      description: '종류. 생략 = SDStudio의 새 레퍼런스 기본값. costume(의상)은 받는 모델에서만.',
    },
    strength: { type: 'number', minimum: 0, description: '강도. 생략 = SDStudio의 기본값. 상한은 모델마다 다름.' },
  },
  additionalProperties: false,
});
const VIBE_PROP = () => ({
  type: 'object',
  properties: { ...SOURCE_PROPS(), strength: VIBE_VALUE_PROP(), info: VIBE_VALUE_PROP() },
  additionalProperties: false,
});

const UNIT_PROP = () => ({ type: 'number', minimum: 0, maximum: 1 });
/** remove_references·remove_vibes — 읽기의 번호(파싱은 { index } 꼴도 받음) */
const REMOVE_PROP = () => ({ type: 'array', minItems: 1, maxItems: IMAGE_ATTACH_EDITS_MAX, items: { type: 'integer', minimum: 0 } });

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
      representative_image: { type: 'object', properties: SOURCE_PROPS(), additionalProperties: false },
      clear_representative_image: {
        type: 'boolean',
        description: 'true = character_preset의 대표 이미지를 비움(파일은 남고 되돌리기로 돌아옴). representative_image와 함께 쓰지 않음.',
      },
      add_references: { type: 'array', minItems: 1, maxItems: IMAGE_ATTACH_REFERENCES_MAX, items: REFERENCE_PROP() },
      edit_references: {
        type: 'array',
        minItems: 1,
        maxItems: IMAGE_ATTACH_EDITS_MAX,
        description: '대상 목록 읽기의 references·items 번호(add_references로 더하기 전). 종류·강도·켬끔 중 하나 이상.',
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
      remove_references: REMOVE_PROP(),
      add_vibes: {
        type: 'array',
        minItems: 1,
        maxItems: IMAGE_ATTACH_VIBES_MAX,
        description: 'strength·info 0~1, 생략 = SDStudio의 새 바이브 기본값.',
        items: VIBE_PROP(),
      },
      edit_vibes: {
        type: 'array',
        minItems: 1,
        maxItems: IMAGE_ATTACH_EDITS_MAX,
        description: 'index = 읽기의 vibes.items·vibeItems 번호(더하기 전).',
        items: {
          type: 'object',
          properties: { index: { type: 'integer', minimum: 0 }, strength: VIBE_VALUE_PROP(), info: VIBE_VALUE_PROP() },
          required: ['index'],
          additionalProperties: false,
        },
      },
      remove_vibes: REMOVE_PROP(),
    },
    // 변형 씬 갈래를 inpaint_image 로 떼어 낸 뒤(2026-12-12) 다시 최상위 필수 — 12-10 에 variant 때문에 뺐던 것
    required: ['revision'],
    additionalProperties: false,
  },
  parse: parseImageAttach,
  humanConfirm: false,
  recovery: 'undo',
  // 씬을 건드리지 않는다 — 대상 씬 없음(변형 씬 쪽은 inpaint_image)
  targetScenes: (): readonly AgentSceneRef[] => [],
  available: (ctx) => (writerReady(ctx.deps.writer) ? true : NO_WRITER),
  describe: (input) => {
    const parts = [
      ...(input.representativeImage !== undefined ? ['대표 이미지'] : []),
      ...(input.clearRepresentativeImage ? ['대표 이미지 비우기'] : []),
      ...(input.addReferences.length > 0 ? [`레퍼런스 ${input.addReferences.length}장`] : []),
      ...(input.editReferences ? [`레퍼런스 고침 ${input.editReferences.length}개`] : []),
      ...(input.addVibes ? [`바이브 ${input.addVibes.length}장`] : []),
      ...(input.editVibes ? [`바이브 고침 ${input.editVibes.length}개`] : []),
      ...(input.removeReferences ? [`레퍼런스 뺌 ${input.removeReferences.length}개`] : []),
      ...(input.removeVibes ? [`바이브 뺌 ${input.removeVibes.length}개`] : []),
    ];
    const where = input.characterPreset !== undefined ? `캐릭터 프리셋 「${input.characterPreset}」` : '공용 설정';
    return `이미지 붙이기(${where}: ${parts.join('·')})`;
  },
  run: (input, ctx) => runOrPreview(input, ctx, false),
  preview: (input, ctx) => runOrPreview(input, ctx, true),
};

// ── 6. 변형 씬의 원본 이미지·마스크·Focused 영역(inpaint_image — 2026-12-12 에 image_attach 의 옛 variant 칸에서 도구째 분리) ──
// 준비·실행·결과는 agentImageAttachVariant.ts 그대로(출처 읽기·검사는 이 파일의 readOne). 개정 번호는 씬마다 scene_read 의 것.

export const INPAINT_IMAGE_DESCRIPTION =
  '변형 씬(type: inpaint)의 원본 이미지·마스크·Focused 영역 변경. scenes 항목 = {scene, revision, image?, mask?, focus?}(image·mask·focus 중 하나 이상), revision은 scene_read(type: inpaint, names)의 그 씬 것. image = {path}(PC의 절대 경로, PNG·JPEG·WebP, 20MB 이하), {scene, name, type?}(생성 이미지, 이름은 scene_read의 images), {attachment}(앱 안 대화에 붙인 이미지의 번호) 중 하나를 프로젝트로 복사해 원본 교체(I2I·인페인트 씬). mask·focus는 인페인트 씬만, 사각형은 이미지 크기에 대한 0~1 비율(왼쪽 위 기준). 새 변형 씬 만들기는 image_derive, 프롬프트·강도는 scene_write.';

export const INPAINT_IMAGE_DEF: ActionDef<ImageAttachVariantInput, AgentToolResult, AgentReadDeps> = {
  name: 'inpaint_image',
  title: '변형 씬 이미지·마스크',
  description: INPAINT_IMAGE_DESCRIPTION,
  kind: 'edit',
  inputSchema: {
    type: 'object',
    properties: {
      scenes: {
        type: 'array',
        minItems: 1,
        maxItems: IMAGE_ATTACH_VARIANT_MAX,
        items: {
          type: 'object',
          properties: {
            scene: { type: 'string', minLength: 1, maxLength: SCENE_NAME_MAX_LENGTH },
            revision: { type: 'string', minLength: 1, maxLength: REVISION_MAX_LENGTH },
            image: { type: 'object', properties: SOURCE_PROPS(), additionalProperties: false },
            mask: {
              type: 'object',
              description: 'inpaint만. rects 각 {x,y,w,h} 0~1 비율 — 마스크를 통째로 바꿈.',
              properties: { rects: { type: 'array', minItems: 1, maxItems: MASK_RECTS_MAX, items: { type: 'object' } } },
              required: ['rects'],
            },
            focus: {
              type: 'object',
              description: 'Focused로 다시 그릴 곳(비율, 주면 켬). 맥락 여백은 앱이 밖에 더함. 이 밖의 마스크는 생성 때 지워짐. {enabled:false} = 끔.',
              properties: { x: UNIT_PROP(), y: UNIT_PROP(), w: UNIT_PROP(), h: UNIT_PROP(), enabled: { type: 'boolean' } },
              additionalProperties: false,
            },
          },
          required: ['scene', 'revision'],
          additionalProperties: false,
        },
      },
    },
    required: ['scenes'],
    additionalProperties: false,
  },
  parse: parseInpaintImage,
  humanConfirm: false,
  recovery: 'undo',
  targetScenes: (input): readonly AgentSceneRef[] => variantTargetScenes(input),
  available: (ctx) => (variantWriterReady(ctx.deps.writer) ? true : NO_WRITER),
  describe: (input) => describeImageAttachVariant(input),
  run: (input, ctx) => {
    requireWriteSession(ctx.deps);
    return runImageAttachVariant(input, ctx, false);
  },
  preview: (input, ctx) => {
    requireWriteSession(ctx.deps);
    return runImageAttachVariant(input, ctx, true);
  },
};
