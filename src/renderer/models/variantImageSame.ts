// 변형 씬 원본 이미지를 바꾸는 동작(「결과 이미지를 원본으로」·「해당 이미지로 인페인트」)은 새 파일에 저장하고 경로를 바꾼다
// (묶음 2 「덮기 전 보관」). 넣으려는 그림이 지금 원본 파일의 내용과 같으면 새 파일도 되돌리기 칸도 만들지 않는다 —
// 생성 전이나 적용 직후에는 화면의 그림이 원본 그대로라, 가르지 않으면 누를 때마다 같은 파일이 하나씩 늘어난다.
// 순수 판정(jest variantImageSame.test.ts). 파일은 호출부가 넘긴 읽기 함수로만 읽는다.

const bare = (data: string) => (data.startsWith('data:') ? data.slice(data.indexOf(',') + 1) : data);

/** 지금 파일 내용(data URI 또는 base64)과 넣으려는 그림(data URI 또는 base64)이 같은가. 지금 내용을 모르면 다르다고 본다. */
export function sameImageData(current: string | null | undefined, next: string | null | undefined): boolean {
  if (!current || !next) return false;
  return bare(current) === bare(next);
}

/** 읽기 함수로 지금 내용을 읽어 비교한다. 읽지 못하면(예외·없음) 다르다고 본다 — 덜 건너뛰는 쪽으로만 틀린다. */
export async function currentImageMatches(
  read: () => Promise<string | null | undefined>,
  next: string | null | undefined,
): Promise<boolean> {
  try {
    return sameImageData(await read(), next);
  } catch {
    return false;
  }
}
