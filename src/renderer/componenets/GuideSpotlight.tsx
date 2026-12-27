// 사용 설명서 위치 보기(S2) 및 1파트 따라하기(S3) 오버레이.
// EditModeShell.tsx 선례와 같이 data-guide-target 표식의 live rect를 읽어
// 클릭을 막지 않는(pointer-events-none) 옅은 비네트·2중 파형·강조 링과 적응형 안내 바를 띄운다.
// - 층위: --z-edit-overlay(2300) = 환경설정/씬 편집 모달(2000)·드로어(2100) 위, 확인창(5100)·토스트(5000)·툴팁(9000) 아래.
// - 안내·취소 바 배치: PC 기본은 상단 바 중앙(titlebar-no-drag 필수), 컴팩트(sessionSelectTop)·모바일·상단 대상 강조 시 하단 중앙.
// - Esc 처리: 위치 보기 진행 중에만 backStackService 등록, 따라하기와 완료 배너는 열린 모달 닫기를 방해하지 않도록 백스택 비점유.
import { observer } from 'mobx-react-lite';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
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
  FaDownload,
  FaExclamationTriangle,
  FaFolderOpen,
  FaPlay,
  FaTimes,
} from 'react-icons/fa';
import { gameService, isMobile, loginService, promptService, taskQueueService } from '../models';
import { appState } from '../models/AppService';
import { backStackService } from '../models/BackStackService';
import {
  detectOffscreenDirection,
  evaluateImportWalkthroughGuard,
  evaluateWalkthroughGuard,
  GUIDE_TARGETS,
  GuideClipBounds,
  GuideFallbackContext,
  guideInteractiveState,
  GuideTargetId,
  ImportWalkthroughGuardResult,
  ImportWalkthroughStepId,
  OffscreenDirection,
  pickGuideScene,
  recentGuideScene,
  resolveGuideTargetPlan,
  resolveImportWalkthroughSubTarget,
  resolveWalkthroughSubTarget,
  shouldAutoAdvanceOnModalClose,
  WalkthroughGuardResult,
  WalkthroughStepId,
} from '../models/guideInteractive';
import {
  downloadGuideSamplePreset,
  importGuideSamplePreset,
} from '../models/guideSamplePreset';
import { resolveLayout } from '../models/layoutTemplates';
import { combinationCount } from '../models/PromptService';
import type { GenericScene, Scene, Session } from '../models/types';

