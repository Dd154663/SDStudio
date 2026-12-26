// 문서형 가이드 이미지형 안내(테마 자동 대응 도식 + 캡처 이미지 확대 뷰어).
// 모든 색상은 기존 --c-* 시맨틱 토큰을 사용해 라이트·다크·트루다크·커스텀 테마를 자동 추종한다.
import { useEffect, useState } from 'react';
import { FaArrowRight, FaDownload, FaExpandAlt, FaPen, FaPlay, FaPlus, FaStar, FaTimes } from 'react-icons/fa';
import { backStackService } from '../models/BackStackService';
import { GUIDE_DOC_STYLE as S, GuideDiagramId } from '../models/guideDocSpec';
import { OVERLAY_CLOSE_BUTTON_CLASS, OVERLAY_CLOSE_ICON_SIZE } from './ModalOverlay';
import { platform } from '../models/platform';
import sceneSample from '../assets/guideScene.png';
import { ActionIcon } from './ActionIcon';
import { SceneCardActions, SceneCardCaption, SceneQueueBadge, SceneQuickEdit } from './SceneCardParts';

export type { GuideDiagramId };

function PromptLayersDiagram() {
  const layers = [
    { step: '1', name: '상위 프롬프트', scope: '사전 세팅 공통', example: '화풍, 외형, 구도', accent: false },
    { step: '2', name: '추가 프롬프트', scope: '프로젝트 공통', example: '공통 배경·필터(선택)', accent: false },
    { step: '3', name: '중간 프롬프트', scope: '현재 씬 전용', example: '표정, 동작, 장면 묘사', accent: true },
    { step: '4', name: '하위 프롬프트', scope: '사전 세팅 공통', example: '품질·마감 태그', accent: false },
  ];
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
        {layers.map((layer) => (
          <div
            key={layer.step}
            className={
              'rounded-lg border p-3 flex flex-col gap-1 ' +
              (layer.accent
                ? 'border-[var(--c-link)] bg-[var(--c-selected-bg)]'
                : 'line-color bg-[var(--c-surface)]')
            }
          >
            <div className="flex items-center justify-between gap-1">
              <span className="text-[11px] font-bold text-link tabular-nums">순서 {layer.step}</span>
              <span className="text-[11px] text-muted">{layer.scope}</span>
            </div>
            <div className="text-[13.5px] font-bold dark:font-semibold text-default">{layer.name}</div>
            <div className="text-[12px] text-sub leading-5">{layer.example}</div>
          </div>
        ))}
      </div>
      <div className="flex items-center justify-center gap-1.5 text-[12px] text-muted flex-wrap">
        <span>상위</span>
        <FaArrowRight size={10} aria-hidden="true" />
        <span>추가</span>
        <FaArrowRight size={10} aria-hidden="true" />
        <span className="font-bold dark:font-semibold text-link">중간 (씬별 변경)</span>
        <FaArrowRight size={10} aria-hidden="true" />
        <span>하위 순으로 최종 프롬프트가 합쳐집니다.</span>
      </div>
    </div>
  );
}

const sampleName = '사진 찍기';
const samplePrompt = 'smile, v, looking at viewer';

