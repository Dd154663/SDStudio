// 사용자 「복제」의 이름 제안(SPEC 「복제 이름 단일 규칙」) — 불러오는 것이 없는 순수 함수.
// 2026-11-30 AI 에이전트 A4 파트 2: nameInput.ts 에서 글자 그대로 옮겼다(nameInput 은 앱 상태 참조를 불러와서, 조합 조각 복제
// 계산 comboPieceDuplicate·comboSlotOps 를 순수 모듈로 두려고). 부르는 곳은 nameInput 의 다시 내보내기를 그대로 쓴다.

/** 복제 제안값 — 「이름 복사본」, 겹치면 「이름 복사본 (2)」·(3)… 중 빈 첫 이름. */
export function suggestFolderCopyName(base: string, taken: (name: string) => boolean): string {
  const first = `${base} 복사본`;
  if (!taken(first)) return first;
  for (let i = 2; i < 1000; i++) {
    const candidate = `${first} (${i})`;
    if (!taken(candidate)) return candidate;
  }
  return first;
}
