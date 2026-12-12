// 마스크 사각형(비율 → 원본 픽셀) — 순수 TypeScript. image_derive 의 new_variant(workflow inpaint)가 쓰고, 다른 도구가 같은 모양의
// 마스크를 받을 때도 이 함수를 그대로 쓴다. 그리기(검은 바탕 + 흰 사각형 PNG)는 폴더 밖 models/maskRectImage.ts.
//
// · 입력 = 이미지 너비·높이에 대한 0~1 비율, 왼쪽 위 기준 { x, y, w, h }, 1~8개.
// · 이미지 밖으로 나간 부분은 잘라 낸다. 잘라 낸 뒤 넓이가 0 이면(완전히 밖) 거부.
// · 칸 맞춤: 사람 편집기의 붓은 8px 칸 단위로 칠한다(BrushTool CHUNK_SIZE) — 같은 칸에 맞춰 바깥쪽으로 넓힌다(오른쪽·아래 끝은 이미지 크기에서 자름).

import { ActionInputError } from './agentActions';
import type { AgentPixelRect } from './agentWriteShared';

/** 한 마스크의 사각형 수 상한 */
export const MASK_RECTS_MAX = 8;
/** 칸 크기(사람 편집기 붓과 같음) */
export const MASK_GRID = 8;

/** 마스크·Focused 영역을 넣은 결과에 붙이는 한 줄 — 넣은 모양을 보는 길(image_view 의 mode source) */
export const MASK_VIEW_HINT = '넣은 마스크·Focused 영역의 모양은 image_view(mode: source, scenes: [변형 씬 이름])로 원본 위에 겹쳐 볼 수 있습니다.';

/** 0~1 비율 사각형 */
export interface AgentRatioRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

const unit = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1;

/** { rects: [{x,y,w,h}] } 읽기 — 모양이 틀리면 ActionInputError. where = 오류 문구의 자리(예: items[0].mask). */
export function parseMaskRects(raw: unknown, where: string): AgentRatioRect[] {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new ActionInputError(`${where} 는 { rects: [...] } 객체여야 합니다.`);
  const obj = raw as Record<string, unknown>;
  const extra = Object.keys(obj).filter((k) => k !== 'rects');
  if (extra.length > 0) throw new ActionInputError(`${where}: 모르는 키 ${extra.join(', ')} — rects 만 받습니다.`);
  const rects = obj.rects;
  if (!Array.isArray(rects) || rects.length === 0 || rects.length > MASK_RECTS_MAX) {
    throw new ActionInputError(`${where}.rects 는 1~${MASK_RECTS_MAX}개의 사각형 배열이어야 합니다.`);
  }
  return rects.map((r, i) => {
    const w = `${where}.rects[${i}]`;
    if (!r || typeof r !== 'object' || Array.isArray(r)) throw new ActionInputError(`${w} 는 { x, y, w, h } 객체여야 합니다.`);
    const o = r as Record<string, unknown>;
    const bad = Object.keys(o).filter((k) => !['x', 'y', 'w', 'h'].includes(k));
    if (bad.length > 0) throw new ActionInputError(`${w}: 모르는 키 ${bad.join(', ')} — x, y, w, h 만 받습니다.`);
    if (!unit(o.x) || !unit(o.y) || !unit(o.w) || !unit(o.h)) {
      throw new ActionInputError(`${w}: x, y, w, h 는 모두 0~1 사이의 수(이미지 너비·높이에 대한 비율)여야 합니다.`);
    }
    if (o.w === 0 || o.h === 0) throw new ActionInputError(`${w}: w, h 는 0 보다 커야 합니다.`);
    return { x: o.x, y: o.y, w: o.w, h: o.h };
  });
}

/** 비율 사각형 하나 → 원본 픽셀(잘라 내고 칸에 맞춰 바깥쪽으로). 이미지 안에 남는 넓이가 없으면 undefined. */
export function ratioRectToPixels(rect: AgentRatioRect, width: number, height: number): AgentPixelRect | undefined {
  if (!(width > 0) || !(height > 0)) return undefined;
  const x0 = Math.max(0, Math.min(width, rect.x * width));
  const y0 = Math.max(0, Math.min(height, rect.y * height));
  const x1 = Math.max(0, Math.min(width, (rect.x + rect.w) * width));
  const y1 = Math.max(0, Math.min(height, (rect.y + rect.h) * height));
  if (x1 <= x0 || y1 <= y0) return undefined;
  const left = Math.floor(x0 / MASK_GRID) * MASK_GRID;
  const top = Math.floor(y0 / MASK_GRID) * MASK_GRID;
  const right = Math.min(width, Math.ceil(x1 / MASK_GRID) * MASK_GRID);
  const bottom = Math.min(height, Math.ceil(y1 / MASK_GRID) * MASK_GRID);
  if (right <= left || bottom <= top) return undefined;
  return { x: left, y: top, w: right - left, h: bottom - top };
}

/** 사각형 전부 → 원본 픽셀. 하나라도 이미지 밖이면 그 번호들을 사유로. */
export function ratioRectsToPixels(
  rects: readonly AgentRatioRect[],
  width: number,
  height: number,
): { ok: true; rects: AgentPixelRect[] } | { ok: false; problems: string[] } {
  const out = rects.map((r) => ratioRectToPixels(r, width, height));
  const problems = out.flatMap((r, i) => (r ? [] : [`rects[${i}]: 이미지 안에 남는 넓이가 없습니다(완전히 밖이거나 너무 작음).`]));
  if (problems.length > 0) return { ok: false, problems };
  return { ok: true, rects: out as AgentPixelRect[] };
}
