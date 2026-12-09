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
import type { AgentImageSource, AgentSheetDrawCell, AgentSheetLayout } from './agent/agentImageView';
import { IMAGE_SHEET, IMAGE_SINGLE, sheetFontPx, sheetTextPad } from './agent/agentImageView';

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
