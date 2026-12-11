// 사각형 마스크 그리기 — 사람 인페인트 편집기가 저장하는 마스크와 같은 형식의 PNG(base64, data URL 머리 없음).
// 형식(BrushTool.maskToBase64·미러 prepareMirrorCanvas 와 같음): 원본 이미지와 같은 크기, 불투명, 칠한 곳 = 흰색(255,255,255,255),
// 나머지 = 검은색(0,0,0,255). 편집기는 검지 않은 픽셀을 칠한 칸으로 읽으므로 그대로 이어서 고칠 수 있다.
// 사각형은 원본 픽셀(agent/agentMaskRects.ratioRectsToPixels 의 결과).

export interface MaskPixelRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** 검은 바탕 + 흰 사각형 PNG base64. 캔버스를 만들지 못하면 던진다. */
export function maskPngFromRects(width: number, height: number, rects: readonly MaskPixelRect[]): string {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('마스크 캔버스를 만들지 못했습니다.');
  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = '#ffffff';
  for (const r of rects) ctx.fillRect(r.x, r.y, r.w, r.h);
  return canvas.toDataURL('image/png').replace(/^data:image\/png;base64,/, '');
}
