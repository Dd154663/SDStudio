// AI 에이전트 — 폴더 소스 검사(models/agent). A4 파트 1 에서 agentReadTools.test.ts 에서 옮기고(뜻은 그대로) 보강했다.
//   ① 파일 목록 단언(폴더에 파일을 더하면 이 목록·아래 분류를 함께 고친다)
//   ② 금지 목록(쓰기·저장·삭제·세션 열기·목록 재구성·캐시 쓰기·되돌리기 기록·파괴적 함수·가져오기·생성) — **줄이지 않고 더하기만**
//   ③ 실제 앱에 잇는 파일(RUNTIME_FILES)만 「정확한 호출식」 예외 표 + 불러오는 모듈 목록 고정
//   ④ 그 밖의 파일은 같은 폴더·src/shared·이름이 적힌 순수 모듈(PURE_MODULES)에서만 불러온다(새 규칙)
//   ⑤ 주석 제거는 글자열·정규식·템플릿 글자를 아는 작은 토큰 읽기(stripComments) — 글자열 안의 `//` 를 주석으로 읽지 않는다
import fs from 'fs';
import path from 'path';

const AGENT_DIR = path.join(__dirname, '..', 'agent');
const MODELS_DIR = path.join(__dirname, '..');
const RENDERER_DIR = path.join(__dirname, '..', '..');
const SRC_DIR = path.join(RENDERER_DIR, '..');
const SHARED_DIR = path.join(SRC_DIR, 'shared');

const read = (file: string) => fs.readFileSync(file, 'utf-8').replace(/\r\n/g, '\n');

// ── 주석 제거 ──

const REGEX_PREFIX_WORDS = new Set(['return', 'typeof', 'case', 'in', 'of', 'delete', 'void', 'throw', 'new', 'instanceof', 'yield', 'await']);

/**
 * 주석을 지운다(줄 수는 그대로 — 블록 주석 안의 줄바꿈은 남긴다). 글자열('…'·"…")·템플릿 글자(`…${…}…`)·정규식 글자(/…/)의
 * 안은 그대로 둔다. 정규식 판정 = `/` 앞의 의미 있는 글자가 연산자·여는 괄호·쉼표 등이거나 return 같은 낱말일 때.
 */
