// AI 에이전트 묶음 5 파트 2 — 생성 이미지의 휴지통 갈래(순수 TypeScript — 앱은 deps.imageBin(읽기)와 실행기 openImageBin·bringBackImages 로만).
//
// · delete 의 target: 'image'(권한 모드 「자동」에서만 — 종류 delete) — 두 고르기:
//     (가) scene + names = 한 씬의 그 파일들. 즐겨찾기는 include_favorites: true 일 때만 지우고, 아니면 건너뛰고 알린다.
//     (나) scenes = 그 씬들의 「즐겨찾기 빼고 전부」(화면 우클릭 「즐겨찾기 제외 전부 삭제」와 같은 규칙 — imageMap − mains). 즐겨찾기가 하나도 없는
//          씬은 건너뛰고 알린다(전부 지워지는 것을 막음). 「즐겨찾기만 지우기」·「즐겨찾기까지 전부(여러 씬)」는 열지 않는다.
//   대조 = 파일이 지금 그 씬의 보이는 목록(getOutputs)에 있는가(개정 번호 없음). 없는 씬·없는 파일·같은 씬 두 번은 아무것도 지우지 않고 사유를 모두.
//   실행 = 화면 이미지 삭제와 같은 기록기(실행기 openImageBin → deleteUndo.beginImageDelete, 에이전트 출처) 하나에 씬마다 차례로 — 씬마다 호출 직전(동기)에
//   같은 씬인지·지울 파일을 다시 본다(그사이 생긴 즐겨찾기는 지우지 않음). 끝나면 묶음 commit = 지운 이미지 전부가 되돌리기 1항목.
//   예약(생성·업스케일)이 그 씬·이미지를 가리켜도 막지 않는다(사람 삭제와 같음). 영구 삭제·휴지통 비우기·기록기 밖 파일 이동은 없다.
// · trash_restore 의 target: 'image'(편집 자동부터 — 종류 edit) — items 마다 scene·name·trashedAt(목록의 넣은 시각 그대로)으로 가리킨다.
//   읽기(휴지통 목록)는 기다림이라 실행 전에 한 번 읽고 준비 단계가 그것과 대조, 씬마다 서비스 호출 직전에 다시 읽고 동기로 다시 본다.
//   같은 이름 파일이 이미 있으면 되살리지 않는다(덮지 않음 — 서비스도 같은 판정). 씬이 씬 휴지통에 있으면 「씬을 먼저 되살리라」.
//   되살리기 = 화면 「복원」과 같은 restoreTrashImagesRecorded(씬마다 되돌리기 1항목).
// · scene_read 의 trash: true + names — 그 씬들의 이미지 휴지통(파일 이름·넣은 시각·에이전트 표시, 씬마다 쪽 나누기).

import { ActionInputError, optInt, readArgs } from './agentActions';
import type { ActionContext } from './agentActions';
import type { AgentToolResult } from './agentEndpoint';
import { toolError } from './agentEndpoint';
import { okResult, pageTooLarge, sceneTypeOf } from './agentReadShared';
import { favoriteSetOf, IMAGE_NAME_MAX_LENGTH, pickNamed } from './agentImageView';
import { AGENT_RESULT_MAX_BYTES, SCENE_NAME_MAX_LENGTH, TRASH_LIST_DEFAULT_LIMIT, TRASH_LIST_MAX_LIMIT } from './agentToolDefs';
import {
  applyEachInOrder,
  executeAsyncWrite,
  findScene,
  humanConflictReason,
  itemArray,
  itemString,
  PARTIAL_CHANGE_NOTE,
  PREVIEW_NOTE,
  readItemArgs,
  refusal,
  requireWriteSession,
  REVISION_OTHER_PROJECT,
  sceneKindWord,
  sizedPreview,
  sizedResult,
  WRITE_EACH_TARGET_NOTE,
} from './agentWriteShared';
import type { AgentImageBringBackOutcome, AsyncWriteOutcome, EachTargetResult, Prepared, WriteProblem } from './agentWriteShared';
import { WRITE_REASON_BUSY, WRITE_REASON_MIRROR } from './agentGate';
import type { AgentBinnedImageView, AgentReadDeps, AgentSceneView, AgentSessionView } from './agentReadTools';

// ── 상한 ──

/** (가) 한 씬에서 이름으로 지울 파일 수 */
export const IMAGE_BIN_NAMES_MAX = 100;
/** (나) 「즐겨찾기 빼고 전부」의 씬 수 */
export const IMAGE_BIN_SCENES_MAX = 50;
/** trash_restore 의 target: image 한 호출 파일 수 */
export const IMAGE_BRING_BACK_MAX = 100;
/** trashedAt 글자 수(ISO 시각) */
export const TRASHED_AT_MAX_LENGTH = 40;

const isoOf = (ms: number): string | null => (Number.isFinite(ms) && ms > 0 ? new Date(ms).toISOString() : null);

// ── 공용 문구 ──

export const IMAGE_BIN_UNAVAILABLE =
  '이 창에서 이미지 휴지통을 쓸 수 없어 실행하지 않았습니다. SDStudio 의 문제일 수 있으니 사용자에게 알려 주세요.';

export function imageBinReadFailed(scene: string, e: unknown): string {
  const msg = e instanceof Error && e.message ? e.message : String(e);
  return `「${scene}」 씬의 이미지 휴지통을 읽지 못해 실행하지 않았습니다(${msg}). 잠시 뒤 다시 시도하고, 계속 같으면 사용자에게 알려 주세요.`;
}

export const IMAGE_SCENE_IN_BIN_REASON =
  '그 씬은 씬 휴지통에 있습니다 — 그 씬의 이미지와 이미지 휴지통은 씬과 함께 있으니 먼저 trash_restore 로 씬을 되살리세요.';

/** 이미지 휴지통의 보존 일수(models/trash/trashTypes.IMAGE_RETENTION_DAYS 와 같은 값 — 테스트가 대조) */
export const IMAGE_BIN_RETENTION_DAYS = 3;
// 2026-12-12 — 에이전트가 넣은 것도 사람이 넣은 것과 같이 자동 정리된다(확인 창 없음).
export const IMAGE_BIN_RETENTION_NOTE = `이미지 휴지통의 이미지는 넣은 지 ${IMAGE_BIN_RETENTION_DAYS}일이 지나면 SDStudio 가 자동으로 영구 삭제합니다(사람이 넣은 것과 같음). 그 전에는 trash_restore 로 되살릴 수 있습니다.`;

