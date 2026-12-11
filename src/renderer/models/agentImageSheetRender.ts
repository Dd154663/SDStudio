// AI 에이전트 묶음 5 파트 1 — image_view 의 그리기(시트·한 장). 캔버스 만들기와 이미지 읽기를 주입받는다(jest 는 가짜 캔버스로 배치를 본다).
//
// · 배치(칸 자리)는 순수 계산 agent/agentImageView.sheetGrid 의 결과를 그대로 쓴다. 여기서는 그리기만.
// · 이미지는 한 장씩 읽어 그리고 바로 놓는다(deps.releaseImage) — 전부 메모리에 올리지 않는다. 못 읽은 칸은 회색으로 두고 계속한다.
// · 칸 위 표시: 왼쪽 위 번호(또는 REF), 오른쪽 위 FAV(즐겨찾기)·BM(이미지 북마크). 씬이 둘 이상인 호출이면 칸마다 그림 아래 띠에 씬 이름
//   (말줄임 — 띠는 그림 밖 layout.labelH 자리라 그림을 가리지 않는다).
// · 색은 테마와 무관한 고정색(모델이 읽는 그림 — 화면에 보이지 않음). 파일을 쓰지 않는다(결과는 base64 글자).
// 캡처(captureSheetRender.ts)의 그리기 방식(주입·fitDrawRect·fitText·toDataURL)을 따른다.
import { fitDrawRect } from './captureSheetRender';
import { fitText } from './presetExportDecoration';
import type {
  AgentCellRect,
  AgentImageSource,
  AgentSheetDrawCell,
  AgentSheetLayout,
  AgentSourceMaskResult,
  AgentSourceViewRender,
  AgentSourceViewRequest,
} from './agent/agentImageView';
import { IMAGE_SHEET, IMAGE_SINGLE, maskCoverage, maskPixelPainted, sheetFontPx, sheetTextPad } from './agent/agentImageView';

export { sheetFontPx };

/** 캔버스에 그릴 수 있는 읽은 이미지(ImageBitmap·HTMLImageElement 등) — 크기만 알면 된다 */
export interface AgentImageDrawable {
  width: number;
  height: number;
}

export interface AgentImageCanvas {
  width: number;
  height: number;
  getContext(kind: '2d'): CanvasRenderingContext2D | null;
  toDataURL(type?: string, quality?: number): string;
}

export interface AgentImageRenderDeps {
  createCanvas: (width: number, height: number) => AgentImageCanvas;
  /** fitWidth = 그 칸의 너비(시트 — 읽으면서 줄일 수 있으면 줄임), 한 장 보기는 undefined(원본 크기로 읽음) */
  loadImage: (source: AgentImageSource, fitWidth?: number) => Promise<AgentImageDrawable | null | undefined>;
  releaseImage?: (image: AgentImageDrawable) => void;
  isCancelled?: () => boolean;
  /** 글자 글꼴(CSS font-family) — 없으면 sans-serif */
  fontFamily?: string;
}

/** 시트 안 고정색 */
export const AGENT_SHEET_COLORS = {
  background: '#202020',
  empty: '#555555',
  tagBack: '#000000',
  tagText: '#ffffff',
  refBack: '#c62828',
  favBack: '#f5b301',
  favText: '#000000',
  markBack: '#1e66d0',
  markText: '#ffffff',
  sceneBack: '#000000',
  sceneText: '#ffffff',
} as const;

const fontOf = (px: number, family: string) => `700 ${px}px ${family}`;

/** 긴 변이 longSide 이하가 되게 줄인 크기(원본이 더 작으면 그대로 — 키우지 않음) */
export function singleImageSize(width: number, height: number, longSide: number): { width: number; height: number } {
  const w = Math.max(1, Math.round(width));
  const h = Math.max(1, Math.round(height));
  const scale = Math.min(1, longSide / Math.max(w, h));
  return { width: Math.max(1, Math.round(w * scale)), height: Math.max(1, Math.round(h * scale)) };
}

/** 캔버스 → 접두사 없는 JPEG base64. 인코딩이 조용히 실패하면 오류 */
export function encodeJpeg(canvas: AgentImageCanvas, quality: number): string {
  const url = canvas.toDataURL('image/jpeg', quality);
  const comma = url.indexOf(',');
  const base64 = comma >= 0 ? url.slice(comma + 1) : '';
  if (!url.startsWith('data:image/jpeg') || !base64) throw new Error('JPEG 를 만들 수 없습니다');
  return base64;
}

