// image_derive — 생성 이미지로 새것 만들기. 순수 TypeScript — 복사·읽기·저장·등록은 실행기(makeImageCopies·variantRead·variantStore·variantAssign)로만.
//
// · op copy = 화면 「복제」(to 생략 — 같은 씬)·「다른 씬으로 복사」(to). 생성 씬·변형 씬 모두 원본·대상(붙여넣기와 같은 범위 — 모드 동등).
//   새 이름·덮어쓰기 없음·바이트 그대로, 되돌리기 1항목(만든 파일을 이미지 휴지통으로 — 화면과 같은 기록). 개정 번호 없음(image_mark 와 같이
//   파일이 지금 그 씬의 보이는 목록에 있는가로 대조). 이름이 하나라도 없으면 아무것도 하지 않고 모두 알린다.
// · op new_variant = 화면 「인페인팅 씬 생성」·「이미지 변형 → 이미지 변형 씬 생성」. 워크플로우는 i2i·inpaint 만(미러·이미지 수정 없음).
//   프롬프트 구성 3택은 prompt_layout 으로(창 없음 — 원본이 조합 모드 변형 씬이면 묻지 않고 승계). 이름 = 원본 씬 이름 + 번호(호출 안에서 겹치지 않게).
//   변형 씬 목록의 listRevision 대조. 읽기 → 재확인 → 저장(이미지·마스크) → 재확인 → 동기 등록(되돌리기 1항목). 저장 뒤 재확인이 실패하면
//   등록하지 않는다(저장한 파일은 남음 — image_attach 와 같은 안내).
// · mask(inpaint 만) = 이미지 너비·높이에 대한 0~1 비율 사각형 1~8개 → agentMaskRects 로 원본 픽셀 → 편집기와 같은 형식의 마스크 파일(씬마다 새 파일).

import { ActionInputError, readArgs } from './agentActions';
import type { ActionContext, ActionDef } from './agentActions';
import type { AgentToolResult } from './agentEndpoint';
import { WRITE_REASON_BUSY, WRITE_REASON_MIRROR } from './agentGate';
import { IMAGE_NAME_MAX_LENGTH, pickNamed } from './agentImageView';
import { MASK_RECTS_MAX, MASK_VIEW_HINT, parseMaskRects, ratioRectsToPixels } from './agentMaskRects';
import type { AgentRatioRect } from './agentMaskRects';
import { okResult, sceneTypeOf } from './agentReadShared';
import { sceneListRevisionOfSession } from './agentRevision';
import { SCENE_NAME_MAX_LENGTH } from './agentToolDefs';
import {
  executeAsyncWrite,
  findScene,
  humanConflictReason,
  itemArray,
  itemString,
  listRevisionProblem,
  NO_WRITER,
  PARTIAL_CHANGE_NOTE,
  PREVIEW_NOTE,
  readItemArgs,
  refusal,
  requireWriteSession,
  REVISION_CHANGED,
  REVISION_MAX_LENGTH,
  REVISION_OTHER_PROJECT,
  sceneKindWord,
  sizedPreview,
  writerAvailable,
} from './agentWriteShared';
import type { AgentPixelRect, AgentVariantLayout, AgentVariantReadOutcome, AsyncWriteOutcome, Prepared, WriteProblem } from './agentWriteShared';
import type { AgentReadDeps, AgentSceneView, AgentSessionView } from './agentReadTools';
import {
  imageSourceArg,
  imageSourceReadReasonText,
  readOne,
  sourceLabel,
  sourceView,
} from './agentImageAttach';
import type { ImageAttachSource } from './agentImageAttach';

/** copy 한 번의 파일 수 */
export const IMAGE_USE_NAMES_MAX = 100;
/** new_variant 한 번의 항목 수 */
export const IMAGE_USE_ITEMS_MAX = 20;

type SceneType = 'scene' | 'inpaint';

export interface ImageUseCopyInput {
  op: 'copy';
  type: SceneType;
  scene: string;
  names: string[];
  to?: string;
  toType: SceneType;
}

/** 생성 이미지 한 장(scene·name) 또는 프로젝트 바깥의 이미지 한 장(file — PC 경로·대화에 붙인 이미지의 번호, 2026-12-13) */
export interface ImageUseVariantItem {
  scene?: string;
  name?: string;
  file?: ImageAttachSource;
  mask?: AgentRatioRect[];
}

/** 바깥 이미지로 만드는 변형 씬의 이름 머리(뒤에 0부터의 번호 — 원본 씬이 없어 씬 이름을 쓸 수 없다) */
export const IMAGE_USE_OUTSIDE_NAME = '이미지';
export const IMAGE_USE_OUTSIDE_WITH_SCENE = (w: string) =>
  `${w}: path·attachment(프로젝트 바깥의 이미지)는 scene·name과 함께 쓰지 않습니다. 항목 하나에 이미지 한 장입니다.`;