export const IMAGE_BIN_RESTORE_HINT =
  "되살리려면 trash_restore 에 target: 'image' 와 items: [{ scene, name, trashedAt }](결과의 trashed 그대로 — trashedAt 이 null 이면 scene_read 의 trash: true + names 로 다시 읽기)를 넣거나, SDStudio 의 되돌리기 한 번(이 호출이 지운 이미지 전부가 돌아옴)을 쓰세요.";

function sceneMissingReason(deps: AgentReadDeps, session: AgentSessionView, type: 'scene' | 'inpaint', name: string): string {
  let binned = false;
  try {
    binned = (deps.sceneBin?.(session) ?? []).some((x) => x.type === type && (x.name === name || x.originalName === name));
  } catch {
    binned = false;
  }
  if (binned) return IMAGE_SCENE_IN_BIN_REASON;
  return `이 프로젝트(${session.name})의 ${sceneKindWord(type)} 씬 목록에 없습니다. scene_read 로 이름을 확인하세요.`;
}

function outputsOf(deps: AgentReadDeps, session: AgentSessionView, scene: AgentSceneView): readonly string[] {
  try {
    return deps.getOutputs(session, scene);
  } catch {
    return [];
  }
}

/** 실행 직전(동기)의 공통 재확인 — 같은 창의 같은 프로젝트·미러·바쁨·같은 씬 객체·입력 중인 곳을 가릴 수 없음. 통과면 null */
function recheckScene(deps: AgentReadDeps, session: AgentSessionView, type: 'scene' | 'inpaint', name: string, scene: AgentSceneView): string | null {
  const writer = deps.writer;
  if (!writer) return null;
  if (deps.getSession() !== session) return REVISION_OTHER_PROJECT;
  if (writer.mirrorNow(session)) return WRITE_REASON_MIRROR;
  if (writer.resourceBusyNow(session)) return WRITE_REASON_BUSY;
  if (findScene(session, type, name) !== scene || scene.name !== name) return IMAGE_SCENE_GONE_REASON;
  return humanConflictReason(writer.humanEditOwner(), writer.editingScenesNow(), { scenes: [], workflow: false });
}

export const IMAGE_SCENE_GONE_REASON = '그사이 그 씬이 없어지거나 이름이 바뀌어 실행하지 않았습니다. 다시 읽고 정하세요.';

const errorText = (e: unknown, fallback: string): string =>
  e instanceof Error ? e.message || fallback : typeof e === 'string' && e ? e : fallback;

// ── 1. delete 의 target: 'image' ──

export type ImageBinInput =
  | { target: 'image'; type: 'scene' | 'inpaint'; scene: string; names: string[]; includeFavorites: boolean; scenes?: undefined }
  | { target: 'image'; type: 'scene' | 'inpaint'; scenes: string[]; scene?: undefined };

/** delete 의 target: 'image' 가 받는 입력(다른 갈래의 칸 목록은 그대로 — 갈래마다 따로 읽음) */
export const IMAGE_BIN_KEYS = ['target', 'type', 'scene', 'names', 'scenes', 'include_favorites'] as const;

export const IMAGE_BIN_SHAPE =
  "target: 'image' 는 scene + names(그 씬의 파일) 또는 scenes(그 씬들의 즐겨찾기 빼고 전부) 중 하나로 부르세요.";
export const IMAGE_BIN_ALL_NO_FAVORITES =
  'include_favorites 는 scene + names 에서만 씁니다 — scenes(여러 씬)는 늘 즐겨찾기를 빼고 지웁니다(즐겨찾기까지 지우려면 scene + names 로 파일을 적으세요).';

/** 원본 입력이 target: 'image' 인가(parse 가 갈래를 고를 때 — 다른 갈래의 입력 검사·문구는 종전 그대로) */
export function isImageTarget(args: unknown): boolean {
  return !!args && typeof args === 'object' && !Array.isArray(args) && (args as Record<string, unknown>).target === 'image';
}

function sceneNameAt(key: string) {
  return (raw: unknown, at: number): string => {
    if (typeof raw !== 'string' || raw.length === 0 || raw.length > SCENE_NAME_MAX_LENGTH) {
      throw new ActionInputError(`${key}[${at}] 는 1~${SCENE_NAME_MAX_LENGTH}자의 씬 이름이어야 합니다.`);
    }
    return raw;
  };
}

function fileNameAt(key: string) {
  return (raw: unknown, at: number): string => {
    if (typeof raw !== 'string' || raw.length === 0 || raw.length > IMAGE_NAME_MAX_LENGTH) {
      throw new ActionInputError(`${key}[${at}] 는 1~${IMAGE_NAME_MAX_LENGTH}자의 이미지 파일 이름이어야 합니다.`);
    }
    return raw;
  };
}

export function parseImageBinRequest(args: unknown): ImageBinInput {
  const obj = readArgs(args, IMAGE_BIN_KEYS);
  const type = sceneTypeOf(obj);
  const inc = obj.include_favorites;
  if (inc !== undefined && typeof inc !== 'boolean') throw new ActionInputError('include_favorites 는 true 또는 false 여야 합니다.');
  if (obj.scenes !== undefined) {
    if (obj.scene !== undefined || obj.names !== undefined) throw new ActionInputError(IMAGE_BIN_SHAPE);
    if (inc !== undefined) throw new ActionInputError(IMAGE_BIN_ALL_NO_FAVORITES);
    return { target: 'image', type, scenes: itemArray(obj, 'scenes', IMAGE_BIN_SCENES_MAX).map(sceneNameAt('scenes')) };
  }
  if (obj.scene === undefined || obj.names === undefined) throw new ActionInputError(IMAGE_BIN_SHAPE);
  const scene = itemString(obj, 'scene', '입력', SCENE_NAME_MAX_LENGTH, { required: true, nonEmpty: true }) as string;
  const names = itemArray(obj, 'names', IMAGE_BIN_NAMES_MAX).map(fileNameAt('names'));
  return { target: 'image', type, scene, names, includeFavorites: inc === true };
}