function badge(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  px: number,
  back: string,
  color: string,
  alignRight: boolean,
): number {
  const pad = sheetTextPad(px);
  const w = Math.ceil(ctx.measureText(text).width) + pad * 2;
  const h = px + pad * 2;
  const left = alignRight ? x - w : x;
  ctx.fillStyle = back;
  ctx.fillRect(left, y, w, h);
  ctx.fillStyle = color;
  ctx.fillText(text, left + pad, y + h / 2);
  return w;
}

/** 시트 한 장을 그린다. unreadable = 읽지 못해 회색으로 둔 칸의 순번(0부터). 취소되면 오류 */
export async function renderAgentImageSheet(
  layout: AgentSheetLayout,
  cells: readonly AgentSheetDrawCell[],
  deps: AgentImageRenderDeps,
): Promise<{ data: string; unreadable: number[] }> {
  const canvas = deps.createCanvas(layout.width, layout.height);
  try {
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('캔버스를 만들 수 없습니다');
    ctx.fillStyle = AGENT_SHEET_COLORS.background;
    ctx.fillRect(0, 0, layout.width, layout.height);
    ctx.imageSmoothingEnabled = true;
    try {
      (ctx as any).imageSmoothingQuality = 'high';
    } catch {
      /* 지원하지 않는 환경은 기본 품질 */
    }
    const unreadable: number[] = [];
    for (let i = 0; i < cells.length; i++) {
      if (deps.isCancelled?.()) throw new Error('취소됨');
      const rect = layout.cells[i];
      if (!rect) break;
      let image: AgentImageDrawable | null | undefined;
      try {
        image = await deps.loadImage(cells[i].source, rect.w);
      } catch {
        image = undefined;
      }
      if (image && image.width > 0 && image.height > 0) {
        const r = fitDrawRect(image.width, image.height, rect, 'contain');
        ctx.drawImage(image as unknown as CanvasImageSource, r.sx, r.sy, r.sw, r.sh, r.dx, r.dy, r.dw, r.dh);
      } else {
        ctx.fillStyle = AGENT_SHEET_COLORS.empty;
        ctx.fillRect(rect.x, rect.y, rect.w, rect.h);
        unreadable.push(i);
      }
      if (image) deps.releaseImage?.(image);
    }
    // 표시는 그림을 다 그린 뒤에(칸 경계를 넘는 그림이 표시를 덮지 않게)
    const family = deps.fontFamily || 'sans-serif';
    const px = sheetFontPx(layout.cellW);
    ctx.font = fontOf(px, family);
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    for (let i = 0; i < cells.length; i++) {
      const rect = layout.cells[i];
      if (!rect) break;
      const c = cells[i];
      const isRef = c.tag === 'REF';
      badge(ctx, c.tag, rect.x, rect.y, px, isRef ? AGENT_SHEET_COLORS.refBack : AGENT_SHEET_COLORS.tagBack, AGENT_SHEET_COLORS.tagText, false);
      let right = rect.x + rect.w;
      if (c.bookmark) right -= badge(ctx, 'BM', right, rect.y, px, AGENT_SHEET_COLORS.markBack, AGENT_SHEET_COLORS.markText, true) + 2;
      if (c.favorite) badge(ctx, 'FAV', right, rect.y, px, AGENT_SHEET_COLORS.favBack, AGENT_SHEET_COLORS.favText, true);
      if (c.sceneLabel && layout.labelH > 0) {
        // 그림 아래 띠(그림 밖) — 기준 이미지 칸(REF)은 씬 이름이 없어 띠를 비워 둔다
        const pad = sheetTextPad(px);
        const top = rect.y + rect.h;
        ctx.fillStyle = AGENT_SHEET_COLORS.sceneBack;
        ctx.fillRect(rect.x, top, rect.w, layout.labelH);
        ctx.fillStyle = AGENT_SHEET_COLORS.sceneText;
        ctx.fillText(fitText(ctx, c.sceneLabel, Math.max(1, rect.w - pad * 2)), rect.x + pad, top + layout.labelH / 2);
      }
    }
    return { data: encodeJpeg(canvas, IMAGE_SHEET.jpegQuality), unreadable };
  } finally {
    // 캔버스 메모리를 바로 돌려준다
    canvas.width = 0;
    canvas.height = 0;
  }
}

