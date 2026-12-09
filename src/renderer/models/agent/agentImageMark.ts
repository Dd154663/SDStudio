// AI 에이전트 묶음 5 파트 2 — image_mark(생성 이미지의 즐겨찾기·이미지 북마크를 절대값으로). 순수 TypeScript — 바꾸기는 실행기 markImages 로만.
//
// · 한 호출 = 한 종류(생성 씬 또는 변형 씬)의 씬 여러 개. 항목마다 scene·names(파일 이름)·favorite(true 지정·false 해제)·bookmark(true = 그 파일
//   하나를 그 씬의 이미지 북마크로 — names 하나일 때만, false = 그 씬의 이미지 북마크를 풂). 뒤집기(토글)는 없다 — 같은 호출을 다시 불러도 같은 상태.
// · 대조 = 파일이 지금 그 씬의 보이는 목록(getOutputs)에 있는가(개정 번호 없음 — 표시는 절대값이라 두 번 불러도 결과가 같다). 하나라도 걸리면
//   아무것도 바꾸지 않고 사유를 모두(전부 아니면 전무). 북마크 파일(bookmarks.json)의 저장이 막혀 있거나 알 수 없으면 북마크를 바꾸는 항목을 거부.
// · 실행 = 실행기 markImages → imageStateUndo.markImagesRecorded 한 번 = 되돌리기 1항목(바뀐 것만 기록). 사람의 토글 함수는 그대로.
// · 이미지 북마크는 「프로젝트 이름:씬 이름」 하나에 하나라, 같은 이름의 생성 씬과 변형 씬은 북마크를 함께 쓴다 — 그런 씬이면 결과에 알린다.
// · 순위·이미지 순서는 바꾸지 않는다(열지 않음).

import { ActionInputError, readArgs } from './agentActions';
import type { ActionContext, ActionDef } from './agentActions';
import type { AgentToolResult } from './agentEndpoint';
import { okResult, sceneTypeOf } from './agentReadShared';
import { favoriteSetOf, IMAGE_NAME_MAX_LENGTH, pickNamed } from './agentImageView';
import { SCENE_NAME_MAX_LENGTH } from './agentToolDefs';
import {
  executeAsyncWrite,
  findScene,
  itemArray,
  PARTIAL_CHANGE_NOTE,
  PREVIEW_NOTE,
  readItemArgs,
  refusal,
  requireWriteSession,
  sceneKindWord,
  sizedPreview,
  writerAvailable,
} from './agentWriteShared';
import type { AgentImageMarkPlan, AsyncWriteOutcome, Prepared, WriteProblem } from './agentWriteShared';
import type { AgentReadDeps, AgentSceneView, AgentSessionView } from './agentReadTools';

/** 한 호출의 씬 수 */
export const IMAGE_MARK_SCENES_MAX = 40;
/** 항목 하나의 파일 수 */
export const IMAGE_MARK_NAMES_MAX = 100;

export interface ImageMarkItem {
  scene: string;
  names: string[];
  favorite?: boolean;
  bookmark?: boolean;
}

export interface ImageMarkInput {
  type: 'scene' | 'inpaint';
  items: ImageMarkItem[];
}

export const IMAGE_MARK_NOTHING = (w: string) => `${w}: favorite 또는 bookmark 중 하나 이상을 주세요.`;
export const IMAGE_MARK_BOOKMARK_ONE = (w: string) =>
  `${w}: bookmark: true 는 names 에 파일 하나만 넣어 부르세요(이미지 북마크는 씬마다 한 장).`;
export const IMAGE_MARK_NAMES_NEEDED = (w: string) => `${w}: names(파일 이름)가 필요합니다(bookmark: false 만 줄 때는 생략 가능).`;