export const IMAGE_BIN_PREPARE_HEAD =
  '조건에 맞지 않는 항목이 있어 아무것도 지우지 않았습니다(휴지통으로 보낸 이미지 없음). 항목별 사유:';
export const IMAGE_NOT_LISTED_REASON =
  '지금 그 씬의 이미지 목록에 없습니다(이미 지웠거나 이름이 다름). scene_read 의 images: true 로 파일 이름을 확인하세요.';
export const IMAGE_BIN_TWICE_REASON = '같은 씬을 한 호출에 두 번 넣었습니다.';
export const IMAGE_BIN_NO_FAVORITES_REASON =
  '즐겨찾기가 하나도 없어 건너뛰었습니다(「즐겨찾기 빼고 전부」가 전부 삭제가 되지 않게). 지우려면 scene + names 로 파일을 적으세요.';
export const IMAGE_BIN_NOTHING_REASON = '즐겨찾기 말고는 지울 이미지가 없어 건너뛰었습니다.';
export const IMAGE_BIN_FAVORITES_KEPT_NOTE =
  '즐겨찾기 이미지는 지우지 않았습니다(favoritesKept). 지우려면 include_favorites: true 로 다시 부르세요.';
export const IMAGE_BIN_ONLY_FAVORITES_REASON = '적은 파일이 모두 즐겨찾기라 지우지 않았습니다(include_favorites 없음).';
export const IMAGE_BIN_SKIPPED_REASON = '앞 씬이 실패해 시작하지 않았습니다(그대로 있음).';
export const IMAGE_BIN_PARTIAL_NOTE = '앞에서 휴지통으로 보낸 이미지는 그대로 휴지통에 있습니다(되돌리기 한 번이나 trash_restore 로 되살릴 수 있음).';
export const IMAGE_BIN_UNDO_NOTE = '되돌리기 한 번으로 이 호출이 지운 이미지 전부가 돌아옵니다.';

interface ImageBinTarget {
  scene: AgentSceneView;
  name: string;
  /** 준비 때 정한 지울 파일(이름 고르기) — 「전부」는 실행 직전에 다시 계산 */
  files: string[];
  /** 지우지 않고 남기는 즐겨찾기 */
  kept: string[];
}

interface ImageBinPlan {
  session: AgentSessionView;
  type: 'scene' | 'inpaint';
  mode: 'named' | 'all';
  includeFavorites: boolean;
  targets: ImageBinTarget[];
  /** 건너뛴 씬(「전부」의 즐겨찾기 없는 씬 등) */
  skipped: { scene: string; reason: string }[];
  /** 미리보기에서만 — 실제 실행은 하나라도 있으면 시작하지 않는다 */
  refused: { item: string; reason: string }[];
}

/** 「즐겨찾기 빼고 전부」의 지금 값 — 화면 우클릭과 같은 imageMap − mains(imageMap 이 없으면 보이는 목록) */
function allButFavorites(deps: AgentReadDeps, session: AgentSessionView, scene: AgentSceneView): { files: string[]; favorites: string[] } {
  const pool = scene.imageMap ?? outputsOf(deps, session, scene);
  const mains = new Set(scene.mains);
  return { files: pool.filter((f) => !mains.has(f)), favorites: pool.filter((f) => mains.has(f)) };
}

export function prepareImageBin(
  session: AgentSessionView,
  deps: AgentReadDeps,
  input: ImageBinInput,
  previewOnly: boolean,
): Prepared<ImageBinPlan> {
  const type = input.type;
  let problems: WriteProblem[] = [];
  let targets: ImageBinTarget[] = [];
  let skipped: { scene: string; reason: string }[] = [];
  const add = (item: string, reason: string) => {
    problems = problems.concat([{ item, reason }]);
  };
  if (input.scenes === undefined) {
    const scene = findScene(session, type, input.scene);
    if (!scene) {
      add(`scene 「${input.scene}」`, sceneMissingReason(deps, session, type, input.scene));
    } else {
      const outputs = outputsOf(deps, session, scene);
      const { found, notFound } = pickNamed(outputs, input.names);
      notFound.forEach((n) => add(`names 「${n}」`, IMAGE_NOT_LISTED_REASON));
      const fav = favoriteSetOf(outputs, scene.mains);
      const kept = input.includeFavorites ? [] : found.filter((f) => fav.has(f));
      const files = found.filter((f) => !kept.includes(f));
      if (files.length > 0 || kept.length > 0) targets = [{ scene, name: scene.name, files, kept }];
    }
  } else {
    let seen: string[] = [];
    input.scenes.forEach((name, at) => {
      const label = `scenes[${at}] 「${name}」`;
      if (seen.includes(name)) return add(label, IMAGE_BIN_TWICE_REASON);
      seen = seen.concat([name]);
      const scene = findScene(session, type, name);
      if (!scene) return add(label, sceneMissingReason(deps, session, type, name));
      const now = allButFavorites(deps, session, scene);
      if (now.favorites.length === 0) {
        skipped = skipped.concat([{ scene: name, reason: IMAGE_BIN_NO_FAVORITES_REASON }]);
        return undefined;
      }
      if (now.files.length === 0) {
        skipped = skipped.concat([{ scene: name, reason: IMAGE_BIN_NOTHING_REASON }]);
        return undefined;
      }
      targets = targets.concat([{ scene, name, files: now.files, kept: now.favorites }]);
      return undefined;
    });
  }
  if (problems.length > 0 && !previewOnly) return { ok: false, result: refusal(IMAGE_BIN_PREPARE_HEAD, problems) };
  return {
    ok: true,
    plan: {
      session,
      type,
      mode: input.scenes === undefined ? 'named' : 'all',
      includeFavorites: input.scenes === undefined ? input.includeFavorites : false,
      targets,
      skipped,
      refused: problems,
    },
    // 파일 이름은 프롬프트가 아니다 — 작성 방식 검사 대상 없음
    edits: [],
    // 입력 기준(생성 중 목록이 늘어도 헛거부하지 않게 — 지울 파일은 씬마다 실행 직전에 다시 본다)
    fingerprint: JSON.stringify(['image', input]),
  };
}

