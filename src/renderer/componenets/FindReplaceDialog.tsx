import React, { useState, useCallback, useRef, useEffect } from 'react';
import { observer } from 'mobx-react-lite';
import { appState } from '../models/AppService';
import {
  isMobile,
  sessionService,
  globalPresetService,
  globalCharacterPresetService,
} from '../models';
import { renameScene } from '../models/SessionService';
import ModalOverlay, { DIALOG_SECONDARY_BTN, DIALOG_SOLID_BTN } from './ModalOverlay';
import { SceneSelectAside, useSceneSelection, variantKey } from './SceneSelectAside';
import { HelpPanelButton } from './HelpPanel';
import { FIND_REPLACE_HELP } from '../models/helpPanelTexts';
import { FaSearch, FaExchangeAlt } from 'react-icons/fa';
import type { InpaintScene } from '../models/types';
import { variantComboMode } from '../models/comboMode';
import { UNDO_TEXT } from '../models/undoService';
import { replaceAllRecorded, unrecordedScopesOf } from '../models/findReplaceUndo';
import type { FindReplaceItem } from '../models/findReplaceUndo';
import {
  findPromptMatches,
  isDefaultPromptFindOptions,
  PROMPT_FIND_COMMENTS_HINT,
  PROMPT_FIND_EXACT_HINT,
  replaceAllPromptMatches,
  type PromptFindOptions,
} from '../models/promptFind';

/**
 * 검색 결과 한 건. setText 가 false 를 반환하면 "건너뜀"(이름 충돌·차단 등).
 * target = 결과가 쓰는 대상의 종류·씬(되돌리기 기록 분기용 — 2026-11-03 2차 P3, 화면 표시와 무관).
 */
type SearchResult = FindReplaceItem;

type SearchScope = 'scene' | 'character' | 'preset' | 'global' | 'sceneNames' | 'projectName';

// 씬 선택 목록의 변형 씬 키(`inpaint:` 접두)는 공용 부품 SceneSelectAside 가 정한다.
// 단일 프롬프트(preset.prompt)를 검색하는 변형 워크플로우(조합 모드가 아닐 때) — models/batchInsert.ts 의 같은 이름 상수와 같은 값
const SINGLE_PROMPT_VARIANTS = new Set(['SDI2I', 'SDInpaint']);

/**
 * 변형 씬의 「씬 프롬프트」 검색 대상(2026-10-04 B4 C6, SPEC §7-4) — 미러·I2I 조합 모드는 조합 슬롯(조각·조각 캐릭터란,
 * 슬롯이 없으면 preset.prompt)과 「복사 시점 1회 복제」의 상위·하위, 단일 프롬프트 I2I·인페인트는 preset.prompt.
 */
/**
 * 프롬프트 글의 일치 방식(2026-11-30 A4 파트 8) — 「정확 일치」(처음 끔)·「주석도 검색」(처음 켬). 처음 값이면 종전 그대로
 * `includes`·`replaceAll`(글자 그대로·대소문자 구분), 아니면 「이 칸에서 찾기」와 같은 순수 함수(promptFind — 정확 일치 규칙은
 * promptTagMatch, 에이전트 tag 방식과 한 벌)를 쓴다. 씬 이름·프로젝트 이름에는 적용하지 않는다(프롬프트가 아님).
 * 대소문자: 글자 찾기는 이 창의 종전대로 구분하고, **정확 일치는 무시한다**(2026-11-30 사용자 결정 — Smile 과 smile 은 같은 태그.
 * 검색 줄·에이전트의 기본과 같음).
 */
export interface PromptTextMode {
  exact: boolean;
  includeComments: boolean;
}

export const DEFAULT_PROMPT_TEXT_MODE: PromptTextMode = { exact: false, includeComments: true };

function findOptionsOf(mode: PromptTextMode): PromptFindOptions | undefined {
  return isDefaultPromptFindOptions(mode) ? undefined : mode;
}

/** 대소문자를 가리는가 — 글자 찾기는 가리고(이 창의 종전 동작), 정확 일치는 가리지 않는다. */
function caseSensitiveOf(mode: PromptTextMode): boolean {
  return !mode.exact;
}

/** 프롬프트 글이 검색어를 품는가 */
export function promptTextHas(text: string, q: string, mode: PromptTextMode): boolean {
  const opts = findOptionsOf(mode);
  if (!opts) return text.includes(q);
  return findPromptMatches(text, q, caseSensitiveOf(mode), opts).length > 0;
}

