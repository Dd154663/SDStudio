import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { FaTimes } from 'react-icons/fa';
import { observer } from 'mobx-react-lite';
import { loginService, opusUsageService } from '../models';
import { appState } from '../models/AppService';
import { backStackService } from '../models/BackStackService';
import { presentOpusUsage } from '../models/opusUsagePresentation';
import OpusUsageMeter, { OpusUsageBar, OpusUsageHelp } from './OpusUsageMeter';
import OpusUsageQuietToggle from './OpusUsageQuietToggle';
import { useBoostAccountLock } from './boostAccountLock';
import { NAI_RELAY_TEXT, naiRelayService } from '../models/naiRelay';

export function useOpusUsage() {
  const [, redraw] = useState(0);
  useEffect(() => {
    const onChange = () => redraw((n) => n + 1);
    opusUsageService.addEventListener('change', onChange);
    loginService.addEventListener('token-profiles-change', onChange);
    naiRelayService.addEventListener('change', onChange);
    return () => {
      opusUsageService.removeEventListener('change', onChange);
      loginService.removeEventListener('token-profiles-change', onChange);
      naiRelayService.removeEventListener('change', onChange);
    };
  }, []);
  return opusUsageService;
}

const OpusUsageBadge = observer(
  ({
    credits,
    warningPercent = 10,
    inline = false,
    spend = 0,
  }: {
    credits?: number;
    // 장당 Anlas 소모(캐릭터 레퍼런스, 2026-11-25) — 0 보다 크면 잔량 옆에 「-n」.
    spend?: number;
    warningPercent?: number;
    // 모바일 상단 바 1줄째용 일렬 표기: [Anlas | 할당량]+하단 3px 막대, 라운드 사각형 높이 28px.
    // 세로 3단 알약(49×36)은 선택기(34px)보다 높고 칸이 빡빡해 목업 비교 후 교체(2026-09-20).
    // 클래식 툴바의 세로 배치는 기존 세로 3단을 유지한다(inline 미전달).
    inline?: boolean;
  }) => {
    const usage = useOpusUsage();
    const mobile = credits !== undefined;
    const [open, setOpen] = useState(false);
    const [switchingId, setSwitchingId] = useState<string>();
    const switchingRef = useRef(false);
    const [switchError, setSwitchError] = useState('');
    const [, redrawProfiles] = useState(0);
    // 부스트 다중 계정 실행 중이면 계정 전환 버튼을 막는다(B3 — 서비스도 같은 조건으로 거부).
    const switchLocked = useBoostAccountLock();
    const buttonRef = useRef<HTMLButtonElement>(null);
    const panelRef = useRef<HTMLDivElement>(null);
    const downOnBackdrop = useRef(false);
    const [position, setPosition] = useState({ left: 8, top: 8 });
    const warning = warningPercent;
    // 사용자 지정 API 주소를 쓰는 중이면 잔량·할당량을 알 수 없다: 숫자 자리에 「?」
    const relayActive = naiRelayService.active;
    const baseView = presentOpusUsage(relayActive ? undefined : usage.status, warning);
    const view = relayActive
      ? { ...baseView, text: NAI_RELAY_TEXT.unknownMark, detailText: NAI_RELAY_TEXT.unknownMark }
      : baseView;
    const busy = usage.refreshing || !!switchingId;
    const profiles = loginService.listTokenProfiles();
    const activeName = profiles
      .find((p) => p.id === loginService.activeProfileId)?.name;

    useEffect(() => {
      if (!open) return;
      let cancelled = false;
      setSwitchError('');
      // Read saved profile labels only. Opening this panel must not query all
      // accounts or change the currently active token.
      loginService.loadTokenProfiles().then(() => {
        if (!cancelled) redrawProfiles((v) => v + 1);
      }).catch(() => {
        if (!cancelled) setSwitchError('저장된 토큰 목록을 불러오지 못했습니다');
      });
      return () => { cancelled = true; };
    }, [open]);

    const switchProfile = async (id: string) => {
      if (switchingRef.current || id === loginService.activeProfileId || switchLocked) return;
      switchingRef.current = true;
      setSwitchingId(id);
      setSwitchError('');
      try {
        await loginService.activateTokenProfile(id);
        // The top bar login event invalidates the old cache. Refresh immediately
        // without waiting for Anlas; simultaneous requests are coalesced.
        await usage.refresh();
      } catch (e: any) {
        setSwitchError(e.message || '계정을 전환하지 못했습니다');
      } finally {
        switchingRef.current = false;
        setSwitchingId(undefined);
      }
    };

    useLayoutEffect(() => {
      if (!open) return;
      const place = () => {
        const anchor = buttonRef.current?.getBoundingClientRect();
        const panel = panelRef.current?.getBoundingClientRect();
        if (!anchor || !panel) return;
        setPosition({
          left: Math.max(
            8,
            Math.min(
              anchor.right - panel.width,
              window.innerWidth - panel.width - 8,
            ),
          ),
          top: Math.max(
            8,
            Math.min(anchor.bottom + 8, window.innerHeight - panel.height - 8),
          ),
        });
      };
      place();
      const resize = new ResizeObserver(place);
      if (panelRef.current) resize.observe(panelRef.current);
      window.addEventListener('resize', place);
      return () => {
        resize.disconnect();
        window.removeEventListener('resize', place);
      };
    }, [open]);

    useEffect(() => {
      if (!open) return;
      appState.incrementModalOverlay();
      const close = () => {
        setOpen(false);
        buttonRef.current?.focus();
      };
      const handle = backStackService.push(close);
      const keyDown = (e: KeyboardEvent) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          close();
        }
        if (e.key === 'Tab') {
          const items = panelRef.current?.querySelectorAll<HTMLElement>(
            'button:not(:disabled), summary',
          );
          if (!items?.length) return;
          const first = items[0];
          const last = items[items.length - 1];
          if (e.shiftKey && document.activeElement === first) {
            e.preventDefault();
            last.focus();
          } else if (!e.shiftKey && document.activeElement === last) {
            e.preventDefault();
            first.focus();
          }
        }
      };
      window.addEventListener('keydown', keyDown, true);
      panelRef.current?.querySelector('button')?.focus();
      return () => {
        handle.remove();
        window.removeEventListener('keydown', keyDown, true);
        appState.decrementModalOverlay();
      };
    }, [open]);

    const portalHost =
      buttonRef.current?.closest<HTMLElement>('[data-app-theme-root]') ??
      document.body;
    return (
      <>
        <button
          ref={buttonRef}
          className={`btn titlebar-no-drag overflow-hidden text-center tabular-nums ${mobile ? (inline ? 'relative inline-flex items-stretch align-middle rounded-lg h-7 !p-0 text-xs leading-[25px] whitespace-nowrap' : 'round-tag inline-grid leading-none align-middle !p-0') : `account-status-control account-quota-control back-${view.tone}`}`}
          aria-label={`${mobile ? `Anlas ${credits}${spend > 0 ? `, 이미지 1장마다 ${spend} Anlas` : ''}, ` : ''}${usage.status?.opusSubscribed === false ? 'Opus 미구독' : `Opus 생성 할당량 ${view.text}${view.purchased > 0 ? `(무료 ${view.free}% + 추가 충전 ${view.purchased}%)` : ''}`}, 상세 보기`}
          aria-haspopup="dialog"
          aria-expanded={open}
          title={relayActive ? NAI_RELAY_TEXT.unknownTitle : usage.status?.opusSubscribed === false ? 'Opus 미구독 · 무료 할당량 대상 아님' : view.purchased > 0 ? `Opus 생성 할당량 · 무료 ${view.free}% + 추가 충전 ${view.purchased}%` : 'Opus 무료 생성 할당량'}
          onClick={() => setOpen(!open)}
        >
          {mobile && (
            <span
              className={`back-yellow ${inline ? 'px-[7px]' : 'px-2 text-xs leading-4'}`}
            >
              {relayActive ? NAI_RELAY_TEXT.unknownMark : credits}
              {spend > 0 && <span className="opacity-80 ml-1" data-reference-spend="">-{spend}</span>}
            </span>
          )}
          <span
            className={`${mobile ? (inline ? `back-${view.tone} px-[7px]` : `back-${view.tone} px-2 text-[11px] leading-[14px]`) : 'account-quota-label text-default'} whitespace-nowrap`}
          >
            {view.text}
          </span>
          <OpusUsageBar
            status={relayActive ? undefined : usage.status}
            warningPercent={warning}
            line={mobile && inline}
            onTone
          />
        </button>
        {open &&
          createPortal(
            <div
              className="fixed inset-0 titlebar-no-drag"
              style={{ zIndex: 'var(--z-modal)' }}
              onPointerDown={(e) => e.stopPropagation()}
              onMouseDown={(e) => {
                e.stopPropagation();
                downOnBackdrop.current = e.target === e.currentTarget;
              }}
              onClick={(e) => {
                e.stopPropagation();
                if (e.target === e.currentTarget && downOnBackdrop.current) {
                  setOpen(false);
                  buttonRef.current?.focus();
                }
                downOnBackdrop.current = false;
              }}
              onContextMenu={(e) => {
                e.preventDefault();
                e.stopPropagation();
              }}
            >
              <div
                ref={panelRef}
                role="dialog"
                aria-modal="true"
                aria-label="Opus 생성 할당량"
                className="fixed w-80 max-w-[calc(100vw-16px)] max-h-[80vh] overflow-auto rounded-lg r-popover border line-color bg-[var(--c-zone)] shadow-2xl p-4 text-default space-y-3"
                style={position}
              >
                <div className="flex items-center justify-between gap-2">
                  <h2 className="font-semibold text-sm">
                    Opus 생성 할당량
                  </h2>
                  <button
                    className="btn btn-ghost text-muted rounded p-1"
                    aria-label="닫기"
                    onClick={() => {
                      setOpen(false);
                      buttonRef.current?.focus();
                    }}
                  >
                    <FaTimes size={14} />
                  </button>
                </div>
                <div className="text-xs text-muted truncate">
                  {switchingId ? '계정 전환 중…' : activeName || '현재 로그인 계정'}
                </div>
                <OpusUsageMeter
                  status={switchingId || relayActive ? undefined : usage.status}
                  checkedAt={switchingId ? 0 : usage.fetchedAt}
                  warningPercent={warning}
                  loading={!!switchingId || (busy && !usage.status)}
                  stale={usage.state === 'stale'}
                  error={
                    relayActive
                      ? `${NAI_RELAY_TEXT.unknownMark} ${NAI_RELAY_TEXT.unknownShort}`
                      : usage.state === 'error' ? '조회 실패' : undefined
                  }
                />
                <div className="flex justify-end">
                  <button
                    className="btn back-sky rounded px-3 py-1.5 text-xs"
                    disabled={busy}
                    onClick={() => void usage.refresh(true, { fresh: true })}
                  >
                    {busy ? '확인 중…' : '새로고침'}
                  </button>
                </div>
                {profiles.length >= 2 && (
                  <div className="border-t line-color pt-3 space-y-2">
                    <h3 className="text-xs font-semibold text-body">계정 전환</h3>
                    {switchLocked && (
                      <p className="text-xs text-muted" data-boost-switch-locked>
                        {switchLocked}
                      </p>
                    )}
                    <div className="space-y-1 max-h-40 overflow-auto">
                      {profiles.map((profile) => {
                        const active = profile.id === loginService.activeProfileId;
                        return (
                          <div key={profile.id} className="flex items-center gap-2 rounded-lg bg-[var(--c-surface-2)] px-2 py-1.5">
                            <span className="min-w-0 flex-1 truncate text-sm" title={profile.name}>{profile.name}</span>
                            <button className={`btn rounded px-3 py-1.5 text-xs flex-none ${active ? 'back-green' : 'back-sky'}`}
                              aria-label={`${profile.name}으로 전환`}
                              disabled={!!switchingId || active || !!switchLocked}
                              onClick={() => void switchProfile(profile.id)}>
                              {switchingId === profile.id ? '전환 중…' : active ? '사용 중' : '전환'}
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
                {switchError && <p role="alert" className="back-red rounded px-2 py-1.5 text-xs">{switchError}</p>}
                {/* 스위치 줄의 안쪽 여백(10px)만큼 당겨 창의 다른 글자와 왼쪽을 맞춘다(2026-11-20) */}
                <div className="border-t line-color pt-1.5 -mx-2.5">
                  <OpusUsageQuietToggle id="opusUsageQuietOverlay" />
                </div>
                <OpusUsageHelp />
              </div>
            </div>,
            portalHost,
          )}
      </>
    );
  },
);

export default OpusUsageBadge;
