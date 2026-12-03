import { mirrorCanvasMemoHit, planMirrorCanvasWrite, MirrorCanvasMemo } from '../mirrorCanvasRefresh';

describe('미러 캔버스 갱신 판정(묶음 2 조각 4)', () => {
  const scene = {};
  const memo: MirrorCanvasMemo = {
    scene,
    source: 'src.png',
    mode: 'blank',
    image: 'c.png',
    mask: 'm.png',
    width: 1856,
    height: 1024,
    cropX: 960,
  };
  const cur = { scene, source: 'src.png', mode: 'blank', image: 'c.png', mask: 'm.png' };

  test('메모와 재료 다섯이 모두 같으면 건너뛴다', () => {
    expect(mirrorCanvasMemoHit(memo, cur)).toBe(true);
  });

  test('메모가 없거나 하나라도 다르면 건너뛰지 않는다', () => {
    expect(mirrorCanvasMemoHit(null, cur)).toBe(false);
    expect(mirrorCanvasMemoHit(undefined, cur)).toBe(false);
    expect(mirrorCanvasMemoHit(memo, { ...cur, scene: {} })).toBe(false);
    expect(mirrorCanvasMemoHit(memo, { ...cur, source: 'other.png' })).toBe(false);
    expect(mirrorCanvasMemoHit(memo, { ...cur, mode: 'duplicate' })).toBe(false);
    // 「결과 이미지를 원본으로」·되돌리기로 경로가 바뀐 경우
    expect(mirrorCanvasMemoHit(memo, { ...cur, image: 'result.png' })).toBe(false);
    expect(mirrorCanvasMemoHit(memo, { ...cur, mask: 'm2.png' })).toBe(false);
  });

  test('경로가 비었으면 메모가 있어도 건너뛰지 않는다(다시 채워야 함)', () => {
    expect(mirrorCanvasMemoHit({ ...memo, image: '' }, { ...cur, image: '' })).toBe(false);
    expect(mirrorCanvasMemoHit({ ...memo, mask: '' }, { ...cur, mask: undefined })).toBe(false);
  });

  test('둘 다 비었으면 둘 다 새 파일, 기록 없음(처음 채움)', () => {
    expect(planMirrorCanvasWrite({ image: '', mask: undefined, imageSame: false, maskSame: false })).toEqual({
      storeImage: true,
      storeMask: true,
      record: false,
    });
  });

  test('둘 다 차 있고 내용이 같으면 쓰지도 기록하지도 않는다', () => {
    expect(planMirrorCanvasWrite({ image: 'c.png', mask: 'm.png', imageSame: true, maskSame: true })).toEqual({
      storeImage: false,
      storeMask: false,
      record: false,
    });
  });

  test('차 있던 칸의 내용이 다르면 그 칸만 새 파일 + 기록', () => {
    // 「결과 이미지를 원본으로」 뒤 — 캔버스만 다르고 마스크는 그대로
    expect(planMirrorCanvasWrite({ image: 'result.png', mask: 'm.png', imageSame: false, maskSame: true })).toEqual({
      storeImage: true,
      storeMask: false,
      record: true,
    });
    // 미러 원본이 바뀐 뒤 — 둘 다 다름
    expect(planMirrorCanvasWrite({ image: 'c.png', mask: 'm.png', imageSame: false, maskSame: false })).toEqual({
      storeImage: true,
      storeMask: true,
      record: true,
    });
  });

  test('한 칸만 비었으면 그 칸은 채우고, 기록은 차 있던 칸이 바뀔 때만', () => {
    expect(planMirrorCanvasWrite({ image: 'c.png', mask: '', imageSame: true, maskSame: false })).toEqual({
      storeImage: false,
      storeMask: true,
      record: false,
    });
    expect(planMirrorCanvasWrite({ image: 'c.png', mask: '', imageSame: false, maskSame: false })).toEqual({
      storeImage: true,
      storeMask: true,
      record: true,
    });
    // 빈 칸의 imageSame 은 보지 않는다
    expect(planMirrorCanvasWrite({ image: '', mask: 'm.png', imageSame: true, maskSame: true })).toEqual({
      storeImage: true,
      storeMask: false,
      record: false,
    });
  });
});
