import { ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { FaChevronDown } from 'react-icons/fa';
import { Session } from '../models/types';
import { addScenesToQueue, SceneQueueFilter } from '../models/sceneQueueActions';
import { backStackService } from '../models/BackStackService';
import {
  listSceneQueueGroups,
  SCENE_QUEUE_GROUP_TEXT,
  SceneQueueGroupInfo,
} from '../models/sceneQueueGroups';
import Tooltip from './Tooltip';
import { themePortalRoot } from './themePortal';

// 툴바 overflow와 하단 도크에서도 잘리지 않도록 포털로 표시한다.
export default function SceneQueueMenu({ children, session, type, selectedOnly }: {
  children: ReactNode;
  session?: Session;
  type: 'scene' | 'inpaint';
  selectedOnly: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState({ left: 0, top: 0 });
  const anchor = useRef<HTMLSpanElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const focusRequested = useRef(false);
  const show = () => { if (session) setOpen(true); };

  useEffect(() => { setOpen(false); }, [session, type]);
  useEffect(() => {
    if (!open) return;
    // Esc 는 아래 자체 리스너가 닫고 토글 버튼으로 포커스를 돌린다 — 닫기 관문은 'self' 로 그 처리를 존중하고
    // 아래 창으로 넘기지 않는다(2026-10-03 U1·X2).
    const handle = backStackService.push(() => setOpen(false), { escape: 'self' });
    return () => handle.remove();
  }, [open]);
  useLayoutEffect(() => {
    if (!open || !anchor.current || !panel.current) return;
    const rect = anchor.current.getBoundingClientRect();
    const menu = panel.current.getBoundingClientRect();
    setPosition({
      left: Math.max(4, Math.min(rect.left, window.innerWidth - menu.width - 4)),
      top: rect.bottom + menu.height + 4 <= window.innerHeight
        ? rect.bottom + 4 : Math.max(4, rect.top - menu.height - 4),
    });
    if (focusRequested.current) {
      panel.current.querySelector('button')?.focus({ preventScroll: true });
      focusRequested.current = false;
    }
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const outside = (e: PointerEvent) => {
      if (!anchor.current?.contains(e.target as Node) && !panel.current?.contains(e.target as Node)) setOpen(false);
    };
    const escape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.stopPropagation(); setOpen(false); toggle.current?.focus(); }
    };
    const dismiss = () => setOpen(false);
    // 메뉴 안(예약 그룹 목록)의 스크롤로는 닫지 않는다
    const dismissOnScroll = (e: Event) => {
      if (e.target instanceof Node && panel.current?.contains(e.target)) return;
      setOpen(false);
    };
    document.addEventListener('pointerdown', outside);
    window.addEventListener('keydown', escape, true);
    window.addEventListener('resize', dismiss);
    window.addEventListener('scroll', dismissOnScroll, true);
    return () => {
      document.removeEventListener('pointerdown', outside);
      window.removeEventListener('keydown', escape, true);
      window.removeEventListener('resize', dismiss);
      window.removeEventListener('scroll', dismissOnScroll, true);
    };
  }, [open]);
  const reserve = (filter: SceneQueueFilter) => {
    setOpen(false);
    if (session) void addScenesToQueue(session, type, selectedOnly, filter);
  };

  // ── 예약 그룹(2026-12-14, models/sceneQueueGroups.ts): 미리 묶어 둔 씬들에 한 번에 예약 ──
  // 묶기와 풀기는 씬 우클릭 메뉴(시드 그룹과 같은 자리)에서 하고, 여기서는 예약만 한다.
  // 목록은 메뉴를 열 때마다 씬 메타에서 다시 읽는다(따로 든 상태 없음).
  const queueGroups: SceneQueueGroupInfo[] = open && session ? listSceneQueueGroups(session, type) : [];
  const reserveGroup = (group: SceneQueueGroupInfo) => {
    setOpen(false);
    if (session) void addScenesToQueue(session, type, false, 'all', group.id);
  };
  return <span ref={anchor} className="inline-flex items-center">
    {children}
    {/* 분할 화살표 ▾(2026-10-04): PC 는 폭 최소 28px(min-w-7·좌우 6px)·높이 32 — 18px 이던 폭이 너무 좁아 누르기 어려웠다.
        모바일은 .round-button 의 36×36 최소 크기 그대로. 씬 툴바·하단 예약 도크가 이 한 곳을 같이 쓴다. SPEC_GUIDE §2. */}
    <Tooltip content="부분 일괄 예약 옵션">
    <button ref={toggle} type="button" className="round-button back-sky px-1 md:px-1.5 md:min-w-7 h-8"
      aria-label="부분 일괄 예약 옵션" aria-expanded={open} disabled={!session}
      onClick={() => { focusRequested.current = !open; setOpen(!open); }}
      onKeyDown={(e) => {
        if (e.key === 'ArrowDown') {
          e.preventDefault();
          if (open) panel.current?.querySelector('button')?.focus({ preventScroll: true });
          else { focusRequested.current = true; show(); }
        }
      }}>
      <FaChevronDown size={10} />
    </button>
    </Tooltip>
    {open && createPortal(<div ref={panel} role="group" aria-label="부분 일괄 예약"
      className="fixed z-[var(--z-widget)] bg-[var(--c-surface-2)] text-default border line-color rounded-lg shadow-lg p-1 flex flex-col gap-1"
      style={{ ...position, maxWidth: 'calc(100vw - 8px)' }}>
      <button type="button" className="btn-ghost text-left px-3 py-2" onClick={() => reserve('empty')}>빈 씬만 일괄 예약</button>
      <button type="button" className="btn-ghost text-left px-3 py-2" onClick={() => reserve('no-favorites')}>즐겨찾기 이미지 없는 씬만 예약</button>
      {/* 예약 그룹: 줄을 누르면 그 그룹의 씬에만 예약(지금 선택과 무관) */}
      <div className="border-t line-color mt-1 pt-1 flex flex-col gap-1" data-queue-groups="">
        <div className="px-3 pt-1 text-xs text-muted">{SCENE_QUEUE_GROUP_TEXT.section}</div>
        {queueGroups.length === 0 && (
          <p className="px-3 pb-1 text-xs text-faint max-w-64">{SCENE_QUEUE_GROUP_TEXT.empty}</p>
        )}
        <div className="flex flex-col gap-1 max-h-60 overflow-y-auto">
          {queueGroups.map((group) => (
            <button key={group.id} type="button" className="btn-ghost text-left px-3 py-2 flex items-center gap-2"
              data-queue-group={group.label}
              onClick={() => reserveGroup(group)}>
              <span className="flex-1">{SCENE_QUEUE_GROUP_TEXT.reserve(group.label)}</span>
              <span className="text-xs text-muted flex-none tabular-nums">{SCENE_QUEUE_GROUP_TEXT.count(group.scenes.length)}</span>
            </button>
          ))}
        </div>
      </div>
    </div>, themePortalRoot(anchor.current))}
  </span>;
}
