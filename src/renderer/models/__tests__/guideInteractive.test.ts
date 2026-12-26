import {
  detectOffscreenDirection,
  evaluateImportWalkthroughGuard,
  evaluateWalkthroughGuard,
  GUIDE_TARGETS,
  guideInteractiveState,
  pickWalkthroughExampleName,
  resolveGuideTargetPlan,
  resolveImportWalkthroughSubTarget,
  resolveWalkthroughSubTarget,
  shouldAutoAdvanceOnModalClose,
} from '../guideInteractive';

describe('guideInteractive target fallback & walkthrough guards', () => {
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

  it('예시 프로젝트·씬 이름이 기존 목록과 겹치면 번호가 붙은 빈 이름을 추천한다 (E1·E2)', () => {
    expect(pickWalkthroughExampleName('튜토리얼 연습', ['다른 프로젝트'])).toBe('튜토리얼 연습');
    expect(pickWalkthroughExampleName('튜토리얼 연습', ['튜토리얼 연습', '튜토리얼 연습 (2)'])).toBe(
      '튜토리얼 연습 (3)',
    );
    expect(pickWalkthroughExampleName('사진 찍기', ['default', '사진 찍기'])).toBe('사진 찍기 (2)');
  });

  it('이미 로그인된 사용자는 2단계부터 시작하고, 미로그인은 1단계부터 시작한다 (W1)', () => {
    guideInteractiveState.startWalkthrough({
      loggedIn: true,
      existingProjects: ['튜토리얼 연습'],
      currentProjectName: null,
      currentFrontPrompt: '',
      currentSceneNames: [],
      pendingQueueCount: 0,
    });
    expect(guideInteractiveState.walkthroughStepIndex).toBe(1);
    expect(guideInteractiveState.recommendedProjectName).toBe('튜토리얼 연습 (2)');

    guideInteractiveState.startWalkthrough({
      loggedIn: false,
      existingProjects: [],
      currentProjectName: null,
      currentFrontPrompt: '',
      currentSceneNames: [],
      pendingQueueCount: 0,
    });
    expect(guideInteractiveState.walkthroughStepIndex).toBe(0);
  });

  it('따라하기 예외(프로젝트 전환·씬 유실·기존 예약·선택 모드)를 정확히 판정한다 (E5·E6·E8)', () => {
    expect(
      evaluateWalkthroughGuard({
        stepId: 'upper-prompt',
        practiceProjectName: '연습',
        currentProjectName: '다른 프로젝트',
        practiceSceneName: null,
        sceneNames: [],
        baselineQueueCount: 0,
        currentQueueCount: 0,
        isRunning: false,
        targetQueueCount: 0,
        sceneSelectionMode: false,
      }).kind,
    ).toBe('project-switched');

    expect(
      evaluateWalkthroughGuard({
        stepId: 'queue-generate',
        practiceProjectName: '연습',
        currentProjectName: '연습',
        practiceSceneName: '사진 찍기',
        sceneNames: ['default'],
        baselineQueueCount: 0,
        currentQueueCount: 0,
        isRunning: false,
        targetQueueCount: 0,
        sceneSelectionMode: false,
      }).kind,
    ).toBe('scene-missing');

    expect(
      evaluateWalkthroughGuard({
        stepId: 'queue-generate',
        practiceProjectName: '연습',
        currentProjectName: '연습',
        practiceSceneName: '사진 찍기',
        sceneNames: ['default', '사진 찍기'],
        baselineQueueCount: 5,
        currentQueueCount: 5,
        isRunning: false,
        targetQueueCount: 0,
        sceneSelectionMode: false,
      }).kind,
    ).toBe('queue-busy');

    expect(
      evaluateWalkthroughGuard({
        stepId: 'view-result',
        practiceProjectName: '연습',
        currentProjectName: '연습',
        practiceSceneName: '사진 찍기',
        sceneNames: ['default', '사진 찍기'],
        baselineQueueCount: 0,
        currentQueueCount: 0,
        isRunning: false,
        targetQueueCount: 0,
        sceneSelectionMode: true,
      }).kind,
    ).toBe('selection-mode');
  });

  it('4·5·6·7단계 서브 타깃이 화면 열림 상태와 예약 수에 따라 전환된다', () => {
    expect(
      resolveWalkthroughSubTarget('add-scene', {
        editorOpen: false,
        resultViewerOpen: false,
        hasPracticeScene: false,
        samples: 1,
        sceneQueueCount: 0,
      }),
    ).toBe('add-scene');
    expect(
      resolveWalkthroughSubTarget('scene-edit', {
        editorOpen: false,
        resultViewerOpen: false,
        hasPracticeScene: true,
        samples: 1,
        sceneQueueCount: 0,
      }),
    ).toBe('scene-card-edit');
    expect(
      resolveWalkthroughSubTarget('scene-edit', {
        editorOpen: true,
        resultViewerOpen: false,
        hasPracticeScene: true,
        samples: 1,
        sceneQueueCount: 0,
      }),
    ).toBe('scene-editor-middle-prompt');
    expect(
      resolveWalkthroughSubTarget('queue-generate', {
        editorOpen: false,
        resultViewerOpen: false,
        hasPracticeScene: true,
        samples: 4,
        sceneQueueCount: 0,
      }),
    ).toBe('gen-count-input');
    expect(
      resolveWalkthroughSubTarget('queue-generate', {
        editorOpen: false,
        resultViewerOpen: false,
        hasPracticeScene: true,
        samples: 1,
        sceneQueueCount: 1,
      }),
    ).toBe('gen-start-button');
    expect(
      resolveWalkthroughSubTarget('view-result', {
        editorOpen: false,
        resultViewerOpen: true,
        hasPracticeScene: true,
        samples: 1,
        sceneQueueCount: 0,
      }),
    ).toBe('result-download-button');
  });

  it('대상이 스크롤 컨테이너·화면 바깥에 있으면 올바른 방향을 판정한다', () => {
    const bounds = { left: 0, top: 100, right: 1000, bottom: 700 };
    expect(
      detectOffscreenDirection({ left: 200, top: 820, right: 320, bottom: 900, width: 120, height: 80 }, bounds),
    ).toBe('down');
    expect(
      detectOffscreenDirection({ left: 200, top: 10, right: 320, bottom: 90, width: 120, height: 80 }, bounds),
    ).toBe('up');
    expect(
      detectOffscreenDirection({ left: 200, top: 300, right: 320, bottom: 380, width: 120, height: 80 }, bounds),
    ).toBeNull();
  });

  it('동반 슬롯(사전세팅선택 행 등)에 배치된 프롬프트조각 버튼은 direct로 판정한다 (P7)', () => {
    const res = resolveGuideTargetPlan('piece-editor', {
      hasSession: true,
      isMobile: false,
      uiToolbar: {
        buttons: {
          'piece-editor': 'hidden',
        },
      },
      companionSlots: {
        'preset-select': ['piece-editor'],
      },
    });
    expect(res.kind).toBe('direct');
  });

  it('공유 프리셋 빠른 사용 트랙의 단계별 서브 타깃을 정확히 전환한다', () => {
    guideInteractiveState.startWalkthrough({
      track: 'import',
      loggedIn: true,
      existingProjects: [],
      currentProjectName: null,
      currentFrontPrompt: '',
      currentSceneNames: [],
      pendingQueueCount: 0,
    });
    expect(guideInteractiveState.walkthroughTrack).toBe('import');
    expect(guideInteractiveState.currentWalkthroughStep.id).toBe('import-file');

    expect(
      resolveImportWalkthroughSubTarget('inspect-preset', {
        presetCount: 5,
        hasFrontPrompt: true,
        editorOpen: false,
        resultViewerOpen: false,
        hasAnyScene: true,
        samples: 1,
        sceneQueueCount: 0,
        generatedNewImage: false,
      }),
    ).toBe('preset-select');
    expect(
      resolveImportWalkthroughSubTarget('inspect-preset', {
        presetCount: 1,
        hasFrontPrompt: false,
        editorOpen: false,
        resultViewerOpen: false,
        hasAnyScene: true,
        samples: 1,
        sceneQueueCount: 0,
        generatedNewImage: false,
      }),
    ).toBe('preset-upper-prompt');
    expect(
      resolveImportWalkthroughSubTarget('inspect-pieces', {
        presetCount: 1,
        hasFrontPrompt: false,
        editorOpen: false,
        resultViewerOpen: false,
        hasAnyScene: true,
        samples: 1,
        sceneQueueCount: 0,
        generatedNewImage: false,
      }),
    ).toBe('piece-editor');
    expect(
      resolveImportWalkthroughSubTarget('inspect-scene', {
        presetCount: 1,
        hasFrontPrompt: false,
        editorOpen: true,
        resultViewerOpen: false,
        hasAnyScene: true,
        samples: 1,
        sceneQueueCount: 0,
        generatedNewImage: false,
      }),
    ).toBe('scene-editor-preview');
  });

  it('다른 씬이 섞인 예약을 경고하고 비우면 해제한다', () => {
    const input = {
      stepId: 'queue-generate' as const, practiceProjectName: 'P', currentProjectName: 'P',
      practiceSceneName: 'A', sceneNames: ['A'], isRunning: false, sceneSelectionMode: false,
      baselineQueueCount: 0, currentQueueCount: 2, targetQueueCount: 1,
    };
    expect(evaluateWalkthroughGuard(input).kind).toBe('queue-busy');
    expect(evaluateWalkthroughGuard({ ...input, currentQueueCount: 1 }).kind).toBe('ok');
    expect(evaluateWalkthroughGuard({
      ...input, baselineQueueCount: 2, currentQueueCount: 0, targetQueueCount: 0,
    }).kind).toBe('ok');
  });

  it('공유 프리셋 전용 예외(누락 조각·일괄 예약 급증·씬 없음)를 판정한다 (P2·P4·P5)', () => {
    expect(
      evaluateImportWalkthroughGuard({
        stepId: 'inspect-scene',
        practiceProjectName: '80종',
        currentProjectName: '80종',
        sceneNames: [],
        practiceSceneName: null,
        missingPieces: [],
        baselineQueueCount: 0,
        currentQueueCount: 0,
        isRunning: false,
        targetQueueCount: 0,
        sceneSelectionMode: false,
        generatedNewImage: false,
      }).kind,
    ).toBe('no-scenes');

    expect(
      evaluateImportWalkthroughGuard({
        stepId: 'inspect-scene',
        practiceProjectName: '80종',
        currentProjectName: '80종',
        sceneNames: ['A'],
        practiceSceneName: 'A',
        missingPieces: ['test.test1'],
        baselineQueueCount: 0,
        currentQueueCount: 0,
        isRunning: false,
        targetQueueCount: 0,
        sceneSelectionMode: false,
        generatedNewImage: false,
      }).kind,
    ).toBe('missing-pieces');

    expect(
      evaluateImportWalkthroughGuard({
        stepId: 'safe-generate',
        practiceProjectName: '80종',
        currentProjectName: '80종',
        sceneNames: ['A'],
        practiceSceneName: 'A',
        missingPieces: [],
        baselineQueueCount: 0,
        currentQueueCount: 287,
        isRunning: false,
        targetQueueCount: 0,
        sceneSelectionMode: false,
        generatedNewImage: false,
      }).kind,
    ).toBe('queue-surge');
  });

  it('하위 모달·편집 창 단계는 한 번 열린 뒤 닫힐 때만 자동 진행으로 판정한다', () => {
    expect(shouldAutoAdvanceOnModalClose(false, false)).toBe(false);
    expect(shouldAutoAdvanceOnModalClose(false, true)).toBe(false);
    expect(shouldAutoAdvanceOnModalClose(true, true)).toBe(false);
    expect(shouldAutoAdvanceOnModalClose(true, false)).toBe(true);
  });
});
