// AI 에이전트 묶음 5 파트 1 — 생성 이미지 읽기와 보기(순수 TypeScript).
//
// · scene_list 의 images: true(씬마다 이미지 파일 목록·즐겨찾기·순위·이미지 북마크·이미지 폴더의 절대 경로) — sceneImageList.
// · 새 읽기 도구 image_view — 시트(번호 붙은 칸에 여러 장을 모은 JPEG) / 한 장씩 / 정보만(생성 설정, 그림 없음) /
//   원본(source — 변형 씬의 원본 이미지에 마스크·Focused 를 겹친 그림, 2026-12-11 사용자 결정: 겹친 그림 한 가지만).
// 이 파일은 고르기·정렬·시트 나누기·격자·상한 셈·정보 고르기와 결과 모양만 한다. 원본 읽기·디코드·캔버스·경로·북마크·순위는
// 폴더 밖 앱 파일(models/agentImageViewApp.ts — deps.imageView 로 들어옴)이 한다. 파일을 쓰거나 캐시에 넣는 일은 어디에도 없다.
//
// 결과 모양(그림이 드는 두 모드): content = [글(JSON 요약), 그림, 그림, …], structuredContent = 요약(그림 데이터 없음).
// 그림 데이터는 요약·글·로그 어디에도 넣지 않는다. 합계가 IMAGE_VIEW_DATA_MAX_CHARS 를 넘기 전에 멈추고, 못 실은 것은 notIncluded.

import { resolutionMap } from '../../backends/imageGen';
import { INPAINT_COMBO_WORKFLOW, MIRROR_WORKFLOW } from '../comboMode';
import { innerContextRect, normalizeFocusContext } from '../focusedInpaint';
import { presetFocusRect, presetSupportsFocus } from '../focusedInpaintEditor';
import { favoritesFirstNewestDisplay } from '../imageOrderSort';
import { ActionDef, ActionInputError, optInt, readArgs } from './agentActions';
import type { AgentToolResult } from './agentEndpoint';
import { toolError } from './agentEndpoint';
import { looksLikeBinary, NO_PROJECT, okResult, pageTooLarge, sceneTypeOf, utf8ByteLength } from './agentReadShared';
import type { AgentReadDeps, AgentSceneView, AgentSessionView } from './agentReadTools';
import { AGENT_RESULT_MAX_BYTES, SCENE_LIST_DEFAULT_LIMIT, SCENE_LIST_MAX_LIMIT, SCENE_NAME_MAX_LENGTH } from './agentToolDefs';

// ── 상수(나중에 실측으로 고친다 — 한 곳에) ──

/** 시트 한 장의 크기 규칙. 화소 예산은 Claude 비전의 긴 변 1,568 기준(넘으면 호스트가 줄임)에 맞춘 어림 값. */
export const IMAGE_SHEET = {
  /** 시트 한 장의 화소 예산(가로 × 세로) */
  pixelBudget: 1_150_000,
  /** 시트의 긴 변 상한 */
  maxLongSide: 1_568,
  /** 칸 너비 상한 — 장 수가 적어도 칸을 무한정 키우지 않는다(그때는 시트가 작아진다) */
  maxCellWidth: 400,
  /** 칸 사이·가장자리 틈 */
  gap: 4,
  /** JPEG 품질(toDataURL 의 둘째 인자) */
  jpegQuality: 0.8,
  /** 한 호출의 시트 수 상한 */
  maxSheets: 4,
  /** 고를 수 있는 시트 칸 수(선명도) */
  cellChoices: [6, 12, 24] as readonly number[],
  defaultCells: 12,
} as const;

/** 한 장씩 보기 */
export const IMAGE_SINGLE = {
  max: 8,
  sizes: [384, 512, 768] as readonly number[],
  defaultSize: 512,
  jpegQuality: 0.85,
} as const;

/** 시트의 씬마다 장 수(count) */
export const IMAGE_VIEW_COUNT_DEFAULT = 12;
export const IMAGE_VIEW_COUNT_MAX = 24;
/** 한 호출의 씬 수 상한 */
export const IMAGE_VIEW_SCENES_MAX = 20;
/** 시트에서 names 로 고를 때의 상한(시트 4장 × 24칸) */
export const IMAGE_VIEW_NAMES_MAX = 96;
/** 정보만 — 한 호출 장 수 상한(원본을 통째로 읽으므로) */
export const IMAGE_INFO_MAX = 20;
/** 한 호출의 그림 데이터(base64 글자 수) 합계 상한 — 중계기 응답 상한 8MB 보다 한참 아래 */
export const IMAGE_VIEW_DATA_MAX_CHARS = 4_000_000;
/**
 * 시간 여유 — 호출 시작부터 이만큼 지났으면 다음 시트·다음 장을 시작하지 않는다(만든 데까지 돌려주고 나머지는 notIncluded).
 * 근거: 창이 답해야 하는 시간 50초(shared/agentPreview AGENT_TOOL_CALL_TIMEOUT_MS), 옛 확장 중계기는 40초에 끊는다.
 */
export const IMAGE_VIEW_TIME_BUDGET_MS = 30_000;
/** 그림 비율을 모를 때(세로 832×1216) */
const FALLBACK_ASPECT = 832 / 1216;

/** 원본 보기(mode source) — 한 호출 변형 씬 수 상한(그림은 single 과 같은 크기·품질) */
export const IMAGE_SOURCE_MAX = 8;

export const IMAGE_VIEW_MODES = ['sheet', 'single', 'info', 'source'] as const;
export type ImageViewMode = (typeof IMAGE_VIEW_MODES)[number];
export const IMAGE_PICKS = ['recent', 'favorites', 'non_favorites'] as const;
export type ImagePick = (typeof IMAGE_PICKS)[number];

/** 목록 답에 함께 싣는 한 줄(사용자 결정 8 — 폴더 경로는 읽기만) */
export const IMAGE_FOLDER_NOTE =
  'Folder paths are for reading only. Never delete, move, rename or edit files there yourself; change images only through SDStudio tools.';
const CELL_NUMBER_NOTE =
  'Cell numbers are valid only in this call; refer to images by file name. Small cells hide fine details such as hands and eyes.';
const LIST_GROWS_NOTE = 'Lists grow while images are being generated; refer to images by file name.';

// ── 앱 쪽 창(models/agentImageViewApp.ts 가 채운다) ──

/** 기준 이미지(시트의 첫 칸 「REF」) */
export type AgentReferenceSource =
  | { kind: 'output'; scene: AgentSceneView; name: string }
  | { kind: 'character_preset'; name: string }
  /** 공용 설정에 붙은 캐릭터 레퍼런스·바이브 한 장(path = 그 항목이 가리키는 파일 — 앱 쪽이 경로 관문으로 푼다) */
  | { kind: 'attached'; list: ImageViewAttachedKind; path: string };

/** 그릴 그림 하나 */
export type AgentImageSource = { kind: 'output'; scene: AgentSceneView; name: string } | { kind: 'reference'; ref: AgentReferenceSource };

/** 시트 칸 하나 — 그릴 것과 겉에 붙일 표시 */
export interface AgentSheetDrawCell {
  source: AgentImageSource;
  /** 왼쪽 위 글자(번호 또는 REF) */
  tag: string;
  favorite: boolean;
  bookmark: boolean;
  /** 칸 아래 씬 이름(호출에 씬이 둘 이상일 때만) */
  sceneLabel?: string;
}

export interface AgentCellRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** 시트 격자(sheetGrid 결과) */
export interface AgentSheetLayout {
  cols: number;
  rows: number;
  cellW: number;
  cellH: number;
  width: number;
  height: number;
  /** 칸 자리(앞에서부터 — 쓰는 칸 수만큼). 그림 자리만 — 씬 이름 띠는 그 아래 labelH 만큼 */
  cells: readonly AgentCellRect[];
  /** 칸 아래 씬 이름 띠의 높이(씬이 하나뿐인 호출은 0 — 띠가 없다). 띠는 그림을 가리지 않게 그림 밖에 둔다 */
  labelH: number;
}

