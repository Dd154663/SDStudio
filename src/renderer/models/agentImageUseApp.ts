// 에이전트 image_derive 의 앱 쪽 창 — 사람 화면과 같은 함수만 부른다(넘기기만).
// · copy = deleteUndo.copyImagesRecorded(화면 「복제」·「다른 씬으로 복사」 — 새 이름, 덮어쓰기 없음, 되돌리기 1항목. 이름표만 copyLabel 로 「에이전트: 」 머리).
// · new_variant = variantSceneCreate 의 읽기·프리셋·해상도·씬 만들기(화면 「인페인팅 씬 생성」·「이미지 변형 씬 생성」과 같은 함수)와
//   comboSource 의 3택 적용(창 없이 고른 값으로), 마스크는 maskRectImage(편집기와 같은 형식) → imageService.storeVibeImage(새 파일만).
//   등록은 동기 한 번(recordScenesCreated — 씬 여럿이면 묶음 1항목). 미러는 열지 않는다(부르는 쪽이 I2I·인페인트만 넘김).
import { imageService } from '.';
import { getImageDimensions } from '../componenets/BrushTool';
import { newVariantComboFor, newVariantComboWithoutAsking } from './comboSource';
import type { NewVariantCombo } from './comboSource';
import { copyImagesRecorded } from './deleteUndo';
import { I2I_WORKFLOW_TYPE, INPAINT_WORKFLOW_TYPE } from './i2iBatch';
import { imageResolutionSize, paidResolutionNotice } from './inpaintResolution';
import type { ImageResolution } from './inpaintResolution';
import { maskPngFromRects } from './maskRectImage';
import type { MaskPixelRect } from './maskRectImage';
import { recordScenesCreated } from './sceneStructureUndo';
import type { GenericScene, InpaintScene, Session } from './types';
import type { UndoService } from './undoService';
import {
  draftVariantPreset,
  readVariantSourceImage,
  variantImageResolution,
  variantSceneOf,
} from './variantSceneCreate';

type Layout = 'single' | 'shared' | 'snapshot';

/** 원본 씬 결과 이미지들을 대상 씬으로 복사(같은 씬이면 복제). 파일 이름 → 경로는 이미지 폴더 관문(getOutputDir)으로. */
export async function imageCopiesForAgent(
  session: Session,
  source: GenericScene,
  target: GenericScene,
  names: readonly string[],
  kind: 'duplicate' | 'copy',
  opts: { service?: UndoService; copyLabel?: (count: number, sceneName: string) => string } = {},
): Promise<{ created: string[]; failed: number }> {
  const dir = imageService.getOutputDir(session, source);
  const r = await copyImagesRecorded(
    session,
    target,
    names.map((n) => dir + '/' + n),
    kind,
    { service: opts.service, ...(opts.copyLabel ? { copyLabel: opts.copyLabel } : {}) },
  );
  return { created: r.created, failed: r.failed.length };
}

/** 저장·대입에 넘기는 값(이 파일 안에서만 연다) */
interface VariantDraft {
  /** 없음 = 프로젝트 바깥의 이미지(PC 파일·대화에 붙인 이미지)로 만드는 씬 */
  source: GenericScene | undefined;
  sourceImage: string | undefined;
  workflowType: string;
  preset: any;
  image: string;
  width: number;
  height: number;
  fromImage: ImageResolution | undefined;
  combo: NewVariantCombo;
  stored: boolean;
}

export type VariantReadForAgent =
  | {
      ok: true;
      draft: unknown;
      width: number;
      height: number;
      resolution?: { width: number; height: number };
      paidNotice?: string;
      layout: Layout;
      inherited: boolean;
      fromCurrent: boolean;
    }
  | { ok: false; reason: 'read-failed' | 'decode-failed' | 'no-setup'; detail?: string };

const errText = (e: unknown) => (e instanceof Error && e.message ? e.message : String(e));

/** 읽기(프로젝트 상태는 바꾸지 않음) — 화면과 같은 순서: 구성 → 이미지 → 메타데이터 프리셋 → 해상도. */
export async function readVariantForAgent(
  session: Session,
  source: GenericScene,
  imageName: string,
  workflow: 'i2i' | 'inpaint',
  layout: Layout,
): Promise<VariantReadForAgent> {
  // 미러·이미지 수정은 열지 않는다 — 두 워크플로우만
  const workflowType = workflow === 'inpaint' ? INPAINT_WORKFLOW_TYPE : I2I_WORKFLOW_TYPE;
  const fixed = newVariantComboWithoutAsking(source, workflowType);
  const combo = fixed ?? (await newVariantComboFor(session, source, workflowType, layout));
  if (combo === 'noSetup') return { ok: false, reason: 'no-setup' };
  let image: string;
  try {
    image = await readVariantSourceImage(imageService.getOutputDir(session, source) + '/' + imageName);
  } catch (e) {
    return { ok: false, reason: 'read-failed', detail: errText(e) };
  }
  if (!image) return { ok: false, reason: 'read-failed' };
  let size: { width: number; height: number };
  try {
    size = await getImageDimensions(image);
  } catch (e) {
    return { ok: false, reason: 'decode-failed', detail: errText(e) };
  }
  if (!(size.width > 0) || !(size.height > 0)) return { ok: false, reason: 'decode-failed' };
  const preset = await draftVariantPreset(workflowType, image);
  const fromImage = await variantImageResolution(workflowType, image);
  const draft: VariantDraft = {
    source,
    sourceImage: imageName,
    workflowType,
    preset,
    image,
    width: size.width,
    height: size.height,
    fromImage,
    combo,
    stored: false,
  };
  const notice = fromImage ? paidResolutionNotice(fromImage) : undefined;
  return {
    ok: true,
    draft,
    width: size.width,
    height: size.height,
    ...(fromImage ? { resolution: imageResolutionSize(fromImage) } : {}),
    ...(notice ? { paidNotice: notice } : {}),
    layout: combo.kind === 'combo' ? combo.mode : 'single',
    inherited: !!fixed && fixed.kind === 'combo',
    fromCurrent: combo.kind === 'combo' && combo.fromCurrent,
  };
}