export function parseImageMark(args: unknown): ImageMarkInput {
  const obj = readArgs(args, ['type', 'items']);
  const type = sceneTypeOf(obj);
  const items = itemArray(obj, 'items', IMAGE_MARK_SCENES_MAX).map((raw, at): ImageMarkItem => {
    const w = `items[${at}]`;
    const o = readItemArgs(raw, w, ['scene', 'names', 'favorite', 'bookmark']);
    const scene = o.scene;
    if (typeof scene !== 'string' || scene.length === 0 || scene.length > SCENE_NAME_MAX_LENGTH) {
      throw new ActionInputError(`${w}: scene 은 1~${SCENE_NAME_MAX_LENGTH}자의 씬 이름이어야 합니다.`);
    }
    for (const k of ['favorite', 'bookmark'] as const) {
      if (o[k] !== undefined && typeof o[k] !== 'boolean') throw new ActionInputError(`${w}: ${k} 는 true 또는 false 여야 합니다.`);
    }
    const favorite = o.favorite as boolean | undefined;
    const bookmark = o.bookmark as boolean | undefined;
    if (favorite === undefined && bookmark === undefined) throw new ActionInputError(IMAGE_MARK_NOTHING(w));
    let names: string[] = [];
    if (o.names !== undefined) {
      names = itemArray(o, 'names', IMAGE_MARK_NAMES_MAX).map((n, k) => {
        if (typeof n !== 'string' || n.length === 0 || n.length > IMAGE_NAME_MAX_LENGTH) {
          throw new ActionInputError(`${w}.names[${k}] 는 1~${IMAGE_NAME_MAX_LENGTH}자의 이미지 파일 이름이어야 합니다.`);
        }
        return n;
      });
    } else if (favorite !== undefined || bookmark === true) {
      throw new ActionInputError(IMAGE_MARK_NAMES_NEEDED(w));
    }
    if (bookmark === true && names.filter((n, i) => names.indexOf(n) === i).length !== 1) throw new ActionInputError(IMAGE_MARK_BOOKMARK_ONE(w));
    return { scene, names, ...(favorite !== undefined ? { favorite } : {}), ...(bookmark !== undefined ? { bookmark } : {}) };
  });
  return { type, items };
}

export const IMAGE_MARK_PREPARE_HEAD = '조건에 맞지 않는 항목이 있어 아무것도 바꾸지 않았습니다(전부 아니면 전무). 항목별 사유:';
export const IMAGE_MARK_NOT_LISTED =
  '지금 그 씬의 이미지 목록에 없습니다(지웠거나 이름이 다름). scene_list 의 images: true 로 파일 이름을 확인하세요.';
export const IMAGE_MARK_TWICE = '같은 씬을 한 호출에 두 번 넣었습니다(한 항목에 모으세요).';
export const IMAGE_MARK_BOOKMARK_BLOCKED =
  'SDStudio 가 시작할 때 북마크 파일(bookmarks.json)을 읽지 못해 저장이 막혀 있어 이미지 북마크를 바꾸지 않습니다(기존 파일 보호). 사용자에게 SDStudio 를 다시 시작해 달라고 하세요.';
export const IMAGE_MARK_BOOKMARK_UNKNOWN =
  '북마크 파일(bookmarks.json)의 저장 상태를 확인할 수 없어 이미지 북마크를 바꾸지 않습니다. SDStudio 의 문제일 수 있으니 사용자에게 알려 주세요.';
export const IMAGE_MARK_SHARED_NOTE =
  '이미지 북마크는 씬 이름 하나에 하나라, 같은 이름의 생성 씬과 변형 씬은 이미지 북마크를 함께 씁니다(sharedBookmark 의 씬).';
export const IMAGE_MARK_UNDO_NOTE = '되돌리기 한 번으로 이 호출이 바꾼 즐겨찾기·이미지 북마크 전부가 돌아옵니다.';

function notFoundReason(session: AgentSessionView, type: 'scene' | 'inpaint'): string {
  return `이 프로젝트(${session.name})의 ${sceneKindWord(type)} 씬 목록에 없습니다. scene_list 로 이름을 확인하세요.`;
}

interface MarkTarget {
  scene: AgentSceneView;
  name: string;
  favoriteOn: string[];
  favoriteOff: string[];
  /** 지금 값과 달라 바뀔 북마크(파일 이름·null = 풂). 그대로면 undefined */
  bookmark?: string | null;
  bookmarkBefore?: string | null;
  /** 같은 이름의 다른 종류 씬이 있어 북마크를 함께 씀 */
  shared: boolean;
}

interface MarkPlan {
  session: AgentSessionView;
  type: 'scene' | 'inpaint';
  targets: MarkTarget[];
}

