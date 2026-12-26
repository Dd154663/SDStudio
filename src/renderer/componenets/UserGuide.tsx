import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  FaArrowRight,
  FaBookOpen,
  FaChevronDown,
  FaChevronRight,
  FaDownload,
  FaFolderOpen,
  FaListUl,
  FaPlay,
  FaTimes,
} from 'react-icons/fa';
import { isMobile, loginService, sessionService, taskQueueService } from '../models';
import { appState } from '../models/AppService';
import { closeHistoryPreview } from '../models/historyPreview';
import { backStackService } from '../models/BackStackService';
import { GUIDE_DOC_METRICS, GUIDE_DOC_STYLE as S } from '../models/guideDocSpec';
import {
  guideInteractiveState,
  GuideTargetId,
  WalkthroughTrack,
} from '../models/guideInteractive';
import {
  downloadGuideSamplePreset,
  GUIDE_SAMPLE_META,
  importGuideSamplePreset,
} from '../models/guideSamplePreset';
import { filterGuidePages, findGuidePageIndex, GUIDE_CHAPTERS, GUIDE_PAGES } from '../models/userGuideContent';
import { extractGuideOutline, GuideDocBlocks, renderGuideInline } from './GuideDocBlocks';
import { ListSearchBar } from './ListSearchBar';
import { OVERLAY_CLOSE_BUTTON_CLASS, OVERLAY_CLOSE_ICON_SIZE } from './ModalOverlay';

// 창을 닫았다가 같은 세션에서 다시 열 때 읽던 절·펼친 장·선택한 경로 탭을 유지한다.
let lastPageIndex = 0;
let lastExpandedPart = 0;
const lastTabByGroup: Record<string, string> = {};

export function GuideButton() {
  return (
    <button
      type="button"
      className="btn-neutral text-default inline-flex items-center gap-2 rounded-full px-4 py-2 text-sm font-semibold"
      onClick={() => {
        appState.guideOpen = true;
      }}
    >
      <FaBookOpen className="text-link" /> 사용 설명서
    </button>
  );
}

