// 생성 결과 이미지로 새 변형 씬 만들기 — 화면 「인페인팅 씬 생성」·「이미지 변형 → 이미지 변형 씬 생성」·검수 인페인트
// (SceneQueueControl.createInpaintScene)와 에이전트 image_derive 의 new_variant 가 함께 쓰는 단일 출처.
//
// 순서(화면 동작 그대로 — 2026-12-10 에 SceneQueueControl 에서 옮김, 동작 불변):
//   프롬프트 구성(comboSource.chooseNewVariantCombo — 부르는 쪽이 정해 넘김) → 원본 이미지 읽기 → 새 이름(씬 이름 + 번호)
//   → 메타데이터로 프리셋(없으면 처음 값) → 미러면 세션 미러 원본·합성 캔버스·마스크 저장 / 아니면 해상도 = 이미지 크기(SPEC §7-3)
//   + 이미지 저장 → fromJSON → (조합이면 등록 전에 적용) → addScene → (「현재 프롬프트 → 중간」 안내) → 되돌리기 기록(씬 휴지통행).
// 창 닫기·편집 창 열기·1MP 안내 토스트는 화면이 한다(돌려준 값으로).
import { imageService, workFlowService } from '.';
import { getAppState } from './appStateRef';
import { COMBO_SOURCE_TEXT } from './comboSource';
import type { NewVariantCombo } from './comboSource';
import { dataUriToBase64 } from './ImageService';
import {
  imageResolutionSceneFields,
  inpaintSceneResolutionFields,
  paidResolutionNotice,
  resolutionFromImage,
  workflowUsesImageResolution,
} from './inpaintResolution';
import type { ImageResolution } from './inpaintResolution';
import { mirrorImageHooks, recordScenesCreated } from './sceneStructureUndo';
import type { GenericScene, Session } from './types';
import { InpaintScene } from './types';
import { UNDO_TEXT } from './undoService';
import { extractPromptDataFromBase64 } from './util';
import { prepareMirrorCanvas } from './workflows/SDWorkFlow';

/** 원본 결과 이미지(경로)를 base64 로 읽는다 — 화면과 같은 fetchImage(캐시) + data URL 벗기기. */
export async function readVariantSourceImage(path: string): Promise<string> {
  const image = await imageService.fetchImage(path);
  return dataUriToBase64(image!);
}

/**
 * 새 변형 씬 이름 = 원본 씬 이름 + 0부터의 번호 중 변형 씬 목록에 없는 첫 번호. reserved = 같은 호출에서 이미 정한 이름(여러 개를 한 번에 만들 때).
 */
export function nextVariantSceneName(
  session: Session,
  baseName: string,
  reserved: readonly string[] = [],
): string {
  let cnt = 0;
  const newName = () => baseName + cnt.toString();
  while (session.inpaints.has(newName()) || reserved.includes(newName())) {
    cnt++;
  }
  return newName();
}

/** 이미지 메타데이터(생성 정보)로 만든 프리셋, 없으면 그 워크플로우의 처음 값. */
export async function draftVariantPreset(workflowType: string, image: string): Promise<any> {
  const job = await extractPromptDataFromBase64(image);
  return job
    ? workFlowService.createPreset(workflowType, job)
    : workFlowService.buildPreset(workflowType);
}

/** 해상도 = 이미지 크기 대상 워크플로우(I2I·인페인트)면 이미지 크기, 아니면 undefined(원본 씬 해상도를 물려줌). */
export async function variantImageResolution(
  workflowType: string,
  image: string,
): Promise<ImageResolution | undefined> {
  return workflowUsesImageResolution(workflowType)
    ? await resolutionFromImage(image)
    : undefined;
}

/**
 * 미러가 아닌 새 변형 씬(등록 전) — preset.image 는 저장한 파일 이름이어야 한다. 원본이 변형 씬이면 sceneRef·sourceImage 는 비운다.
 * source 가 없으면(프로젝트 바깥의 이미지로 만드는 씬 — 에이전트 image_derive) 해상도는 이미지 크기만 쓰고 원본 연결은 비운다.
 */
