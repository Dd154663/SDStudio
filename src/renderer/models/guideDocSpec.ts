// 문서형 가이드 규격 — 단일 출처(2026-12-26, SPEC_GUIDE 「문서형 가이드 규격」).
// 앱 내 사용 설명서(UserGuide)와 향후 추가되는 안내·도움말 문서가 같은 글자 크기·행간·단락 간격·
// 여백 기준을 공유하도록 상수와 Tailwind 클래스 묶음을 한곳에 정의한다.
//
// 설계 기준:
// - 가이드 본문은 한글(Noto Sans KR)의 시각적 크기를 고려해 일반 앱 UI보다 차분한 14px / 행간 1.75를 쓴다.
// - 블록 간격은 Tailwind space-y-* 특이도 충돌을 피하기 위해 flex-col + gap-6(24px)을 사용한다.
// - 대단락(heading)은 위쪽 여백을 크게(총 56px), 바로 아래 본문과의 간격은 가깝게(18px) 두어 묶음을 구분한다.
// - 색상은 기존 --c-* 시맨틱 토큰만 사용한다(라이트·다크·트루다크·커스텀 테마 자동 추종).
//
// 순수 모듈(React·서비스 import 없음).

export type GuideDiagramId =
  | 'prompt-layers'
  | 'scene-card-anatomy'
  | 'run-buttons-map'
  | 'result-flow'
  | 'routine-style-preset'
  | 'routine-prompt-piece'
  | 'routine-character-prompt'
  | 'routine-character-preset'
  | 'routine-reference'
  | 'routine-quick-queue-groups'
  | 'routine-batch-template'
  | 'adv-combo'
  | 'adv-scene-roles'
  | 'adv-i2i'
  | 'adv-inpaint'
  | 'adv-variant-deep'
  | 'adv-ai-delegate'
  | 'adv-automation'
  | 'adv-mcp-chat-boost'
  | 'mini-review-tournament'
  | 'mini-view-modes'
  | 'mini-capture'
  | 'mini-export-preset'
  | 'mini-image-postprocess'
  | 'mini-bookmark-copy'
  | 'mini-prompt-tools'
  | 'mini-quick-combo'
  | 'mini-shortcuts-guide'
  | 'ref-advanced-settings';

export const GUIDE_DOC_METRICS = {
  /** 본문 최대 폭(px, 46rem) */
  contentMaxWidthPx: 736,
  /** 넓은 PC 좌측 전체 목차 레일 폭(px) */
  tocWidthPx: 272,
  /** 넓은 PC(xl 이상) 우측 「이 페이지」 목차 레일 폭(px) */
  outlineWidthPx: 220,
  /** 1열 + 목차 토글로 전환되는 폭 기준(px) */
  compactBreakpointPx: 820,
  /** 본문 기본 글자 크기(px) */
  bodyFontPx: 14,
  /** 본문 기본 행간 배수 */
  bodyLineHeight: 1.75,
} as const;