/** 원본 보기 한 장의 요청 — 경로는 프리셋의 첨부 파일 이름(앱 쪽이 경로 관문으로 푼다), 사각형은 원본 픽셀 */
export interface AgentSourceViewRequest {
  imagePath: string;
  /** 겹칠 마스크(마스크를 쓰는 작업 종류이고 프리셋에 있을 때만) */
  maskPath?: string;
  /** 그릴 Focused 사각형(켜져 있을 때만) — rect = 바깥 상자(실선), redraw = 다시 그릴 곳(점선) */
  focus?: { rect: AgentCellRect; redraw: AgentCellRect };
}

/** 마스크 결과 — overlaid = 겹쳐 그림(box = 칠한 곳의 경계 상자, 없으면 null · ratio = 칠한 비율 0~1), size_mismatch = 크기가 달라 겹치지 않음 */
export type AgentSourceMaskResult =
  | { state: 'overlaid'; box: AgentCellRect | null; ratio: number }
  | { state: 'size_mismatch'; width: number; height: number }
  | { state: 'unreadable' };

export interface AgentSourceViewRender {
  data: string;
  width: number;
  height: number;
  /** 원본의 픽셀 크기 */
  source: { width: number; height: number };
  mask?: AgentSourceMaskResult;
}

export interface AgentImageViewPort {
  /** 그 씬 이미지 폴더의 절대 경로(경로 관문으로 구함). 못 구하면 undefined */
  folderOf(session: AgentSessionView, scene: AgentSceneView): Promise<string | undefined>;
  /** 그 씬의 이미지 북마크 파일 이름(씬당 한 장 — 전역 기록 읽기만). 없으면 undefined */
  imageBookmark(session: AgentSessionView, scene: AgentSceneView): string | undefined;
  /** 월드컵 순위(1부터 — 순위가 갈리지 않았으면 undefined) */
  rankOf(scene: AgentSceneView, name: string): number | undefined;
  /** 시트 한 장을 그려 JPEG base64(접두사 없음)로. unreadable = 읽지 못해 회색으로 둔 칸의 순번(0부터) */
  renderSheet(
    session: AgentSessionView,
    layout: AgentSheetLayout,
    cells: readonly AgentSheetDrawCell[],
    signal?: AbortSignal,
  ): Promise<{ data: string; unreadable: readonly number[] }>;
  /** 한 장을 긴 변 longSide 이하로 줄여 JPEG base64 로(원본이 더 작으면 그대로의 크기). 못 읽으면 undefined */
  renderSingle(
    session: AgentSessionView,
    source: AgentImageSource,
    longSide: number,
    signal?: AbortSignal,
  ): Promise<{ data: string; width: number; height: number } | undefined>;
  /** 원본의 생성 정보(메타). 읽지 못했으면 undefined, 정보가 없으면 { meta: undefined } */
  readInfo(session: AgentSessionView, scene: AgentSceneView, name: string): Promise<{ meta?: unknown; model?: string } | undefined>;
  /**
   * 변형 씬의 원본 이미지(vibes 폴더의 첨부 파일)를 긴 변 longSide 이하로 그리고, 마스크의 칠한 곳과 Focused 사각형을 겹쳐 JPEG base64 로.
   * 원본을 못 읽으면 undefined. 마스크 결과는 request.maskPath 가 있을 때만.
   */
  renderSource(
    session: AgentSessionView,
    request: AgentSourceViewRequest,
    longSide: number,
    signal?: AbortSignal,
  ): Promise<AgentSourceViewRender | undefined>;
  /** 시각(ms) — 테스트가 바꿀 수 있게 */
  now?(): number;
}

// ── 1. 고르기·정렬 ──

/** 보이는 목록(getOutputs) 안의 즐겨찾기(scene.mains 중 목록에 있는 것) */
export function favoriteSetOf(outputs: readonly string[], mains: readonly string[]): ReadonlySet<string> {
  const visible = new Set(outputs);
  return new Set(mains.filter((m) => visible.has(m)));
}

/**
 * 고르기 — recent = 최근 생성순(파일 이름의 생성 시각, 모르는 이름은 뒤 — imageOrderSort 와 같은 규칙), favorites = 즐겨찾기만
 * (최근순), non_favorites = 즐겨찾기가 아닌 것(최근순). limit 이 undefined 면 전부.
 */
export function pickImages(
  outputs: readonly string[],
  mains: readonly string[],
  pick: ImagePick,
  limit: number | undefined,
): string[] {
  const fav = favoriteSetOf(outputs, mains);
  const pool = pick === 'favorites' ? outputs.filter((f) => fav.has(f)) : pick === 'non_favorites' ? outputs.filter((f) => !fav.has(f)) : outputs;
  const ordered = favoritesFirstNewestDisplay(pool, []);
  return limit === undefined ? ordered : ordered.slice(0, limit);
}

/** 이름 지정 — 준 순서, 같은 이름은 한 번, 보이는 목록에 없는 이름은 notFound */
export function pickNamed(outputs: readonly string[], names: readonly string[]): { found: string[]; notFound: string[] } {
  const visible = new Set(outputs);
  const unique = names.filter((n, i) => names.indexOf(n) === i);
  return { found: unique.filter((n) => visible.has(n)), notFound: unique.filter((n) => !visible.has(n)) };
}

// ── 2. 시트 나누기·격자 ──

/**
 * offset 부터 남은 장을 시트에 나눈다. 시트 한 장에 넣을 수 있는 수 = cells(기준 이미지가 있으면 하나 뺌).
 * 시트 maxSheets 장 안에 들면 고르게 나눔(20장·12칸 → 10+10), 넘으면 maxSheets 장을 가득 채우고 나머지는 다음 호출(nextOffset).
 */
export function planSheets(
  total: number,
  offset: number,
  cells: number,
  withReference: boolean,
  maxSheets: number = IMAGE_SHEET.maxSheets,
): { sizes: number[]; shown: number; nextOffset: number | null } {
  const capacity = Math.max(1, cells - (withReference ? 1 : 0));
  const rest = Math.max(0, total - offset);
  if (rest === 0) return { sizes: [], shown: 0, nextOffset: null };
  const need = Math.ceil(rest / capacity);
  let sizes: number[];
  if (need <= maxSheets) {
    const base = Math.floor(rest / need);
    const extra = rest % need;
    sizes = Array.from({ length: need }, (_, i) => base + (i < extra ? 1 : 0));
  } else {
    sizes = Array.from({ length: maxSheets }, () => capacity);
  }
  const shown = sizes.reduce((a, b) => a + b, 0);
  return { sizes, shown, nextOffset: offset + shown < total ? offset + shown : null };
}

type SheetLimits = Pick<typeof IMAGE_SHEET, 'pixelBudget' | 'maxLongSide' | 'maxCellWidth' | 'gap'>;

function sheetSize(cols: number, rows: number, w: number, h: number, gap: number) {
  return { width: cols * w + (cols + 1) * gap, height: rows * h + (rows + 1) * gap };
}

/** 칸 너비에 맞춘 시트 글자 크기(번호·표시·씬 이름) */
export function sheetFontPx(cellW: number): number {
  return Math.max(11, Math.min(22, Math.round(cellW * 0.08)));
}

/** 글자 둘레 여백 */
export function sheetTextPad(px: number): number {
  return Math.max(2, Math.round(px * 0.3));
}

/** 칸 아래 씬 이름 띠의 높이 */
export function sheetLabelHeight(cellW: number): number {
  const px = sheetFontPx(cellW);
  return px + sheetTextPad(px) * 2;
}

