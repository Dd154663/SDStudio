// 미러 캔버스 갱신의 순수 판정(묶음 2 「덮기 전 보관」 조각 4, jest mirrorCanvasRefresh.test.ts).
//
// 미러 캔버스·마스크는 (미러 원본, 모드)에서 다시 만들 수 있는 파생물이지만, 「결과 이미지를 원본으로」·「해당 이미지로
// 인페인트」가 그 칸에 결과 이미지를 넣을 수 있다. 그래서 갱신은 제자리 덮어쓰기가 아니라
//   · 재료가 같으면 건너뛰기(두 겹: 편집기 인스턴스 메모 → 지금 파일 내용과 비교)
//   · 다르면 새 파일 + 경로 기록(옛 파일은 남김)
// 으로 한다. 비었던 칸을 처음 채우는 것은 기록하지 않는다(마운트·미러 이미지 올리기 직후의 자동 채움).

/** 이 편집기가 마지막으로 만든(또는 지금 파일과 같다고 확인한) 캔버스의 재료와 결과 */
export interface MirrorCanvasMemo {
  scene: object;
  source: string;
  mode: string;
  image: string;
  mask: string;
  width: number;
  height: number;
  cropX: number;
}

export interface MirrorCanvasInputs {
  scene: object;
  /** session.mirrorImage(경로) */
  source: string;
  mode: string;
  /** 씬의 preset.image·preset.mask(경로) */
  image: string | undefined;
  mask: string | undefined;
}

/** 메모가 지금 재료와 같은가 — 같으면 캔버스를 다시 만들지도 않는다. 경로가 하나라도 비었으면 맞지 않는다. */
export function mirrorCanvasMemoHit(memo: MirrorCanvasMemo | null | undefined, cur: MirrorCanvasInputs): boolean {
  if (!memo || !cur.image || !cur.mask) return false;
  return (
    memo.scene === cur.scene &&
    memo.source === cur.source &&
    memo.mode === cur.mode &&
    memo.image === cur.image &&
    memo.mask === cur.mask
  );
}

export interface MirrorCanvasPlan {
  /** 캔버스·마스크를 새 파일로 저장할지 */
  storeImage: boolean;
  storeMask: boolean;
  /** 되돌리기에 담을지 — 차 있던 칸의 경로가 바뀔 때만(결정 C). 빈 칸만 채우면 담지 않는다. */
  record: boolean;
}

/**
 * 칸마다: 비었으면 새 파일(기록 없음), 차 있고 내용이 같으면 그대로, 차 있고 다르면 새 파일 + 기록.
 * imageSame·maskSame 은 「지금 파일 내용 = 새로 만든 것」 — 칸이 비었으면 보지 않는다.
 */
export function planMirrorCanvasWrite(p: {
  image: string | undefined;
  mask: string | undefined;
  imageSame: boolean;
  maskSame: boolean;
}): MirrorCanvasPlan {
  const replaceImage = !!p.image && !p.imageSame;
  const replaceMask = !!p.mask && !p.maskSame;
  return {
    storeImage: !p.image || replaceImage,
    storeMask: !p.mask || replaceMask,
    record: replaceImage || replaceMask,
  };
}
