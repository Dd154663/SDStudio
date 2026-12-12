// AI 에이전트 — inpaint_image(변형 씬의 원본 이미지·마스크·Focused 영역 바꾸기). 순수 TypeScript — 읽기·저장·대입은
// 실행기(deps.writer)로만, 실제 호출은 폴더 밖 models/agentImageAttachVariantApp.ts.
//
// · 입력: variant = [{ scene, revision, image?, mask?, focus? }] 1~20개(항목마다 셋 중 하나 이상). revision = 그 변형 씬의 번호(scene_write 의
//   변형 씬과 같은 revisionOfScene, "last_read" 가능). 다른 칸(revision·character_preset·representative_image·add_*·edit_*)과 섞지 않는다
//   (섞으면 입력 단계에서 거부 — agentImageAttach.parseImageAttachCall).
// · image: 출처는 다른 자리와 같은 { path } 또는 { scene, name, type? }(같은 읽기·검사). 사람 화면 「일괄 이미지 첨부」와 같이 — I2I·인페인트
//   변형 씬만(미러·이미지 수정은 사유와 함께 거부), 씬마다 새 파일, 해상도 = 이미지 크기, 크기가 다른 기존 마스크는 참조만 비움(같은 항목에
//   새 mask 가 있으면 그것), Focused 사각형은 화면과 같이 새 이미지에 맞춤(같은 항목에 focus 가 있으면 그것). 강도·노이즈는 건드리지 않는다.
//   이미 원본이 있는 씬은 확인 없이 바꾸고(편집 자동) 결과에 적는다. 넣으려는 그림이 지금 원본과 같은 내용이면 새 파일을 만들지 않는다.
// · mask: { rects: [{x,y,w,h}] } 0~1 비율 1~8개(agentMaskRects 그대로) — 인페인트만, 크기 기준 = 그 씬의 원본(같은 항목의 새 image 가 있으면
//   그것), 원본이 없는 씬은 거부. 마스크 통째 교체(새 파일 — 화면 편집기와 같은 모양의 PNG, 경로만 바뀜, 옛 파일은 남음).
// · focus: { x, y, w, h } 비율 = 사각형을 정하고 켬 / { enabled: false } = 끔(사각형은 남음) / 둘 다 = 사각형을 정하고 끔 /
//   { enabled: true } = 있는 사각형으로 켬. Focused 칸이 있는 프리셋만(presetSupportsFocus).
//   **준 사각형 = 다시 그릴 곳**(2026-12-11 사용자 실기 지적 — 준 사각형을 화면의 Focused 사각형으로 그대로 넣으면 안쪽(맥락 여백을 뺀 곳)이
//   마스크보다 작아져 마스크 가장자리가 생성 때 지워졌다). 마스크와 같은 8px 칸에 바깥쪽으로 맞춘 뒤(ratioRectToPixels) 사방에 그 프리셋의
//   맥락 여백(focusContext)을 더해 화면의 Focused 사각형을 잡는다 — 같은 비율을 mask 와 focus 에 주면 다시 그릴 곳 = 마스크.
//   더한 사각형이 화면 규칙(clampFocusRect — 넓이 768²)에 걸리면 한도를 적어 거부(조용히 줄이지 않음). 이미지 가장자리에서는 여백을 이미지
//   안으로 자르므로 가장자리 여백 폭만큼은 다시 그릴 수 없다 — 줄어든 곳을 사실 한 줄로. 결과의 focus 는 rect(화면의 Focused 사각형)·
//   redraw(다시 그릴 곳)·context(여백 px).
//   같은 항목의 mask 사각형이 Focused 안쪽(innerContextRect)과 하나도 겹치지 않으면 사실 한 줄(focusedMaskRule — 생성 때 안쪽 밖 마스크는 지워지고
//   안쪽 전체를 다시 그림).
// · 실행 순서(전부 아니면 전무, 한 호출 = 되돌리기 1항목 — executeAsyncWrite): 준비(동기 — 파일을 읽기 전에 거를 것 전부) → 읽기·살피기(기다림 —
//   새 이미지, 지금 원본과 같은가·기존 마스크 판정·원본 크기) → 영역 계산(순수) → 동기 재확인 → 저장(새 파일만) → 동기 재확인(실패면 대입 없음 —
//   저장한 파일은 남음) → 대입(동기, editVariantScenesFields 한 번). 계획 모드는 준비만(파일을 읽지 않는다).
// · 다른 모듈(agentImageAttach)과 서로 불러온다 — 서로의 값을 파일 맨 위에서 쓰지 않고 함수 안에서만 쓴다(불러오는 순서와 무관하게).
// · 배열·Map 변경 메서드를 쓰지 않는다(소스 검사).

