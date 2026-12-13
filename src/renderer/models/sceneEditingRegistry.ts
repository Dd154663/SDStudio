// 「편집 창에 열려 있는 씬」 등록소(2026-11-29, AI 에이전트 A3 파트 2 — 쓰기 충돌).
//
// · 씬 편집기 컴포넌트(생성 씬 편집 창·변형 씬 편집 창·빠른 프롬프트 편집·조합 퀵 토글)가 마운트될 때 자기 씬을 등록하고
//   언마운트될 때 해제한다(여는 길이 여럿이라 여는 쪽이 아니라 편집기가 등록 — 빠짐 방지).
// · 읽는 쪽은 에이전트 쓰기 실행기 하나(agentWriteRuntime.ts) — 편집 창에 열린 씬은 에이전트가 고치지 않는다
//   (글자가 눈앞에서 바뀌고 캐럿이 튀는 것을 막음). 기능을 꺼 두면(끄는 스위치) 읽는 쪽이 없어 아무 영향이 없다.
// · 이름이 아니라 씬 객체를 잡고, 조회 때 그 객체의 지금 type·name 을 읽는다(편집 창이 열린 채 이름이 바뀌어도 맞는 이름).
// · 같은 씬을 여러 편집기가 동시에 잡을 수 있어 개수를 센다(모두 해제돼야 빠진다). 해제 함수는 여러 번 불러도 한 번만 센다.
// · MobX 관찰 대상이 아니다(조회는 부르는 순간의 값). 순수 모듈 — 다른 모듈을 불러오지 않는다.

export interface EditingSceneLike {
  type: string;
  name: string;
}

export interface EditingSceneRef {
  type: 'scene' | 'inpaint';
  name: string;
}

const counts = new Map<EditingSceneLike, number>();

/** 편집기가 자기 씬을 등록한다. 반환 = 해제 함수(useEffect 의 정리 함수로 그대로 쓴다). */
export function registerEditingScene(scene: EditingSceneLike | null | undefined): () => void {
  if (!scene || typeof scene !== 'object') return () => {};
  counts.set(scene, (counts.get(scene) ?? 0) + 1);
  let released = false;
  return () => {
    if (released) return;
    released = true;
    const n = (counts.get(scene) ?? 0) - 1;
    if (n > 0) counts.set(scene, n);
    else counts.delete(scene);
  };
}

/** 지금 편집 창에 열린 씬(type·name 은 조회 순간의 값, 같은 씬은 한 번만). */
export function editingScenesNow(): EditingSceneRef[] {
  const out: EditingSceneRef[] = [];
  for (const scene of counts.keys()) {
    const type = scene.type;
    if (type !== 'scene' && type !== 'inpaint') continue;
    const name = String(scene.name ?? '');
    if (out.some((r) => r.type === type && r.name === name)) continue;
    out.push({ type, name });
  }
  return out;
}

/** 테스트용 — 등록을 모두 비운다. */
export function resetEditingScenesForTest(): void {
  counts.clear();
}