export function prepareImageMark(session: AgentSessionView, deps: AgentReadDeps, input: ImageMarkInput): Prepared<MarkPlan> {
  const type = input.type;
  const writer = deps.writer;
  let problems: WriteProblem[] = [];
  let targets: MarkTarget[] = [];
  let seen: string[] = [];
  const blocked = input.items.some((it) => it.bookmark !== undefined) ? (writer?.imageBookmarkBlocked?.() ?? null) : false;
  input.items.forEach((it, at) => {
    const label = `items[${at}] 「${it.scene}」`;
    const add = (reason: string) => {
      problems = problems.concat([{ item: label, reason }]);
    };
    if (seen.includes(it.scene)) return add(IMAGE_MARK_TWICE);
    seen = seen.concat([it.scene]);
    const scene = findScene(session, type, it.scene);
    if (!scene) return add(notFoundReason(session, type));
    let outputs: readonly string[] = [];
    try {
      outputs = deps.getOutputs(session, scene);
    } catch {
      outputs = [];
    }
    const { found, notFound } = pickNamed(outputs, it.names);
    notFound.forEach((n) => add(`「${n}」 ${IMAGE_MARK_NOT_LISTED}`));
    if (it.bookmark !== undefined && blocked !== false) add(blocked === true ? IMAGE_MARK_BOOKMARK_BLOCKED : IMAGE_MARK_BOOKMARK_UNKNOWN);
    const fav = favoriteSetOf(outputs, scene.mains);
    const favoriteOn = it.favorite === true ? found.filter((f) => !fav.has(f)) : [];
    const favoriteOff = it.favorite === false ? found.filter((f) => fav.has(f)) : [];
    let before: string | null | undefined;
    try {
      before = deps.imageView ? (deps.imageView.imageBookmark(session, scene) ?? null) : undefined;
    } catch {
      before = undefined;
    }
    const wanted = it.bookmark === true ? found[0] : it.bookmark === false ? null : undefined;
    const bookmarkChanges = wanted !== undefined && wanted !== before;
    const other = type === 'scene' ? session.inpaints : session.scenes;
    targets = targets.concat([
      {
        scene,
        name: scene.name,
        favoriteOn,
        favoriteOff,
        ...(bookmarkChanges ? { bookmark: wanted } : {}),
        ...(before !== undefined ? { bookmarkBefore: before } : {}),
        shared: wanted !== undefined && other.has(scene.name),
      },
    ]);
    return undefined;
  });
  if (problems.length > 0) return { ok: false, result: refusal(IMAGE_MARK_PREPARE_HEAD, problems) };
  return {
    ok: true,
    plan: { session, type, targets },
    edits: [],
    // 입력 기준(목록이 늘어도 헛거부하지 않게 — 파일 대조는 두 번째 준비가 다시 한다)
    fingerprint: JSON.stringify(['image_mark', input]),
  };
}

const changedOf = (plan: MarkPlan) => plan.targets.filter((t) => t.favoriteOn.length + t.favoriteOff.length > 0 || t.bookmark !== undefined);

interface MarkOutcome extends AsyncWriteOutcome {
  favorites: number;
  bookmarks: number;
}

function labelOf(deps: AgentReadDeps, plan: MarkPlan): string {
  const names = changedOf(plan).map((t) => t.name);
  return deps.writer?.undoLabels.imageMark?.(names) ?? `에이전트: 이미지 즐겨찾기·북마크 ${names.length}개 씬`;
}

function applyImageMark(ctx: ActionContext<AgentReadDeps>, plan: MarkPlan): Promise<MarkOutcome> {
  const writer = ctx.deps.writer;
  if (!writer?.markImages) return Promise.reject(new Error('이 창에서 이미지 표시를 바꿀 수 없어 실행하지 않았습니다. 사용자에게 알려 주세요.'));
  const plans: AgentImageMarkPlan[] = changedOf(plan).map((t) => ({
    scene: t.scene,
    favoriteOn: t.favoriteOn,
    favoriteOff: t.favoriteOff,
    ...(t.bookmark !== undefined ? { bookmark: t.bookmark } : {}),
  }));
  // 동기로 바꾸고 기록한다(묶음 1항목) — 기다림은 북마크 저장뿐
  const out = writer.markImages(plan.session, plans, labelOf(ctx.deps, plan));
  return out.saved.then(() => ({ changed: out.favorites + out.bookmarks > 0, favorites: out.favorites, bookmarks: out.bookmarks }));
}

function rowsOf(plan: MarkPlan) {
  return plan.targets.map((t) => ({
    scene: t.name,
    ...(t.favoriteOn.length > 0 ? { favoriteOn: t.favoriteOn } : {}),
    ...(t.favoriteOff.length > 0 ? { favoriteOff: t.favoriteOff } : {}),
    ...(t.bookmark !== undefined ? { bookmark: t.bookmark, bookmarkBefore: t.bookmarkBefore ?? null } : {}),
    ...(t.favoriteOn.length + t.favoriteOff.length === 0 && t.bookmark === undefined ? { unchanged: true } : {}),
  }));
}

function sharedOf(plan: MarkPlan) {
  const list = plan.targets.filter((t) => t.shared).map((t) => t.name);
  return list.length > 0 ? { sharedBookmark: list, sharedNote: IMAGE_MARK_SHARED_NOTE } : {};
}

function reportImageMark(ctx: ActionContext<AgentReadDeps>, plan: MarkPlan, extra: { savedNow: boolean; outcome: MarkOutcome | null }): AgentToolResult {
  const out = extra.outcome;
  const changed = !!out?.changed;
  return okResult({
    ok: true,
    project: plan.session.name,
    type: plan.type,
    favoritesChanged: out?.favorites ?? 0,
    bookmarksChanged: out?.bookmarks ?? 0,
    results: rowsOf(plan),
    ...sharedOf(plan),
    undo: changed ? { label: labelOf(ctx.deps, plan), note: IMAGE_MARK_UNDO_NOTE } : { label: '', note: '이미 그 값이라 바꾼 것이 없어 되돌리기 기록도 없습니다.' },
    ...(extra.savedNow ? { savedNow: true } : {}),
  }).result;
}