function SceneCardAnatomyDiagram() {
  const [queued, setQueued] = useState(1);
  const legend = [
    { icon: queued, name: '예약 수 배지', desc: '이 씬에 대기 중인 장수입니다. 생성 전 1인지 확인하세요.' },
    { icon: <FaPen />, name: '위쪽 연필 (퀵 수정)', desc: '중간 프롬프트만 빠르게 고칩니다. 생성 버튼은 없습니다.' },
    { icon: <FaExpandAlt />, name: '카드 본문', desc: '클릭·탭하면 이 씬의 생성 결과 목록이 열립니다.' },
    {
      icon: <ActionIcon id="queue-add" />,
      name: '하단 버튼 줄',
      desc: (
        <span className="inline-flex flex-wrap gap-x-3">
          <span><ActionIcon id="queue-add" className="inline" /> 예약 추가</span>
          <span><ActionIcon id="queue-remove" className="inline" /> 예약 제거</span>
          <span><ActionIcon id="edit" className="inline" /> 씬 편집</span>
          <span><ActionIcon id="bookmark" className="inline" /> 씬 북마크</span>
        </span>
      ),
    },
  ];
  const [bookmarked, setBookmarked] = useState(false);
  const [name, setName] = useState(sampleName);
  const [prompt, setPrompt] = useState(samplePrompt);
  const [panel, setPanel] = useState<'quick' | 'edit' | 'result' | null>(null);
  const [active, setActive] = useState('');
  const mobile = platform.isMobile;
  const feedback = (text: string) => {
    setPanel(null);
    setActive(text);
  };
  const actions = (
    <SceneCardActions
      overlay={!mobile}
      bookmarked={bookmarked}
      onAdd={() => { setQueued(queued + 1); feedback('예약 추가'); }}
      onRemove={() => { setQueued(0); feedback('예약 제거'); }}
      onBookmark={() => {
        setBookmarked(!bookmarked);
        feedback(bookmarked ? '북마크 해제' : '북마크 설정');
      }}
      onEdit={() => setPanel('edit')}
    />
  );
  const sceneName = name.trim() || sampleName;
  return (
    <div className="text-default">
      <div className="mb-3 flex items-center justify-between gap-2 text-xs">
        <span className="text-sub"><strong className="text-link">체험</strong> · 실제 예약 없음</span>
        <button type="button" className="btn-ghost rounded-full px-2 py-1" onClick={() => {
          setQueued(1);
          setBookmarked(false);
          setName(sampleName);
          setPrompt(samplePrompt);
          feedback('');
        }}>초기화</button>
      </div>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,230px),1fr))] items-center gap-4">
        <div className="mx-auto w-full max-w-[208px] min-w-0">
          <div className="relative z-0 rounded-lg p-1 border-2 line-color bg-[var(--c-surface-2)] select-none">
            <div className={`relative rounded-md overflow-hidden ${mobile ? 'aspect-square' : 'aspect-[3/4]'}`}>
              <button type="button" className="block w-full h-full" aria-label="생성 결과 목록"
                onClick={() => setPanel('result')}>
                <img src={sceneSample} alt="" draggable={false} className="w-full h-full object-cover object-top" />
              </button>
              <SceneQueueBadge count={queued} />
              <SceneQuickEdit onEdit={() => setPanel('quick')} />
              <div className="pointer-events-none">
                <SceneCardCaption name={sceneName} count={1} bookmarked={bookmarked} aboveActions={!mobile} />
              </div>
            </div>
            <div className={mobile
              ? 'scene-btn-row w-full flex justify-center items-center gap-1 p-1'
              : 'absolute bottom-0 inset-x-0 flex justify-center items-center gap-1.5 z-20 py-2'}>
              {actions}
            </div>
          </div>
          <div role="status" className="mt-2 text-center text-xs text-sub">
            {panel ? '' : active && <span className="text-link">{active} · </span>}예약 {queued}장
          </div>
        </div>
        <div className="min-w-0 [overflow-wrap:anywhere]">
          {panel ? (
            <div className="space-y-3 text-sm">
              <div className="font-bold">{panel === 'quick' ? '중간 프롬프트 퀵 수정' : panel === 'edit' ? '씬 편집' : '생성 결과 목록'}</div>
              {panel === 'result' ? (
                <div className="space-y-2">
                  <img src={sceneSample} alt={sceneName} className="w-24 rounded-md" />
                  <div className="text-sub">{sceneName} · 1장</div>
                </div>
              ) : (
                <>
                  {panel === 'edit' && (
                    <label className="block">씬 이름
                      <input className="mt-1 block w-full rounded-md border line-color bg-[var(--c-surface)] p-2 text-default"
                        value={name} onChange={(e) => setName(e.target.value)} />
                    </label>
                  )}
                  <label className="block">중간 프롬프트
                    <textarea rows={3} className="mt-1 block w-full rounded-md border line-color bg-[var(--c-surface)] p-2 text-default"
                      value={prompt} onChange={(e) => setPrompt(e.target.value)} />
                  </label>
                </>
              )}
              <button type="button" className="btn-neutral rounded-full px-4 py-1.5 text-default" onClick={() => feedback('')}>닫기</button>
            </div>
          ) : (
            <ol className="space-y-3 text-[13px] leading-6 text-sub">
              {legend.map((item) => (
                <li key={item.name} className="flex items-start gap-2.5">
                  <span className="flex-none w-6 h-6 rounded-full bg-[var(--c-selected-bg)] text-link grid place-items-center text-xs" aria-hidden="true">
                    {item.icon}
                  </span>
                  <div>
                    <strong className="font-bold dark:font-semibold text-default">{item.name}</strong>
                    <span className="text-muted mx-1.5">·</span>
                    {item.desc}
                  </div>
                </li>
              ))}
            </ol>
          )}
        </div>
      </div>
    </div>
  );
}

function RunButtonsMapDiagram() {
  const cards = [
    {
      title: '씬 편집 안 ▶ 생성',
      badge: '1장 즉시 시험',
      run: '현재 씬 첫 조합 1장만 실행',
      stop: '중지 시 전체 예약 제거',
      warn: true,
    },
    {
      title: '카드 예약 + 하단 생성 시작',
      badge: '기본 권장 흐름',
      run: '대기열에 넣은 예약 순차 실행',
      stop: '중지 시 남은 예약 유지',
      warn: false,
    },
    {
      title: '하단 씬 일괄 예약',
      badge: '여러 씬 한 번에',
      run: '선택 씬(미선택 시 전체) 예약',
      stop: '개수 × 조합 수 사전 확인',
      warn: false,
    },
    {
      title: '퀵 생성 탭',
      badge: '별도 보관 공간',
      run: '장수·해상도·결과 따로 관리',
      stop: '중지 시 퀵 예약만 제거',
      warn: false,
    },
  ];
  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
      {cards.map((card) => (
        <div
          key={card.title}
          className={
            'rounded-lg border p-3 flex flex-col gap-1.5 ' +
            (card.warn
              ? 'border-[var(--c-yellow-bg)] bg-[var(--c-surface)]'
              : 'line-color bg-[var(--c-surface)]')
          }
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-[13px] font-bold dark:font-semibold text-default flex items-center gap-1.5">
              <FaPlay size={10} className="text-link flex-none" aria-hidden="true" />
              {card.title}
            </span>
            <span className="text-[11px] px-1.5 py-0.5 rounded bg-[var(--c-zone)] text-sub font-medium whitespace-nowrap">
              {card.badge}
            </span>
          </div>
          <p className="text-[12.5px] text-sub leading-5">실행: {card.run}</p>
          <p className="text-[12.5px] text-muted leading-5">주의: {card.stop}</p>
        </div>
      ))}
    </div>
  );
}

