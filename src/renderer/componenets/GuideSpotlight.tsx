// 사용 설명서 위치 보기(스포트라이트) 오버레이.
// EditModeShell.tsx 선례와 같이 data-guide-target 표식의 live rect를 읽어
// 클릭을 막지 않는(pointer-events-none) 강조 링과 적응형 안내·취소 바를 띄운다.
// - 층위: --z-edit-overlay(2300) = 환경설정/씬 편집 모달(2000)·드로어(2100) 위, 확인창(5100)·토스트(5000)·툴팁(9000) 아래.
// - 안내·취소 바 배치: PC 기본은 상단 바 중앙(빈 영역), 상단 바를 쓰는 컴팩트 레이아웃(sessionSelectTop)·
//   모바일·강조 대상이 상단에 있을 때는 하단 중앙으로 자동 전환.
import { observer } from 'mobx-react-lite';
import { useCallback, useEffect, useRef, useState } from 'react';
import { FaBookOpen, FaCheck, FaCheckCircle, FaCrosshairs, FaTimes } from 'react-icons/fa';
import { isMobile } from '../models';
import { appState } from '../models/AppService';
import { backStackService } from '../models/BackStackService';
import {
  GUIDE_TARGETS,
  guideInteractiveState,
  resolveGuideTargetPlan,
} from '../models/guideInteractive';
import { resolveLayout } from '../models/layoutTemplates';