interface ImageBinSceneRun {
  moved: string[];
  failed: string[];
  /** 그사이 목록에서 빠져 지우지 않은 파일(이름 고르기) */
  gone: string[];
  kept: string[];
  /** 실행 직전에 건너뛴 사유(「전부」에서 즐겨찾기가 없어짐 등) */
  skip?: string;
}

interface ImageBinOutcome extends AsyncWriteOutcome {
  results: EachTargetResult<ImageBinTarget, ImageBinSceneRun>[];
  /** 씬 → 파일 → 넣은 시각(ISO). 읽지 못하면 그 씬은 없음 */
  times: Record<string, Record<string, string | null>>;
}

class ImageBinStop extends Error {}

/** 씬 하나의 지울 파일을 실행 직전(동기)에 다시 — 이름 고르기는 아직 목록에 있는 것만, 즐겨찾기는 그때 값으로 */
function filesNow(deps: AgentReadDeps, plan: ImageBinPlan, t: ImageBinTarget): { files: string[]; gone: string[]; kept: string[]; skip?: string } {
  if (plan.mode === 'all') {
    const now = allButFavorites(deps, plan.session, t.scene);
    if (now.favorites.length === 0) return { files: [], gone: [], kept: [], skip: IMAGE_BIN_NO_FAVORITES_REASON };
    if (now.files.length === 0) return { files: [], gone: [], kept: now.favorites, skip: IMAGE_BIN_NOTHING_REASON };
    return { files: now.files, gone: [], kept: now.favorites };
  }
  const visible = new Set(outputsOf(deps, plan.session, t.scene));
  const mains = new Set(t.scene.mains);
  const present = t.files.filter((f) => visible.has(f));
  const kept = plan.includeFavorites ? [] : present.filter((f) => mains.has(f));
  return {
    files: present.filter((f) => !kept.includes(f)),
    gone: t.files.filter((f) => !visible.has(f)),
    kept: t.kept.concat(kept),
  };
}

function applyImageBin(ctx: ActionContext<AgentReadDeps>, plan: ImageBinPlan): Promise<ImageBinOutcome> {
  const deps = ctx.deps;
  const writer = deps.writer;
  if (!writer?.openImageBin) return Promise.reject(new ImageBinStop(IMAGE_BIN_UNAVAILABLE));
  const batch = writer.openImageBin(plan.session);
  const labelOf = (count: number, names: readonly string[]) =>
    writer.undoLabels.imageBin?.(count, names) ?? `에이전트: 이미지 ${count}장 삭제`;
  // 첫 씬의 run 은 이 동기 흐름 안에서 시작된다 — 재확인(동기) → 지울 파일(동기) → batch.put(첫 await 전에 서비스 호출)
  const pending = applyEachInOrder(plan.targets, async (t): Promise<ImageBinSceneRun> => {
    const why = recheckScene(deps, plan.session, plan.type, t.name, t.scene);
    if (why) throw new ImageBinStop(why);
    const now = filesNow(deps, plan, t);
    if (now.skip || now.files.length === 0) {
      return { moved: [], failed: [], gone: now.gone, kept: now.kept, ...(now.skip ? { skip: now.skip } : {}) };
    }
    const out = await batch.put(t.scene, now.files);
    return { moved: out.moved, failed: out.failed, gone: now.gone, kept: now.kept };
  });
  return pending.then(
    async (results) => {
      batch.commit(labelOf);
      return { changed: results.some((r) => r.status === 'done' && r.value.moved.length > 0), results, times: await binTimesOf(deps, plan, results) };
    },
    (error) => {
      batch.commit(labelOf);
      throw error;
    },
  );
}

/** 지운 파일의 넣은 시각(trash_restore 의 trashedAt) — 휴지통 목록을 읽기만. 못 읽으면 그 씬은 비움(결과에 null) */
async function binTimesOf(
  deps: AgentReadDeps,
  plan: ImageBinPlan,
  results: readonly EachTargetResult<ImageBinTarget, ImageBinSceneRun>[],
): Promise<Record<string, Record<string, string | null>>> {
  let out: Record<string, Record<string, string | null>> = {};
  for (const r of results) {
    if (r.status !== 'done' || r.value.moved.length === 0 || !deps.imageBin) continue;
    try {
      const list = await deps.imageBin(plan.session, r.target.scene);
      const moved = new Set(r.value.moved);
      out = { ...out, [r.target.name]: Object.fromEntries(list.filter((x) => moved.has(x.filename)).map((x) => [x.filename, isoOf(x.deletedAt)])) };
    } catch {
      /* 시각을 못 읽어도 지운 결과는 그대로 — trashedAt null */
    }
  }
  return out;
}

function imageBinRows(plan: ImageBinPlan, outcome: ImageBinOutcome) {
  const rows = outcome.results.map((r) => {
    const base = { scene: r.target.name };
    if (r.status === 'skipped') return { ...base, status: 'skipped' as const, reason: IMAGE_BIN_SKIPPED_REASON };
    if (r.status === 'failed') return { ...base, status: 'failed' as const, reason: errorText(r.error, '휴지통으로 보내지 못했습니다.') };
    const v = r.value;
    const times = outcome.times[r.target.name] ?? {};
    return {
      ...base,
      status: v.skip ? ('skipped' as const) : v.failed.length > 0 && v.moved.length === 0 ? ('failed' as const) : ('trashed' as const),
      trashed: v.moved.map((name) => ({ name, trashedAt: times[name] ?? null })),
      ...(v.failed.length > 0 ? { notMoved: v.failed, notMovedReason: '휴지통으로 옮기지 못했습니다(파일 잠금 등) — 잠시 뒤 다시 시도하세요.' } : {}),
      ...(v.gone.length > 0 ? { gone: v.gone } : {}),
      ...(v.kept.length > 0 ? { favoritesKept: plan.mode === 'all' ? v.kept.length : v.kept } : {}),
      ...(v.skip ? { reason: v.skip } : {}),
    };
  });
  // 지울 것이 없어 서비스를 부르지 않았을 때(적은 파일이 모두 즐겨찾기) — 남긴 즐겨찾기를 알린다
  const untouched =
    outcome.results.length === 0
      ? plan.targets.map((t) => ({ scene: t.name, status: 'skipped' as const, reason: IMAGE_BIN_ONLY_FAVORITES_REASON, favoritesKept: t.kept }))
      : [];
  return [...rows, ...untouched, ...plan.skipped.map((s) => ({ scene: s.scene, status: 'skipped' as const, reason: s.reason }))];
}

