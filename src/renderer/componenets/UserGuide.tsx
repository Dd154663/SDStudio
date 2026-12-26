import { Fragment, ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  FaArrowRight,
  FaBookOpen,
  FaChevronDown,
  FaChevronRight,
  FaExclamationTriangle,
  FaListUl,
  FaRegLightbulb,
} from 'react-icons/fa';
import { isMobile } from '../models';
import { appState } from '../models/AppService';
import {
  filterGuidePages,
  findGuidePageIndex,
  GUIDE_CHAPTERS,
  GUIDE_PAGES,
  GuideBlock,
} from '../models/userGuideContent';
import { ListSearchBar } from './ListSearchBar';
import ModalOverlay, { scrollOverlayBodyToTop } from './ModalOverlay';

// 창을 닫았다가 같은 세션에서 다시 열 때 읽던 절·펼친 장·선택한 경로 탭을 유지한다.
let lastPageIndex = 0;
let lastExpandedPart = 0;
const lastTabByGroup: Record<string, string> = {};

/** [[UI 경로]], `인라인 코드`, **강조** 표기를 테마 토큰 기반 요소로 변환한다. */
function renderInline(text: string): ReactNode {
  const tokenRe = /(\[\[[^\]]+\]\]|`[^`]+`|\*\*[^*]+\*\*)/g;
  const parts = text.split(tokenRe);
  return parts.map((part, idx) => {
    if (part.startsWith('[[') && part.endsWith(']]')) {
      return (
        <span
          key={idx}
          className="inline-flex items-center px-1.5 py-0.5 mx-0.5 rounded border line-color bg-[var(--c-zone)] text-default text-[0.86em] font-medium leading-snug align-baseline"
        >
          {part.slice(2, -2)}
        </span>
      );
    }
    if (part.startsWith('`') && part.endsWith('`')) {
      return (
        <code
          key={idx}
          className="px-1.5 py-0.5 mx-0.5 rounded bg-[var(--c-zone)] text-default font-mono text-[0.88em]"
        >
          {part.slice(1, -1)}
        </code>
      );
    }
    if (part.startsWith('**') && part.endsWith('**')) {
      return (
        <strong key={idx} className="font-semibold text-default">
          {part.slice(2, -2)}
        </strong>
      );
    }
    return <Fragment key={idx}>{part}</Fragment>;
  });
}

function GuideCallout({ tone, title, text }: { tone: 'info' | 'warn'; title?: string; text: string }) {
  const isWarn = tone === 'warn';
  return (
    <div
      className={
        isWarn
          ? 'flex items-start gap-2.5 rounded-lg border line-color border-l-4 border-l-[var(--c-yellow-bg)] bg-[var(--c-zone)] p-4 text-sm leading-6 text-body'
          : 'flex items-start gap-2.5 rounded-lg bg-[var(--c-selected-bg)] p-4 text-sm leading-6 text-body'
      }
    >
      {isWarn ? (
        <FaExclamationTriangle className="text-default flex-none mt-1" size={14} aria-hidden="true" />
      ) : (
        <FaRegLightbulb className="text-link flex-none mt-1" size={14} aria-hidden="true" />
      )}
      <div className="min-w-0">
        {title && <strong className="text-default font-semibold mr-1.5">{title}</strong>}
        <span>{renderInline(text)}</span>
      </div>
    </div>
  );
}

function GuideBlocks({
  blocks,
  tabState,
  onSelectTab,
  onNavigate,
}: {
  blocks: readonly GuideBlock[];
  tabState: Record<string, string>;
  onSelectTab: (groupId: string, tabId: string) => void;
  onNavigate: (pageId: string) => void;
}) {
  return (
    <div className="space-y-4">
      {blocks.map((block, idx) => {
        switch (block.type) {
          case 'heading':
            return (
              <h4
                key={idx}
                className="text-lg font-semibold text-default pt-5 mt-6 border-t line-color first:mt-0 first:pt-0 first:border-t-0"
              >
                {block.text}
              </h4>
            );
          case 'paragraph':
            return (
              <p key={idx} className="text-base leading-7 text-body">
                {renderInline(block.text)}
              </p>
            );
          case 'code':
            return (
              <div key={idx} className="space-y-1.5">
                {block.label && <p className="text-xs font-medium text-muted">{block.label}</p>}
                <code className="block rounded-lg border line-color bg-[var(--c-zone)] p-4 font-mono text-sm leading-6 text-default [overflow-wrap:anywhere]">
                  {block.text}
                </code>
              </div>
            );
          case 'callout':
            return <GuideCallout key={idx} tone={block.tone} title={block.title} text={block.text} />;
          case 'steps':
            return (
              <ol key={idx} className="space-y-6">
                {block.items.map((step, i) => (
                  <li key={step.title}>
                    <h5 className="text-default font-semibold text-base sm:text-lg flex gap-3 items-start">
                      <span className="flex-none rounded-full text-link text-sm bg-[var(--c-selected-bg)] w-7 h-7 grid place-items-center tabular-nums">
                        {i + 1}
                      </span>
                      <span className="pt-0.5">{step.title}</span>
                    </h5>
                    <div className="sm:ml-10 space-y-3 mt-2.5 text-base leading-7 text-body">
                      <p>{renderInline(step.body)}</p>
                      {step.code && (
                        <code className="block rounded-lg border line-color bg-[var(--c-zone)] p-3.5 font-mono text-sm leading-6 text-default [overflow-wrap:anywhere]">
                          {step.code}
                        </code>
                      )}
                      {step.note && (
                        <GuideCallout tone={step.note.tone} title={step.note.title} text={step.note.text} />
                      )}
                    </div>
                  </li>
                ))}
              </ol>
            );
          case 'table':
            return (
              <div key={idx} className="overflow-x-auto rounded-lg border line-color">
                <table className="w-full min-w-[28rem] border-collapse text-sm text-body">
                  <thead>
                    <tr className="bg-[var(--c-zone)] text-default border-b line-color">
                      {block.headers.map((header) => (
                        <th key={header} className="px-3.5 py-2.5 text-left font-semibold align-top">
                          {header}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {block.rows.map((row, rIdx) => (
                      <tr key={rIdx} className="border-b line-color last:border-b-0">
                        {row.map((cell, cIdx) => (
                          <td
                            key={cIdx}
                            className={
                              'px-3.5 py-2.5 align-top leading-6 ' +
                              (cIdx === 0 ? 'font-medium text-default whitespace-nowrap' : '')
                            }
                          >
                            {renderInline(cell)}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            );
          case 'tabs': {
            const activeId = tabState[block.groupId] ?? block.items[0]?.id;
            const activeTab = block.items.find((t) => t.id === activeId) ?? block.items[0];
            if (!activeTab) return null;
            return (
              <div key={idx} className="space-y-4">
                <div
                  role="tablist"
                  className="inline-flex flex-wrap gap-1 rounded-lg border line-color bg-[var(--c-zone)] p-1"
                >
                  {block.items.map((tab) => {
                    const selected = tab.id === activeTab.id;
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        role="tab"
                        aria-selected={selected}
                        onClick={() => onSelectTab(block.groupId, tab.id)}
                        className={
                          'rounded-md px-3.5 py-1.5 text-sm transition-colors ' +
                          (selected
                            ? 'bg-[var(--c-surface)] text-link font-semibold shadow-sm'
                            : 'text-sub hover:text-default')
                        }
                      >
                        {tab.label}
                      </button>
                    );
                  })}
                </div>
                <div role="tabpanel" className="rounded-xl border line-color p-4 sm:p-5">
                  <GuideBlocks
                    blocks={activeTab.blocks}
                    tabState={tabState}
                    onSelectTab={onSelectTab}
                    onNavigate={onNavigate}
                  />
                </div>
              </div>
            );
          }
          case 'links':
            return (
              <div key={idx} className="pt-4 mt-6 border-t line-color space-y-2">
                {block.title && <p className="text-sm font-semibold text-default">{block.title}</p>}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {block.items.map((item) => (
                    <button
                      key={item.pageId}
                      type="button"
                      onClick={() => onNavigate(item.pageId)}
                      className="btn-ghost flex items-center justify-between gap-2 rounded-lg border line-color px-3.5 py-2.5 text-left text-sm text-default"
                    >
                      <span className="min-w-0">
                        <span className="block font-medium text-link">{item.label}</span>
                        {item.note && <span className="block text-xs text-muted mt-0.5">{item.note}</span>}
                      </span>
                      <FaArrowRight size={12} className="flex-none text-muted" aria-hidden="true" />
                    </button>
                  ))}
                </div>
              </div>
            );
        }
      })}
    </div>
  );
}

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

export function UserGuide() {
  const [page, setPage] = useState(() => (lastPageIndex < GUIDE_PAGES.length ? lastPageIndex : 0));
  const [expanded, setExpanded] = useState(() => lastExpandedPart);
  const [tabState, setTabState] = useState<Record<string, string>>(() => ({ ...lastTabByGroup }));
  const [query, setQuery] = useState('');
  const [showIndex, setShowIndex] = useState(false);
  const [narrow, setNarrow] = useState(() => window.innerWidth < 820);
  const compact = isMobile || narrow;
  const current = GUIDE_PAGES[page] ?? GUIDE_PAGES[0];
  const article = useRef<HTMLElement>(null);
  const index = useRef<HTMLElement>(null);
  const search = query.trim();
  const matches = filterGuidePages(query);

  useEffect(() => {
    const resize = () => setNarrow(window.innerWidth < 820);
    window.addEventListener('resize', resize);
    return () => window.removeEventListener('resize', resize);
  }, []);

  useLayoutEffect(() => {
    if (article.current) {
      if (isMobile) article.current.scrollTop = 0;
      else scrollOverlayBodyToTop(article.current);
    }
    index.current?.querySelector('[aria-current="page"]')?.scrollIntoView({ block: 'nearest' });
  }, [page]);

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

  const contents = (
    <nav ref={index} aria-label="설명서 목차" className="p-3 text-sm text-default [overflow-wrap:anywhere]">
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
              <button
                type="button"
                className="btn-ghost rounded-lg flex items-center w-full gap-2 px-2 py-3 text-left font-semibold text-default"
                aria-expanded={open}
                onClick={() => toggleChapter(part, open)}
              >
                <span className="text-link tabular-nums">0{part + 1}</span>
                <span className="flex-1">{chapter.name}</span>
                {open ? <FaChevronDown size={11} /> : <FaChevronRight size={11} />}
              </button>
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
                    className={
                      'btn-ghost flex items-baseline gap-2 w-full rounded-lg pl-4 pr-2 py-2.5 text-left ' +
                      (selected ? 'bg-[var(--c-selected-bg)] text-link font-semibold' : 'text-sub')
                    }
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
  return (
    <ModalOverlay
      isOpen
      onClose={() => {
        appState.guideOpen = false;
      }}
      size={isMobile ? 'full' : 'xl'}
      bodyPadding="none"
      title={
        <span className="flex items-center gap-2 flex-wrap text-default">
          <FaBookOpen className="text-link" />
          <span>사용 설명서</span>
        </span>
      }
      aside={compact ? undefined : contents}
      toolbar={
        compact && (
          <div className="flex items-center justify-between w-full text-sm text-default">
            <button
              type="button"
              className="btn-ghost flex items-center gap-2 py-2 px-1 rounded text-default"
              aria-expanded={showIndex}
              onClick={() => setShowIndex(!showIndex)}
            >
              <FaListUl />
              {showIndex ? '본문으로' : '목차'}
            </button>
            <span className="text-muted tabular-nums">
              {page + 1} / {GUIDE_PAGES.length}
            </span>
          </div>
        )
      }
    >
      {browsing && <div className={isMobile ? 'h-full overflow-auto' : ''}>{contents}</div>}
      <article
        ref={article}
        hidden={browsing}
        className={
          'bg-[var(--c-surface)] text-default select-text [overflow-wrap:anywhere] ' +
          (isMobile ? 'h-full overflow-auto' : 'min-h-full')
        }
      >
        <div className="mx-auto max-w-[48rem] px-5 sm:px-9 py-7 sm:py-10">
          <p className="flex items-center gap-2 text-link text-sm font-semibold">
            <span className="tabular-nums">
              {current.part + 1}.{current.section + 1}
            </span>
            <span>{GUIDE_CHAPTERS[current.part].name}</span>
          </p>
          <h3 className="mt-2.5 text-2xl sm:text-3xl font-bold leading-snug tracking-tight text-default">
            {current.title}
          </h3>
          <p className="mt-3.5 text-body leading-7">{renderInline(current.summary)}</p>

          <div className="mt-7 pt-6 border-t line-color">
            <GuideBlocks
              blocks={current.blocks}
              tabState={tabState}
              onSelectTab={selectTab}
              onNavigate={navigateById}
            />
          </div>

          <div className="flex items-start justify-between gap-3 mt-10 pt-5 border-t line-color">
            {[-1, 1].map((delta) => {
              const target = GUIDE_PAGES[page + delta];
              return target ? (
                <button
                  key={delta}
                  type="button"
                  onClick={() => read(page + delta)}
                  className={
                    'btn-ghost rounded-lg p-2 max-w-[48%] text-sm text-default ' +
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
    </ModalOverlay>
  );
}