/**
 * n 칸의 격자 — 칸이 가장 커지는 열 수(같으면 빈 칸이 적은 쪽, 그다음 시트가 정사각에 가까운 쪽). aspect = 그림 너비/높이.
 * 칸 너비는 maxCellWidth 이하, 시트는 긴 변 maxLongSide·화소 예산 pixelBudget 안.
 */
export function sheetGrid(n: number, aspect: number, limits: SheetLimits = IMAGE_SHEET, withLabel = false): AgentSheetLayout {
  const count = Math.max(1, Math.floor(n));
  const a = Number.isFinite(aspect) && aspect > 0 ? aspect : FALLBACK_ASPECT;
  const g = limits.gap;
  let best: { cols: number; rows: number; w: number; h: number; empty: number; skew: number } | undefined;
  for (let cols = 1; cols <= count; cols++) {
    const rows = Math.ceil(count / cols);
    const byWidth = (limits.maxLongSide - (cols + 1) * g) / cols;
    const byHeight = ((limits.maxLongSide - (rows + 1) * g) / rows) * a;
    const byBudget = Math.sqrt((limits.pixelBudget * a) / (cols * rows));
    let w = Math.floor(Math.min(limits.maxCellWidth, byWidth, byHeight, byBudget));
    let h = Math.max(1, Math.round(w / a));
    // 씬 이름 띠가 있으면 줄 높이 = 그림 높이 + 띠(띠는 그림 아래 — 그림을 가리지 않는다)
    const labelOf = (cw: number) => (withLabel ? sheetLabelHeight(cw) : 0);
    while (w > 1) {
      const s = sheetSize(cols, rows, w, h + labelOf(w), g);
      if (s.width * s.height <= limits.pixelBudget && s.width <= limits.maxLongSide && s.height <= limits.maxLongSide) break;
      w -= 1;
      h = Math.max(1, Math.round(w / a));
    }
    if (w < 1) continue;
    const s = sheetSize(cols, rows, w, h + labelOf(w), g);
    const cand = { cols, rows, w, h, empty: cols * rows - count, skew: Math.abs(Math.log(s.width / s.height)) };
    if (
      !best ||
      cand.w > best.w ||
      (cand.w === best.w && (cand.empty < best.empty || (cand.empty === best.empty && cand.skew < best.skew)))
    ) {
      best = cand;
    }
  }
  const b = best ?? { cols: 1, rows: count, w: 1, h: 1, empty: 0, skew: 0 };
  const labelH = withLabel ? sheetLabelHeight(b.w) : 0;
  const size = sheetSize(b.cols, b.rows, b.w, b.h + labelH, g);
  const cells = Array.from({ length: count }, (_, i) => ({
    x: g + (i % b.cols) * (b.w + g),
    y: g + Math.floor(i / b.cols) * (b.h + labelH + g),
    w: b.w,
    h: b.h,
  }));
  return { cols: b.cols, rows: b.rows, cellW: b.w, cellH: b.h, width: size.width, height: size.height, cells, labelH };
}

/** 씬 해상도의 비율(너비/높이). 모르면 undefined */
export function sceneAspectOf(scene: AgentSceneView): number | undefined {
  const known = (resolutionMap as Record<string, { width: number; height: number }>)[scene.resolution];
  const w = scene.resolutionWidth ?? known?.width;
  const h = scene.resolutionHeight ?? known?.height;
  return w && h && w > 0 && h > 0 ? w / h : undefined;
}

/** 여러 씬의 대표 비율 — 가장 많은 비율(같으면 앞 씬), 없으면 세로 기본값 */
export function commonAspectOf(scenes: readonly AgentSceneView[]): number {
  const list = scenes.map(sceneAspectOf).filter((x): x is number => x !== undefined).map((x) => Math.round(x * 1000) / 1000);
  if (list.length === 0) return FALLBACK_ASPECT;
  const counts = list.map((x) => list.filter((y) => y === x).length);
  const top = Math.max(...counts);
  return list[counts.indexOf(top)];
}

/** 데이터 루트(절대) + 경로 관문이 만든 상대 경로 → 절대 경로(루트의 구분자를 따름) */
export function absoluteDataPath(root: string, relative: string): string {
  const sep = root.includes('\\') && !root.includes('/') ? '\\' : '/';
  const head = root.replace(/[\\/]+$/, '');
  const parts = relative.split('/').filter((p) => p.length > 0);
  return [head].concat(parts).join(sep);
}

// ── 3. 생성 정보 고르기(base64 그림은 싣지 않음) ──

const str = (v: unknown): string | undefined => (typeof v === 'string' && !looksLikeBinary(v) ? v : undefined);
const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);

/**
 * 메타(util.extractPromptDataFromBase64 결과 모양)에서 에이전트에게 줄 칸만 고른다. 바이브·레퍼런스는 개수만(그림 데이터·경로 없음).
 * 메타가 없으면 null(「정보 없음」 — 오류 아님).
 */
export function imageInfoView(meta: unknown, model?: string): Record<string, unknown> | null {
  if (!meta || typeof meta !== 'object') return null;
  const m = meta as Record<string, any>;
  const out: Record<string, unknown> = {};
  const put = (k: string, v: unknown) => {
    if (v !== undefined) out[k] = v;
  };
  put('prompt', str(m.prompt));
  put('negative', str(m.uc));
  put('seed', num(m.seed));
  put('steps', num(m.steps));
  put('sampler', str(m.sampling));
  put('scale', num(m.promptGuidance));
  put('cfgRescale', num(m.cfgRescale));
  put('noiseSchedule', str(m.noiseSchedule));
  put('model', str(model));
  const res = m.resolution;
  if (res && typeof res === 'object') {
    put('width', num(res.width));
    put('height', num(res.height));
  }
  if (Array.isArray(m.characterPrompts) && m.characterPrompts.length > 0) {
    out.characters = m.characterPrompts.map((c: any) => {
      const one: Record<string, unknown> = {};
      const p = str(c?.prompt);
      const u = str(c?.uc);
      if (p !== undefined) one.prompt = p;
      if (u) one.negative = u;
      return one;
    });
  }
  const vibes = Array.isArray(m.vibes) ? m.vibes.length : 0;
  const refs = Array.isArray(m.characterReferences) ? m.characterReferences.length : 0;
  if (vibes > 0) out.vibes = vibes;
  if (refs > 0) out.characterReferences = refs;
  return out;
}

// ── 3-2. 원본 보기의 마스크 범위(순수 — 앱 쪽이 마스크 픽셀을 읽어 부른다) ──

/** 마스크 픽셀이 칠한 곳인가 — 사람 편집기(BrushTool)와 같은 규칙: RGB 중 하나라도 0 이 아니면 칠한 곳(흰색 저장, 투명은 칠하지 않은 곳) */
export function maskPixelPainted(data: ArrayLike<number>, i: number): boolean {
  return data[i] !== 0 || data[i + 1] !== 0 || data[i + 2] !== 0;
}

