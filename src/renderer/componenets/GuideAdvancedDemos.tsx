// 사용 설명서 2.6~2.7 · 3파트 초심화 · 4.7 고급 설정용 실제 화면 1:1 정밀 체험 컴포넌트.
// GuideMiniDemos.tsx(4.5·4.6 전용)와 역할을 분리해 파일 비대화를 방지한다.
// 모든 체험은 실제 프로젝트·대기열·설정에 영향을 주지 않는 격리 로컬 상태와 --c-* 토큰만 사용한다.
import { type PointerEvent, useRef, useState } from 'react';
import {
  FaArrowDown,
  FaArrowUp,
  FaCheck,
  FaChevronDown,
  FaExclamationTriangle,
  FaFolderOpen,
  FaLayerGroup,
  FaLock,
  FaPlus,
  FaSearch,
  FaStar,
} from 'react-icons/fa';
import type { GuideDiagramId } from '../models/guideDocSpec';
import { findPromptMatches, isBlockedExactReplacement, replaceAllPromptMatches } from '../models/promptFind';
import { buildBatchCombinations } from '../models/batchCreatePlan';
import { ModelVersion } from '../backends/imageGen';
import { getNaiModelSpec, NAI_FREE_PIXEL_LIMIT, NAI_FREE_STEP_LIMIT } from '../backends/genVendors/naiModelCapabilities';
import { BOOST_ACCOUNT_SCOPES, BOOST_SCOPE_LABEL, BOOST_TEXT, type BoostAccountScope } from '../models/boostMode';
import { COMBO_EDITOR_TEXT } from '../models/comboMode';
import { FOCUS_EDITOR_TEXT } from '../models/focusedInpaintEditor';
import { layoutTemplates } from '../models/layoutTemplates';
import { SCENE_QUEUE_GROUP_TEXT } from '../models/sceneQueueGroups';
import sceneSample from '../assets/guideScene.png';
import { POSITION_GUIDE_LINES, POSITION_GUIDES, type PositionGuide } from './CharacterPositionOverlay';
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
  const [comboTotal, setComboTotal] = useState(2);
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
              <div className="text-xs gray-label">대상 씬의 활성 조합 합계</div>
              <div className="seg-group flex">
                {[1, 2, 6].map((n) => (
                  <button
                    key={n}
                    type="button"
                    className={`seg-item flex-1 text-xs py-1${comboTotal === n ? ' seg-on' : ''}`}
                    onClick={() => { setComboTotal(n); setSampleRan(false); }}
                  >
                    {n}종
                  </button>
                ))}
              </div>
            </div>
            <div className="space-y-1">
              <div className="text-xs gray-label">이미지에서 추출한 시드 수</div>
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
                활성 조합 {comboTotal}종 × 시드 {seedCount}개 = 총 <span className="text-link tabular-nums">{comboTotal * seedCount}장</span> 예약
              </div>
              <div className="text-sub">
                {sampleRan
                  ? `조합마다 시드 ${seedCount}개를 한 번씩 적용했습니다(예제).`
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

function toggleItem(items: string[], item: string) {
  return items.includes(item) ? items.filter(value => value !== item) : [...items, item];
}

/** 2.7 찾기 및 변환 · 일괄 삽입 · 프로젝트 일괄 생성 */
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
  const [exact, setExact] = useState(false);
  const [findMsg, setFindMsg] = useState('');

  // 일괄 삽입 상태
  const [insertText, setInsertText] = useState('sunlight');
  const [insertPos, setInsertPos] = useState<'front' | 'back'>('back');
  const [insertMsg, setInsertMsg] = useState('');
  const [selected, setSelected] = useState<string[]>([]);

  // 프로젝트 일괄 생성 상태
  const [characters, setCharacters] = useState<string[]>([]);
  const [templates, setTemplates] = useState<string[]>([]);
  const [groupByChar, setGroupByChar] = useState(true);
  const [batchCreated, setBatchCreated] = useState(false);
  const batch = buildBatchCombinations(
    characters.map(name => ({ id: name, name })), templates, groupByChar,
  );

  const options = { exact, includeComments: true };
  const matches = prompts.filter(p => findText.trim() &&
    findPromptMatches(p.text, findText, !exact, options).length > 0);
  const blocked = isBlockedExactReplacement(replaceText, options);

  const applyReplaceAll = () => {
    setPrompts(prompts.map(p => ({
      ...p,
      text: replaceAllPromptMatches(p.text, findText, !exact, replaceText, options)?.text ?? p.text,
    })));
    setFindMsg(`예제 씬 ${matches.length}개를 바꿨습니다.`);
  };

  const applyBatchInsert = () => {
    const tag = insertText.trim();
    if (!tag) return;
    setPrompts((prev) =>
      prev.map((p) => !selected.includes(p.scene) ? p : {
        ...p,
        text: insertPos === 'front' ? `${tag}, ${p.text}` : `${p.text}, ${tag}`,
      }),
    );
    setInsertMsg(`선택한 씬 ${selected.length}개에 태그를 넣었습니다.`);
  };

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
              label="정확 일치 (smile만 바꾸고 gentle smile은 유지)"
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
            {blocked && <div className="text-muted">정확 일치에서는 변환할 텍스트를 입력하세요.</div>}
            {findMsg && <div className="text-link font-semibold">{findMsg}</div>}
          </div>
          <div className="px-4 py-2 border-t line-color bg-[var(--c-surface-2)] flex justify-end gap-2">
            <button type="button" className={DIALOG_PRIMARY_BTN} disabled={blocked || matches.length === 0} onClick={applyReplaceAll}>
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
            <span className="text-muted text-[11px]">선택 씬 {selected.length}개</span>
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
                <label key={p.scene} className="px-3 py-1.5 flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={selected.includes(p.scene)}
                    onChange={() => { setSelected(toggleItem(selected, p.scene)); setInsertMsg(''); }}
                  />
                  <span className="font-semibold text-default w-20 flex-none">{p.scene}</span>
                  <span className="font-mono text-sub flex-1 min-w-0 break-words">{p.text}</span>
                </label>
              ))}
            </div>
            {!selected.length && <div className="text-muted">씬을 선택하세요.</div>}
            {insertMsg && <div className="text-link font-semibold">{insertMsg}</div>}
          </div>
          <div className="px-4 py-2 border-t line-color bg-[var(--c-surface-2)] flex justify-end gap-2">
            <button type="button" className={DIALOG_PRIMARY_BTN} disabled={!selected.length || !insertText.trim()} onClick={applyBatchInsert}>
              적용
            </button>
            <button
              type="button"
              className={DIALOG_SECONDARY_BTN}
              onClick={() => { setPrompts(initialPrompts); setSelected([]); setInsertMsg(''); }}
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
              <span>일괄 생성</span>
            </strong>
            <span className="text-muted text-[11px]">예제 폴더 · 프로젝트 {batch.length}개</span>
          </div>
          <div className="p-3 space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {[
                { label: '전역 캐릭터 프리셋', options: ['레밀리아', '플랑드르'], values: characters, set: setCharacters },
                { label: '씬 템플릿', options: ['표정', '인사', '전신'], values: templates, set: setTemplates },
              ].map(({ label, options, values, set }) => (
                <fieldset key={label} className="min-w-0">
                  <legend className="font-semibold">{label}</legend>
                  {options.map(name => (
                    <label key={name} className="flex items-center gap-2 py-1.5 cursor-pointer">
                      <input type="checkbox" checked={values.includes(name)}
                        onChange={() => { set(toggleItem(values, name)); setBatchCreated(false); }} />
                      {name}
                    </label>
                  ))}
                </fieldset>
              ))}
            </div>
            <SettingCheckRow
              id="guide-batch-folder"
              checked={groupByChar}
              onChange={(value) => { setGroupByChar(value); setBatchCreated(false); }}
              label="캐릭터별 서브폴더로 묶기"
            />
            <div className="rounded-lg border line-color bg-[var(--c-surface-2)] p-2.5 space-y-1.5">
              {!batch.length && <span className="text-muted">캐릭터 프리셋이나 씬 템플릿을 선택하세요.</span>}
              {batch.map(({ name, subfolder }) => (
                <div key={name} className="flex items-center gap-1.5 text-default">
                  <FaFolderOpen size={11} className="text-link flex-none" aria-hidden="true" />
                  <span className="break-all">{subfolder && subfolder + ' / '}{name}</span>
                </div>
              ))}
            </div>
            {batchCreated && <div className="text-link">예제 프로젝트 {batch.length}개를 만들었습니다.</div>}
          </div>
          <div className="px-4 py-2 border-t line-color bg-[var(--c-surface-2)] flex justify-end gap-2">
            <button
              type="button"
              className={DIALOG_PRIMARY_BTN}
              disabled={!batch.length}
              onClick={() => setBatchCreated(true)}
            >
              {batch.length}개 생성
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

