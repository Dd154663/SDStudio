// 사용 설명서 위치 보기(S2) 및 1파트 따라하기(S3) 오버레이.
// EditModeShell.tsx 선례와 같이 data-guide-target 표식의 live rect를 읽어
// 클릭을 막지 않는(pointer-events-none) 옅은 비네트·2중 파형·강조 링과 적응형 안내 바를 띄운다.
// - 층위: --z-edit-overlay(2300) = 환경설정/씬 편집 모달(2000)·드로어(2100) 위, 확인창(5100)·토스트(5000)·툴팁(9000) 아래.
// - 안내·취소 바 배치: PC 기본은 상단 바 중앙(titlebar-no-drag 필수), 컴팩트(sessionSelectTop)·모바일·상단 대상 강조 시 하단 중앙.
// - Esc 처리: 위치 보기 진행 중에만 backStackService 등록, 따라하기와 완료 배너는 열린 모달 닫기를 방해하지 않도록 백스택 비점유.
import { observer } from 'mobx-react-lite';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  FaArrowDown,
  FaArrowLeft,
  FaArrowRight,
  FaArrowUp,
  FaBookOpen,
  FaCheck,
  FaCheckCircle,
  FaCopy,
  FaCrosshairs,
  FaExclamationTriangle,
  FaPlay,
  FaTimes,
} from 'react-icons/fa';
import { gameService, isMobile, loginService, taskQueueService } from '../models';
import { appState } from '../models/AppService';
import { backStackService } from '../models/BackStackService';
import {
  detectOffscreenDirection,
  evaluateWalkthroughGuard,
  GUIDE_TARGETS,
  GuideClipBounds,
  guideInteractiveState,
  GuideTargetId,
  OffscreenDirection,
  PART1_WALKTHROUGH_STEPS,
  resolveGuideTargetPlan,
  resolveWalkthroughSubTarget,
  WalkthroughGuardResult,
} from '../models/guideInteractive';
import { resolveLayout } from '../models/layoutTemplates';
import type { GenericScene, Scene, Session } from '../models/types';

interface HighlightBox {
  left: number;
  top: number;
  width: number;
  height: number;
}

interface OffscreenIndicator {
  dir: OffscreenDirection;
  left: number;
  top: number;
}

function getScrollClipBounds(el: HTMLElement): GuideClipBounds {
  let top = 0;
  let bottom = window.innerHeight;
  let left = 0;
  let right = window.innerWidth;
  let cur = el.parentElement;
  while (cur && cur !== document.body) {
    const st = window.getComputedStyle(cur);
    const clipY = st.overflowY === 'auto' || st.overflowY === 'scroll' || st.overflowY === 'hidden';
    const clipX = st.overflowX === 'auto' || st.overflowX === 'scroll' || st.overflowX === 'hidden';
    if (clipY || clipX) {
      const cr = cur.getBoundingClientRect();
      if (clipY) {
        top = Math.max(top, cr.top);
        bottom = Math.min(bottom, cr.bottom);
      }
      if (clipX) {
        left = Math.max(left, cr.left);
        right = Math.min(right, cr.right);
      }
    }
    cur = cur.parentElement;
  }
  return { top, bottom, left, right };
}

function computeOffscreenIndicator(
  dir: OffscreenDirection,
  rect: DOMRect,
  bounds: GuideClipBounds,
): OffscreenIndicator {
  const cx = rect.left + rect.width / 2;
  const cy = rect.top + rect.height / 2;
  const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));
  const minX = Math.max(96, bounds.left + 96);
  const maxX = Math.min(window.innerWidth - 96, bounds.right - 96);
  const minY = Math.max(76, bounds.top + 40);
  const maxY = Math.min(window.innerHeight - 76, bounds.bottom - 40);
  const safeX = minX <= maxX ? clamp(cx, minX, maxX) : window.innerWidth / 2;
  const safeY = minY <= maxY ? clamp(cy, minY, maxY) : window.innerHeight / 2;
  switch (dir) {
    case 'up':
      return { dir, left: safeX, top: Math.max(64, bounds.top + 14) };
    case 'down':
      return { dir, left: safeX, top: Math.min(window.innerHeight - 56, bounds.bottom - 44) };
    case 'left':
      return { dir, left: Math.max(96, bounds.left + 16), top: safeY };
    case 'right':
      return { dir, left: Math.min(window.innerWidth - 96, bounds.right - 16), top: safeY };
  }
}

function findVisibleBySelector(selector: string): HTMLElement | null {
  const nodes = document.querySelectorAll<HTMLElement>(selector);
  for (let i = 0; i < nodes.length; i++) {
    const el = nodes[i];
    const r = el.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) continue;
    const style = window.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') continue;
    return el;
  }
  return null;
}

function readFrontPrompt(session: Session | undefined): string {
  if (!session?.selectedWorkflow) return '';
  try {
    const [, preset] = session.getCommonSetup(session.selectedWorkflow);
    return typeof preset?.frontPrompt === 'string' ? preset.frontPrompt : '';
  } catch {
    return '';
  }
}

function readSceneMiddlePrompt(scene: GenericScene | undefined): string {
  if (!scene || scene.type !== 'scene') return '';
  const s = scene as Scene;
  return s.slots?.[0]?.[0]?.prompt ?? '';
}