/** 프롬프트 글의 모든 일치를 바꾼 글(정확 일치는 알맹이만) */
export function promptTextReplaceAll(text: string, q: string, replace: string, mode: PromptTextMode): string {
  const opts = findOptionsOf(mode);
  if (!opts) return text.replaceAll(q, replace);
  return replaceAllPromptMatches(text, q, caseSensitiveOf(mode), replace, opts)?.text ?? text;
}

/** 결과 표시의 첫 일치 자리(없으면 undefined — 표시는 글만) */
function promptTextFirstMatch(text: string, q: string, mode: PromptTextMode): { start: number; end: number } | undefined {
  const opts = findOptionsOf(mode);
  if (!opts) {
    const idx = text.indexOf(q);
    return idx === -1 ? undefined : { start: idx, end: idx + q.length };
  }
  return findPromptMatches(text, q, caseSensitiveOf(mode), opts)[0];
}

/** 옵션 설명(마우스를 올리면) — 검색 줄과 같은 설명 + 「프롬프트 글에 적용」 */
const FIND_EXACT_TITLE = `${PROMPT_FIND_EXACT_HINT} 프롬프트 글에 적용됩니다(씬 이름·프로젝트 이름은 종전처럼 글자 일부로 찾습니다).`;
const FIND_COMMENTS_TITLE = `${PROMPT_FIND_COMMENTS_HINT} 프롬프트 글에 적용됩니다.`;
/** 정확 일치에서 「변환할 텍스트」가 비었을 때의 안내(새 확인 창 없이 상태 문구로) */
export const FIND_EXACT_EMPTY_NOTICE = '정확 일치에서는 빈 값으로 바꿀 수 없습니다(태그를 지우면 쉼표가 남습니다)';

/** 「모두 변환」 확인 창에 더하는 일치 방식 한 구절(처음 값이면 없음) */
export function promptTextModeNote(mode: PromptTextMode): string {
  const parts = [mode.exact ? '정확 일치' : '', mode.includeComments ? '' : '주석 제외'].filter(Boolean);
  return parts.length > 0 ? `\n프롬프트 글: ${parts.join('·')}` : '';
}

const isNameKind = (item: SearchResult) => item.target.kind === 'sceneName' || item.target.kind === 'projectName';

function collectVariantResults(scene: InpaintScene, q: string, results: SearchResult[], mode: PromptTextMode = DEFAULT_PROMPT_TEXT_MODE) {
  const has = (s: string) => promptTextHas(s, q, mode);
  const head = `[변형: ${scene.name}]`;
  const preset = scene.preset;
  const variantMode = variantComboMode(scene);
  const pushPresetField = (key: string, label: string) => {
    if (typeof preset?.[key] === 'string' && has(preset[key])) {
      results.push({
        location: `${head} ${label}`,
        getText: () => preset[key],
        setText: (v) => { preset[key] = v; },
        target: { kind: 'variant', scene },
      });
    }
  };
  if (!variantMode) {
    if (SINGLE_PROMPT_VARIANTS.has(scene.workflowType)) pushPresetField('prompt', '프롬프트');
    return;
  }
  if (scene.slots.length === 0) pushPresetField('prompt', '중간 프롬프트');
  scene.slots.forEach((slot, si) => {
    slot.forEach((piece, pi) => {
      if (has(piece.prompt)) {
        results.push({
          location: `${head} 프롬프트 슬롯 ${si + 1}-${pi + 1}`,
          getText: () => piece.prompt,
          setText: (v) => {
            // 첫 조각은 preset.prompt 와 이중 보관(편집 창 중간 프롬프트) — 함께 맞춘다
            if (si === 0 && pi === 0 && preset && preset.prompt === piece.prompt) preset.prompt = v;
            piece.prompt = v;
          },
          target: { kind: 'variant', scene },
        });
      }
      piece.characterPrompts.forEach((cp, ci) => {
        if (has(cp)) {
          results.push({
            location: `${head} 슬롯 ${si + 1}-${pi + 1} 캐릭터란 ${ci + 1}`,
            getText: () => piece.characterPrompts[ci],
            setText: (v) => { piece.characterPrompts[ci] = v; },
            target: { kind: 'variant', scene },
          });
        }
      });
    });
  });
  if (variantMode === 'snapshot') {
    pushPresetField('frontPrompt', '상위 프롬프트(고정)');
    pushPresetField('backPrompt', '하위 프롬프트(고정)');
  }
}