/** 3.2 씬 캐릭터 역할(기본만·혼합·씬 전용) · 위치 지정 오버레이 · 조각 캐릭터 프롬프트 1:1 체험 */
function AdvSceneRolesDemo() {
  const [tab, setTab] = useState<'roles' | 'position' | 'piece'>('roles');
  const [mode, setMode] = useState<'base' | 'mix' | 'scene'>('mix');
  const [baseOrder, setBaseOrder] = useState([
    { id: 'c1', label: '레밀리아', prompt: '1girl, remilia scarlet, red eyes, white dress' },
    { id: 'c2', label: '플랑드르', prompt: '1girl, flandre scarlet, blonde hair, crystal wings' },
  ]);
  const sceneRoles = [
    { role: '1번 역할', prompt: 'drinking tea, smile, sitting' },
    { role: '2번 역할', prompt: 'waving, standing, energetic' },
  ];

  // 위치 지정 오버레이 상태
  const [selectedChar, setSelectedChar] = useState<1 | 2>(1);
  const [guide, setGuide] = useState<PositionGuide>('thirds');
  const [useCoords, setUseCoords] = useState(true);
  const [positions, setPositions] = useState<Record<1 | 2, { x: number; y: number }>>({
    1: { x: 0.32, y: 0.48 },
    2: { x: 0.7, y: 0.52 },
  });
  const draggingCharRef = useRef<1 | 2 | null>(null);

  const updateCharPosition = (charNo: 1 | 2, el: HTMLElement, clientX: number, clientY: number) => {
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const x = Math.max(0.05, Math.min(0.95, (clientX - rect.left) / rect.width));
    const y = Math.max(0.05, Math.min(0.95, (clientY - rect.top) / rect.height));
    setPositions((prev) => ({ ...prev, [charNo]: { x, y } }));
  };

  const handleCanvasPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.preventDefault();
    const el = e.currentTarget;
    const rect = el.getBoundingClientRect();
    const px = rect.width > 0 ? (e.clientX - rect.left) / rect.width : 0.5;
    const py = rect.height > 0 ? (e.clientY - rect.top) / rect.height : 0.5;
    // 마커 근처를 잡았으면 그 마커를 바로 선택해 끌기 시작, 빈 곳이면 현재 선택 캐릭터 이동
    let target: 1 | 2 = selectedChar;
    let bestDist = 0.14;
    for (const n of [1, 2] as const) {
      const dx = positions[n].x - px;
      const dy = (positions[n].y - py) * (rect.height / Math.max(1, rect.width));
      const d = Math.hypot(dx, dy);
      if (d < bestDist) {
        bestDist = d;
        target = n;
      }
    }
    draggingCharRef.current = target;
    setSelectedChar(target);
    try {
      el.setPointerCapture(e.pointerId);
    } catch {
      /* 일부 환경에서 pointer capture 미지원 시 무시 */
    }
    updateCharPosition(target, el, e.clientX, e.clientY);
  };

  const handleCanvasPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const target = draggingCharRef.current;
    if (!target) return;
    e.preventDefault();
    updateCharPosition(target, e.currentTarget, e.clientX, e.clientY);
  };

  const handleCanvasPointerUp = (e: PointerEvent<HTMLDivElement>) => {
    if (!draggingCharRef.current) return;
    draggingCharRef.current = null;
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      /* 이미 해제된 포인터 */
    }
  };

  // 조각 캐릭터 프롬프트 상태
  const [slotIdx, setSlotIdx] = useState<0 | 1>(0);
  const [targetCharNo, setTargetCharNo] = useState<1 | 2 | 3>(1);
  const pieceSlots = [
    { label: '조각 1 · 미소', sceneText: 'sunlit garden, soft light', charAddition: 'warm smile, holding teacup' },
    { label: '조각 2 · 놀람', sceneText: 'windy terrace, petals', charAddition: 'surprised, wide eyes' },
  ];

  const swapBase = () => setBaseOrder(([a, b]) => [b, a]);

  const modeDesc =
    mode === 'base'
      ? '메인 패널의 기본 캐릭터 프롬프트만 사용합니다.'
      : mode === 'mix'
        ? '같은 번호의 기본 캐릭터에 씬 역할의 동작·네거티브·좌표를 자동으로 합칩니다.'
        : '메인 직접입력 캐릭터를 씬 전용 캐릭터로 대체합니다. 적용된 캐릭터 프리셋은 유지됩니다.';

  const resolvedCharacters =
    mode === 'base'
      ? baseOrder.map((b, i) => ({ no: i + 1, source: '기본', text: b.prompt }))
      : mode === 'mix'
        ? baseOrder.map((b, i) => ({
            no: i + 1,
            source: `기본(${b.label}) + ${sceneRoles[i].role}`,
            text: `${b.prompt}, ${sceneRoles[i].prompt}`,
          }))
        : sceneRoles.map((r, i) => ({
            no: i + 1,
            source: '씬 전용',
            text: r.prompt,
          }));

  const guideLines = POSITION_GUIDE_LINES[guide];
  const activeSlot = pieceSlots[slotIdx];
  const pieceTargetMissing = targetCharNo > baseOrder.length;

  return (
    <div className="space-y-3 text-xs text-default">
      <div className="seg-group inline-flex flex-wrap">
        <button type="button" className={`seg-item text-xs px-3 py-1${tab === 'roles' ? ' seg-on' : ''}`} onClick={() => setTab('roles')}>
          역할 모드 (기본만·혼합·씬 전용)
        </button>
        <button type="button" className={`seg-item text-xs px-3 py-1${tab === 'position' ? ' seg-on' : ''}`} onClick={() => setTab('position')}>
          위치 지정 오버레이
        </button>
        <button type="button" className={`seg-item text-xs px-3 py-1${tab === 'piece' ? ' seg-on' : ''}`} onClick={() => setTab('piece')}>
          조각 캐릭터 프롬프트
        </button>
      </div>

      {tab === 'roles' && (
        <div className="rounded-xl border line-color bg-[var(--c-surface)] p-3 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="seg-group inline-flex">
              {([['base', '기본만'], ['mix', '혼합'], ['scene', '씬 전용']] as const).map(([v, label]) => (
                <button
                  key={v}
                  type="button"
                  aria-pressed={mode === v}
                  className={`seg-item text-xs px-3 py-1${mode === v ? ' seg-on' : ''}`}
                  onClick={() => setMode(v)}
                >
                  {label}
                </button>
              ))}
            </div>
            <span className="text-[11px] text-sub">{modeDesc}</span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div className="rounded-lg border line-color bg-[var(--c-surface-2)] p-2.5 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-default inline-flex items-center gap-1.5">
                  <FaLock size={10} className="text-muted" aria-hidden="true" />
                  기본 캐릭터 순서 (읽기 전용 · 순서 변경)
                </span>
                <button type="button" className="btn-neutral border line-color rounded px-2 py-0.5 text-[11px] inline-flex items-center gap-1" onClick={swapBase}>
                  <FaArrowUp size={9} aria-hidden="true" />
                  <FaArrowDown size={9} aria-hidden="true" />
                  <span>1·2번 바꾸기</span>
                </button>
              </div>
              {baseOrder.map((c, idx) => (
                <div key={c.id} className="flex items-center gap-2 rounded border line-color bg-[var(--c-surface)] px-2 py-1.5">
                  <span className="w-5 h-5 rounded-full bg-[var(--c-sky-bg)] text-white text-[11px] font-bold grid place-items-center flex-none">
                    {idx + 1}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="font-semibold text-default">{c.label}</div>
                    <div className="text-[11px] text-muted truncate">{c.prompt}</div>
                  </div>
                </div>
              ))}
            </div>

            <div className="rounded-lg border line-color bg-[var(--c-surface-2)] p-2.5 space-y-2">
              <div className="font-semibold text-default">최종 생성에 전달되는 캐릭터 프롬프트</div>
              {resolvedCharacters.map((item) => (
                <div key={item.no} className="rounded border line-color bg-[var(--c-surface)] p-2 space-y-0.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-link">캐릭터 {item.no}</span>
                    <span className="text-[10.5px] text-muted">{item.source}</span>
                  </div>
                  <div className="font-mono text-[11px] text-sub [overflow-wrap:anywhere]">{item.text}</div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {tab === 'position' && (
        <div className="rounded-xl border line-color bg-[var(--c-surface)] p-3 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {([1, 2] as const).map((n) => (
                <button
                  key={n}
                  type="button"
                  className={`round-button h-7 text-xs ${selectedChar === n ? 'back-sky' : 'back-gray'}`}
                  onClick={() => setSelectedChar(n)}
                >
                  {n}번 {n === 1 ? '레밀리아' : '플랑드르'} ({positions[n].x.toFixed(2)}, {positions[n].y.toFixed(2)})
                </button>
              ))}
            </div>
            <div className="seg-group inline-flex">
              {POSITION_GUIDES.map((g) => (
                <button
                  key={g.key}
                  type="button"
                  className={`seg-item text-[11px] px-2 py-0.5${guide === g.key ? ' seg-on' : ''}`}
                  onClick={() => setGuide(g.key)}
                >
                  {g.label}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-[200px_1fr] gap-3 items-start">
            <div
              role="button"
              tabIndex={0}
              aria-label="캐릭터 위치 배치 캔버스"
              className="relative aspect-[3/4] w-full max-w-[200px] mx-auto rounded-lg overflow-hidden border line-color bg-[var(--c-surface-2)] cursor-crosshair select-none touch-none"
              onPointerDown={handleCanvasPointerDown}
              onPointerMove={handleCanvasPointerMove}
              onPointerUp={handleCanvasPointerUp}
              onPointerCancel={handleCanvasPointerUp}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  setPositions((prev) => ({ ...prev, [selectedChar]: { x: 0.5, y: 0.5 } }));
                }
              }}
            >
              <img src={sceneSample} alt="위치 지정 배경 예제" draggable={false} className="w-full h-full object-cover object-top opacity-85" />
              {guideLines.map((p) => (
                <div key={`v-${p}`} className="pointer-events-none absolute inset-y-0 w-px bg-white/50" style={{ left: `${p * 100}%` }} />
              ))}
              {guideLines.map((p) => (
                <div key={`h-${p}`} className="pointer-events-none absolute inset-x-0 h-px bg-white/50" style={{ top: `${p * 100}%` }} />
              ))}
              {([1, 2] as const).map((n) => (
                <div
                  key={n}
                  className={`pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 w-7 h-7 rounded-full grid place-items-center text-xs font-bold text-white shadow-md border-2 ${
                    n === 1 ? 'bg-sky-500' : 'bg-orange-500'
                  } ${selectedChar === n ? 'border-white scale-110' : 'border-white/60 opacity-85'}`}
                  style={{ left: `${positions[n].x * 100}%`, top: `${positions[n].y * 100}%` }}
                >
                  {n}
                </div>
              ))}
            </div>
            <div className="space-y-2.5">
              <p className="text-sub">번호 마커를 끌거나 캔버스 안을 누른 채 움직이면 <strong>{selectedChar}번 캐릭터</strong> 위치가 실시간으로 따라 이동합니다.</p>
              <SettingCheckRow
                id="guide-char-use-coords"
                checked={useCoords}
                onChange={setUseCoords}
                label="메인 패널 「캐릭터 위치 지정 모드」 켜짐"
              />
              {!useCoords && (
                <div className="rounded-lg border border-amber-500/50 bg-amber-500/10 p-2 text-[11px] text-default inline-flex items-start gap-1.5">
                  <FaExclamationTriangle className="text-amber-500 mt-0.5 flex-none" aria-hidden="true" />
                  <span>메인 패널의 「캐릭터 위치 지정 모드」가 꺼져 있어 좌표는 전송되지 않습니다.</span>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {tab === 'piece' && (
        <div className="rounded-xl border line-color bg-[var(--c-surface)] p-3 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="seg-group inline-flex">
              {pieceSlots.map((slot, i) => (
                <button
                  key={slot.label}
                  type="button"
                  className={`seg-item text-xs px-2.5 py-1${slotIdx === i ? ' seg-on' : ''}`}
                  onClick={() => setSlotIdx(i as 0 | 1)}
                >
                  {slot.label}
                </button>
              ))}
            </div>
            <div className="inline-flex items-center gap-1.5">
              <span className="text-muted">대상 캐릭터 번호:</span>
              {([1, 2, 3] as const).map((n) => (
                <button
                  key={n}
                  type="button"
                  className={`round-button h-7 px-2 text-xs ${targetCharNo === n ? 'back-sky' : 'back-gray'}`}
                  onClick={() => setTargetCharNo(n)}
                >
                  {n}번
                </button>
              ))}
            </div>
          </div>

          <div className="rounded-lg border line-color bg-[var(--c-surface-2)] p-2.5 space-y-2">
            <div>
              <span className="text-muted">장면 중간 프롬프트: </span>
              <span className="font-mono text-default">{activeSlot.sceneText}</span>
            </div>
            <div>
              <span className="text-muted">조각 캐릭터 추가 ({targetCharNo}번 뒤에 덧붙임): </span>
              <span className="font-mono text-link">{activeSlot.charAddition}</span>
            </div>
            {pieceTargetMissing ? (
              <div className="rounded border border-amber-500/50 bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-default inline-flex items-center gap-1.5">
                <FaExclamationTriangle className="text-amber-500 flex-none" aria-hidden="true" />
                <span>현재 활성 캐릭터는 2명뿐이어서 3번 대상 조각 프롬프트는 생성에 반영되지 않습니다.</span>
              </div>
            ) : (
              <div className="rounded border line-color bg-[var(--c-surface)] px-2.5 py-1.5 font-mono text-[11px] text-sub">
                {targetCharNo}번 결과: {baseOrder[targetCharNo - 1].prompt}, <strong className="text-link">{activeSlot.charAddition}</strong>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

/** 3.5 변형 씬 심화: Focused Inpaint · 조합 변형(공유/고정) · 미러 캔버스 1:1 체험 */
function AdvVariantDeepDemo() {
  const [tab, setTab] = useState<'focused' | 'combo' | 'mirror'>('focused');
  const [focusPreset, setFocusPreset] = useState<'face' | 'hand' | 'none'>('face');
  const [contextPct, setContextPct] = useState(14);

  // 조합 변형(공유 vs 고정)
  const [comboMode, setComboMode] = useState<'shared' | 'snapshot'>('shared');
  const [useGlobalUc, setUseGlobalUc] = useState(true);
  const [mainStyleTag, setMainStyleTag] = useState('watercolor style');
  const snapshotStyleTag = 'watercolor style';

  // 미러 캔버스
  const [mirrorMode, setMirrorMode] = useState<'blank' | 'duplicate'>('blank');

  const rect =
    focusPreset === 'face'
      ? { left: 22, top: 8, width: 56, height: 42 }
      : focusPreset === 'hand'
        ? { left: 18, top: 44, width: 64, height: 34 }
        : null;

  return (
    <div className="space-y-3 text-xs text-default">
      <div className="seg-group inline-flex flex-wrap">
        <button type="button" className={`seg-item text-xs px-3 py-1${tab === 'focused' ? ' seg-on' : ''}`} onClick={() => setTab('focused')}>
          {FOCUS_EDITOR_TEXT.toolLabel}
        </button>
        <button type="button" className={`seg-item text-xs px-3 py-1${tab === 'combo' ? ' seg-on' : ''}`} onClick={() => setTab('combo')}>
          조합 변형 (공유·고정)
        </button>
        <button type="button" className={`seg-item text-xs px-3 py-1${tab === 'mirror' ? ' seg-on' : ''}`} onClick={() => setTab('mirror')}>
          미러 캔버스
        </button>
      </div>

      {tab === 'focused' && (
        <div className="rounded-xl border line-color bg-[var(--c-surface)] p-3 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <button type="button" className={`round-button h-7 text-xs ${focusPreset === 'face' ? 'back-sky' : 'back-gray'}`} onClick={() => setFocusPreset('face')}>
                얼굴 집중 영역
              </button>
              <button type="button" className={`round-button h-7 text-xs ${focusPreset === 'hand' ? 'back-sky' : 'back-gray'}`} onClick={() => setFocusPreset('hand')}>
                손·상체 영역
              </button>
              <button type="button" className={`round-button h-7 text-xs ${focusPreset === 'none' ? 'back-red' : 'back-gray'}`} onClick={() => setFocusPreset('none')}>
                {FOCUS_EDITOR_TEXT.off}
              </button>
            </div>
            <label className="inline-flex items-center gap-2 text-xs text-sub">
              <span>{FOCUS_EDITOR_TEXT.contextLabel} {contextPct}%</span>
              <input
                type="range"
                min={0}
                max={25}
                value={contextPct}
                disabled={!rect}
                onChange={(e) => setContextPct(Number(e.target.value))}
              />
            </label>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-[200px_1fr] gap-3 items-start">
            <div className="relative aspect-[3/4] w-full max-w-[200px] mx-auto rounded-lg overflow-hidden border line-color bg-black">
              <img src={sceneSample} alt="Focused 영역 미리보기" draggable={false} className="w-full h-full object-cover object-top" />
              {rect && (
                <>
                  {/* 사각형 밖 어둡게 */}
                  <div className="pointer-events-none absolute inset-x-0 top-0 bg-black/45" style={{ height: `${rect.top}%` }} />
                  <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-black/45" style={{ top: `${rect.top + rect.height}%` }} />
                  <div className="pointer-events-none absolute left-0 bg-black/45" style={{ top: `${rect.top}%`, height: `${rect.height}%`, width: `${rect.left}%` }} />
                  <div className="pointer-events-none absolute right-0 bg-black/45" style={{ top: `${rect.top}%`, height: `${rect.height}%`, left: `${rect.left + rect.width}%` }} />
                  {/* Focused 사각형 + 빨간 맥락 띠 */}
                  <div
                    className="pointer-events-none absolute border-2 border-white bg-red-500/30"
                    style={{ left: `${rect.left}%`, top: `${rect.top}%`, width: `${rect.width}%`, height: `${rect.height}%` }}
                  >
                    <div
                      className="absolute border border-dashed border-white/90 bg-transparent"
                      style={{
                        inset: `${contextPct}%`,
                        boxShadow: 'inset 0 0 0 999px rgba(0,0,0,0)',
                        backgroundColor: 'rgba(255,255,255,0.06)',
                      }}
                    />
                  </div>
                </>
              )}
            </div>
            <div className="space-y-2">
              <div className="font-semibold text-default">
                {rect ? '요청 1024×1024 (Focused · 확대 재렌더)' : '일반 전체 인페인트 (Focused 꺼짐)'}
              </div>
              <p className="text-sub leading-5">{FOCUS_EDITOR_TEXT.maskRule}</p>
              <div className="rounded border line-color bg-[var(--c-surface-2)] p-2 text-[11px] text-muted">
                흰 실선 안을 확대해 고해상도로 다시 그린 뒤 원본 위치에 합성합니다. 빨간 띠는 주변 화풍과 색감을 맞추는 맥락 전용 구역입니다.
              </div>
            </div>
          </div>
        </div>
      )}

      {tab === 'combo' && (
        <div className="rounded-xl border line-color bg-[var(--c-surface)] p-3 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b line-color">
            <div className="seg-group inline-flex">
              <button type="button" className={`seg-item text-xs px-2.5 py-1${comboMode === 'shared' ? ' seg-on' : ''}`} onClick={() => setComboMode('shared')}>
                사전 세팅과 실시간 공유
              </button>
              <button type="button" className={`seg-item text-xs px-2.5 py-1${comboMode === 'snapshot' ? ' seg-on' : ''}`} onClick={() => setComboMode('snapshot')}>
                복사 시점 설정 고정
              </button>
            </div>
            <button
              type="button"
              className="round-button back-gray h-7 text-xs"
              onClick={() => setMainStyleTag((t) => (t === 'watercolor style' ? 'anime cel shading' : 'watercolor style'))}
            >
              메인 그림체 바꿔 보기
            </button>
          </div>

          <div className="rounded-lg border line-color bg-[var(--c-surface-2)] p-2.5 space-y-2">
            <div className="text-[11px] font-semibold text-link">
              {comboMode === 'shared' ? COMBO_EDITOR_TEXT.modeShared : COMBO_EDITOR_TEXT.modeSnapshot}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <div className="rounded border line-color bg-[var(--c-surface)] p-2">
                <div className="text-[11px] text-muted mb-0.5">
                  {comboMode === 'shared' ? COMBO_EDITOR_TEXT.sharedFront : COMBO_EDITOR_TEXT.snapshotFront}
                </div>
                <div className="font-mono text-default">
                  1girl, {comboMode === 'shared' ? mainStyleTag : snapshotStyleTag}
                </div>
              </div>
              <div className="rounded border line-color bg-[var(--c-surface)] p-2">
                <div className="flex items-center justify-between gap-2 mb-0.5">
                  <span className="text-[11px] text-muted">{COMBO_EDITOR_TEXT.globalUcSlot}</span>
                  <button
                    type="button"
                    className={`round-button h-6 px-2 text-[10.5px] ${useGlobalUc ? 'back-sky' : 'back-gray'}`}
                    onClick={() => setUseGlobalUc((v) => !v)}
                  >
                    {useGlobalUc ? COMBO_EDITOR_TEXT.useGlobalUc : COMBO_EDITOR_TEXT.globalUcExcluded}
                  </button>
                </div>
                <div className="font-mono text-[11px] text-sub">
                  {useGlobalUc ? 'lowres, bad anatomy (생성 포함)' : '(전역 네거티브 제외됨)'}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {tab === 'mirror' && (
        <div className="rounded-xl border line-color bg-[var(--c-surface)] p-3 space-y-3">
          <div className="seg-group inline-flex flex-wrap">
            <button type="button" className={`seg-item text-xs px-3 py-1${mirrorMode === 'blank' ? ' seg-on' : ''}`} onClick={() => setMirrorMode('blank')}>
              빈 캔버스 (우측 빈 영역에 새로 생성)
            </button>
            <button type="button" className={`seg-item text-xs px-3 py-1${mirrorMode === 'duplicate' ? ' seg-on' : ''}`} onClick={() => setMirrorMode('duplicate')}>
              이미지 복제 (우측에 원본 복제 후 변형)
            </button>
          </div>
          <div className="grid grid-cols-2 gap-1 max-w-[320px] mx-auto rounded-lg overflow-hidden border line-color bg-[var(--c-surface-2)] p-1.5">
            <div className="relative aspect-[3/4] rounded overflow-hidden border line-color">
              <img src={sceneSample} alt="미러 왼쪽 기준 원본" draggable={false} className="w-full h-full object-cover object-top" />
              <span className="absolute bottom-1 left-1 rounded bg-black/70 px-1.5 py-0.5 text-[10px] text-white">좌측 · 기준 원본</span>
            </div>
            <div className="relative aspect-[3/4] rounded overflow-hidden border border-dashed border-[var(--c-link)] bg-[var(--c-surface)] grid place-items-center">
              {mirrorMode === 'duplicate' ? (
                <img src={sceneSample} alt="미러 오른쪽 복제 영역" draggable={false} className="w-full h-full object-cover object-top opacity-75" />
              ) : (
                <span className="text-[11px] text-muted px-2 text-center">빈 캔버스<br />(새 포즈 생성)</span>
              )}
              <span className="absolute bottom-1 left-1 rounded bg-[var(--c-sky-bg)] px-1.5 py-0.5 text-[10px] text-white">
                우측 · 생성 결과 (자동 크롭)
              </span>
            </div>
          </div>
          <p className="text-[11px] text-muted text-center">
            생성이 끝나면 오른쪽 절반만 자동으로 잘라 저장합니다. 미러 씬은 항상 현재 사전 세팅과 조합 에디터를 실시간 공유합니다.
          </p>
        </div>
      )}
    </div>
  );
}

/** 3.8 외부 MCP 연결 · 앱 안 대화 · 다계정과 부스트 모드 1:1 체험 */
function AdvMcpChatBoostDemo() {
  const [tab, setTab] = useState<'mcp' | 'boost'>('mcp');
  const [mcpOn, setMcpOn] = useState(true);
  const [projectScope, setProjectScope] = useState<'project' | 'folder' | 'all'>('project');
  const [copiedClient, setCopiedClient] = useState('');

  // 부스트 모드 · 자동 순회 상호 배타 체험
  const [rotationOn, setRotationOn] = useState(false);
  const [boostOn, setBoostOn] = useState(true);
  const [boostMode, setBoostMode] = useState<'replicate' | 'split'>('split');
  const [boostScope, setBoostScope] = useState<BoostAccountScope>('free');

  const accounts = 3;
  const requested = 30;
  const totalImages = boostMode === 'replicate' ? requested * accounts : requested;
  const perAccount = boostMode === 'replicate' ? requested : Math.ceil(requested / accounts);

  return (
    <div className="space-y-3 text-xs text-default">
      <div className="seg-group inline-flex flex-wrap">
        <button type="button" className={`seg-item text-xs px-3 py-1${tab === 'mcp' ? ' seg-on' : ''}`} onClick={() => setTab('mcp')}>
          MCP 연결 · 프로젝트 열람 범위
        </button>
        <button type="button" className={`seg-item text-xs px-3 py-1${tab === 'boost' ? ' seg-on' : ''}`} onClick={() => setTab('boost')}>
          다계정 자동 순회 · 부스트 모드
        </button>
      </div>

      {tab === 'mcp' ? (
        <div className="rounded-xl border line-color bg-[var(--c-surface)] p-3 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b line-color">
            <SettingCheckRow
              id="guide-mcp-on"
              checked={mcpOn}
              onChange={setMcpOn}
              label="MCP 연결 켜기 (PC 전용 · 로컬 접속)"
            />
            <span className={`px-2 py-0.5 rounded-full text-[11px] font-semibold ${mcpOn ? 'bg-[var(--c-selected-bg)] text-link' : 'bg-[var(--c-zone)] text-muted'}`}>
              {mcpOn ? '켜짐 (연결을 기다리는 중)' : '꺼짐'}
            </span>
          </div>

          <div className={`grid grid-cols-1 sm:grid-cols-3 gap-2 ${mcpOn ? '' : 'opacity-50 pointer-events-none'}`}>
            {[
              { id: 'desktop', title: 'Claude 데스크톱', btn: 'Claude 데스크톱에 연결', cls: 'back-sky', desc: '확장 파일을 만들어 한 번에 설치합니다.' },
              { id: 'code', title: 'Claude Code', btn: '연결 명령 복사', cls: 'back-gray', desc: '터미널 명령으로 로컬 MCP를 등록합니다.' },
              { id: 'other', title: 'Codex · 기타 도구', btn: '설정 스니펫 복사', cls: 'back-gray', desc: 'config.toml 또는 mcpServers JSON을 복사합니다.' },
            ].map((item) => (
              <div key={item.id} className="rounded-lg border line-color bg-[var(--c-surface-2)] p-2.5 flex flex-col justify-between gap-2">
                <div>
                  <div className="font-semibold text-default">{item.title}</div>
                  <p className="text-[11px] text-muted mt-0.5">{item.desc}</p>
                </div>
                <button
                  type="button"
                  className={`round-button ${item.cls} h-7 text-[11px] justify-center`}
                  onClick={() => setCopiedClient(item.title)}
                >
                  {copiedClient === item.title ? <><FaCheck size={10} /> 준비됨(모의)</> : item.btn}
                </button>
              </div>
            ))}
          </div>

          <div className="rounded-lg border line-color bg-[var(--c-surface-2)] p-2.5 space-y-1.5">
            <div className="font-semibold text-default">프로젝트 열람 범위 (MCP · 앱 안 대화 공통)</div>
            <div className="seg-group inline-flex">
              {([['project', '현재 프로젝트만'], ['folder', '같은 폴더'], ['all', '전체 프로젝트']] as const).map(([v, label]) => (
                <button
                  key={v}
                  type="button"
                  className={`seg-item text-[11px] px-2.5 py-1${projectScope === v ? ' seg-on' : ''}`}
                  onClick={() => setProjectScope(v)}
                >
                  {label}
                </button>
              ))}
            </div>
            <div className="text-[11px] text-sub">
              {projectScope === 'project'
                ? '가장 안전한 기본값입니다. 지금 열려 있는 프로젝트 1개만 읽고 편집할 수 있습니다.'
                : projectScope === 'folder'
                  ? '현재 프로젝트가 속한 폴더 안의 프로젝트들만 조회·작업할 수 있습니다.'
                  : '모든 폴더의 프로젝트를 조회하고 전환할 수 있습니다.'}
            </div>
          </div>
        </div>
      ) : (
        <div className="rounded-xl border line-color bg-[var(--c-surface)] p-3 space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div className="rounded-lg border line-color bg-[var(--c-surface-2)] p-2.5 space-y-1.5">
              <SettingCheckRow
                id="guide-rot-on"
                checked={rotationOn}
                disabled={boostOn}
                onChange={(v) => setRotationOn(v)}
                label="다중 토큰 자동 순회"
              />
              <p className="text-[11px] text-muted">
                {boostOn ? BOOST_TEXT.rotationLocked : '한 계정의 무료 할당량이 줄어들면 저장된 다음 계정으로 자동 전환합니다.'}
              </p>
            </div>
            <div className="rounded-lg border line-color bg-[var(--c-surface-2)] p-2.5 space-y-1.5">
              <SettingCheckRow
                id="guide-boost-on"
                checked={boostOn}
                disabled={rotationOn}
                onChange={(v) => setBoostOn(v)}
                label={BOOST_TEXT.settingsToggle}
              />
              <p className="text-[11px] text-muted">
                {rotationOn ? BOOST_TEXT.boostLockedByRotation : BOOST_TEXT.settingsDescription}
              </p>
            </div>
          </div>

          <div className={`grid grid-cols-1 md:grid-cols-2 gap-3 ${boostOn ? '' : 'opacity-50 pointer-events-none'}`}>
            <div className="rounded-lg border line-color bg-[var(--c-surface-2)] p-2.5 space-y-1.5">
              <div className="font-semibold text-default">{BOOST_TEXT.modeHeading}</div>
              {(['replicate', 'split'] as const).map((m) => (
                <label key={m} className="flex items-start gap-2 cursor-pointer">
                  <input type="radio" name="guideBoostMode" className="mt-0.5" checked={boostMode === m} onChange={() => setBoostMode(m)} />
                  <span>
                    <span className="block font-medium text-default">{BOOST_TEXT.modeLabel[m]}</span>
                    <span className="block text-[11px] text-muted">{BOOST_TEXT.modeHint[m]}</span>
                  </span>
                </label>
              ))}
            </div>
            <div className="rounded-lg border line-color bg-[var(--c-surface-2)] p-2.5 space-y-1.5">
              <div className="font-semibold text-default">{BOOST_TEXT.scopeHeading}</div>
              {BOOST_ACCOUNT_SCOPES.map((sc) => (
                <label key={sc} className="flex items-start gap-2 cursor-pointer">
                  <input type="radio" name="guideBoostScope" className="mt-0.5" checked={boostScope === sc} onChange={() => setBoostScope(sc)} />
                  <span>
                    <span className="block font-medium text-default">{BOOST_SCOPE_LABEL[sc]}</span>
                    <span className="block text-[11px] text-muted">{BOOST_TEXT.scopeHint[sc]}</span>
                  </span>
                </label>
              ))}
            </div>
          </div>

          <div className="rounded-lg border line-color bg-[var(--c-zone)]/50 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-[11.5px]">
            <span>
              모의 계산 ({accounts}계정 · {requested}장 예약 · {BOOST_SCOPE_LABEL[boostScope]})
            </span>
            <strong className="text-link">
              총 {totalImages}장 생성 (계정당 약 {perAccount}장)
            </strong>
          </div>
        </div>
      )}
    </div>
  );
}

/** 4.7 화면·모델·드라이브·저장 고급 설정 1:1 체험 */
function RefAdvancedSettingsDemo() {
  const [tab, setTab] = useState<'model' | 'layout' | 'storage'>('model');
  const [model, setModel] = useState<'4.5' | '5' | '5M'>('5');
  const [transparentBg, setTransparentBg] = useState(false);
  const [defaultRes, setDefaultRes] = useState('832×1216');

  // 레이아웃 4종 + 모바일 V2 미리보기
  const [layoutId, setLayoutId] = useState('modern');
  const activeLayout = layoutTemplates.find((t) => t.id === layoutId) ?? layoutTemplates[0];

  // 저장·WebP·드라이브 상태
  const [autoWebp, setAutoWebp] = useState(true);
  const [webpQuality, setWebpQuality] = useState(80);
  const [writeGuard, setWriteGuard] = useState(true);

  const version = { '4.5': ModelVersion.V4_5, '5': ModelVersion.V5, '5M': ModelVersion.V5Medium }[model];
  const { capabilities, fixedSettings } = getNaiModelSpec(version);
  const features = [
    capabilities.supportsVibeTransfer && '바이브',
    capabilities.supportsCharacterReference && '캐릭터 레퍼런스',
    capabilities.supportsTransparentBackground && '투명 배경',
  ].filter(Boolean).join(' · ');

  return (
    <div className="space-y-3 text-xs text-default">
      <div className="seg-group inline-flex flex-wrap">
        <button type="button" className={`seg-item text-xs px-3 py-1${tab === 'model' ? ' seg-on' : ''}`} onClick={() => setTab('model')}>
          모델 전환 · 기본 생성값
        </button>
        <button type="button" className={`seg-item text-xs px-3 py-1${tab === 'layout' ? ' seg-on' : ''}`} onClick={() => setTab('layout')}>
          레이아웃 구조 비교
        </button>
        <button type="button" className={`seg-item text-xs px-3 py-1${tab === 'storage' ? ' seg-on' : ''}`} onClick={() => setTab('storage')}>
          WebP · 저장 보호
        </button>
      </div>

      {tab === 'model' && (
        <div className="rounded-xl border line-color bg-[var(--c-surface)] p-3 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b line-color">
            <span className="font-semibold text-default">상단 모델 전환기</span>
            <div className="seg-group inline-flex">
              {(['4.5', '5', '5M'] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  aria-pressed={model === m}
                  className={`seg-item text-xs px-3 py-1 font-semibold${model === m ? ' seg-on' : ''}`}
                  onClick={() => setModel(m)}
                >
                  {m}
                </button>
              ))}
            </div>
          </div>

          <div className="rounded-lg border line-color bg-[var(--c-surface-2)] p-2.5 space-y-1.5">
            <div className="font-semibold text-link">NovelAI Diffusion V{model === '5M' ? '5 Medium' : model}</div>
            <div className="text-default">지원 기능 · {features}</div>
            {fixedSettings && (
              <p className="text-sub">스텝은 {fixedSettings.steps}로 고정됩니다. 전역 네거티브와 캐릭터 레퍼런스는 전송하지 않습니다.</p>
            )}
            {model === '4.5' ? (
              <p className="text-sub">바이브와 캐릭터 레퍼런스는 함께 사용할 수 없습니다.</p>
            ) : (
              <p className="text-sub">
                V5 계열의 Opus 무료 할당량은 {NAI_FREE_PIXEL_LIMIT.toLocaleString('ko-KR')}픽셀 이하, {NAI_FREE_STEP_LIMIT}스텝 이하,
                캐릭터 레퍼런스 미사용 조건을 모두 충족해야 적용됩니다. 생성 전에 남은 할당량도 확인하세요.
              </p>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 items-center">
            <SettingCheckRow
              id="guide-adv-transparent"
              checked={capabilities.supportsTransparentBackground && transparentBg}
              disabled={!capabilities.supportsTransparentBackground}
              onChange={setTransparentBg}
              label="투명 배경 (V5 계열)"
            />
            <label className="flex flex-wrap items-center justify-between gap-2 rounded border line-color bg-[var(--c-surface-2)] px-2.5 py-1.5">
              <span className="text-muted">새 씬 기본 해상도</span>
              <select
                className="app-select text-xs py-0.5 px-2"
                value={defaultRes}
                onChange={(e) => setDefaultRes(e.target.value)}
              >
                <option value="832×1216">세로 832×1216</option>
                <option value="1216×832">가로 1216×832</option>
                <option value="1024×1024">정사각 1024×1024</option>
              </select>
            </label>
          </div>
        </div>
      )}

      {tab === 'layout' && (
        <div className="rounded-xl border line-color bg-[var(--c-surface)] p-3 space-y-3">
          <div className="flex flex-wrap gap-1.5">
            {layoutTemplates.map((tpl) => (
              <button
                key={tpl.id}
                type="button"
                className={`round-button h-7 text-xs ${layoutId === tpl.id ? 'back-sky' : 'back-gray'}`}
                onClick={() => setLayoutId(tpl.id)}
              >
                {tpl.name}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-[190px_1fr] gap-3 items-center">
            <div className="rounded-lg border line-color bg-[var(--c-surface-2)] p-2 h-32 flex flex-col gap-1.5">
              <div className="h-3 rounded bg-[var(--c-zone)] border line-color flex items-center px-1.5 text-[9px] text-muted">
                상단 바 · 탭
              </div>
              <div className="flex-1 flex gap-1 min-h-0">
                {(activeLayout.projectSidebar || activeLayout.projectStrip) && (
                  <div className={`${activeLayout.projectStrip ? 'w-3' : 'w-8'} rounded bg-[var(--c-selected-bg)] border border-[var(--c-link)]/50 flex-none grid place-items-center text-[9px] text-link`}>
                    P
                  </div>
                )}
                <div className="w-10 rounded bg-[var(--c-surface)] border line-color flex-none grid place-items-center text-[9px] text-muted">
                  패널
                </div>
                <div className="flex-1 rounded bg-[var(--c-surface)] border line-color relative grid place-items-center text-[9px] text-sub">
                  씬 목록
                  {activeLayout.genControl === 'floating' && (
                    <span className="absolute bottom-1 right-1 rounded-full bg-[var(--c-sky-bg)] px-1.5 py-0.5 text-[8px] text-white">
                      플로팅 실행
                    </span>
                  )}
                </div>
              </div>
              {activeLayout.bottomBar === 'bottom' && (
                <div className="h-4 rounded bg-[var(--c-selected-bg)] border border-[var(--c-link)]/40 flex items-center justify-between px-1.5 text-[9px] text-link">
                  <span>{activeLayout.mobileV2 ? '하단 V2 실행 바' : '하단 프로젝트 · 실행 바'}</span>
                </div>
              )}
            </div>
            <div className="space-y-1.5">
              <div className="font-semibold text-default">{activeLayout.name}</div>
              <p className="text-sub leading-5">{activeLayout.description}</p>
              <div className="text-[11px] text-muted">
                지원 환경: {activeLayout.desktopAllowed && activeLayout.mobileAllowed ? 'PC · 모바일 공통' : activeLayout.desktopAllowed ? 'PC 전용' : '모바일 전용'}
              </div>
            </div>
          </div>
        </div>
      )}

      {tab === 'storage' && (
        <div className="rounded-xl border line-color bg-[var(--c-surface)] p-3 space-y-3">
          <div className="rounded-lg border line-color bg-[var(--c-surface-2)] p-2.5 space-y-2">
            <SettingCheckRow
              id="guide-adv-webp"
              checked={autoWebp}
              onChange={setAutoWebp}
              label="새로 생성되는 이미지를 WebP로 자동 변환"
            />
            {autoWebp && (
              <div className="flex items-center gap-2 pl-6">
                <span className="text-muted">변환 품질 (1~100):</span>
                <input
                  type="number"
                  min={1}
                  max={100}
                  value={webpQuality}
                  onChange={(e) => setWebpQuality(Math.min(100, Math.max(1, Number(e.target.value) || 80)))}
                  className="w-16 text-center rounded border line-color bg-[var(--c-surface)] px-1.5 py-0.5 text-default"
                />
                <span className="text-[11px] text-muted">프롬프트·NAI 메타데이터 유지</span>
              </div>
            )}
          </div>

          <div className="rounded-lg border line-color bg-[var(--c-surface-2)] p-2.5 space-y-1.5">
            <SettingCheckRow
              id="guide-adv-guard"
              checked={writeGuard}
              onChange={setWriteGuard}
              label="저장소 불안정 시 자동 저장 보호 (권장)"
            />
            <p className="text-[11px] text-muted pl-6">
              {writeGuard
                ? '저장소 연결이 불안정하면 자동 저장을 잠시 멈추고, 연결이 회복되면 다시 저장합니다.'
                : '저장소가 불안정해도 자동 저장을 미루지 않습니다.'}
              {' '}이 설정을 꺼도 씬 유실이 의심되는 저장은 차단합니다.
            </p>
          </div>
        </div>
      )}
    </div>
  );
}

export const ADVANCED_DEMO_COMPONENTS: Partial<Record<GuideDiagramId, () => JSX.Element>> = {
  'routine-quick-queue-groups': RoutineQuickQueueGroupsDemo,
  'routine-batch-template': RoutineBatchTemplateDemo,
  'adv-scene-roles': AdvSceneRolesDemo,
  'adv-variant-deep': AdvVariantDeepDemo,
  'adv-mcp-chat-boost': AdvMcpChatBoostDemo,
  'ref-advanced-settings': RefAdvancedSettingsDemo,
};

export const ADVANCED_DEMO_HINTS: Partial<Record<GuideDiagramId, string>> = {
  'routine-quick-queue-groups': '실제 부분 일괄 예약·그룹 배지·샘플 뽑기 재현 · 예제 전용',
  'routine-batch-template': '실제 찾기·변환, 일괄 삽입, 템플릿 일괄 생성 재현 · 예제 전용',
  'adv-scene-roles': '실제 씬 캐릭터 역할·위치 지정·조각 캐릭터 재현 · 예제 전용',
  'adv-variant-deep': '실제 Focused 영역·조합 변형·미러 캔버스 재현 · 예제 전용',
  'adv-mcp-chat-boost': '실제 MCP 연결·열람 범위·부스트 모드 계산 재현 · 예제 전용',
  'ref-advanced-settings': '모델 전환·레이아웃·WebP/저장 보호 · 예제 전용',
};

export const ADVANCED_DEMO_COLLAPSE: Partial<Record<GuideDiagramId, { defaultCollapsed: boolean }>> = {
  'routine-quick-queue-groups': { defaultCollapsed: true },
  'routine-batch-template': { defaultCollapsed: true },
  'adv-scene-roles': { defaultCollapsed: true },
  'adv-variant-deep': { defaultCollapsed: true },
  'adv-mcp-chat-boost': { defaultCollapsed: true },
  'ref-advanced-settings': { defaultCollapsed: true },
};
