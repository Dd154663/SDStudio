// 사용 설명서 4.5 간편 도구 모음집(실제 화면 1:1 정밀 체험 8종) 및 4.6 키보드 조작 치트시트.
// - 실제 컴포넌트(ImageReview·Tournament·CaptureDialog·ExportPresetManager·SceneImageView·
//   SceneQuickPromptModal·CombinationQuickToggle·UndoRedoBar·ShortcutCheatsheet)의 틀·버튼·색상·라벨을
//   최대한 동일하게 재현하되, 실제 프로젝트·대기열·설정에 전혀 쓰지 않는 격리 로컬 상태로 동작한다.
// - 큰 화면·모달 재현(1~4번)은 기본 접힘, 작은 팝오버·비교 카드(5~8번·단축키)는 기본 펼침으로 제공한다.
import { useState } from 'react';
import {
  FaArrowLeft,
  FaArrowRight,
  FaCheck,
  FaCopy,
  FaExpand,
  FaGripVertical,
  FaImage,
  FaKeyboard,
  FaMinus,
  FaPen,
  FaPlay,
  FaPlus,
  FaPuzzlePiece,
  FaQuestion,
  FaRedo,
  FaSearch,
  FaTimes,
  FaTrash,
  FaTrashRestore,
  FaUndo,
} from 'react-icons/fa';
import {
  CAPTURE_COLUMNS_MAX,
  CAPTURE_COLUMNS_MIN,
  CAPTURE_TEXT,
  type CaptureFit,
  type CapturePerScene,
  type CaptureQuality,
} from '../models/captureSheet';
import { GUIDE_DOC_STYLE as S, type GuideDiagramId } from '../models/guideDocSpec';
import type { CaptureImageFormat } from '../models/imageFormats';
import sceneSample from '../assets/guideScene.png';
import { ActionIcon } from './ActionIcon';
import { DIALOG_PRIMARY_BTN, DIALOG_SECONDARY_BTN, OVERLAY_CLOSE_BUTTON_CLASS, OVERLAY_CLOSE_ICON_SIZE } from './ModalOverlay';
import { SettingCheckRow } from './SettingControls';

const KEY_BADGE =
  'inline-flex items-center justify-center min-w-[1.5rem] px-1.5 py-0.5 rounded border line-color bg-[var(--c-input-bg)] text-[var(--c-input-text)] font-mono text-[11px] font-semibold leading-tight';