import { ActionInputError, readArgs } from './agentActions';
import type { ActionContext, AgentSceneRef } from './agentActions';
import type { AgentToolResult } from './agentEndpoint';
import { okResult } from './agentReadShared';
import { revisionOfScene } from './agentRevision';
import { SCENE_NAME_MAX_LENGTH } from './agentToolDefs';
import { MASK_VIEW_HINT, parseMaskRects, ratioRectToPixels, ratioRectsToPixels } from './agentMaskRects';
import type { AgentRatioRect } from './agentMaskRects';
import { WRITE_REASON_BUSY, WRITE_REASON_MIRROR } from './agentGate';
import {
  ALL_OR_NOTHING_HEAD,
  executeAsyncWrite,
  humanConflictReason,
  itemString,
  NO_WRITER,
  PREVIEW_NOTE,
  readItemArgs,
  refusal,
  requireWriteSession,
  REVISION_CHANGED,
  REVISION_MAX_LENGTH,
  REVISION_OTHER_PROJECT,
  revisionProblem,
  sizedPreview,
} from './agentWriteShared';
import type {
  AgentImageReadOutcome,
  AgentPixelRect,
  AgentVariantAttachAssign,
  AgentVariantAttachInspect,
  AgentVariantAttachOutcome,
  AgentWriteOps,
  AsyncWriteOutcome,
  Prepared,
  WriteProblem,
} from './agentWriteShared';
import type { AgentReadDeps, AgentSceneView, AgentSessionView } from './agentReadTools';
import {
  ASSIGN_FAILED_HEAD,
  IMAGE_ATTACH_FILES_LEFT,
  IMAGE_ATTACH_PREVIEW_NOTE,
  IMAGE_ATTACH_VARIANT_MAX,
  imageReadReasonText,
  imageSourceArg,
  READ_FAILED_HEAD,
  readOne,
  RECHECK_AFTER_STORE_HEAD,
  RECHECK_BEFORE_STORE_HEAD,
  sourceLabel,
  sourceView,
  STORE_FAILED_HEAD,
} from './agentImageAttach';
import type { ImageAttachSource } from './agentImageAttach';
import { I2I_COMBO_WORKFLOW, INPAINT_COMBO_WORKFLOW } from '../comboMode';
import { clampFocusRect, FOCUS_GRID, FOCUS_MAX_AREA, FOCUS_MIN_SIDE, innerContextRect, normalizeFocusContext } from '../focusedInpaint';
import { presetFocusRect, presetSupportsFocus, sameRect } from '../focusedInpaintEditor';

// ── 문구 ──

/** 원본 이미지를 받는 변형 씬 워크플로우(화면 「일괄 이미지 첨부」의 대상 — i2iBatch.splitAttachTargets 와 같음, 테스트가 대조) */
export const VARIANT_IMAGE_WORKFLOWS: readonly string[] = [I2I_COMBO_WORKFLOW, INPAINT_COMBO_WORKFLOW];
export const VARIANT_NO_PRESET = '사전 세팅이 없는 변형 씬이라 바꾸지 않았습니다.';
export const VARIANT_NO_FOCUS_KEYS = '이 씬의 사전 세팅에는 Focused 칸이 없습니다(SDStudio 화면에도 영역 도구가 없음).';
export const VARIANT_FOCUS_NO_RECT = 'Focused 영역이 아직 없어 켤 수 없습니다 — focus 에 x·y·w·h 를 함께 주세요.';
export const VARIANT_SIZE_UNKNOWN = '지금 원본 이미지의 크기를 읽지 못해 영역을 픽셀로 바꿀 수 없습니다 — 같은 항목에 image 를 함께 주거나, 사용자에게 알려 주세요.';
export const VARIANT_RECT_HEAD = '영역이 맞지 않는 항목이 있어 아무것도 저장하거나 바꾸지 않았습니다(전부 아니면 전무). 항목별 사유:';
export const VARIANT_SAME_IMAGE = '준 이미지가 지금 원본과 같은 내용이라 새 파일을 만들지 않고 원본을 그대로 두었습니다.';
export const VARIANT_NO_CHANGE = '바뀐 것이 없습니다(값이 모두 지금과 같음 — 되돌리기 기록 없음).';
export const VARIANT_MASK_CLEARED =
  '새 이미지와 크기가 달라 마스크 참조를 비웠습니다(마스크 파일은 남음 — 화면 「일괄 이미지 첨부」와 같음). 새 마스크는 mask 로 주세요.';
export const VARIANT_UNDO_NOTE =
  'SDStudio 의 되돌리기 한 번으로 이 호출이 바꾼 씬 전부가 원래대로 돌아갑니다(원본 이미지·마스크 경로·해상도·Focused 값 — 저장한 새 파일은 프로젝트 폴더에 남습니다).';

export const variantImageWorkflowReason = (label: string) =>
  `원본 이미지는 I2I·인페인트 변형 씬만 바꿉니다(SDStudio 「일괄 이미지 첨부」도 미러 등은 건너뜀) — 이 씬의 작업 종류: ${label}.`;
export const variantInpaintOnlyReason = (what: 'mask' | 'focus', label: string) =>
  `${what === 'mask' ? 'mask' : 'focus(Focused 영역)'} 는 인페인트 변형 씬만 받습니다 — 이 씬의 작업 종류: ${label}.`;
export const variantNoImageReason = (what: 'mask' | 'focus') =>
  `원본 이미지가 없는 씬이라 ${what} 의 크기 기준이 없습니다 — 같은 항목에 image 를 함께 주세요.`;
export const focusOverlapNote = (scene: string, context: number) =>
  `${scene}: mask 사각형이 Focused 영역의 안쪽(사방 맥락 여백 ${context}px 를 뺀 곳)과 하나도 겹치지 않습니다 — Focused 가 켜진 채 생성하면 안쪽 밖의 마스크는 지워지고, 안쪽에 칠한 곳이 없어 안쪽 전체를 다시 그립니다.`;

const rectText = (r: { x: number; y: number; w: number; h: number }) => `x ${r.x}, y ${r.y}, ${r.w}×${r.h}px`;
export const focusEdgeNote = (scene: string, context: number, want: AgentPixelRect, redraw: AgentPixelRect) =>
  `${scene}: Focused 는 이미지 가장자리에서 맥락 여백 ${context}px 안쪽까지만 다시 그립니다 — 준 곳(${rectText(want)}) 가운데 다시 그릴 곳은 ${rectText(redraw)} 입니다.`;

