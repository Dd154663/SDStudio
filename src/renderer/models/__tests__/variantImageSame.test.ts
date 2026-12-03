import { currentImageMatches, sameImageData } from '../variantImageSame';

describe('변형 씬 원본 교체 — 같은 그림이면 새 파일을 만들지 않는다', () => {
  test('data URI 머리는 빼고 내용만 비교한다', () => {
    expect(sameImageData('data:image/png;base64,AAAA', 'AAAA')).toBe(true);
    expect(sameImageData('AAAA', 'data:image/webp;base64,AAAA')).toBe(true);
    expect(sameImageData('data:image/png;base64,AAAA', 'data:image/png;base64,AAAB')).toBe(false);
  });

  test('지금 내용이나 넣을 그림을 모르면 다르다고 본다(덜 건너뛰는 쪽)', () => {
    expect(sameImageData(null, 'AAAA')).toBe(false);
    expect(sameImageData(undefined, 'AAAA')).toBe(false);
    expect(sameImageData('', '')).toBe(false);
    expect(sameImageData('AAAA', '')).toBe(false);
  });

  test('읽기 함수로 읽어 비교하고, 읽기가 실패하면 다르다고 본다', async () => {
    await expect(currentImageMatches(async () => 'data:image/png;base64,AAAA', 'AAAA')).resolves.toBe(true);
    await expect(currentImageMatches(async () => 'data:image/png;base64,BBBB', 'AAAA')).resolves.toBe(false);
    await expect(currentImageMatches(async () => null, 'AAAA')).resolves.toBe(false);
    await expect(
      currentImageMatches(async () => {
        throw new Error('읽기 실패');
      }, 'AAAA'),
    ).resolves.toBe(false);
  });
});