function collectResults(
  query: string,
  scopes: Record<SearchScope, boolean>,
  selectedScenes?: Set<string>,
  mode: PromptTextMode = DEFAULT_PROMPT_TEXT_MODE,
): SearchResult[] {
  const session = appState.curSession;
  if (!session || !query) return [];

  const results: SearchResult[] = [];
  const q = query;
  const hasFilter = selectedScenes != null && selectedScenes.size > 0;
  // 프롬프트 글의 일치 — 처음 값이면 종전 includes 그대로(이름 범위는 아래에서 항상 includes)
  const has = (s: string) => promptTextHas(s, q, mode);

  if (scopes.scene) {
    for (const scene of session.scenes.values()) {
      if (hasFilter && !selectedScenes!.has(scene.name)) continue;
      const sceneName = scene.name;
      scene.slots.forEach((slot, si) => {
        slot.forEach((piece, pi) => {
          if (has(piece.prompt)) {
            results.push({
              location: `[${sceneName}] 프롬프트 슬롯 ${si + 1}-${pi + 1}`,
              getText: () => piece.prompt,
              setText: (v) => { piece.prompt = v; },
              target: { kind: 'sceneSlots', scene },
            });
          }
          piece.characterPrompts.forEach((cp, ci) => {
            if (has(cp)) {
              results.push({
                location: `[${sceneName}] 슬롯 ${si + 1}-${pi + 1} 캐릭터란 ${ci + 1}`,
                getText: () => piece.characterPrompts[ci],
                setText: (v) => { piece.characterPrompts[ci] = v; },
                target: { kind: 'sceneSlots', scene },
              });
            }
          });
        });
      });
    }
    for (const scene of session.inpaints.values()) {
      if (hasFilter && !selectedScenes!.has(variantKey(scene.name))) continue;
      collectVariantResults(scene, q, results, mode);
    }
  }

  if (scopes.character) {
    for (const scene of session.scenes.values()) {
      if (hasFilter && !selectedScenes!.has(scene.name)) continue;
      if (!scene.sceneCharacterPrompts?.length) continue;
      const sceneName = scene.name;
      scene.sceneCharacterPrompts.forEach((cp, i) => {
        if (has(cp.prompt)) {
          results.push({
            location: `[${sceneName}] 씬 캐릭터 ${i + 1} 프롬프트`,
            getText: () => cp.prompt,
            setText: (v) => { cp.prompt = v; },
            target: { kind: 'sceneCharacter', scene },
          });
        }
        if (cp.uc && has(cp.uc)) {
          results.push({
            location: `[${sceneName}] 씬 캐릭터 ${i + 1} UC`,
            getText: () => cp.uc,
            setText: (v) => { cp.uc = v; },
            target: { kind: 'sceneCharacter', scene },
          });
        }
      });
      if (scene.sceneCharacterUC && has(scene.sceneCharacterUC)) {
        results.push({
          location: `[${sceneName}] 씬 캐릭터 UC`,
          getText: () => scene.sceneCharacterUC,
          setText: (v) => { scene.sceneCharacterUC = v; },
          target: { kind: 'sceneCharacter', scene },
        });
      }
    }
  }

  if (scopes.preset) {
    // 캐릭터 프리셋은 씬에 소속되지 않으므로 씬 필터와 무관하게 항상 검색
    for (const preset of session.characterPresets.values()) {
      const pName = preset.name;
      if (has(preset.characterPrompt)) {
        results.push({
          location: `[프리셋: ${pName}] 캐릭터 프롬프트`,
          getText: () => preset.characterPrompt,
          setText: (v) => { preset.characterPrompt = v; },
          target: { kind: 'characterPreset' },
        });
      }
      if (preset.characterUC && has(preset.characterUC)) {
        results.push({
          location: `[프리셋: ${pName}] 캐릭터 UC`,
          getText: () => preset.characterUC,
          setText: (v) => { preset.characterUC = v; },
          target: { kind: 'characterPreset' },
        });
      }
      if (preset.backgroundPrompt && has(preset.backgroundPrompt)) {
        results.push({
          location: `[프리셋: ${pName}] 배경 프롬프트`,
          getText: () => preset.backgroundPrompt,
          setText: (v) => { preset.backgroundPrompt = v; },
          target: { kind: 'characterPreset' },
        });
      }
    }
  }

  // 글로벌 프리셋(그림체) + 글로벌 캐릭터 프리셋 — 프로젝트(씬 선택)와 무관.
  // 변환 시 updatedAt 을 올리고 저장을 예약한다(글로벌은 세션 자동 저장 밖의
  // 별도 스토어). updatedAt 갱신으로 링크된 로컬 사본도 다음 적용 때 동기화된다.
  if (scopes.global) {
    for (const entry of globalCharacterPresetService.presets) {
      const p = entry.preset as any;
      const touch = () => {
        entry.updatedAt = Date.now();
        globalCharacterPresetService.presets = [
          ...globalCharacterPresetService.presets,
        ];
        globalCharacterPresetService.scheduleSave();
        globalCharacterPresetService.dispatchEvent(new CustomEvent('changed', {}));
      };
      const fields: [string, string][] = [
        ['characterPrompt', '캐릭터 프롬프트'],
        ['characterUC', '캐릭터 UC'],
        ['backgroundPrompt', '배경 프롬프트'],
      ];
      for (const [key, label] of fields) {
        if (typeof p[key] === 'string' && has(p[key])) {
          results.push({
            location: `[글로벌 캐릭터: ${entry.name}] ${label}`,
            getText: () => p[key],
            setText: (v) => { p[key] = v; touch(); },
            target: { kind: 'global' },
          });
        }
      }
    }
    for (const entry of globalPresetService.presets) {
      const p = (entry.preset || {}) as any;
      const touch = () => {
        entry.updatedAt = Date.now();
        globalPresetService.presets = [...globalPresetService.presets];
        globalPresetService.scheduleSave();
        globalPresetService.dispatchEvent(new CustomEvent('changed', {}));
      };
      const fields: [string, string][] = [
        ['frontPrompt', '상위 프롬프트'],
        ['backPrompt', '하위 프롬프트'],
        ['uc', '네거티브 프롬프트'],
      ];
      for (const [key, label] of fields) {
        if (typeof p[key] === 'string' && has(p[key])) {
          results.push({
            location: `[글로벌 프리셋: ${entry.name}] ${label}`,
            getText: () => p[key],
            setText: (v) => { p[key] = v; touch(); },
            target: { kind: 'global' },
          });
        }
      }
    }
  }

  // 이름 검색 — 씬 이름들 먼저, 프로젝트 이름은 맨 마지막(내용 변환이 모두 끝난
  // 뒤에 프로젝트 rename 이 실행되도록 순서 보장). 변환 = 실제 이름변경이라
  // 빈 이름/동명 충돌/창 간 잠금이면 건너뛴다(setText 가 false 반환).
  if (scopes.sceneNames) {
    for (const scene of session.scenes.values()) {
      if (hasFilter && !selectedScenes!.has(scene.name)) continue;
      const sceneName = scene.name;
      if (!sceneName.includes(q)) continue;
      results.push({
        location: `[씬 이름] ${sceneName}`,
        getText: () => sceneName,
        setText: async (v) => {
          const nm = v.trim();
          if (!nm || nm === sceneName) return false;
          if (session.scenes.has(nm)) return false; // 동명 충돌 — 건너뜀
          await renameScene(session, sceneName, nm);
          return session.scenes.has(nm); // 창 간 잠금 차단 시 false
        },
        target: { kind: 'sceneName', scene },
      });
    }
  }
  if (scopes.projectName) {
    const projName = session.name;
    if (projName.includes(q)) {
      results.push({
        location: `[프로젝트 이름] ${projName}`,
        getText: () => projName,
        setText: async (v) => {
          const nm = v.trim();
          if (!nm || nm === projName) return false;
          if (sessionService.list().includes(nm)) return false; // 동명 충돌
          await sessionService.get(projName);
          try {
            await sessionService.renameProject(projName, nm);
          } catch (e) {
            console.error('프로젝트 이름 변환 실패:', e);
            return false;
          }
          // 이름 변경은 세션 인스턴스를 그대로 새 이름으로 옮긴다(되돌리기 스택 유지). 다른 창 잠금(구 배치 rename 은
          // 조용히 돌아옴)으로 바뀌지 않았으면 건너뜀으로 센다(종전엔 성공으로 셌다 — 2026-11-03 2차 P3 안내 판정용).
          const sess = sessionService.getLoaded(nm);
          if (sess) sess.name = nm;
          return !!sess;
        },
        target: { kind: 'projectName' },
      });
    }
  }

  return results;
}