export function UserGuide({ closeViewsRef }: { closeViewsRef: React.RefObject<() => Promise<boolean>> }) {
  const [page, setPage] = useState(() => (lastPageIndex < GUIDE_PAGES.length ? lastPageIndex : 0));
  const [expanded, setExpanded] = useState(() => lastExpandedPart);
  const [tabState, setTabState] = useState<Record<string, string>>(() => ({ ...lastTabByGroup }));
  const [query, setQuery] = useState('');
  const [showIndex, setShowIndex] = useState(false);
  const [narrow, setNarrow] = useState(() => window.innerWidth < GUIDE_DOC_METRICS.compactBreakpointPx);
  const compact = isMobile || narrow;
  const current = GUIDE_PAGES[page] ?? GUIDE_PAGES[0];
  const outline = useMemo(() => extractGuideOutline(current.blocks), [current]);
  const [activeOutlineId, setActiveOutlineId] = useState<string>(() => outline[0]?.id ?? '');
  const article = useRef<HTMLElement>(null);
  const index = useRef<HTMLElement>(null);
  const pendingScrollTop = useRef<number | null>(null);
  const search = query.trim();
  const matches = filterGuidePages(query);

  // 위치 보기에서 복귀했을 때 원래 읽던 절과 스크롤 위치를 복원한다.
  useLayoutEffect(() => {
    const snap = guideInteractiveState.consumeReturnSnapshot();
    if (!snap) return;
    const idx = findGuidePageIndex(snap.pageId);
    if (idx >= 0) {
      pendingScrollTop.current = snap.scrollTop;
      lastPageIndex = idx;
      lastExpandedPart = GUIDE_PAGES[idx].part;
      setPage(idx);
      setExpanded(GUIDE_PAGES[idx].part);
    }
  }, []);

  // 문서를 읽는 동안에는 기존 작업 화면을 유지한다. 실제 화면 안내에 진입할 때만 정리.
  const starting = useRef(false);
  const startOnWorkspace = async (start: () => void | Promise<void>) => {
    if (starting.current) return;
    starting.current = true;
    try {
      if (closeViewsRef.current && !(await closeViewsRef.current())) return;
      if (!article.current || !appState.guideOpen) return;
      if (appState.projectDrawerOpen) appState.toggleSideDrawer('project');
      if (appState.historyDrawerOpen) appState.toggleSideDrawer('history');
      if (appState.projectBrowserOpen) appState.projectBrowserOpen = false;
      if (appState.pieceEditorOpen) appState.closePieceEditor();
      closeHistoryPreview();
      await start();
    } finally {
      starting.current = false;
    }
  };

  const handleLocate = (targetId: GuideTargetId) => startOnWorkspace(() => {
    guideInteractiveState.startLocate(targetId, {
      pageId: current.id,
      scrollTop: article.current?.scrollTop ?? 0,
    });
    appState.guideOpen = false;
  });

  const [sampleBusy, setSampleBusy] = useState<'import' | 'download' | null>(null);

  const handleStartWalkthrough = (track: WalkthroughTrack) =>
    startOnWorkspace(() => startWalkthrough(track));

  const startWalkthrough = (
    track: WalkthroughTrack = 'create',
    opts?: { adoptedProjectName?: string; startAtStep?: number },
  ) => {
    const curSession = appState.curSession;
    let frontPrompt = '';
    if (curSession?.selectedWorkflow) {
      try {
        const [, preset] = curSession.getCommonSetup(curSession.selectedWorkflow);
        if (typeof preset?.frontPrompt === 'string') frontPrompt = preset.frontPrompt;
      } catch {}
    }
    const sceneNames = curSession ? curSession.getScenes('scene').map((s) => s.name) : [];
    const pendingQueueCount = taskQueueService.pendingImageCount();
    guideInteractiveState.startWalkthrough({
      track,
      loggedIn: loginService.loggedIn,
      existingProjects: sessionService.list(),
      currentProjectName: curSession?.name ?? null,
      currentFrontPrompt: frontPrompt,
      currentSceneNames: sceneNames,
      pendingQueueCount,
      returnSnapshot: {
        pageId: current.id,
        scrollTop: article.current?.scrollTop ?? 0,
      },
    });
    if (opts?.adoptedProjectName && curSession?.name === opts.adoptedProjectName) {
      guideInteractiveState.adoptPracticeProject(
        curSession.name,
        frontPrompt,
        sceneNames,
        pendingQueueCount,
      );
      if (typeof opts.startAtStep === 'number' && loginService.loggedIn) {
        guideInteractiveState.goToWalkthroughStep(opts.startAtStep);
      }
    }
    appState.guideOpen = false;
  };

  const handleImportSampleAndStart = () => startOnWorkspace(async () => {
    if (sampleBusy) return;
    setSampleBusy('import');
    try {
      const imported = await importGuideSamplePreset();
      if (imported && article.current && appState.guideOpen) {
        // 이미 방금 불러왔으므로 로그인 상태라면 3단계(사전 세팅과 상위 프롬프트 확인)로 바로 진입한다.
        startWalkthrough('import', {
          adoptedProjectName: imported.name,
          startAtStep: 2,
        });
      }
    } catch (e: any) {
      appState.pushMessage(
        '예제 프리셋을 불러오지 못했습니다' + (e?.message ? `: ${e.message}` : '.'),
        'error',
      );
    } finally {
      setSampleBusy(null);
    }
  });

  const handleDownloadSample = async () => {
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

  const close = () => {
    appState.guideOpen = false;
  };

  // PC Esc 및 Android 뒤로 가기 닫기(BackStackService 단일 관문).
  useEffect(() => {
    const handle = backStackService.push(() => close());
    return () => handle.remove();
  }, []);

  // 전체 화면 열림 동안 드래그 오버레이·모바일 드로어 손잡이·글로벌 단축키를 억제한다.
  useEffect(() => {
    appState.incrementModalOverlay();
    return () => appState.decrementModalOverlay();
  }, []);

  useEffect(() => {
    const resize = () => setNarrow(window.innerWidth < GUIDE_DOC_METRICS.compactBreakpointPx);
    window.addEventListener('resize', resize);
    return () => window.removeEventListener('resize', resize);
  }, []);

  useLayoutEffect(() => {
    if (article.current) {
      if (pendingScrollTop.current !== null) {
        article.current.scrollTop = pendingScrollTop.current;
        pendingScrollTop.current = null;
      } else {
        article.current.scrollTop = 0;
      }
    }
    setActiveOutlineId(outline[0]?.id ?? '');
    index.current?.querySelector('[aria-current="page"]')?.scrollIntoView({ block: 'nearest' });
  }, [page, outline]);

  const syncActiveOutline = useCallback(() => {
    const container = article.current;
    if (!container || outline.length === 0) return;
    const containerTop = container.getBoundingClientRect().top;
    let currentId = outline[0].id;
    for (const item of outline) {
      const el = container.querySelector<HTMLElement>(`#${item.id}`);
      if (!el) continue;
      if (el.getBoundingClientRect().top - containerTop <= 96) {
        currentId = item.id;
      } else {
        break;
      }
    }
    setActiveOutlineId((prev) => (prev === currentId ? prev : currentId));
  }, [outline]);

  const read = (i: number) => {
    if (i < 0 || i >= GUIDE_PAGES.length) return;
    lastPageIndex = i;
    lastExpandedPart = GUIDE_PAGES[i].part;
    setPage(i);
    setExpanded(GUIDE_PAGES[i].part);
    setShowIndex(false);
    setQuery('');
  };

  const navigateById = (pageId: string) => {
    const idx = findGuidePageIndex(pageId);
    if (idx >= 0) read(idx);
  };

  const selectTab = (groupId: string, tabId: string) => {
    lastTabByGroup[groupId] = tabId;
    setTabState((prev) => ({ ...prev, [groupId]: tabId }));
  };

  const toggleChapter = (part: number, open: boolean) => {
    const next = open ? -1 : part;
    lastExpandedPart = next;
    setExpanded(next);
  };

  const jumpToSection = (sectionId: string) => {
    setActiveOutlineId(sectionId);
    const container = article.current;
    if (!container) return;
    const target = container.querySelector<HTMLElement>(`#${sectionId}`);
    target?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const contents = (
    <nav ref={index} aria-label="설명서 목차" className={S.tocNav}>
      <ListSearchBar
        className="mb-4"
        placeholder="제목·키워드·본문 검색"
        query={query}
        onQueryChange={setQuery}
        shown={matches.length}
        total={GUIDE_PAGES.length}
      />
      {GUIDE_CHAPTERS.map((chapter, part) => {
        const entries = matches.filter((entry) => entry.part === part);
        if (!entries.length) return null;
        const open = !!search || expanded === part;
        return (
          <div key={chapter.id} className="mb-1">
            {search ? (
              <div className="flex items-center gap-2 px-2 py-2.5 font-semibold text-default">
                <span className="text-link tabular-nums">0{part + 1}</span>
                <span className="flex-1">{chapter.name}</span>
              </div>
            ) : (
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  className="btn-ghost rounded-lg flex items-center flex-1 min-w-0 gap-2 px-2 py-2.5 text-left font-semibold text-default"
                  aria-expanded={open}
                  onClick={() => toggleChapter(part, open)}
                >
                  <span className="text-link tabular-nums">0{part + 1}</span>
                  <span className="flex-1 truncate">{chapter.name}</span>
                  {open ? <FaChevronDown size={11} /> : <FaChevronRight size={11} />}
                </button>
                {part === 0 && (
                  <button
                    type="button"
                    onClick={() =>
                      handleStartWalkthrough(current.id === 'start-import' ? 'import' : 'create')
                    }
                    title="1파트 화면 따라하기 시작"
                    className="btn-neutral text-link bg-[var(--c-selected-bg)] rounded-full px-2 py-1 text-[11px] font-semibold inline-flex items-center gap-1 flex-none whitespace-nowrap"
                  >
                    <FaPlay size={8} aria-hidden="true" />
                    <span>따라하기</span>
                  </button>
                )}
              </div>
            )}
            {open &&
              entries.map((entry) => {
                const entryIndex = GUIDE_PAGES.indexOf(entry);
                const selected = current.id === entry.id;
                return (
                  <button
                    key={entry.id}
                    type="button"
                    aria-current={selected ? 'page' : undefined}
                    onClick={() => read(entryIndex)}
                    className={`${S.tocEntryBase} ${selected ? S.tocEntryActive : S.tocEntryIdle}`}
                  >
                    <span className="flex-none whitespace-nowrap text-xs tabular-nums">
                      {part + 1}.{entry.section + 1}
                    </span>
                    <span className="flex-1">{entry.title}</span>
                  </button>
                );
              })}
          </div>
        );
      })}
      {!matches.length && <p className="text-muted p-2">일치하는 항목이 없습니다.</p>}
    </nav>
  );

  const browsing = compact && showIndex;

  // PC: TobBar 아래 전체 영역을 덮어 타이틀바(최소화·닫기·환경설정·설명서 토글)를 유지한다.
  // z-index: --z-prompt-back(1400) = FloatView(100)·위젯(1000) 위, 환경설정·모달(--z-modal 2000) 아래.
  // 모바일: 화면 전체 fixed inset-0 z-[var(--z-modal)] (모바일 드로어 손잡이는 modalOverlayCount 가 숨김).
  const rootClass = isMobile
    ? 'fixed inset-0 z-[var(--z-modal)] flex flex-col bg-[var(--c-surface)] text-default overflow-hidden'
    : 'absolute inset-0 z-[var(--z-prompt-back)] flex flex-col bg-[var(--c-surface)] text-default overflow-hidden';

  return (
    <section role="region" aria-label="사용 설명서" className={rootClass}>
      {/* 상단 서브 헤더 바 */}
      <header className="flex-none flex items-center justify-between gap-3 px-4 sm:px-5 h-12 border-b line-color bg-[var(--c-surface-2)]">
        <div className="flex items-center gap-2.5 min-w-0">
          {compact ? (
            <button
              type="button"
              className="btn-ghost flex items-center gap-2 px-2 py-1.5 rounded-lg text-sm font-medium text-default"
              aria-expanded={showIndex}
              onClick={() => setShowIndex(!showIndex)}
            >
              <FaListUl size={13} />
              <span>{showIndex ? '본문으로' : '목차'}</span>
            </button>
          ) : (
            <span className="flex items-center gap-2 text-sm font-semibold text-default">
              <FaBookOpen className="text-link" size={14} />
              <span>사용 설명서</span>
            </span>
          )}
          <span className="hidden sm:inline text-muted text-xs">/</span>
          <span className="hidden sm:inline text-xs text-sub truncate">
            {GUIDE_CHAPTERS[current.part].name} · {current.title}
          </span>
        </div>
        <div className="flex items-center gap-2 flex-none">
          {compact && (
            <span className="text-xs text-muted tabular-nums">
              {page + 1} / {GUIDE_PAGES.length}
            </span>
          )}
          <button
            type="button"
            onClick={close}
            className="btn-neutral text-default hidden sm:inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium"
          >
            <span>작업 화면으로</span>
            <span className="text-muted">(Esc)</span>
          </button>
          <button
            type="button"
            onClick={close}
            aria-label="사용 설명서 닫기"
            className={OVERLAY_CLOSE_BUTTON_CLASS}
          >
            <FaTimes size={OVERLAY_CLOSE_ICON_SIZE} />
          </button>
        </div>
      </header>

      {/* 본문 영역: 넓은 PC 3열(전체 목차 | 본문 | 이 페이지 목차), 중간 PC 2열, 좁은 화면/모바일 1열 */}
      <div className="flex-1 min-h-0 flex">
        {!compact && <aside className={S.tocAside}>{contents}</aside>}

        {browsing && <div className="flex-1 min-w-0 overflow-y-auto bg-[var(--c-surface-2)]">{contents}</div>}

        <article ref={article} hidden={browsing} onScroll={syncActiveOutline} className={S.articleScroll}>
          <div className={S.articleInner}>
            <p className={S.pageKicker}>
              <span className="tabular-nums">
                {current.part + 1}.{current.section + 1}
              </span>
              <span>{GUIDE_CHAPTERS[current.part].name}</span>
            </p>
            <h1 className={S.pageTitle}>{current.title}</h1>
            <p className={S.pageSummary}>{renderGuideInline(current.summary)}</p>

            {current.id === 'start-setup' && (
              <div className="mt-6 space-y-3">
                <div className="rounded-xl border border-[var(--c-link)]/40 bg-[var(--c-selected-bg)] px-4 py-3.5 flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <p className="text-[13.5px] font-bold dark:font-semibold text-default">
                      화면을 보며 직접 따라 해 보세요
                    </p>
                    <p className="text-[12.5px] text-sub leading-5">
                      로그인부터 결과 확인까지 7단계로 안내합니다. 이미지 생성 단계는 비용 없이 건너뛸 수 있습니다.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleStartWalkthrough('create')}
                    className="btn-solid-sky rounded-full px-4 py-2 text-[13px] font-semibold inline-flex items-center gap-1.5 flex-none whitespace-nowrap"
                  >
                    <FaPlay size={10} aria-hidden="true" />
                    <span>1파트 따라하기 시작</span>
                  </button>
                </div>

                <div className="rounded-xl border line-color bg-[var(--c-surface-2)] px-4 py-3 flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <p className="text-[13px] font-bold dark:font-semibold text-default">
                      외부 프리셋을 빠르게 사용하고 싶나요?
                    </p>
                    <p className="text-[12px] text-sub leading-5">
                      공유받은 프로젝트(.json)·백업(.tar)·그림체 프리셋을 열거나 내장 예제로 바로 따라 해 볼 수 있습니다.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => navigateById('start-import')}
                    className="btn-neutral text-link border border-[var(--c-link)]/40 rounded-full px-3.5 py-1.5 text-[12.5px] font-semibold inline-flex items-center gap-1.5 flex-none whitespace-nowrap"
                  >
                    <span>공유 자료로 시작 (빠른 사용)</span>
                    <FaArrowRight size={10} aria-hidden="true" />
                  </button>
                </div>
              </div>
            )}

            {current.id === 'start-import' && (
              <div className="mt-6 rounded-xl border border-[var(--c-link)]/40 bg-[var(--c-selected-bg)] p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <p className="text-[13.5px] font-bold dark:font-semibold text-default">
                      공유받은 프리셋으로 6단계 빠른 사용 따라하기
                    </p>
                    <p className="text-[12.5px] text-sub leading-5">
                      파일 불러오기, 사전 세팅·프롬프트 조각·조합 수 확인과 안전한 시험 생성까지 안내합니다.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleStartWalkthrough('import')}
                    className="btn-solid-sky rounded-full px-4 py-2 text-[13px] font-semibold inline-flex items-center gap-1.5 flex-none whitespace-nowrap"
                  >
                    <FaPlay size={10} aria-hidden="true" />
                    <span>빠른 사용 따라하기 시작</span>
                  </button>
                </div>

                <div className="pt-3 border-t line-color flex flex-wrap items-center justify-between gap-2.5">
                  <p className="text-[12px] text-sub leading-5 min-w-0 flex-1">
                    공유 파일이 없다면 내장 레퍼런스 프리셋(씬 {GUIDE_SAMPLE_META.sceneCount}개 · 로컬 조각{' '}
                    {GUIDE_SAMPLE_META.pieceGroupCount}개)을 바로 불러오거나 파일로 저장해 연습할 수 있습니다.
                  </p>
                  <div className="flex flex-wrap items-center gap-2 flex-none">
                    <button
                      type="button"
                      disabled={sampleBusy !== null}
                      onClick={() => void handleImportSampleAndStart()}
                      className="btn-neutral text-default border line-color bg-[var(--c-surface)] rounded-full px-3 py-1.5 text-[12px] font-semibold inline-flex items-center gap-1.5 whitespace-nowrap disabled:opacity-60"
                    >
                      <FaFolderOpen size={11} className="text-link" aria-hidden="true" />
                      <span>
                        {sampleBusy === 'import' ? '불러오는 중...' : '예제 바로 불러와 시작'}
                      </span>
                    </button>
                    <button
                      type="button"
                      disabled={sampleBusy !== null}
                      onClick={() => void handleDownloadSample()}
                      className="btn-neutral text-sub border line-color bg-[var(--c-surface)] rounded-full px-3 py-1.5 text-[12px] font-medium inline-flex items-center gap-1.5 whitespace-nowrap disabled:opacity-60"
                    >
                      <FaDownload size={10} aria-hidden="true" />
                      <span>
                        {sampleBusy === 'download' ? '저장 중...' : '예제 파일 다운로드 (.json)'}
                      </span>
                    </button>
                  </div>
                </div>
              </div>
            )}

            <div className={S.pageBodyWrap}>
              <GuideDocBlocks
                blocks={current.blocks}
                tabState={tabState}
                onSelectTab={selectTab}
                onNavigate={navigateById}
                onLocate={handleLocate}
                topLevel
              />
            </div>

            <div className={S.pagerWrap}>
              {[-1, 1].map((delta) => {
                const target = GUIDE_PAGES[page + delta];
                return target ? (
                  <button
                    key={delta}
                    type="button"
                    onClick={() => read(page + delta)}
                    className={
                      'btn-ghost rounded-lg p-2 max-w-[48%] text-[13.5px] text-default ' +
                      (delta < 0 ? 'text-left' : 'text-right ml-auto')
                    }
                  >
                    <span className="block text-link font-semibold mb-1">{delta < 0 ? '← 이전' : '다음 →'}</span>
                    {target.title}
                  </button>
                ) : null;
              })}
            </div>
          </div>
        </article>

        {!compact && outline.length > 0 && (
          <aside aria-label="이 페이지 목차" className={S.outlineAside}>
            <p className={S.outlineHeading}>이 페이지</p>
            <ul className={S.outlineList}>
              {outline.map((item) => {
                const active = activeOutlineId === item.id;
                return (
                  <li key={item.id}>
                    <button
                      type="button"
                      aria-current={active ? 'location' : undefined}
                      onClick={() => jumpToSection(item.id)}
                      className={`${S.outlineButtonBase} ${active ? S.outlineButtonActive : S.outlineButtonIdle}`}
                    >
                      {item.label}
                    </button>
                  </li>
                );
              })}
            </ul>
          </aside>
        )}
      </div>
    </section>
  );
}