// ── 1. 입력 ──

/** Focused 입력 — rect 가 있으면 다시 그릴 곳(비율 — 화면의 Focused 사각형은 여기에 맥락 여백을 더한 것), enabled 는 켬끔(사각형만 주면 켬) */
export interface VariantAttachFocus {
  rect?: AgentRatioRect;
  enabled: boolean;
}

export interface VariantAttachItem {
  /** 입력의 번호(사유 표시) */
  at: number;
  scene: string;
  revision: string;
  image?: ImageAttachSource;
  mask?: AgentRatioRect[];
  focus?: VariantAttachFocus;
}

export interface ImageAttachVariantInput {
  variant: VariantAttachItem[];
}

const ITEM_KEYS: readonly string[] = ['scene', 'revision', 'image', 'mask', 'focus'];
const FOCUS_KEYS: readonly string[] = ['x', 'y', 'w', 'h', 'enabled'];
const unit = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1;

function focusOf(raw: unknown, where: string): VariantAttachFocus {
  const o = readItemArgs(raw, where, FOCUS_KEYS);
  const given = ['x', 'y', 'w', 'h'].filter((k) => o[k] !== undefined);
  if (o.enabled !== undefined && typeof o.enabled !== 'boolean') throw new ActionInputError(`${where}.enabled 는 true·false 여야 합니다.`);
  if (given.length === 0) {
    if (o.enabled === undefined) {
      throw new ActionInputError(`${where} 에 바꿀 칸이 없습니다 — x·y·w·h(영역, 0~1 비율) 또는 enabled 를 넣으세요.`);
    }
    return { enabled: o.enabled as boolean };
  }
  if (given.length < 4) throw new ActionInputError(`${where} 의 영역은 x·y·w·h 넷을 함께 넣습니다(0~1 비율).`);
  if (!unit(o.x) || !unit(o.y) || !unit(o.w) || !unit(o.h)) {
    throw new ActionInputError(`${where}: x, y, w, h 는 모두 0~1 사이의 수(원본 이미지 너비·높이에 대한 비율)여야 합니다.`);
  }
  if (o.w === 0 || o.h === 0) throw new ActionInputError(`${where}: w, h 는 0 보다 커야 합니다.`);
  return { rect: { x: o.x, y: o.y, w: o.w, h: o.h }, enabled: o.enabled === undefined ? true : (o.enabled as boolean) };
}

/** scenes 칸 읽기(inpaint_image 의 입력 — 2026-12-12 에 image_attach 의 옛 variant 칸에서 도구째 분리) */
export function parseImageAttachVariant(raw: unknown): ImageAttachVariantInput {
  const max = IMAGE_ATTACH_VARIANT_MAX;
  if (!Array.isArray(raw) || raw.length === 0) throw new ActionInputError(`scenes 는 항목 1~${max}개의 배열이어야 합니다.`);
  if (raw.length > max) throw new ActionInputError(`scenes 는 한 번에 ${max}개까지입니다. 나눠서 부르세요.`);
  const variant = raw.map((r, i): VariantAttachItem => {
    const where = `scenes[${i}]`;
    const o = readItemArgs(r, where, ITEM_KEYS);
    const scene = itemString(o, 'scene', where, SCENE_NAME_MAX_LENGTH, { required: true, nonEmpty: true }) as string;
    const revision = itemString(o, 'revision', where, REVISION_MAX_LENGTH, { required: true, nonEmpty: true }) as string;
    const image = o.image === undefined ? undefined : imageSourceArg(o.image, `${where}.image`);
    const mask = o.mask === undefined ? undefined : parseMaskRects(o.mask, `${where}.mask`);
    const focus = o.focus === undefined ? undefined : focusOf(o.focus, `${where}.focus`);
    if (!image && !mask && !focus) throw new ActionInputError(`${where} 에 바꿀 칸이 없습니다 — image·mask·focus 중 하나 이상을 넣으세요.`);
    return { at: i, scene, revision, ...(image ? { image } : {}), ...(mask ? { mask } : {}), ...(focus ? { focus } : {}) };
  });
  const twice = variant.find((v, i) => variant.findIndex((q) => q.scene === v.scene) !== i);
  if (twice) throw new ActionInputError(`scenes 에 같은 씬 「${twice.scene}」 을 두 번 넣었습니다 — 한 항목에 모아 주세요.`);
  return { variant };
}

// ── 2. 준비(동기 — 파일을 읽기 전에 거를 것 전부) ──

type PresetBag = Record<string, unknown>;
const presetOf = (scene: AgentSceneView): PresetBag | undefined => (scene.preset ? (scene.preset as unknown as PresetBag) : undefined);

interface VariantEntry {
  item: VariantAttachItem;
  scene: AgentSceneView;
  workflowType: string;
  revision: string;
  /** 지금 원본 이미지가 있는가(바꾸면 결과에 「바꿈」) */
  hadImage: boolean;
}

interface VariantPlan {
  session: AgentSessionView;
  input: ImageAttachVariantInput;
  entries: VariantEntry[];
  fingerprint: string;
}

const itemLabel = (it: VariantAttachItem) => `scenes[${it.at}] 「${it.scene}」`;