interface HighlightBox {
  left: number;
  top: number;
  width: number;
  height: number;
  barHeight: number;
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

function findVisibleBySelector(selector: string, root: ParentNode = document): HTMLElement | null {
  const nodes = root.querySelectorAll<HTMLElement>(selector);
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

const promptTargets = new Set<GuideTargetId>([
  'preset-select', 'new-preset', 'preset-upper-prompt', 'prompt-syntax',
  'character-prompt', 'character-reference', 'vibe-editor',
]);

// 실제 배치에서 먼저 눌러야 하는 버튼만 반환한다. 중간 버튼으로 위치 확인을 완료하지 않는다.
function guideEntry(
  id: GuideTargetId, ctx: GuideFallbackContext, needsGenerationTab: boolean,
  selecting: boolean, hasCardTarget: boolean,
) {
  const find = findVisibleBySelector;
  const entry = (el: HTMLElement | null, message: string) => ({ el, message });
  const meta = GUIDE_TARGETS[id];
  const direct = find(`[data-guide-target="${id}"]`);
  if (direct && meta.fallbackTargetId === 'scene-card-edit') return null;
  const sheet = find('[data-v2-sheet]');
  const handle = sheet && find('[data-guide-prompt-handle]', sheet);
  const toggle = find('[data-guide-open-prompt]');
  const companion = meta.toolbarId && Object.values(ctx.companionSlots ?? {})
    .some((ids) => ids.includes(meta.toolbarId!));
  const prompt = promptTargets.has(id) || companion;
  if (sheet && sheet.dataset.v2Sheet !== 'peek' && !prompt && !sheet.contains(direct)) {
    return entry(handle, '프롬프트 시트를 아래로 내려 닫으세요.');
  }
  if (!prompt && toggle?.dataset.guideOpenPrompt === 'opened') {
    return entry(find('[data-guide-back]'), '프롬프트 창을 닫으세요.');
  }
  const generationTab = () => entry(find('[data-guide-target="image-generation-tab"]'), '먼저 이미지생성 탭을 여세요.');
  if (needsGenerationTab) return generationTab();
  if (prompt && ctx.hasSession && !direct) {
    if (sheet?.dataset.v2Sheet === 'peek') return entry(handle, '하단 프롬프트 시트를 펼치세요.');
    if (sheet?.dataset.v2Sheet === 'half') return entry(handle, '손잡이를 한 번 더 눌러 시트를 끝까지 펼치세요.');
    if (toggle?.dataset.guideOpenPrompt === 'panel') return entry(toggle, '화살표를 눌러 프롬프트 패널을 펼치세요.');
    if (toggle?.dataset.guideOpenPrompt === 'classic') return entry(toggle, '프롬프트 열기를 누르세요.');
    if (ctx.isMobile && !sheet && !toggle) return generationTab();
  }
  const view = find('[data-guide-scene-view]');
  const moreFor = (tool: string) => {
    const container = find(`[data-guide-more-tools~="${tool}"]`);
    return container?.matches('button') ? container :
      container && find('[data-v2-main-row="main"] [data-v2-slot="more"]', container);
  };
  const exitSelection = () => {
    const done = find('[data-v2-main-row="select"] [data-v2-slot="select-end"]');
    const toggleSelection = find('[data-toolbar-toggle="multi-select"]');
    return entry(done ?? toggleSelection ?? moreFor('multi-select'), done
      ? '완료를 눌러 다중 선택을 해제하세요.'
      : toggleSelection ? '선택 버튼을 눌러 다중 선택을 해제하세요.' : '다중 선택을 해제하거나 뒤로 가세요.');
  };
  const card = meta.generationScope === 'card' || meta.generationScope === 'result';
  if (view && view.dataset.guideSceneView !== 'cards' && (card || (id === 'add-scene' && !direct))) {
    const control = find('[data-guide-target="scene-view-mode"]');
    if (control) return entry(control, '보기 방식에서 씬 카드를 선택하세요.');
    const more = moreFor('scene-view-mode');
    if (more) return entry(more, '더보기를 열고 보기 방식에서 씬 카드를 선택하세요.');
    const plan = resolveGuideTargetPlan('scene-view-mode', ctx);
    return entry(null, plan.kind === 'hidden' ? plan.message : '보기 방식을 씬 카드로 바꾸세요.');
  }
  if (selecting && (id === 'scene-card-body' || meta.generationScope === 'result' ||
      (id === 'add-scene' && !direct))) return exitSelection();
  if ((card && hasCardTarget && !find('[data-guide-target="scene-card-body"]')) ||
      (id === 'add-scene' && !direct)) {
    const clear = find('[data-guide-clear-search]');
    if (clear) return entry(clear, '검색어를 지워 씬 목록을 다시 표시하세요.');
  }
  if (direct || !meta.toolbarId) return null;
  const more = moreFor(meta.toolbarId);
  if (more) return entry(more, `더보기를 열고 ${meta.label} 버튼을 찾으세요.`);
  if (selecting && find(`[data-v2-bottom][data-guide-more-tools~="${meta.toolbarId}"]`)) return exitSelection();
  if (meta.toolbarArea === 'scene' && !view && ctx.hasSession) return generationTab();
  const shelf = find('[data-guide-project-shelf][aria-expanded="false"]');
  if (shelf && meta.toolbarArea === 'project' && resolveGuideTargetPlan(id, ctx).kind !== 'hidden') {
    return entry(shelf, '상단의 프로젝트 도구를 펼치세요.');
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

// 보조 창은 로컬 큐가 비어 있어 생성 호스트의 통계를 읽는다.
function getQueueRemaining(): number {
  if (taskQueueService.isGenerationHost) return taskQueueService.pendingImageCount();
  const { total, done } = taskQueueService.statsAllTasks();
  return Math.max(0, total - done);
}

function getSceneQueueRemaining(session: Session | undefined, scene: GenericScene | undefined): number {
  if (!session || !scene) return 0;
  const stats = taskQueueService.statsTasksFromScene(session, scene);
  return Math.max(0, stats.total - stats.done);
}

export const GuideSpotlight = observer(() =>
  guideInteractiveState.mode === 'idle' ? null : <ActiveGuideSpotlight />,
);

const ActiveGuideSpotlight = observer(() => {
  const mode = guideInteractiveState.mode;
  const locateTargetId = guideInteractiveState.targetId;
  const locateCompleted = guideInteractiveState.completed;
  const walkthroughTrack = guideInteractiveState.walkthroughTrack;
  const isImportTrack = walkthroughTrack === 'import';
  const walkthroughSteps = guideInteractiveState.currentWalkthroughSteps;
  const stepIndex = guideInteractiveState.walkthroughStepIndex;
  const walkthroughFinished = guideInteractiveState.walkthroughFinished;
  const currentStep = guideInteractiveState.currentWalkthroughStep;
  const curSession = appState.curSession;
  const hasSession = !!curSession;
  const uiToolbar = appState.uiToolbar;
  const companionSlots = appState.companionSlotsView;
  const layoutTemplate = appState.uiLayoutTemplate;
  const samples = appState.samples;
  const sceneSelectionMode = appState.sceneSelectionMode;
  const pieceEditorOpen = appState.pieceEditorOpen;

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
  const [sampleBusy, setSampleBusy] = useState<'import' | 'download' | null>(null);
  const activeTargetElRef = useRef<HTMLElement | null>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const scrolledForElRef = useRef<HTMLElement | null>(null);
  const autoAdvanceTimerRef = useRef<number | null>(null);
  /** 현재 단계에서 하위 모달·편집 창이 한 번 이상 열렸는지 기억(닫힐 때 자동 진행 판정용) */
  const seenModalOpenRef = useRef<boolean>(false);

  const clearAutoAdvance = useCallback(() => {
    if (autoAdvanceTimerRef.current !== null) {
      window.clearTimeout(autoAdvanceTimerRef.current);
      autoAdvanceTimerRef.current = null;
    }
    setStepFlash(null);
  }, []);

  useEffect(() => () => {
    if (autoAdvanceTimerRef.current !== null) window.clearTimeout(autoAdvanceTimerRef.current);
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

  // ── 로그인·대기열 변경 이벤트 구독 (따라하기 종료 시 완전 해제, E12) ──
  useEffect(() => {
    if (mode !== 'walkthrough') return;
    setLoggedIn(loginService.loggedIn);
    const onLogin = () => setLoggedIn(loginService.loggedIn);
    const events = ['progress', 'start', 'stop', 'complete'];
    const onQueue = () => {
      if (!getQueueRemaining()) guideInteractiveState.clearQueueBaseline();
      setQueueTick((n) => n + 1);
    };
    loginService.addEventListener('change', onLogin);
    events.forEach((event) => taskQueueService.addEventListener(event, onQueue));
    return () => {
      loginService.removeEventListener('change', onLogin);
      events.forEach((event) => taskQueueService.removeEventListener(event, onQueue));
    };
  }, [mode]);

  useEffect(() => {
    clearAutoAdvance();
    setCopiedExample(false);
    seenModalOpenRef.current = false;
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
  const singleComboScene: GenericScene | undefined = scenes.find(
    (s) => s.type === 'scene' && combinationCount(s as Scene) === 1,
  );
  const practiceScene: GenericScene | undefined = guideInteractiveState.practiceSceneName
    ? scenes.find((s) => s.name === guideInteractiveState.practiceSceneName)
    : isImportTrack
      ? singleComboScene ?? scenes[0]
      : scenes[0];
  const frontPrompt = readFrontPrompt(curSession);
  const targetMiddlePrompt = readSceneMiddlePrompt(practiceScene);
  const targetSceneQueueCount = getSceneQueueRemaining(curSession, practiceScene);
  const pendingQueueCount = getQueueRemaining();
  const isQueueRunning = taskQueueService.isRunning();
  const targetOutputCount =
    curSession && practiceScene ? gameService.getOutputs(curSession, practiceScene).length : 0;
  const generatedNewImage =
    mode === 'walkthrough' &&
    isImportTrack &&
    currentStep.id === 'safe-generate' &&
    targetOutputCount > guideInteractiveState.baselineOutputCount;

  // 공유 프리셋 실시간 진단 값
  const activeWorkflowType = curSession?.selectedWorkflow?.workflowType ?? 'SDImageGen';
  const presetCount = curSession?.presets?.get(activeWorkflowType)?.length ?? 0;
  const pieceGroupCount = curSession?.library?.size ?? 0;
  let pieceTotalCount = 0;
  if (curSession?.library) {
    curSession.library.forEach((lib) => {
      pieceTotalCount += lib.pieces?.length ?? 0;
    });
  }
  const targetComboCount =
    practiceScene && practiceScene.type === 'scene'
      ? combinationCount(practiceScene as Scene)
      : 1;
  const totalProjectCombos = isImportTrack
    ? scenes.reduce(
        (acc, s) => acc + (s.type === 'scene' ? combinationCount(s as Scene) : 1),
        0,
      )
    : 0;
  const missingPieces: string[] = (() => {
    if (!isImportTrack || !curSession || !practiceScene || practiceScene.type !== 'scene') {
      return [];
    }
    try {
      return promptService
        .findMissingPieces(curSession, practiceScene as Scene)
        .map((m) => `${m.library}.${m.piece}`);
    } catch {
      return [];
    }
  })();

  // 따라하기 예외 판정 (직접 만들기 E5·E6·E8 / 공유 프리셋 P1~P8)
  const guard: WalkthroughGuardResult | ImportWalkthroughGuardResult =
    mode === 'walkthrough' && !walkthroughFinished
      ? isImportTrack
        ? evaluateImportWalkthroughGuard({
            stepId: currentStep.id as ImportWalkthroughStepId,
            practiceProjectName: guideInteractiveState.practiceProjectName,
            currentProjectName: curSession?.name ?? null,
            sceneNames,
            practiceSceneName: guideInteractiveState.practiceSceneName,
            missingPieces,
            baselineQueueCount: guideInteractiveState.baselineQueueCount,
            currentQueueCount: pendingQueueCount,
            isRunning: isQueueRunning,
            targetQueueCount: targetSceneQueueCount,
            targetComboCount,
            sceneSelectionMode,
            generatedNewImage,
          })
        : evaluateWalkthroughGuard({
            stepId: currentStep.id as WalkthroughStepId,
            practiceProjectName: guideInteractiveState.practiceProjectName,
            currentProjectName: curSession?.name ?? null,
            practiceSceneName: guideInteractiveState.practiceSceneName,
            sceneNames,
            baselineQueueCount: guideInteractiveState.baselineQueueCount,
            currentQueueCount: pendingQueueCount,
            isRunning: isQueueRunning,
            targetQueueCount: targetSceneQueueCount,
            targetComboCount,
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
    if (guard.kind === 'project-switched' || guard.kind === 'scene-missing') {
      seenModalOpenRef.current = false;
      clearAutoAdvance();
      return;
    }

    // 설명서에서 예제를 바로 열면 파일 선택 단계를 건너뛴다. 안내와 카드의 대상을 일치시킨다.
    if (isImportTrack && (currentStep.id === 'inspect-scene' || currentStep.id === 'safe-generate') &&
        practiceScene && !guideInteractiveState.practiceSceneName) {
      guideInteractiveState.setPracticeScene(practiceScene.name, targetOutputCount);
    }

    // 예제 프로젝트를 먼저 연 경우 로그인 직후 세팅 확인으로 이어간다.
    if (currentStep.id === 'login' && !guideInteractiveState.startedLoggedIn && loggedIn) {
      triggerAutoAdvance('로그인 확인됨', guideInteractiveState.stepAfterLogin(curSession?.name));
      return;
    }

    // 2단계(프로젝트 준비 / 공유 파일 불러오기): 새 프로젝트가 실제 생성·불러오기되어 열렸을 때만 완료 (취소 시 미완료, E4)
    if ((currentStep.id === 'project' || currentStep.id === 'import-file') && curSession) {
      const createdNew =
        curSession.name !== guideInteractiveState.baselineProjectName &&
        !guideInteractiveState.baselineProjectList.includes(curSession.name);
      if (createdNew) {
        const importedScenes = curSession.getScenes('scene');
        guideInteractiveState.adoptPracticeProject(
          curSession.name,
          readFrontPrompt(curSession),
          importedScenes.map((s) => s.name),
          getQueueRemaining(),
        );
        if (currentStep.id === 'import-file') {
          const preferred =
            importedScenes.find(
              (s) => s.type === 'scene' && combinationCount(s as Scene) === 1,
            ) ?? importedScenes[0];
          if (preferred) {
            guideInteractiveState.setPracticeScene(
              preferred.name,
              gameService.getOutputs(curSession, preferred).length,
            );
          }
        }
        triggerAutoAdvance(
          currentStep.id === 'import-file' ? '공유 프로젝트 불러오기 완료' : '프로젝트 준비 완료',
          2,
        );
        return;
      }
    }

    // 4단계(직접 만들기 새 씬 추가): 새 씬이 실제로 생겼을 때만 연습 씬으로 고정하고 1초 후 5단계로 이동 (취소 시 미완료)
    if (!isImportTrack && currentStep.id === 'add-scene' && curSession) {
      const added = sceneNames.find((n) => !guideInteractiveState.baselineSceneNames.includes(n));
      if (added) {
        const addedScene = scenes.find((s) => s.name === added);
        const outCount = addedScene ? gameService.getOutputs(curSession, addedScene).length : 0;
        guideInteractiveState.setPracticeScene(added, outCount);
        triggerAutoAdvance('새 씬 추가 완료', 4);
        return;
      }
    }

    // 6단계(직접 만들기 예약·생성 / 공유 프리셋 안전 시험 생성): 대상 씬의 생성 시작·완료 추적
    if (
      (currentStep.id === 'queue-generate' || currentStep.id === 'safe-generate') &&
      curSession &&
      practiceScene
    ) {
      if (
        currentStep.id === 'queue-generate' &&
        targetOutputCount > guideInteractiveState.baselineOutputCount
      ) {
        triggerAutoAdvance('이미지 생성 완료', 6);
        return;
      }
    }

    // 하위 모달·편집 창을 여는 단계: 한 번 연 뒤 닫을 때 다음 단계로 자동 진행(순환 교착 방지)
    if (guard.kind === 'ok') {
      if (currentStep.id === 'inspect-pieces') {
        if (pieceEditorOpen) {
          seenModalOpenRef.current = true;
        } else if (shouldAutoAdvanceOnModalClose(seenModalOpenRef.current, pieceEditorOpen)) {
          seenModalOpenRef.current = false;
          triggerAutoAdvance('프롬프트 조각 확인 완료', stepIndex + 1);
          return;
        }
      } else if (currentStep.id === 'inspect-scene' || currentStep.id === 'scene-edit') {
        if (editorOpen) {
          seenModalOpenRef.current = true;
        } else if (shouldAutoAdvanceOnModalClose(seenModalOpenRef.current, editorOpen)) {
          seenModalOpenRef.current = false;
          guideInteractiveState.prepareQueueStep(pendingQueueCount, targetOutputCount);
          triggerAutoAdvance(
            currentStep.id === 'inspect-scene' ? '씬 구성 확인 완료' : '씬 편집 완료',
            stepIndex + 1,
          );
          return;
        }
      } else if (
        currentStep.id === 'view-result' ||
        (currentStep.id === 'safe-generate' && generatedNewImage)
      ) {
        if (resultViewerOpen) {
          seenModalOpenRef.current = true;
        } else if (shouldAutoAdvanceOnModalClose(seenModalOpenRef.current, resultViewerOpen)) {
          seenModalOpenRef.current = false;
          triggerAutoAdvance('결과 확인 완료', walkthroughSteps.length);
          return;
        }
      }
    }
  }, [
    mode,
    walkthroughFinished,
    isImportTrack,
    currentStep.id,
    stepIndex,
    walkthroughSteps.length,
    guard.kind,
    loggedIn,
    curSession,
    sceneNames.join('|'),
    practiceScene,
    pieceEditorOpen,
    editorOpen,
    resultViewerOpen,
    generatedNewImage,
    pendingQueueCount,
    targetSceneQueueCount,
    isQueueRunning,
    targetOutputCount,
    queueTick,
    triggerAutoAdvance,
    clearAutoAdvance,
  ]);

  // 현재 따라하기 단계의 서브 타깃 및 안내 문구 계산
  const walkthroughSubTarget = ((): GuideTargetId | null => {
    if (mode !== 'walkthrough' || walkthroughFinished) return null;
    if (guard.kind === 'combo-count') {
      return editorOpen ? 'scene-editor-combo' : 'scene-card-edit';
    }
    if (guard.kind === 'selection-mode') return 'scene-card-body';
    if (guard.kind !== 'ok' && guard.kind !== 'no-scenes') return null;
    // 한 종으로 맞춰도 편집 창을 닫기 전에는 뒤쪽의 예약·실행 버튼을 가리키지 않는다.
    if (editorOpen && (currentStep.id === 'queue-generate' || currentStep.id === 'safe-generate')) return null;
    const env = { editorOpen, resultViewerOpen, samples, sceneQueueCount: targetSceneQueueCount };
    return isImportTrack
      ? resolveImportWalkthroughSubTarget(currentStep.id as ImportWalkthroughStepId, {
          ...env, presetCount, hasFrontPrompt: !!frontPrompt.trim(), hasAnyScene: scenes.length > 0, generatedNewImage,
        })
      : resolveWalkthroughSubTarget(currentStep.id as WalkthroughStepId, {
          ...env, hasPracticeScene: !!guideInteractiveState.practiceSceneName,
        });
  })();

  useEffect(() => {
    if (mode === 'walkthrough') {
      guideInteractiveState.setWalkthroughActiveTarget(walkthroughSubTarget);
    }
  }, [mode, walkthroughSubTarget]);

  const effectiveTargetId = mode === 'locate' ? locateTargetId : walkthroughSubTarget;
  const scope = effectiveTargetId && GUIDE_TARGETS[effectiveTargetId].generationScope;
  const needsGenerationTab = !!scope && hasSession && appState.curMainTab !== 'scene';
  const locateCard = mode === 'locate' && (scope === 'card' || scope === 'result');
  const [chosenScene, setChosenScene] = useState<GenericScene>();
  const preferResults = locateCard && (scope === 'result' || locateTargetId === 'scene-card-body');
  useEffect(() => {
    if (!preferResults) return;
    const refresh = () => setQueueTick((n) => n + 1);
    gameService.addEventListener('updated', refresh);
    return () => gameService.removeEventListener('updated', refresh);
  }, [preferResults]);
  const withResults = preferResults && curSession
    ? scenes.filter((scene) => gameService.getOutputs(curSession, scene).length > 0)
    : [];
  const candidates = scope === 'result' || withResults.length ? withResults : scenes;
  const locatedScene = locateCard && curSession ? pickGuideScene(
    candidates,
    appState.selectedScenesType === 'scene' ? appState.selectedScenes : undefined,
    recentGuideScene.get(curSession),
    chosenScene,
  ) : undefined;
  const locatedName = locatedScene?.name ?? null;
  const showScenePicker = locateCard && !locateCompleted && !needsGenerationTab &&
    candidates.length > 1 && !appState.floatViewCount;
  useLayoutEffect(() => {
    if (mode === 'locate') guideInteractiveState.setLocateScene(locatedName);
  }, [mode, locatedName]);
  // 선택 모드를 끝내면 앱이 선택 목록을 비운다. 방금 안내하던 대상은 유지한다.
  useEffect(() => {
    if (sceneSelectionMode && locatedScene && !chosenScene) setChosenScene(locatedScene);
  }, [sceneSelectionMode, locatedScene, chosenScene]);

  // ── DOM 측정 및 폴백 해석 (S2·S3 공용) ──
  const practiceName = practiceScene?.name;
  const measure = useCallback(
    (allowScroll: boolean) => {
      if (mode === 'idle' || appState.dialogs.length > 0) {
        activeTargetElRef.current = null;
        scrolledForElRef.current = null;
        setBox(null);
        setOffscreen(null);
        return;
      }
      const editor = findVisibleBySelector('[data-guide-modal="scene-editor"]');
      if (mode === 'walkthrough') {
        const isEdOpen = practiceName != null && editor?.dataset.guideScene === practiceName;
        const isResOpen = practiceName != null && findVisibleBySelector('[data-guide-target="result-download-button"]')
          ?.closest<HTMLElement>('[data-guide-scene]')?.dataset.guideScene === practiceName;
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
      const download = effectiveTargetId === 'result-download-button';
      const transform = effectiveTargetId === 'result-variant' || effectiveTargetId === 'result-inpaint';
      const resultAction = download || transform;
      const resultStep = resultAction || (mode === 'walkthrough' && effectiveTargetId === 'scene-card-body');
      const gallery = resultStep ? findVisibleBySelector('[data-guide-gallery]') : null;
      const save = resultStep ? findVisibleBySelector('[data-guide-target="result-download-button"]') : null;
      let label = meta.label;

      const ctx = { hasSession, isMobile, uiToolbar, companionSlots };
      const plan = resolveGuideTargetPlan(effectiveTargetId, ctx);

      let targetEl: HTMLElement | null = null;
      let message = meta.hint;
      let reachedFinal = false;

      const sceneName = mode === 'walkthrough' ? practiceName : locatedName;
      const sceneEditor = meta.generationScope === 'card' || meta.generationScope === 'result' ||
        effectiveTargetId === 'gen-count-input' || effectiveTargetId === 'gen-start-button' ? editor : null;
      const entry = sceneEditor || gallery || save || plan.kind === 'prerequisite' ? null :
        guideEntry(effectiveTargetId, ctx, needsGenerationTab, sceneSelectionMode, !!sceneName);
      const toolbarTarget = meta.toolbarId && findVisibleBySelector(`[data-guide-target="${effectiveTargetId}"]`);
      if (sceneEditor) {
        // 편집 창 안에서만 찾는다. 뒤쪽 보기 방식·검색·다른 씬의 버튼으로 폴백하지 않는다.
        if (!sceneEditor.dataset.guideScene || (sceneName && sceneEditor.dataset.guideScene !== sceneName)) {
          message = '다른 씬의 편집 창을 닫고 안내 중인 씬을 여세요.';
        } else if (meta.fallbackTargetId === 'scene-card-edit') {
          targetEl = findVisibleBySelector(`[data-guide-target="${effectiveTargetId}"]`, sceneEditor);
          reachedFinal = !!targetEl;
          if (!targetEl) {
            targetEl = findVisibleBySelector('[data-scene-editor-focus-head] button', sceneEditor);
            message = targetEl ? '완료를 눌러 편집 탭을 표시하세요.' : '편집 창에서 프롬프트 탭을 여세요.';
          }
        } else {
          message = '씬 편집 창을 닫고 계속하세요.';
        }
      } else if (entry) {
        targetEl = entry.el;
        message = entry.message;
      } else if (toolbarTarget && plan.kind !== 'prerequisite') {
        targetEl = toolbarTarget;
        reachedFinal = true;
      } else if (plan.kind === 'hidden') {
        message = plan.message;
      } else if (plan.kind === 'overflow') {
        message = plan.message;
        targetEl = findVisibleBySelector(plan.fallbackSelector);
      } else if (plan.kind === 'prerequisite') {
        message = plan.message;
        if (plan.fallbackTargetId) {
          targetEl = findVisibleBySelector(`[data-guide-target="${plan.fallbackTargetId}"]`);
        }
      } else if (gallery || save) {
        // 결과 목록 뒤의 씬 카드를 다시 강조하지 않는다. 상세 창은 별도의 FloatView다.
        const shownScene = save?.closest<HTMLElement>('[data-guide-scene]')?.dataset.guideScene ?? gallery?.dataset.guideGallery;
        if (mode === 'walkthrough' && shownScene !== practiceName) {
          message = '다른 씬의 결과 목록을 닫고 연습 씬을 열어 주세요.';
        } else if (save && transform) {
          targetEl = findVisibleBySelector(`[data-guide-target="${effectiveTargetId}"]`);
          reachedFinal = !!targetEl;
          if (!targetEl && effectiveTargetId === 'result-variant') {
            targetEl = findVisibleBySelector('[data-guide-target="result-more"]');
            message = '상세 보기의 더보기를 여세요.';
          }
          if (!targetEl) message = '이미지생성 탭의 결과 이미지에서 확인하세요.';
        } else if (save) {
          targetEl = save;
          reachedFinal = download;
        } else if (gallery?.dataset.galleryState === 'select') {
          message = '이미지 선택 모드를 끄고 썸네일을 누르세요.';
        } else if (gallery?.dataset.galleryState === 'other') {
          message = '이미지 탭에서 생성 결과를 열어 주세요.';
        } else {
          targetEl = gallery && gallery.dataset.galleryState !== 'empty'
            ? findVisibleBySelector('[data-image-index]', gallery) : null;
          label = '결과 목록';
          message = targetEl
            ? '썸네일을 눌러 이미지를 크게 여세요.'
            : '표시할 이미지가 없습니다. 다른 탭이나 결과가 있는 씬을 열어 주세요.';
        }
      } else if (locateCard && !locatedName) {
        message = candidates.length ? '안내받을 씬을 선택하세요.'
          : resultAction ? '이 프로젝트에 생성 결과가 있는 씬이 없습니다.' : '먼저 씬을 추가하세요.';
      } else if (resultAction) {
        targetEl = findVisibleBySelector('[data-guide-target="scene-card-body"][data-guide-has-results]');
        message = targetEl ? (meta.fallbackHint ?? meta.hint) : '현재 목록에서 생성 결과가 있는 씬을 찾을 수 없습니다.';
      } else {
        targetEl = findVisibleBySelector(`[data-guide-target="${effectiveTargetId}"]`);
        if (targetEl) {
          reachedFinal = true;
        } else if ((effectiveTargetId === 'agent-connection' || effectiveTargetId === 'agent-api' || effectiveTargetId === 'agent-permission') &&
          findVisibleBySelector('[data-guide-target="config-login-tab"]')) {
          targetEl = findVisibleBySelector('[data-guide-target="config-agent-tab"]');
          message = '환경설정에서 에이전트 탭을 여세요.';
          if (findVisibleBySelector('[data-agent-tab]')) {
            targetEl = findVisibleBySelector(`[data-agent-section="${effectiveTargetId.slice(6)}"]`);
            reachedFinal = !!targetEl;
            message = meta.hint;
          }
        } else if (meta.fallbackTargetId) {
          targetEl = findVisibleBySelector(`[data-guide-target="${meta.fallbackTargetId}"]`);
          if (meta.fallbackHint) message = meta.fallbackHint;
        }
        if (!targetEl) {
          message = `현재 화면에서 「${meta.label}」 위치를 찾을 수 없습니다. 해당 탭이나 창을 연 뒤 다시 확인하세요.`;
        }
      }

      // 더보기의 글자·여백도 같은 버튼을 실행한다.
      targetEl = targetEl?.closest<HTMLElement>('[data-v2-tier-cell], [data-guide-toolbar-row]') ?? targetEl;
      activeTargetElRef.current = targetEl;
      setIsFinalTarget(reachedFinal);
      setActiveLabel(label);
      const showStepHint = !!entry || (!!gallery && !save) || (!reachedFinal && (!!sceneEditor || plan.kind !== 'direct'));
      setStatusMessage(mode === 'locate' || showStepHint ? message : '');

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
        barHeight: barRef.current?.offsetHeight ?? 0,
        left: Math.max(2, r.left - pad),
        top: Math.max(2, r.top - pad),
        width: Math.min(window.innerWidth - 4, r.width + pad * 2),
        height: Math.min(window.innerHeight - 4, r.height + pad * 2),
      });
    },
    [mode, locateCompleted, walkthroughFinished, effectiveTargetId, hasSession, uiToolbar, companionSlots, practiceName, sceneSelectionMode,
      needsGenerationTab, locateCard, locatedName, candidates.length],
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

  if (mode === 'locate' && !locateTargetId) return null;

  const resolvedLayout = resolveLayout(layoutTemplate, isMobile);
  const showVisualHighlight =
    !!effectiveTargetId && !!box && (mode === 'locate' ? !locateCompleted : !walkthroughFinished);
  const isWalkthroughCard = mode === 'walkthrough' && !walkthroughFinished;
  const barSpace = (box?.barHeight ?? 0) + 16;
  const targetNearTop =
    showVisualHighlight && !!box && box.top < Math.max(barSpace, isWalkthroughCard ? 124 : 72);
  const targetNearBottom =
    showVisualHighlight &&
    !!box &&
    box.top + box.height > window.innerHeight - Math.max(barSpace, isWalkthroughCard ? 148 : 108);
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
    if (needsGenerationTab) return '먼저 이미지생성 탭을 여세요.';
    if (guard.kind === 'combo-count') {
      if (statusMessage) return statusMessage;
      return editorOpen ? guard.message : `「${practiceScene?.name}」의 씬 편집을 여세요. ${guard.message}`;
    }
    if (guard.kind !== 'ok') return guard.message;
    if (walkthroughSubTarget && statusMessage) return statusMessage;
    switch (currentStep.id) {
      case 'login':
        return loggedIn
          ? '이미 로그인되어 있습니다. 다음 단계로 넘어가세요.'
          : '환경설정 → 로그인 탭에서 NovelAI API 토큰을 연결하세요.';
      case 'project':
        return `신규 프로젝트를 눌러 「${guideInteractiveState.recommendedProjectName}」 이름으로 만들거나, 열린 프로젝트에서 이어가세요.`;
      case 'import-file':
        return '프로젝트 불러오기에서 .json(새 프로젝트로 불러오기)이나 .tar 백업을 여세요. 파일이 없다면 아래 예제 바로 불러오기로 연습할 수 있습니다.';
      case 'inspect-preset': {
        const presetSummary =
          presetCount > 1
            ? `사전 세팅이 ${presetCount}개 들어 있습니다. 드롭다운에서 다른 그림체를 둘러보고`
            : '현재 사전 세팅이 1개 있습니다.';
        const frontSummary =
          frontPrompt.trim().length > 0
            ? '상위 프롬프트에 이미 외형·화풍 태그가 있는지 확인하세요. 원본을 지키려면 새 사전 세팅을 추가해 수정하세요.'
            : '상위 프롬프트가 비어 있습니다. 내 캐릭터 외형·화풍 태그를 상위에 적으면 모든 씬에 공통 적용됩니다.';
        return `${presetSummary} ${frontSummary}`;
      }
      case 'inspect-pieces':
        if (pieceEditorOpen) {
          return pieceGroupCount > 0
            ? `조각 창이 열렸습니다(로컬 그룹 ${pieceGroupCount}개 · 조각 ${pieceTotalCount}개). 내용을 확인하거나 채운 뒤 창을 닫으면 다음 단계로 자동 이동합니다.`
            : '조각 창이 열렸습니다. 이 프로젝트에는 로컬 조각이 없으므로 창을 닫으면 다음 단계로 자동 이동합니다.';
        }
        return pieceGroupCount > 0
          ? `이 프로젝트에 로컬 조각 그룹 ${pieceGroupCount}개(총 ${pieceTotalCount}개)가 있습니다. 조각 버튼을 눌러 <그룹.조각> 내용을 확인하세요.`
          : '이 프로젝트에는 로컬 조각이 없습니다. 조각 버튼을 열어 확인하거나 다음으로 넘어가세요.';
      case 'inspect-scene':
        if (editorOpen) {
          return practiceScene
            ? `최종 프롬프트 미리보기 탭에서 조각과 조합 수(${targetComboCount}종)를 확인하세요. 편집 창을 닫으면 다음 단계로 자동 이동합니다.`
            : '최종 프롬프트 미리보기 탭에서 실제 프롬프트와 조합 수를 확인하세요. 편집 창을 닫으면 다음 단계로 자동 이동합니다.';
        }
        return practiceScene
          ? `씬이 총 ${scenes.length}개 있습니다. 「${practiceScene.name}」 카드(조합 ${targetComboCount}종)의 씬 편집을 열어 조합과 미리보기를 확인하세요.`
          : `씬이 총 ${scenes.length}개 있습니다. 아무 씬이나 씬 편집을 열어 조합 에디터와 미리보기를 확인하세요.`;
      case 'safe-generate':
        if (editorOpen) {
          return '먼저 열려 있는 씬 편집 창을 닫은 뒤 개별 씬 카드에서 예약 추가를 진행하세요.';
        }
        if (generatedNewImage) {
          return resultViewerOpen
            ? '새 이미지와 다운로드 버튼 위치를 확인했습니다. 창을 닫으면 따라하기가 완료됩니다.'
            : '생성이 끝났습니다. 씬 카드 본문을 눌러 새 결과를 확인한 뒤 완료하세요.';
        }
        if (targetSceneQueueCount > 0) {
          return `대기열에 ${pendingQueueCount}장이 등록되었습니다. 장수를 확인한 뒤 생성 시작을 누르거나 비용 없이 완료하세요.`;
        }
        if (samples !== 1) {
          return '먼저 하단 생성 개수를 1로 맞추세요. 상단 일괄 예약 대신 개별 카드의 예약 추가만 사용하세요.';
        }
        return `상단 일괄 예약(전체 ${totalProjectCombos}장) 대신 「${practiceScene?.name ?? '대상'}」 카드의 예약 추가로 1장만 안전하게 시험하거나, 생성 없이 완료하세요.`;
      case 'upper-prompt':
        return '상위 프롬프트에 공통 외형·화풍 태그를 적으세요. 아래 예시 복사로 바로 붙여넣을 수 있습니다.';
      case 'add-scene':
        return `새 씬 카드나 씬 추가를 눌러 「${guideInteractiveState.recommendedSceneName}」 씬을 만드세요. 기존 씬을 그대로 써도 됩니다.`;
      case 'scene-edit':
        if (editorOpen) {
          return '중간 프롬프트에 표정·동작 태그를 적으세요. 편집 창을 닫으면 다음 단계로 자동 이동합니다.';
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
        return `「${practiceScene?.name ?? '대상'}」 카드의 예약 추가를 한 번 눌러 1장을 예약하세요. 비용 없이 건너뛸 수도 있습니다.`;
      case 'view-result':
        return resultViewerOpen
          ? '이미지와 다운로드 버튼 위치를 확인했습니다. 창을 닫으면 따라하기가 완료됩니다.'
          : '씬 카드 본문을 눌러 결과 목록을 열어 보세요. 기존 이미지로도 연습할 수 있습니다.';
    }
  };

  const walkthroughTypingReady =
    (currentStep.id === 'upper-prompt' &&
      frontPrompt.trim().length > 0 &&
      frontPrompt !== guideInteractiveState.baselineFrontPrompt) ||
    (currentStep.id === 'scene-edit' && targetMiddlePrompt.trim().length > 0) ||
    (currentStep.id === 'inspect-pieces' && pieceEditorOpen);

  const handleImportSampleInStep = async () => {
    if (sampleBusy) return;
    setSampleBusy('import');
    try {
      const imported = await importGuideSamplePreset();
      if (imported) {
        const importedScenes = imported.getScenes('scene');
        guideInteractiveState.adoptPracticeProject(
          imported.name,
          readFrontPrompt(imported),
          importedScenes.map((s) => s.name),
          getQueueRemaining(),
        );
        const preferred =
          importedScenes.find(
            (s) => s.type === 'scene' && combinationCount(s as Scene) === 1,
          ) ?? importedScenes[0];
        if (preferred) {
          guideInteractiveState.setPracticeScene(
            preferred.name,
            gameService.getOutputs(imported, preferred).length,
          );
        }
        triggerAutoAdvance('예제 프리셋 불러오기 완료', 2);
      }
    } catch (e: any) {
      appState.pushMessage(
        '예제 프리셋을 불러오지 못했습니다' + (e?.message ? `: ${e.message}` : '.'),
        'error',
      );
    } finally {
      setSampleBusy(null);
    }
  };

  const handleDownloadSampleInStep = async () => {
    if (sampleBusy) return;
    setSampleBusy('download');
    try {
      await downloadGuideSamplePreset();
    } catch (e: any) {
      appState.pushMessage(
        '예제 파일을 저장하지 못했습니다' + (e?.message ? `: ${e.message}` : '.'),
        'error',
      );
    } finally {
      setSampleBusy(null);
    }
  };

  const isLastWalkthroughStep =
    currentStep.id === 'view-result' || currentStep.id === 'safe-generate';

  const handleWalkthroughNext = () => {
    clearAutoAdvance();
    if (
      (currentStep.id === 'project' || currentStep.id === 'import-file') &&
      curSession &&
      !guideInteractiveState.practiceProjectName
    ) {
      guideInteractiveState.adoptPracticeProject(
        curSession.name,
        readFrontPrompt(curSession),
        sceneNames,
        pendingQueueCount,
      );
      if (currentStep.id === 'import-file' && practiceScene) {
        guideInteractiveState.setPracticeScene(
          practiceScene.name,
          gameService.getOutputs(curSession, practiceScene).length,
        );
      }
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
    if ((currentStep.id === 'scene-edit' || currentStep.id === 'inspect-scene') && curSession) {
      guideInteractiveState.prepareQueueStep(pendingQueueCount, targetOutputCount);
    }
    if (isLastWalkthroughStep) {
      guideInteractiveState.markWalkthroughFinished();
      return;
    }
    guideInteractiveState.goToWalkthroughStep(
      currentStep.id === 'login' ? guideInteractiveState.stepAfterLogin(curSession?.name) : stepIndex + 1,
    );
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
    if (isImportTrack) {
      const preferred = singleComboScene ?? scenes[0];
      if (preferred) {
        guideInteractiveState.setPracticeScene(
          preferred.name,
          gameService.getOutputs(curSession, preferred).length,
        );
      }
    }
  };

  const isWarnBar =
    mode === 'walkthrough' && !walkthroughFinished && guard.kind !== 'ok';
  const isGreenBar =
    (mode === 'locate' && locateCompleted) ||
    (mode === 'walkthrough' && (walkthroughFinished || !!stepFlash));

  const alternateScene = guard.kind === 'combo-count' && !editorOpen ? singleComboScene : undefined;
  const hasHelperActions =
    isWalkthroughCard &&
    ((currentStep.id === 'import-file' && guard.kind === 'ok') ||
      (!!currentStep.exampleText &&
        guard.kind === 'ok' &&
        (currentStep.id !== 'scene-edit' || editorOpen)) ||
      (guard.kind === 'project-switched' && !!curSession) ||
      !!alternateScene ||
      guard.kind === 'scene-missing');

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
      {effectiveTargetId && !locateCompleted && !walkthroughFinished && offscreen && (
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

      {/* 적응형 위치 보기 / 따라하기 제어 바 (titlebar-no-drag 필수, 긴 설명·다중 버튼에서도 찌그러지지 않는 2단 카드형) */}
      <div
        role="status"
        aria-live="polite"
        data-guide-overlay-bar=""
        ref={barRef}
        data-guide-mode={mode}
        data-guide-bar-pos={placeAtBottom ? 'bottom' : 'top'}
        data-guide-completed={isGreenBar ? '' : undefined}
        className={
          `titlebar-no-drag fixed ${barPosClass} z-[var(--z-edit-overlay)] pointer-events-auto ` +
          'rounded-2xl border-2 bg-[var(--c-surface-2)] text-default shadow-2xl ' +
          (isWalkthroughCard
            ? 'w-[min(94vw,44rem)] px-4 py-2.5 flex flex-col gap-2 '
            : 'max-w-[min(94vw,46rem)] px-4 py-2 flex flex-wrap items-center gap-x-3 gap-y-1.5 ' +
              (showScenePicker ? 'w-full ' : 'sm:flex-nowrap ')) +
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
                {showScenePicker && (
                  <select
                    aria-label="안내받을 씬"
                    className="app-select text-sm min-w-0 max-w-full w-36 shrink-0"
                    value={locatedName ?? ''}
                    onChange={(e) => setChosenScene(candidates.find((s) => s.name === e.target.value))}
                  >
                    <option value="" disabled>씬 선택</option>
                    {candidates.map((s) => <option key={s.name} value={s.name}>{s.name}</option>)}
                  </select>
                )}
                <span className="text-[13.5px] font-medium text-default break-keep leading-snug min-w-0 flex-1"
                  style={showScenePicker ? { flexBasis: '13rem', overflowWrap: 'anywhere' } : undefined}>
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
              <span>{isImportTrack ? '프리셋 빠른 사용 완료' : '1파트 따라하기 완료'}</span>
            </span>
            <span className="text-[13.5px] font-medium text-default break-keep leading-snug min-w-0 flex-1">
              {isImportTrack
                ? '공유 프리셋 불러오기부터 조각·조합 점검과 안전한 생성 방법까지 모두 확인했습니다.'
                : '기본 작업 흐름을 모두 확인했습니다. 만든 연습 프로젝트는 자유롭게 유지하거나 삭제할 수 있습니다.'}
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
            {/* 1행: 단계 표식 + 기본 이동·종료 버튼 (위치 고정) */}
            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5">
              <div className="flex flex-wrap items-center gap-1.5 min-w-0 text-[13px] font-bold">
                {stepFlash ? (
                  <span className="inline-flex items-center gap-1.5 text-green-600 dark:text-teal-400">
                    <FaCheckCircle size={14} aria-hidden="true" />
                    <span>{stepFlash}</span>
                  </span>
                ) : isWarnBar ? (
                  <span className="inline-flex items-center gap-1.5 text-amber-600 dark:text-amber-400">
                    <FaExclamationTriangle size={13} aria-hidden="true" />
                    <span className="tabular-nums">
                      {stepIndex + 1}/{walkthroughSteps.length}
                    </span>
                    <span>주의</span>
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1.5 text-link">
                    <FaPlay size={10} aria-hidden="true" />
                    <span className="tabular-nums">
                      {stepIndex + 1}/{walkthroughSteps.length}
                    </span>
                    <span>{currentStep.title}</span>
                  </span>
                )}
                {guideInteractiveState.startedLoggedIn && stepIndex === 1 && !stepFlash && (
                  <span className="rounded-full bg-[var(--c-selected-bg)] text-link px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap">
                    로그인 확인됨
                  </span>
                )}
                {walkthroughTypingReady && !stepFlash && (
                  <span className="rounded-full bg-[var(--c-green-bg)] text-[var(--c-green-fg)] px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap">
                    {currentStep.id === 'inspect-pieces' ? '조각 창 열림' : '입력 확인'}
                  </span>
                )}
              </div>

              <div className="flex items-center gap-1.5 flex-none ml-auto">
                {stepIndex > 0 && guard.kind !== 'project-switched' && (
                  <button
                    type="button"
                    onClick={handleWalkthroughPrev}
                    aria-label="이전 단계"
                    className="titlebar-no-drag btn-neutral text-default rounded-full px-2.5 py-1 text-[12px] font-medium inline-flex items-center gap-1 whitespace-nowrap"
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
                      'titlebar-no-drag rounded-full px-3 py-1 text-[12px] font-semibold inline-flex items-center gap-1 whitespace-nowrap ' +
                      (isLastWalkthroughStep ? 'btn-solid-green' : 'btn-solid-sky')
                    }
                  >
                    {isLastWalkthroughStep ? (
                      <>
                        <FaCheck size={11} aria-hidden="true" />
                        <span>
                          {currentStep.id === 'safe-generate' && !generatedNewImage
                            ? '생성 없이 완료'
                            : '따라하기 완료'}
                        </span>
                      </>
                    ) : (
                      <>
                        <span>
                          {(currentStep.id === 'project' || currentStep.id === 'import-file') &&
                          curSession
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
                  <FaTimes size={14} aria-hidden="true" />
                </button>
              </div>
            </div>

            {/* 2행: 카드 전체 폭을 쓰는 안내 본문 (긴 설명에서도 세로 눌림 없음) */}
            <p className="text-[13px] font-medium text-default break-keep [overflow-wrap:anywhere] leading-[1.5]">
              {getWalkthroughMessage()}
            </p>

            {/* 3행(조건부): 예제 불러오기·저장·예시 복사·예외 복구 보조 버튼 줄 */}
            {hasHelperActions && (
              <div className="pt-1.5 border-t line-color flex flex-wrap items-center gap-1.5">
                {currentStep.id === 'import-file' && guard.kind === 'ok' && (
                  <>
                    <button
                      type="button"
                      disabled={sampleBusy !== null}
                      onClick={() => void handleImportSampleInStep()}
                      className="titlebar-no-drag btn-neutral text-default rounded-full border line-color bg-[var(--c-surface)] px-3 py-1 text-[12px] font-semibold inline-flex items-center gap-1.5 whitespace-nowrap disabled:opacity-60"
                    >
                      <FaFolderOpen size={11} className="text-link" aria-hidden="true" />
                      <span>{sampleBusy === 'import' ? '불러오는 중...' : '예제 바로 불러오기'}</span>
                    </button>
                    <button
                      type="button"
                      disabled={sampleBusy !== null}
                      onClick={() => void handleDownloadSampleInStep()}
                      className="titlebar-no-drag btn-neutral text-sub rounded-full border line-color bg-[var(--c-surface)] px-3 py-1 text-[12px] font-medium inline-flex items-center gap-1.5 whitespace-nowrap disabled:opacity-60"
                    >
                      <FaDownload size={10} aria-hidden="true" />
                      <span>{sampleBusy === 'download' ? '저장 중...' : '예제 저장 (.json)'}</span>
                    </button>
                  </>
                )}

                {currentStep.exampleText &&
                  guard.kind === 'ok' &&
                  (currentStep.id !== 'scene-edit' || editorOpen) && (
                    <button
                      type="button"
                      onClick={handleCopyExample}
                      className="titlebar-no-drag btn-neutral text-default rounded-full border line-color bg-[var(--c-surface)] px-3 py-1 text-[12px] font-medium inline-flex items-center gap-1.5 whitespace-nowrap"
                    >
                      <FaCopy size={11} aria-hidden="true" />
                      <span>{copiedExample ? '복사됨' : '예시 복사'}</span>
                    </button>
                  )}

                {alternateScene && curSession && (
                  <button
                    type="button"
                    onClick={() => guideInteractiveState.setPracticeScene(
                      alternateScene.name, gameService.getOutputs(curSession, alternateScene).length,
                    )}
                    className="titlebar-no-drag btn-solid-sky rounded-full px-3 py-1 text-[12px] font-semibold max-w-full break-all"
                  >
                    「{alternateScene.name}」 씬으로 한 장 연습
                  </button>
                )}

                {guard.kind === 'project-switched' && curSession && (
                  <button
                    type="button"
                    onClick={handleAdoptSwitchedProject}
                    className="titlebar-no-drag btn-solid-sky rounded-full px-3 py-1 text-[12px] font-semibold whitespace-nowrap"
                  >
                    이 프로젝트로 이어가기
                  </button>
                )}

                {guard.kind === 'scene-missing' && (
                  <button
                    type="button"
                    onClick={() => {
                      if (isImportTrack) {
                        handleAdoptSwitchedProject();
                        guideInteractiveState.goToWalkthroughStep(4);
                      } else {
                        guideInteractiveState.setPracticeScene(null, 0);
                        guideInteractiveState.goToWalkthroughStep(3);
                      }
                    }}
                    className="titlebar-no-drag btn-solid-sky rounded-full px-3 py-1 text-[12px] font-semibold whitespace-nowrap"
                  >
                    {isImportTrack ? '씬 다시 확인' : '4단계로'}
                  </button>
                )}
              </div>
            )}
          </>
        )}
      </div>
    </>
  );
});