function reportImageBin(ctx: ActionContext<AgentReadDeps>, plan: ImageBinPlan, extra: { savedNow: boolean; outcome: ImageBinOutcome | null }): AgentToolResult {
  const outcome = extra.outcome ?? { changed: false, results: [], times: {} };
  const rows = imageBinRows(plan, outcome);
  const trashedCount = rows.reduce((n, r) => n + ((r as { trashed?: unknown[] }).trashed?.length ?? 0), 0);
  const failed = rows.filter((r) => r.status === 'failed').length;
  const doneScenes = rows.filter((r) => ((r as { trashed?: unknown[] }).trashed?.length ?? 0) > 0).map((r) => r.scene);
  const kept = rows.some((r) => (r as { favoritesKept?: unknown }).favoritesKept !== undefined);
  const writer = ctx.deps.writer;
  const data = {
    ok: failed === 0,
    project: plan.session.name,
    target: 'image',
    type: plan.type,
    trashedCount,
    results: rows,
    ...(kept && plan.mode === 'named' ? { favoritesNote: IMAGE_BIN_FAVORITES_KEPT_NOTE } : {}),
    ...(trashedCount > 0
      ? {
          restore: IMAGE_BIN_RESTORE_HINT,
          retention: IMAGE_BIN_RETENTION_NOTE,
          undo: { label: writer?.undoLabels.imageBin?.(trashedCount, doneScenes) ?? '', note: IMAGE_BIN_UNDO_NOTE },
        }
      : { undo: { label: '', note: '지운 이미지가 없어 되돌리기 기록도 없습니다.' } }),
    ...(failed > 0 ? { note: `${WRITE_EACH_TARGET_NOTE} ${IMAGE_BIN_PARTIAL_NOTE}` } : {}),
    ...(extra.savedNow ? { savedNow: true } : {}),
  };
  const r = sizedResult(data, () => ({
    ...data,
    // 상한을 넘으면 파일별 칸을 수로 줄인다(이미 지운 뒤라 거부할 수 없어서) — 이름·시각은 scene_read 의 trash: true + names 로
    results: rows.map((x) => {
      const t = (x as { trashed?: unknown[] }).trashed;
      return t ? { scene: x.scene, status: x.status, trashedCount: t.length } : x;
    }),
    listHint: '지운 파일 이름과 trashedAt 은 scene_read 의 trash: true + names 로 읽으세요.',
  }));
  if (failed > 0) {
    const lines = [`씬 ${rows.length}개 중 ${failed}개에서 실패했습니다(씬별 결과 — 전부 아니면 전무가 아님). 휴지통으로 보낸 이미지 ${trashedCount}장.`].concat(
      rows.filter((x) => x.status === 'failed').map((x) => `- 「${x.scene}」: ${(x as { reason?: string }).reason ?? (x as { notMovedReason?: string }).notMovedReason ?? ''}`),
    );
    return { ...r, content: [{ type: 'text', text: lines.join('\n') + '\n\n' + JSON.stringify(r.structuredContent ?? data) }], ...(trashedCount === 0 ? { isError: true } : {}) };
  }
  return r;
}

function previewImageBin(plan: ImageBinPlan): AgentToolResult {
  return sizedPreview({
    ok: true,
    preview: true,
    note: PREVIEW_NOTE,
    project: plan.session.name,
    target: 'image',
    type: plan.type,
    toTrash: plan.targets.map((t) =>
      plan.mode === 'all'
        ? { scene: t.name, count: t.files.length, favoritesKept: t.kept.length }
        : { scene: t.name, names: t.files, ...(t.kept.length > 0 ? { favoritesKept: t.kept } : {}) },
    ),
    ...(plan.skipped.length > 0 ? { skipped: plan.skipped } : {}),
    refused: plan.refused,
    notes: [
      plan.mode === 'all'
        ? '「즐겨찾기 빼고 전부」는 실행할 때 그 순간의 목록으로 다시 셉니다(그사이 생긴 이미지도 포함).'
        : plan.includeFavorites
          ? 'include_favorites: true — 적은 즐겨찾기 이미지도 지웁니다.'
          : IMAGE_BIN_FAVORITES_KEPT_NOTE,
      IMAGE_BIN_RETENTION_NOTE,
      IMAGE_BIN_UNDO_NOTE,
    ].concat(plan.refused.length > 0 ? ['실제로 부르면 거부될 항목(refused)이 하나라도 있을 때는 아무것도 지우지 않습니다.'] : []),
  });
}

/** delete 의 target: 'image' 실행(previewOnly = 계획 모드) */
export function runImageBin(input: ImageBinInput, ctx: ActionContext<AgentReadDeps>, previewOnly: boolean): Promise<AgentToolResult> {
  const session = requireWriteSession(ctx.deps);
  return executeAsyncWrite(
    ctx,
    {
      session,
      prepare: () => prepareImageBin(session, ctx.deps, input, previewOnly),
      preview: (plan: ImageBinPlan) => previewImageBin(plan),
      hasChanges: (plan: ImageBinPlan) => plan.targets.some((t) => t.files.length > 0),
      // 이미지는 씬 칸이 아니다 — 입력 중인 곳을 가릴 수 없을 때만 걸린다
      targets: () => ({ scenes: [], workflow: false }),
      applyAsync: (plan: ImageBinPlan) => applyImageBin(ctx, plan),
      report: (plan: ImageBinPlan, _style: unknown, extra: { savedNow: boolean; outcome: ImageBinOutcome | null }) => reportImageBin(ctx, plan, extra),
      reportFailure: (plan: ImageBinPlan, error: unknown) =>
        refusal(`휴지통으로 보내는 중 오류가 났습니다: ${errorText(error, '휴지통으로 보내지 못했습니다.')} ${PARTIAL_CHANGE_NOTE} ${IMAGE_BIN_PARTIAL_NOTE}`, [], {
          project: plan.session.name,
        }),
      mayHaveChangedOnFailure: () => true,
      activity: (_plan: ImageBinPlan, outcome: ImageBinOutcome) => {
        const done = outcome.results.flatMap((r) => (r.status === 'done' && r.value.moved.length > 0 ? [{ scene: r.target.name, count: r.value.moved.length }] : []));
        const count = done.reduce((n, d) => n + d.count, 0);
        const names = done.map((d) => d.scene);
        return {
          tool: 'delete' as const,
          label: ctx.deps.writer?.undoLabels.imageBin?.(count, names) ?? '',
          changedCount: count,
          targets: names,
          // 지운 이미지 전부가 되돌리기 1항목 — 알림의 단추 한 번이 전부를 되돌린다
          linkUndo: true,
        };
      },
    },
    previewOnly,
  );
}