/**
 * 읽기(바깥 이미지 한 장 — PC 파일·대화에 붙인 이미지, 2026-12-13). 원본 씬이 없으므로 구성은 single,
 * 프리셋은 그 이미지의 생성 정보(없으면 워크플로우의 처음 값), 해상도는 이미지 크기. 프로젝트 상태는 바꾸지 않는다.
 */
export async function readVariantImageForAgent(base64: string, workflow: 'i2i' | 'inpaint'): Promise<VariantReadForAgent> {
  const workflowType = workflow === 'inpaint' ? INPAINT_WORKFLOW_TYPE : I2I_WORKFLOW_TYPE;
  if (!base64) return { ok: false, reason: 'read-failed' };
  let size: { width: number; height: number };
  try {
    size = await getImageDimensions(base64);
  } catch (e) {
    return { ok: false, reason: 'decode-failed', detail: errText(e) };
  }
  if (!(size.width > 0) || !(size.height > 0)) return { ok: false, reason: 'decode-failed' };
  const preset = await draftVariantPreset(workflowType, base64);
  const fromImage = await variantImageResolution(workflowType, base64);
  // 물려받을 원본 씬 해상도가 없다 — 이미지 크기를 모르면 만들지 않는다
  if (!fromImage) return { ok: false, reason: 'decode-failed' };
  const draft: VariantDraft = {
    source: undefined,
    sourceImage: undefined,
    workflowType,
    preset,
    image: base64,
    width: size.width,
    height: size.height,
    fromImage,
    combo: { kind: 'single' },
    stored: false,
  };
  const notice = paidResolutionNotice(fromImage);
  return {
    ok: true,
    draft,
    width: size.width,
    height: size.height,
    resolution: imageResolutionSize(fromImage),
    ...(notice ? { paidNotice: notice } : {}),
    layout: 'single',
    inherited: false,
    fromCurrent: false,
  };
}

/** 원본 이미지(와 마스크)를 새 첨부 파일로 저장 — 씬마다 새 파일(편집기가 마스크를 고치면 그 씬 것만 바뀌게). 저장한 파일 이름들. */
export async function storeVariantForAgent(
  session: Session,
  draftValue: unknown,
  mask: readonly MaskPixelRect[] | undefined,
): Promise<string[]> {
  const draft = draftValue as VariantDraft;
  const image = await imageService.storeVibeImage(session, draft.image);
  draft.preset.image = image;
  if (!mask) {
    draft.stored = true;
    return [image];
  }
  const maskFile = await imageService.storeVibeImage(session, maskPngFromRects(draft.width, draft.height, mask));
  draft.preset.mask = maskFile;
  draft.stored = true;
  return [image, maskFile];
}

/**
 * 새 변형 씬 등록(동기) — 모두 만든 뒤에만 등록하고 기록 한 번. 이름이 그사이 쓰였거나 씬을 만들지 못하면 아무것도 등록하지 않는다.
 * 조합이면 등록 전에 적용(화면과 같음).
 */
export function assignVariantsForAgent(
  session: Session,
  items: readonly { draft: unknown; name: string }[],
  label: string,
  opts: { service?: UndoService } = {},
): { ok: true } | { ok: false; reason: string } {
  const built: InpaintScene[] = [];
  for (const it of items) {
    const d = it.draft as VariantDraft;
    if (!d || !d.stored) return { ok: false, reason: '저장하지 않은 항목이 있습니다.' };
    if (session.inpaints.has(it.name)) return { ok: false, reason: `이름 「${it.name}」을(를) 그사이 다른 변형 씬이 쓰고 있습니다.` };
    const scene = variantSceneOf({
      name: it.name,
      workflowType: d.workflowType,
      preset: d.preset,
      source: d.source,
      sourceImage: d.sourceImage,
      fromImage: d.fromImage,
    });
    if (!scene) return { ok: false, reason: `「${it.name}」 씬을 만들지 못했습니다.` };
    if (d.combo.kind === 'combo') d.combo.apply(scene);
    built.push(scene);
  }
  for (const scene of built) session.addScene(scene);
  recordScenesCreated(session, built, label, { service: opts.service });
  return { ok: true };
}
