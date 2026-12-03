// 변형 씬 편집 창(InPaintEditor)이 닫힐 때(언마운트) 하는 마스크 저장은 기다리지 않는 비동기다. 그 저장이 끝나기 전에 같은 씬의
// 편집 창을 다시 열면(2026-11-25 [이미지 | 편집] 전환으로 잦아짐) 새 창이 옛 마스크(캐시·쓰는 중인 파일)를 읽거나, 아직 마스크
// 경로가 없는 씬이면 빈 마스크로 시작해 그 위 붓질이 앞 저장을 덮을 수 있다. 진행 중인 저장을 씬별로 적어 두고, 여는 쪽은
// 마스크를 읽기 전에 그것을 기다린다. 저장 실패는 삼킨다(기다림만 풀림 — 종전에도 알림 없음).

const pending = new WeakMap<object, Promise<void>>();

/** 씬의 마스크 저장 작업을 적어 둔다(같은 씬에 겹치면 모두 끝날 때까지). 넘긴 작업을 그대로 돌려준다. */
export function trackPendingMaskSave<T>(scene: object, task: Promise<T>): Promise<T> {
  const settled = task.then(
    () => undefined,
    () => undefined,
  );
  const prev = pending.get(scene);
  const all: Promise<void> = prev
    ? Promise.all([prev, settled]).then(() => undefined)
    : settled;
  pending.set(scene, all);
  void all.then(() => {
    if (pending.get(scene) === all) pending.delete(scene);
  });
  return task;
}

/** 그 씬에 진행 중인 마스크 저장이 있으면 끝날 때까지 기다린다(없으면 곧바로). */
export function waitPendingMaskSave(scene: object): Promise<void> {
  return pending.get(scene) ?? Promise.resolve();
}

/** 진행 중인 저장이 있는가(테스트·진단용) */
export function hasPendingMaskSave(scene: object): boolean {
  return pending.has(scene);
}

// ── 마스크 저장 판정(묶음 2 「덮기 전 보관」 조각 3) ─────────────────────────────────────────────
// 편집기는 마스크를 제자리에 덮어쓰지 않고 새 파일에 저장한 뒤 경로(preset.mask)를 바꾼다. 「그렸을 때만 저장」 —
// 변경 표시(편집기의 cachedMaskRef)는 붓질 끝·붓 되돌리기·「마스크 초기화」 세 곳이 세운다.

/** skip = 파일·기록 없음 / fill = 첫 채움(빈 마스크 새 파일 + 경로 대입, 기록 없음) / record = 새 파일 + 경로 기록 1칸 */
export type MaskSaveDecision = 'skip' | 'fill' | 'record';

export interface MaskSaveState {
  /** 저장하지 않은 마스크(변경 표시) — 없으면 null */
  pending: string | null;
  /** 이 편집기가 마지막으로 저장한 마스크 — 그렸다가 붓 되돌리기로 원위치한 경우를 거른다 */
  lastSaved: string | null;
  /** 씬에 마스크 경로가 있는가 */
  hasPath: boolean;
}

/**
 * 변경 없음 + 경로 있음 = 건너뜀(마스크를 다 불러오기 전에 생성을 눌러도 빈 마스크로 덮지 않음),
 * 변경 없음 + 경로 없음 = 첫 채움(인페인트 요청에 빈 문자열 대신 검은 마스크), 변경 있음 = 새 파일 + 기록.
 */
export function maskSaveDecision(s: MaskSaveState): MaskSaveDecision {
  if (s.pending !== null && s.pending !== s.lastSaved) return 'record';
  return s.hasPath ? 'skip' : 'fill';
}

/**
 * 저장이 끝난 뒤 경로를 대입해도 되는가 — 그 프로젝트 인스턴스가 아직 메모리에 올라 있고(프로젝트를 바꿔도 옛 인스턴스는
 * 남아 저장된다. 읽기 전용 미러 종료처럼 버려졌으면 낡은 사본이라 쓰지 않음), 시작 때 등록돼 있던 씬이면 아직 그 프로젝트에
 * 있을 때(휴지통으로 갔으면 쓰지 않음). 미등록 초안은 인스턴스만 본다.
 */
export function maskSaveTargetAlive(t: {
  /** sessionService.getLoaded(이름) 의 결과 */
  loaded: unknown;
  session: object;
  /** 시작 때 씬이 그 프로젝트에 등록돼 있었는가 */
  wasLive: boolean;
  /** 지금 씬이 그 프로젝트에 있는가 */
  inSession: boolean;
}): boolean {
  return t.loaded === t.session && (!t.wasLive || t.inSession);
}