// ── 2. trash_restore 의 target: 'image' ──

export interface ImageBringBackItem {
  scene: string;
  name: string;
  trashedAt: string;
}

export interface ImageBringBackInput {
  target: 'image';
  type: 'scene' | 'inpaint';
  items: ImageBringBackItem[];
}

export const IMAGE_BRING_BACK_KEYS = ['target', 'type', 'items'] as const;

export function parseImageBringBackRequest(args: unknown): ImageBringBackInput {
  const obj = readArgs(args, IMAGE_BRING_BACK_KEYS);
  const type = sceneTypeOf(obj);
  const items = itemArray(obj, 'items', IMAGE_BRING_BACK_MAX).map((raw, at): ImageBringBackItem => {
    const w = `items[${at}]`;
    const o = readItemArgs(raw, w, ['scene', 'name', 'trashedAt']);
    return {
      scene: itemString(o, 'scene', w, SCENE_NAME_MAX_LENGTH, { required: true, nonEmpty: true }) as string,
      name: itemString(o, 'name', w, IMAGE_NAME_MAX_LENGTH, { required: true, nonEmpty: true }) as string,
      trashedAt: itemString(o, 'trashedAt', w, TRASHED_AT_MAX_LENGTH, { required: true, nonEmpty: true }) as string,
    };
  });
  return { target: 'image', type, items };
}

export const IMAGE_BRING_BACK_PREPARE_HEAD =
  '조건에 맞지 않는 항목이 있어 아무것도 되살리지 않았습니다(되살린 이미지 없음). 항목별 사유:';
export const IMAGE_BRING_BACK_TWICE_REASON = '같은 휴지통 항목을 한 호출에 두 번 넣었습니다.';
export const IMAGE_BRING_BACK_GONE_REASON =
  '지금 그 씬의 이미지 휴지통에 그 파일이 없습니다(이미 되살렸거나, 사용자가 영구 삭제·비우기를 했거나, 보존 기간이 지나 지워졌을 수 있음). scene_read 의 trash: true + names 로 다시 읽으세요.';
export const IMAGE_BRING_BACK_CHANGED_REASON =
  '휴지통의 그 파일이 읽은 뒤 다른 기록이 됐습니다(trashedAt 이 다름 — 되살린 뒤 같은 이름을 다시 지웠을 수 있음). scene_read 의 trash: true + names 로 다시 읽고 새 trashedAt 으로 정하세요.';
export const IMAGE_BRING_BACK_TAKEN_REASON =
  '그 씬에 같은 이름의 이미지가 이미 있어 되살리지 않습니다(덮어쓰지 않음). 사용자에게 알리세요.';
export const IMAGE_BRING_BACK_NOT_MOVED_REASON =
  '되살리지 못했습니다(같은 이름 파일이 생겼거나 이동 실패 — 덮어쓰지 않음). 다시 읽고 확인하세요.';
export const IMAGE_BRING_BACK_SKIPPED_REASON = '앞 씬이 실패해 시작하지 않았습니다(휴지통에 그대로).';
export const IMAGE_BRING_BACK_UNDO_NOTE =
  '씬마다 SDStudio 의 되돌리기 한 번씩입니다(되돌리면 그 씬에서 되살린 이미지가 다시 휴지통으로 갑니다).';

type BinSnapshot = Record<string, { ok: true; items: readonly AgentBinnedImageView[] } | { ok: false; reason: string }>;

interface ImageBringBackGroup {
  scene: AgentSceneView;
  name: string;
  files: { name: string; trashedAt: string; at: number }[];
}

interface ImageBringBackPlan {
  session: AgentSessionView;
  type: 'scene' | 'inpaint';
  groups: ImageBringBackGroup[];
}

/** 실행 전 한 번 — 입력에 나온(지금 있는) 씬마다 이미지 휴지통 목록(읽기만) */
async function readSnapshot(deps: AgentReadDeps, session: AgentSessionView, input: ImageBringBackInput): Promise<BinSnapshot> {
  let snap: BinSnapshot = {};
  const names = input.items.map((x) => x.scene).filter((n, i, all) => all.indexOf(n) === i);
  for (const name of names) {
    const scene = findScene(session, input.type, name);
    if (!scene || !deps.imageBin) continue;
    try {
      snap = { ...snap, [name]: { ok: true, items: await deps.imageBin(session, scene) } };
    } catch (e) {
      snap = { ...snap, [name]: { ok: false, reason: imageBinReadFailed(name, e) } };
    }
  }
  return snap;
}