interface HighlightBox {
  left: number;
  top: number;
  width: number;
  height: number;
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

export const GuideSpotlight = observer(() => {
  const mode = guideInteractiveState.mode;
  const targetId = guideInteractiveState.targetId;
  const completed = guideInteractiveState.completed;
  const hasSession = !!appState.curSession;
  const uiToolbar = appState.uiToolbar;
  const layoutTemplate = appState.uiLayoutTemplate;

  const [box, setBox] = useState<HighlightBox | null>(null);
  const [statusMessage, setStatusMessage] = useState<string>('');
  const [activeLabel, setActiveLabel] = useState<string>('');
  const [isFinalTarget, setIsFinalTarget] = useState<boolean>(false);
  const activeTargetElRef = useRef<HTMLElement | null>(null);

  const handleReturnToGuide = useCallback(() => {
    guideInteractiveState.returnToGuide();
    appState.guideOpen = true;
  }, []);

  // 위치 보기(진행 중에만): Esc·Android 뒤로 가기 시 설명서 원래 절·스크롤로 복귀.
  // 완료 상태에서는 열린 환경설정·편집 창의 Esc 닫기를 방해하지 않도록 백스택을 놓는다.
  useEffect(() => {
    if (mode !== 'locate' || completed) return;
    const handle = backStackService.push(handleReturnToGuide);
    return () => handle.remove();
  }, [mode, completed, handleReturnToGuide]);

  // 완료 배너를 1.5초간 보여 준 뒤 설명서 원래 절·스크롤로 자동 복귀한다(✕로 직접 닫으면 복귀 취소).
  useEffect(() => {
    if (mode !== 'locate' || !completed) return;
    const timer = window.setTimeout(() => {
      handleReturnToGuide();
    }, 1500);
    return () => window.clearTimeout(timer);
  }, [mode, completed, handleReturnToGuide]);

  // 최종 대상에 도달한 상태에서 사용자가 해당 버튼·입력칸을 누르거나 포커스하면 즉시 완료 처리한다.
  useEffect(() => {
    if (mode !== 'locate' || completed || !targetId || !isFinalTarget) return;
    const checkHit = (ev: Event) => {
      const node = ev.target as Node | null;
      if (!node) return;
      if (activeTargetElRef.current?.contains(node)) {
        guideInteractiveState.markCompleted();
        return;
      }
      const extras = document.querySelectorAll<HTMLElement>(
        `[data-guide-complete-target="${targetId}"]`,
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
  }, [mode, completed, targetId, isFinalTarget]);

  const measure = useCallback(
    (allowScroll: boolean) => {
      if (mode === 'idle' || !targetId || completed) {
        activeTargetElRef.current = null;
        setBox(null);
        return;
      }
      const meta = GUIDE_TARGETS[targetId];
      setActiveLabel(meta.label);

      const plan = resolveGuideTargetPlan(targetId, {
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
        targetEl = findVisibleBySelector(`[data-guide-target="${targetId}"]`);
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
        setBox(null);
        return;
      }

      if (allowScroll) {
        const pre = targetEl.getBoundingClientRect();
        const outOfView =
          pre.top < 48 ||
          pre.bottom > window.innerHeight - 48 ||
          pre.left < 0 ||
          pre.right > window.innerWidth;
        if (outOfView) {
          targetEl.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'nearest' });
        }
      }

      const r = targetEl.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) {
        setBox(null);
        return;
      }
      const pad = 4;
      setBox({
        left: Math.max(2, r.left - pad),
        top: Math.max(2, r.top - pad),
        width: Math.min(window.innerWidth - 4, r.width + pad * 2),
        height: Math.min(window.innerHeight - 4, r.height + pad * 2),
      });
    },
    [mode, targetId, completed, hasSession, uiToolbar],
  );

  useEffect(() => {
    if (mode === 'idle' || !targetId || completed) {
      setBox(null);
      return;
    }
    // UserGuide가 닫힌 직후 및 data-guide-reveal 반영 직후 한 프레임 뒤에 측정한다.
    let raf2 = 0;
    const raf1 = requestAnimationFrame(() => {
      measure(true);
      raf2 = requestAnimationFrame(() => measure(false));
    });
    const onReflow = () => measure(false);
    window.addEventListener('resize', onReflow);
    window.addEventListener('scroll', onReflow, true);
    window.visualViewport?.addEventListener('resize', onReflow);
    // 모달 열림·패널 접기·씬 로드 등 비동기 DOM 변화를 부드럽게 추적한다.
    const timer = window.setInterval(() => measure(false), 350);
    return () => {
      cancelAnimationFrame(raf1);
      cancelAnimationFrame(raf2);
      window.removeEventListener('resize', onReflow);
      window.removeEventListener('scroll', onReflow, true);
      window.visualViewport?.removeEventListener('resize', onReflow);
      window.clearInterval(timer);
    };
  }, [mode, targetId, measure]);

  if (mode === 'idle' || !targetId) return null;

  const resolvedLayout = resolveLayout(layoutTemplate, isMobile);
  // 상단 바에 프로젝트 선택기가 들어가는 컴팩트 레이아웃·모바일·상단 대상 강조 시 하단 중앙으로 적응형 배치.
  const targetNearTop = !!box && box.top < 72;
  const targetNearBottom = !!box && box.top + box.height > window.innerHeight - 108;
  const preferBottom = isMobile || resolvedLayout.sessionSelectTop || targetNearTop;
  const placeAtBottom = preferBottom && !targetNearBottom;

  const barPosClass = placeAtBottom
    ? 'bottom-3 left-1/2 -translate-x-1/2'
    : targetNearTop
      ? 'bottom-3 left-1/2 -translate-x-1/2'
      : 'top-2 left-1/2 -translate-x-1/2';

  // 대상 중심을 기준으로 아주 옅게만 어두워지는 방사형 비네트(다른 UI 가독성을 해치지 않는 최대 24%).
  const vignetteStyle = (() => {
    if (!box) return undefined;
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

  return (
    <>
      {/* 아주 옅은 시선 유도 비네트 — 완료 시 즉시 걷어 낸다 */}
      {!completed && box && vignetteStyle && (
        <div
          aria-hidden="true"
          data-guide-spotlight-vignette=""
          className="fixed inset-0 z-[var(--z-edit-overlay)] pointer-events-none transition-opacity duration-150"
          style={vignetteStyle}
        />
      )}

      {/* 비차단 대상 강조 링 + 수렴·확산 2중 파형 — 완료 시 즉시 해제된다 */}
      {!completed && box && (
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

      {/* 적응형 위치 안내·완료·취소 바 (titlebar-no-drag 필수, 말줄임 없이 자연 줄바꿈) */}
      <div
        role="status"
        aria-live="polite"
        data-guide-overlay-bar=""
        data-guide-bar-pos={placeAtBottom ? 'bottom' : 'top'}
        data-guide-completed={completed ? '' : undefined}
        className={
          `titlebar-no-drag fixed ${barPosClass} z-[var(--z-edit-overlay)] pointer-events-auto ` +
          'max-w-[min(94vw,52rem)] rounded-2xl sm:rounded-full border-2 bg-[var(--c-surface-2)] text-default shadow-2xl px-4 py-2 flex flex-wrap sm:flex-nowrap items-center gap-x-3 gap-y-1.5 ' +
          (completed ? 'border-[var(--c-green-bg)]' : 'border-[var(--c-link)]/60')
        }
      >
        {completed ? (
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
          {!completed && isFinalTarget ? (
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
            onClick={() => guideInteractiveState.cancel()}
            aria-label="위치 안내 종료"
            title="위치 안내 종료"
            className="titlebar-no-drag btn-ghost rounded-full p-1.5 text-muted hover:text-default"
          >
            <FaTimes size={15} aria-hidden="true" />
          </button>
        </div>
      </div>
    </>
  );
});