function HighlightMatch({ text, query, mode = DEFAULT_PROMPT_TEXT_MODE }: { text: string; query: string; mode?: PromptTextMode }) {
  // 첫 일치 자리 — 처음 값(이름 범위 포함)은 종전 indexOf, 아니면 찾기와 같은 함수(정확 일치는 알맹이)
  const found = promptTextFirstMatch(text, query, mode);
  if (!found) return <span className="text-muted text-xs truncate">{text}</span>;
  const idx = found.start;
  const len = found.end - found.start;

  const ctxLen = 20;
  const start = Math.max(0, idx - ctxLen);
  const end = Math.min(text.length, idx + len + ctxLen);

  const before = (start > 0 ? '…' : '') + text.slice(start, idx);
  const match = text.slice(idx, idx + len);
  const after = text.slice(idx + len, end) + (end < text.length ? '…' : '');

  return (
    <span className="text-xs break-all">
      <span className="text-muted">{before}</span>
      <span className="bg-yellow-200 dark:bg-yellow-700 text-default font-semibold rounded px-0.5">{match}</span>
      <span className="text-muted">{after}</span>
    </span>
  );
}

interface PanelParts {
  body: React.ReactNode;
  footer: React.ReactNode;
  status: React.ReactNode;
}

const CLOSE_BUTTON = DIALOG_SECONDARY_BTN;