export function prepareImageBringBack(
  session: AgentSessionView,
  deps: AgentReadDeps,
  input: ImageBringBackInput,
  snap: BinSnapshot,
): Prepared<ImageBringBackPlan> {
  if (!deps.imageBin) return { ok: false, result: refusal(IMAGE_BIN_UNAVAILABLE, []) };
  let problems: WriteProblem[] = [];
  let groups: ImageBringBackGroup[] = [];
  let seen: string[] = [];
  input.items.forEach((it, at) => {
    const add = (reason: string) => {
      problems = problems.concat([{ item: `items[${at}] 「${it.scene}」/「${it.name}」`, reason }]);
    };
    const key = `${it.scene}\u0000${it.name}`;
    if (seen.includes(key)) return add(IMAGE_BRING_BACK_TWICE_REASON);
    seen = seen.concat([key]);
    const scene = findScene(session, input.type, it.scene);
    if (!scene) return add(sceneMissingReason(deps, session, input.type, it.scene));
    const read = snap[it.scene];
    if (!read) return add(IMAGE_BIN_UNAVAILABLE);
    if (!read.ok) return add(read.reason);
    const entry = read.items.find((x) => x.filename === it.name);
    if (!entry) return add(IMAGE_BRING_BACK_GONE_REASON);
    if (isoOf(entry.deletedAt) !== it.trashedAt) return add(IMAGE_BRING_BACK_CHANGED_REASON);
    if (outputsOf(deps, session, scene).includes(it.name)) return add(IMAGE_BRING_BACK_TAKEN_REASON);
    const file = { name: it.name, trashedAt: it.trashedAt, at };
    const g = groups.find((x) => x.scene === scene);
    groups = g
      ? groups.map((x) => (x === g ? { ...x, files: x.files.concat([file]) } : x))
      : groups.concat([{ scene, name: scene.name, files: [file] }]);
    return undefined;
  });
  if (problems.length > 0) return { ok: false, result: refusal(IMAGE_BRING_BACK_PREPARE_HEAD, problems) };
  return {
    ok: true,
    plan: { session, type: input.type, groups },
    edits: [],
    fingerprint: JSON.stringify(groups.map((g) => [g.name, g.files.map((f) => [f.name, f.trashedAt])])),
  };
}

/** 씬 하나의 서비스 호출 직전(동기) 재확인 — 다시 읽은 휴지통 목록과 대조. 통과면 null */
function recheckBringBack(deps: AgentReadDeps, plan: ImageBringBackPlan, g: ImageBringBackGroup, list: readonly AgentBinnedImageView[]): string | null {
  const common = recheckScene(deps, plan.session, plan.type, g.name, g.scene);
  if (common) return common;
  const visible = new Set(outputsOf(deps, plan.session, g.scene));
  for (const f of g.files) {
    const entry = list.find((x) => x.filename === f.name);
    if (!entry) return `「${f.name}」: ${IMAGE_BRING_BACK_GONE_REASON}`;
    if (isoOf(entry.deletedAt) !== f.trashedAt) return `「${f.name}」: ${IMAGE_BRING_BACK_CHANGED_REASON}`;
    if (visible.has(f.name)) return `「${f.name}」: ${IMAGE_BRING_BACK_TAKEN_REASON}`;
  }
  return null;
}

interface ImageBringBackOutcome extends AsyncWriteOutcome {
  results: EachTargetResult<ImageBringBackGroup, AgentImageBringBackOutcome>[];
}

class ImageBringBackStop extends Error {}

function applyImageBringBack(ctx: ActionContext<AgentReadDeps>, plan: ImageBringBackPlan): Promise<ImageBringBackOutcome> {
  const deps = ctx.deps;
  const writer = deps.writer;
  if (!writer?.bringBackImages || !deps.imageBin) return Promise.reject(new ImageBringBackStop(IMAGE_BIN_UNAVAILABLE));
  const bringBack = writer.bringBackImages.bind(writer);
  const readBin = deps.imageBin.bind(deps);
  // 씬마다: 휴지통 다시 읽기(기다림) → 동기 재확인 → 같은 동기 흐름에서 서비스 호출 시작
  const pending = applyEachInOrder(plan.groups, async (g): Promise<AgentImageBringBackOutcome> => {
    let list: readonly AgentBinnedImageView[];
    try {
      list = await readBin(plan.session, g.scene);
    } catch (e) {
      throw new ImageBringBackStop(imageBinReadFailed(g.name, e));
    }
    const why = recheckBringBack(deps, plan, g, list);
    if (why) throw new ImageBringBackStop(why);
    return bringBack(
      plan.session,
      g.scene,
      g.files.map((f) => f.name),
    );
  });
  return pending.then((results) => ({ changed: results.some((r) => r.status === 'done' && r.value.restored.length > 0), results }));
}

function bringBackRows(outcome: ImageBringBackOutcome) {
  return outcome.results.flatMap((r) =>
    r.target.files.map((f) => {
      const base = { scene: r.target.name, name: f.name };
      if (r.status === 'skipped') return { ...base, status: 'skipped' as const, reason: IMAGE_BRING_BACK_SKIPPED_REASON };
      if (r.status === 'failed') return { ...base, status: 'failed' as const, reason: errorText(r.error, '되살리지 못했습니다.') };
      if (r.value.restored.includes(f.name)) return { ...base, status: 'restored' as const };
      if (r.value.missing.includes(f.name)) return { ...base, status: 'failed' as const, reason: IMAGE_BRING_BACK_GONE_REASON };
      return { ...base, status: 'failed' as const, reason: IMAGE_BRING_BACK_NOT_MOVED_REASON };
    }),
  );
}

function reportImageBringBack(plan: ImageBringBackPlan, outcome: ImageBringBackOutcome | null, savedNow: boolean): AgentToolResult {
  const rows = bringBackRows(outcome ?? { changed: false, results: [] });
  const restored = rows.filter((r) => r.status === 'restored').length;
  const failed = rows.filter((r) => r.status === 'failed').length;
  const data = {
    ok: failed === 0,
    project: plan.session.name,
    target: 'image',
    type: plan.type,
    restoredCount: restored,
    results: rows,
    note: '되살린 이미지는 그 씬 목록의 끝에 돌아옵니다(즐겨찾기 표시는 되살리지 않음 — 필요하면 image_mark).',
    undo: restored > 0 ? { note: IMAGE_BRING_BACK_UNDO_NOTE } : { note: '되살린 이미지가 없어 되돌리기 기록도 없습니다.' },
    ...(failed > 0 ? { partial: WRITE_EACH_TARGET_NOTE } : {}),
    ...(savedNow ? { savedNow: true } : {}),
  };
  const r = okResult(data).result;
  if (failed > 0) {
    const lines = [`${rows.length}장 중 ${restored}장을 되살렸고 ${failed}장은 실패했습니다(씬별로 차례로 — 전부 아니면 전무가 아님).`].concat(
      rows.filter((x) => x.status !== 'restored').map((x) => `- 「${x.scene}」/「${x.name}」: ${(x as { reason?: string }).reason ?? ''}`),
    );
    return { ...r, content: [{ type: 'text', text: lines.join('\n') + '\n\n' + JSON.stringify(data) }], ...(restored === 0 ? { isError: true } : {}) };
  }
  return r;
}