function workflowLabel(deps: AgentReadDeps, type: string): string {
  const title = deps.workflowDef(type)?.title;
  return title && title !== type ? `${title}(${type})` : type || '알 수 없음';
}

/** 항목마다 대상·개정 번호·작업 종류·필요한 원본 판정(준비와 재확인이 같은 함수). 문제는 모두 모은다. */
export function checkVariantEntries(
  session: AgentSessionView,
  deps: AgentReadDeps,
  input: ImageAttachVariantInput,
): { ok: true; entries: VariantEntry[] } | { ok: false; problems: WriteProblem[] } {
  let problems: WriteProblem[] = [];
  let entries: VariantEntry[] = [];
  for (const it of input.variant) {
    const item = itemLabel(it);
    const add = (reason: string) => {
      problems = problems.concat([{ item, reason }]);
    };
    const scene = session.inpaints.get(it.scene);
    if (!scene) {
      add(
        session.scenes.has(it.scene)
          ? '변형 씬 목록에 없습니다(같은 이름의 생성 씬은 있음 — 이 칸은 변형 씬만 받습니다).'
          : `이 프로젝트(${session.name})의 변형 씬에 없습니다. scene_read(type: inpaint)로 이름을 확인하세요.`,
      );
      continue;
    }
    const current = revisionOfScene(session, scene);
    const bad = revisionProblem(it.revision, current);
    if (bad) {
      add(bad);
      continue;
    }
    const preset = presetOf(scene);
    if (!preset) {
      add(VARIANT_NO_PRESET);
      continue;
    }
    const wt = scene.workflowType ?? '';
    const label = workflowLabel(deps, wt);
    const before = problems.length;
    if (it.image && !VARIANT_IMAGE_WORKFLOWS.includes(wt)) add(variantImageWorkflowReason(label));
    if (it.mask && wt !== INPAINT_COMBO_WORKFLOW) add(variantInpaintOnlyReason('mask', label));
    if (it.focus && wt !== INPAINT_COMBO_WORKFLOW) add(variantInpaintOnlyReason('focus', label));
    else if (it.focus && !presetSupportsFocus(preset)) add(VARIANT_NO_FOCUS_KEYS);
    const hasImage = typeof preset.image === 'string' && preset.image.length > 0;
    if (wt === INPAINT_COMBO_WORKFLOW) {
      if (it.mask && !hasImage && !it.image) add(variantNoImageReason('mask'));
      if (it.focus?.rect && !hasImage && !it.image && presetSupportsFocus(preset)) add(variantNoImageReason('focus'));
      if (it.focus && !it.focus.rect && it.focus.enabled && presetSupportsFocus(preset) && !presetFocusRect(preset)) add(VARIANT_FOCUS_NO_RECT);
    }
    if (problems.length > before) continue;
    entries = entries.concat([{ item: it, scene, workflowType: wt, revision: current, hadImage: hasImage }]);
  }
  return problems.length > 0 ? { ok: false, problems } : { ok: true, entries };
}

const fingerprintOf = (entries: readonly VariantEntry[]) => JSON.stringify(entries.map((e) => [e.item.scene, e.workflowType, e.revision]));

export function variantWriterReady(w: AgentWriteOps | undefined): w is AgentWriteOps {
  return !!(w && w.imageAttachRead && w.variantAttachInspect && w.variantAttachStoreImage && w.variantAttachStoreMask && w.variantAttachAssign);
}

function prepareVariant(session: AgentSessionView, deps: AgentReadDeps, input: ImageAttachVariantInput): Prepared<VariantPlan> {
  if (!variantWriterReady(deps.writer)) return { ok: false, result: refusal(NO_WRITER, []) };
  const checked = checkVariantEntries(session, deps, input);
  if (!checked.ok) return { ok: false, result: refusal(ALL_OR_NOTHING_HEAD, checked.problems) };
  const fingerprint = fingerprintOf(checked.entries);
  // 이미지는 프롬프트가 아니다 — 작성 방식 검사 대상 없음
  return { ok: true, plan: { session, input, entries: checked.entries, fingerprint }, edits: [], fingerprint };
}

const targetsOf = (plan: VariantPlan) => ({
  scenes: plan.entries.map((e): AgentSceneRef => ({ type: 'inpaint', name: e.item.scene })),
  workflow: false,
});

/** 기다림 뒤 동기 재확인(같은 프로젝트·미러·바쁨·준비 판정 전부·같은 씬 객체·개정 번호·사람 충돌). 통과면 빈 목록. */
function recheckVariant(deps: AgentReadDeps, plan: VariantPlan): WriteProblem[] {
  const w = deps.writer;
  const one = (reason: string): WriteProblem[] => [{ item: '대상', reason }];
  if (!w) return one(NO_WRITER);
  if (deps.getSession() !== plan.session) return one(REVISION_OTHER_PROJECT);
  if (w.mirrorNow(plan.session)) return one(WRITE_REASON_MIRROR);
  if (w.resourceBusyNow(plan.session)) return one(WRITE_REASON_BUSY);
  const again = checkVariantEntries(plan.session, deps, plan.input);
  if (!again.ok) return again.problems;
  if (fingerprintOf(again.entries) !== plan.fingerprint || again.entries.some((e, i) => e.scene !== plan.entries[i].scene)) {
    return one(REVISION_CHANGED);
  }
  const conflict = humanConflictReason(w.humanEditOwner(), w.editingScenesNow(), targetsOf(plan));
  return conflict ? one(conflict) : [];
}