export const IMAGE_USE_OUTSIDE_SINGLE_NOTE =
  'path·attachment 항목은 원본 씬이 없어 prompt_layout을 쓰지 않고 single로 만들었습니다(프롬프트는 scene_write로 채우세요).';
export const IMAGE_USE_OUTSIDE_NAME_NOTE = 'path·attachment 항목의 씬 이름은 「이미지+번호」로 정했습니다(scene_rename으로 바꿀 수 있음).';

export interface ImageUseVariantInput {
  op: 'new_variant';
  listRevision: string;
  type: SceneType;
  workflow: 'i2i' | 'inpaint';
  layout: AgentVariantLayout;
  items: ImageUseVariantItem[];
}

export type ImageUseInput = ImageUseCopyInput | ImageUseVariantInput;

const COPY_KEYS = ['op', 'type', 'scene', 'names', 'to', 'to_type'];
const VARIANT_KEYS = ['op', 'list_revision', 'type', 'workflow', 'prompt_layout', 'items'];

export const IMAGE_USE_MASK_I2I = (w: string) => `${w}: mask는 workflow: 'inpaint'에서만 씁니다(i2i는 마스크 없음).`;
export const IMAGE_USE_NAME_PATH = (w: string) => `${w}는 경로가 아닌 파일 이름만 받습니다(/ 와 \\ 없이 — scene_read의 images 그대로).`;

function sceneName(o: Record<string, unknown>, key: string, where: string): string {
  const v = o[key];
  if (typeof v !== 'string' || v.length === 0 || v.length > SCENE_NAME_MAX_LENGTH) {
    throw new ActionInputError(`${where}: ${key}는 1~${SCENE_NAME_MAX_LENGTH}자의 씬 이름이어야 합니다.`);
  }
  return v;
}

function fileName(v: unknown, where: string): string {
  if (typeof v !== 'string' || v.length === 0 || v.length > IMAGE_NAME_MAX_LENGTH) {
    throw new ActionInputError(`${where}는 1~${IMAGE_NAME_MAX_LENGTH}자의 이미지 파일 이름이어야 합니다.`);
  }
  if (/[\\/]/.test(v)) throw new ActionInputError(IMAGE_USE_NAME_PATH(where));
  return v;
}

function sceneTypeAt(obj: Record<string, unknown>, key: string): SceneType {
  const v = obj[key];
  if (v === undefined) return 'scene';
  if (v !== 'scene' && v !== 'inpaint') throw new ActionInputError(`${key}는 'scene' 또는 'inpaint'여야 합니다.`);
  return v;
}

export function parseImageUse(args: unknown): ImageUseInput {
  const all = readArgs(args, Array.from(new Set(COPY_KEYS.concat(VARIANT_KEYS))));
  const op = all.op;
  if (op !== 'copy' && op !== 'new_variant') throw new ActionInputError("op는 'copy' 또는 'new_variant'여야 합니다.");
  const allowed = op === 'copy' ? COPY_KEYS : VARIANT_KEYS;
  const stray = Object.keys(all).filter((k) => !allowed.includes(k));
  if (stray.length > 0) throw new ActionInputError(`op ${op}에는 ${stray.join(', ')}를 쓰지 않습니다 — 받는 입력: ${allowed.join(', ')}`);
  const type = sceneTypeOf(all);
  if (op === 'copy') {
    const names = itemArray(all, 'names', IMAGE_USE_NAMES_MAX).map((n, i) => fileName(n, `names[${i}]`));
    const to = all.to === undefined ? undefined : sceneName(all, 'to', 'copy');
    return { op, type, scene: sceneName(all, 'scene', 'copy'), names, ...(to !== undefined ? { to } : {}), toType: sceneTypeAt(all, 'to_type') };
  }
  const listRevision = itemString(all, 'list_revision', 'new_variant', REVISION_MAX_LENGTH, { required: true, nonEmpty: true }) as string;
  const workflow = all.workflow;
  if (workflow !== 'i2i' && workflow !== 'inpaint') {
    throw new ActionInputError("workflow는 'i2i' 또는 'inpaint'여야 합니다(이미지 미러·이미지 수정 변형 씬은 만들지 않습니다).");
  }
  const lay = all.prompt_layout ?? 'single';
  if (lay !== 'single' && lay !== 'shared' && lay !== 'snapshot') {
    throw new ActionInputError("prompt_layout은 'single'·'shared'·'snapshot' 중 하나여야 합니다.");
  }
  const items = itemArray(all, 'items', IMAGE_USE_ITEMS_MAX).map((raw, at): ImageUseVariantItem => {
    const w = `items[${at}]`;
    const o = readItemArgs(raw, w, ['scene', 'name', 'path', 'attachment', 'mask']);
    const outside = o.path !== undefined || o.attachment !== undefined;
    if (outside && (o.scene !== undefined || o.name !== undefined)) throw new ActionInputError(IMAGE_USE_OUTSIDE_WITH_SCENE(w));
    const item: ImageUseVariantItem = outside
      ? {
          file: imageSourceArg(
            { ...(o.path !== undefined ? { path: o.path } : {}), ...(o.attachment !== undefined ? { attachment: o.attachment } : {}) },
            w,
          ),
        }
      : { scene: sceneName(o, 'scene', w), name: fileName(o.name, `${w}.name`) };
    if (o.mask === undefined) return item;
    if (workflow !== 'inpaint') throw new ActionInputError(IMAGE_USE_MASK_I2I(w));
    return { ...item, mask: parseMaskRects(o.mask, `${w}.mask`) };
  });
  return { op, listRevision, type, workflow, layout: lay, items };
}