/** RGBA 픽셀(width × height)에서 칠한 곳의 경계 상자(원본 픽셀, 없으면 null)와 칠한 비율(0~1, 소수 셋째 자리) */
export function maskCoverage(data: ArrayLike<number>, width: number, height: number): { box: AgentCellRect | null; ratio: number } {
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;
  let painted = 0;
  for (let y = 0; y < height; y++) {
    const row = y * width * 4;
    for (let x = 0; x < width; x++) {
      if (!maskPixelPainted(data, row + x * 4)) continue;
      painted += 1;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  const total = width * height;
  const ratio = total > 0 ? Math.round((painted / total) * 1000) / 1000 : 0;
  if (painted === 0) return { box: null, ratio: 0 };
  return { box: { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 }, ratio };
}

/** Focused 사각형의 다시 그릴 곳(원본 픽셀) — 사방에서 맥락 여백만큼 들어온 안쪽(화면 편집기 focusOverlayGeometry 와 같은 innerContextRect) */
export function sourceRedrawRect(rect: AgentCellRect, context: number): AgentCellRect {
  const inner = innerContextRect(rect, context);
  return { x: rect.x + inner.x, y: rect.y + inner.y, w: inner.w, h: inner.h };
}

// ── 4. scene_list 의 images: true ──

export interface SceneImageListInput {
  type: 'scene' | 'inpaint';
  names: readonly string[];
  offset: number;
  limit: number;
}

/** 이미지 하나의 가벼운 모양(거짓·없음은 칸 생략) */
function imageEntryOf(
  name: string,
  fav: ReadonlySet<string>,
  bookmark: string | undefined,
  rank: number | undefined,
): Record<string, unknown> {
  return {
    name,
    ...(fav.has(name) ? { favorite: true } : {}),
    ...(rank !== undefined ? { rank } : {}),
    ...(bookmark === name ? { bookmark: true } : {}),
  };
}

function sessionOf(deps: AgentReadDeps): AgentSessionView {
  const s = deps.getSession();
  if (!s) throw new ActionInputError(NO_PROJECT);
  return s;
}

function sceneMapOf(session: AgentSessionView, type: 'scene' | 'inpaint') {
  return type === 'scene' ? session.scenes : session.inpaints;
}

const safely = <T>(fn: () => T): T | undefined => {
  try {
    return fn();
  } catch {
    return undefined;
  }
};

/**
 * 씬마다 이미지 파일 목록(사람 화면의 보이는 순서 — getOutputs, 휴지통 제외)과 총 장 수·즐겨찾기 수·이미지 폴더의 절대 경로.
 * offset·limit 은 씬마다 이미지 목록에 걸린다(nextOffset 도 씬마다). 결과가 상한을 넘으면 자르지 않고 limit 을 줄이라는 오류.
 */
export async function sceneImageList(input: SceneImageListInput, deps: AgentReadDeps): Promise<AgentToolResult> {
  const session = sessionOf(deps);
  const map = sceneMapOf(session, input.type);
  const port = deps.imageView;
  const notFound = input.names.filter((n) => !map.has(n));
  let items: Record<string, unknown>[] = [];
  for (const name of input.names.filter((n) => map.has(n))) {
    const scene = map.get(name) as AgentSceneView;
    const outputs = deps.getOutputs(session, scene);
    const fav = favoriteSetOf(outputs, scene.mains);
    const bookmark = port ? safely(() => port.imageBookmark(session, scene)) : undefined;
    let folder: string | null = null;
    try {
      folder = (await port?.folderOf(session, scene)) ?? null;
    } catch {
      folder = null;
    }
    const page = outputs.slice(input.offset, input.offset + input.limit);
    const next = input.offset + page.length < outputs.length ? input.offset + page.length : null;
    items = items.concat([
      {
        name,
        total: outputs.length,
        favorites: fav.size,
        folder,
        offset: input.offset,
        nextOffset: next,
        images: page.map((f) => imageEntryOf(f, fav, bookmark, port ? safely(() => port.rankOf(scene, f)) : undefined)),
      },
    ]);
  }
  const { result, bytes } = okResult({
    project: session.name,
    type: input.type,
    items,
    notFound,
    folderNote: IMAGE_FOLDER_NOTE,
    note: LIST_GROWS_NOTE,
  });
  if (bytes > AGENT_RESULT_MAX_BYTES) return pageTooLarge(bytes, input.limit, input.offset);
  return result;
}

/** scene_list 의 images 갈래 입력(parseSceneList 가 부른다 — names 는 이미 검사한 씬 이름) */
export function parseSceneImageListFields(
  obj: Record<string, unknown>,
  names: readonly string[],
): SceneImageListInput {
  return {
    type: sceneTypeOf(obj),
    names,
    offset: optInt(obj, 'offset', 0, 0, Number.MAX_SAFE_INTEGER),
    limit: optInt(obj, 'limit', SCENE_LIST_DEFAULT_LIMIT, 1, SCENE_LIST_MAX_LIMIT),
  };
}

// ── 5. image_view ──

/** 파일 이름 글자 수 상한 */
export const IMAGE_NAME_MAX_LENGTH = 300;

/** 붙은 이미지의 종류 — reference = 캐릭터 레퍼런스, vibe = 바이브 */
export const IMAGE_VIEW_ATTACHED_KINDS = ['reference', 'vibe'] as const;
export type ImageViewAttachedKind = (typeof IMAGE_VIEW_ATTACHED_KINDS)[number];

export type ImageViewReferenceInput =
  | { scene: string; name: string }
  | { character_preset: string }
  /** 지금 고른 작업 종류의 공용 설정에 붙은 것 — index = preset_detail 이 보여 주는 목록 안 번호(0부터, 기본 0) */
  | { attached: ImageViewAttachedKind; index: number };

export type ImageViewInput =
  | {
      mode: 'sheet';
      type: 'scene' | 'inpaint';
      scenes: string[];
      pick: ImagePick;
      names?: string[];
      /** undefined = 전부(all: true) */
      count: number | undefined;
      cells: number;
      offset: number;
      reference?: ImageViewReferenceInput;
    }
  | { mode: 'single'; type: 'scene' | 'inpaint'; scenes: string[]; names: string[]; size: number }
  | { mode: 'info'; type: 'scene' | 'inpaint'; scenes: string[]; names: string[] }
  /** 변형 씬의 원본 이미지 + 마스크·Focused 겹침(변형 씬만 — type 은 inpaint 하나) */
  | { mode: 'source'; type: 'inpaint'; scenes: string[]; size: number };

const InputError = ActionInputError;

function stringList(v: unknown, key: string, max: number, maxLength: number): string[] {
  if (!Array.isArray(v) || v.length === 0) throw new InputError(`${key} 는 1개 이상의 이름 배열이어야 합니다.`);
  if (v.length > max) throw new InputError(`${key} 는 한 번에 ${max}개까지입니다. 나눠서 부르세요.`);
  for (const x of v) {
    if (typeof x !== 'string' || x.length === 0 || x.length > maxLength) {
      throw new InputError(`${key} 의 항목은 1~${maxLength}자의 이름이어야 합니다.`);
    }
  }
  return (v as string[]).filter((n, i, all) => all.indexOf(n) === i);
}

function enumOf<T extends string>(obj: Record<string, unknown>, key: string, allowed: readonly T[], def: T): T {
  const v = obj[key];
  if (v === undefined) return def;
  if (typeof v !== 'string' || !(allowed as readonly string[]).includes(v)) {
    throw new InputError(`${key} 는 ${allowed.join('·')} 중 하나여야 합니다.`);
  }
  return v as T;
}

function choiceOf(obj: Record<string, unknown>, key: string, allowed: readonly number[], def: number): number {
  const v = obj[key];
  if (v === undefined) return def;
  if (typeof v !== 'number' || !allowed.includes(v)) throw new InputError(`${key} 는 ${allowed.join('·')} 중 하나여야 합니다.`);
  return v;
}

function parseReference(v: unknown): ImageViewReferenceInput {
  const obj = readArgs(v, ['scene', 'name', 'character_preset', 'attached', 'index']);
  if (typeof v !== 'object' || v === null) throw new InputError('reference 는 객체여야 합니다.');
  if (obj.attached !== undefined) {
    if (obj.scene !== undefined || obj.name !== undefined || obj.character_preset !== undefined) throw new InputError(REFERENCE_ONE_OF);
    return { attached: enumOf(obj, 'attached', IMAGE_VIEW_ATTACHED_KINDS, 'reference'), index: optInt(obj, 'index', 0, 0, 999) };
  }
  if (obj.index !== undefined) throw new InputError('reference.index 는 attached 와 함께 씁니다.');
  const text = (key: string, max: number) => {
    const x = obj[key];
    if (x === undefined) return undefined;
    if (typeof x !== 'string' || x.length === 0 || x.length > max) throw new InputError(`reference.${key} 는 1~${max}자여야 합니다.`);
    return x;
  };
  const preset = text('character_preset', SCENE_NAME_MAX_LENGTH);
  const scene = text('scene', SCENE_NAME_MAX_LENGTH);
  const name = text('name', IMAGE_NAME_MAX_LENGTH);
  if (preset !== undefined) {
    if (scene !== undefined || name !== undefined) throw new InputError(REFERENCE_ONE_OF);
    return { character_preset: preset };
  }
  if (scene === undefined || name === undefined) throw new InputError(REFERENCE_ONE_OF);
  return { scene, name };
}

const REFERENCE_ONE_OF =
  'reference 는 {scene, name}(생성 이미지)·{character_preset}·{attached: reference|vibe, index?}(공용 설정에 붙은 이미지) 중 하나만 씁니다.';
/** 붙은 것이 없을 때 — 다음에 할 일을 알려 준다(사용자 지시 2026-12-09: 없으면 에이전트가 생성 이미지에서 고름, 보통 default 씬) */
const ATTACHED_FALLBACK = '생성 이미지에서 기준을 직접 골라 reference: {scene, name} 으로 주세요(보통 default 씬).';
const ATTACHED_LABEL: Record<ImageViewAttachedKind, string> = { reference: '캐릭터 레퍼런스', vibe: '바이브' };
const ATTACHED_VAR_TYPE: Record<ImageViewAttachedKind, string> = { reference: 'characterReferences', vibe: 'vibeSet' };

/**
 * 지금 고른 작업 종류의 공용 설정에 붙은 캐릭터 레퍼런스·바이브 목록(읽기만 — image_attach·preset_detail 과 같은 목록, 같은 번호).
 * 변형 작업 종류는 공용 설정이 없어 범위 밖(image_attach 와 같음). 목록을 못 찾으면 빈 목록.
 */
export function attachedImagesOf(deps: AgentReadDeps, session: AgentSessionView, kind: ImageViewAttachedKind): readonly unknown[] {
  const sel = session.selectedWorkflow;
  if (!sel?.workflowType) return [];
  const def = deps.workflowDef(sel.workflowType);
  const field = def && !def.i2i ? def.sharedVars.find((v) => v.type === ATTACHED_VAR_TYPE[kind]) : undefined;
  if (!field) return [];
  const shared = safely(() => deps.commonSetup(session, sel).shared);
  const list = shared ? shared[field.name] : undefined;
  return Array.isArray(list) ? list : [];
}

const notWith = (a: string, mode: string) => new InputError(`${a} 는 mode ${mode} 에서 쓰지 않습니다.`);

export function parseImageView(args: unknown): ImageViewInput {
  const obj = readArgs(args, ['scenes', 'type', 'mode', 'pick', 'names', 'count', 'all', 'per_sheet', 'offset', 'size', 'reference']);
  const type = sceneTypeOf(obj);
  const mode = enumOf(obj, 'mode', IMAGE_VIEW_MODES, 'sheet');
  if (mode === 'source') {
    // 변형 씬 전용 — type 생략 = inpaint, scene 은 입력 오류(생성 씬에는 원본·마스크가 없다)
    if (obj.type !== undefined && type !== 'inpaint') throw new InputError(SOURCE_TYPE_ONLY);
    for (const k of ['pick', 'names', 'count', 'all', 'per_sheet', 'offset', 'reference']) if (obj[k] !== undefined) throw notWith(k, mode);
    const list = stringList(obj.scenes, 'scenes', IMAGE_SOURCE_MAX, SCENE_NAME_MAX_LENGTH);
    return { mode, type: 'inpaint', scenes: list, size: choiceOf(obj, 'size', IMAGE_SINGLE.sizes, IMAGE_SINGLE.defaultSize) };
  }
  const scenes = stringList(obj.scenes, 'scenes', IMAGE_VIEW_SCENES_MAX, SCENE_NAME_MAX_LENGTH);
  const oneScene = () => {
    if (scenes.length !== 1) throw new InputError('names 로 고를 때는 scenes 에 씬 하나만 넣으세요.');
  };
  if (mode !== 'sheet') {
    for (const k of ['pick', 'count', 'all', 'per_sheet', 'offset', 'reference']) if (obj[k] !== undefined) throw notWith(k, mode);
    if (obj.names === undefined) throw new InputError(`mode ${mode} 는 names(파일 이름)가 필요합니다.`);
    oneScene();
    if (mode === 'single') {
      const names = stringList(obj.names, 'names', IMAGE_SINGLE.max, IMAGE_NAME_MAX_LENGTH);
      return { mode, type, scenes, names, size: choiceOf(obj, 'size', IMAGE_SINGLE.sizes, IMAGE_SINGLE.defaultSize) };
    }
    if (obj.size !== undefined) throw notWith('size', mode);
    return { mode, type, scenes, names: stringList(obj.names, 'names', IMAGE_INFO_MAX, IMAGE_NAME_MAX_LENGTH) };
  }
  if (obj.size !== undefined) throw notWith('size', mode);
  const all = obj.all;
  if (all !== undefined && typeof all !== 'boolean') throw new InputError('all 은 true 또는 false 여야 합니다.');
  const cells = choiceOf(obj, 'per_sheet', IMAGE_SHEET.cellChoices, IMAGE_SHEET.defaultCells);
  const offset = optInt(obj, 'offset', 0, 0, Number.MAX_SAFE_INTEGER);
  const reference = obj.reference !== undefined ? parseReference(obj.reference) : undefined;
  if (obj.names !== undefined) {
    for (const k of ['pick', 'count', 'all']) if (obj[k] !== undefined) throw new InputError(`names 와 ${k} 는 함께 쓸 수 없습니다.`);
    oneScene();
    const names = stringList(obj.names, 'names', IMAGE_VIEW_NAMES_MAX, IMAGE_NAME_MAX_LENGTH);
    return { mode, type, scenes, pick: 'recent', names, count: undefined, cells, offset, ...(reference ? { reference } : {}) };
  }
  if (all === true && obj.count !== undefined) throw new InputError('count 와 all 은 함께 쓸 수 없습니다.');
  const pick = enumOf(obj, 'pick', IMAGE_PICKS, 'recent');
  const count = all === true ? undefined : optInt(obj, 'count', IMAGE_VIEW_COUNT_DEFAULT, 1, IMAGE_VIEW_COUNT_MAX);
  return { mode, type, scenes, pick, count, cells, offset, ...(reference ? { reference } : {}) };
}

/** 시트·한 장 보기의 고른 이미지 하나 */
interface PickedImage {
  scene: AgentSceneView;
  name: string;
  favorite: boolean;
  bookmark: boolean;
}

function flags(p: { favorite: boolean; bookmark: boolean }) {
  return { ...(p.favorite ? { favorite: true } : {}), ...(p.bookmark ? { bookmark: true } : {}) };
}

/** 씬 하나의 고른 이미지(이름 지정이면 notFound 도) */
function pickedOf(
  deps: AgentReadDeps,
  session: AgentSessionView,
  scene: AgentSceneView,
  select: { names?: readonly string[]; pick: ImagePick; count: number | undefined },
): { picked: PickedImage[]; notFound: string[] } {
  const outputs = deps.getOutputs(session, scene);
  const fav = favoriteSetOf(outputs, scene.mains);
  const port = deps.imageView;
  const bookmark = port ? safely(() => port.imageBookmark(session, scene)) : undefined;
  const chosen = select.names ? pickNamed(outputs, select.names) : { found: pickImages(outputs, scene.mains, select.pick, select.count), notFound: [] };
  return {
    picked: chosen.found.map((name) => ({ scene, name, favorite: fav.has(name), bookmark: bookmark === name })),
    notFound: chosen.notFound,
  };
}

const IMAGE_PORT_MISSING = '이미지 보기 창이 연결돼 있지 않아 실행하지 않았습니다. (Image viewing is not available in this window.)';

function imageResult(summary: Record<string, unknown>, images: readonly string[]): AgentToolResult {
  const text = JSON.stringify(summary);
  if (utf8ByteLength(text) > AGENT_RESULT_MAX_BYTES) {
    return toolError('결과 요약이 상한을 넘어 보내지 않았습니다. 씬·장 수를 줄여 다시 부르세요. (Result too large.)');
  }
  return {
    content: [{ type: 'text', text }, ...images.map((data) => ({ type: 'image' as const, data, mimeType: 'image/jpeg' }))],
    structuredContent: summary,
  };
}

/**
 * 기준 이미지 확인 — 열린 프로젝트의 생성 이미지(같은 type), 캐릭터 프리셋의 대표 이미지(카드와 같은 순서: 대표 → 첫 레퍼런스 → 첫 바이브),
 * 또는 공용 설정에 붙은 캐릭터 레퍼런스·바이브 한 장(2026-12-09 사용자 지시 — 사용자가 기준을 주지 않았을 때 쓸 것. 없으면 오류가 다음 할 일을 알림).
 */
function referenceOf(
  deps: AgentReadDeps,
  session: AgentSessionView,
  type: 'scene' | 'inpaint',
  ref: ImageViewReferenceInput,
): { source: AgentReferenceSource; view: Record<string, unknown> } {
  if ('attached' in ref) {
    const label = ATTACHED_LABEL[ref.attached];
    const list = attachedImagesOf(deps, session, ref.attached);
    if (list.length === 0) throw new InputError(`reference: 공용 설정에 붙은 ${label}가 없습니다. ${ATTACHED_FALLBACK}`);
    const item = list[ref.index] as { path?: unknown } | undefined;
    const path = item && typeof item.path === 'string' ? item.path : '';
    if (!path) {
      throw new InputError(`reference: 붙은 ${label}는 ${list.length}개입니다(index 0~${list.length - 1}) — index ${ref.index} 에는 이미지가 없습니다.`);
    }
    return { source: { kind: 'attached', list: ref.attached, path }, view: { attached: ref.attached, index: ref.index, of: list.length } };
  }
  if ('character_preset' in ref) {
    const preset = session.characterPresets?.get(ref.character_preset);
    if (!preset) throw new InputError(`reference: 캐릭터 프리셋 「${ref.character_preset}」 이(가) 이 프로젝트에 없습니다.`);
    const has = !!preset.representativeImage || (preset.characterReferences?.length ?? 0) > 0 || (preset.vibes?.length ?? 0) > 0;
    if (!has) throw new InputError(`reference: 캐릭터 프리셋 「${ref.character_preset}」 에 이미지가 없습니다.`);
    return { source: { kind: 'character_preset', name: ref.character_preset }, view: { character_preset: ref.character_preset } };
  }
  const scene = sceneMapOf(session, type).get(ref.scene);
  if (!scene) throw new InputError(`reference: 씬 「${ref.scene}」 이(가) 없습니다(type ${type}).`);
  if (!deps.getOutputs(session, scene).includes(ref.name)) {
    throw new InputError(`reference: 씬 「${ref.scene}」 에 이미지 「${ref.name}」 이(가) 없습니다.`);
  }
  return { source: { kind: 'output', scene, name: ref.name }, view: { scene: ref.scene, name: ref.name } };
}

type ImageViewSheetInput = Extract<ImageViewInput, { mode: 'sheet' }>;

async function sheetRun(input: ImageViewSheetInput, deps: AgentReadDeps, port: AgentImageViewPort, signal?: AbortSignal): Promise<AgentToolResult> {
  const session = sessionOf(deps);
  const map = sceneMapOf(session, input.type);
  const found = input.scenes.filter((n) => map.has(n)).map((n) => map.get(n) as AgentSceneView);
  const notFoundScenes = input.scenes.filter((n) => !map.has(n));
  const reference = input.reference ? referenceOf(deps, session, input.type, input.reference) : undefined;
  let entries: PickedImage[] = [];
  let notFound: string[] = [];
  for (const scene of found) {
    const r = pickedOf(deps, session, scene, input);
    entries = entries.concat(r.picked);
    notFound = notFound.concat(r.notFound);
  }
  const total = entries.length;
  const plan = planSheets(total, input.offset, input.cells, !!reference);
  const multi = found.length > 1;
  const aspect = commonAspectOf(found);
  const now = () => port.now?.() ?? Date.now();
  const started = now();
  let pos = input.offset;
  let dataChars = 0;
  let images: string[] = [];
  let sheets: Record<string, unknown>[] = [];
  let stopReason: string | undefined;
  for (let i = 0; i < plan.sizes.length; i++) {
    if (signal?.aborted) return toolError('호출이 취소됐습니다. (Cancelled.)');
    if (i > 0 && now() - started > IMAGE_VIEW_TIME_BUDGET_MS) {
      stopReason = 'time';
      break;
    }
    const slice = entries.slice(pos, pos + plan.sizes[i]);
    const first = pos - input.offset + 1;
    const head: AgentSheetDrawCell[] = reference
      ? [{ source: { kind: 'reference', ref: reference.source }, tag: 'REF', favorite: false, bookmark: false }]
      : [];
    const cells: AgentSheetDrawCell[] = head.concat(
      slice.map((e, k): AgentSheetDrawCell => ({
        source: { kind: 'output' as const, scene: e.scene, name: e.name },
        tag: String(first + k),
        favorite: e.favorite,
        bookmark: e.bookmark,
        ...(multi ? { sceneLabel: e.scene.name } : {}),
      })),
    );
    const layout = sheetGrid(cells.length, aspect, IMAGE_SHEET, multi);
    let drawn: { data: string; unreadable: readonly number[] };
    try {
      drawn = await port.renderSheet(session, layout, cells, signal);
    } catch (e: any) {
      if (i === 0) return toolError(`시트를 만들지 못했습니다: ${e?.message || String(e)}`);
      stopReason = 'error';
      break;
    }
    if (dataChars + drawn.data.length > IMAGE_VIEW_DATA_MAX_CHARS) {
      stopReason = 'size';
      break;
    }
    dataChars += drawn.data.length;
    images = images.concat([drawn.data]);
    const skip = reference ? 1 : 0;
    sheets = sheets.concat([
      {
        sheet: i + 1,
        width: layout.width,
        height: layout.height,
        cols: layout.cols,
        rows: layout.rows,
        ...(reference ? { firstCell: 'REF' } : {}),
        cells: slice.map((e, k) => ({
          n: first + k,
          name: e.name,
          ...(multi ? { scene: e.scene.name } : {}),
          ...flags(e),
          ...(drawn.unreadable.includes(k + skip) ? { unreadable: true } : {}),
        })),
        ...(reference && drawn.unreadable.includes(0) ? { referenceUnreadable: true } : {}),
      },
    ]);
    pos += slice.length;
  }
  const shown = pos - input.offset;
  const plannedEnd = input.offset + plan.shown;
  const notIncluded = entries.slice(pos, plannedEnd).map((e) => (multi ? { scene: e.scene.name, name: e.name } : e.name));
  const nextOffset = pos < total ? pos : null;
  const summary: Record<string, unknown> = {
    project: session.name,
    type: input.type,
    mode: 'sheet',
    scenes: found.map((s) => s.name),
    ...(input.names ? {} : { pick: input.pick }),
    total,
    offset: input.offset,
    shown,
    remaining: Math.max(0, total - pos),
    nextOffset,
    ...(reference ? { reference: reference.view } : {}),
    sheets,
    ...(notFoundScenes.length > 0 ? { notFoundScenes } : {}),
    ...(notFound.length > 0 ? { notFound } : {}),
    ...(notIncluded.length > 0 ? { notIncluded } : {}),
    ...(stopReason ? { stopped: stopReason } : {}),
    note: nextOffset !== null ? `${CELL_NUMBER_NOTE} More images: call again with offset ${nextOffset}.` : CELL_NUMBER_NOTE,
  };
  return imageResult(summary, images);
}

type ImageViewNamedInput = Extract<ImageViewInput, { mode: 'single' | 'info' }>;

async function namedRun(input: ImageViewNamedInput, deps: AgentReadDeps, port: AgentImageViewPort, signal?: AbortSignal): Promise<AgentToolResult> {
  const session = sessionOf(deps);
  const scene = sceneMapOf(session, input.type).get(input.scenes[0]);
  if (!scene) throw new InputError(`씬 「${input.scenes[0]}」 이(가) 없습니다(type ${input.type}).`);
  const { picked, notFound } = pickedOf(deps, session, scene, { names: input.names, pick: 'recent', count: undefined });
  const now = () => port.now?.() ?? Date.now();
  const started = now();
  const head = { project: session.name, type: input.type, mode: input.mode, scene: scene.name };
  let items: Record<string, unknown>[] = [];
  let images: string[] = [];
  let dataChars = 0;
  let done = 0;
  let stopReason: string | undefined;
  for (const p of picked) {
    if (signal?.aborted) return toolError('호출이 취소됐습니다. (Cancelled.)');
    if (done > 0 && now() - started > IMAGE_VIEW_TIME_BUDGET_MS) {
      stopReason = 'time';
      break;
    }
    if (input.mode === 'single') {
      let r: { data: string; width: number; height: number } | undefined;
      try {
        r = await port.renderSingle(session, { kind: 'output', scene, name: p.name }, input.size, signal);
      } catch {
        r = undefined;
      }
      if (r && dataChars + r.data.length > IMAGE_VIEW_DATA_MAX_CHARS) {
        stopReason = 'size';
        break;
      }
      if (r) {
        dataChars += r.data.length;
        images = images.concat([r.data]);
        items = items.concat([{ n: images.length, name: p.name, width: r.width, height: r.height, ...flags(p) }]);
      } else {
        items = items.concat([{ name: p.name, ...flags(p), unreadable: true }]);
      }
    } else {
      let r: { meta?: unknown; model?: string } | undefined;
      try {
        r = await port.readInfo(session, scene, p.name);
      } catch {
        r = undefined;
      }
      const item = r ? { name: p.name, ...flags(p), info: imageInfoView(r.meta, r.model) } : { name: p.name, ...flags(p), unreadable: true };
      const next = items.concat([item]);
      if (utf8ByteLength(JSON.stringify({ ...head, items: next })) > AGENT_RESULT_MAX_BYTES - 2_000) {
        if (items.length === 0) return toolError('이 이미지의 생성 정보가 너무 커서 보내지 않았습니다. (Info too large.)');
        stopReason = 'size';
        break;
      }
      items = next;
    }
    done += 1;
  }
  const notIncluded = picked.slice(done).map((p) => p.name);
  const summary: Record<string, unknown> = {
    ...head,
    ...(input.mode === 'single' ? { size: input.size } : {}),
    items,
    ...(notFound.length > 0 ? { notFound } : {}),
    ...(notIncluded.length > 0 ? { notIncluded } : {}),
    ...(stopReason ? { stopped: stopReason } : {}),
    ...(input.mode === 'info' ? { note: 'info: null means the file has no generation settings.' } : {}),
  };
  if (input.mode === 'info') return okResult(summary).result;
  return imageResult(summary, images);
}

// ── 6. image_view 의 mode source(변형 씬의 원본 + 마스크·Focused 겹침) ──

const SOURCE_TYPE_ONLY = 'mode source 는 변형 씬만 봅니다 — type 을 생략하거나 inpaint 로 주세요.';
/** 마스크를 쓰는 작업 종류(인페인트·미러 — 미러의 원본은 좌우 합성 캔버스, 마스크는 같은 크기). I2I·이미지 수정 등은 원본만 */
export const SOURCE_MASK_WORKFLOWS: readonly string[] = [INPAINT_COMBO_WORKFLOW, MIRROR_WORKFLOW];
export const SOURCE_LEGEND =
  '그림 안 표시: 반투명 파랑 = 마스크의 칠한 곳(사람 편집기와 같은 색), 빨간 실선 = Focused 상자, 빨간 점선 = 그 안의 다시 그릴 곳. 좌표·크기는 원본 픽셀.';
export const SOURCE_NO_PRESET = '사전 세팅이 없는 변형 씬입니다.';
export const SOURCE_NO_IMAGE = '원본 이미지가 없습니다(이 작업 종류의 사전 세팅에 원본 이미지가 비어 있음).';
export const SOURCE_UNREADABLE = '원본 이미지 파일을 읽지 못했습니다.';
const SOURCE_MASK_MISMATCH = '마스크 크기가 원본과 달라 겹치지 않았습니다.';
const SOURCE_STOPPED: Record<'time' | 'size', string> = {
  time: '시간 여유를 넘겨 그리지 않았습니다 — 이 씬만 다시 부르세요.',
  size: '한 호출의 그림 데이터 상한에 닿아 싣지 않았습니다 — 이 씬만 다시 부르세요.',
};

type PresetBag = Record<string, unknown>;
const presetBagOf = (scene: AgentSceneView): PresetBag | undefined => (scene.preset ? (scene.preset as unknown as PresetBag) : undefined);

function workflowLabelOf(deps: AgentReadDeps, type: string): string {
  const title = safely(() => deps.workflowDef(type)?.title);
  return title && title !== type ? `${title}(${type})` : type || '알 수 없음';
}

type SourcePlan =
  | { ok: true; scene: AgentSceneView; workflow: string; request: AgentSourceViewRequest; maskApplies: boolean; focus?: Record<string, unknown> }
  | { ok: false; reason: string };

/** 변형 씬 하나의 대상 판정 — 원본이 있는가, 마스크를 쓰는 종류인가, Focused 칸이 있는가(읽기만) */
export function sourcePlanOf(deps: AgentReadDeps, session: AgentSessionView, name: string): SourcePlan {
  const scene = session.inpaints.get(name);
  if (!scene) {
    return {
      ok: false,
      reason: session.scenes.has(name)
        ? '변형 씬 목록에 없습니다(같은 이름의 생성 씬은 있음 — mode source 는 변형 씬만 봅니다).'
        : '이 프로젝트의 변형 씬에 없습니다. scene_list(type: inpaint)로 이름을 확인하세요.',
    };
  }
  const preset = presetBagOf(scene);
  if (!preset) return { ok: false, reason: SOURCE_NO_PRESET };
  const wt = scene.workflowType ?? '';
  const imagePath = typeof preset.image === 'string' ? preset.image : '';
  if (!imagePath) return { ok: false, reason: SOURCE_NO_IMAGE };
  const maskApplies = SOURCE_MASK_WORKFLOWS.includes(wt);
  const maskPath = maskApplies && typeof preset.mask === 'string' && preset.mask ? preset.mask : undefined;
  let focus: Record<string, unknown> | undefined;
  let draw: AgentSourceViewRequest['focus'];
  if (presetSupportsFocus(preset)) {
    const rect = presetFocusRect(preset);
    const enabled = preset.focusEnabled === true;
    const context = normalizeFocusContext(preset.focusContext);
    const redraw = rect ? sourceRedrawRect(rect, context) : undefined;
    // image_attach 결과의 focus 와 같은 모양(rect = 화면의 Focused 사각형, redraw = 다시 그릴 곳, context = 맥락 여백 px)
    focus = { enabled, rect: rect ?? null, ...(rect && redraw ? { redraw, context } : {}) };
    if (enabled && rect && redraw) draw = { rect, redraw };
  }
  return {
    ok: true,
    scene,
    workflow: workflowLabelOf(deps, wt),
    request: { imagePath, ...(maskPath ? { maskPath } : {}), ...(draw ? { focus: draw } : {}) },
    maskApplies,
    ...(focus ? { focus } : {}),
  };
}

/** 요약의 mask 칸 — applies: false = 이 작업 종류에는 마스크가 없음 */
function sourceMaskView(maskApplies: boolean, requested: boolean, r: AgentSourceMaskResult | undefined): Record<string, unknown> {
  if (!maskApplies) return { applies: false };
  if (!requested) return { present: false };
  if (!r || r.state === 'unreadable') return { present: true, unreadable: true };
  if (r.state === 'size_mismatch') return { present: true, overlaid: false, width: r.width, height: r.height, note: SOURCE_MASK_MISMATCH };
  return { present: true, box: r.box, ratio: r.ratio };
}

type ImageViewSourceInput = Extract<ImageViewInput, { mode: 'source' }>;

async function sourceRun(input: ImageViewSourceInput, deps: AgentReadDeps, port: AgentImageViewPort, signal?: AbortSignal): Promise<AgentToolResult> {
  const session = sessionOf(deps);
  const now = () => port.now?.() ?? Date.now();
  const started = now();
  let items: Record<string, unknown>[] = [];
  let images: string[] = [];
  let notIncluded: { scene: string; reason: string }[] = [];
  let dataChars = 0;
  let tried = 0;
  let stopReason: 'time' | 'size' | undefined;
  for (const name of input.scenes) {
    if (signal?.aborted) return toolError('호출이 취소됐습니다. (Cancelled.)');
    if (stopReason) {
      notIncluded = notIncluded.concat([{ scene: name, reason: SOURCE_STOPPED[stopReason] }]);
      continue;
    }
    const plan = sourcePlanOf(deps, session, name);
    if (!plan.ok) {
      notIncluded = notIncluded.concat([{ scene: name, reason: plan.reason }]);
      continue;
    }
    if (tried > 0 && now() - started > IMAGE_VIEW_TIME_BUDGET_MS) {
      stopReason = 'time';
      notIncluded = notIncluded.concat([{ scene: name, reason: SOURCE_STOPPED.time }]);
      continue;
    }
    tried += 1;
    let r: AgentSourceViewRender | undefined;
    try {
      r = await port.renderSource(session, plan.request, input.size, signal);
    } catch {
      r = undefined;
    }
    if (!r) {
      notIncluded = notIncluded.concat([{ scene: name, reason: SOURCE_UNREADABLE }]);
      continue;
    }
    if (dataChars + r.data.length > IMAGE_VIEW_DATA_MAX_CHARS) {
      stopReason = 'size';
      notIncluded = notIncluded.concat([{ scene: name, reason: SOURCE_STOPPED.size }]);
      continue;
    }
    dataChars += r.data.length;
    images = images.concat([r.data]);
    items = items.concat([
      {
        n: images.length,
        scene: name,
        workflow: plan.workflow,
        width: r.source.width,
        height: r.source.height,
        mask: sourceMaskView(plan.maskApplies, !!plan.request.maskPath, r.mask),
        ...(plan.focus ? { focus: plan.focus } : {}),
      },
    ]);
  }
  if (items.length === 0) {
    const reasons = notIncluded.map((x) => `${x.scene}: ${x.reason}`).join(' / ');
    return toolError(`보여 줄 수 있는 변형 씬이 없습니다. ${reasons}`);
  }
  const summary: Record<string, unknown> = {
    project: session.name,
    type: 'inpaint',
    mode: 'source',
    size: input.size,
    items,
    ...(notIncluded.length > 0 ? { notIncluded } : {}),
    ...(stopReason ? { stopped: stopReason } : {}),
    legend: SOURCE_LEGEND,
  };
  return imageResult(summary, images);
}

async function imageViewRun(input: ImageViewInput, deps: AgentReadDeps, signal?: AbortSignal): Promise<AgentToolResult> {
  sessionOf(deps);
  const port = deps.imageView;
  if (!port) return toolError(IMAGE_PORT_MISSING);
  if (input.mode === 'source') return sourceRun(input, deps, port, signal);
  return input.mode === 'sheet' ? sheetRun(input, deps, port, signal) : namedRun(input, deps, port, signal);
}

export const IMAGE_VIEW_DESCRIPTION =
  '열린 프로젝트의 생성 이미지를 봅니다. mode sheet(기본): 번호 붙은 칸에 여러 장을 모은 시트, 한 호출 시트 4장까지(더 있으면 nextOffset 을 offset 으로). pick recent·favorites·non_favorites 또는 names(씬 하나), 씬마다 count 장(기본 12)이나 all, per_sheet 6·12·24(시트당 최대 칸 — 적을수록 선명, 넘치면 고르게 나눔), reference = 시트마다 첫 칸 REF 의 기준 이미지: {scene, name}(생성 이미지)·{character_preset}·{attached: reference|vibe, index}(공용 설정에 붙은 캐릭터 레퍼런스·바이브). 사용자가 기준을 안 줬으면 붙은 것을 쓰거나 생성 이미지에서 직접 고르세요(보통 default 씬). 씬이 여럿이면 칸마다 씬 이름. single: names(8장까지) 한 장씩 size px. info: 그림 없이 생성 설정만. 시트로 먼저 보고, single 은 사용자가 자세히 보라고 했거나 시트로 부족할 때만(작은 칸은 손·눈 등 세부가 안 보임). 칸 번호는 그 호출에서만 통하니 파일 이름으로 가리키세요.';

/** mode 속성 설명(도구 설명 600자가 차서 새 모드는 여기에 — 100자 이하) */
export const IMAGE_VIEW_SOURCE_NOTE =
  'source: 변형 씬(scenes 8개까지) 원본에 마스크(파랑)·Focused(실선 상자, 점선 다시 그릴 곳)를 겹친 그림, 마스크 범위·비율. size 는 single 대로';

const NAME_LIST = { type: 'array', minItems: 1, items: { type: 'string', minLength: 1, maxLength: IMAGE_NAME_MAX_LENGTH } };

export const IMAGE_VIEW_DEF: ActionDef<ImageViewInput, AgentToolResult, AgentReadDeps> = {
  name: 'image_view',
  title: '이미지 보기',
  description: IMAGE_VIEW_DESCRIPTION,
  kind: 'read',
  inputSchema: {
    type: 'object',
    properties: {
      scenes: { type: 'array', minItems: 1, maxItems: IMAGE_VIEW_SCENES_MAX, items: { type: 'string', minLength: 1, maxLength: SCENE_NAME_MAX_LENGTH } },
      type: { type: 'string', enum: ['scene', 'inpaint'] },
      mode: { type: 'string', enum: [...IMAGE_VIEW_MODES], description: IMAGE_VIEW_SOURCE_NOTE },
      pick: { type: 'string', enum: [...IMAGE_PICKS] },
      names: { ...NAME_LIST, maxItems: IMAGE_VIEW_NAMES_MAX },
      count: { type: 'integer', minimum: 1, maximum: IMAGE_VIEW_COUNT_MAX },
      all: { type: 'boolean' },
      per_sheet: { type: 'integer', enum: [...IMAGE_SHEET.cellChoices] },
      offset: { type: 'integer', minimum: 0 },
      size: { type: 'integer', enum: [...IMAGE_SINGLE.sizes] },
      reference: {
        type: 'object',
        properties: {
          scene: { type: 'string', minLength: 1, maxLength: SCENE_NAME_MAX_LENGTH },
          name: { type: 'string', minLength: 1, maxLength: IMAGE_NAME_MAX_LENGTH },
          character_preset: { type: 'string', minLength: 1, maxLength: SCENE_NAME_MAX_LENGTH },
          attached: { type: 'string', enum: [...IMAGE_VIEW_ATTACHED_KINDS] },
          index: { type: 'integer', minimum: 0 },
        },
        additionalProperties: false,
      },
    },
    required: ['scenes'],
    additionalProperties: false,
  },
  parse: parseImageView,
  humanConfirm: false,
  recovery: 'none-needed',
  available: () => true,
  describe: () => '이미지 보기 읽기',
  run: (input, ctx) => imageViewRun(input, ctx.deps, ctx.signal),
};