export function stripComments(src: string): string {
  let out = '';
  let i = 0;
  const n = src.length;
  let lastSig = ''; // 코드에서 마지막으로 낸 공백 아닌 글자
  let lastWord = ''; // 마지막 낱말(정규식 앞 낱말 판정)
  // 템플릿 안의 ${ … } 를 코드로 읽는 동안의 중괄호 깊이 — 0 으로 돌아오면 템플릿으로 돌아간다
  const templateDepths: number[] = [];
  let depth = 0;

  const readTemplate = () => {
    // src[i] === '`' 또는 템플릿 이어 읽기(앞의 } 를 이미 냄)
    while (i < n) {
      const c = src[i];
      if (c === '\\') {
        out += src.slice(i, i + 2);
        i += 2;
        continue;
      }
      if (c === '`') {
        out += c;
        i += 1;
        lastSig = '`';
        lastWord = '';
        return;
      }
      if (c === '$' && src[i + 1] === '{') {
        out += '${';
        i += 2;
        templateDepths.push(depth);
        depth += 1;
        lastSig = '{';
        lastWord = '';
        return;
      }
      out += c;
      i += 1;
    }
  };

  while (i < n) {
    const c = src[i];
    const d = src[i + 1];
    if (c === '/' && d === '/') {
      while (i < n && src[i] !== '\n') i += 1;
      continue;
    }
    if (c === '/' && d === '*') {
      const end = src.indexOf('*/', i + 2);
      const body = end === -1 ? src.slice(i) : src.slice(i, end + 2);
      out += body.replace(/[^\n]/g, ' ');
      i += body.length;
      continue;
    }
    if (c === '"' || c === "'") {
      let j = i + 1;
      while (j < n && src[j] !== c && src[j] !== '\n') j += src[j] === '\\' ? 2 : 1;
      out += src.slice(i, j + 1);
      i = j + 1;
      lastSig = c;
      lastWord = '';
      continue;
    }
    if (c === '`') {
      out += c;
      i += 1;
      readTemplate();
      continue;
    }
    if (c === '/') {
      const regexAllowed = lastSig === '' || /[(,=:[!&|?{};+\-*%<>~^]/.test(lastSig) || REGEX_PREFIX_WORDS.has(lastWord);
      if (regexAllowed) {
        let j = i + 1;
        let inClass = false;
        while (j < n && src[j] !== '\n') {
          const ch = src[j];
          if (ch === '\\') {
            j += 2;
            continue;
          }
          if (inClass) {
            if (ch === ']') inClass = false;
          } else if (ch === '[') inClass = true;
          else if (ch === '/') break;
          j += 1;
        }
        j += 1;
        while (j < n && /[a-z]/i.test(src[j])) j += 1;
        out += src.slice(i, j);
        i = j;
        lastSig = '/';
        lastWord = '';
        continue;
      }
    }
    if (c === '{') depth += 1;
    if (c === '}') {
      depth -= 1;
      if (templateDepths.length > 0 && templateDepths[templateDepths.length - 1] === depth) {
        templateDepths.pop();
        out += c;
        i += 1;
        readTemplate();
        continue;
      }
    }
    if (/[A-Za-z_$0-9]/.test(c)) {
      let j = i;
      while (j < n && /[A-Za-z_$0-9]/.test(src[j])) j += 1;
      const word = src.slice(i, j);
      out += word;
      i = j;
      lastSig = word[word.length - 1];
      lastWord = word;
      continue;
    }
    out += c;
    i += 1;
    if (!/\s/.test(c)) {
      lastSig = c;
      lastWord = '';
    }
  }
  return out;
}

// ── import 모으기 ──

interface ImportRef {
  spec: string;
  typeOnly: boolean;
}

/** import·export … from '…' 과 부수 효과 import '…' 를 모은다(주석을 지운 소스에서). */
export function importsOf(code: string): ImportRef[] {
  const refs: ImportRef[] = [];
  const re = /\b(?:import|export)\s+(type\s+)?([^;()='"`]*?)\s*\bfrom\s*['"]([^'"]+)['"]/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(code))) refs.push({ spec: m[3], typeOnly: !!m[1] });
  const side = /(?:^|\n)\s*import\s*['"]([^'"]+)['"]/g;
  while ((m = side.exec(code))) refs.push({ spec: m[1], typeOnly: false });
  return refs;
}

function resolveModule(fromFile: string, spec: string): string | undefined {
  if (!spec.startsWith('.')) return undefined;
  const base = path.resolve(path.dirname(fromFile), spec);
  for (const cand of [base + '.ts', base + '.tsx', path.join(base, 'index.ts'), path.join(base, 'index.tsx')]) {
    if (fs.existsSync(cand)) return cand;
  }
  return undefined;
}

const rel = (file: string) => path.relative(SRC_DIR, file).split(path.sep).join('/');

// ── 표 ──

/** 폴더의 파일(①). 더하면 이 목록과 RUNTIME_FILES·허용 import 를 함께 본다. */
const AGENT_FILES = [
  'agentActions.ts',
  'agentBatchInsertTool.ts',
  'agentBridge.ts',
  'agentComboEdit.ts',
  'agentConfirm.ts',
  'agentEndpoint.ts',
  'agentGate.ts',
  'agentPermission.ts',
  'agentPieceEdit.ts',
  'agentPresetArrange.ts',
  'agentPresetEdit.ts',
  'agentPromptReplace.ts', // A4 파트 7 — 모두 바꾸기(순수 — 실행기 replaceAcross 로만 고침)
  'agentPromptSearch.ts',
  'agentPromptTools.ts',
  'agentReadShared.ts',
  'agentReadTools.ts',
  'agentRevision.ts',
  'agentRuntime.ts',
  'agentSceneArrange.ts',
  'agentSceneEdit.ts',
  'agentSceneRename.ts',
  'agentToolDefs.ts',
  'agentWriteRuntime.ts',
  'agentWriteShared.ts',
  'agentWriteTools.ts',
  'promptStyleCheck.ts',
];

/**
 * 실제 앱(서비스·appState·backend)에 잇는 파일 — 이 둘만 폴더 밖의 앱 모듈을 불러온다.
 * agentBridge.ts 는 backend 를 인자로 받을 뿐 서비스에 직접 닿지 않아 여기에 넣지 않는다(허용 import 규칙을 받는다).
 */
const RUNTIME_FILES = ['agentRuntime.ts', 'agentWriteRuntime.ts'];

/** 실제 앱에 잇는 파일이 불러오는 모듈(정렬, 고정 — 새 모듈을 들이면 여기에 이유와 함께 더한다) */
const RUNTIME_IMPORTS: Record<string, readonly string[]> = {
  'agentRuntime.ts': [
    '..',
    '../../backends/genVendors/naiModelCapabilities',
    '../../backends/imageGen',
    '../AppService',
    '../PromptService',
    '../agentConfirmApp',
    '../imageDetailInfo',
    '../types',
    '../workflows/SDWorkFlow',
    './agentBridge',
    './agentReadTools',
    './agentWriteRuntime',
  ],
  'agentWriteRuntime.ts': [
    '..',
    '../AppService',
    '../agentActivity',
    '../agentActivityApp',
    '../batchInsert',
    '../comboSlotOps',
    '../pieceLibraryOps', // 프로젝트 조각 편집(A4 파트 5)의 새 그룹·새 조각 처음 값과 자리 — 화면(PieceEditor)과 같은 함수
    '../pieceUndo', // 프로젝트 조각 기록(A4 파트 5) — 화면과 같은 editPieceGroups·editPieceLibrary
    '../presetArrange', // 사전 세팅 구성 편집(A4 파트 4)의 새 프리셋·복제본 — 화면(PreSetEdtior)과 같은 함수
    '../presetUndo',
    '../sceneArrange', // 씬 구성 편집(A4 파트 3)의 새 씬 처음 값·이름순 이동 — 화면(SceneQueueControl·BatchProcessService)과 같은 함수
    '../sceneEditingRegistry',
    '../sceneFieldUndo',
    '../sceneOrderUndo', // 씬 순서 기록(A4 파트 3) — 화면 4경로와 같은 recordSceneOrder
    '../sceneStructureUndo', // 씬 생성·이름 변경 기록(A4 파트 3) — 화면과 같은 recordScenesCreated·recordSceneRename
    '../types',
    '../undoService',
    '../variantSceneUndo',
    './agentActions',
    './agentWriteShared',
    'mobx',
    'uuid', // 조합 편집(A4 파트 2)의 새 조각 id·새 씬(A4 파트 3)의 빈 조각 id — 화면과 같은 uuid
  ],
};

/**
 * 실제 앱에 잇지 않는 파일이 폴더 밖에서 불러와도 되는 순수 모듈(src 기준 경로). 같은 폴더와 src/shared 는 따로 허용.
 * 순수 = 불러오는 것이 다시 이 목록·src/shared·형식 전용 import 뿐(아래 테스트가 따라가며 확인 — backend·서비스·appState 를 끌어오지 않음).
 */
const PURE_MODULES = [
  'renderer/backends/imageGen.ts', // 열거형·해상도 표·인터페이스(값 import 는 아래 TYPE_ONLY_BY_USAGE 하나)
  'renderer/models/Tags.ts', // 형식만
  'renderer/models/artistTags.ts', // 작가 태그 글자 규칙
  'renderer/models/comboMode.ts', // 조합 모드 판정(불러오는 것 없음)
  'renderer/models/comboSlotOps.ts', // 조합 구조 계산(A4 파트 2 — 화면의 조합 에디터와 combo_edit 가 함께 쓰는 단일 출처)
  'renderer/models/comboPieceDuplicate.ts', // 조각 복제 계획(comboSlotOps 가 불러옴)
  'renderer/models/copyName.ts', // 「X 복사본」 이름 규칙(comboPieceDuplicate·scene_arrange 의 복제 — nameInput 에서 옮김)
  'renderer/models/nameRules.ts', // 이름 검사 validateName(A4 파트 3 — 화면과 같은 함수, nameInput 에서 옮김)
  'renderer/models/pieceLibraryOps.ts', // 조각 그룹·조각 추가의 처음 값·자리·이름 규칙(A4 파트 5 — 화면의 조각 편집 창과 piece_edit 가 함께 쓰는 단일 출처)
  'renderer/models/presetArrange.ts', // 사전 세팅 추가·복제·이름 규칙(A4 파트 4 — 화면의 사전 세팅 편집기와 preset_arrange 가 함께 쓰는 단일 출처)
  'renderer/models/promptAutocomplete.ts', // 자동완성 낱말 다듬기
  'renderer/models/promptCommentSyntax.ts', // 주석 문법
  'renderer/models/promptFind.ts', // 찾기 일치(A4 파트 6 prompt_search 의 text 방식 — 화면의 「이 칸에서 찾기」와 같은 함수, 불러오는 것 = promptTagMatch)
  'renderer/models/promptTagMatch.ts', // 태그 통째 일치·알맹이 치환·구획 단어(A4 파트 8 — 화면의 「정확 일치」와 prompt_search·prompt_replace 의 tag 방식이 함께 쓰는 단일 출처)
  'renderer/models/promptWeightSyntax.ts', // 가중치 문법(artistTags·promptAutocomplete 가 불러옴)
  'renderer/models/sceneArrange.ts', // 씬 목록 구조 계산(A4 파트 3 — 새 씬 처음 값·이름순·변형 씬 이름 검사의 단일 출처)
  'renderer/models/trashList.ts', // 폴더 이름 비교 trashSlotCompareKey(sceneArrange 가 불러옴 — 의존성 없는 리프)
];

/**
 * 값 import 모양이지만 그 파일에서 형식 자리에만 쓰여 컴파일 때 지워지는 것(isolatedModules 도 파일 안의 쓰임으로 지운다).
 * 파일 → [모듈, 이름, 그 이름이 형식임을 확인할 글]. 확인 글이 대상 모듈에 없으면 실패.
 */
const TYPE_ONLY_BY_USAGE: Record<string, readonly [string, string, string][]> = {
  'renderer/backends/imageGen.ts': [['../models/types', 'CharacterPosition', 'export interface CharacterPosition']],
};

/** 금지 목록(②) — 이 폴더 전체. 줄이지 않는다(예외는 RUNTIME 파일의 정확한 호출식만). */
const FORBIDDEN: readonly RegExp[] = [
  /sessionService/,
  /\brefreshList\b/,
  /fetchImageSmall/,
  /persistService|PersistenceService/,
  /\bwrite[A-Z]\w*\s*\(/,
  /\b(delete|trash|rename|remove|move|copy)(File|Dir|Scene|Session|Image)s?\s*\(/i,
  /\bsave\w*\s*\(/i,
  /\bscheduleSave\b|\bmarkUpdated\b|\bmarkDirty\b/,
  /appState\.(?!curSession\b)\w+/,
  /\bcurSession\s*=[^=]/,
  /\bsetConfig\s*\(/,
  /\bresourceSync\w*|ResourceSyncService/,
  /\btrashService\b|\bimageService\b|\bbackupService\b/,
  /\.set\(|\.delete\(|\.clear\(|\.splice\(|\.push\(/,
  // A2 파트 4 에서 더함: 되돌리기 기록·편집 세션·즉시 저장·잠금 조회·MobX 대입 묶음은 쓰기 실행기 한 파일에서 예외 표의 호출식으로만.
  /\b(editScenesFields|editSceneFields|editVariantScenesFields|editVariantFields|editWorkflowFields|applyBatchInsert\w*|setSceneField|setWorkflowField|setWorkflowItemValue|setVariantPresetField|setExtraPromptRecorded|captureSceneFields|captureVariantFields|touchSceneFieldEdit|touchVariantEdit|touchUndoEdit|flushSceneFieldEdit|hasOpenSceneFieldEdit)\b/,
  /\bundoService\b|\.beginGroup\(|\.track\(/,
  /\bflushAllNow\b|\bqueryProjectLock\b/,
  /\brunInAction\b/,
  // ── A4 파트 1 에서 더함 ──
  // 대소문자 구멍: `from '../SessionService'`·`ImageService` 처럼 대문자로 시작하는 서비스 모듈·클래스 이름
  /\b(session|persistence|resourcesync|trash|image|backup|template|projecttemplate|globalpreset|cyclingsession)service\b/i,
  // 파괴적·덮어쓰기·합치기
  /\b(replaceProfileImage|mergeScene\w*|mergeDuplicateArtists|overwriteFromTemplate|restoreFromBackupDir|applyProjectTemplateToSession)\b/,
  /\b(updateEntry|updatePreset|updateVibe)\w*\b/,
  // 휴지통 비우기·영구 삭제
  /\b(purge\w*|emptyTrash\w*|emptyImageTrash\w*|emptyProjectImageTrash\w*|permanentlyDelete\w*)\b/i,
  // 가져오기 계열 함수 호출(importSceneTemplate( 등 — JS 의 import 문은 `import {`·`import type` 이라 걸리지 않음)
  /\bimport[A-Z]\w*\s*\(/,
  // 동적 불러오기(허용 import 규칙을 비켜 가는 길)
  /\bimport\s*\(|\brequire\s*\(/,
  // backend 의 파일 변환·압축·복사·내려받기·드라이브·생성 계열, 설정 변경
  /\b(convertToWebp|resizeImage|extractZip|unzipFiles|zipFiles|copyFileToAbsolute|driveTrash|generateImage|augmentImage|upscaleImage|agentSetSettings)\b/,
  /\bdownload\w*\s*\(/i,
  /agent-set-settings|\bsetSettings\b/,
];

/**
 * 실제 앱에 잇는 파일별 「정확한 호출식」 예외 표 — 그 파일의 줄에서 이 글자들을 지운 뒤에도 금지 이름이 남으면 실패.
 * 표에 적은 호출식은 그 파일에 실제로 있어야 한다(표가 낡지 않게).
 */
const ALLOWED_EXPRESSIONS: Record<string, readonly string[]> = {
  'agentWriteRuntime.ts': [
    // 불러오기(한 모듈에 한 줄)
    "import { runInAction } from 'mobx';",
    // A4 파트 4 에서 workFlowService(사전 세팅 처음 값 buildPreset·복제 presetFromJSON — 화면과 같은 함수)를 더함
    "import { backend, sceneStructureOps, sessionService, workFlowService } from '..';",
    "import { applyBatchInsertRecorded, batchInsertSummary, countBatchInsert, insertTargetKind } from '../batchInsert';",
    "import { editScenesFields, flushSceneFieldEdit, openSceneFieldEditOwner } from '../sceneFieldUndo';",
    "import { editWorkflowFields } from '../presetUndo';",
    "import { editVariantScenesFields } from '../variantSceneUndo';",
    "import { undoService, UNDO_TEXT } from '../undoService';",
    "import type { UndoService } from '../undoService';",
    // 되돌리기 1항목이 되는 묶음 편집 함수와 바깥 묶음
    'editScenesFields(',
    'editVariantScenesFields(',
    'editWorkflowFields(',
    'applyBatchInsertRecorded(',
    '?? undoService',
    'service.beginGroup(',
    // 바깥 묶음을 열기 전 열린 편집 세션 확정
    'flushSceneFieldEdit()',
    // 대입을 MobX 액션 하나로
    'runInAction(',
    // 쓰기 가능 판정 재료(읽기만)
    'sessionService.isMirror(',
    'backend.queryProjectLock(',
    'sessionService as unknown as',
    // 창이 숨겨져 있을 때 — 창을 숨길 때 부르는 바로 그 즉시 저장
    'sessionService.flushAllNow()',
    // A4 파트 3 씬 구성 편집 — 화면과 같은 Session.moveScene(맨 앞/뒤·끌어 옮기기·이름순 정렬의 단일 지점)
    's.moveScene(',
    // A4 파트 3 씬 이름 변경 — 화면과 같은 서비스(models/index 의 sceneStructureOps 배선 = SessionService.renameScene,
    // 다른 창 잠금·withLock·폴더 이동을 서비스가 지킨다). 변형 씬 renameInpaintScene 은 금지 이름에 걸리지 않는다.
    'structure.renameScene(',
    // A4 파트 5 프로젝트 조각 편집 — 그룹·조각을 더한 뒤 화면(PieceEditor reloadDB)과 같은 자동완성 사전 갱신(조각 이름 목록만 다시 읽음)
    'sessionService.reloadPieceLibraryDB(',
  ],
};

/** 금지 검사 한 파일 — 걸린 [정규식, 줄] 목록 */
function forbiddenHits(code: string, exceptions: readonly string[]): { re: string; line: string }[] {
  const strip = (line: string) => exceptions.reduce((l, expr) => l.split(expr).join(' '), line);
  // results.push 처럼 이 모듈이 새로 만든 배열에 담는 것은 허용 — 그 한 줄만 빼고 본다(종전 규칙 그대로)
  const lines = code.split('\n').filter((l) => !/\bresults\.push\(item\)/.test(l));
  const hits: { re: string; line: string }[] = [];
  for (const re of FORBIDDEN) {
    const hit = lines.find((l) => re.test(strip(l)));
    if (hit !== undefined) hits.push({ re: String(re), line: hit.trim() });
  }
  return hits;
}

/** 실제 앱에 잇지 않는 파일의 import 가 허용되는가 — 같은 폴더·src/shared·PURE_MODULES */
function importAllowed(fromFile: string, spec: string): boolean {
  if (spec.startsWith('./')) return true;
  const target = resolveModule(fromFile, spec);
  if (!target) return false;
  if (target.startsWith(SHARED_DIR + path.sep)) return true;
  return PURE_MODULES.includes(rel(target));
}

const agentFiles = () => fs.readdirSync(AGENT_DIR).filter((f) => /\.tsx?$/.test(f));

describe('폴더 소스 검사 — models/agent', () => {
  test('① 파일 목록', () => {
    expect(agentFiles().sort()).toEqual([...AGENT_FILES].sort());
    for (const f of RUNTIME_FILES) expect(AGENT_FILES).toContain(f);
  });

  test('② 금지 목록 — 쓰기·저장·삭제·세션 열기·목록 재구성·캐시 쓰기·되돌리기 기록·파괴적 함수·가져오기·생성을 부르거나 불러오지 않는다(실제 앱에 잇는 파일의 정확한 호출식만 예외)', () => {
    for (const f of agentFiles()) {
      const code = stripComments(read(path.join(AGENT_DIR, f)));
      const exceptions = ALLOWED_EXPRESSIONS[f] ?? [];
      for (const expr of exceptions) {
        expect({ file: f, expr, present: code.includes(expr) }).toEqual({ file: f, expr, present: true });
      }
      expect({ file: f, hits: forbiddenHits(code, exceptions) }).toEqual({ file: f, hits: [] });
    }
    // 예외 표는 실제 앱에 잇는 파일에만 있다
    for (const f of Object.keys(ALLOWED_EXPRESSIONS)) expect(RUNTIME_FILES).toContain(f);
  });

  test('③ 실제 앱에 잇는 파일이 불러오는 모듈은 고정 목록과 같다', () => {
    for (const f of RUNTIME_FILES) {
      const code = stripComments(read(path.join(AGENT_DIR, f)));
      const specs = Array.from(new Set(importsOf(code).map((r) => r.spec))).sort();
      expect({ file: f, specs }).toEqual({ file: f, specs: [...(RUNTIME_IMPORTS[f] ?? [])].sort() });
    }
  });

  test('④ 그 밖의 파일은 같은 폴더·src/shared·이름이 적힌 순수 모듈에서만 불러온다', () => {
    for (const f of agentFiles().filter((x) => !RUNTIME_FILES.includes(x))) {
      const file = path.join(AGENT_DIR, f);
      const bad = importsOf(stripComments(read(file)))
        .map((r) => r.spec)
        .filter((spec) => !importAllowed(file, spec));
      expect({ file: f, notAllowed: bad }).toEqual({ file: f, notAllowed: [] });
    }
  });

  test('④ 순수 모듈 목록은 실제로 쓰이고, 그 모듈들이 다시 불러오는 것도 순수(형식 전용·src/shared·목록 안)', () => {
    // 목록의 모듈이 지금 쓰이는가(낡은 줄 방지) — 폴더의 파일이 직접 쓰거나 목록의 다른 모듈이 쓴다
    const used = new Set<string>();
    const visit = (file: string) => {
      for (const r of importsOf(stripComments(read(file)))) {
        const t = resolveModule(file, r.spec);
        if (t && PURE_MODULES.includes(rel(t)) && !used.has(rel(t))) {
          used.add(rel(t));
          visit(t);
        }
      }
    };
    for (const f of agentFiles().filter((x) => !RUNTIME_FILES.includes(x))) visit(path.join(AGENT_DIR, f));
    expect(Array.from(used).sort()).toEqual([...PURE_MODULES].sort());
    // 순수 모듈의 값 import 는 목록 안·src/shared 뿐(형식 전용 import 와 TYPE_ONLY_BY_USAGE 는 지워지므로 통과)
    for (const m of PURE_MODULES) {
      const file = path.join(SRC_DIR, m);
      const code = stripComments(read(file));
      const typeOnly = TYPE_ONLY_BY_USAGE[m] ?? [];
      for (const r of importsOf(code)) {
        if (r.typeOnly) continue;
        const t = resolveModule(file, r.spec);
        const ok =
          (t !== undefined && (t.startsWith(SHARED_DIR + path.sep) || PURE_MODULES.includes(rel(t)))) ||
          typeOnly.some(([spec]) => spec === r.spec);
        expect({ module: m, spec: r.spec, ok }).toEqual({ module: m, spec: r.spec, ok: true });
      }
      for (const [spec, name, proof] of typeOnly) {
        // 그 이름이 대상 모듈에서 형식(interface·type)이고, 이 모듈에서는 형식 자리에만 쓰인다(값 자리 = `name.`·`name(`·`new name`)
        const target = resolveModule(file, spec)!;
        expect({ module: m, proof: read(target).includes(proof) }).toEqual({ module: m, proof: true });
        expect({ module: m, name, valueUse: new RegExp(`(\\bnew\\s+${name}\\b|\\b${name}\\s*[.(])`).test(code) }).toEqual({
          module: m,
          name,
          valueUse: false,
        });
      }
      // 순수 모듈은 appState·backend·서비스 객체를 쓰지 않는다(`interface ImageGenService` 같은 형식 이름은 통과)
      expect({ module: m, hit: /\bappState\b|\bbackend\s*\.|\b\w+Service\s*\./.test(code) }).toEqual({ module: m, hit: false });
    }
  });
});

describe('검사 장치 자체(대조)', () => {
  test('예외 표는 표에 없는 금지 이름을 막는다', () => {
    const exceptions = ['editScenesFields('];
    const strip = (line: string) => exceptions.reduce((l, expr) => l.split(expr).join(' '), line);
    const re = /\b(editScenesFields|setSceneField)\b/;
    expect(re.test(strip('editScenesFields(s, gen, keys, label, mutate)'))).toBe(false);
    expect(re.test(strip('setSceneField(s, scene, key, v, label)'))).toBe(true);
    expect(/sessionService/.test(['sessionService.isMirror('].reduce((l, e) => l.split(e).join(' '), 'sessionService.delete(x)'))).toBe(true);
  });

  test('보강한 금지 이름이 실제로 걸린다(대소문자 구멍·가져오기 호출·동적 불러오기·파괴적 함수)', () => {
    const hit = (line: string) => forbiddenHits(line, []).length > 0;
    expect(hit("import { SessionService } from '../SessionService';")).toBe(true);
    expect(hit("import { x } from '../ImageService';")).toBe(true);
    expect(hit('templateService.importSceneTemplate(a)')).toBe(true);
    expect(hit("const m = await import('../SessionService');")).toBe(true);
    expect(hit("require('..')")).toBe(true);
    expect(hit('backend.convertToWebp(a)')).toBe(true);
    expect(hit('backend.downloadImage(a)')).toBe(true);
    expect(hit('svc.emptyImageTrash()')).toBe(true);
    expect(hit('svc.purgeExpired()')).toBe(true);
    expect(hit('session.mergeSceneImages(a, b)')).toBe(true);
    expect(hit('lib.updatePresetField(a)')).toBe(true);
    // JS 의 import 문은 걸리지 않는다
    expect(hit("import { foo } from './agentActions';")).toBe(false);
    expect(hit("import type { Foo } from './agentActions';")).toBe(false);
  });

  test('허용 import: 폴더 밖 앱 모듈(backend 등)은 실제 앱에 잇는 파일이 아니면 걸린다', () => {
    const file = path.join(AGENT_DIR, 'agentRevision.ts');
    expect(importAllowed(file, '..')).toBe(false);
    expect(importAllowed(file, '../AppService')).toBe(false);
    expect(importAllowed(file, '../undoService')).toBe(false);
    expect(importAllowed(file, './agentReadShared')).toBe(true);
    expect(importAllowed(file, '../../../shared/agentPreview')).toBe(true);
    expect(importAllowed(file, '../comboMode')).toBe(true);
    expect(importAllowed(file, 'mobx')).toBe(false);
  });

  test('import 모으기 — 여러 줄·형식 전용·다시 내보내기·부수 효과', () => {
    const code = stripComments(
      [
        "import {",
        "  a,",
        "  b,",
        "} from './x';",
        "import type { T } from '../y';",
        "export type { U } from '../../z';",
        "export { v } from './w';",
        "import './side';",
        "export const k = 1; const s = 'from \\'./not\\'';",
      ].join('\n'),
    );
    expect(importsOf(code)).toEqual([
      { spec: './x', typeOnly: false },
      { spec: '../y', typeOnly: true },
      { spec: '../../z', typeOnly: true },
      { spec: './w', typeOnly: false },
      { spec: './side', typeOnly: false },
    ]);
  });

  test('주석 제거 — 글자열·템플릿·정규식 안의 // 와 /* 는 남기고 주석만 지운다(줄 수 유지)', () => {
    const src = [
      "const url = 'http://example'; // 주석 sessionService",
      'const t = `a // b ${x /* c */ + "//"} d`; /* 블록',
      '   sessionService */ const r = /[+/=]\\//g.test(s); // 끝',
      'const q = a / b / c; // 나눗셈',
      'return /\\/\\/x/.source; // 정규식',
    ].join('\n');
    const out = stripComments(src);
    expect(out.split('\n')).toHaveLength(5);
    expect(out).not.toMatch(/sessionService|주석|블록|끝|나눗셈|정규식/);
    expect(out).toContain("'http://example'");
    expect(out).toContain('`a // b ${x ');
    expect(out).toContain('+ "//"} d`');
    expect(out).toContain('/[+/=]\\//g.test(s)');
    expect(out).toContain('const q = a / b / c;');
    expect(out).toContain('/\\/\\/x/.source');
  });

  test('주석 제거 — 종전 방식(문자열 안의 // 를 주석으로 읽음)과 달리 글자열 뒤의 코드를 지우지 않는다', () => {
    const line = "const a = 'x//y'; backend.convertToWebp(a);";
    const old = line.replace(/(^|[^:])\/\/[^\n]*/g, '$1');
    expect(old).not.toContain('convertToWebp'); // 종전 방식은 금지 이름을 가린다
    expect(stripComments(line)).toContain('convertToWebp');
  });
});