/** 1. 이미지 검수(ImageReview.tsx) & 토너먼트(Tournament.tsx) 실제 화면 정밀 재현 */
function MiniReviewTournament() {
  const [tab, setTab] = useState<'review' | 'tournament'>('review');

  // ── 이미지 검수 상태 (ImageReview.tsx 1:1) ──
  const initialImages = [
    { file: '1754313934615.png', scene: 'smile', filter: 'none' },
    { file: '1754313941208.png', scene: 'smile', filter: 'sepia(0.16) saturate(1.12)' },
    { file: '1754313950019.png', scene: 'waving', filter: 'contrast(1.06) brightness(0.96)' },
  ];
  const [activeImages, setActiveImages] = useState(initialImages);
  const [trashImages, setTrashImages] = useState<typeof initialImages>([]);
  const [reviewIdx, setReviewIdx] = useState(0);
  const [samples, setSamples] = useState(1);
  const [trashOpen, setTrashOpen] = useState(false);
  const [reviewNotice, setReviewNotice] = useState('');

  const safeIdx = activeImages.length ? Math.min(reviewIdx, activeImages.length - 1) : 0;
  const currentImg = activeImages[safeIdx];

  const moveReview = (delta: number) => {
    if (!activeImages.length) return;
    setReviewIdx((safeIdx + delta + activeImages.length) % activeImages.length);
    setReviewNotice('');
  };

  const deleteReviewImg = () => {
    if (!currentImg) return;
    setTrashImages((prev) => [currentImg, ...prev]);
    const next = activeImages.filter((_, i) => i !== safeIdx);
    setActiveImages(next);
    setReviewIdx(Math.min(safeIdx, Math.max(0, next.length - 1)));
    setReviewNotice(`「${currentImg.file}」을(를) 휴지통으로 이동했습니다(예제).`);
  };

  const restoreTrash = (file: string) => {
    const found = trashImages.find((it) => it.file === file);
    if (!found) return;
    setTrashImages((prev) => prev.filter((it) => it.file !== file));
    setActiveImages((prev) => [...prev, found]);
    setReviewNotice(`「${file}」을(를) 복원했습니다(예제).`);
  };

  // ── 토너먼트 상태 (Tournament.tsx 1:1) ──
  const pairs = [
    { left: { label: '후보 1', filter: 'none' }, right: { label: '후보 2', filter: 'sepia(0.18) saturate(1.15)' } },
    { left: { label: '후보 3', filter: 'contrast(1.08)' }, right: { label: '후보 4', filter: 'brightness(0.95) saturate(0.92)' } },
  ];
  const [matchIdx, setMatchIdx] = useState(0);
  const [tourDone, setTourDone] = useState(false);
  const [tourLog, setTourLog] = useState('왼쪽 또는 오른쪽 이미지를 눌러 우승 후보를 고르세요.');

  const advanceTour = (msg: string) => {
    setTourLog(msg);
    if (matchIdx + 1 < pairs.length) setMatchIdx(matchIdx + 1);
    else setTourDone(true);
  };

  return (
    <div className="space-y-3 text-xs text-default">
      <div className="seg-group inline-flex">
        <button
          type="button"
          className={`seg-item text-xs px-3 py-1${tab === 'review' ? ' seg-on' : ''}`}
          onClick={() => setTab('review')}
        >
          이미지 검수 (카드 R)
        </button>
        <button
          type="button"
          className={`seg-item text-xs px-3 py-1${tab === 'tournament' ? ' seg-on' : ''}`}
          onClick={() => setTab('tournament')}
        >
          토너먼트 (월드컵)
        </button>
      </div>

      {tab === 'review' ? (
        <div className="relative rounded-xl border line-color overflow-hidden bg-[var(--c-surface)] shadow-md">
          {/* ImageReview 상단 헤더 1:1 */}
          <header className="flex items-center gap-2 border-b line-color bg-[var(--c-surface-2)] px-3 py-2 text-xs">
            <strong className="min-w-0 flex-1 truncate text-default">
              {currentImg ? `${currentImg.scene} / ${currentImg.file}` : '이미지 검수'}
            </strong>
            <span className="text-muted tabular-nums flex-none">
              {activeImages.length ? `${safeIdx + 1} / ${activeImages.length}` : '0 / 0'}
            </span>
            <button
              type="button"
              className={OVERLAY_CLOSE_BUTTON_CLASS}
              aria-label="예제 닫기 안내"
              onClick={() => setReviewNotice('실제 화면에서는 닫기(Esc)로 씬 목록으로 돌아갑니다.')}
            >
              <FaTimes size={OVERLAY_CLOSE_ICON_SIZE} />
            </button>
          </header>

          {/* ImageReview 중앙 큰 이미지 (object-contain, 잘림 없음) */}
          <div className="h-64 sm:h-72 flex items-center justify-center p-3 bg-[var(--c-surface)]">
            {currentImg ? (
              <img
                src={sceneSample}
                alt={currentImg.scene}
                className="max-h-full max-w-full object-contain shadow-xl rounded"
                style={{ filter: currentImg.filter }}
                draggable={false}
              />
            ) : (
              <div className="text-muted text-sm">표시할 이미지가 없습니다. 아래 휴지통에서 복원해 보세요.</div>
            )}
          </div>

          {reviewNotice && (
            <div className="px-3 py-1.5 text-center text-[11.5px] text-link bg-[var(--c-selected-bg)] border-t line-color">
              {reviewNotice}
            </div>
          )}

          {/* ImageReview 하단 푸터 1:1 */}
          <footer className="flex flex-wrap items-center justify-center gap-2 border-t line-color bg-[var(--c-surface-2)] px-3 py-2">
            <button type="button" className="round-button icon-only back-gray" aria-label="이전 이미지" onClick={() => moveReview(-1)}>
              <FaArrowLeft />
            </button>
            <button type="button" className="round-button icon-only back-gray" aria-label="다음 이미지" onClick={() => moveReview(1)}>
              <FaArrowRight />
            </button>
            <button type="button" className="round-button back-red" disabled={!currentImg} onClick={deleteReviewImg}>
              <FaTrash />
              <span className="ml-1">삭제</span>
            </button>
            <button
              type="button"
              className="round-button back-green"
              disabled={!currentImg}
              onClick={() => setReviewNotice('현재 이미지로 인페인트 편집 창을 엽니다(예제).')}
            >
              <ActionIcon id="inpaint" />
              <span className="ml-1">인페인트</span>
            </button>
            <button
              type="button"
              className="round-button back-gray"
              onClick={() => setTrashOpen(true)}
            >
              <FaTrashRestore />
              <span className="ml-1">휴지통{trashImages.length > 0 ? ` (${trashImages.length})` : ''}</span>
            </button>
            <label className="ml-1 text-xs font-bold text-body" htmlFor="guide-review-samples">
              생성 수
            </label>
            <input
              id="guide-review-samples"
              type="number"
              min={1}
              max={99}
              value={samples}
              onChange={(e) => setSamples(Math.max(1, Math.min(99, Number(e.target.value) || 1)))}
              className="gray-input w-16 text-center"
            />
            <button
              type="button"
              className="round-button back-sky"
              disabled={!currentImg}
              onClick={() => setReviewNotice(`「${currentImg?.scene}」 씬에 ${samples}장 생성 예약을 추가했습니다(예제).`)}
            >
              <FaPlay />
              <span className="ml-1">생성 예약</span>
            </button>
          </footer>

          {/* ImageReview 내부 휴지통 오버레이 1:1 */}
          {trashOpen && (
            <div className="absolute inset-0 z-10 flex flex-col overflow-hidden bg-[var(--c-surface)]">
              <header className="flex flex-none items-center gap-2 border-b line-color bg-[var(--c-surface-2)] px-3 py-2">
                <strong className="min-w-0 flex-1 truncate text-default">smile / 휴지통</strong>
                <button
                  type="button"
                  className={OVERLAY_CLOSE_BUTTON_CLASS}
                  aria-label="휴지통 닫기"
                  onClick={() => setTrashOpen(false)}
                >
                  <FaTimes size={OVERLAY_CLOSE_ICON_SIZE} />
                </button>
              </header>
              <div className="flex-1 overflow-auto p-3">
                {trashImages.length === 0 ? (
                  <p className="text-muted text-center py-8">휴지통이 비어 있습니다. 검수 화면에서 삭제를 눌러 보세요.</p>
                ) : (
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                    {trashImages.map((entry) => (
                      <div key={entry.file} className="flex flex-col gap-2 rounded border line-color bg-[var(--c-surface-2)] p-2">
                        <div className="h-32 bg-[var(--c-canvas)] flex items-center justify-center rounded overflow-hidden">
                          <img src={sceneSample} alt={entry.file} className="h-full w-full object-contain" style={{ filter: entry.filter }} />
                        </div>
                        <div className="truncate text-[11px] text-muted">{entry.file}</div>
                        <button type="button" className="round-button back-green text-xs" onClick={() => restoreTrash(entry.file)}>
                          복원
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      ) : (
        /* Tournament.tsx 1:1 */
        <div className="rounded-xl border line-color overflow-hidden bg-[var(--c-surface)] shadow-md">
          <div className="flex items-center gap-2 px-3 py-2 bg-[var(--c-surface-2)]">
            <span className="font-bold text-sm text-default">
              {tourDone ? '모든 순위가 확정되었습니다' : `라운드 1 (${matchIdx + 1} / ${pairs.length})`}
            </span>
            <div className="flex-1" />
            <span className="text-muted inline-flex items-center gap-1 text-xs">
              <FaQuestion size={11} aria-hidden="true" />
              <span>H</span>
            </span>
          </div>
          <div className="px-3 pb-2.5 flex flex-wrap gap-1.5 border-b line-color bg-[var(--c-surface-2)]">
            <button type="button" className="round-button back-sky text-xs" onClick={() => setTourLog('실제 화면에서는 결과 폴더를 탐색기로 엽니다.')}>
              결과 폴더 열기
            </button>
            <button
              type="button"
              className="round-button back-red text-xs"
              onClick={() => {
                setMatchIdx(0);
                setTourDone(false);
                setTourLog('순위를 초기화하고 1라운드부터 다시 시작합니다.');
              }}
            >
              순위 초기화
            </button>
            <button
              type="button"
              className="round-button back-gray text-xs"
              onClick={() => {
                setTourDone(false);
                setMatchIdx((i) => Math.max(0, i - 1));
                setTourLog('직전 대진으로 되돌렸습니다.');
              }}
            >
              실행취소
            </button>
            <button type="button" className="round-button back-orange text-xs" onClick={() => setTourLog('남은 후보 대진을 새로 섞었습니다(예제).')}>
              대진 리롤
            </button>
            <button type="button" className="round-button back-orange text-xs" disabled={tourDone} onClick={() => advanceTour('둘 다 패배 처리했습니다.')}>
              둘 다 패배 처리
            </button>
            <button type="button" className="round-button back-orange text-xs" disabled={tourDone} onClick={() => advanceTour('둘 다 승리 처리했습니다.')}>
              둘 다 승리 처리
            </button>
          </div>
          <div className="p-3">
            {tourDone ? (
              <div className="flex flex-col items-center gap-2 py-4">
                <div className="h-52 flex items-center justify-center">
                  <img src={sceneSample} alt="최종 우승 후보" className="max-h-full max-w-full object-contain rounded shadow" />
                </div>
                <span className="text-link font-semibold">{tourLog}</span>
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 divide-y sm:divide-y-0 sm:divide-x divide-[color:var(--c-line)]">
                {(['left', 'right'] as const).map((side) => {
                  const candidate = pairs[matchIdx][side];
                  return (
                    <button
                      key={side}
                      type="button"
                      onClick={() => advanceTour(`${candidate.label} 승리!`)}
                      className="flex flex-col items-center justify-center gap-1.5 p-2.5 hover:bg-[var(--c-hover)] transition-colors cursor-pointer"
                    >
                      <div className="h-52 sm:h-60 w-full flex items-center justify-center">
                        <img
                          src={sceneSample}
                          alt={candidate.label}
                          className="max-h-full max-w-full object-contain rounded shadow"
                          style={{ filter: candidate.filter }}
                          draggable={false}
                        />
                      </div>
                      <span className="text-xs text-sub">
                        {candidate.label} · <kbd className={KEY_BADGE}>{side === 'left' ? 'A' : 'D'}</kbd>
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
          <div className="px-3 py-1.5 text-xs text-sub border-t line-color bg-[var(--c-surface-2)]">{tourLog}</div>
        </div>
      )}
    </div>
  );
}

/** 2. 이미지 뷰 모드 3종 (SceneImageView.tsx · aspect-[3/4] 세로 비율 유지) */
function MiniViewModes() {
  const [view, setView] = useState<'cards' | 'by-scene' | 'row' | 'recent'>('by-scene');
  const labels: Record<typeof view, string> = {
    cards: '씬 카드',
    'by-scene': '씬 별로',
    row: '가로 줄',
    recent: '최근 순',
  };

  const portraitTile = (caption: string, filter = 'none') => (
    <div key={caption} className="rounded-lg overflow-hidden border line-color bg-[var(--c-surface-2)]">
      <div className="aspect-[3/4] bg-[var(--c-canvas)] overflow-hidden">
        <img
          src={sceneSample}
          alt={caption}
          className="w-full h-full object-cover object-top"
          style={{ filter }}
          draggable={false}
        />
      </div>
      <div className="px-2 py-1 text-[11px] text-sub truncate text-center">{caption}</div>
    </div>
  );

  return (
    <div className="space-y-3 text-xs text-default">
      {/* 실제 씬 툴바 우측 드롭다운 + 빠른 전환 */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border line-color bg-[var(--c-surface-2)] px-3 py-2">
        <span className="text-muted">씬 3 · 이미지 7 · ★ 2</span>
        <div className="flex flex-wrap items-center gap-2">
          <label className="sr-only" htmlFor="guide-view-mode-select">보기 방식</label>
          <select
            id="guide-view-mode-select"
            value={view}
            onChange={(e) => setView(e.target.value as typeof view)}
            className="gray-input py-1 px-2 text-xs"
          >
            {(Object.keys(labels) as Array<keyof typeof labels>).map((k) => (
              <option key={k} value={k}>
                {labels[k]}
              </option>
            ))}
          </select>
          <div className="seg-group inline-flex">
            {(Object.keys(labels) as Array<keyof typeof labels>).map((k) => (
              <button
                key={k}
                type="button"
                className={`seg-item text-xs px-2 py-1${view === k ? ' seg-on' : ''}`}
                onClick={() => setView(k)}
              >
                {labels[k]}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="rounded-xl border line-color bg-[var(--c-surface)] p-3">
        {view === 'cards' && (
          <div className="grid grid-cols-3 gap-2.5 max-w-md mx-auto">
            {[
              { name: '미소', count: 3, filter: 'none' },
              { name: '인사', count: 2, filter: 'sepia(0.14)' },
              { name: '윙크', count: 2, filter: 'contrast(1.08)' },
            ].map((c) => (
              <div key={c.name} className="rounded-lg border line-color bg-[var(--c-surface-2)] overflow-hidden shadow-sm">
                <div className="aspect-[3/4] relative overflow-hidden">
                  <img src={sceneSample} alt={c.name} className="w-full h-full object-cover object-top" style={{ filter: c.filter }} />
                  <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/75 to-transparent px-2 py-1.5 flex items-center justify-between text-white text-[11px]">
                    <span className="font-semibold truncate">{c.name}</span>
                    <span className="tabular-nums opacity-90">{c.count}</span>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
        {view === 'by-scene' && (
          <div className="space-y-3">
            <div className="space-y-1.5">
              <div className="text-xs font-bold text-default flex items-center justify-between">
                <span>미소</span>
                <span className="text-muted font-normal">3장</span>
              </div>
              <div className="grid grid-cols-3 sm:grid-cols-4 gap-2">
                {portraitTile('미소 #1')}
                {portraitTile('미소 #2', 'sepia(0.14)')}
                {portraitTile('미소 #3', 'contrast(1.08)')}
              </div>
            </div>
          </div>
        )}
        {view === 'row' && (
          <div className="space-y-2.5">
            {['미소', '인사'].map((sceneName, rowIdx) => (
              <div key={sceneName} className="flex items-start gap-2.5">
                <span className="font-bold text-sub w-10 pt-1 flex-none truncate">{sceneName}</span>
                <div className="flex gap-2 overflow-x-auto pb-1 min-w-0">
                  {[0, 1, 2, 3].map((i) => (
                    <div key={i} className="w-24 flex-none">
                      {portraitTile(`${sceneName} #${i + 1}`, (i + rowIdx) % 2 ? 'sepia(0.14)' : 'none')}
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
        {view === 'recent' && (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            {portraitTile('방금 · 미소')}
            {portraitTile('1분 전 · 인사', 'sepia(0.14)')}
            {portraitTile('3분 전 · 윙크', 'contrast(1.08)')}
            {portraitTile('5분 전 · 미소', 'brightness(0.95)')}
          </div>
        )}
      </div>
    </div>
  );
}

/** 3. 캡처 설정 창 (CaptureDialog.tsx · CAPTURE_TEXT 1:1 재현 + 3:4 격자 미리보기) */
function MiniCaptureDemo() {
  const [perScene, setPerScene] = useState<CapturePerScene>('main');
  const [quality, setQuality] = useState<CaptureQuality>('fast');
  const [showNames, setShowNames] = useState(true);
  const [gap, setGap] = useState(true);
  const [columns, setColumns] = useState(3);
  const [fit, setFit] = useState<CaptureFit>('cover');
  const [format, setFormat] = useState<CaptureImageFormat>('jpeg');
  const [savedNotice, setSavedNotice] = useState('');

  const items = ['standing', 'smile', 'waving', 'shy', 'surprised', 'wink'];
  const rows = Math.ceil(items.length / columns);

  return (
    <div className="rounded-xl border line-color overflow-hidden bg-[var(--c-surface)] shadow-md text-xs text-default">
      {/* ModalOverlay 헤더 1:1 */}
      <div className="flex items-center justify-between px-4 py-2.5 border-b line-color bg-[var(--c-surface-2)]">
        <strong className="text-sm text-default">{CAPTURE_TEXT.sceneTitle}</strong>
        <span className="text-muted text-[11px]">실제 옵션 창 구성</span>
      </div>

      <div className="p-4 grid grid-cols-1 md:grid-cols-2 gap-4">
        {/* 좌측: CaptureDialog.tsx 실제 옵션 컨트롤 */}
        <div className="space-y-3">
          <div className="space-y-1">
            <div className="text-xs gray-label">{CAPTURE_TEXT.perScene}</div>
            <div className="seg-group flex">
              {(['main', 'favorites', 'recent'] as const).map((k) => (
                <button
                  key={k}
                  type="button"
                  className={`seg-item flex-1 text-xs py-1${perScene === k ? ' seg-on' : ''}`}
                  onClick={() => { setPerScene(k); setSavedNotice(''); }}
                >
                  {CAPTURE_TEXT.perSceneLabel[k]}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-1">
            <div className="text-xs gray-label">{CAPTURE_TEXT.quality}</div>
            <div className="seg-group flex">
              {(['fast', 'high'] as const).map((k) => (
                <button
                  key={k}
                  type="button"
                  className={`seg-item flex-1 text-xs py-1${quality === k ? ' seg-on' : ''}`}
                  onClick={() => { setQuality(k); setSavedNotice(''); }}
                >
                  {CAPTURE_TEXT.qualityLabel[k]}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-1">
            <div className="text-xs gray-label">{CAPTURE_TEXT.show}</div>
            <div className="flex flex-wrap items-center gap-x-3">
              <SettingCheckRow id="guide-cap-names" checked={showNames} onChange={setShowNames} label={CAPTURE_TEXT.showNames} />
              <SettingCheckRow id="guide-cap-gap" checked={gap} onChange={setGap} label={CAPTURE_TEXT.gap} />
            </div>
          </div>

          <div className="flex items-center justify-between gap-3">
            <div className="text-xs gray-label">{CAPTURE_TEXT.columns}</div>
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                className="round-button icon-only back-gray"
                aria-label={CAPTURE_TEXT.columnsDec}
                disabled={columns <= CAPTURE_COLUMNS_MIN}
                onClick={() => setColumns((c) => Math.max(CAPTURE_COLUMNS_MIN, c - 1))}
              >
                <FaMinus />
              </button>
              <span className="w-5 text-center tabular-nums font-semibold">{columns}</span>
              <button
                type="button"
                className="round-button icon-only back-gray"
                aria-label={CAPTURE_TEXT.columnsInc}
                disabled={columns >= Math.min(4, CAPTURE_COLUMNS_MAX)}
                onClick={() => setColumns((c) => Math.min(4, c + 1))}
              >
                <FaPlus />
              </button>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-1">
              <div className="text-xs gray-label">{CAPTURE_TEXT.fit}</div>
              <div className="seg-group flex">
                {(['cover', 'contain'] as const).map((k) => (
                  <button
                    key={k}
                    type="button"
                    className={`seg-item flex-1 text-xs py-1${fit === k ? ' seg-on' : ''}`}
                    onClick={() => setFit(k)}
                  >
                    {CAPTURE_TEXT.fitLabel[k]}
                  </button>
                ))}
              </div>
            </div>
            <div className="space-y-1">
              <div className="text-xs gray-label">{CAPTURE_TEXT.format}</div>
              <div className="seg-group flex">
                {(['jpeg', 'png'] as const).map((k) => (
                  <button
                    key={k}
                    type="button"
                    className={`seg-item flex-1 text-xs py-1${format === k ? ' seg-on' : ''}`}
                    onClick={() => setFormat(k)}
                  >
                    {CAPTURE_TEXT.formatLabel[k]}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>

        {/* 우측: 실제 3:4 격자 결과 미리보기 */}
        <div className="flex flex-col gap-2">
          <div className="text-xs gray-label">격자 결과 미리보기</div>
          <div className="rounded-lg border line-color bg-[var(--c-canvas)] p-2">
            <div
              className={`grid ${gap ? 'gap-1.5' : 'gap-0'}`}
              style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}
            >
              {items.map((name, i) => (
                <div key={name} className="overflow-hidden bg-[var(--c-surface-2)] rounded-sm">
                  <div className="aspect-[3/4] overflow-hidden flex items-center justify-center">
                    <img
                      src={sceneSample}
                      alt={name}
                      className={`w-full h-full ${fit === 'cover' ? 'object-cover object-top' : 'object-contain'}`}
                      style={{ filter: i % 2 ? 'sepia(0.14)' : 'none' }}
                    />
                  </div>
                  {showNames && (
                    <div className="px-1 py-0.5 text-[10px] text-sub text-center truncate">{name}</div>
                  )}
                </div>
              ))}
            </div>
          </div>
          <div className="text-xs text-body tabular-nums border-t line-color pt-2">
            {items.length}장 · {columns}열 × {rows}줄 · {CAPTURE_TEXT.formatLabel[format]} · {CAPTURE_TEXT.qualityLabel[quality]}
          </div>
          {savedNotice && <div className="text-xs text-link font-semibold">{savedNotice}</div>}
        </div>
      </div>

      {/* ModalOverlay 푸터 1:1 */}
      <div className="flex items-center justify-end gap-2 px-4 py-2.5 border-t line-color bg-[var(--c-surface-2)]">
        <button
          type="button"
          className={DIALOG_PRIMARY_BTN}
          onClick={() => setSavedNotice(`격자 이미지 1장(${format.toUpperCase()}) 저장을 시뮬레이션했습니다.`)}
        >
          {CAPTURE_TEXT.run}
        </button>
        <button type="button" className={DIALOG_SECONDARY_BTN} onClick={() => setSavedNotice('')}>
          {CAPTURE_TEXT.cancel}
        </button>
      </div>
    </div>
  );
}

/** 4. 내보내기 프리셋 관리 (ExportPresetManager.tsx 1:1 좌우 분할 재현) */
function MiniExportPresetDemo() {
  const presets = [
    { name: '기본 PNG', isDefault: true, folder: false, onlyFav: false, format: 'png' as const },
    { name: '씬별 폴더 WebP', isDefault: false, folder: true, onlyFav: false, format: 'webp' as const },
    { name: '즐겨찾기 선별', isDefault: false, folder: true, onlyFav: true, format: 'png' as const },
  ];
  const [selectedIdx, setSelectedIdx] = useState(0);
  const [folder, setFolder] = useState(presets[0].folder);
  const [onlyFav, setOnlyFav] = useState(presets[0].onlyFav);
  const [format, setFormat] = useState<'png' | 'webp'>(presets[0].format);
  const [isDefault, setIsDefault] = useState(presets[0].isDefault);
  const [savedMsg, setSavedMsg] = useState('');

  const pickPreset = (i: number) => {
    setSelectedIdx(i);
    setFolder(presets[i].folder);
    setOnlyFav(presets[i].onlyFav);
    setFormat(presets[i].format);
    setIsDefault(presets[i].isDefault);
    setSavedMsg('');
  };

  const samplePaths = folder
    ? onlyFav
      ? [`exports/smile/001.${format}`, `exports/waving/002.${format}`]
      : [`exports/standing/001.${format}`, `exports/smile/001.${format}`, `exports/smile/002.${format}`]
    : onlyFav
      ? [`exports/smile_001.${format}`, `exports/waving_002.${format}`]
      : [`exports/standing_001.${format}`, `exports/smile_001.${format}`, `exports/smile_002.${format}`];

  return (
    <div className="rounded-xl border line-color overflow-hidden bg-[var(--c-surface)] shadow-md text-xs text-default">
      <div className="flex items-center justify-between px-4 py-2.5 border-b line-color bg-[var(--c-surface-2)]">
        <strong className="text-sm text-default">내보내기 프리셋 관리</strong>
        <span className="text-muted text-[11px]">실제 관리 창 구성</span>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-[11rem_1fr] divide-y sm:divide-y-0 sm:divide-x divide-[color:var(--c-line)]">
        {/* 좌측 프리셋 목록 */}
        <div className="p-2.5 bg-[var(--c-surface-2)] space-y-2">
          <div className="text-[11px] font-semibold text-muted px-1">저장된 프리셋</div>
          <div className="border line-color rounded-lg divide-y divide-[color:var(--c-line)] overflow-hidden bg-[var(--c-surface)]">
            {presets.map((p, i) => (
              <button
                key={p.name}
                type="button"
                onClick={() => pickPreset(i)}
                className={
                  'w-full text-left px-2.5 py-2 flex items-center gap-1.5 transition-colors ' +
                  (selectedIdx === i ? 'bg-[var(--c-selected-bg)] font-semibold text-default' : 'text-sub hover:bg-[var(--c-hover)]')
                }
              >
                {p.isDefault && <ActionIcon id="quick-export" className="flex-none text-amber-500" />}
                <span className="truncate flex-1">{p.name}</span>
              </button>
            ))}
          </div>
        </div>

        {/* 우측 편집 폼 */}
        <div className="p-3.5 space-y-3">
          <div className="font-semibold text-sub">「{presets[selectedIdx].name}」 편집</div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div className="space-y-1">
              <div className="text-xs gray-label">저장 구조</div>
              <div className="seg-group flex">
                <button type="button" className={`seg-item flex-1 text-xs py-1${!folder ? ' seg-on' : ''}`} onClick={() => setFolder(false)}>
                  한 폴더
                </button>
                <button type="button" className={`seg-item flex-1 text-xs py-1${folder ? ' seg-on' : ''}`} onClick={() => setFolder(true)}>
                  씬별 폴더
                </button>
              </div>
            </div>
            <div className="space-y-1">
              <div className="text-xs gray-label">이미지 형식</div>
              <div className="seg-group flex">
                <button type="button" className={`seg-item flex-1 text-xs py-1${format === 'png' ? ' seg-on' : ''}`} onClick={() => setFormat('png')}>
                  PNG
                </button>
                <button type="button" className={`seg-item flex-1 text-xs py-1${format === 'webp' ? ' seg-on' : ''}`} onClick={() => setFormat('webp')}>
                  WebP
                </button>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap gap-x-4">
            <SettingCheckRow id="guide-exp-fav" checked={onlyFav} onChange={setOnlyFav} label="즐겨찾기 이미지에만 적용" />
            <SettingCheckRow
              id="guide-exp-default"
              checked={isDefault}
              onChange={setIsDefault}
              label={
                <>
                  <ActionIcon id="quick-export" className="inline-block mr-1 align-[-0.125em]" />
                  빠른 내보내기 기본 프리셋으로 사용
                </>
              }
            />
          </div>

          <div className="rounded-lg border line-color bg-[var(--c-surface-2)] p-2.5 font-mono text-[11.5px] space-y-1">
            {samplePaths.map((line) => (
              <div key={line} className="truncate">
                {line}
              </div>
            ))}
          </div>
          {savedMsg && <div className="text-link font-semibold">{savedMsg}</div>}
        </div>
      </div>

      <div className="flex items-center justify-end gap-2 px-4 py-2.5 border-t line-color bg-[var(--c-surface-2)]">
        <button
          type="button"
          className={DIALOG_PRIMARY_BTN}
          onClick={() => setSavedMsg(`「${presets[selectedIdx].name}」 규칙으로 저장했습니다(예제).`)}
        >
          수정 저장
        </button>
        <button type="button" className={DIALOG_SECONDARY_BTN} onClick={() => setSavedMsg('')}>
          취소
        </button>
      </div>
    </div>
  );
}

/** 5. WebP 변환 · NAI 업스케일 · 배경 제거 (aspect-[3/4] · object-contain 비율 유지) */
function MiniImagePostprocess() {
  const [fx, setFx] = useState<'png' | 'webp' | 'upscale' | 'removebg'>('webp');
  const options = [
    { id: 'png' as const, label: '원본 PNG' },
    { id: 'webp' as const, label: 'WebP 변환' },
    { id: 'upscale' as const, label: 'NAI 업스케일' },
    { id: 'removebg' as const, label: '배경 제거' },
  ];
  const meta = {
    png: { spec: '832 × 1216 · 약 1.8 MB', desc: '생성 직후 기본 PNG 원본입니다. 프롬프트 메타데이터가 포함됩니다.' },
    webp: { spec: '832 × 1216 · 약 310 KB (-83%)', desc: '메타데이터를 보존하면서 디스크 용량을 크게 줄입니다.' },
    upscale: { spec: '3328 × 4864 (4×)', desc: '이미지 우클릭 메뉴의 NAI 업스케일로 해상도와 세부 묘사를 높입니다.' },
    removebg: { spec: '투명 배경 PNG', desc: '배경을 분리해 합성이나 캐릭터 스탠딩 제작에 바로 씁니다.' },
  }[fx];

  return (
    <div className="space-y-3 text-xs text-default">
      <div className="seg-group inline-flex flex-wrap">
        {options.map((o) => (
          <button
            key={o.id}
            type="button"
            className={`seg-item text-xs px-2.5 py-1${fx === o.id ? ' seg-on' : ''}`}
            onClick={() => setFx(o.id)}
          >
            {o.label}
          </button>
        ))}
      </div>

      <div className="rounded-lg border line-color bg-[var(--c-surface)] p-3 flex items-center gap-3.5">
        <div
          className="w-24 aspect-[3/4] flex-none rounded-lg overflow-hidden border line-color flex items-center justify-center bg-[var(--c-canvas)]"
          style={
            fx === 'removebg'
              ? {
                  backgroundImage:
                    'linear-gradient(45deg, var(--c-line) 25%, transparent 25%), linear-gradient(-45deg, var(--c-line) 25%, transparent 25%), linear-gradient(45deg, transparent 75%, var(--c-line) 75%), linear-gradient(-45deg, transparent 75%, var(--c-line) 75%)',
                  backgroundSize: '12px 12px',
                  backgroundPosition: '0 0, 0 6px, 6px -6px, -6px 0',
                }
              : undefined
          }
        >
          <img
            src={sceneSample}
            alt="후처리 예제"
            className="w-full h-full object-contain transition-transform duration-200"
            style={{ transform: fx === 'upscale' ? 'scale(1.22)' : 'scale(1)' }}
          />
        </div>
        <div className="min-w-0 flex-1 space-y-1.5">
          <div className="font-bold text-sm text-default inline-flex items-center gap-1.5">
            <FaImage size={12} className="text-link" aria-hidden="true" />
            <span>{meta.spec}</span>
          </div>
          <p className="text-sub leading-relaxed">{meta.desc}</p>
        </div>
      </div>
    </div>
  );
}

/** 6. 북마크 · 씬 위치 이동 · 다른 프로젝트로 씬 복사 (실제 ActionIcon 북마크 + 3:4 카드) */
function MiniBookmarkCopyDemo() {
  const sampleScenes = ['01 standing', '18 angry', '42 smile', '80 waving'];
  const [bookmarked, setBookmarked] = useState<number>(2);
  const [focused, setFocused] = useState<number>(0);
  const [notice, setNotice] = useState<string>('');

  return (
    <div className="space-y-3 text-xs text-default">
      <div className="flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          className="round-button back-sky text-xs inline-flex items-center gap-1"
          onClick={() => {
            setFocused(bookmarked);
            setNotice(`북마크된 「${sampleScenes[bookmarked]}」 위치로 바로 이동했습니다.`);
          }}
        >
          <ActionIcon id="bookmark" size={12} />
          <span>북마크된 씬으로 이동</span>
        </button>
        <button
          type="button"
          className="round-button back-gray text-xs inline-flex items-center gap-1"
          onClick={() =>
            setNotice(`「${sampleScenes[focused]}」 씬을 다른 프로젝트로 복사했습니다(이미지 포함 여부 선택 가능).`)
          }
        >
          <FaCopy size={11} aria-hidden="true" />
          <span>다른 프로젝트로 복사</span>
        </button>
      </div>

      <div className="rounded-lg border line-color bg-[var(--c-surface)] p-3 space-y-2.5">
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          {sampleScenes.map((name, i) => {
            const isBm = bookmarked === i;
            const isFocus = focused === i;
            return (
              <div
                key={name}
                onClick={() => setFocused(i)}
                className={
                  'cursor-pointer rounded-lg border overflow-hidden bg-[var(--c-surface-2)] ' +
                  (isFocus ? 'border-[var(--c-link)] ring-2 ring-[var(--c-link)]/30' : 'line-color')
                }
              >
                <div className="aspect-[3/4] relative overflow-hidden">
                  <img
                    src={sceneSample}
                    alt={name}
                    className="w-full h-full object-cover object-top"
                    style={{ filter: i % 2 ? 'sepia(0.14)' : 'none' }}
                  />
                  <button
                    type="button"
                    aria-label={`${name} 북마크 지정`}
                    onClick={(e) => {
                      e.stopPropagation();
                      setBookmarked(i);
                      setNotice(`「${name}」에 북마크를 지정했습니다.`);
                    }}
                    className={
                      'absolute right-1 top-1 h-6 w-6 rounded-full bg-black/60 flex items-center justify-center ' +
                      (isBm ? 'text-orange-400' : 'text-white/70 hover:text-white')
                    }
                  >
                    <ActionIcon id="bookmark" size={11} />
                  </button>
                  <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/75 to-transparent px-1.5 py-1 text-white text-[11px] font-semibold truncate">
                    {isBm && <ActionIcon id="bookmark" className="inline-block text-orange-400 mr-1 align-[-0.1em]" size={10} />}
                    {name}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
        <div className="text-sub text-[11.5px]">
          {notice || '카드 우상단 북마크 아이콘을 눌러 대상을 바꾼 뒤 위쪽 이동·복사 버튼을 눌러 보세요.'}
        </div>
      </div>
    </div>
  );
}

/** 7. 프롬프트 입력 편의 · 전역 되돌리기(UndoRedoBar.tsx 스타일 재현) */
function MiniPromptToolsDemo() {
  const [history, setHistory] = useState<string[]>(['smile, looking at viewer']);
  const [cursor, setCursor] = useState<number>(0);

  const current = history[cursor];
  const push = (next: string) => {
    if (next === current) return;
    const sliced = history.slice(0, cursor + 1);
    setHistory([...sliced, next]);
    setCursor(sliced.length);
  };

  return (
    <div className="space-y-3 text-xs text-default">
      <div className="rounded-xl border line-color bg-[var(--c-surface)] overflow-hidden">
        {/* 프롬프트 입력칸 + 편의 도구 */}
        <div className="p-3 space-y-2">
          <div className="font-mono text-[12.5px] px-2.5 py-2 rounded-md border line-color bg-[var(--c-input-bg)] text-[var(--c-input-text)] break-all">
            {current}
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <button type="button" className="round-button back-gray text-xs" onClick={() => push(`{${current}}`)}>
              강조 + (Ctrl+↑)
            </button>
            <button type="button" className="round-button back-gray text-xs" onClick={() => push(`[${current}]`)}>
              약화 - (Ctrl+↓)
            </button>
            <button
              type="button"
              className="round-button back-gray text-xs"
              onClick={() => push(current.startsWith('// ') ? current.slice(3) : `// ${current}`)}
            >
              주석 (Ctrl+/)
            </button>
            <button
              type="button"
              className="round-button back-gray text-xs"
              onClick={() =>
                push(
                  current.includes('smile')
                    ? current.replace('smile', 'waving')
                    : current.includes('waving')
                      ? current.replace('waving', 'smile')
                      : `${current}, smile`,
                )
              }
            >
              찾기·바꾸기 (Ctrl+F)
            </button>
          </div>
        </div>

        {/* 실제 UndoRedoBar 하단 부착 탭 스타일 재현 */}
        <div className="border-t line-color bg-[var(--c-surface-2)] px-3 py-1.5 flex flex-wrap items-center justify-between gap-2">
          <div className="inline-flex items-center gap-1 rounded-t-md border line-color bg-[var(--c-surface)] px-2 py-0.5">
            <FaGripVertical size={10} className="text-faint" aria-hidden="true" />
            <button
              type="button"
              disabled={cursor === 0}
              className="icon-button p-1 disabled:opacity-40"
              title="되돌리기 (Ctrl+Z)"
              aria-label="되돌리기"
              onClick={() => setCursor((c) => Math.max(0, c - 1))}
            >
              <FaUndo size={12} />
            </button>
            <button
              type="button"
              disabled={cursor >= history.length - 1}
              className="icon-button p-1 disabled:opacity-40"
              title="다시 실행 (Ctrl+Y)"
              aria-label="다시 실행"
              onClick={() => setCursor((c) => Math.min(history.length - 1, c + 1))}
            >
              <FaRedo size={12} />
            </button>
          </div>
          <span className="text-sub">
            이력 <strong className="tabular-nums">{cursor + 1} / {history.length}</strong> · 하단 바 위 작은 탭(<kbd className={KEY_BADGE}>Ctrl+Z</kbd>/<kbd className={KEY_BADGE}>Ctrl+Y</kbd>)
          </span>
        </div>
      </div>
    </div>
  );
}

/** 8. 조합 퀵 토글(CombinationQuickToggle) & 연필 퀵 수정(SceneQuickPromptModal) 1:1 팝오버 재현 */
function MiniQuickComboDemo() {
  const [panel, setPanel] = useState<'toggle' | 'quick'>('toggle');
  const [showPieces, setShowPieces] = useState(false);
  const [col1, setCol1] = useState([
    { key: '1-1', text: 'classroom', on: true },
    { key: '1-2', text: 'park', on: true },
  ]);
  const [col2, setCol2] = useState([
    { key: '2-1', text: 'smile', on: true },
    { key: '2-2', text: 'shy', on: true },
    { key: '2-3', text: 'surprised', on: true },
  ]);
  const [selectedSlot, setSelectedSlot] = useState<'1-1' | '1-2' | '2-1' | '2-2' | '2-3'>('1-1');
  const [appliedMsg, setAppliedMsg] = useState('');

  const c1Count = col1.filter((x) => x.on).length;
  const c2Count = col2.filter((x) => x.on).length;
  const totalCombos = c1Count * c2Count;

  const allSlots = [...col1, ...col2];
  const activeSlotObj = allSlots.find((s) => s.key === selectedSlot) ?? col1[0];
  const updateActiveText = (val: string) => {
    setCol1((prev) => prev.map((x) => (x.key === selectedSlot ? { ...x, text: val } : x)));
    setCol2((prev) => prev.map((x) => (x.key === selectedSlot ? { ...x, text: val } : x)));
  };

  return (
    <div className="space-y-3 text-xs text-default">
      <div className="seg-group inline-flex">
        <button
          type="button"
          className={`seg-item text-xs px-3 py-1 inline-flex items-center gap-1${panel === 'toggle' ? ' seg-on' : ''}`}
          onClick={() => { setPanel('toggle'); setAppliedMsg(''); }}
        >
          <FaPuzzlePiece size={10} aria-hidden="true" />
          <span>조합 퀵 토글 팝오버</span>
        </button>
        <button
          type="button"
          className={`seg-item text-xs px-3 py-1 inline-flex items-center gap-1${panel === 'quick' ? ' seg-on' : ''}`}
          onClick={() => { setPanel('quick'); setAppliedMsg(''); }}
        >
          <FaPen size={10} aria-hidden="true" />
          <span>연필 퀵 수정 팝오버</span>
        </button>
      </div>

      {panel === 'toggle' ? (
        /* CombinationQuickToggle 1:1 (SceneQueueControl.tsx:438-485) */
        <div className="max-w-sm rounded-lg border line-color bg-[var(--c-zone)] shadow-lg overflow-hidden">
          <div className="px-3 py-2 border-b line-color">
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-bold text-default">조합 퀵 토글</span>
              <span className="text-xs text-muted tabular-nums">선택 결과 {totalCombos}종</span>
            </div>
            {totalCombos === 0 && (
              <div className="mt-1 text-xs text-red-500 dark:text-red-400">
                각 열에서 한 조각 이상 선택해 주세요.
              </div>
            )}
          </div>
          <div className="p-2.5 grid grid-cols-2 gap-2.5">
            {[
              { title: '1열', list: col1, setList: setCol1 },
              { title: '2열', list: col2, setList: setCol2 },
            ].map((col) => (
              <div key={col.title} className="space-y-1.5">
                <div className="text-[11px] font-semibold text-muted">{col.title}</div>
                {col.list.map((item, idx) => (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => {
                      col.setList((prev) => prev.map((x, i) => (i === idx ? { ...x, on: !x.on } : x)));
                      setAppliedMsg('');
                    }}
                    className={
                      'w-full text-left px-2 py-1.5 rounded border text-xs flex items-center justify-between gap-1 ' +
                      (item.on
                        ? 'border-[var(--c-link)] bg-[var(--c-selected-bg)] text-default font-medium'
                        : 'line-color bg-[var(--c-surface)] text-faint line-through')
                    }
                  >
                    <span className="truncate">{item.text}</span>
                    {item.on && <FaCheck size={9} className="text-link flex-none" aria-hidden="true" />}
                  </button>
                ))}
              </div>
            ))}
          </div>
          <div className="flex items-center justify-between gap-2 px-3 py-2 border-t line-color">
            <span className="text-[11px] text-link truncate">{appliedMsg}</span>
            <div className="flex items-center gap-1.5 flex-none">
              <button
                type="button"
                className="btn rounded px-2.5 py-1 btn-neutral text-xs"
                onClick={() => {
                  setCol1((prev) => prev.map((x) => ({ ...x, on: true })));
                  setCol2((prev) => prev.map((x) => ({ ...x, on: true })));
                  setAppliedMsg('전체 활성화로 초기화');
                }}
              >
                초기화
              </button>
              <button
                type="button"
                disabled={totalCombos === 0}
                className="btn rounded px-2.5 py-1 btn-solid-sky text-xs disabled:opacity-40"
                onClick={() => setAppliedMsg(`${totalCombos}종으로 적용됨(예제)`)}
              >
                확인
              </button>
            </div>
          </div>
        </div>
      ) : (
        /* SceneQuickPromptModal 1:1 (SceneQuickPromptModal.tsx:148-184) */
        <div className="max-w-md rounded-lg border line-color bg-[var(--c-zone)] shadow-lg overflow-hidden">
          <div className="flex items-center gap-1 px-2.5 py-1.5 border-b line-color">
            <span className="text-sm font-semibold text-default truncate">
              ✏️ 표정 모음 · {selectedSlot}
            </span>
            <span className="ml-auto flex-none flex items-center gap-0.5">
              <button
                type="button"
                aria-label="조합 펼치기"
                aria-expanded={showPieces}
                title={`조합 펼치기 (조각 ${allSlots.length}개)`}
                onClick={() => setShowPieces((v) => !v)}
                className={`p-1.5 rounded transition-colors ${showPieces ? 'text-link bg-[var(--c-selected-bg)]' : 'text-muted hover:bg-[var(--c-hover)]'}`}
              >
                <FaPuzzlePiece size={13} />
              </button>
              <button
                type="button"
                aria-label="전체 조합 에디터 열기"
                title="전체 조합 에디터 열기"
                onClick={() => setAppliedMsg('실제 화면에서는 전체 조합 에디터 창으로 확장됩니다.')}
                className="btn-ghost p-1.5 text-muted"
              >
                <FaExpand size={13} />
              </button>
              <button
                type="button"
                aria-label="닫기"
                title="닫기 (ESC)"
                onClick={() => setAppliedMsg('수정 내용은 닫기 전에도 즉시 반영됩니다.')}
                className="p-1.5 rounded text-muted hover:bg-[var(--c-hover)]"
              >
                <FaTimes size={13} />
              </button>
            </span>
          </div>

          {showPieces ? (
            <div className="p-2.5 space-y-2">
              <div className="text-[11px] text-sub">수정할 조합 조각을 고르세요:</div>
              <div className="flex flex-wrap gap-1.5">
                {allSlots.map((slot) => (
                  <button
                    key={slot.key}
                    type="button"
                    onClick={() => {
                      setSelectedSlot(slot.key as typeof selectedSlot);
                      setShowPieces(false);
                    }}
                    className={
                      'px-2.5 py-1 rounded border text-xs ' +
                      (selectedSlot === slot.key
                        ? 'border-[var(--c-link)] bg-[var(--c-selected-bg)] font-semibold text-default'
                        : 'line-color bg-[var(--c-surface)] text-sub')
                    }
                  >
                    {slot.key}: {slot.text}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="p-2 space-y-1.5">
              <textarea
                rows={3}
                aria-label="퀵 수정 프롬프트"
                value={activeSlotObj.text}
                onChange={(e) => updateActiveText(e.target.value)}
                className="w-full rounded border line-color bg-[var(--c-input-bg)] text-[var(--c-input-text)] p-2 font-mono text-xs resize-none"
              />
              <div className="text-[11px] text-sub">
                {appliedMsg || '우상단 퍼즐 아이콘(조합 펼치기)을 눌러 다른 조각으로 전환해 보세요.'}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

interface ShortcutRowItem {
  keys: string[];
  desc: string;
}

const SHORTCUT_SCOPES: Record<'scene' | 'grid' | 'tour' | 'global', { label: string; items: ShortcutRowItem[] }> = {
  scene: {
    label: '씬 목록',
    items: [
      { keys: ['←', '→', '↑', '↓'], desc: '씬 포커스 이동' },
      { keys: ['A', ','], desc: '포커스/호버 씬 이전 이미지' },
      { keys: ['D', '.'], desc: '포커스/호버 씬 다음 이미지' },
      { keys: ['F'], desc: '현재 이미지 즐겨찾기 토글' },
      { keys: ['Enter'], desc: '씬 이미지 목록 열기' },
      { keys: ['Tab'], desc: '씬 편집 열기' },
      { keys: ['Ctrl+S'], desc: '선택 모드 진입 + 선택 토글' },
      { keys: ['S'], desc: '선택 모드에서 씬 선택 토글' },
      { keys: ['Ctrl+X'], desc: '선택 모드 취소' },
      { keys: ['Ctrl+A'], desc: '포커스/선택 씬 예약 추가' },
      { keys: ['Space'], desc: '예약 실행' },
      { keys: ['Ctrl+D'], desc: '모든 예약 제거' },
      { keys: ['Ctrl+B'], desc: '씬 북마크 토글' },
      { keys: ['Shift+드래그'], desc: '드래그 영역 다중 선택 해제' },
      { keys: ['Alt+드래그'], desc: '드래그 영역 씬 예약 제거' },
      { keys: ['H'], desc: '단축키 도움말 열기' },
    ],
  },
  grid: {
    label: '이미지 그리드 · 검수',
    items: [
      { keys: ['←', '→', '↑', '↓'], desc: '이미지 포커스 이동' },
      { keys: ['Enter'], desc: '이미지 크게 보기 (상세)' },
      { keys: ['Ctrl+F'], desc: '즐겨찾기 토글' },
      { keys: ['Ctrl+B'], desc: '이미지 북마크 토글' },
      { keys: ['Ctrl+S', 'S'], desc: '선택 모드 진입 · 토글' },
      { keys: ['Ctrl+X'], desc: '선택 모드 취소' },
      { keys: ['Del'], desc: '이미지 삭제 (휴지통)' },
      { keys: ['Ctrl+1~4'], desc: '상단 탭 전환' },
      { keys: ['Ctrl+←', 'Ctrl+→'], desc: '이전/다음 씬 그리드로 이동' },
      { keys: ['Alt+→'], desc: '이미지 검수에서 즉시 삭제' },
    ],
  },
  tour: {
    label: '토너먼트 (월드컵)',
    items: [
      { keys: ['A', ','], desc: '왼쪽 후보 우승' },
      { keys: ['D', '.'], desc: '오른쪽 후보 우승' },
      { keys: ['W', 'K'], desc: '둘 다 승리' },
      { keys: ['S', 'L'], desc: '둘 다 패배' },
      { keys: ['R', '/'], desc: '순위 초기화' },
      { keys: ['H'], desc: '단축키 도움말 열기' },
    ],
  },
  global: {
    label: '프롬프트 · 전역',
    items: [
      { keys: ['Ctrl+Z'], desc: '전역 되돌리기' },
      { keys: ['Ctrl+Y'], desc: '전역 다시 실행' },
      { keys: ['Ctrl+↑', 'Ctrl+↓'], desc: '프롬프트 칸 선택 태그 가중치 조절' },
      { keys: ['Ctrl+/'], desc: '프롬프트 칸 현재 줄 주석 토글' },
      { keys: ['Ctrl+F'], desc: '프롬프트 칸 안 찾기·바꾸기' },
      { keys: ['Esc'], desc: '열려 있는 모달·팝오버 닫기' },
    ],
  },
};

/** 4.6 키보드 조작과 단축키 4탭 인터랙티브 치트시트 */
function MiniShortcutsGuide() {
  const [scope, setScope] = useState<'scene' | 'grid' | 'tour' | 'global'>('scene');
  const [filter, setFilter] = useState('');

  const q = filter.trim().toLowerCase();
  const list = q
    ? Object.values(SHORTCUT_SCOPES).flatMap((g) =>
        g.items
          .filter(
            (it) =>
              it.desc.toLowerCase().includes(q) ||
              it.keys.some((k) => k.toLowerCase().includes(q)),
          )
          .map((it) => ({ ...it, group: g.label })),
      )
    : SHORTCUT_SCOPES[scope].items.map((it) => ({ ...it, group: '' }));

  return (
    <div className="space-y-3 text-xs text-default">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className={S.tabList}>
          {(['scene', 'grid', 'tour', 'global'] as const).map((k) => (
            <button
              key={k}
              type="button"
              onClick={() => {
                setScope(k);
                setFilter('');
              }}
              className={
                S.tabButtonBase +
                ' ' +
                (!q && scope === k ? S.tabButtonActive : S.tabButtonIdle)
              }
            >
              {SHORTCUT_SCOPES[k].label}
            </button>
          ))}
        </div>
        <label className="relative inline-flex items-center">
          <FaSearch size={11} className="absolute left-2.5 text-muted pointer-events-none" aria-hidden="true" />
          <input
            type="text"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder="기능·키 검색 (예: 예약, Ctrl)"
            aria-label="단축키 검색"
            className="w-48 rounded-md border line-color bg-[var(--c-input-bg)] text-[var(--c-input-text)] pl-7 pr-2 py-1 text-xs"
          />
        </label>
      </div>

      {list.length === 0 ? (
        <p className="text-muted py-3 text-center">일치하는 단축키가 없습니다.</p>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          {list.map((it, i) => (
            <div
              key={`${it.desc}-${i}`}
              className="flex items-center justify-between gap-2 rounded-lg border line-color bg-[var(--c-surface)] px-3 py-2"
            >
              <div className="min-w-0">
                <span className="text-default font-medium">{it.desc}</span>
                {it.group && <span className="ml-1.5 text-[11px] text-muted">({it.group})</span>}
              </div>
              <span className="flex flex-wrap gap-1 flex-none">
                {it.keys.map((k) => (
                  <kbd key={k} className={KEY_BADGE}>
                    {k}
                  </kbd>
                ))}
              </span>
            </div>
          ))}
        </div>
      )}

      <div className="rounded-lg border line-color bg-[var(--c-surface)] px-3 py-2 flex items-center gap-2 text-sub">
        <FaKeyboard size={13} className="text-link flex-none" aria-hidden="true" />
        <span>
          작업 화면에서 <kbd className={KEY_BADGE}>H</kbd>를 누르면 현재 화면의 단축키 도움말이 바로 열립니다.
        </span>
      </div>
    </div>
  );
}

export const MINI_DEMO_COMPONENTS: Partial<Record<GuideDiagramId, () => JSX.Element>> = {
  'mini-review-tournament': MiniReviewTournament,
  'mini-view-modes': MiniViewModes,
  'mini-capture': MiniCaptureDemo,
  'mini-export-preset': MiniExportPresetDemo,
  'mini-image-postprocess': MiniImagePostprocess,
  'mini-bookmark-copy': MiniBookmarkCopyDemo,
  'mini-prompt-tools': MiniPromptToolsDemo,
  'mini-quick-combo': MiniQuickComboDemo,
  'mini-shortcuts-guide': MiniShortcutsGuide,
};

export const MINI_DEMO_HINTS: Partial<Record<GuideDiagramId, string>> = {
  'mini-review-tournament': '실제 검수·토너먼트 화면 재현 · 삭제/예약은 예제 전용',
  'mini-view-modes': '실제 보기 방식 4종 배치 비교 · 예제 전용',
  'mini-capture': '실제 캡처 옵션 창 + 격자 미리보기 · 파일 저장 없음',
  'mini-export-preset': '실제 내보내기 프리셋 관리 창 재현 · 예제 전용',
  'mini-image-postprocess': '변환·업스케일·배경 제거 비교 · 예제 전용',
  'mini-bookmark-copy': '북마크 이동·복사 재현 · 프로젝트 변경 없음',
  'mini-prompt-tools': '프롬프트 문법·하단 되돌리기 바 재현 · 예제 전용',
  'mini-quick-combo': '실제 조합 퀵 토글·연필 퀵 수정 팝오버 재현',
  'mini-shortcuts-guide': '실제 기본 단축키 기준 · 검색 가능',
};

/** 2계층 접기/펼치기 설정(M1=A · M3=A): 큰 화면·모달 재현(1~4번)은 기본 접힘, 작은 체험(5~8번·단축키)은 기본 펼침 */
export const MINI_DEMO_COLLAPSE: Partial<Record<GuideDiagramId, { defaultCollapsed: boolean }>> = {
  'mini-review-tournament': { defaultCollapsed: true },
  'mini-view-modes': { defaultCollapsed: true },
  'mini-capture': { defaultCollapsed: true },
  'mini-export-preset': { defaultCollapsed: true },
  'mini-image-postprocess': { defaultCollapsed: false },
  'mini-bookmark-copy': { defaultCollapsed: false },
  'mini-prompt-tools': { defaultCollapsed: false },
  'mini-quick-combo': { defaultCollapsed: false },
  'mini-shortcuts-guide': { defaultCollapsed: false },
};
