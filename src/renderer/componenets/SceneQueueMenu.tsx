import { ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { FaChevronDown, FaTrash } from 'react-icons/fa';
import { Session } from '../models/types';
import { addScenesToQueue, SceneQueueFilter } from '../models/sceneQueueActions';
import { backStackService } from '../models/BackStackService';
import { appState } from '../models/AppService';
import { sessionService } from '../models';
import { selectedScenesOfType } from '../models/sceneSelection';
import {
  deleteSceneSet,
  listSceneSets,
  normalizeSceneSetName,
  saveSceneSet,
  SCENE_SET_NAME_MAX,
  SCENE_SET_TEXT,
  SceneSetInfo,
} from '../models/sceneSets';
import { ActionIcon } from './ActionIcon';
import { promptName } from '../models/nameInput';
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
    // 메뉴 안(씬 묶음 목록)의 스크롤로는 닫지 않는다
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

  // ── 씬 묶음(2026-12-14, models/sceneSets.ts): 미리 저장해 둔 씬들에 한 번에 예약 ──
  // 목록은 메뉴를 열 때마다 씬 메타에서 다시 읽는다(따로 든 상태 없음).
  const sceneSets: SceneSetInfo[] = open && session ? listSceneSets(session, type) : [];
  const selectedForSet = () =>
    session
      ? selectedScenesOfType(
          { names: appState.selectedScenes, type: appState.selectedScenesType },
          type,
          session.getScenes(type),
        )
      : [];
  const selectedForSetCount = open ? selectedForSet().length : 0;
  const reserveSet = (name: string) => {
    setOpen(false);
    if (session) void addScenesToQueue(session, type, false, 'all', name);
  };
  const selectSet = (set: SceneSetInfo) => {
    setOpen(false);
    appState.clearSceneSelection();
    appState.addScenesToSelection(set.scenes.map((scene) => scene.name), type);
    appState.sceneSelectionMode = true;
    appState.pushMessage(SCENE_SET_TEXT.selected(set.name, set.scenes.length));
  };
  const removeSet = async (set: SceneSetInfo) => {
    setOpen(false);
    if (!session) return;
    const ok = await appState.confirmAsync({
      text: SCENE_SET_TEXT.askRemove(set.name),
      confirmText: '삭제',
      danger: true,
    });
    if (!ok || appState.curSession !== session) return;
    if (deleteSceneSet(session, type, set.name) === 0) return;
    sessionService.markDirty(session.name);
    appState.pushMessage(SCENE_SET_TEXT.removed(set.name));
  };
  const saveSet = async () => {
    setOpen(false);
    if (!session) return;
    // 같은 이름은 막지 않는다(아래에서 바꿀지 묻는다)
    const input = await promptName({
      title: SCENE_SET_TEXT.askName,
      kind: 'sceneSet',
      maxLength: SCENE_SET_NAME_MAX,
    });
    if (input === undefined) return;
    const name = normalizeSceneSetName(input);
    if (!name) {
      appState.pushMessage(SCENE_SET_TEXT.badName);
      return;
    }
    if (appState.curSession !== session) return;
    // 이름을 적는 동안 선택이 바뀌었을 수 있어 저장 직전의 선택을 쓴다
    let scenes = selectedForSet();
    if (scenes.length === 0) return;
    if (listSceneSets(session, type).some((set) => set.name === name)) {
      const ok = await appState.confirmAsync({
        text: SCENE_SET_TEXT.askOverwrite(name, scenes.length),
        confirmText: SCENE_SET_TEXT.overwrite,
      });
      if (!ok || appState.curSession !== session) return;
      scenes = selectedForSet();
      if (scenes.length === 0) return;
    }
    const saved = saveSceneSet(session, type, name, scenes);
    if (saved === 0) return;
    sessionService.markDirty(session.name);
    appState.pushMessage(SCENE_SET_TEXT.saved(name, saved));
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
      {/* 씬 묶음: 이름을 누르면 그 묶음의 씬에 예약, 오른쪽 두 버튼 = 선택으로 불러오기·삭제 */}
      <div className="border-t line-color mt-1 pt-1 flex flex-col gap-1" data-scene-sets="">
        <div className="px-3 pt-1 text-xs text-muted">{SCENE_SET_TEXT.section}</div>
        {sceneSets.length === 0 && (
          <p className="px-3 pb-1 text-xs text-faint max-w-64">{SCENE_SET_TEXT.empty}</p>
        )}
        <div className="flex flex-col gap-1 max-h-60 overflow-y-auto">
          {sceneSets.map((set) => (
            <div key={set.name} className="flex items-center gap-1" data-scene-set={set.name}>
              <button type="button" className="btn-ghost text-left px-3 py-2 flex-1 min-w-0 flex items-center gap-2"
                aria-label={SCENE_SET_TEXT.reserveLabel(set.name, set.scenes.length)}
                title={SCENE_SET_TEXT.reserveLabel(set.name, set.scenes.length)}
                onClick={() => reserveSet(set.name)}>
                <span className="truncate">{set.name}</span>
                <span className="text-xs text-muted flex-none tabular-nums">{SCENE_SET_TEXT.count(set.scenes.length)}</span>
              </button>
              <Tooltip content={SCENE_SET_TEXT.select}>
                <button type="button" className="btn-ghost rounded p-2 flex-none text-muted"
                  aria-label={`${set.name}: ${SCENE_SET_TEXT.select}`}
                  onClick={() => selectSet(set)}>
                  <ActionIcon id="multi-select" size={16} />
                </button>
              </Tooltip>
              <Tooltip content={SCENE_SET_TEXT.remove}>
                <button type="button" className="btn-ghost rounded p-2 flex-none text-muted hover:text-red-500"
                  aria-label={`${set.name}: ${SCENE_SET_TEXT.remove}`}
                  onClick={() => void removeSet(set)}>
                  <FaTrash size={14} />
                </button>
              </Tooltip>
            </div>
          ))}
        </div>
        <button type="button" className="btn-ghost text-left px-3 py-2 disabled:opacity-50"
          disabled={selectedForSetCount === 0}
          data-scene-set-save=""
          onClick={() => void saveSet()}>
          {SCENE_SET_TEXT.save(selectedForSetCount)}
        </button>
      </div>
    </div>, themePortalRoot(anchor.current))}
  </span>;
}