// ── 준비(동기 — 두 번 불린다) ──

export const IMAGE_USE_NOT_LISTED =
  '지금 그 씬의 이미지 목록에 없습니다(지웠거나 이름이 다름). scene_read의 images: true로 파일 이름을 확인하세요.';

function notFoundReason(session: AgentSessionView, type: SceneType): string {
  return `이 프로젝트(${session.name})의 ${sceneKindWord(type)} 씬 목록에 없습니다. scene_read로 이름을 확인하세요.`;
}

function outputsOf(deps: AgentReadDeps, session: AgentSessionView, scene: AgentSceneView): readonly string[] {
  try {
    return deps.getOutputs(session, scene);
  } catch {
    return [];
  }
}

interface CopyPlan {
  op: 'copy';
  session: AgentSessionView;
  input: ImageUseCopyInput;
  source: AgentSceneView;
  target: AgentSceneView;
  kind: 'duplicate' | 'copy';
  names: string[];
}

interface VariantTarget {
  at: number;
  /** 생성 이미지 항목 = 원본 씬과 파일 이름, 바깥 이미지 항목 = file */
  source?: AgentSceneView;
  image?: string;
  file?: ImageAttachSource;
  newName: string;
  mask?: AgentRatioRect[];
}

interface VariantPlan {
  op: 'new_variant';
  session: AgentSessionView;
  input: ImageUseVariantInput;
  targets: VariantTarget[];
  fingerprint: string;
}

type ImageUsePlan = CopyPlan | VariantPlan;

const HEAD = '조건에 맞지 않는 항목이 있어 아무것도 바꾸지 않았습니다(전부 아니면 전무). 항목별 사유:';

function prepareCopy(session: AgentSessionView, deps: AgentReadDeps, input: ImageUseCopyInput): Prepared<CopyPlan> {
  let problems: WriteProblem[] = [];
  const source = findScene(session, input.type, input.scene);
  if (!source) problems = problems.concat([{ item: `scene 「${input.scene}」`, reason: notFoundReason(session, input.type) }]);
  const target = input.to === undefined ? source : findScene(session, input.toType, input.to);
  if (input.to !== undefined && !target) problems = problems.concat([{ item: `to 「${input.to}」`, reason: notFoundReason(session, input.toType) }]);
  if (source) {
    const { notFound } = pickNamed(outputsOf(deps, session, source), input.names);
    problems = problems.concat(notFound.map((n) => ({ item: `names 「${n}」`, reason: IMAGE_USE_NOT_LISTED })));
  }
  if (problems.length > 0 || !source || !target) return { ok: false, result: refusal(HEAD, problems) };
  const names = input.names.filter((n, i) => input.names.indexOf(n) === i);
  return {
    ok: true,
    plan: { op: 'copy', session, input, source, target, kind: target === source ? 'duplicate' : 'copy', names },
    edits: [],
    fingerprint: JSON.stringify(['image_derive', input]),
  };
}

/** 원본 씬 이름 + 0부터의 번호 중 변형 씬 목록·이미 정한 이름에 없는 첫 이름(화면 nextVariantSceneName 과 같은 규칙) */
export function nextVariantName(taken: { has(name: string): boolean }, base: string, reserved: readonly string[]): string {
  let n = 0;
  while (taken.has(base + n) || reserved.includes(base + n)) n += 1;
  return base + n;
}