// ── 3. 영역 계산(순수) ──

const floorGrid = (n: number) => Math.floor(n / FOCUS_GRID) * FOCUS_GRID;

/** 화면의 Focused 사각형에서 실제로 다시 그리는 안쪽(원본 픽셀) — 사방에서 맥락 여백만큼 들어온 곳(innerContextRect) */
export function focusRedrawRect(rect: AgentPixelRect, context: unknown): AgentPixelRect {
  const inner = innerContextRect(rect, normalizeFocusContext(context));
  return { x: rect.x + inner.x, y: rect.y + inner.y, w: inner.w, h: inner.h };
}

const contains = (outer: AgentPixelRect, inner: AgentPixelRect) =>
  inner.x >= outer.x && inner.y >= outer.y && inner.x + inner.w <= outer.x + outer.w && inner.y + inner.h <= outer.y + outer.h;

/**
 * 다시 그릴 곳(비율) → 화면의 Focused 사각형(원본 픽셀). 준 사각형을 마스크와 같은 8px 칸에 바깥쪽으로 맞추고(want), 사방에 맥락 여백을
 * 더한 뒤 이미지 안으로 자른다. 화면과 같은 clampFocusRect 가 그 사각형을 바꾸면(넓이 768² 등) 거부한다 — 조용히 줄이지 않음.
 * redraw = 그 사각형의 안쪽(실제로 다시 그리는 곳). 이미지 가장자리가 아니면 want 와 같다.
 */
export function focusPixelsOf(
  rect: AgentRatioRect,
  width: number,
  height: number,
  context?: unknown,
): { ok: true; rect: AgentPixelRect; redraw: AgentPixelRect; want: AgentPixelRect } | { ok: false; reason: string } {
  const side = Math.sqrt(FOCUS_MAX_AREA);
  const c = normalizeFocusContext(context);
  const want = ratioRectToPixels(rect, width, height);
  if (!want) return { ok: false, reason: `다시 그릴 곳이 원본 이미지(${width}×${height}) 안에 남지 않습니다(완전히 밖이거나 너무 작음).` };
  const x0 = Math.max(0, want.x - c);
  const y0 = Math.max(0, want.y - c);
  const x1 = Math.min(floorGrid(width), want.x + want.w + c);
  const y1 = Math.min(floorGrid(height), want.y + want.h + c);
  const outer = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  const fitted = outer.w > 0 && outer.h > 0 ? clampFocusRect(outer, width, height) : null;
  if (!fitted) {
    return { ok: false, reason: `원본 이미지(${width}×${height})가 너무 작아 Focused 영역을 둘 수 없습니다(각 변 ${FOCUS_MIN_SIDE}px 이상).` };
  }
  if (sameRect(fitted, outer)) return { ok: true, rect: fitted, redraw: focusRedrawRect(fitted, c), want };
  const cause =
    outer.w * outer.h > FOCUS_MAX_AREA
      ? `넓이가 상한 ${side}×${side}px 를 넘습니다`
      : `규칙(${FOCUS_GRID}px 격자, 넓이 ${side}×${side}px 이하, 각 변 ${FOCUS_MIN_SIDE}px 이상)에 맞지 않습니다`;
  return {
    ok: false,
    reason:
      `Focused 영역을 잡지 못했습니다 — 다시 그릴 곳 ${want.w}×${want.h}px 에 사방 맥락 여백 ${c}px 를 더한 ${outer.w}×${outer.h}px 의 ${cause}` +
      `(원본 ${width}×${height}). 줄여서 맞추지 않으니 더 작은 곳으로 다시 주세요.`,
  };
}

const overlaps = (a: AgentPixelRect, b: AgentPixelRect) =>
  Math.min(a.x + a.w, b.x + b.w) > Math.max(a.x, b.x) && Math.min(a.y + a.h, b.y + b.h) > Math.max(a.y, b.y);

/** 마스크 사각형 중 Focused 안쪽(innerContextRect)과 겹치는 것이 하나라도 있는가 */
export function maskTouchesFocusInner(mask: readonly AgentPixelRect[], focus: AgentPixelRect, context: number): boolean {
  const abs = focusRedrawRect(focus, context);
  return mask.some((r) => overlaps(r, abs));
}

type ReadOk = Extract<AgentImageReadOutcome, { ok: true }>;

interface Computed {
  entry: VariantEntry;
  img?: ReadOk;
  inspect: AgentVariantAttachInspect;
  /** 영역 기준 크기(새 이미지 또는 지금 원본) */
  base?: { width: number; height: number };
  maskPx?: AgentPixelRect[];
  focusPx?: AgentPixelRect;
  overlapNote?: string;
  /** 이미지 가장자리라 다시 그릴 곳이 준 곳보다 줄었을 때의 사실 한 줄 */
  focusNote?: string;
}

