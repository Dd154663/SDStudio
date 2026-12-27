// 문서형 가이드 공용 블록 렌더러 — 단일 출처(SPEC_GUIDE 「문서형 가이드 규격」).
// UserGuide 외의 다른 가이드·안내 화면에서도 동일한 타이포그래피·간격·강조 규칙으로 문서를 렌더링한다.
import { Fragment, ReactNode } from 'react';
import { FaArrowRight, FaCrosshairs, FaExclamationTriangle } from 'react-icons/fa';
import { GUIDE_DOC_STYLE as S } from '../models/guideDocSpec';
import { platform } from '../models/platform';
import { GUIDE_TARGETS, type GuideTargetId } from '../models/guideInteractive';
import { GUIDE_PAGES, type GuideBlock } from '../models/userGuideContent';
import { GuideDiagram, GuideFigure } from './GuideDiagrams';

export interface GuideOutlineItem {
  id: string;
  label: string;
}

/** **UI 버튼·강조**(및 레거시 [[...]])는 세미볼드로, `입력값·태그`만 인라인 코드로 렌더링한다. */
export function renderGuideInline(text: string): ReactNode {
  const tokenRe = /(\[\[[^\]]+\]\]|`[^`]+`|\*\*[^*]+\*\*)/g;
  const parts = text.split(tokenRe);
  return parts.map((part, idx) => {
    if ((part.startsWith('**') && part.endsWith('**')) || (part.startsWith('[[') && part.endsWith(']]'))) {
      return (
        <strong key={idx} className={S.inlineStrong}>
          {part.slice(2, -2)}
        </strong>
      );
    }
    if (part.startsWith('`') && part.endsWith('`')) {
      return (
        <code key={idx} className={S.inlineCode}>
          {part.slice(1, -1)}
        </code>
      );
    }
    return <Fragment key={idx}>{part}</Fragment>;
  });
}

export function GuideBullets({ items }: { items: readonly string[] }) {
  return (
    <ul className={S.bullets}>
      {items.map((item, idx) => (
        <li key={idx}>{renderGuideInline(item)}</li>
      ))}
    </ul>
  );
}

export function GuideCallout({
  tone,
  title,
  text,
}: {
  tone: 'info' | 'warn';
  title?: string;
  text: string;
}) {
  if (tone === 'warn') {
    return (
      <div className={S.calloutWarn}>
        <FaExclamationTriangle className="text-default flex-none mt-1" size={13} aria-hidden="true" />
        <div className="min-w-0">
          {title && <strong className={S.calloutTitle}>{title}</strong>}
          <span>{renderGuideInline(text)}</span>
        </div>
      </div>
    );
  }
  return (
    <div className={S.calloutInfo}>
      {title && <strong className={S.calloutTitle}>{title}</strong>}
      <span>{renderGuideInline(text)}</span>
    </div>
  );
}

/** 현재 문서의 우측 「이 페이지」 목차 항목을 추출한다(소제목 우선, 없으면 최상위 단계 제목). */
export function extractGuideOutline(blocks: readonly GuideBlock[]): GuideOutlineItem[] {
  const headings: GuideOutlineItem[] = [];
  blocks.forEach((b, idx) => {
    if (b.type === 'feature') headings.push({ id: `guide-block-${idx}`, label: b.title });
    if (b.type === 'heading') headings.push({ id: `guide-block-${idx}`, label: b.text });
  });
  if (headings.length >= 2) return headings;
  const steps: GuideOutlineItem[] = [];
  blocks.forEach((b, idx) => {
    if (b.type === 'steps') {
      b.items.forEach((s, sIdx) => {
        steps.push({ id: `guide-step-${idx}-${sIdx}`, label: `${sIdx + 1}. ${s.title}` });
      });
    }
  });
  return steps.length >= 2 ? steps : [];
}

export function GuideDocBlocks({
  blocks,
  tabState = {},
  onSelectTab,
  onNavigate,
  onLocate,
  topLevel = false,
}: {
  blocks: readonly GuideBlock[];
  tabState?: Record<string, string>;
  onSelectTab?: (groupId: string, tabId: string) => void;
  onNavigate?: (pageId: string) => void;
  onLocate?: (targetId: GuideTargetId) => void;
  topLevel?: boolean;
}) {
  const device = platform.isMobile ? 'mobile' : 'pc';
  return (
    <div className={S.blocksStack}>
      {blocks.map((block, idx) => {
        switch (block.type) {
          case 'heading':
            return (
              <h4 key={idx} id={topLevel ? `guide-block-${idx}` : undefined} className={S.sectionHeading}>
                {block.text}
              </h4>
            );
          case 'paragraph':
            return (
              <p key={idx} className={S.paragraph}>
                {renderGuideInline(block.text)}
              </p>
            );
          case 'bullets':
            return <GuideBullets key={idx} items={block.items} />;
          case 'code':
            return (
              <div key={idx} className="space-y-1.5">
                {block.label && <p className={S.codeBlockLabel}>{block.label}</p>}
                <code className={S.codeBlock}>{block.text}</code>
              </div>
            );
          case 'callout':
            return <GuideCallout key={idx} tone={block.tone} title={block.title} text={block.text} />;
          case 'diagram':
            return <GuideDiagram key={`${idx}-${block.id}`} id={block.id} caption={block.caption} />;
          case 'figure':
            return (
              <GuideFigure
                key={idx}
                src={block.src}
                darkSrc={block.darkSrc}
                alt={block.alt}
                caption={block.caption}
              />
            );
          case 'steps':
            return (
              <ol key={idx} className={S.stepsList}>
                {block.items.map((step, i) => (
                  <li key={step.title} id={topLevel ? `guide-step-${idx}-${i}` : undefined} className={S.stepItem}>
                    <h5 className={S.stepHeading}>
                      <span className={S.stepBadge}>{i + 1}</span>
                      <span className="leading-snug">{step.title}</span>
                    </h5>
                    <div className={S.stepBody}>
                      {step.body && <p>{renderGuideInline(step.body)}</p>}
                      {step.code && <code className={S.codeBlock}>{step.code}</code>}
                      {step.bullets && <GuideBullets items={step.bullets} />}
                      {step.locate && onLocate && (!step.locate.platform || step.locate.platform === device) && (
                        <div>
                          <button
                            type="button"
                            onClick={() => onLocate(step.locate!.targetId)}
                            className={S.locateButton}
                          >
                            <FaCrosshairs size={11} aria-hidden="true" />
                            <span>{step.locate.label ?? '화면에서 위치 보기'}</span>
                          </button>
                        </div>
                      )}
                      {step.note && (
                        <GuideCallout tone={step.note.tone} title={step.note.title} text={step.note.text} />
                      )}
                    </div>
                  </li>
                ))}
              </ol>
            );
          case 'feature': {
            const page = block.pageId && GUIDE_PAGES.find(p => p.id === block.pageId);
            const targets = device === 'mobile' ? block.mobileTargets ?? block.targets : block.targets;
            return (
              <section key={idx} id={topLevel ? `guide-block-${idx}` : undefined} className={S.feature}>
                <h5 className={S.featureHeading}>{block.title}</h5>
                <p>{block.mobile && <strong className="text-default mr-2">PC</strong>}{renderGuideInline(block.path)}</p>
                {block.mobile && <p><strong className="text-default mr-2">모바일</strong>{renderGuideInline(block.mobile)}</p>}
                {block.note && <p className={S.featureNote}>{renderGuideInline(block.note)}</p>}
                {((targets && onLocate) || (page && onNavigate)) && (
                  <div className={S.featureActions}>
                    {onLocate && targets?.map(target => {
                      const label = GUIDE_TARGETS[target].label;
                      return (
                        <button type="button" key={target} onClick={() => onLocate(target)}
                          aria-label={label + ' 위치 보기'} className={S.locateButton}>
                          <FaCrosshairs size={12} aria-hidden="true" />
                          {targets.length > 1 ? label + ' 위치' : '위치 보기'}
                        </button>
                      );
                    })}
                    {page && onNavigate && (
                      <button type="button" className={S.featureLink} onClick={() => onNavigate(page.id)}>
                        {page.part + 1}.{page.section + 1} {page.title}
                        <FaArrowRight size={10} aria-hidden="true" />
                      </button>
                    )}
                  </div>
                )}
              </section>
            );
          }
          case 'table':
            return (
              <div key={idx} className={S.tableWrap}>
                <table className={block.compact ? S.compactTable : S.table}>
                  <thead>
                    <tr className={S.tableHeadRow}>
                      {block.headers.map((header) => (
                        <th key={header} className={S.tableHeadCell}>
                          {header}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {block.rows.map((row, rIdx) => (
                      <tr key={rIdx} className={S.tableRow}>
                        {row.map((cell, cIdx) => (
                          <td key={cIdx} className={S.tableCell + (cIdx === 0 && !block.compact ? ' ' + S.tableFirstCell : '')}>
                            {renderGuideInline(cell)}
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
              <div>
                <div role="tablist" className={S.tabList}>
                  {block.items.map((tab) => {
                    const selected = tab.id === activeTab.id;
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        role="tab"
                        aria-selected={selected}
                        onClick={() => onSelectTab?.(block.groupId, tab.id)}
                        className={`${S.tabButtonBase} ${selected ? S.tabButtonActive : S.tabButtonIdle}`}
                      >
                        {tab.label}
                      </button>
                    );
                  })}
                </div>
                <div role="tabpanel" className={S.tabPanel}>
                  <GuideDocBlocks
                    blocks={activeTab.blocks}
                    tabState={tabState}
                    onSelectTab={onSelectTab}
                    onNavigate={onNavigate}
                    onLocate={onLocate}
                  />
                </div>
              </div>
            );
          }
          case 'links':
            return (
              <div key={idx} className={S.linksWrap}>
                {block.title && <p className={S.linksTitle}>{block.title}</p>}
                <div className={S.linksGrid}>
                  {block.items.map((item) => (
                    <button
                      key={item.pageId}
                      type="button"
                      onClick={() => onNavigate?.(item.pageId)}
                      className={S.linkCard}
                    >
                      <span className="min-w-0">
                        <span className="block font-medium text-link">{item.label}</span>
                        {item.note && <span className="block text-xs text-muted mt-0.5">{item.note}</span>}
                      </span>
                      <FaArrowRight size={11} className="flex-none text-muted" aria-hidden="true" />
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