export function prepareVariant(session: AgentSessionView, deps: AgentReadDeps, input: ImageUseVariantInput): Prepared<VariantPlan> {
  let problems: WriteProblem[] = [];
  const current = sceneListRevisionOfSession(session, 'inpaint');
  const bad = listRevisionProblem(input.listRevision, current);
  if (bad) problems = problems.concat([{ item: 'list_revision', reason: bad }]);
  let targets: VariantTarget[] = [];
  let reserved: string[] = [];
  // 바깥 이미지 항목의 이름은 생성 씬·변형 씬 어느 쪽에도 없는 것으로(같은 이름이면 이미지 폴더가 얽힌다)
  const anyScene = { has: (name: string) => session.inpaints.has(name) || session.scenes.has(name) };
  input.items.forEach((it, at) => {
    if (it.file) {
      const newName = nextVariantName(anyScene, IMAGE_USE_OUTSIDE_NAME, reserved);
      reserved = reserved.concat([newName]);
      targets = targets.concat([{ at, file: it.file, newName, ...(it.mask ? { mask: it.mask } : {}) }]);
      return;
    }
    const label = `items[${at}] 「${it.scene}」`;
    const source = findScene(session, input.type, it.scene as string);
    if (!source) {
      problems = problems.concat([{ item: label, reason: notFoundReason(session, input.type) }]);
      return;
    }
    if (!outputsOf(deps, session, source).includes(it.name as string)) {
      problems = problems.concat([{ item: `${label} 「${it.name}」`, reason: IMAGE_USE_NOT_LISTED }]);
      return;
    }
    const newName = nextVariantName(session.inpaints, source.name, reserved);
    reserved = reserved.concat([newName]);
    targets = targets.concat([{ at, source, image: it.name as string, newName, ...(it.mask ? { mask: it.mask } : {}) }]);
  });
  if (problems.length > 0) return { ok: false, result: refusal(HEAD, problems) };
  const fingerprint = JSON.stringify(['image_derive', input, current, reserved]);
  return { ok: true, plan: { op: 'new_variant', session, input, targets, fingerprint }, edits: [], fingerprint };
}

function prepareImageUse(session: AgentSessionView, deps: AgentReadDeps, input: ImageUseInput): Prepared<ImageUsePlan> {
  return input.op === 'copy' ? prepareCopy(session, deps, input) : prepareVariant(session, deps, input);
}

// ── 실행 ──

interface ImageUseOutcome extends AsyncWriteOutcome {
  created?: readonly string[];
  failed?: number;
  label?: string;
  scenes?: VariantDone[];
  failure?: { head: string; problems: WriteProblem[]; filesLeft: boolean };
}

interface VariantDone {
  target: VariantTarget;
  read: Extract<AgentVariantReadOutcome, { ok: true }>;
  maskPixels?: AgentPixelRect[];
}

const errText = (e: unknown): string => (e instanceof Error && e.message ? e.message : typeof e === 'string' && e ? e : '알 수 없는 오류');

export const IMAGE_USE_FILES_LEFT = '저장한 첨부 파일은 프로젝트 첨부 폴더에 남아 있습니다(어느 씬도 가리키지 않음).';
export const IMAGE_USE_READ_HEAD = '원본 이미지를 읽지 못해 아무것도 만들지 않았습니다. 항목별 사유:';
export const IMAGE_USE_RECHECK_HEAD = '읽는 사이 상태가 바뀌어 아무것도 만들지 않았습니다:';
export const IMAGE_USE_STORE_HEAD = '첨부 파일 저장 중 오류가 나 변형 씬을 만들지 않았습니다:';
export const IMAGE_USE_ASSIGN_HEAD = '변형 씬을 등록하지 못했습니다:';
export const IMAGE_USE_NO_SETUP =
  '현재 생성 설정(사전 세팅)을 찾을 수 없어 조합 모드(shared·snapshot)를 만들 수 없습니다 — 이미지생성 쪽에서 사전 세팅을 선택하게 하거나 prompt_layout: single로 부르세요.';
export const IMAGE_USE_NO_MASK_NOTE =
  '마스크가 없어 이대로는 생성되지 않음 — image_attach로 영역을 주거나 사용자가 편집기에서 그려야 함.';

function readReason(out: Extract<AgentVariantReadOutcome, { ok: false }>): string {
  if (out.reason === 'no-setup') return IMAGE_USE_NO_SETUP;
  if (out.reason === 'decode-failed') return `이미지를 열지 못했습니다${out.detail ? `(${out.detail})` : ''}.`;
  return `파일을 읽지 못했습니다${out.detail ? `(${out.detail})` : ''}.`;
}