function computeEntry(c: Computed, problems: (p: WriteProblem) => void): Computed {
  const it = c.entry.item;
  const item = itemLabel(it);
  const base = c.img ? { width: c.img.width, height: c.img.height } : c.inspect.current;
  const needBase = !!it.mask || !!it.focus?.rect;
  if (needBase && !base) {
    problems({ item, reason: VARIANT_SIZE_UNKNOWN });
    return c;
  }
  let out: Computed = { ...c, ...(base ? { base } : {}) };
  if (it.mask && base) {
    const r = ratioRectsToPixels(it.mask, base.width, base.height);
    if (r.ok) out = { ...out, maskPx: r.rects };
    else for (const p of r.problems) problems({ item: `${item}.mask`, reason: p });
  }
  const preset = presetOf(c.entry.scene);
  if (it.focus?.rect && base) {
    const f = focusPixelsOf(it.focus.rect, base.width, base.height, preset?.focusContext);
    if (!f.ok) problems({ item: `${item}.focus`, reason: f.reason });
    else {
      const edge = contains(f.redraw, f.want) ? undefined : focusEdgeNote(it.scene, normalizeFocusContext(preset?.focusContext), f.want, f.redraw);
      out = { ...out, focusPx: f.rect, ...(edge ? { focusNote: edge } : {}) };
    }
  }
  // Focused 안쪽과 겹침(사실 한 줄) — 생성 때 쓰일 Focused 상태: 준 값, 없으면 지금 값(새 이미지면 화면과 같이 그 크기에 맞춘 사각형)
  if (out.maskPx && preset && presetSupportsFocus(preset)) {
    const enabled = it.focus ? it.focus.enabled : preset.focusEnabled === true;
    const currentRect = presetFocusRect(preset);
    const rect = out.focusPx ?? (currentRect && c.img ? (clampFocusRect(currentRect, c.img.width, c.img.height) ?? undefined) : (currentRect ?? undefined));
    const context = normalizeFocusContext(preset.focusContext);
    if (enabled && rect && !maskTouchesFocusInner(out.maskPx, rect, context)) out = { ...out, overlapNote: focusOverlapNote(it.scene, context) };
  }
  return out;
}

// ── 4. 실행 ──

interface SceneDone {
  name: string;
  changed: boolean;
  image?: { source: ReturnType<typeof sourceView>; width: number; height: number; replaced: boolean };
  sameImage?: true;
  maskCleared?: true;
  mask?: { width: number; height: number; rects: AgentPixelRect[] };
  focus?: { enabled: boolean; rect: AgentPixelRect | null };
  resolution?: { width: number; height: number };
  paidNotice?: string;
  overlapNote?: string;
  focusNote?: string;
}

interface VariantOutcome extends AsyncWriteOutcome {
  failure?: { head: string; problems: WriteProblem[]; filesLeft: boolean };
  scenes?: SceneDone[];
}

const errText = (e: unknown): string => (e instanceof Error && e.message ? e.message : typeof e === 'string' && e ? e : '알 수 없는 오류');

function labelOf(deps: AgentReadDeps, plan: VariantPlan): string {
  return deps.writer?.undoLabels.variantAttach?.(plan.entries.map((e) => e.item.scene)) ?? '';
}

function assignReasonText(out: Extract<AgentVariantAttachOutcome, { ok: false }>): string {
  return out.reason === 'gone'
    ? '대상 변형 씬(또는 그 작업 종류·사전 세팅)이 그사이 바뀌었습니다 — 다시 읽고 시도하세요.'
    : `대입 중 오류: ${out.detail ?? '알 수 없음'}`;
}

