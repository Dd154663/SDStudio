// 사용 설명서 2.6~2.7 · 3파트 초심화 · 4.7 고급 설정용 실제 화면 1:1 정밀 체험 컴포넌트.
// GuideMiniDemos.tsx(4.5·4.6 전용)와 역할을 분리해 파일 비대화를 방지한다.
// 모든 체험은 실제 프로젝트·대기열·설정에 영향을 주지 않는 격리 로컬 상태와 --c-* 토큰만 사용한다.
import { useState } from 'react';
import {
  FaChevronDown,
  FaFolderOpen,
  FaLayerGroup,
  FaPlus,
  FaSearch,
  FaStar,
  FaSyncAlt,
} from 'react-icons/fa';
import type { GuideDiagramId } from '../models/guideDocSpec';
import { SCENE_QUEUE_GROUP_TEXT } from '../models/sceneQueueGroups';
import sceneSample from '../assets/guideScene.png';
import { DIALOG_PRIMARY_BTN, DIALOG_SECONDARY_BTN } from './ModalOverlay';
import { SettingCheckRow } from './SettingControls';

/** 2.6 퀵 수정 · 부분 일괄 예약 · 예약 그룹 · 시드 그룹 · 샘플 뽑기 1:1 체험 */
function RoutineQuickQueueGroupsDemo() {
  const [tab, setTab] = useState<'groups' | 'sample'>('groups');
  const [menuOpen, setMenuOpen] = useState(false);
  const [seedOpen, setSeedOpen] = useState(false);
  const [groupSeed, setGroupSeed] = useState('123456789');
  const [queued, setQueued] = useState<Record<string, number>>({
    '01 smile': 0,
    '02 waving': 0,
    '03 shy': 0,
  });
  const [notice, setNotice] = useState('예약 버튼 옆 ▾ 메뉴를 눌러 조건별·그룹별 일괄 예약을 시험해 보세요.');

  const demoScenes = [
    { name: '01 smile', outputs: 3, fav: true, queueGroup: '1', seedGroup: 'A', filter: 'none' },
    { name: '02 waving', outputs: 2, fav: false, queueGroup: '1', seedGroup: 'A', filter: 'sepia(0.14)' },
    { name: '03 shy', outputs: 0, fav: false, queueGroup: null, seedGroup: null, filter: 'none' },
  ];

  const runReserve = (mode: 'empty' | 'no-favorites' | 'group-1') => {
    const next = { ...queued };
    const matched: string[] = [];
    for (const s of demoScenes) {
      const hit =
        (mode === 'empty' && s.outputs === 0) ||
        (mode === 'no-favorites' && !s.fav) ||
        (mode === 'group-1' && s.queueGroup === '1');
      if (hit) {
        next[s.name] = (next[s.name] ?? 0) + 1;
        matched.push(s.name);
      }
    }
    setQueued(next);
    setMenuOpen(false);
    setNotice(
      mode === 'empty'
        ? `빈 씬만 예약: ${matched.join(', ')} (+1장)`
        : mode === 'no-favorites'
          ? `즐겨찾기 없는 씬만 예약: ${matched.join(', ')} (+1장)`
          : `예약 그룹 1 일괄 예약: ${matched.join(', ')} (+1장)`,
    );
  };

  // 샘플 뽑기 상태
  const [seedCount, setSeedCount] = useState(3);
  const [sceneCount, setSceneCount] = useState(2);
  const [sampleRan, setSampleRan] = useState(false);

  return (
    <div className="space-y-3 text-xs text-default">
      <div className="seg-group inline-flex flex-wrap">
        <button
          type="button"
          className={`seg-item text-xs px-3 py-1${tab === 'groups' ? ' seg-on' : ''}`}
          onClick={() => setTab('groups')}
        >
          부분 일괄 예약 · 그룹 배지
        </button>
        <button
          type="button"
          className={`seg-item text-xs px-3 py-1${tab === 'sample' ? ' seg-on' : ''}`}
          onClick={() => setTab('sample')}
        >
          샘플 뽑기 (다중 시드)
        </button>
      </div>

      {tab === 'groups' ? (
        <div className="rounded-xl border line-color bg-[var(--c-surface)] p-3 space-y-3">
          {/* SceneQueueMenu 1:1 분할 예약 버튼 + 드롭다운 */}
          <div className="flex flex-wrap items-start justify-between gap-2 pb-2.5 border-b line-color">
            <div className="relative inline-flex items-center">
              <button
                type="button"
                className="round-button back-sky text-xs h-8"
                onClick={() => {
                  const next = { ...queued };
                  demoScenes.forEach((s) => { next[s.name] = (next[s.name] ?? 0) + 1; });
                  setQueued(next);
                  setMenuOpen(false);
                  setNotice('전체 씬 일괄 예약: 3개 씬 모두 +1장');
                }}
              >
                씬 일괄 예약
              </button>
              <button
                type="button"
                aria-label="부분 일괄 예약 옵션"
                aria-expanded={menuOpen}
                className="round-button back-sky px-1.5 min-w-7 h-8 ml-0.5"
                onClick={() => setMenuOpen((v) => !v)}
              >
                <FaChevronDown size={10} />
              </button>

              {menuOpen && (
                <div className="absolute left-0 top-9 z-20 w-60 bg-[var(--c-surface-2)] text-default border line-color rounded-lg shadow-xl p-1 flex flex-col gap-0.5">
                  <button type="button" className="btn-ghost text-left px-3 py-1.5 text-xs" onClick={() => runReserve('empty')}>
                    빈 씬만 일괄 예약
                  </button>
                  <button type="button" className="btn-ghost text-left px-3 py-1.5 text-xs" onClick={() => runReserve('no-favorites')}>
                    즐겨찾기 이미지 없는 씬만 예약
                  </button>
                  <div className="border-t line-color mt-1 pt-1 flex flex-col gap-0.5">
                    <div className="px-3 pt-0.5 text-[11px] text-muted">{SCENE_QUEUE_GROUP_TEXT.section}</div>
                    <button
                      type="button"
                      className="btn-ghost text-left px-3 py-1.5 text-xs flex items-center gap-2"
                      onClick={() => runReserve('group-1')}
                    >
                      <span className="flex-1">{SCENE_QUEUE_GROUP_TEXT.reserve('1')}</span>
                      <span className="text-[11px] text-muted tabular-nums">{SCENE_QUEUE_GROUP_TEXT.count(2)}</span>
                    </button>
                  </div>
                </div>
              )}
            </div>

            <button
              type="button"
              className="round-button back-gray text-xs h-8"
              onClick={() => {
                setQueued({ '01 smile': 0, '02 waving': 0, '03 shy': 0 });
                setNotice('예약 숫자를 0으로 비웠습니다.');
              }}
            >
              예약 비우기
            </button>
          </div>

          {/* 3:4 씬 카드 3장 — 네모 예약 그룹 배지(왼) + 동그란 시드 그룹 배지(오) */}
          <div className="grid grid-cols-3 gap-2.5 max-w-lg mx-auto">
            {demoScenes.map((s) => (
              <div key={s.name} className="rounded-lg border line-color bg-[var(--c-surface-2)] overflow-hidden relative">
                <div className="aspect-[3/4] relative bg-[var(--c-canvas)] flex items-center justify-center overflow-hidden">
                  {s.outputs > 0 ? (
                    <img
                      src={sceneSample}
                      alt={s.name}
                      className="w-full h-full object-cover object-top"
                      style={{ filter: s.filter }}
                    />
                  ) : (
                    <span className="text-muted text-[11px]">빈 씬 (0장)</span>
                  )}

                  {/* 그룹 배지 줄 (실제 순서: 네모 예약 그룹(왼) · 동그란 시드 그룹(오)) */}
                  {(s.queueGroup || s.seedGroup) && (
                    <div className="absolute right-1.5 top-1.5 flex items-center gap-1 z-10">
                      {s.queueGroup && (
                        <span
                          title={SCENE_QUEUE_GROUP_TEXT.badge(s.queueGroup)}
                          className="w-6 h-6 rounded-md bg-sky-500 text-white text-[11px] font-bold shadow flex items-center justify-center"
                        >
                          {s.queueGroup}
                        </span>
                      )}
                      {s.seedGroup && (
                        <button
                          type="button"
                          title={`시드 그룹 ${s.seedGroup} (클릭해 공유 시드 편집)`}
                          onClick={() => setSeedOpen((v) => !v)}
                          className="w-6 h-6 rounded-full bg-emerald-500 text-white text-[11px] font-bold shadow flex items-center justify-center hover:brightness-110"
                        >
                          {s.seedGroup}
                        </button>
                      )}
                    </div>
                  )}

                  {queued[s.name] > 0 && (
                    <span className="absolute left-1.5 top-1.5 px-1.5 py-0.5 rounded bg-amber-500 text-white text-[11px] font-bold tabular-nums shadow">
                      +{queued[s.name]}
                    </span>
                  )}

                  <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/80 to-transparent px-2 py-1.5 flex items-center justify-between text-white text-[11px]">
                    <span className="font-semibold truncate">{s.name}</span>
                    <span className="inline-flex items-center gap-0.5 flex-none">
                      {s.fav && <FaStar size={9} className="text-amber-300" aria-hidden="true" />}
                      <span className="tabular-nums">{s.outputs}</span>
                    </span>
                  </div>
                </div>
              </div>
            ))}
          </div>

          {seedOpen && (
            <div className="rounded-lg border border-[var(--c-link)]/50 bg-[var(--c-selected-bg)] p-2.5 flex flex-wrap items-center gap-2">
              <span className="font-bold text-default">시드 그룹 A 공유 시드:</span>
              <input
                type="text"
                inputMode="numeric"
                value={groupSeed}
                onChange={(e) => setGroupSeed(e.target.value.replace(/[^0-9]/g, ''))}
                placeholder="그룹 시드"
                className="gray-input w-36 text-xs"
              />
              <span className="text-sub">
                그룹 A의 <strong>01 smile</strong>·<strong>02 waving</strong>이 같은 시드(<code>{groupSeed || '랜덤'}</code>)를 공유합니다.
              </span>
            </div>
          )}

          <div className="text-sub text-[11.5px] flex flex-wrap items-center justify-between gap-2 pt-1 border-t line-color">
            <span>{notice}</span>
            <span className="text-muted">네모 = 예약 그룹 · 동그라미 = 시드 그룹(클릭해 편집)</span>
          </div>
        </div>
      ) : (
        <div className="rounded-xl border line-color bg-[var(--c-surface)] p-3.5 space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1">
              <div className="text-xs gray-label">선택한 씬 수</div>
              <div className="seg-group flex">
                {[1, 2, 3].map((n) => (
                  <button
                    key={n}
                    type="button"
                    className={`seg-item flex-1 text-xs py-1${sceneCount === n ? ' seg-on' : ''}`}
                    onClick={() => { setSceneCount(n); setSampleRan(false); }}
                  >
                    {n}개 씬
                  </button>
                ))}
              </div>
            </div>
            <div className="space-y-1">
              <div className="text-xs gray-label">테스트할 시드 수</div>
              <div className="seg-group flex">
                {[2, 3, 5].map((n) => (
                  <button
                    key={n}
                    type="button"
                    className={`seg-item flex-1 text-xs py-1${seedCount === n ? ' seg-on' : ''}`}
                    onClick={() => { setSeedCount(n); setSampleRan(false); }}
                  >
                    {n}개 시드
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="rounded-lg border line-color bg-[var(--c-surface-2)] p-3 flex flex-wrap items-center justify-between gap-2">
            <div className="space-y-0.5">
              <div className="font-bold text-default">
                {sceneCount}개 씬 × {seedCount}개 시드 = 총 <span className="text-link tabular-nums">{sceneCount * seedCount}장</span> 예약
              </div>
              <div className="text-sub">
                {sampleRan
                  ? `선택한 ${sceneCount}개 씬에 동일한 ${seedCount}개 시드를 짝지어 대기열에 등록했습니다(예제).`
                  : '같은 시드 묶음으로 여러 씬의 구도·표정 일관성을 비교할 때 사용합니다.'}
              </div>
            </div>
            <button
              type="button"
              className="round-button back-sky text-xs flex-none"
              onClick={() => setSampleRan(true)}
            >
              샘플 뽑기 ({seedCount}개 시드)
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

/** 2.7 찾기 및 변환 · 일괄 삽입 · 프로젝트 일괄 생성(템플릿) 1:1 체험 */
function RoutineBatchTemplateDemo() {
  const [tab, setTab] = useState<'find' | 'insert' | 'batch'>('find');

  const initialPrompts = [
    { scene: '01 smile', text: 'looking at viewer, smile, park' },
    { scene: '02 waving', text: 'looking at viewer, gentle smile, waving' },
    { scene: '03 shy', text: 'blushing, shy, classroom' },
  ];
  const [prompts, setPrompts] = useState(initialPrompts);
  const [findText, setFindText] = useState('smile');
  const [replaceText, setReplaceText] = useState('happy');
  const [exact, setExact] = useState(true);
  const [findMsg, setFindMsg] = useState('');

  // 일괄 삽입 상태
  const [insertText, setInsertText] = useState('sunlight');
  const [insertPos, setInsertPos] = useState<'front' | 'back'>('back');
  const [insertMsg, setInsertMsg] = useState('');

  // 프로젝트 일괄 생성 상태
  const [charLines, setCharLines] = useState('레밀리아\n플랑드르\n사쿠야');
  const [inheritFolder, setInheritFolder] = useState(true);
  const [batchCreated, setBatchCreated] = useState(false);

  const matches = prompts.filter((p) => {
    if (!findText.trim()) return false;
    if (exact) {
      return p.text.split(',').some((t) => t.trim() === findText.trim());
    }
    return p.text.includes(findText);
  });

  const applyReplaceAll = () => {
    if (!findText.trim()) return;
    setPrompts((prev) =>
      prev.map((p) => {
        if (exact) {
          const next = p.text
            .split(',')
            .map((t) => (t.trim() === findText.trim() ? replaceText.trim() : t.trim()))
            .filter(Boolean)
            .join(', ');
          return { ...p, text: next };
        }
        return { ...p, text: p.text.split(findText).join(replaceText) };
      }),
    );
    setFindMsg(`${matches.length}개 씬에서 일괄 변환을 적용했습니다(Ctrl+Z로 1회 되돌리기 가능).`);
  };

  const applyBatchInsert = () => {
    const tag = insertText.trim();
    if (!tag) return;
    setPrompts((prev) =>
      prev.map((p) => ({
        ...p,
        text: insertPos === 'front' ? `${tag}, ${p.text}` : `${p.text}, ${tag}`,
      })),
    );
    setInsertMsg(`선택한 ${prompts.length}개 씬의 ${insertPos === 'front' ? '앞' : '뒤'}에 「${tag}」을(를) 삽입했습니다.`);
  };

  const parsedChars = charLines
    .split('\n')
    .map((s) => s.trim())
    .filter(Boolean);

  return (
    <div className="space-y-3 text-xs text-default">
      <div className="seg-group inline-flex flex-wrap">
        <button type="button" className={`seg-item text-xs px-3 py-1${tab === 'find' ? ' seg-on' : ''}`} onClick={() => setTab('find')}>
          찾기 및 변환
        </button>
        <button type="button" className={`seg-item text-xs px-3 py-1${tab === 'insert' ? ' seg-on' : ''}`} onClick={() => setTab('insert')}>
          일괄 삽입
        </button>
        <button type="button" className={`seg-item text-xs px-3 py-1${tab === 'batch' ? ' seg-on' : ''}`} onClick={() => setTab('batch')}>
          템플릿 · 일괄 생성
        </button>
      </div>

      {tab === 'find' && (
        <div className="rounded-xl border line-color bg-[var(--c-surface)] overflow-hidden shadow-sm">
          <div className="px-4 py-2 border-b line-color bg-[var(--c-surface-2)] flex items-center justify-between">
            <strong className="text-sm text-default inline-flex items-center gap-1.5">
              <FaSearch size={11} className="text-link" aria-hidden="true" />
              <span>찾기 및 변환</span>
            </strong>
            <span className="text-muted text-[11px]">일치 {matches.length}건</span>
          </div>
          <div className="p-3.5 space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <label className="space-y-1">
                <span className="text-xs gray-label block">찾을 텍스트</span>
                <input
                  type="text"
                  value={findText}
                  onChange={(e) => { setFindText(e.target.value); setFindMsg(''); }}
                  className="gray-input w-full text-xs"
                />
              </label>
              <label className="space-y-1">
                <span className="text-xs gray-label block">변환할 텍스트</span>
                <input
                  type="text"
                  value={replaceText}
                  onChange={(e) => { setReplaceText(e.target.value); setFindMsg(''); }}
                  className="gray-input w-full text-xs"
                />
              </label>
            </div>
            <SettingCheckRow
              id="guide-find-exact"
              checked={exact}
              onChange={(v) => { setExact(v); setFindMsg(''); }}
              label="정확 일치 (쉼표 단위 태그가 완전히 같을 때만 변환 — gentle smile 보호)"
            />
            <div className="rounded-lg border line-color divide-y divide-[color:var(--c-line)] bg-[var(--c-surface-2)]">
              {prompts.map((p) => {
                const hit = matches.some((m) => m.scene === p.scene);
                return (
                  <div key={p.scene} className="px-3 py-2 flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold text-default w-20 flex-none">{p.scene}</span>
                    <span className="font-mono text-sub flex-1 min-w-0 break-all">{p.text}</span>
                    {hit && <span className="text-[11px] font-semibold text-link flex-none">일치</span>}
                  </div>
                );
              })}
            </div>
            {findMsg && <div className="text-link font-semibold">{findMsg}</div>}
          </div>
          <div className="px-4 py-2 border-t line-color bg-[var(--c-surface-2)] flex justify-end gap-2">
            <button type="button" className={DIALOG_PRIMARY_BTN} disabled={matches.length === 0} onClick={applyReplaceAll}>
              모두 변환 ({matches.length})
            </button>
            <button
              type="button"
              className={DIALOG_SECONDARY_BTN}
              onClick={() => { setPrompts(initialPrompts); setFindMsg('예제 프롬프트를 초기화했습니다.'); }}
            >
              초기화
            </button>
          </div>
        </div>
      )}

      {tab === 'insert' && (
        <div className="rounded-xl border line-color bg-[var(--c-surface)] overflow-hidden shadow-sm">
          <div className="px-4 py-2 border-b line-color bg-[var(--c-surface-2)] flex items-center justify-between">
            <strong className="text-sm text-default inline-flex items-center gap-1.5">
              <FaPlus size={11} className="text-link" aria-hidden="true" />
              <span>일괄 삽입</span>
            </strong>
            <span className="text-muted text-[11px]">선택 씬 {prompts.length}개</span>
          </div>
          <div className="p-3.5 space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <label className="space-y-1">
                <span className="text-xs gray-label block">삽입할 텍스트</span>
                <input
                  type="text"
                  value={insertText}
                  onChange={(e) => { setInsertText(e.target.value); setInsertMsg(''); }}
                  placeholder="예: sunlight"
                  className="gray-input w-full text-xs"
                />
              </label>
              <div className="space-y-1">
                <span className="text-xs gray-label block">삽입 위치</span>
                <div className="seg-group flex">
                  <button type="button" className={`seg-item flex-1 text-xs py-1.5${insertPos === 'front' ? ' seg-on' : ''}`} onClick={() => setInsertPos('front')}>
                    앞에 추가
                  </button>
                  <button type="button" className={`seg-item flex-1 text-xs py-1.5${insertPos === 'back' ? ' seg-on' : ''}`} onClick={() => setInsertPos('back')}>
                    뒤에 추가
                  </button>
                </div>
              </div>
            </div>
            <div className="rounded-lg border line-color divide-y divide-[color:var(--c-line)] bg-[var(--c-surface-2)]">
              {prompts.map((p) => (
                <div key={p.scene} className="px-3 py-1.5 flex items-center gap-2">
                  <span className="font-semibold text-default w-20 flex-none">{p.scene}</span>
                  <span className="font-mono text-sub flex-1 min-w-0 truncate">{p.text}</span>
                </div>
              ))}
            </div>
            {insertMsg && <div className="text-link font-semibold">{insertMsg}</div>}
          </div>
          <div className="px-4 py-2 border-t line-color bg-[var(--c-surface-2)] flex justify-end gap-2">
            <button type="button" className={DIALOG_PRIMARY_BTN} disabled={!insertText.trim()} onClick={applyBatchInsert}>
              적용
            </button>
            <button
              type="button"
              className={DIALOG_SECONDARY_BTN}
              onClick={() => { setPrompts(initialPrompts); setInsertMsg(''); }}
            >
              초기화
            </button>
          </div>
        </div>
      )}

      {tab === 'batch' && (
        <div className="rounded-xl border line-color bg-[var(--c-surface)] overflow-hidden shadow-sm">
          <div className="px-4 py-2 border-b line-color bg-[var(--c-surface-2)] flex items-center justify-between">
            <strong className="text-sm text-default inline-flex items-center gap-1.5">
              <FaLayerGroup size={11} className="text-link" aria-hidden="true" />
              <span>프로젝트 일괄 생성 (템플릿 기반)</span>
            </strong>
            <span className="text-muted text-[11px]">자식 프로젝트 {parsedChars.length}개</span>
          </div>
          <div className="p-3.5 grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="space-y-1">
              <span className="text-xs gray-label block">만들 프로젝트 이름 (한 줄에 하나)</span>
              <textarea
                rows={4}
                value={charLines}
                onChange={(e) => { setCharLines(e.target.value); setBatchCreated(false); }}
                className="gray-input w-full font-mono text-xs resize-none"
              />
            </label>
            <div className="space-y-2">
              <div className="text-xs gray-label">생성 미리보기</div>
              <div className="rounded-lg border line-color bg-[var(--c-surface-2)] p-2.5 space-y-1.5">
                {parsedChars.map((name) => (
                  <div key={name} className="flex items-center gap-1.5 text-default">
                    <FaFolderOpen size={11} className="text-link flex-none" aria-hidden="true" />
                    <span className="font-semibold truncate">{name}</span>
                    <span className="text-[11px] text-muted ml-auto flex-none">80씬 템플릿 적용</span>
                  </div>
                ))}
              </div>
              <SettingCheckRow
                id="guide-batch-folder"
                checked={inheritFolder}
                onChange={setInheritFolder}
                label="폴더 기본 템플릿으로 지정해 새 프로젝트에도 자동 반영"
              />
              {batchCreated && (
                <div className="text-link font-semibold inline-flex items-center gap-1">
                  <FaSyncAlt size={10} aria-hidden="true" />
                  <span>{parsedChars.length}개 프로젝트 생성을 시뮬레이션했습니다.</span>
                </div>
              )}
            </div>
          </div>
          <div className="px-4 py-2 border-t line-color bg-[var(--c-surface-2)] flex justify-end gap-2">
            <button
              type="button"
              className={DIALOG_PRIMARY_BTN}
              disabled={parsedChars.length === 0}
              onClick={() => setBatchCreated(true)}
            >
              일괄 생성 ({parsedChars.length})
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

export const ADVANCED_DEMO_COMPONENTS: Partial<Record<GuideDiagramId, () => JSX.Element>> = {
  'routine-quick-queue-groups': RoutineQuickQueueGroupsDemo,
  'routine-batch-template': RoutineBatchTemplateDemo,
};

export const ADVANCED_DEMO_HINTS: Partial<Record<GuideDiagramId, string>> = {
  'routine-quick-queue-groups': '실제 부분 일괄 예약·그룹 배지·샘플 뽑기 재현 · 예제 전용',
  'routine-batch-template': '실제 찾기·변환, 일괄 삽입, 템플릿 일괄 생성 재현 · 예제 전용',
};

export const ADVANCED_DEMO_COLLAPSE: Partial<Record<GuideDiagramId, { defaultCollapsed: boolean }>> = {
  'routine-quick-queue-groups': { defaultCollapsed: true },
  'routine-batch-template': { defaultCollapsed: true },
};