/** 기다림 뒤 동기 재확인 — 같은 프로젝트·미러·바쁨·준비 단계 판정 전부(개정 번호·이름 포함)·사람 충돌. 통과면 빈 목록. */
export function recheckVariant(deps: AgentReadDeps, plan: VariantPlan): WriteProblem[] {
  const w = deps.writer;
  const one = (reason: string): WriteProblem[] => [{ item: '대상', reason }];
  if (!w) return one(NO_WRITER);
  if (deps.getSession() !== plan.session) return one(REVISION_OTHER_PROJECT);
  if (w.mirrorNow(plan.session)) return one(WRITE_REASON_MIRROR);
  if (w.resourceBusyNow(plan.session)) return one(WRITE_REASON_BUSY);
  const again = prepareVariant(plan.session, deps, plan.input);
  if (!again.ok) return one(REVISION_CHANGED);
  if (again.fingerprint !== plan.fingerprint) return one(REVISION_CHANGED);
  const conflict = humanConflictReason(w.humanEditOwner(), w.editingScenesNow(), { scenes: [], workflow: false });
  return conflict ? one(conflict) : [];
}

/** 항목의 이름표(사유 줄) — 생성 이미지 = 씬과 파일 이름, 바깥 이미지 = 경로·「대화에 붙인 이미지 N」 */
const targetLabel = (t: VariantTarget): string =>
  t.file ? `items[${t.at}] 「${sourceLabel(t.file)}」` : `items[${t.at}] 「${t.source?.name}」 「${t.image}」`;
/** 결과의 from 칸 */
const targetFrom = (t: VariantTarget) => {
  if (!t.file) return { scene: t.source?.name, image: t.image };
  const view = sourceView(t.file);
  return typeof view === 'string' ? { path: view } : view;
};

/** 항목 하나의 읽기 — 생성 이미지는 variantRead, 바깥 이미지는 읽어 검사한 뒤 variantReadImage. 못 읽으면 사유 글. */
async function readTarget(
  w: NonNullable<AgentReadDeps['writer']>,
  plan: VariantPlan,
  t: VariantTarget,
): Promise<Extract<AgentVariantReadOutcome, { ok: true }> | string> {
  let out: AgentVariantReadOutcome;
  try {
    if (t.file) {
      if (!w.variantReadImage || (t.file.path !== undefined && !w.imageAttachRead)) return NO_WRITER;
      const bytes = await readOne(w, plan.session, t.file);
      if (!bytes.ok) return imageSourceReadReasonText(bytes, t.file);
      out = await w.variantReadImage(bytes.base64, plan.input.workflow);
    } else {
      const read = w.variantRead as NonNullable<typeof w.variantRead>;
      out = await read(plan.session, t.source as AgentSceneView, t.image as string, plan.input.workflow, plan.input.layout);
    }
  } catch (e) {
    out = { ok: false, reason: 'read-failed', detail: errText(e) };
  }
  return out.ok ? out : readReason(out);
}

function labelOfVariant(deps: AgentReadDeps, plan: VariantPlan): string {
  const names = plan.targets.map((t) => t.newName);
  return deps.writer?.undoLabels.variantCreate?.(names) ?? `에이전트: 변형 씬 생성 ${names.length}개`;
}

async function runCopy(ctx: ActionContext<AgentReadDeps>, plan: CopyPlan): Promise<ImageUseOutcome> {
  const w = ctx.deps.writer;
  if (!w?.makeImageCopies) throw new Error(NO_WRITER);
  // 첫 await 전에 서비스 호출이 시작된다
  const out = await w.makeImageCopies(plan.session, plan.source, plan.target, plan.names, plan.kind);
  const label = w.undoLabels.imageCopy?.(plan.kind, out.created.length, plan.target.name) ?? '';
  return { changed: out.created.length > 0, created: out.created, failed: out.failed, label };
}

