import { GUIDE_TARGETS, guideInteractiveState, resolveGuideTargetPlan } from '../guideInteractive';

describe('guideInteractive target fallback resolution', () => {
  afterEach(() => {
    guideInteractiveState.cancel();
  });

  it('프로젝트가 열리지 않았을 때 세션 필수 대상은 new-project 선행 안내로 폴백한다', () => {
    const res = resolveGuideTargetPlan('add-scene', {
      hasSession: false,
      isMobile: false,
      uiToolbar: undefined,
    });
    expect(res.kind).toBe('prerequisite');
    if (res.kind === 'prerequisite') {
      expect(res.fallbackTargetId).toBe('new-project');
    }
  });

  it('툴바 버튼이 더보기 메뉴로 이동했으면 overflow 폴백 선택자를 반환한다', () => {
    const res = resolveGuideTargetPlan('add-scene', {
      hasSession: true,
      isMobile: false,
      uiToolbar: {
        buttons: {
          'add-scene': 'menu',
        },
      },
    });
    expect(res.kind).toBe('overflow');
    if (res.kind === 'overflow') {
      expect(res.fallbackSelector).toBe('[data-toolbar-toggle="more"]');
    }
  });

  it('툴바 버튼이 숨김 처리되었으면 hidden 상태를 반환한다', () => {
    const res = resolveGuideTargetPlan('import-project', {
      hasSession: true,
      isMobile: false,
      uiToolbar: {
        buttons: {
          'backup-import': 'hidden',
        },
      },
    });
    expect(res.kind).toBe('hidden');
  });

  it('조건이 충족되고 툴바가 정상 노출되면 direct 대상을 반환한다', () => {
    const res = resolveGuideTargetPlan('scene-card-edit', {
      hasSession: true,
      isMobile: false,
      uiToolbar: undefined,
    });
    expect(res.kind).toBe('direct');
    expect(GUIDE_TARGETS['scene-card-edit'].revealSceneCardActions).toBe(true);
  });

  it('최종 대상 완료 및 설명서 복귀 시 호버 강제 노출을 해제하고 복귀 스냅숏을 유지한다', () => {
    guideInteractiveState.startLocate('scene-card-edit', { pageId: 'start-scene-queue', scrollTop: 120 });
    expect(guideInteractiveState.shouldRevealSceneCardActions).toBe(true);
    guideInteractiveState.markCompleted();
    expect(guideInteractiveState.completed).toBe(true);
    expect(guideInteractiveState.shouldRevealSceneCardActions).toBe(false);
    guideInteractiveState.returnToGuide();
    expect(guideInteractiveState.mode).toBe('idle');
    expect(guideInteractiveState.consumeReturnSnapshot()).toEqual({ pageId: 'start-scene-queue', scrollTop: 120 });
  });
});