function getSceneQueueRemaining(session: Session | undefined, scene: GenericScene | undefined): number {
  if (!session || !scene) return 0;
  const stats = taskQueueService.statsTasksFromScene(session, scene);
  return Math.max(0, stats.total - stats.done);
}

export const GuideSpotlight = observer(() => {
  const mode = guideInteractiveState.mode;
  const locateTargetId = guideInteractiveState.targetId;
  const locateCompleted = guideInteractiveState.completed;
  const stepIndex = guideInteractiveState.walkthroughStepIndex;
  const walkthroughFinished = guideInteractiveState.walkthroughFinished;
  const currentStep = guideInteractiveState.currentWalkthroughStep;
  const curSession = appState.curSession;
  const hasSession = !!curSession;
  const uiToolbar = appState.uiToolbar;
  const layoutTemplate = appState.uiLayoutTemplate;
  const samples = appState.samples;
  const sceneSelectionMode = appState.sceneSelectionMode;

  const [box, setBox] = useState<HighlightBox | null>(null);
  const [offscreen, setOffscreen] = useState<OffscreenIndicator | null>(null);
  const [statusMessage, setStatusMessage] = useState<string>('');
  const [activeLabel, setActiveLabel] = useState<string>('');
  const [isFinalTarget, setIsFinalTarget] = useState<boolean>(false);
  const [loggedIn, setLoggedIn] = useState<boolean>(() => loginService.loggedIn);
  const [queueTick, setQueueTick] = useState<number>(0);
  const [editorOpen, setEditorOpen] = useState<boolean>(false);
  const [resultViewerOpen, setResultViewerOpen] = useState<boolean>(false);
  const [stepFlash, setStepFlash] = useState<string | null>(null);
  const [copiedExample, setCopiedExample] = useState<boolean>(false);
  const activeTargetElRef = useRef<HTMLElement | null>(null);
  const scrolledForElRef = useRef<HTMLElement | null>(null);
  const autoAdvanceTimerRef = useRef<number | null>(null);

  const clearAutoAdvance = useCallback(() => {
    if (autoAdvanceTimerRef.current !== null) {
      window.clearTimeout(autoAdvanceTimerRef.current);
      autoAdvanceTimerRef.current = null;
    }
    setStepFlash(null);
  }, []);

  const handleReturnToGuide = useCallback(() => {
    clearAutoAdvance();
    guideInteractiveState.returnToGuide();
    appState.guideOpen = true;
  }, [clearAutoAdvance]);

  const handleCancel = useCallback(() => {
    clearAutoAdvance();
    guideInteractiveState.cancel();
  }, [clearAutoAdvance]);

  // ── 로그인·큐 완료 이벤트 구독 (따라하기 종료 시 완전 해제, E12) ──
  useEffect(() => {
    if (mode !== 'walkthrough') return;
    setLoggedIn(loginService.loggedIn);
    const onLogin = () => setLoggedIn(loginService.loggedIn);
    const onQueue = () => setQueueTick((n) => n + 1);
    loginService.addEventListener('change', onLogin);
    taskQueueService.addEventListener('complete', onQueue);
    return () => {
      loginService.removeEventListener('change', onLogin);
      taskQueueService.removeEventListener('complete', onQueue);
    };
  }, [mode]);

  useEffect(() => {
    clearAutoAdvance();
    setCopiedExample(false);
  }, [mode, stepIndex, clearAutoAdvance]);

  // ── 위치 보기(진행 중에만): Esc·Android 뒤로 가기 시 설명서 복귀 ──
  // 따라하기(D3) 및 완료 배너는 열린 환경설정·편집 창 닫기를 방해하지 않도록 백스택을 점유하지 않는다.
  useEffect(() => {
    if (mode !== 'locate' || locateCompleted) return;
    const handle = backStackService.push(handleReturnToGuide);
    return () => handle.remove();
  }, [mode, locateCompleted, handleReturnToGuide]);

  // ── 위치 보기 완료 배너 1.5초 표시 후 설명서 자동 복귀 (✕ 클릭 시 취소) ──
  useEffect(() => {
    if (mode !== 'locate' || !locateCompleted) return;
    const timer = window.setTimeout(() => {
      handleReturnToGuide();
    }, 1500);
    return () => window.clearTimeout(timer);
  }, [mode, locateCompleted, handleReturnToGuide]);

  // ── 위치 보기: 최종 대상 클릭·포커스 시 완료 전환 ──
  useEffect(() => {
    if (mode !== 'locate' || locateCompleted || !locateTargetId || !isFinalTarget) return;
    const checkHit = (ev: Event) => {
      const node = ev.target as Node | null;
      if (!node) return;
      if (activeTargetElRef.current?.contains(node)) {
        guideInteractiveState.markCompleted();
        return;
      }
      const extras = document.querySelectorAll<HTMLElement>(
        `[data-guide-complete-target="${locateTargetId}"]`,
      );
      for (let i = 0; i < extras.length; i++) {
        if (extras[i].contains(node)) {
          guideInteractiveState.markCompleted();
          return;
        }
      }
    };
    document.addEventListener('pointerdown', checkHit, true);
    document.addEventListener('focusin', checkHit, true);
    return () => {
      document.removeEventListener('pointerdown', checkHit, true);
      document.removeEventListener('focusin', checkHit, true);
    };
  }, [mode, locateCompleted, locateTargetId, isFinalTarget]);

  // ── 따라하기 파생 상태 계산 ──
  const scenes: GenericScene[] = curSession ? curSession.getScenes('scene') : [];
  const sceneNames = scenes.map((s) => s.name);
  const practiceScene: GenericScene | undefined = guideInteractiveState.practiceSceneName
    ? scenes.find((s) => s.name === guideInteractiveState.practiceSceneName)
    : scenes[0];
  const frontPrompt = readFrontPrompt(curSession);
  const targetMiddlePrompt = readSceneMiddlePrompt(practiceScene);
  const targetSceneQueueCount = getSceneQueueRemaining(curSession, practiceScene);
  const pendingQueueCount = taskQueueService.pendingImageCount();
  const isQueueRunning = taskQueueService.isRunning();
  const targetOutputCount =
    curSession && practiceScene ? gameService.getOutputs(curSession, practiceScene).length : 0;

  // 따라하기 예외 판정 (E5·E6·E8)
  const guard: WalkthroughGuardResult =
    mode === 'walkthrough' && !walkthroughFinished
      ? evaluateWalkthroughGuard({
          stepId: currentStep.id,
          practiceProjectName: guideInteractiveState.practiceProjectName,
          currentProjectName: curSession?.name ?? null,
          practiceSceneName: guideInteractiveState.practiceSceneName,
          sceneNames,
          baselineQueueCount: guideInteractiveState.baselineQueueCount,
          currentQueueCount: pendingQueueCount,
          isRunning: isQueueRunning,
          generationTriggeredInStep: guideInteractiveState.generationTriggeredInStep,
          sceneSelectionMode,
        })
      : { kind: 'ok' };

  // 따라하기 단계별 자동 완료/진행 감지 (W4: 이산 이벤트만 1초 후 자동 이동, 입력 단계는 수동 다음)
  const triggerAutoAdvance = useCallback(
    (label: string, nextIdx: number) => {
      if (autoAdvanceTimerRef.current !== null) return;
      setStepFlash(label);
      autoAdvanceTimerRef.current = window.setTimeout(() => {
        autoAdvanceTimerRef.current = null;
        setStepFlash(null);
        guideInteractiveState.goToWalkthroughStep(nextIdx);
      }, 1000);
    },
    [],
  );

  useEffect(() => {
    if (mode !== 'walkthrough' || walkthroughFinished) return;

    // 1단계(로그인): 미로그인으로 시작했다가 로그인 완료되면 1초 후 2단계 이동
    if (currentStep.id === 'login' && !guideInteractiveState.startedLoggedIn && loggedIn) {
      triggerAutoAdvance('로그인 확인됨', 1);
      return;
    }

    // 2단계(프로젝트 준비): 새 프로젝트가 실제 생성되어 열렸을 때만 완료 (취소 시 미완료, E4)
    if (currentStep.id === 'project' && curSession) {
      const createdNew =
        curSession.name !== guideInteractiveState.baselineProjectName &&
        !guideInteractiveState.baselineProjectList.includes(curSession.name);
      if (createdNew) {
        guideInteractiveState.adoptPracticeProject(
          curSession.name,
          readFrontPrompt(curSession),
          curSession.getScenes('scene').map((s) => s.name),
          taskQueueService.pendingImageCount(),
        );
        triggerAutoAdvance('프로젝트 준비 완료', 2);
        return;
      }
    }

    // 4단계(새 씬 추가): 새 씬이 실제로 생겼을 때만 연습 씬으로 고정하고 1초 후 5단계로 이동 (취소 시 미완료)
    if (currentStep.id === 'add-scene' && curSession) {
      const added = sceneNames.find((n) => !guideInteractiveState.baselineSceneNames.includes(n));
      if (added) {
        const addedScene = scenes.find((s) => s.name === added);
        const outCount = addedScene ? gameService.getOutputs(curSession, addedScene).length : 0;
        guideInteractiveState.setPracticeScene(added, outCount);
        triggerAutoAdvance('새 씬 추가 완료', 4);
        return;
      }
    }

    // 6단계(예약·생성): 이번 연습 대상 씬의 생성이 시작·완료되었는지 추적 (타 씬 완료 제외, E6)
    if (currentStep.id === 'queue-generate' && curSession && practiceScene) {
      if (targetSceneQueueCount > 0 && isQueueRunning) {
        guideInteractiveState.markGenerationTriggered();
      }
      if (targetOutputCount > guideInteractiveState.baselineOutputCount) {
        triggerAutoAdvance('이미지 생성 완료', 6);
      }
    }
  }, [
    mode,
    walkthroughFinished,
    currentStep.id,
    loggedIn,
    curSession,
    sceneNames.join('|'),
    practiceScene,
    targetSceneQueueCount,
    isQueueRunning,
    targetOutputCount,
    queueTick,
    triggerAutoAdvance,
  ]);

  // 현재 따라하기 단계의 서브 타깃 및 안내 문구 계산
  const walkthroughSubTarget: GuideTargetId | null =
    mode === 'walkthrough' && !walkthroughFinished
      ? guard.kind === 'project-switched' || guard.kind === 'scene-missing'
        ? null
        : resolveWalkthroughSubTarget(currentStep.id, {
            editorOpen,
            resultViewerOpen,
            hasPracticeScene: !!guideInteractiveState.practiceSceneName,
            samples,
            sceneQueueCount: targetSceneQueueCount,
          })
      : null;

  useEffect(() => {
    if (mode === 'walkthrough') {
      guideInteractiveState.setWalkthroughActiveTarget(walkthroughSubTarget);
    }
  }, [mode, walkthroughSubTarget]);

  const effectiveTargetId = mode === 'locate' ? locateTargetId : walkthroughSubTarget;

  // ── DOM 측정 및 폴백 해석 (S2·S3 공용) ──
  const measure = useCallback(
    (allowScroll: boolean) => {
      if (mode === 'idle') {
        activeTargetElRef.current = null;
        scrolledForElRef.current = null;
        setBox(null);
        setOffscreen(null);
        return;
      }
      if (mode === 'walkthrough') {
        const isEdOpen = !!findVisibleBySelector('[data-guide-target="scene-editor-middle-prompt"]');
        const isResOpen = !!findVisibleBySelector('[data-guide-target="result-download-button"]');
        setEditorOpen((prev) => (prev === isEdOpen ? prev : isEdOpen));
        setResultViewerOpen((prev) => (prev === isResOpen ? prev : isResOpen));
      }
      if (
        (mode === 'locate' && locateCompleted) ||
        (mode === 'walkthrough' && walkthroughFinished) ||
        !effectiveTargetId
      ) {
        activeTargetElRef.current = null;
        scrolledForElRef.current = null;
        setBox(null);
        setOffscreen(null);
        return;
      }

      const meta = GUIDE_TARGETS[effectiveTargetId];
      setActiveLabel(meta.label);

      const plan = resolveGuideTargetPlan(effectiveTargetId, {
        hasSession,
        isMobile,
        uiToolbar,
      });

      let targetEl: HTMLElement | null = null;
      let message = meta.hint;
      let reachedFinal = false;

      if (plan.kind === 'hidden') {
        message = plan.message;
      } else if (plan.kind === 'overflow') {
        message = plan.message;
        targetEl = findVisibleBySelector(plan.fallbackSelector);
      } else if (plan.kind === 'prerequisite') {
        message = plan.message;
        if (plan.fallbackTargetId) {
          targetEl = findVisibleBySelector(`[data-guide-target="${plan.fallbackTargetId}"]`);
        }
      } else {
        targetEl = findVisibleBySelector(`[data-guide-target="${effectiveTargetId}"]`);
        if (targetEl) {
          reachedFinal = true;
        } else if (meta.fallbackTargetId) {
          targetEl = findVisibleBySelector(`[data-guide-target="${meta.fallbackTargetId}"]`);
          if (meta.fallbackHint) message = meta.fallbackHint;
        }
        if (!targetEl) {
          message = `현재 화면에서 「${meta.label}」 위치를 찾을 수 없습니다. 해당 탭이나 창을 연 뒤 다시 확인하세요.`;
        }
      }

      activeTargetElRef.current = targetEl;
      setIsFinalTarget(reachedFinal);
      setStatusMessage(message);

      if (!targetEl) {
        scrolledForElRef.current = null;
        setBox(null);
        setOffscreen(null);
        return;
      }

      const bounds = getScrollClipBounds(targetEl);
      let r = targetEl.getBoundingClientRect();
      const clipped =
        r.top < bounds.top + 12 ||
        r.bottom > bounds.bottom - 12 ||
        r.left < bounds.left + 12 ||
        r.right > bounds.right - 12;

      // 새 대상이 화면·스크롤 컨테이너 바깥에 있으면 최초 1회 즉시 중앙으로 순간 스크롤 보정한다.
      if (clipped && (allowScroll || scrolledForElRef.current !== targetEl)) {
        scrolledForElRef.current = targetEl;
        targetEl.scrollIntoView({ behavior: 'auto', block: 'center', inline: 'center' });
        r = targetEl.getBoundingClientRect();
      } else if (!clipped) {
        scrolledForElRef.current = targetEl;
      }

      if (r.width <= 0 || r.height <= 0) {
        setBox(null);
        setOffscreen(null);
        return;
      }

      // 스크롤 보정 이후에도(또는 사용자가 직접 스크롤해) 화면 바깥에 있으면 방향 화살표로 안내한다.
      const outDir = detectOffscreenDirection(r, bounds);
      if (outDir) {
        setBox(null);
        setOffscreen(computeOffscreenIndicator(outDir, r, bounds));
        return;
      }

      setOffscreen(null);
      const pad = 4;
      setBox({
        left: Math.max(2, r.left - pad),
        top: Math.max(2, r.top - pad),
        width: Math.min(window.innerWidth - 4, r.width + pad * 2),
        height: Math.min(window.innerHeight - 4, r.height + pad * 2),
      });
    },
    [mode, locateCompleted, walkthroughFinished, effectiveTargetId, hasSession, uiToolbar],
  );

  useEffect(() => {
    if (
      mode === 'idle' ||
      (mode === 'locate' && locateCompleted) ||
      (mode === 'walkthrough' && walkthroughFinished)
    ) {
      scrolledForElRef.current = null;
      setBox(null);
      setOffscreen(null);
      return;
    }
    scrolledForElRef.current = null;
    let raf2 = 0;
    const raf1 = requestAnimationFrame(() => {
      measure(true);
      raf2 = requestAnimationFrame(() => measure(false));
    });
    const onReflow = () => measure(false);
    window.addEventListener('resize', onReflow);
    window.addEventListener('scroll', onReflow, true);
    window.visualViewport?.addEventListener('resize', onReflow);
    const timer = window.setInterval(() => measure(false), 350);
    return () => {
      cancelAnimationFrame(raf1);
      cancelAnimationFrame(raf2);
      window.removeEventListener('resize', onReflow);
      window.removeEventListener('scroll', onReflow, true);
      window.visualViewport?.removeEventListener('resize', onReflow);
      window.clearInterval(timer);
    };
  }, [mode, locateCompleted, walkthroughFinished, effectiveTargetId, measure]);

  if (mode === 'idle') return null;
  if (mode === 'locate' && !locateTargetId) return null;

  const resolvedLayout = resolveLayout(layoutTemplate, isMobile);
  const showVisualHighlight =
    mode === 'locate' ? !locateCompleted && !!box : !walkthroughFinished && !!box;
  const targetNearTop = showVisualHighlight && !!box && box.top < 72;
  const targetNearBottom =
    showVisualHighlight && !!box && box.top + box.height > window.innerHeight - 108;
  const preferBottom = isMobile || resolvedLayout.sessionSelectTop || targetNearTop;
  const placeAtBottom = preferBottom && !targetNearBottom;

  const barPosClass = placeAtBottom
    ? 'bottom-3 left-1/2 -translate-x-1/2'
    : targetNearTop
      ? 'bottom-3 left-1/2 -translate-x-1/2'
      : 'top-2 left-1/2 -translate-x-1/2';

  // 대상 중심을 기준으로 아주 옅게만 어두워지는 방사형 비네트(최대 24%).
  const vignetteStyle = (() => {
    if (!showVisualHighlight || !box) return undefined;
    const cx = Math.round(box.left + box.width / 2);
    const cy = Math.round(box.top + box.height / 2);
    const halfDiag = Math.hypot(box.width / 2, box.height / 2);
    const rClear = Math.round(Math.max(56, halfDiag + 28));
    const rSoft = rClear + 180;
    const rMid = rClear + 440;
    const rFar = rClear + 820;
    return {
      background: `radial-gradient(circle at ${cx}px ${cy}px, rgba(0,0,0,0) 0px, rgba(0,0,0,0) ${rClear}px, rgba(0,0,0,0.07) ${rSoft}px, rgba(0,0,0,0.16) ${rMid}px, rgba(0,0,0,0.22) ${rFar}px, rgba(0,0,0,0.24) 100%)`,
    };
  })();

  // ── 따라하기 단계별 안내 문구 및 진행 버튼 핸들러 ──
  const getWalkthroughMessage = (): string => {
    if (guard.kind !== 'ok') return guard.message;
    switch (currentStep.id) {
      case 'login':
        return loggedIn
          ? '이미 로그인되어 있습니다. 다음 단계로 넘어가세요.'
          : '환경설정 → 로그인 탭에서 NovelAI API 토큰을 연결하세요.';
      case 'project':
        return `신규 프로젝트를 눌러 「${guideInteractiveState.recommendedProjectName}」 이름으로 만들거나, 열린 프로젝트에서 이어가세요.`;
      case 'upper-prompt':
        return '상위 프롬프트에 공통 외형·화풍 태그를 적으세요. 오른쪽 예시 복사로 바로 붙여넣을 수 있습니다.';
      case 'add-scene':
        return `새 씬 카드나 씬 추가를 눌러 「${guideInteractiveState.recommendedSceneName}」 씬을 만드세요. 기존 씬을 그대로 써도 됩니다.`;
      case 'scene-edit':
        if (editorOpen) {
          return '중간 프롬프트에 표정·동작 태그를 적은 뒤 편집 창을 닫고 다음을 누르세요.';
        }
        return practiceScene
          ? `「${practiceScene.name}」 카드의 씬 편집 버튼을 눌러 중간 프롬프트 입력 화면을 여세요.`
          : '대상 씬 카드의 씬 편집 버튼을 눌러 중간 프롬프트 입력 화면을 여세요.';
      case 'queue-generate':
        if (editorOpen) {
          return '먼저 열려 있는 씬 편집 창을 닫은 뒤 카드의 예약 추가를 진행하세요.';
        }
        if (targetSceneQueueCount > 0) {
          return '예약 수가 1인지 확인하고 생성 시작을 누르세요. 비용을 쓰지 않으려면 건너뛸 수 있습니다.';
        }
        if (samples !== 1) {
          return '먼저 하단 생성 개수를 1로 맞춘 뒤 대상 카드의 예약 추가를 누르세요.';
        }
        return '대상 카드의 예약 추가를 한 번 눌러 1장을 예약하세요. 비용 없이 건너뛸 수도 있습니다.';
      case 'view-result':
        return resultViewerOpen
          ? '이미지를 확인했습니다. 다운로드 버튼 위치를 확인한 뒤 따라하기 완료를 누르세요.'
          : '씬 카드 본문을 눌러 결과 목록을 열어 보세요. 기존 이미지로도 연습할 수 있습니다.';
    }
  };

  const walkthroughTypingReady =
    (currentStep.id === 'upper-prompt' &&
      frontPrompt.trim().length > 0 &&
      frontPrompt !== guideInteractiveState.baselineFrontPrompt) ||
    (currentStep.id === 'scene-edit' && targetMiddlePrompt.trim().length > 0);

  const handleWalkthroughNext = () => {
    clearAutoAdvance();
    if (currentStep.id === 'project' && curSession && !guideInteractiveState.practiceProjectName) {
      guideInteractiveState.adoptPracticeProject(
        curSession.name,
        readFrontPrompt(curSession),
        sceneNames,
        pendingQueueCount,
      );
    }
    if (currentStep.id === 'add-scene' && curSession && !guideInteractiveState.practiceSceneName) {
      const chosen = practiceScene;
      if (chosen) {
        guideInteractiveState.setPracticeScene(
          chosen.name,
          gameService.getOutputs(curSession, chosen).length,
        );
      }
    }
    if (currentStep.id === 'scene-edit' && curSession) {
      guideInteractiveState.prepareQueueStep(pendingQueueCount, targetOutputCount);
    }
    if (currentStep.id === 'view-result') {
      guideInteractiveState.markWalkthroughFinished();
      return;
    }
    guideInteractiveState.goToWalkthroughStep(stepIndex + 1);
  };

  const handleWalkthroughPrev = () => {
    clearAutoAdvance();
    guideInteractiveState.goToWalkthroughStep(stepIndex - 1);
  };

  const handleCopyExample = () => {
    const text = currentStep.exampleText;
    if (!text) return;
    navigator.clipboard?.writeText(text).catch(() => {});
    setCopiedExample(true);
    window.setTimeout(() => setCopiedExample(false), 1500);
  };

  const handleAdoptSwitchedProject = () => {
    if (!curSession) return;
    guideInteractiveState.adoptPracticeProject(
      curSession.name,
      readFrontPrompt(curSession),
      sceneNames,
      pendingQueueCount,
    );
  };

  const isWarnBar =
    mode === 'walkthrough' && !walkthroughFinished && guard.kind !== 'ok';
  const isGreenBar =
    (mode === 'locate' && locateCompleted) ||
    (mode === 'walkthrough' && (walkthroughFinished || !!stepFlash));

  return (
    <>
      {/* 아주 옅은 시선 유도 비네트 — 완료 시 즉시 걷어 낸다 */}
      {showVisualHighlight && vignetteStyle && (
        <div
          aria-hidden="true"
          data-guide-spotlight-vignette=""
          className="fixed inset-0 z-[var(--z-edit-overlay)] pointer-events-none transition-opacity duration-150"
          style={vignetteStyle}
        />
      )}

      {/* 비차단 대상 강조 링 + 수렴·확산 2중 파형 */}
      {showVisualHighlight && box && (
        <div
          aria-hidden="true"
          data-guide-spotlight-ring=""
          className="fixed z-[var(--z-edit-overlay)] pointer-events-none rounded-lg border-[2.5px] border-[var(--c-link)] shadow-[0_0_0_4px_var(--c-selected-bg),0_0_16px_var(--c-link)] transition-[left,top,width,height] duration-150"
          style={{
            left: box.left,
            top: box.top,
            width: box.width,
            height: box.height,
          }}
        >
          <span className="guide-beacon-in" />
          <span className="guide-beacon-out" />
        </div>
      )}

      {/* 대상이 화면·스크롤 컨테이너 바깥에 있을 때 방향 화살표 + 즉시 이동 버튼 */}
      {!locateCompleted && !walkthroughFinished && offscreen && (
        <button
          type="button"
          data-guide-offscreen-arrow={offscreen.dir}
          onClick={() => {
            activeTargetElRef.current?.scrollIntoView({
              behavior: 'smooth',
              block: 'center',
              inline: 'center',
            });
          }}
          style={{ left: offscreen.left, top: offscreen.top }}
          className="titlebar-no-drag fixed -translate-x-1/2 z-[var(--z-edit-overlay)] pointer-events-auto btn-solid-sky rounded-full shadow-xl px-3.5 py-1.5 text-[13px] font-semibold inline-flex items-center gap-1.5 whitespace-nowrap animate-bounce"
        >
          {offscreen.dir === 'up' && <FaArrowUp size={12} aria-hidden="true" />}
          {offscreen.dir === 'down' && <FaArrowDown size={12} aria-hidden="true" />}
          {offscreen.dir === 'left' && <FaArrowLeft size={12} aria-hidden="true" />}
          {offscreen.dir === 'right' && <FaArrowRight size={12} aria-hidden="true" />}
          <span>
            {offscreen.dir === 'up'
              ? `위에 「${activeLabel}」 있음 · 이동`
              : offscreen.dir === 'down'
                ? `아래에 「${activeLabel}」 있음 · 이동`
                : offscreen.dir === 'left'
                  ? `왼쪽에 「${activeLabel}」 있음 · 이동`
                  : `오른쪽에 「${activeLabel}」 있음 · 이동`}
          </span>
        </button>
      )}

      {/* 적응형 위치 보기 / 따라하기 제어 바 (titlebar-no-drag 필수, 말줄임 없이 자연 줄바꿈) */}
      <div
        role="status"
        aria-live="polite"
        data-guide-overlay-bar=""
        data-guide-mode={mode}
        data-guide-bar-pos={placeAtBottom ? 'bottom' : 'top'}
        data-guide-completed={isGreenBar ? '' : undefined}
        className={
          `titlebar-no-drag fixed ${barPosClass} z-[var(--z-edit-overlay)] pointer-events-auto ` +
          'max-w-[min(94vw,56rem)] rounded-2xl sm:rounded-full border-2 bg-[var(--c-surface-2)] text-default shadow-2xl px-4 py-2 flex flex-wrap sm:flex-nowrap items-center gap-x-3 gap-y-1.5 ' +
          (isGreenBar
            ? 'border-[var(--c-green-bg)]'
            : isWarnBar
              ? 'border-[var(--c-yellow-bg)]'
              : 'border-[var(--c-link)]/60')
        }
      >
        {mode === 'locate' ? (
          <>
            {locateCompleted ? (
              <>
                <span className="inline-flex items-center gap-1.5 text-[13.5px] font-bold text-green-600 dark:text-teal-400 flex-none whitespace-nowrap">
                  <FaCheckCircle size={15} aria-hidden="true" />
                  <span>확인 완료</span>
                </span>
                <span className="text-[13.5px] font-medium text-default break-keep leading-snug min-w-0 flex-1">
                  「{activeLabel}」 위치 확인을 마쳤습니다.
                </span>
              </>
            ) : (
              <>
                <span className="inline-flex items-center gap-1.5 text-[13.5px] font-bold text-link flex-none whitespace-nowrap">
                  <FaCrosshairs size={14} aria-hidden="true" />
                  <span>{activeLabel}</span>
                </span>
                <span className="text-[13.5px] font-medium text-default break-keep leading-snug min-w-0 flex-1">
                  {statusMessage}
                </span>
              </>
            )}
            <div className="flex items-center gap-1.5 flex-none ml-auto">
              {!locateCompleted && isFinalTarget ? (
                <button
                  type="button"
                  onClick={handleReturnToGuide}
                  className="titlebar-no-drag btn-solid-green rounded-full px-3.5 py-1.5 text-[13px] font-semibold inline-flex items-center gap-1.5 whitespace-nowrap"
                >
                  <FaCheck size={12} aria-hidden="true" />
                  <span>완료</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handleReturnToGuide}
                  className="titlebar-no-drag btn-solid-sky rounded-full px-3.5 py-1.5 text-[13px] font-semibold inline-flex items-center gap-1.5 whitespace-nowrap"
                >
                  <FaBookOpen size={13} aria-hidden="true" />
                  <span>설명서로</span>
                </button>
              )}
              <button
                type="button"
                onClick={handleCancel}
                aria-label="위치 안내 종료"
                title="위치 안내 종료"
                className="titlebar-no-drag btn-ghost rounded-full p-1.5 text-muted hover:text-default"
              >
                <FaTimes size={15} aria-hidden="true" />
              </button>
            </div>
          </>
        ) : walkthroughFinished ? (
          <>
            <span className="inline-flex items-center gap-1.5 text-[13.5px] font-bold text-green-600 dark:text-teal-400 flex-none whitespace-nowrap">
              <FaCheckCircle size={15} aria-hidden="true" />
              <span>1파트 따라하기 완료</span>
            </span>
            <span className="text-[13.5px] font-medium text-default break-keep leading-snug min-w-0 flex-1">
              기본 작업 흐름을 모두 확인했습니다. 만든 연습 프로젝트는 자유롭게 유지하거나 삭제할 수 있습니다.
            </span>
            <div className="flex items-center gap-1.5 flex-none ml-auto">
              <button
                type="button"
                onClick={handleReturnToGuide}
                className="titlebar-no-drag btn-solid-sky rounded-full px-3.5 py-1.5 text-[13px] font-semibold inline-flex items-center gap-1.5 whitespace-nowrap"
              >
                <FaBookOpen size={13} aria-hidden="true" />
                <span>설명서로</span>
              </button>
              <button
                type="button"
                onClick={handleCancel}
                aria-label="따라하기 종료"
                title="따라하기 종료"
                className="titlebar-no-drag btn-ghost rounded-full p-1.5 text-muted hover:text-default"
              >
                <FaTimes size={15} aria-hidden="true" />
              </button>
            </div>
          </>
        ) : (
          <>
            <span className="inline-flex items-center gap-1.5 text-[13px] font-bold flex-none whitespace-nowrap">
              {stepFlash ? (
                <span className="inline-flex items-center gap-1.5 text-green-600 dark:text-teal-400">
                  <FaCheckCircle size={14} aria-hidden="true" />
                  <span>{stepFlash}</span>
                </span>
              ) : isWarnBar ? (
                <span className="inline-flex items-center gap-1.5 text-amber-600 dark:text-amber-400">
                  <FaExclamationTriangle size={13} aria-hidden="true" />
                  <span className="tabular-nums">
                    {stepIndex + 1}/{PART1_WALKTHROUGH_STEPS.length}
                  </span>
                  <span>주의</span>
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 text-link">
                  <FaPlay size={10} aria-hidden="true" />
                  <span className="tabular-nums">
                    {stepIndex + 1}/{PART1_WALKTHROUGH_STEPS.length}
                  </span>
                  <span>{currentStep.title}</span>
                </span>
              )}
              {guideInteractiveState.startedLoggedIn && stepIndex === 1 && !stepFlash && (
                <span className="rounded-full bg-[var(--c-selected-bg)] text-link px-2 py-0.5 text-[11px] font-semibold">
                  로그인 확인됨
                </span>
              )}
              {walkthroughTypingReady && !stepFlash && (
                <span className="rounded-full bg-[var(--c-green-bg)] text-[var(--c-green-fg)] px-2 py-0.5 text-[11px] font-semibold">
                  입력 확인
                </span>
              )}
            </span>

            <span className="text-[13.5px] font-medium text-default break-keep leading-snug min-w-0 flex-1">
              {getWalkthroughMessage()}
            </span>

            <div className="flex items-center gap-1.5 flex-none ml-auto flex-wrap justify-end">
              {currentStep.exampleText &&
                guard.kind === 'ok' &&
                (currentStep.id !== 'scene-edit' || editorOpen) && (
                  <button
                    type="button"
                    onClick={handleCopyExample}
                    className="titlebar-no-drag btn-neutral text-default rounded-full border line-color px-2.5 py-1 text-[12px] font-medium inline-flex items-center gap-1 whitespace-nowrap"
                  >
                    <FaCopy size={11} aria-hidden="true" />
                    <span>{copiedExample ? '복사됨' : '예시 복사'}</span>
                  </button>
                )}

              {guard.kind === 'project-switched' && curSession && (
                <button
                  type="button"
                  onClick={handleAdoptSwitchedProject}
                  className="titlebar-no-drag btn-solid-sky rounded-full px-3 py-1.5 text-[12.5px] font-semibold whitespace-nowrap"
                >
                  이 프로젝트로 이어가기
                </button>
              )}

              {guard.kind === 'scene-missing' && (
                <button
                  type="button"
                  onClick={() => guideInteractiveState.goToWalkthroughStep(3)}
                  className="titlebar-no-drag btn-solid-sky rounded-full px-3 py-1.5 text-[12.5px] font-semibold whitespace-nowrap"
                >
                  4단계로
                </button>
              )}

              {stepIndex > 0 && guard.kind !== 'project-switched' && (
                <button
                  type="button"
                  onClick={handleWalkthroughPrev}
                  aria-label="이전 단계"
                  className="titlebar-no-drag btn-neutral text-default rounded-full px-2.5 py-1.5 text-[12.5px] font-medium inline-flex items-center gap-1 whitespace-nowrap"
                >
                  <FaArrowLeft size={10} aria-hidden="true" />
                  <span>이전</span>
                </button>
              )}

              {guard.kind !== 'project-switched' && (
                <button
                  type="button"
                  onClick={handleWalkthroughNext}
                  className={
                    'titlebar-no-drag rounded-full px-3 py-1.5 text-[12.5px] font-semibold inline-flex items-center gap-1 whitespace-nowrap ' +
                    (currentStep.id === 'view-result' ? 'btn-solid-green' : 'btn-solid-sky')
                  }
                >
                  {currentStep.id === 'view-result' ? (
                    <>
                      <FaCheck size={11} aria-hidden="true" />
                      <span>따라하기 완료</span>
                    </>
                  ) : (
                    <>
                      <span>
                        {currentStep.id === 'project' && curSession
                          ? '현재 프로젝트로 계속'
                          : currentStep.id === 'add-scene' && scenes.length > 0
                            ? '기존 씬으로 계속'
                            : currentStep.id === 'queue-generate'
                              ? '생성 없이 건너뛰기'
                              : '다음'}
                      </span>
                      <FaArrowRight size={10} aria-hidden="true" />
                    </>
                  )}
                </button>
              )}

              <button
                type="button"
                onClick={handleReturnToGuide}
                aria-label="설명서로 돌아가기"
                title="설명서로 돌아가기"
                className="titlebar-no-drag btn-ghost rounded-full p-1.5 text-link hover:text-default"
              >
                <FaBookOpen size={14} aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={handleCancel}
                aria-label="따라하기 종료"
                title="따라하기 종료"
                className="titlebar-no-drag btn-ghost rounded-full p-1.5 text-muted hover:text-default"
              >
                <FaTimes size={15} aria-hidden="true" />
              </button>
            </div>
          </>
        )}
      </div>
    </>
  );
});