async function runVariant(ctx: ActionContext<AgentReadDeps>, plan: VariantPlan): Promise<VariantOutcome> {
  const deps = ctx.deps;
  const w = deps.writer;
  const fail = (head: string, problems: WriteProblem[], filesLeft: boolean): VariantOutcome => ({ changed: false, failure: { head, problems, filesLeft } });
  if (!variantWriterReady(w)) return fail(NO_WRITER, [], false);
  const inspect = w.variantAttachInspect as NonNullable<AgentWriteOps['variantAttachInspect']>;
  // 1. 읽기·살피기 — 전부(실패 사유를 모두 모은다). 첫 항목의 읽기는 이 동기 흐름에서 시작된다
  let found: Computed[] = [];
  let problems: WriteProblem[] = [];
  for (const entry of plan.entries) {
    const it = entry.item;
    let img: ReadOk | undefined;
    if (it.image) {
      const out = await readOne(w, plan.session, it.image);
      if (!out.ok) {
        problems = problems.concat([{ item: `${itemLabel(it)}.image 「${sourceLabel(it.image)}」`, reason: imageReadReasonText(out, !!it.image.output) }]);
        continue;
      }
      img = out;
    }
    const needSize = !img && (!!it.mask || !!it.focus?.rect);
    let info: AgentVariantAttachInspect;
    try {
      info = await inspect(plan.session, entry.scene, img ? { base64: img.base64, width: img.width, height: img.height } : undefined, needSize);
    } catch (e) {
      problems = problems.concat([{ item: itemLabel(it), reason: `지금 원본을 살피지 못했습니다: ${errText(e)}` }]);
      continue;
    }
    found = found.concat([{ entry, ...(img ? { img } : {}), inspect: info }]);
  }
  if (problems.length > 0) return fail(READ_FAILED_HEAD, problems, false);
  // 2. 영역 계산(순수)
  const computed = found.map((c) =>
    computeEntry(c, (p) => {
      problems = problems.concat([p]);
    }),
  );
  if (problems.length > 0) return fail(VARIANT_RECT_HEAD, problems, false);
  // 3. 동기 재확인
  const before = recheckVariant(deps, plan);
  if (before.length > 0) return fail(RECHECK_BEFORE_STORE_HEAD, before, false);
  // 4. 저장(새 파일만 — 프로젝트 상태는 바뀌지 않음)
  const storeImage = w.variantAttachStoreImage as NonNullable<AgentWriteOps['variantAttachStoreImage']>;
  const storeMask = w.variantAttachStoreMask as NonNullable<AgentWriteOps['variantAttachStoreMask']>;
  let stored = 0;
  let items: AgentVariantAttachAssign[] = [];
  for (const c of computed) {
    const it = c.entry.item;
    try {
      const newImage = c.img && !c.inspect.sameImage ? c.img : undefined;
      const imagePath = newImage ? await storeImage(plan.session, newImage.base64) : undefined;
      if (imagePath !== undefined) stored += 1;
      const maskPath = c.maskPx && c.base ? await storeMask(plan.session, c.base.width, c.base.height, c.maskPx) : undefined;
      if (maskPath !== undefined) stored += 1;
      const focus = it.focus ? { ...(c.focusPx ? { rect: c.focusPx } : {}), enabled: it.focus.enabled } : undefined;
      const assign: AgentVariantAttachAssign = {
        scene: it.scene,
        workflowType: c.entry.workflowType,
        ...(newImage && imagePath !== undefined
          ? {
              image: {
                path: imagePath,
                width: newImage.width,
                height: newImage.height,
                // 같은 항목에 새 마스크가 있으면 옛 마스크 판정은 쓰지 않는다(새 것으로 바꿈)
                mask: maskPath !== undefined ? ('none' as const) : c.inspect.mask,
                maskPath: c.inspect.maskPath,
              },
            }
          : {}),
        ...(maskPath !== undefined ? { mask: maskPath } : {}),
        ...(focus ? { focus } : {}),
      };
      if (assign.image || assign.mask !== undefined || assign.focus) items = items.concat([assign]);
    } catch (e) {
      return fail(
        stored > 0 ? `${STORE_FAILED_HEAD} ${IMAGE_ATTACH_FILES_LEFT}` : STORE_FAILED_HEAD,
        [{ item: itemLabel(it), reason: `저장 중 오류: ${errText(e)}` }],
        stored > 0,
      );
    }
  }
  const doneOf = (c: Computed, s?: Extract<AgentVariantAttachOutcome, { ok: true }>['scenes'][number]): SceneDone => {
    const it = c.entry.item;
    const replacedImage = c.img && !c.inspect.sameImage && it.image;
    return {
      name: it.scene,
      changed: !!s?.changed,
      ...(replacedImage && it.image
        ? { image: { source: sourceView(it.image), width: (c.img as ReadOk).width, height: (c.img as ReadOk).height, replaced: c.entry.hadImage } }
        : {}),
      ...(c.img && c.inspect.sameImage ? { sameImage: true as const } : {}),
      ...(s?.maskCleared ? { maskCleared: true as const } : {}),
      ...(c.maskPx && c.base ? { mask: { width: c.base.width, height: c.base.height, rects: c.maskPx } } : {}),
      ...(s?.focus ? { focus: s.focus } : {}),
      ...(s?.resolution ? { resolution: s.resolution } : {}),
      ...(s?.paidNotice ? { paidNotice: s.paidNotice } : {}),
      ...(c.overlapNote ? { overlapNote: c.overlapNote } : {}),
      ...(c.focusNote ? { focusNote: c.focusNote } : {}),
    };
  };
  // 바꿀 것이 없음(넣으려는 이미지가 모두 지금 원본과 같음) — 대입·기록 없음
  if (items.length === 0) return { changed: false, scenes: computed.map((c) => doneOf(c)) };
  // 5. 동기 재확인 한 번 더 — 실패면 대입하지 않는다(저장한 파일은 남음)
  const after = recheckVariant(deps, plan);
  if (after.length > 0) return fail(RECHECK_AFTER_STORE_HEAD, after, stored > 0);
  // 6. 대입(동기, 기록 하나)
  const out = (w.variantAttachAssign as NonNullable<AgentWriteOps['variantAttachAssign']>)(plan.session, items, labelOf(deps, plan));
  if (!out.ok) return fail(`${ASSIGN_FAILED_HEAD} ${IMAGE_ATTACH_FILES_LEFT}`, [{ item: '대입', reason: assignReasonText(out) }], stored > 0);
  const scenes = computed.map((c) => doneOf(c, out.scenes.find((s) => s.name === c.entry.item.scene)));
  return { changed: scenes.some((s) => s.changed), scenes };
}

// ── 5. 결과 ──

function previewVariant(plan: VariantPlan): AgentToolResult {
  return sizedPreview({
    ok: true,
    preview: true,
    note: PREVIEW_NOTE,
    project: plan.session.name,
    target: { kind: 'variant' },
    scenes: plan.entries.map((e) => ({
      scene: e.item.scene,
      revision: e.revision,
      workflowType: e.workflowType,
      ...(e.item.image ? { image: sourceView(e.item.image), replacesImage: e.hadImage } : {}),
      ...(e.item.mask ? { maskRects: e.item.mask.length } : {}),
      ...(e.item.focus ? { focus: { ...(e.item.focus.rect ?? {}), enabled: e.item.focus.enabled } } : {}),
    })),
    notes: [IMAGE_ATTACH_PREVIEW_NOTE],
  });
}

function notesOf(scenes: readonly SceneDone[]): string[] {
  const names = (pick: (s: SceneDone) => boolean) => scenes.filter(pick).map((s) => s.name);
  const cleared = names((s) => !!s.maskCleared);
  const same = names((s) => !!s.sameImage);
  return [
    ...(cleared.length > 0 ? [`${cleared.join('·')}: ${VARIANT_MASK_CLEARED}`] : []),
    ...(same.length > 0 ? [`${same.join('·')}: ${VARIANT_SAME_IMAGE}`] : []),
    ...scenes.flatMap((s) => (s.paidNotice ? [`${s.name}: ${s.paidNotice}`] : [])),
    ...scenes.flatMap((s) => (s.focusNote ? [s.focusNote] : [])),
    ...scenes.flatMap((s) => (s.overlapNote ? [s.overlapNote] : [])),
  ];
}