export const GUIDE_DOC_STYLE = {
  // ── 페이지 컨테이너·레이아웃 ──
  articleScroll: 'flex-1 min-w-0 overflow-y-auto bg-[var(--c-surface)] text-default select-text break-keep',
  articleInner: 'mx-auto max-w-[46rem] px-6 sm:px-10 py-8 sm:py-12',
  tocAside: 'w-[272px] flex-none border-r line-color bg-[var(--c-surface-2)] overflow-y-auto',
  outlineAside: 'hidden xl:block w-[220px] flex-none border-l line-color bg-[var(--c-surface)] overflow-y-auto px-4 py-8',

  // ── 페이지 머리말 ──
  pageKicker: 'flex items-center gap-2 text-link text-[12.5px] font-semibold',
  pageTitle: 'mt-2 text-[24px] sm:text-[26px] font-bold leading-snug tracking-tight text-default',
  pageSummary: 'mt-3 text-[14px] leading-[1.75] text-sub font-[450] dark:font-normal',
  pageBodyWrap: 'mt-9',

  // ── 블록 컨테이너 (space-y 대신 flex gap으로 margin 특이도 충돌 방지) ──
  blocksStack: 'flex flex-col gap-6',

  // ── 제목·단락·목록 ──
  // 위 여백: 부모 gap-6(24px) + mt-6(24px) + pt-2(8px) = 56px, 아래 여백: gap-6(24px) - mb-1.5(6px) = 18px
  sectionHeading:
    'scroll-mt-6 text-[17.5px] font-bold leading-snug tracking-tight text-default mt-6 pt-2 -mb-1.5 first:mt-0 first:pt-0',
  // 라이트 모드에서 text-body(#374151) + 400 굵기가 흐릿해 보이는 현상을 보정하기 위해
  // text-sub(라이트 #000 / 다크 #e2e8f0)와 라이트 전용 광학 굵기(450)를 사용한다.
  paragraph: 'text-[14px] leading-[1.75] text-sub font-[450] dark:font-normal',
  bullets:
    'list-disc pl-5 space-y-2.5 text-[14px] leading-[1.75] text-sub font-[450] dark:font-normal marker:text-muted',

  // ── 인라인 강조·코드 ──
  inlineStrong: 'font-bold dark:font-semibold text-default',
  inlineCode: 'px-1.5 py-[1px] mx-0.5 rounded bg-[var(--c-zone)] text-default font-mono text-[0.86em]',
  codeBlockLabel: 'text-xs font-medium text-muted',
  codeBlock:
    'block rounded-lg border line-color bg-[var(--c-zone)] px-4 py-3 font-mono text-[13px] leading-6 text-default [overflow-wrap:anywhere]',

  // ── 콜아웃 ──
  calloutInfo: 'border-l-[3px] border-[var(--c-link)] pl-4 py-1 text-[13.5px] leading-[1.68] text-sub font-[450] dark:font-normal',
  calloutWarn:
    'flex items-start gap-2.5 border-l-[3px] border-[var(--c-yellow-bg)] bg-[var(--c-zone)]/50 rounded-r-md pl-4 pr-3.5 py-2.5 text-[13.5px] leading-[1.68] text-sub font-[450] dark:font-normal',
  calloutTitle: 'text-default font-bold dark:font-semibold mr-1.5',

  // ── 단계 목록 ──
  stepsList: 'flex flex-col gap-7',
  stepItem: 'scroll-mt-6',
  stepHeading: 'text-default font-semibold text-[14.5px] flex gap-2.5 items-start',
  stepBadge:
    'flex-none rounded-full text-link text-[11px] font-bold bg-[var(--c-selected-bg)] w-[22px] h-[22px] mt-0.5 grid place-items-center tabular-nums',
  stepBody: 'sm:ml-8 flex flex-col gap-3.5 mt-2.5 text-[14px] leading-[1.75] text-sub font-[450] dark:font-normal',

  // ── 비교 표 ──
  feature: 'border-b line-color pb-5 min-w-0 text-sub text-[14px] leading-6 break-keep [overflow-wrap:anywhere]',
  featureHeading: 'text-default font-bold text-[15px] mb-1.5',
  featureNote: 'text-muted text-[13px] mt-1',
  featureActions: 'flex flex-wrap items-center gap-2 mt-3',
  featureLink: 'btn-ghost inline-flex items-center gap-1.5 text-link px-2 py-1 text-[13px] rounded-md',
  compactTable: 'w-full table-fixed border-collapse text-[13px] leading-5 text-sub break-keep [overflow-wrap:anywhere] [&_th]:p-2 [&_td]:p-2 [&_th:nth-child(2)]:w-[4.5rem]',
  tableWrap: 'overflow-x-auto border-y line-color',
  table: 'w-full min-w-[28rem] border-collapse text-[13.5px] text-sub font-[450] dark:font-normal',
  tableHeadRow: 'bg-[var(--c-zone)]/60 text-default border-b line-color',
  tableHeadCell: 'px-4 py-3 text-left font-semibold align-top',
  tableRow: 'border-b line-color last:border-b-0',
  tableCell: 'px-4 py-3 align-top leading-6',
  tableFirstCell: 'font-medium text-default whitespace-nowrap',

  // ── 이미지형 안내(도식·캡처) 및 위치 보기 버튼 ──
  visualWrap: 'rounded-xl border line-color bg-[var(--c-zone)]/40 p-4 space-y-3',
  visualCaption: 'text-[12.5px] leading-5 text-muted text-center',
  locateButton:
    'btn-neutral inline-flex items-center gap-1.5 rounded-full border line-color px-3 py-1 text-[12.5px] font-medium text-link hover:border-[var(--c-link)] transition-colors',

  // ── 분기 탭 ──
  tabList: 'flex flex-wrap gap-5 border-b line-color',
  tabButtonBase: 'pb-2.5 -mb-px text-[14px] transition-colors border-b-2',
  tabButtonActive: 'border-[var(--c-link)] text-link font-semibold',
  tabButtonIdle: 'border-transparent text-muted hover:text-default',
  tabPanel: 'pt-6',

  // ── 연관 링크·이전/다음 이동 ──
  linksWrap: 'pt-6 mt-4 border-t line-color space-y-3',
  linksTitle: 'text-xs font-semibold uppercase tracking-wide text-muted',
  linksGrid: 'grid grid-cols-1 sm:grid-cols-2 gap-3',
  linkCard:
    'btn-ghost flex items-center justify-between gap-2 rounded-lg border line-color px-3.5 py-2.5 text-left text-[13.5px] text-default',
  pagerWrap: 'flex items-start justify-between gap-3 mt-14 pt-6 border-t line-color',

  // ── 좌측 목차·우측 이 페이지 ──
  tocNav: 'p-3.5 text-[13.5px] text-default break-keep',
  tocEntryBase: 'btn-ghost flex items-baseline gap-2 w-full rounded-lg pl-4 pr-2 py-2 text-left text-[13px]',
  tocEntryActive: 'bg-[var(--c-selected-bg)] text-link font-semibold',
  tocEntryIdle: 'text-sub',
  outlineHeading: 'text-[11.5px] font-semibold uppercase tracking-wide text-muted mb-3',
  outlineList: 'border-l line-color space-y-1 text-[12.5px] leading-5',
  outlineButtonBase: 'block w-full text-left pl-3 pr-2 py-1 -ml-px border-l-2 transition-colors break-keep',
  outlineButtonActive: 'border-[var(--c-link)] text-default font-semibold',
  outlineButtonIdle: 'border-transparent text-sub hover:text-default hover:border-[var(--c-line-strong)]',
} as const;
