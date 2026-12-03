/**
 * 인페인트 편집기 마스크 저장(묶음 2 「덮기 전 보관」 조각 3, models/inpaintMaskSave)
 *  - 판정: 변경 없음 + 경로 있음 = 건너뜀 / 변경 없음 + 경로 없음 = 첫 채움(기록 없음) / 변경 있음 = 새 파일 + 기록
 *  - 대입 생존 조건: 프로젝트 인스턴스가 메모리에 남아 있고, 시작 때 등록된 씬이면 아직 그 안에 있음
 *  - 닫을 때 저장의 순서: 추적하는 작업 안에서 경로 대입까지 끝내 다시 여는 쪽이 새 경로를 읽음
 */
import {
  maskSaveDecision,
  maskSaveTargetAlive,
  trackPendingMaskSave,
  waitPendingMaskSave,
} from '../inpaintMaskSave';

describe('maskSaveDecision', () => {
  test.each([
    ['변경 없음 + 경로 있음 = 건너뜀(불러오기 전 생성도 빈 마스크로 덮지 않음)', null, null, true, 'skip'],
    ['변경 없음 + 경로 없음 = 첫 채움', null, null, false, 'fill'],
    ['변경 있음 + 경로 있음 = 기록', 'M1', null, true, 'record'],
    ['변경 있음 + 경로 없음 = 기록', 'M1', null, false, 'record'],
    ['마지막 저장과 같은 그림(그렸다가 붓 되돌리기로 원위치) + 경로 있음 = 건너뜀', 'M1', 'M1', true, 'skip'],
    ['마지막 저장과 같은 그림 + 경로 없음(되돌리기로 비워짐) = 첫 채움', 'M1', 'M1', false, 'fill'],
    ['마지막 저장과 다른 그림 = 기록', 'M2', 'M1', true, 'record'],
  ] as const)('%s', (_n, pending, lastSaved, hasPath, expected) => {
    expect(maskSaveDecision({ pending, lastSaved, hasPath })).toBe(expected);
  });
});

describe('maskSaveTargetAlive', () => {
  const session = {};
  test('같은 인스턴스가 올라 있고 씬이 그 안에 있으면 대입', () => {
    expect(maskSaveTargetAlive({ loaded: session, session, wasLive: true, inSession: true })).toBe(true);
  });
  test('프로젝트 인스턴스가 버려졌거나(미러 종료 등) 다른 인스턴스로 바뀌었으면 대입하지 않음', () => {
    expect(maskSaveTargetAlive({ loaded: undefined, session, wasLive: true, inSession: true })).toBe(false);
    expect(maskSaveTargetAlive({ loaded: {}, session, wasLive: true, inSession: true })).toBe(false);
  });
  test('시작 때 등록된 씬이 휴지통으로 갔으면 대입하지 않음', () => {
    expect(maskSaveTargetAlive({ loaded: session, session, wasLive: true, inSession: false })).toBe(false);
  });
  test('미등록 초안은 인스턴스만 본다', () => {
    expect(maskSaveTargetAlive({ loaded: session, session, wasLive: false, inSession: false })).toBe(true);
  });
});

describe('닫을 때 저장과 다시 여는 창의 순서', () => {
  test('추적 작업 안에서 대입하면, 기다린 뒤 읽는 쪽은 새 경로를 본다', async () => {
    const scene = { preset: { mask: 'old.png' } };
    let finishStore!: (path: string) => void;
    const store = new Promise<string>((r) => {
      finishStore = r;
    });
    const prev = scene.preset.mask;
    trackPendingMaskSave(
      scene,
      store.then((stored) => {
        if (scene.preset.mask !== prev) return;
        scene.preset.mask = stored;
      }),
    );
    // 다시 연 창의 loadMask: 기다린 뒤 경로를 읽는다
    const seen = waitPendingMaskSave(scene).then(() => scene.preset.mask);
    await Promise.resolve();
    finishStore('new.png');
    await expect(seen).resolves.toBe('new.png');
  });

  test('그사이 경로가 바뀌었으면(다시 연 창이 먼저 저장) 덮지 않는다', async () => {
    const scene = { preset: { mask: 'old.png' } };
    let finishStore!: (path: string) => void;
    const store = new Promise<string>((r) => {
      finishStore = r;
    });
    const prev = scene.preset.mask;
    const task = trackPendingMaskSave(
      scene,
      store.then((stored) => {
        if (scene.preset.mask !== prev) return false;
        scene.preset.mask = stored;
        return true;
      }),
    );
    scene.preset.mask = 'reopened.png';
    finishStore('late.png');
    await expect(task).resolves.toBe(false);
    expect(scene.preset.mask).toBe('reopened.png');
  });

  test('저장이 실패해도 기다림은 풀리고 경로는 그대로', async () => {
    const scene = { preset: { mask: 'old.png' } };
    trackPendingMaskSave(
      scene,
      Promise.reject(new Error('x')).then(() => {
        scene.preset.mask = 'never.png';
      }),
    ).catch(() => {});
    await waitPendingMaskSave(scene);
    expect(scene.preset.mask).toBe('old.png');
  });
});