function reportVariant(
  ctx: ActionContext<AgentReadDeps>,
  plan: VariantPlan,
  extra: { savedNow: boolean; outcome: VariantOutcome | null },
): AgentToolResult {
  const outcome = extra.outcome;
  if (!outcome || outcome.failure || !outcome.scenes) {
    const f = outcome?.failure ?? { head: ASSIGN_FAILED_HEAD, problems: [], filesLeft: false };
    return refusal(f.head, f.problems, { project: plan.session.name, target: { kind: 'variant' }, ...(f.filesLeft ? { filesLeft: true } : {}) });
  }
  const scenes = outcome.scenes.map(({ paidNotice: _p, overlapNote: _o, focusNote: _f, focus, ...rest }) => {
    const scene = plan.session.inpaints.get(rest.name);
    // rect = 화면의 Focused 사각형(잘라 보내는 곳), redraw = 그 안쪽(다시 그릴 곳 — 마스크가 유효한 곳), context = 맥락 여백 px
    const context = normalizeFocusContext(scene ? presetOf(scene)?.focusContext : undefined);
    const focusView = focus ? { ...focus, ...(focus.rect ? { redraw: focusRedrawRect(focus.rect, context), context } : {}) } : undefined;
    return { ...rest, ...(focusView ? { focus: focusView } : {}), revision: scene ? revisionOfScene(plan.session, scene) : null };
  });
  // 이 호출이 마스크나 Focused 사각형을 넣었으면 그 모양을 보는 길을 한 줄로
  const gaveShape = outcome.changed && plan.input.variant.some((v) => !!v.mask || !!v.focus?.rect);
  const notes = notesOf(outcome.scenes).concat(gaveShape ? [MASK_VIEW_HINT] : []);
  return okResult({
    ok: true,
    ...(outcome.changed ? {} : { changed: false }),
    project: plan.session.name,
    target: { kind: 'variant' },
    scenes,
    ...(outcome.changed ? { undo: { label: labelOf(ctx.deps, plan), note: VARIANT_UNDO_NOTE } } : { note: VARIANT_NO_CHANGE }),
    ...(notes.length > 0 ? { notes } : {}),
    ...(extra.savedNow ? { savedNow: true } : {}),
  }).result;
}

function steps(ctx: ActionContext<AgentReadDeps>, input: ImageAttachVariantInput) {
  const session = requireWriteSession(ctx.deps);
  return {
    session,
    prepare: () => prepareVariant(session, ctx.deps, input),
    preview: (plan: VariantPlan) => previewVariant(plan),
    hasChanges: () => true,
    targets: (plan: VariantPlan) => targetsOf(plan),
    applyAsync: (plan: VariantPlan) => runVariant(ctx, plan),
    report: (plan: VariantPlan, _style: unknown, extra: { savedNow: boolean; outcome: VariantOutcome | null }) => reportVariant(ctx, plan, extra),
    reportFailure: (plan: VariantPlan, error: unknown) =>
      refusal(`이미지 붙이기 처리 중 오류가 났습니다: ${errText(error)} 프로젝트 값은 바꾸지 않았습니다. ${IMAGE_ATTACH_FILES_LEFT}`, [], {
        project: plan.session.name,
      }),
    // 대입은 실행기가 던지지 않고 결과로 답한다 — 던졌다면 대입 전이다
    mayHaveChangedOnFailure: () => false,
    activity: (plan: VariantPlan, outcome: VariantOutcome) => {
      const names = (outcome.scenes ?? []).filter((s) => s.changed).map((s) => s.name);
      return { tool: 'inpaint_image' as const, label: labelOf(ctx.deps, plan), changedCount: names.length, targets: names };
    },
  };
}

/** inpaint_image 의 도구 입력 읽기 — 받는 칸은 scenes 하나 */
export function parseInpaintImage(args: unknown): ImageAttachVariantInput {
  const obj = readArgs(args, ['scenes']);
  return parseImageAttachVariant(obj.scenes);
}

/** inpaint_image 의 실행·미리보기(계획 모드 = 준비만, 파일을 읽지 않음) */
export function runImageAttachVariant(input: ImageAttachVariantInput, ctx: ActionContext<AgentReadDeps>, previewOnly: boolean): Promise<AgentToolResult> {
  return executeAsyncWrite(ctx, steps(ctx, input), previewOnly);
}

export const variantTargetScenes = (input: ImageAttachVariantInput): readonly AgentSceneRef[] =>
  input.variant.map((v) => ({ type: 'inpaint' as const, name: v.scene }));

export function describeImageAttachVariant(input: ImageAttachVariantInput): string {
  const parts = [
    ...(input.variant.some((v) => v.image) ? ['원본 이미지'] : []),
    ...(input.variant.some((v) => v.mask) ? ['마스크'] : []),
    ...(input.variant.some((v) => v.focus) ? ['Focused 영역'] : []),
  ];
  const names = input.variant.map((v) => v.scene);
  return `이미지 붙이기(변형 씬 ${names.length === 1 ? `「${names[0]}」` : `${names.length}개`}: ${parts.join('·')})`;
}