async function runVariant(ctx: ActionContext<AgentReadDeps>, plan: VariantPlan): Promise<ImageUseOutcome> {
  const deps = ctx.deps;
  const w = deps.writer;
  const fail = (head: string, problems: WriteProblem[], filesLeft: boolean): ImageUseOutcome => ({
    changed: false,
    failure: { head, problems, filesLeft },
  });
  if (!w?.variantRead || !w.variantStore || !w.variantAssign) return fail(NO_WRITER, [], false);
  // 1. 읽기 — 전부(사유를 모두 모은다). 첫 항목의 읽기는 이 동기 흐름에서 시작된다
  let done: VariantDone[] = [];
  let problems: WriteProblem[] = [];
  for (const t of plan.targets) {
    const out = await readTarget(w, plan, t);
    const item = targetLabel(t);
    if (typeof out === 'string') {
      problems = problems.concat([{ item, reason: out }]);
      continue;
    }
    if (t.mask) {
      const px = ratioRectsToPixels(t.mask, out.width, out.height);
      if (!px.ok) {
        problems = problems.concat(px.problems.map((p) => ({ item: `${item} mask`, reason: p })));
        continue;
      }
      done = done.concat([{ target: t, read: out, maskPixels: px.rects }]);
    } else {
      done = done.concat([{ target: t, read: out }]);
    }
  }
  if (problems.length > 0) return fail(IMAGE_USE_READ_HEAD, problems, false);
  // 2. 동기 재확인
  const before = recheckVariant(deps, plan);
  if (before.length > 0) return fail(IMAGE_USE_RECHECK_HEAD, before, false);
  // 3. 저장(새 파일만 — 프로젝트 값은 바뀌지 않음)
  let storedAny = false;
  for (const d of done) {
    try {
      await w.variantStore(plan.session, d.read.draft, d.maskPixels);
      storedAny = true;
    } catch (e) {
      return fail(
        storedAny ? `${IMAGE_USE_STORE_HEAD} ${IMAGE_USE_FILES_LEFT}` : IMAGE_USE_STORE_HEAD,
        [{ item: targetLabel(d.target), reason: `저장 중 오류: ${errText(e)}` }],
        storedAny,
      );
    }
  }
  // 4. 동기 재확인 한 번 더 — 실패면 등록하지 않는다(저장한 파일은 남음)
  const after = recheckVariant(deps, plan);
  if (after.length > 0) return fail(`${IMAGE_USE_RECHECK_HEAD} ${IMAGE_USE_FILES_LEFT}`, after, true);
  // 5. 등록(동기, 기록 하나)
  const label = labelOfVariant(deps, plan);
  const out = w.variantAssign(
    plan.session,
    done.map((d) => ({ draft: d.read.draft, name: d.target.newName })),
    label,
  );
  if (!out.ok) return fail(`${IMAGE_USE_ASSIGN_HEAD} ${IMAGE_USE_FILES_LEFT}`, [{ item: '등록', reason: out.reason }], true);
  return { changed: true, scenes: done, label };
}

function runImageUse(ctx: ActionContext<AgentReadDeps>, plan: ImageUsePlan): Promise<ImageUseOutcome> {
  return plan.op === 'copy' ? runCopy(ctx, plan) : runVariant(ctx, plan);
}

// ── 결과 ──

export const IMAGE_USE_COPY_UNDO_NOTE = '되돌리기 한 번으로 이 호출이 만든 파일이 모두 이미지 휴지통으로 갑니다(원본은 그대로).';
export const IMAGE_USE_VARIANT_UNDO_NOTE = '되돌리기 한 번으로 이 호출이 만든 변형 씬이 모두 씬 휴지통으로 갑니다(첨부 파일은 남음).';

function variantRows(done: readonly VariantDone[], input: ImageUseVariantInput) {
  return done.map((d) => ({
    scene: d.target.newName,
    from: targetFrom(d.target),
    ...(d.read.resolution ? { resolution: `${d.read.resolution.width}x${d.read.resolution.height}` } : {}),
    prompt_layout: d.read.layout,
    ...(d.read.inherited ? { inherited: true } : {}),
    ...(d.maskPixels ? { mask: d.maskPixels } : {}),
    ...(d.read.paidNotice ? { paid: d.read.paidNotice } : {}),
    ...(input.workflow === 'inpaint' && !d.maskPixels ? { note: IMAGE_USE_NO_MASK_NOTE } : {}),
  }));
}

function variantNotes(done: readonly VariantDone[], input: ImageUseVariantInput): string[] {
  const inherited = done.some((d) => d.read.inherited);
  const fromCurrent = done.some((d) => d.read.fromCurrent);
  return [
    ...(inherited && input.layout !== 'single'
      ? ['원본이 조합 모드 변형 씬인 항목은 prompt_layout을 쓰지 않고 그 조합을 물려받았습니다(inherited).']
      : inherited
        ? ['원본이 조합 모드 변형 씬인 항목은 그 조합을 물려받았습니다(inherited).']
        : []),
    ...(fromCurrent
      ? ['원본이 변형 씬인 조합 항목은 현재 프롬프트를 중간 프롬프트로 옮겼습니다 — 상위·하위 프롬프트와 전역 네거티브가 사전 세팅에서 붙으니 겹치는 태그를 다듬으세요.']
      : []),
    ...(done.some((d) => d.target.file) ? [IMAGE_USE_OUTSIDE_NAME_NOTE] : []),
    ...(input.layout !== 'single' && done.some((d) => d.target.file) ? [IMAGE_USE_OUTSIDE_SINGLE_NOTE] : []),
    ...(done.some((d) => d.maskPixels) ? [MASK_VIEW_HINT] : []),
  ];
}

