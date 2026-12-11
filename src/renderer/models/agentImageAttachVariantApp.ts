// AI 에이전트 — image_attach 의 variant(변형 씬의 원본 이미지·마스크·Focused 영역)를 실제 앱에 잇는 곳(models/agent 의 순수 파일은
// 파일·저장·기록 함수·앱 상태를 모른다).
//
// 부르는 쪽은 실행기(agent/agentWriteRuntime.ts)의 variantAttachInspect·variantAttachStoreImage·variantAttachStoreMask·variantAttachAssign
// 넷뿐. 숨김 스위치가 없으면 접속점이 없어 부르는 길이 없다.
// · 살피기(inspectVariantForAgent): 새 이미지가 지금 원본 파일과 같은 내용인가(variantImageSame.currentImageMatches — 같으면 새 파일을 만들지
//   않는다, 「결과 이미지를 원본으로」와 같은 규칙), 기존 마스크 판정(화면 「일괄 이미지 첨부」와 같은 attachMaskDecision — 마스크 파일 크기와 새
//   이미지 크기 비교), 지금 원본 크기(readVibeImageSize — 영역 비율을 픽셀로 바꿀 기준). 읽기만.
// · 저장: 원본 이미지 = 화면 「일괄 이미지 첨부」와 같은 imageService.storeVibeImage(session, base64, true)(씬마다 새 파일 — 편집기가 씬 파일을
//   제자리에서 덮어쓰므로 공유 금지), 마스크 = maskRectImage.maskPngFromRects(검은 바탕 + 흰 칸 — image_use 의 새 변형 씬 마스크와 같은 모양)를
//   같은 storeVibeImage 로 새 파일에. 프로젝트 상태는 바꾸지 않는다.
// · 대입(assignVariantAttachForAgent, 동기): editVariantScenesFields 한 번(키 = IMAGE_ATTACH_KEYS — 해상도 3필드 + image·strength·noise·mask·
//   Focused 5필드, 화면 「일괄 이미지 첨부」와 같은 키) = 되돌리기 1항목. 이미지는 화면과 같은 i2iBatchFlow.assignAttachedImageToScene(강도·
//   노이즈는 넘기지 않음 — 건드리지 않음). 그 뒤 새 마스크 경로, Focused 사각형(focusRectPresetPatch)·켬끔. 옛 파일은 지우지 않는다(되돌리기로
//   경로가 돌아옴). 대입 전에 모든 씬이 그대로인가(같은 객체·같은 워크플로우·프리셋 있음)를 보고, 하나라도 아니면 아무것도 바꾸지 않는다.
import { runInAction } from 'mobx';
import { imageService } from '.';
import { assignAttachedImageToScene } from './i2iBatchFlow';
import { attachMaskDecision, INPAINT_WORKFLOW_TYPE } from './i2iBatch';
import { imageResolutionSize, paidResolutionNotice, resolutionForImageSize } from './inpaintResolution';
import type { ImageResolution } from './inpaintResolution';
import { focusRectPresetPatch, presetFocusRect, presetSupportsFocus } from './focusedInpaintEditor';
import { maskPngFromRects } from './maskRectImage';
import { currentImageMatches } from './variantImageSame';
import { readVibeImageSize } from './variantBatchFlow';
import { editVariantScenesFields, IMAGE_ATTACH_KEYS } from './variantSceneUndo';
import type { InpaintScene, Session } from './types';
import type { UndoService } from './undoService';
import type {
  AgentPixelRect,
  AgentVariantAttachAssign,
  AgentVariantAttachInspect,
  AgentVariantAttachOutcome,
} from './agent/agentWriteShared';

/** 끼울 수 있는 것(테스트용 — 기본은 앱의 것) */
export interface VariantAttachDeps {
  /** 첨부 파일 하나의 픽셀 크기(못 읽으면 undefined) */
  sizeOf?: (session: Session, path: string | undefined) => Promise<{ width: number; height: number } | undefined>;
  /** 첨부 파일 하나의 내용(data URI 또는 base64 — 못 읽으면 undefined) */
  fetch?: (session: Session, path: string) => Promise<string | null | undefined>;
}

/** 변형 씬 하나의 지금 사정(머리 주석). 던지지 않는다. */
export async function inspectVariantForAgent(
  session: Session,
  scene: InpaintScene,
  next: { base64: string; width: number; height: number } | undefined,
  needSize: boolean,
  deps: VariantAttachDeps = {},
): Promise<AgentVariantAttachInspect> {
  const sizeOf = deps.sizeOf ?? readVibeImageSize;
  const fetch = deps.fetch ?? ((s: Session, p: string) => imageService.fetchVibeImage(s, p));
  const preset: any = scene.preset;
  const imagePath: string = (preset && preset.image) || '';
  const maskPath: string = (preset && preset.mask) || '';
  let current: { width: number; height: number } | undefined;
  let sameImage = false;
  let mask: AgentVariantAttachInspect['mask'] = 'none';
  try {
    if (needSize && imagePath) current = await sizeOf(session, imagePath);
    if (next && imagePath) sameImage = await currentImageMatches(() => fetch(session, imagePath), next.base64);
    if (next && !sameImage && scene.workflowType === INPAINT_WORKFLOW_TYPE) {
      mask = attachMaskDecision(!!maskPath, maskPath ? await sizeOf(session, maskPath) : undefined, next);
    }
  } catch {
    // 읽기 실패는 덜 건너뛰는 쪽으로(같지 않음·마스크는 크기를 모름 = 비움 판정)
    if (next && !sameImage && scene.workflowType === INPAINT_WORKFLOW_TYPE && maskPath) mask = 'reset';
  }
  return { ...(current ? { current } : {}), sameImage, mask, maskPath };
}