export function variantSceneOf(p: {
  name: string;
  workflowType: string;
  preset: any;
  source: GenericScene | undefined;
  sourceImage: string | undefined;
  fromImage: ImageResolution | undefined;
}): InpaintScene | null {
  // 원본 씬도 이미지 크기도 없으면 해상도를 정할 수 없다
  if (!p.source && !p.fromImage) return null;
  return InpaintScene.fromJSON({
    type: 'inpaint',
    name: p.name,
    workflowType: p.workflowType,
    preset: p.preset,
    ...(p.source
      ? inpaintSceneResolutionFields(p.workflowType, p.source, p.fromImage)
      : imageResolutionSceneFields(p.fromImage as ImageResolution)),
    sceneRef: p.source?.type === 'scene' ? p.source.name : undefined,
    sourceImage: p.source?.type === 'scene' ? p.sourceImage : undefined,
    imageMap: [],
    mains: [],
    round: undefined,
    game: undefined,
  });
}

export interface CreatedVariantScene {
  scene: InpaintScene;
  /** 1MP 초과 안내(미러·크기 모름이면 없음) — 화면은 편집 창을 연 뒤 토스트로 */
  paidNotice?: string;
}

/**
 * 화면의 「인페인팅 씬 생성」·「이미지 변형 씬 생성」 본체(구성 선택 뒤). 만들지 못했으면(fromJSON 실패) undefined.
 * 등록·되돌리기 기록까지 하고, 「현재 프롬프트 → 중간」 안내 토스트는 등록과 기록 사이에 띄운다(종전 순서).
 */
export async function createVariantSceneFromResult(
  session: Session,
  scene: GenericScene,
  workflowType: string,
  path: string,
  comboChoice: NewVariantCombo,
): Promise<CreatedVariantScene | undefined> {
  const sourceImage = path.split('/').pop();
  const image = await readVariantSourceImage(path);
  const name = nextVariantSceneName(session, scene.name);
  const preset = await draftVariantPreset(workflowType, image);

  if (workflowType === 'SDMirror') {
    // 미러: 세션 레벨 이미지 저장 + 합성 캔버스 생성
    const storedPath = await imageService.storeVibeImage(session, image);
    const prevMirrorImage = session.mirrorImage;
    session.mirrorImage = storedPath;
    const result = await prepareMirrorCanvas(image, session.mirrorMode || 'blank');
    preset.image = await imageService.storeVibeImage(session, result.canvas);
    preset.mask = await imageService.storeVibeImage(session, result.mask);
    const newScene = InpaintScene.fromJSON({
      type: 'inpaint',
      name,
      workflowType,
      preset,
      resolution: 'custom',
      resolutionWidth: result.width,
      resolutionHeight: result.height,
      mirrorCropX: result.cropX,
      sceneRef: scene.type === 'scene' ? scene.name : undefined,
      sourceImage: scene.type === 'scene' ? sourceImage : undefined,
      imageMap: [],
      mains: [],
      round: undefined,
      game: undefined,
    });
    if (!newScene) return undefined;
    session.addScene(newScene);
    // 되돌리기(U2a): 씬은 휴지통행, 세션 미러 원본은 이번 값 그대로일 때만 이전 값으로(새 이미지 파일은 남김)
    recordScenesCreated(session, [newScene], UNDO_TEXT.variantSceneCreate(newScene.name), {
      ...mirrorImageHooks(session, prevMirrorImage, storedPath),
    });
    return { scene: newScene };
  }
  // 해상도 = 첨부 이미지 크기(R-res, SPEC §7-3). 이미 받은 이미지로 생성 전에 정해 씬 등록 1회로 끝낸다.
  // 크기를 모르거나 대상 아닌 워크플로우면 원본 씬 해상도(커스텀 너비·높이 포함 — 예전엔 enum 만 복사).
  const fromImage = await variantImageResolution(workflowType, image);
  preset.image = await imageService.storeVibeImage(session, image);
  const newScene = variantSceneOf({ name, workflowType, preset, source: scene, sourceImage, fromImage });
  // 조합 선택이면 프롬프트 계열 칸·slots·comboMode 만 바꾼다(이미지·해상도·강도·마스크는 위 기존 규칙 그대로) — 등록 전
  if (newScene && comboChoice.kind === 'combo') comboChoice.apply(newScene);
  if (!newScene) return undefined;
  session.addScene(newScene);
  if (comboChoice.kind === 'combo' && comboChoice.fromCurrent) {
    getAppState().pushMessage(COMBO_SOURCE_TEXT.currentNotice, 'info');
  }
  // 되돌리기(U2a): 씬은 휴지통행(저장한 첨부 이미지 파일은 남김)
  recordScenesCreated(session, [newScene], UNDO_TEXT.variantSceneCreate(newScene.name));
  const notice = fromImage && paidResolutionNotice(fromImage);
  return { scene: newScene, ...(notice ? { paidNotice: notice } : {}) };
}