function reportImageUse(ctx: ActionContext<AgentReadDeps>, plan: ImageUsePlan, extra: { savedNow: boolean; outcome: ImageUseOutcome | null }): AgentToolResult {
  const out = extra.outcome;
  const saved = extra.savedNow ? { savedNow: true } : {};
  if (plan.op === 'copy') {
    const created = out?.created ?? [];
    if (created.length === 0) {
      return refusal(`파일을 하나도 복사하지 못했습니다(${out?.failed ?? 0}장 실패). 다시 읽어 상태를 확인하세요.`, [], { project: plan.session.name });
    }
    return okResult({
      ok: true,
      project: plan.session.name,
      op: 'copy',
      from: { type: plan.input.type, scene: plan.source.name },
      to: { type: plan.input.to === undefined ? plan.input.type : plan.input.toType, scene: plan.target.name },
      created,
      ...((out?.failed ?? 0) > 0 ? { failed: out?.failed } : {}),
      undo: { label: out?.label ?? '', note: IMAGE_USE_COPY_UNDO_NOTE },
      ...saved,
    }).result;
  }
  if (!out || out.failure || !out.changed) {
    const f = out?.failure ?? { head: IMAGE_USE_ASSIGN_HEAD, problems: [], filesLeft: false };
    return refusal(f.head, f.problems, { project: plan.session.name, ...(f.filesLeft ? { filesLeft: true } : {}) });
  }
  const done = out.scenes ?? [];
  const notes = variantNotes(done, plan.input);
  return okResult({
    ok: true,
    project: plan.session.name,
    op: 'new_variant',
    workflow: plan.input.workflow,
    created: variantRows(done, plan.input),
    listRevision: sceneListRevisionOfSession(plan.session, 'inpaint'),
    undo: { label: out.label ?? labelOfVariant(ctx.deps, plan), note: IMAGE_USE_VARIANT_UNDO_NOTE },
    ...(notes.length > 0 ? { notes } : {}),
    ...saved,
  }).result;
}

function previewImageUse(plan: ImageUsePlan): AgentToolResult {
  if (plan.op === 'copy') {
    return sizedPreview({
      ok: true,
      preview: true,
      note: PREVIEW_NOTE,
      project: plan.session.name,
      op: 'copy',
      kind: plan.kind,
      from: { type: plan.input.type, scene: plan.source.name },
      to: { type: plan.input.to === undefined ? plan.input.type : plan.input.toType, scene: plan.target.name },
      names: plan.names,
      notes: ['새 파일 이름은 실행할 때 정해집니다(덮어쓰지 않음).', IMAGE_USE_COPY_UNDO_NOTE],
    });
  }
  return sizedPreview({
    ok: true,
    preview: true,
    note: PREVIEW_NOTE,
    project: plan.session.name,
    op: 'new_variant',
    workflow: plan.input.workflow,
    prompt_layout: plan.input.layout,
    changes: plan.targets.map((t) => ({
      scene: t.newName,
      from: targetFrom(t),
      ...(t.mask ? { maskRects: t.mask.length } : plan.input.workflow === 'inpaint' ? { note: IMAGE_USE_NO_MASK_NOTE } : {}),
    })),
    notes: ['해상도·1MP 초과 여부·조합 승계는 실행할 때 이미지를 읽어 정합니다.', IMAGE_USE_VARIANT_UNDO_NOTE],
  });
}

function steps(ctx: ActionContext<AgentReadDeps>, input: ImageUseInput) {
  const session = requireWriteSession(ctx.deps);
  return {
    session,
    prepare: () => prepareImageUse(session, ctx.deps, input),
    preview: (plan: ImageUsePlan) => previewImageUse(plan),
    hasChanges: () => true,
    // 새 파일·새 씬만 만든다 — 씬 칸을 고치지 않음(입력 중인 곳을 가릴 수 없을 때만 걸림)
    targets: () => ({ scenes: [], workflow: false }),
    applyAsync: (plan: ImageUsePlan) => runImageUse(ctx, plan),
    report: (plan: ImageUsePlan, _style: unknown, extra: { savedNow: boolean; outcome: ImageUseOutcome | null }) => reportImageUse(ctx, plan, extra),
    reportFailure: (plan: ImageUsePlan, error: unknown) =>
      refusal(`처리 중 오류가 났습니다: ${errText(error)} ${PARTIAL_CHANGE_NOTE}`, [], { project: plan.session.name }),
    // 복사는 여러 파일을 차례로 — 일부가 생겼을 수 있다. 변형 씬 등록은 던지지 않고 결과로 답한다
    mayHaveChangedOnFailure: (plan: ImageUsePlan) => plan.op === 'copy',
    activity: (plan: ImageUsePlan, outcome: ImageUseOutcome) => ({
      tool: 'image_derive' as const,
      label: outcome.label ?? '',
      changedCount: plan.op === 'copy' ? (outcome.created?.length ?? 0) : (outcome.scenes?.length ?? 0),
      targets: plan.op === 'copy' ? [plan.target.name] : (outcome.scenes ?? []).map((d) => d.target.newName),
      linkUndo: true,
    }),
  };
}