// 창 제목 + 창 전체 도움말 패널(2026-11-20 그룹 1-b — 종전 FIND_HELP 툴팁, 문구 = models/helpPanelTexts.ts).
// 도움말이 창 전체를 설명하므로 제목 옆에 둔다(템플릿 관리·폴더 기본 템플릿 창과 같은 자리).
// 「공백 검색」 옆에 있으면 그 옵션만의 도움말로 읽힌다(사용자 2026-11-20 실기 지적).
const FIND_TITLE = (
  <span className="inline-flex items-center gap-1.5">
    찾기 및 변환
    <HelpPanelButton data={FIND_REPLACE_HELP} exampleWidth={200} />
  </span>
);

/* ═══════════════════════════════════════════════════════════════════
   찾기/변환 — 본문·바닥줄·상태 문구를 함께 돌려주는 훅
   ═══════════════════════════════════════════════════════════════════ */
function useFindPanel(
  searchInputRef: React.RefObject<HTMLInputElement>,
  selectedScenes: Set<string>,
): PanelParts {
  const [searchText, setSearchText] = useState('');
  const [replaceText, setReplaceText] = useState('');
  const [scopes, setScopes] = useState<Record<SearchScope, boolean>>({ scene: true, character: true, preset: false, global: false, sceneNames: false, projectName: false });
  const [results, setResults] = useState<SearchResult[]>([]);
  const [searched, setSearched] = useState(false);
  const [replaceComplete, setReplaceComplete] = useState<number | null>(null);
  const [replaceSkipped, setReplaceSkipped] = useState(0);
  // 바뀌었지만 되돌리기에 담지 않은 범위 안내(글로벌 프리셋·프로젝트 이름 — 2차 P3)
  const [replaceNotice, setReplaceNotice] = useState<string | null>(null);
  // 공백 검색: 검색어를 trim 하지 않고 그대로 사용 — 공백만으로도 검색/변환 가능
  // (예: 공백 → 언더스코어 일괄 치환)
  const [wsSearch, setWsSearch] = useState(false);
  // 프롬프트 글의 일치 방식(2026-11-30) — wsSearch 와 같이 창이 열려 있는 동안만 기억(config 에 저장하지 않음)
  const [exact, setExact] = useState(false);
  const [includeComments, setIncludeComments] = useState(true);
  const mode: PromptTextMode = { exact, includeComments };
  // 정확 일치에서 빈 값으로 바꾸기는 막는다(태그를 지우면 쉼표 구조가 어긋남) — 안내만, 확인 창 없음
  const exactEmptyBlocked = exact && !replaceText.trim();

  // 씬 선택(씬·종류 칩)이 바뀌면 종전 toggleScene/toggleAll 처럼 결과를 비운다
  const firstSel = useRef(true);
  useEffect(() => {
    if (firstSel.current) { firstSel.current = false; return; }
    setSearched(false); setResults([]); setReplaceComplete(null);
  }, [selectedScenes]);

  // 공백 검색 모드면 공백만으로도 검색 허용(trim 가드 해제)
  const canSearch = wsSearch ? searchText.length > 0 : !!searchText.trim();

  const doSearch = useCallback(() => {
    if (!(wsSearch ? searchText.length > 0 : searchText.trim())) return;
    setResults(collectResults(searchText, scopes, selectedScenes, mode));
    setSearched(true);
    setReplaceComplete(null);
    setReplaceSkipped(0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchText, scopes, selectedScenes, wsSearch, exact, includeComments]);

  const doReplaceAll = useCallback(async () => {
    if (results.length === 0 || exactEmptyBlocked) return;
    // 되돌리기(2026-11-03 2차 P3): 한 번의 「모두 변환」 = 1항목(프로젝트 범위 — 씬 조합·씬 캐릭터·변형 씬·캐릭터 프리셋·씬 이름).
    // 글로벌 프리셋·프로젝트 이름은 기록하지 않고(사용자 결정 D4), 실제로 바뀌었으면 결과 문구에 안내한다.
    // 이름 변환(씬/프로젝트 rename)은 비동기 — 안에서 순차 await.
    // 처음 값이면 종전 replaceAll 그대로(compute 를 넘기지 않음). 아니면 프롬프트 글만 찾기와 같은 함수로, 이름 범위는 종전 replaceAll.
    const compute = isDefaultPromptFindOptions(mode)
      ? undefined
      : (cur: string, item: SearchResult) =>
          isNameKind(item) ? cur.replaceAll(searchText, replaceText) : promptTextReplaceAll(cur, searchText, replaceText, mode);
    const out = await replaceAllRecorded(appState.curSession, results, searchText, replaceText, compute ? { compute } : {});
    setReplaceComplete(out.replaced);
    setReplaceSkipped(out.skipped);
    setReplaceNotice(out.notUndone.length > 0 ? UNDO_TEXT.findReplaceNotUndone(out.notUndone) : null);
    setResults(collectResults(searchText, scopes, selectedScenes, mode));
    setSearched(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [results, searchText, replaceText, scopes, selectedScenes, exact, includeComments, exactEmptyBlocked]);

  // 「모두 변환」 확인 1회 — Enter·버튼 공용(발견 A11: 버튼은 확인 없이 즉시였다). 글로벌 프리셋·프로젝트 이름 변경은
  // 되돌릴 수 없음을 결과에 그 범위가 있을 때만 알린다(프로젝트 범위는 되돌리기 가능).
  const confirmReplaceAll = useCallback(() => {
    if (results.length === 0 || exactEmptyBlocked) return;
    void appState
      .confirmAsync({
        text:
          UNDO_TEXT.findReplaceConfirm(results.length, searchText, replaceText, unrecordedScopesOf(results)) +
          promptTextModeNote(mode),
        confirmText: UNDO_TEXT.findReplaceConfirmButton,
        danger: true,
      })
      .then((ok) => {
        if (ok) void doReplaceAll();
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [results, searchText, replaceText, doReplaceAll, exact, includeComments, exactEmptyBlocked]);

  const toggleScope = (scope: SearchScope) => {
    setScopes((prev) => ({ ...prev, [scope]: !prev[scope] }));
    setSearched(false); setResults([]); setReplaceComplete(null);
  };

  const scopeBoxes: [SearchScope, string][] = [
    ['scene', '씬 프롬프트'],
    ['character', '캐릭터 프롬프트'],
    ['preset', '캐릭터 프리셋'],
    ['global', '글로벌 프리셋'],
    ['sceneNames', '씬 이름'],
    ['projectName', '프로젝트 이름'],
  ];
  const hasResults = searched && results.length > 0;

  const body = (
    <div className={isMobile ? 'flex flex-col gap-4' : 'flex-1 min-h-0 flex flex-col gap-4'} data-find-panel="find">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 flex-none">
        <span className="text-sm font-medium text-gray-700 dark:text-gray-300 flex-none">검색 범위:</span>
        {scopeBoxes.map(([scope, label]) => (
          <label key={scope} className="flex items-center gap-1.5 cursor-pointer">
            <input type="checkbox" checked={scopes[scope]} onChange={() => toggleScope(scope)} className="setting-check" />
            <span className="text-sm text-gray-700 dark:text-gray-300">{label}</span>
          </label>
        ))}
      </div>

      <div className="flex items-center gap-2 flex-none">
        <div className="relative flex-1">
          <FaSearch className="absolute left-3 top-1/2 -translate-y-1/2 text-faint" size={14} />
          <input ref={searchInputRef} type="text" placeholder={wsSearch ? '검색어 입력 (공백 그대로 검색됨)...' : '검색어 입력...'} value={searchText}
            onChange={(e) => { setSearchText(e.target.value); setSearched(false); setReplaceComplete(null); }}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); doSearch(); } }}
            className="w-full pl-9 pr-3 py-2 rounded-lg border line-color bg-[var(--c-input-bg)] text-default text-sm focus:outline-none focus:ring-2 focus:ring-[color:var(--c-focus-ring)]" />
        </div>
        <button onClick={doSearch} disabled={!canSearch}
          className="px-4 py-2 rounded-lg btn-solid-sky text-sm font-medium transition-colors flex-none">검색</button>
      </div>

      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 -mt-2 flex-none">
        <label className="flex items-center gap-1.5 cursor-pointer">
          <input type="checkbox" checked={wsSearch}
            onChange={() => { setWsSearch(!wsSearch); setSearched(false); setResults([]); setReplaceComplete(null); }}
            className="setting-check" />
          <span className="text-sm text-gray-700 dark:text-gray-300">공백 검색</span>
        </label>
        <label className="flex items-center gap-1.5 cursor-pointer" title={FIND_EXACT_TITLE}>
          <input type="checkbox" checked={exact} data-find-exact=""
            onChange={() => { setExact(!exact); setSearched(false); setResults([]); setReplaceComplete(null); }}
            className="setting-check" />
          <span className="text-sm text-gray-700 dark:text-gray-300">정확 일치</span>
        </label>
        <label className="flex items-center gap-1.5 cursor-pointer" title={FIND_COMMENTS_TITLE}>
          <input type="checkbox" checked={includeComments} data-find-comments=""
            onChange={() => { setIncludeComments(!includeComments); setSearched(false); setResults([]); setReplaceComplete(null); }}
            className="setting-check" />
          <span className="text-sm text-gray-700 dark:text-gray-300">주석도 검색</span>
        </label>
      </div>

      {/* 바꿀 말 — 결과가 있을 때만(종전과 같음). [모두 변환] 은 바닥줄 */}
      {hasResults && (
        <div className="relative flex-none">
          <FaExchangeAlt className="absolute left-3 top-1/2 -translate-y-1/2 text-faint" size={14} />
          <input type="text" placeholder="변환할 텍스트 (빈칸 = 삭제)" value={replaceText}
            onChange={(e) => { setReplaceText(e.target.value); setReplaceComplete(null); }}
            // Enter·[모두 변환] 버튼 모두 확인 1회(2026-10-03 U1·X14, 버튼은 2026-11-03 A11). 프로젝트 범위는 되돌리기로
            // 되돌릴 수 있고, 글로벌 프리셋·프로젝트 이름 변경은 되돌릴 수 없다(확인 창에 표시).
            onKeyDown={(e) => {
              if (e.key !== 'Enter' || e.nativeEvent.isComposing || e.keyCode === 229) return;
              e.preventDefault();
              confirmReplaceAll();
            }}
            className="w-full pl-9 pr-3 py-2 rounded-lg border line-color bg-[var(--c-input-bg)] text-default text-sm focus:outline-none focus:ring-2 focus:ring-[color:var(--c-focus-ring)]" />
        </div>
      )}

      {/* 결과 — PC 는 남은 높이 전부, 모바일은 종전 max-h-48 */}
      <div className={isMobile ? 'flex flex-col gap-2' : 'flex-1 min-h-0 flex flex-col gap-2'}>
        <div className="text-sm font-medium text-gray-700 dark:text-gray-300 flex-none" data-find-results-head="">
          검색 결과{searched && <> · <span className="text-sky-500 font-bold">{results.length}</span>건</>}
        </div>
        <div
          className={
            (isMobile ? 'max-h-48' : 'flex-1 min-h-[6rem]') +
            ' overflow-y-auto border line-color rounded-lg divide-y divide-[color:var(--c-line)]'
          }
          data-find-results=""
        >
          {results.map((r, i) => (
            <div key={i} className="px-3 py-2 hover-row flex flex-col gap-0.5">
              <span className="text-xs font-medium text-sky-600 dark:text-sky-400">{r.location}</span>
              <HighlightMatch text={r.getText()} query={searchText} mode={isNameKind(r) ? DEFAULT_PROMPT_TEXT_MODE : mode} />
            </div>
          ))}
          {results.length === 0 && (
            <div className="px-3 py-2 text-xs text-faint">
              {searched ? '검색 결과가 없습니다' : '검색어를 입력하고 [검색]을 누르세요'}
            </div>
          )}
        </div>
      </div>
    </div>
  );

  const unrecorded = hasResults ? unrecordedScopesOf(results) : [];
  const status =
    replaceComplete !== null ? (
      <div className="text-sm text-green-600 dark:text-green-400 font-medium" data-find-status="">
        ✓ {replaceComplete}개 항목이 변환되었습니다{results.length > 0 && ` (잔여 ${results.length}개)`}
        {replaceSkipped > 0 && (
          <span className="text-amber-600 dark:text-amber-400"> — {replaceSkipped}개 건너뜀 (이름 충돌/빈 이름 등)</span>
        )}
        {replaceNotice && (
          <div className="text-xs text-amber-600 dark:text-amber-400 font-normal mt-0.5">{replaceNotice}</div>
        )}
      </div>
    ) : hasResults ? (
      <div className="text-sm text-muted" data-find-status="">
        <span className="text-sky-500 font-bold">{results.length}</span>건 발견
        {unrecorded.length > 0 && (
          <div className="text-xs text-amber-600 dark:text-amber-400">{unrecorded.join('·')} 변경은 되돌릴 수 없습니다</div>
        )}
        {exactEmptyBlocked && (
          <div className="text-xs text-amber-600 dark:text-amber-400" data-find-exact-empty="">{FIND_EXACT_EMPTY_NOTICE}</div>
        )}
      </div>
    ) : null;

  const footer = (
    <button onClick={confirmReplaceAll} disabled={!hasResults || exactEmptyBlocked}
      className={DIALOG_SOLID_BTN + ' btn-solid-orange'}>
      모두 변환
    </button>
  );

  return { body, footer, status };
}

/* ═══════════════════════════════════════════════════════════════════
   메인 다이얼로그 — l 등급, aside = 공용 씬 선택(componenets/SceneSelectAside, 처음 = 전체 선택), 본문 = 찾기 폼(결과가 남은
   높이 전부), 바닥줄 = [모두 변환] + [닫기], 왼쪽 = 상태 문구. 일괄 삽입은 2026-11-14 A-3 에서 독립 창(BatchInsertDialog)으로
   분리돼 탭이 없다. 열려 있는 동안만 마운트(닫았다 열면 입력·결과 초기화 — 종전과 같음)
   ═══════════════════════════════════════════════════════════════════ */
const FindReplaceBody = observer(() => {
  const searchInputRef = useRef<HTMLInputElement>(null);
  const sel = useSceneSelection({ initial: 'all' });
  const find = useFindPanel(searchInputRef, sel.selectedScenes);

  useEffect(() => {
    const t = setTimeout(() => searchInputRef.current?.focus(), 100);
    return () => clearTimeout(t);
  }, []);

  const close = () => appState.closeFindReplace();

  return (
    // aside 는 PC·l 에서 왼쪽 열, 모바일은 본문 위에 쌓인다.
    <ModalOverlay
      isOpen={true}
      onClose={close}
      title={FIND_TITLE}
      size="l"
      aside={<SceneSelectAside sel={sel} />}
      footerStart={find.status}
      footer={
        <>
          {find.footer}
          <button onClick={close} className={CLOSE_BUTTON}>닫기</button>
        </>
      }
    >
      {find.body}
    </ModalOverlay>
  );
});

const FindReplaceDialog = observer(() => {
  if (!appState.findReplaceOpen) return null;
  return <FindReplaceBody />;
});

export default FindReplaceDialog;