function previewImageMark(plan: MarkPlan): AgentToolResult {
  return sizedPreview({
    ok: true,
    preview: true,
    note: PREVIEW_NOTE,
    project: plan.session.name,
    type: plan.type,
    changes: rowsOf(plan),
    ...sharedOf(plan),
    notes: [IMAGE_MARK_UNDO_NOTE],
  });
}

function steps(ctx: ActionContext<AgentReadDeps>, input: ImageMarkInput) {
  const session = requireWriteSession(ctx.deps);
  return {
    session,
    prepare: () => prepareImageMark(session, ctx.deps, input),
    preview: (plan: MarkPlan) => previewImageMark(plan),
    hasChanges: (plan: MarkPlan) => changedOf(plan).length > 0,
    // 표시는 씬 칸이 아니다 — 입력 중인 곳을 가릴 수 없을 때만 걸린다
    targets: () => ({ scenes: [], workflow: false }),
    applyAsync: (plan: MarkPlan) => applyImageMark(ctx, plan),
    report: (plan: MarkPlan, _style: unknown, extra: { savedNow: boolean; outcome: MarkOutcome | null }) => reportImageMark(ctx, plan, extra),
    reportFailure: (plan: MarkPlan, error: unknown) =>
      refusal(
        `표시를 바꾸는 중 오류가 났습니다(북마크 저장 실패 등): ${error instanceof Error && error.message ? error.message : String(error)} ${PARTIAL_CHANGE_NOTE}`,
        [],
        { project: plan.session.name },
      ),
    // 즐겨찾기·북마크 메모리 값과 기록은 저장을 기다리기 전에 바뀐다
    mayHaveChangedOnFailure: () => true,
    activity: (p: MarkPlan, outcome: MarkOutcome) => {
      const names = changedOf(p).map((t) => t.name);
      return {
        tool: 'image_mark' as const,
        label: labelOf(ctx.deps, p),
        changedCount: outcome.favorites + outcome.bookmarks,
        targets: names,
        linkUndo: true,
      };
    },
  };
}

export const IMAGE_MARK_DESCRIPTION =
  '생성 이미지의 즐겨찾기와 이미지 북마크를 절대값으로 정합니다(뒤집기 아님, 씬 여러 개를 한 번에, 되돌리기 한 번). items: [{ scene, names(파일 이름 — scene_list 의 images: true 나 image_view 로 확인), favorite(true 지정·false 해제), bookmark(true = names 의 파일 하나를 그 씬의 이미지 북마크로, false = 풂 — names 생략 가능) }]. revision 대신 파일이 지금 그 씬의 이미지 목록에 있는지 대조합니다. 씬 북마크(scene_arrange)·프로젝트 즐겨찾기(project_folder)와는 다르고, 순위·이미지 순서는 바꾸지 않습니다.';

export const IMAGE_MARK_DEF: ActionDef<ImageMarkInput, AgentToolResult, AgentReadDeps> = {
  name: 'image_mark',
  title: '이미지 즐겨찾기·북마크',
  description: IMAGE_MARK_DESCRIPTION,
  kind: 'edit',
  inputSchema: {
    type: 'object',
    properties: {
      type: { type: 'string', enum: ['scene', 'inpaint'] },
      items: {
        type: 'array',
        minItems: 1,
        maxItems: IMAGE_MARK_SCENES_MAX,
        items: {
          type: 'object',
          properties: {
            scene: { type: 'string', minLength: 1, maxLength: SCENE_NAME_MAX_LENGTH },
            names: {
              type: 'array',
              minItems: 1,
              maxItems: IMAGE_MARK_NAMES_MAX,
              items: { type: 'string', minLength: 1, maxLength: IMAGE_NAME_MAX_LENGTH },
            },
            favorite: { type: 'boolean' },
            bookmark: { type: 'boolean' },
          },
          required: ['scene'],
          additionalProperties: false,
        },
      },
    },
    required: ['items'],
    additionalProperties: false,
  },
  parse: parseImageMark,
  // 사람의 즐겨찾기·북마크에는 확인 창이 없다 — 편집, 되돌리기 1항목
  humanConfirm: false,
  recovery: 'undo',
  available: writerAvailable,
  describe: (input) =>
    input.items.length === 1 ? `「${input.items[0].scene}」 씬의 이미지 즐겨찾기·북마크` : `씬 ${input.items.length}개의 이미지 즐겨찾기·북마크`,
  run: (input, ctx) => executeAsyncWrite(ctx, steps(ctx, input), false),
  preview: (input, ctx) => executeAsyncWrite(ctx, steps(ctx, input), true),
};