export const IMAGE_USE_DESCRIPTION =
  '생성 이미지로 새것 만들기. names·name = scene_read의 images 파일 이름. copy: scene의 names를 to 씬에 새 이름으로 복사(to 생략 = 같은 씬에 복제). new_variant: items의 이미지마다 새 변형 씬(이름 = 씬 이름+번호, 해상도·프롬프트 = 그 이미지). {scene,name} 대신 {path}(PC 이미지)·{attachment}(대화에 붙인 이미지 번호)도 됨(이름 = 이미지+번호, single만). workflow(i2i·inpaint) 필수, list_revision = scene_read(type: inpaint)의 listRevision. prompt_layout: single(기본)·shared·snapshot = 조합 모드(원본이 조합 변형 씬이면 승계). mask(workflow: inpaint만): rects = 칠할 사각형 [{x,y,w,h}], 이미지 크기에 대한 0~1 비율(왼쪽 위 기준). 있는 변형 씬의 이미지·마스크 변경은 inpaint_image.';

export const IMAGE_USE_DEF: ActionDef<ImageUseInput, AgentToolResult, AgentReadDeps> = {
  name: 'image_derive',
  title: '생성 이미지로 새것 만들기',
  description: IMAGE_USE_DESCRIPTION,
  kind: 'create',
  inputSchema: {
    type: 'object',
    properties: {
      op: { type: 'string', enum: ['copy', 'new_variant'] },
      type: { type: 'string', enum: ['scene', 'inpaint'] },
      scene: { type: 'string', minLength: 1, maxLength: SCENE_NAME_MAX_LENGTH },
      names: {
        type: 'array',
        minItems: 1,
        maxItems: IMAGE_USE_NAMES_MAX,
        items: { type: 'string', minLength: 1, maxLength: IMAGE_NAME_MAX_LENGTH },
      },
      to: { type: 'string', minLength: 1, maxLength: SCENE_NAME_MAX_LENGTH },
      to_type: { type: 'string', enum: ['scene', 'inpaint'] },
      list_revision: { type: 'string', minLength: 1, maxLength: REVISION_MAX_LENGTH },
      workflow: { type: 'string', enum: ['i2i', 'inpaint'] },
      prompt_layout: { type: 'string', enum: ['single', 'shared', 'snapshot'] },
      items: {
        type: 'array',
        minItems: 1,
        maxItems: IMAGE_USE_ITEMS_MAX,
        items: {
          type: 'object',
          properties: {
            scene: { type: 'string', minLength: 1, maxLength: SCENE_NAME_MAX_LENGTH },
            name: { type: 'string', minLength: 1, maxLength: IMAGE_NAME_MAX_LENGTH },
            // 프로젝트 바깥의 이미지(scene·name 대신 — 어느 쪽인지·길이·범위는 parse 가 본다, 실을 글자를 줄이려 적지 않음)
            path: { type: 'string' },
            attachment: { type: 'integer' },
            // 사각형 칸(x·y·w·h)은 설명에 적고 parse 가 본다(실을 글자를 줄이려 중첩 스키마를 펼치지 않음)
            mask: {
              type: 'object',
              properties: { rects: { type: 'array', minItems: 1, maxItems: MASK_RECTS_MAX, items: { type: 'object' } } },
              required: ['rects'],
            },
          },
          additionalProperties: false,
        },
      },
    },
    // op 마다 받는 입력이 달라 평평한 스키마로는 적을 수 없다 — parse 가 본다
    required: ['op'],
    additionalProperties: false,
  },
  parse: parseImageUse,
  // 사람의 복제·복사·변형 씬 생성에는 확인 창이 없다 — 만들기, 되돌리기 1항목
  humanConfirm: false,
  recovery: 'undo',
  available: writerAvailable,
  targetScenes: () => [],
  describe: (input) =>
    input.op === 'copy'
      ? `「${input.scene}」 이미지 ${input.names.length}장 ${input.to === undefined ? '복제' : `→ 「${input.to}」 복사`}`
      : `새 변형 씬 ${input.items.length}개`,
  run: (input, ctx) => executeAsyncWrite(ctx, steps(ctx, input), false),
  preview: (input, ctx) => executeAsyncWrite(ctx, steps(ctx, input), true),
};