/** 새 원본 이미지 저장(화면 「일괄 이미지 첨부」와 같은 함수·인자). */
export async function storeVariantImageForAgent(session: Session, base64: string): Promise<string> {
  return imageService.storeVibeImage(session, base64, true);
}

/** 마스크 사각형(원본 픽셀) → PNG → 새 첨부 파일. */
export async function storeVariantMaskForAgent(
  session: Session,
  width: number,
  height: number,
  rects: readonly AgentPixelRect[],
): Promise<string> {
  const png = maskPngFromRects(width, height, rects);
  return imageService.storeVibeImage(session, png, true);
}

export interface VariantAttachAssignOptions {
  /** 되돌리기 서비스(테스트용 — 기본은 앱의 것) */
  service?: UndoService;
}

const errText = (e: unknown): string => (e instanceof Error && e.message ? e.message : String(e));

/** 바뀌었는지 볼 칸(씬 해상도 + 프리셋의 이미지·마스크·Focused) */
function snapshotOf(scene: InpaintScene): string {
  const p: any = scene.preset ?? {};
  return JSON.stringify([
    scene.resolution,
    scene.resolutionWidth,
    scene.resolutionHeight,
    p.image,
    p.mask,
    p.focusEnabled,
    p.focusX,
    p.focusY,
    p.focusW,
    p.focusH,
  ]);
}

/** 저장한 것을 변형 씬들에 대입(머리 주석). 동기, 되돌리기 1항목. 던지지 않는다. */
export function assignVariantAttachForAgent(
  session: Session,
  items: readonly AgentVariantAttachAssign[],
  label: string,
  opts: VariantAttachAssignOptions = {},
): AgentVariantAttachOutcome {
  // 대입 전 확인 — 하나라도 달라졌으면 아무것도 바꾸지 않는다(해상도도 대입 전에 정한다 — 대입 도중에 던지지 않게)
  const scenes: InpaintScene[] = [];
  const resolutions: (ImageResolution | undefined)[] = [];
  for (const it of items) {
    const scene = session.getScene('inpaint', it.scene) as InpaintScene | undefined;
    if (!scene || scene.workflowType !== it.workflowType || !scene.preset) return { ok: false, reason: 'gone' };
    if (it.focus && !presetSupportsFocus(scene.preset)) return { ok: false, reason: 'gone' };
    const r = it.image ? resolutionForImageSize(it.image.width, it.image.height) : undefined;
    if (it.image && !r) {
      return { ok: false, reason: 'failed', detail: `이미지 크기 ${it.image.width}×${it.image.height} 로 해상도를 정하지 못했습니다` };
    }
    scenes.push(scene);
    resolutions.push(r);
  }
  const before = scenes.map(snapshotOf);
  let results: { maskCleared: boolean; resolution?: { width: number; height: number }; paidNotice?: string }[] = [];
  try {
    editVariantScenesFields(
      session,
      scenes,
      IMAGE_ATTACH_KEYS,
      () => label,
      () =>
        runInAction(() => {
          results = items.map((it, i) => {
            const scene = scenes[i];
            const preset: any = scene.preset;
            const r = resolutions[i];
            let maskCleared = false;
            if (it.image && r) {
              maskCleared = assignAttachedImageToScene(scene, {
                path: it.image.path,
                workflowType: it.workflowType,
                values: undefined,
                resolution: r,
                width: it.image.width,
                height: it.image.height,
                mask: it.image.mask,
                maskPath: it.image.maskPath,
              });
            }
            const resolution = r ? imageResolutionSize(r) : undefined;
            const paidNotice = r ? paidResolutionNotice(r) : undefined;
            if (it.mask !== undefined) preset.mask = it.mask;
            if (it.focus) {
              if (it.focus.rect) Object.assign(preset, focusRectPresetPatch(it.focus.rect));
              preset.focusEnabled = it.focus.enabled;
            }
            return { maskCleared, ...(resolution ? { resolution } : {}), ...(paidNotice ? { paidNotice } : {}) };
          });
        }),
      opts.service ? { service: opts.service } : {},
    );
  } catch (e) {
    return { ok: false, reason: 'failed', detail: errText(e) };
  }
  return {
    ok: true,
    scenes: scenes.map((scene, i) => {
      const preset: any = scene.preset;
      return {
        name: scene.name,
        changed: snapshotOf(scene) !== before[i],
        ...results[i],
        ...(presetSupportsFocus(preset) ? { focus: { enabled: !!preset.focusEnabled, rect: presetFocusRect(preset) } } : {}),
      };
    }),
  };
}