function previewImageBringBack(plan: ImageBringBackPlan): AgentToolResult {
  return sizedPreview({
    ok: true,
    preview: true,
    note: PREVIEW_NOTE,
    project: plan.session.name,
    target: 'image',
    type: plan.type,
    toRestore: plan.groups.map((g) => ({ scene: g.name, names: g.files.map((f) => f.name) })),
    notes: [IMAGE_BRING_BACK_UNDO_NOTE, WRITE_EACH_TARGET_NOTE],
  });
}

/** trash_restore 의 target: 'image' 실행(previewOnly = 계획 모드) */
export async function runImageBringBack(input: ImageBringBackInput, ctx: ActionContext<AgentReadDeps>, previewOnly: boolean): Promise<AgentToolResult> {
  const session = requireWriteSession(ctx.deps);
  if (!ctx.deps.imageBin) return toolError(IMAGE_BIN_UNAVAILABLE);
  const snap = await readSnapshot(ctx.deps, session, input);
  return executeAsyncWrite(
    ctx,
    {
      session,
      prepare: () => prepareImageBringBack(session, ctx.deps, input, snap),
      preview: (plan: ImageBringBackPlan) => previewImageBringBack(plan),
      hasChanges: (plan: ImageBringBackPlan) => plan.groups.length > 0,
      targets: () => ({ scenes: [], workflow: false }),
      applyAsync: (plan: ImageBringBackPlan) => applyImageBringBack(ctx, plan),
      report: (plan: ImageBringBackPlan, _style: unknown, extra: { savedNow: boolean; outcome: ImageBringBackOutcome | null }) =>
        reportImageBringBack(plan, extra.outcome, extra.savedNow),
      reportFailure: (plan: ImageBringBackPlan, error: unknown) =>
        refusal(`되살리는 중 오류가 났습니다: ${errorText(error, '되살리지 못했습니다.')} ${PARTIAL_CHANGE_NOTE}`, [], { project: plan.session.name }),
      mayHaveChangedOnFailure: () => true,
      activity: (_plan: ImageBringBackPlan, outcome: ImageBringBackOutcome) => {
        const done = outcome.results.flatMap((r) => (r.status === 'done' && r.value.restored.length > 0 ? [{ scene: r.target.name, count: r.value.restored.length }] : []));
        const count = done.reduce((n, d) => n + d.count, 0);
        const names = done.map((d) => d.scene);
        return {
          tool: 'trash_restore' as const,
          label: ctx.deps.writer?.undoLabels.imageBringBack?.(count, names) ?? '',
          changedCount: count,
          targets: names,
          // 씬마다 되돌리기 1항목 — 씬이 둘 이상이면 알림의 단추 한 번이 일부만 되돌리지 않게 단추를 달지 않는다
          linkUndo: done.length === 1,
        };
      },
    },
    previewOnly,
  );
}

// ── 3. scene_read 의 trash: true + names — 이미지 휴지통 목록 ──

export interface ImageBinListInput {
  type: 'scene' | 'inpaint';
  names: readonly string[];
  offset: number;
  limit: number;
}

/** scene_read 의 trash + names 갈래의 칸(names 는 이미 검사한 씬 이름) */
export function parseImageBinListFields(obj: Record<string, unknown>, names: readonly string[]): ImageBinListInput {
  return {
    type: sceneTypeOf(obj),
    names,
    offset: optInt(obj, 'offset', 0, 0, 1_000_000),
    limit: optInt(obj, 'limit', TRASH_LIST_DEFAULT_LIMIT, 1, TRASH_LIST_MAX_LIMIT),
  };
}

export const IMAGE_TRASH_LIST_NOTE =
  "최근에 넣은 것 먼저. 되살리려면 trash_restore 에 target: 'image', type 과 items: [{ scene, name, trashedAt }](이 목록 그대로)을 넣으세요. " +
  IMAGE_BIN_RETENTION_NOTE;

export async function imageBinListRead(input: ImageBinListInput, deps: AgentReadDeps): Promise<AgentToolResult> {
  const session = requireWriteSession(deps);
  if (!deps.imageBin) return toolError(IMAGE_BIN_UNAVAILABLE);
  let items: Record<string, unknown>[] = [];
  let notFound: { name: string; reason: string }[] = [];
  for (const name of input.names) {
    const scene = findScene(session, input.type, name);
    if (!scene) {
      notFound = notFound.concat([{ name, reason: sceneMissingReason(deps, session, input.type, name) }]);
      continue;
    }
    let list: readonly AgentBinnedImageView[];
    try {
      list = await deps.imageBin(session, scene);
    } catch (e) {
      return toolError(imageBinReadFailed(name, e));
    }
    const sorted = [...list].sort((a, b) => b.deletedAt - a.deletedAt || (a.filename < b.filename ? -1 : a.filename > b.filename ? 1 : 0));
    const page = sorted.slice(input.offset, input.offset + input.limit);
    items = items.concat([
      {
        name,
        total: sorted.length,
        offset: input.offset,
        nextOffset: input.offset + page.length < sorted.length ? input.offset + page.length : null,
        images: page.map((x) => ({ name: x.filename, trashedAt: isoOf(x.deletedAt), ...(x.byAgent ? { byAgent: true } : {}) })),
      },
    ]);
  }
  const { result, bytes } = okResult({
    project: session.name,
    type: input.type,
    trash: true,
    items,
    notFound,
    note: IMAGE_TRASH_LIST_NOTE,
  });
  if (bytes > AGENT_RESULT_MAX_BYTES) return pageTooLarge(bytes, input.limit, input.offset);
  return result;
}