/** 한 장을 긴 변 longSide 이하로 그린다. 못 읽으면 undefined */
export async function renderAgentSingleImage(
  source: AgentImageSource,
  longSide: number,
  deps: AgentImageRenderDeps,
): Promise<{ data: string; width: number; height: number } | undefined> {
  let image: AgentImageDrawable | null | undefined;
  try {
    image = await deps.loadImage(source);
  } catch {
    image = undefined;
  }
  if (!image || !(image.width > 0 && image.height > 0)) {
    if (image) deps.releaseImage?.(image);
    return undefined;
  }
  const size = singleImageSize(image.width, image.height, longSide);
  const canvas = deps.createCanvas(size.width, size.height);
  try {
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('캔버스를 만들 수 없습니다');
    // 투명한 곳은 JPEG 에서 검게 되므로 시트와 같은 바탕을 먼저 깐다
    ctx.fillStyle = AGENT_SHEET_COLORS.background;
    ctx.fillRect(0, 0, size.width, size.height);
    ctx.imageSmoothingEnabled = true;
    try {
      (ctx as any).imageSmoothingQuality = 'high';
    } catch {
      /* 기본 품질 */
    }
    ctx.drawImage(image as unknown as CanvasImageSource, 0, 0, image.width, image.height, 0, 0, size.width, size.height);
    return { data: encodeJpeg(canvas, IMAGE_SINGLE.jpegQuality), width: size.width, height: size.height };
  } finally {
    deps.releaseImage?.(image);
    canvas.width = 0;
    canvas.height = 0;
  }
}

// ── 원본 보기(image_view 의 mode source — 변형 씬의 원본 + 마스크·Focused 겹침) ──

/**
 * 원본 보기의 겹침 표시 — 사람 인페인트 편집기가 보여 주는 값과 같게(편집기 코드는 그대로 두고 값만 여기 한 곳에).
 * · 마스크: BrushTool 이 칠한 곳을 brushColor rgba(0, 0, 255, 1)(불러온 마스크도 (0,0,255,255) 픽셀)로 그린 캔버스를
 *   App.css 의 .canvas { opacity: 0.5 } 로 원본 위에 겹친다 → 파랑 불투명 층을 50% 로.
 * · Focused: FocusAreaOverlay 의 바깥 상자 border-red-500(실선), 다시 그릴 곳 border-red-300 border-dashed(점선) — tailwind 기본 팔레트 값.
 */
export const AGENT_SOURCE_OVERLAY = {
  maskRgb: [0, 0, 255] as readonly [number, number, number],
  maskAlpha: 0.5,
  focusOuter: '#ef4444',
  focusInner: '#fca5a5',
} as const;

/** 줄인 그림에서도 보이는 선 굵기(출력 긴 변 기준 — 512px 에서 2px) */
export function sourceLineWidth(width: number, height: number): number {
  return Math.max(2, Math.round(Math.max(width, height) / 256));
}

export interface AgentSourceRenderDeps {
  createCanvas: (width: number, height: number) => AgentImageCanvas;
  /** 첨부 파일(vibes 폴더의 이름) 하나를 원본 크기로 읽는다. 못 읽으면 undefined */
  loadFile: (path: string) => Promise<AgentImageDrawable | null | undefined>;
  releaseImage?: (image: AgentImageDrawable) => void;
  isCancelled?: () => boolean;
}

const fine = (img: AgentImageDrawable | null | undefined): img is AgentImageDrawable => !!img && img.width > 0 && img.height > 0;

async function loadQuietly(deps: AgentSourceRenderDeps, path: string): Promise<AgentImageDrawable | undefined> {
  try {
    const img = await deps.loadFile(path);
    if (fine(img)) return img;
    if (img) deps.releaseImage?.(img);
    return undefined;
  } catch {
    return undefined;
  }
}

/**
 * 마스크를 원본 크기의 캔버스에 그려 칠한 곳의 범위를 재고, 칠한 곳은 편집기 색 불투명 파랑·나머지는 투명으로 바꾼 캔버스를 돌려준다.
 * 캔버스를 만들지 못하면 undefined(마스크는 「읽지 못함」).
 */
function maskLayer(
  deps: AgentSourceRenderDeps,
  mask: AgentImageDrawable,
): { canvas: AgentImageCanvas; box: AgentCellRect | null; ratio: number } | undefined {
  const canvas = deps.createCanvas(mask.width, mask.height);
  const free = () => {
    canvas.width = 0;
    canvas.height = 0;
  };
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    free();
    return undefined;
  }
  try {
    return paintMaskLayer(canvas, ctx, mask);
  } catch (e) {
    free();
    throw e;
  }
}

function paintMaskLayer(
  canvas: AgentImageCanvas,
  ctx: CanvasRenderingContext2D,
  mask: AgentImageDrawable,
): { canvas: AgentImageCanvas; box: AgentCellRect | null; ratio: number } {
  ctx.clearRect(0, 0, mask.width, mask.height);
  ctx.drawImage(mask as unknown as CanvasImageSource, 0, 0);
  const pixels = ctx.getImageData(0, 0, mask.width, mask.height);
  const data = pixels.data;
  const { box, ratio } = maskCoverage(data, mask.width, mask.height);
  const [r, g, b] = AGENT_SOURCE_OVERLAY.maskRgb;
  for (let i = 0; i < data.length; i += 4) {
    const painted = maskPixelPainted(data, i);
    data[i] = painted ? r : 0;
    data[i + 1] = painted ? g : 0;
    data[i + 2] = painted ? b : 0;
    data[i + 3] = painted ? 255 : 0;
  }
  ctx.putImageData(pixels, 0, 0);
  return { canvas, box, ratio };
}