function ResultFlowDiagram() {
  const steps = [
    { icon: <FaPlus size={11} />, label: '1. 씬 카드 본문', sub: '선택 모드 해제 확인' },
    { icon: <FaExpandAlt size={11} />, label: '2. 결과 목록·크게 보기', sub: '새 이미지 확인' },
    { icon: <FaStar size={11} />, label: '3. ★ 즐겨찾기', sub: '후보 선별 표시' },
    { icon: <FaDownload size={11} />, label: '4. 다운로드', sub: 'PC·갤러리 저장' },
  ];
  return (
    <div className="space-y-2.5">
      <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
        {steps.map((step) => (
          <div
            key={step.label}
            className="rounded-lg border line-color bg-[var(--c-surface)] px-3 py-2.5 flex flex-col gap-1"
          >
            <div className="flex items-center gap-1.5 text-[12.5px] font-bold dark:font-semibold text-default">
              <span className="text-link flex-none" aria-hidden="true">
                {step.icon}
              </span>
              <span>{step.label}</span>
            </div>
            <div className="text-[12px] text-muted">{step.sub}</div>
          </div>
        ))}
      </div>
      <p className="text-[12px] text-muted text-center">
        퀵 생성 결과는 <strong>퀵 생성</strong> 탭에, I2I·인페인트 결과는 <strong>이미지변형</strong> 탭에 따로 저장됩니다.
      </p>
    </div>
  );
}

export function GuideDiagram({ id, caption }: { id: GuideDiagramId; caption?: string }) {
  return (
    <figure className={S.visualWrap}>
      {id === 'prompt-layers' && <PromptLayersDiagram />}
      {id === 'scene-card-anatomy' && <SceneCardAnatomyDiagram />}
      {id === 'run-buttons-map' && <RunButtonsMapDiagram />}
      {id === 'result-flow' && <ResultFlowDiagram />}
      {caption && <figcaption className={S.visualCaption}>{caption}</figcaption>}
    </figure>
  );
}

export function GuideFigure({
  src,
  darkSrc,
  alt,
  caption,
}: {
  src: string;
  darkSrc?: string;
  alt: string;
  caption?: string;
}) {
  const [zoomed, setZoomed] = useState(false);

  useEffect(() => {
    if (!zoomed) return;
    const handle = backStackService.push(() => setZoomed(false));
    return () => handle.remove();
  }, [zoomed]);

  const imgClass = 'w-full h-auto rounded-md border line-color cursor-zoom-in block';
  return (
    <>
      <figure className={S.visualWrap}>
        {darkSrc ? (
          <>
            <img src={src} alt={alt} className={`${imgClass} dark:hidden`} onClick={() => setZoomed(true)} />
            <img src={darkSrc} alt={alt} className={`${imgClass} hidden dark:block`} onClick={() => setZoomed(true)} />
          </>
        ) : (
          <img src={src} alt={alt} className={imgClass} onClick={() => setZoomed(true)} />
        )}
        {caption && <figcaption className={S.visualCaption}>{caption}</figcaption>}
      </figure>
      {zoomed && (
        <div
          role="dialog"
          aria-label={alt}
          className="fixed inset-0 z-[var(--z-modal-top)] bg-black/75 flex flex-col items-center justify-center p-4"
          onClick={() => setZoomed(false)}
        >
          <div className="relative max-w-5xl max-h-[90%] flex flex-col items-center" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              onClick={() => setZoomed(false)}
              aria-label="이미지 확대 닫기"
              className={`${OVERLAY_CLOSE_BUTTON_CLASS} self-end mb-2 bg-[var(--c-surface-2)]`}
            >
              <FaTimes size={OVERLAY_CLOSE_ICON_SIZE} />
            </button>
            <img
              src={darkSrc && document.querySelector('[data-app-theme-root]')?.classList.contains('dark') ? darkSrc : src}
              alt={alt}
              className="max-w-full max-h-full object-contain rounded-lg shadow-2xl border line-color"
            />
            {caption && <p className="mt-2 text-xs text-white/90 text-center">{caption}</p>}
          </div>
        </div>
      )}
    </>
  );
}