function strokeBox(ctx: CanvasRenderingContext2D, rect: AgentCellRect, scale: number, line: number, color: string, dash: number[]): void {
  ctx.strokeStyle = color;
  ctx.lineWidth = line;
  ctx.setLineDash(dash);
  // 선이 사각형 안쪽에 오게 반 굵기만큼 들여 그린다
  const x = rect.x * scale + line / 2;
  const y = rect.y * scale + line / 2;
  ctx.strokeRect(x, y, Math.max(1, rect.w * scale - line), Math.max(1, rect.h * scale - line));
}

/**
 * 원본 한 장을 긴 변 longSide 이하로 그리고(single 과 같은 크기·품질), 마스크의 칠한 곳을 편집기와 같은 반투명 파랑으로,
 * Focused 바깥 상자를 실선·다시 그릴 곳을 점선으로 겹친다. 마스크 크기가 원본과 다르면 겹치지 않고 size_mismatch.
 * 원본을 못 읽으면 undefined. 취소되면 오류. 파일을 쓰지 않는다(결과는 base64 글자).
 */
export async function renderAgentSourceView(
  request: AgentSourceViewRequest,
  longSide: number,
  deps: AgentSourceRenderDeps,
): Promise<AgentSourceViewRender | undefined> {
  const image = await loadQuietly(deps, request.imagePath);
  if (!image) return undefined;
  const source = { width: image.width, height: image.height };
  const size = singleImageSize(image.width, image.height, longSide);
  const canvas = deps.createCanvas(size.width, size.height);
  let layer: AgentImageCanvas | undefined;
  try {
    if (deps.isCancelled?.()) throw new Error('취소됨');
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('캔버스를 만들 수 없습니다');
    ctx.fillStyle = AGENT_SHEET_COLORS.background;
    ctx.fillRect(0, 0, size.width, size.height);
    ctx.imageSmoothingEnabled = true;
    try {
      (ctx as any).imageSmoothingQuality = 'high';
    } catch {
      /* 기본 품질 */
    }
    ctx.drawImage(image as unknown as CanvasImageSource, 0, 0, image.width, image.height, 0, 0, size.width, size.height);
    let mask: AgentSourceMaskResult | undefined;
    if (request.maskPath) {
      const m = await loadQuietly(deps, request.maskPath);
      if (!m) {
        mask = { state: 'unreadable' };
      } else {
        try {
          if (m.width !== image.width || m.height !== image.height) {
            mask = { state: 'size_mismatch', width: m.width, height: m.height };
          } else {
            let made: ReturnType<typeof maskLayer>;
            try {
              made = maskLayer(deps, m);
            } catch {
              // 픽셀을 읽지 못함(캔버스 제한 등) — 원본 그림은 그대로 내고 마스크만 「읽지 못함」
              made = undefined;
            }
            if (!made) {
              mask = { state: 'unreadable' };
            } else {
              layer = made.canvas;
              ctx.save();
              ctx.globalAlpha = AGENT_SOURCE_OVERLAY.maskAlpha;
              ctx.drawImage(layer as unknown as CanvasImageSource, 0, 0, m.width, m.height, 0, 0, size.width, size.height);
              ctx.restore();
              mask = { state: 'overlaid', box: made.box, ratio: made.ratio };
            }
          }
        } finally {
          deps.releaseImage?.(m);
        }
      }
    }
    if (request.focus) {
      const scale = size.width / image.width;
      const line = sourceLineWidth(size.width, size.height);
      ctx.save();
      strokeBox(ctx, request.focus.rect, scale, line, AGENT_SOURCE_OVERLAY.focusOuter, []);
      strokeBox(ctx, request.focus.redraw, scale, line, AGENT_SOURCE_OVERLAY.focusInner, [line * 3, line * 2]);
      ctx.restore();
    }
    return {
      data: encodeJpeg(canvas, IMAGE_SINGLE.jpegQuality),
      width: size.width,
      height: size.height,
      source,
      ...(mask ? { mask } : {}),
    };
  } finally {
    deps.releaseImage?.(image);
    canvas.width = 0;
    canvas.height = 0;
    if (layer) {
      layer.width = 0;
      layer.height = 0;
    }
  }
}
