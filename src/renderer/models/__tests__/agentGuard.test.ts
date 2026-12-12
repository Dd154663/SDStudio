// AI 에이전트 — 폴더 소스 검사(models/agent). A4 파트 1 에서 agentReadTools.test.ts 에서 옮기고(뜻은 그대로) 보강했다.
//   ① 파일 목록 단언(폴더에 파일을 더하면 이 목록·아래 분류를 함께 고친다)
//   ② 금지 목록(쓰기·저장·삭제·세션 열기·목록 재구성·캐시 쓰기·되돌리기 기록·파괴적 함수·가져오기·생성) — **줄이지 않고 더하기만**
//   ③ 실제 앱에 잇는 파일(RUNTIME_FILES)만 「정확한 호출식」 예외 표 + 불러오는 모듈 목록 고정
//   ④ 그 밖의 파일은 같은 폴더·src/shared·이름이 적힌 순수 모듈(PURE_MODULES)에서만 불러온다(새 규칙)
//   ⑤ 주석 제거는 글자열·정규식·템플릿 글자를 아는 작은 토큰 읽기(stripComments) — 글자열 안의 `//` 를 주석으로 읽지 않는다
//   ⑥ (A5-1) ②③ 의 값은 fixtures/agentGuardRules.json 하나 — 61건 고정 사례(agentUnrecoverable.test.ts)가 같은 값으로 이름 검사를 잇는다.
//      실행기 import 는 모듈뿐 아니라 이름까지 고정, 조사 A 4-2 의 구멍은 「종전 목록엔 안 걸리고 지금은 걸린다」로 하나씩 증명
import fs from 'fs';
import path from 'path';
import guardRules from './fixtures/agentGuardRules.json';
import { AGENT_SERVER_INSTRUCTIONS } from '../../../main/agent/mcpProtocol';
import { endpointToolList } from '../agent/agentEndpoint';
import { AGENT_ACTIONS } from '../agent/agentReadTools';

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

type BindingTable = Record<string, { names: string[]; types: string[] }>;

/** import { … } from '…' 의 이름을 모듈별로 모은다(형식 전용은 types). count = 이 모양으로 읽은 import 문 수. */
function importBindingsOf(code: string): { table: BindingTable; count: number } {
  const table: BindingTable = {};
  const re = /\b(?:import|export)\s+(type\s+)?\{([^}]*)\}\s*from\s*['"]([^'"]+)['"]/g;
  let m: RegExpExecArray | null;
  let count = 0;
  while ((m = re.exec(code))) {
    count += 1;
    const row = (table[m[3]] ??= { names: [], types: [] });
    for (const raw of m[2].split(',')) {
      const item = raw.trim().replace(/\s+/g, ' ');
      if (!item) continue;
      if (m[1] || item.startsWith('type ')) row.types.push(item.replace(/^type /, ''));
      else row.names.push(item);
    }
  }
  for (const row of Object.values(table)) {
    row.names = Array.from(new Set(row.names)).sort();
    row.types = Array.from(new Set(row.types)).sort();
  }
  return { table, count };
}

/** JSON 의 고정 이름을 같은 모양으로 */
function pinnedBindings(file: string): BindingTable {
  const out: BindingTable = {};
  for (const r of RUNTIME_IMPORTS[file] ?? []) {
    out[r.spec] = { names: [...(r.names ?? [])].sort(), types: [...(r.types ?? [])].sort() };
  }
  return out;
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
  'agentCharacterPresetWrite.ts', // 프로젝트 캐릭터 프리셋 읽기·쓰기 character_preset_write(순수 — 대입은 실행기 applyCharacterPresetWrite 로만)
  'agentImageView.ts', // 묶음 5 파트 1 — 생성 이미지 보기 image_view·scene_read 의 images(순수 — 고르기·시트 나누기·격자·상한 셈, 읽기·그리기는 deps.imageView → 폴더 밖 models/agentImageViewApp.ts)
  'agentImageBin.ts', // 묶음 5 파트 2 — 이미지 휴지통 delete·trash_restore 의 target: image, scene_read 의 trash + names(순수 — 옮기기·되살리기는 실행기 openImageBin·bringBackImages, 목록은 deps.imageBin → 폴더 밖 models/agentImageTrashApp.ts)
  'agentImageMark.ts', // 묶음 5 파트 2 — 이미지 즐겨찾기·북마크 image_mark(순수 — 절대값 대입은 실행기 markImages 로만)
  'agentImageUse.ts', // 생성 이미지로 새것 만들기 image_derive(순수 — 복사·읽기·저장·등록은 실행기 makeImageCopies·variantRead·variantStore·variantAssign 로만)
  'agentMaskRects.ts', // 마스크 사각형 비율 → 원본 픽셀(순수 — 그리기는 폴더 밖 models/maskRectImage.ts)
  'agentImageAttach.ts', // 이미지 붙이기 image_attach(순수 — 읽기·저장·대입은 실행기 imageAttachRead·imageAttachStore·imageAttachAssign 로만)
  'agentImageAttachVariant.ts', // inpaint_image — 변형 씬의 원본 이미지·마스크·Focused 영역(순수 — 살피기·저장·대입은 실행기 variantAttachInspect·variantAttachStoreImage·variantAttachStoreMask·variantAttachAssign 로만)
  'agentComboEdit.ts',
  'agentConfirm.ts',
  'agentEndpoint.ts',
  'agentGate.ts',
  'agentPermission.ts',
  'agentPieceEdit.ts',
  'agentPieceBin.ts', // 조각 휴지통 — delete·trash_restore 의 target: piece 갈래와 piece_list 의 trash(순수 — 보내기·되살리기는 실행기 binPiece·bringBackPieces, 읽기는 deps.pieceBin 으로만)
  'agentPresetArrange.ts',
  'agentPresetBin.ts', // 사전 세팅·캐릭터 프리셋 휴지통 — delete·trash_restore 의 target: preset·character_preset 갈래와 preset_read 의 trash(순수 — 보내기·되살리기는 실행기 binPresets·binCharacterPresets·bringBackPresets, 읽기는 deps.presetBin 으로만)
  'agentPresetEdit.ts',
  'agentProjectList.ts', // 묶음 3 — 작업 공간 읽기 project_list(순수 — 스냅숏은 deps.projectList, 잠금은 deps.projectOpenElsewhere 로만)
  'agentProjectOpen.ts', // 묶음 3 — 이 창의 프로젝트 바꾸기 project_open(순수 — 전환은 deps.openProject 로만)
  'agentProjectCreate.ts', // 묶음 3 파트 3-5a — 프로젝트 만들기·이미지 미포함 복제(순수 — 만들기는 실행기의 createProject·duplicateProjectShallow 로만)
  'agentProjectDeepCopy.ts', // 묶음 3 파트 3-6 — 이미지 포함 복제의 모양·여유 공간 판정·문구(순수 — 복사는 실행기의 duplicateProjectDeep 로만)
  'agentJobs.ts', // 묶음 3 파트 3-6 — 긴 작업 읽기·중단 도구 job_status·job_cancel(순수 — 등록부는 deps.jobs, 상태는 폴더 밖 agentJobsApp.ts)
  'agentProjectFolder.ts', // 묶음 3 — 프로젝트 폴더 정리(순수 — 실제 조작은 실행기의 applyProjectFolder 로만)
  'agentProjectBin.ts', // 휴지통이 있는 삭제 1단계 — delete·trash_restore 의 target: project 갈래(순수 — 보내기·되살리기는 실행기 binProjects·bringBackProjects 로만)
  'agentProjectBatch.ts', // 묶음 3 파트 3-7 — 여러 개 만들기(순수 — 축 읽기는 실행기의 projectBatchAxes, 만들기는 batchCreateProjects 로만)
  'agentPromptReplace.ts', // A4 파트 7 — 모두 바꾸기(순수 — 실행기 replaceAcross 로만 고침)
  'agentPromptSearch.ts',
  'agentPromptTools.ts',
  'agentQueueEdit.ts', // 묶음 4 — 생성 예약 넣기·빼기 queue_edit(순수 — 큐는 deps.queueOps, 실제 조작은 폴더 밖 models/agentQueueApp.ts)
  'agentQueueRun.ts', // 시작 도구 묶음 — 생성 큐 시작·멈춤 queue_run(순수 — 큐는 deps.queueRunOps, 실제 조작은 폴더 밖 models/agentQueueRunApp.ts)
  'agentReadShared.ts',
  'agentReadTools.ts',
  'agentRevision.ts',
  'agentRevisionMemory.ts', // 에이전트에게 내준 개정 번호의 기억("last_read" — 순수, 메모리 전용 모듈 상태)
  'agentRuntime.ts',
  'agentSceneArrange.ts',
  'agentSceneDelete.ts', // 덩어리 1 파트 1-3 — 씬 휴지통 보내기(순수 — 실행기 openSceneBin 으로만)
  'agentSceneEdit.ts',
  'agentSceneRename.ts',
  'agentSceneWrite.ts', // 생성 씬 내용 통째로 쓰기 scene_write(순수 — 계산은 models/sceneContentWrite, 대입은 실행기 applySceneContents 로만)
  'agentSceneTrash.ts', // 덩어리 1 파트 1-3 — 씬 휴지통 읽기·되살리기(순수 — 읽기는 deps.sceneBin, 되살리기는 실행기 bringBackScene 으로만)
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

// 금지 이름·실제 앱에 잇는 파일의 import(모듈과 이름)·정확한 호출식 예외는 fixtures/agentGuardRules.json 이 단일 출처다
// (A5-1 — 61건 고정 사례 agentUnrecoverable.test.ts 가 같은 값을 읽는다. __tests__ 아래 .ts 는 jest 가 테스트로 읽어 JSON 으로 둔다).
interface RuleForbidden {
  re: string;
  flags: string;
  added?: string;
  why?: string;
}
interface RuleImport {
  spec: string;
  names?: string[];
  types?: string[];
  why?: string;
}
const RULES = guardRules as unknown as {
  forbidden: RuleForbidden[];
  runtimeImports: Record<string, RuleImport[]>;
  allowedExpressions: Record<string, { expr: string; why?: string }[]>;
};

/** 실제 앱에 잇는 파일이 불러오는 모듈과 이름(고정 — 새 모듈·이름을 들이면 JSON 에 이유와 함께 더한다) */
const RUNTIME_IMPORTS: Record<string, readonly RuleImport[]> = RULES.runtimeImports;

/**
 * 실제 앱에 잇지 않는 파일이 폴더 밖에서 불러와도 되는 순수 모듈(src 기준 경로). 같은 폴더와 src/shared 는 따로 허용.
 * 순수 = 불러오는 것이 다시 이 목록·src/shared·형식 전용 import 뿐(아래 테스트가 따라가며 확인 — backend·서비스·appState 를 끌어오지 않음).
 */
const PURE_MODULES = [
  'renderer/backends/imageGen.ts', // 열거형·해상도 표·인터페이스(값 import 는 아래 TYPE_ONLY_BY_USAGE 하나)
  'renderer/backends/genVendors/naiModelCapabilities.ts', // 모델 표·V5 판정·V5 샘플러·V5M 고정값·1MP 상수(묶음 4 파트 5 — preset_edit 의 settings·해상도 판정을 화면과 같은 값으로, 불러오는 것 = imageGen)
  'renderer/models/modelSamplingProfiles.ts', // 모델 계열별 샘플링 프로필(묶음 4 파트 5 — preset_edit 의 settings 가 화면 setWorkflowField 와 같은 setPresetSamplingField 로 대입, 불러오는 것 = imageGen)
  'renderer/models/appliedCharacterPreset.ts', // 적용 중인 캐릭터 프리셋 이름 appliedCharacterPresetNamesOf(화면의 appliedCharacterPresetNames 와 같은 함수 — 형식 import 뿐)
  'renderer/models/Tags.ts', // 형식만
  'renderer/models/artistTags.ts', // 작가 태그 글자 규칙
  'renderer/models/batchCreatePlan.ts', // 일괄 생성의 조합·이름 규칙(묶음 3 파트 3-7 — 사람의 일괄 생성 탭과 project_batch_create 가 함께 쓰는 단일 출처, 불러오는 것 없음)
  'renderer/models/comboMode.ts', // 조합 모드 판정(불러오는 것 없음)
  'renderer/models/comboSlotOps.ts', // 조합 구조 계산(A4 파트 2 — 화면의 조합 에디터와 scene_slots_edit 가 함께 쓰는 단일 출처)
  'renderer/models/comboPieceDuplicate.ts', // 조각 복제 계획(comboSlotOps 가 불러옴)
  'renderer/models/copyName.ts', // 「X 복사본」 이름 규칙(comboPieceDuplicate·scene_manage 의 복제 — nameInput 에서 옮김)
  'renderer/models/nameRules.ts', // 이름 검사 validateName(A4 파트 3 — 화면과 같은 함수, nameInput 에서 옮김)
  'renderer/models/pieceLibraryOps.ts', // 조각 그룹·조각 추가의 처음 값·자리·이름 규칙(A4 파트 5 — 화면의 조각 편집 창과 piece_edit 가 함께 쓰는 단일 출처)
  'renderer/models/presetArrange.ts', // 사전 세팅 추가·복제·이름 규칙(A4 파트 4 — 화면의 사전 세팅 편집기와 preset_manage 가 함께 쓰는 단일 출처)
  'renderer/models/promptAutocomplete.ts', // 자동완성 낱말 다듬기
  'renderer/models/promptCommentSyntax.ts', // 주석 문법
  'renderer/models/promptFind.ts', // 찾기 일치(A4 파트 6 prompt_search 의 text 방식 — 화면의 「이 칸에서 찾기」와 같은 함수, 불러오는 것 = promptTagMatch)
  'renderer/models/promptTagMatch.ts', // 태그 통째 일치·알맹이 치환·구획 단어(A4 파트 8 — 화면의 「정확 일치」와 prompt_search·prompt_replace 의 tag 방식이 함께 쓰는 단일 출처)
  'renderer/models/promptWeightSyntax.ts', // 가중치 문법(artistTags·promptAutocomplete 가 불러옴)
  'renderer/models/sceneContentWrite.ts', // 생성 씬 내용 통째로 쓰기의 바뀌는가 판정·대입·작성 방식 검사 목록(scene_write 의 준비 단계와 실행기가 함께 쓰는 단일 출처, 불러오는 것 = comboSlotOps)
  'renderer/models/sampleCount.ts', // 생성 개수 범위 1~99(묶음 4 queue_edit 의 count — 화면 생성 개수 입력과 같은 상수, 형식 import 뿐)
  'renderer/models/sceneArrange.ts', // 씬 목록 구조 계산(A4 파트 3 — 새 씬 처음 값·이름순·변형 씬 이름 검사의 단일 출처)
  'renderer/models/focusedInpaint.ts', // Focused 영역 규칙(클램프·안쪽 사각형·맥락 여백 — inpaint_image focus 가 화면 편집기와 같은 clampFocusRect·innerContextRect 로, 불러오는 것 없음)
  'renderer/models/focusedInpaintEditor.ts', // Focused 키가 있는 프리셋인가·지금 사각형(presetSupportsFocus·presetFocusRect — 화면 편집기와 같은 판정, 불러오는 것 = focusedInpaint)
  'renderer/models/attachedImageName.ts', // 붙인 이미지의 원래 이름(srcName — 읽기의 source·image_attach 가 적는 값, import 없음)
  'renderer/models/imageOrderSort.ts', // 결과 파일 이름의 생성 시각·최신순(묶음 5 파트 1 image_view 의 pick — 화면 「보기 순서」와 같은 규칙, 불러오는 것 없음)
  'renderer/models/trashList.ts', // 폴더 이름 비교 trashSlotCompareKey(sceneArrange 가 불러옴 — 의존성 없는 리프)
];

/**
 * 값 import 모양이지만 그 파일에서 형식 자리에만 쓰여 컴파일 때 지워지는 것(isolatedModules 도 파일 안의 쓰임으로 지운다).
 * 파일 → [모듈, 이름, 그 이름이 형식임을 확인할 글]. 확인 글이 대상 모듈에 없으면 실패.
 */
const TYPE_ONLY_BY_USAGE: Record<string, readonly [string, string, string][]> = {
  'renderer/backends/imageGen.ts': [['../models/types', 'CharacterPosition', 'export interface CharacterPosition']],
};

/** 금지 목록(②) — 이 폴더 전체. 줄이지 않는다(예외는 RUNTIME 파일의 정확한 호출식만). 값은 fixtures/agentGuardRules.json. */
const FORBIDDEN: readonly RegExp[] = RULES.forbidden.map((r) => new RegExp(r.re, r.flags));

/** A5-1 전의 금지 목록(구멍을 막은 증명에서 「종전에는 안 걸렸다」를 보이는 데만 쓴다) */
const FORBIDDEN_BEFORE_A5: readonly RegExp[] = RULES.forbidden.filter((r) => r.added === undefined).map((r) => new RegExp(r.re, r.flags));

/** 실제 앱에 잇는 파일별 「정확한 호출식」 예외 표(설명은 JSON 의 allowedExpressionsAbout) */
const ALLOWED_EXPRESSIONS: Record<string, readonly string[]> = Object.fromEntries(
  Object.entries(RULES.allowedExpressions).map(([f, list]) => [f, list.map((x) => x.expr)]),
);

/** 금지 검사 한 파일 — 걸린 [정규식, 줄] 목록 */
function forbiddenHits(
  code: string,
  exceptions: readonly string[],
  list: readonly RegExp[] = FORBIDDEN,
): { re: string; line: string }[] {
  const strip = (line: string) => exceptions.reduce((l, expr) => l.split(expr).join(' '), line);
  // results.push 처럼 이 모듈이 새로 만든 배열에 담는 것은 허용 — 그 한 줄만 빼고 본다(종전 규칙 그대로)
  const lines = code.split('\n').filter((l) => !/\bresults\.push\(item\)/.test(l));
  const hits: { re: string; line: string }[] = [];
  for (const re of list) {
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
      expect({ file: f, specs }).toEqual({ file: f, specs: (RUNTIME_IMPORTS[f] ?? []).map((r) => r.spec).sort() });
    }
  });

  test('③ 실제 앱에 잇는 파일은 모듈마다 정해진 이름만 불러온다(같은 모듈에서 이름을 하나 더 불러와도 실패 — A5-1)', () => {
    for (const f of RUNTIME_FILES) {
      const code = stripComments(read(path.join(AGENT_DIR, f)));
      // 모든 import 가 { … } 모양이어야 이름을 셀 수 있다(기본·전체 불러오기·부수 효과 import 는 새 모양 — 표를 먼저 넓힌다)
      expect({ file: f, braced: importBindingsOf(code).count }).toEqual({ file: f, braced: importsOf(code).length });
      expect({ file: f, bindings: importBindingsOf(code).table }).toEqual({ file: f, bindings: pinnedBindings(f) });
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

  // A5-1: 조사 A 4-2 가 정규식 대조로 찾은 구멍 — 종전 목록에는 안 걸리고(구멍이 있었음) 지금 목록에는 걸린다(막았음)
  const A5_HOLES: [string, string][] = [
    ['씬 휴지통 이동을 서비스에서 직접(sceneStructureOps — 실행기가 이미 불러옴)', 'await structure.moveSceneToTrash(s, scene);'],
    ['씬 되살리기를 서비스에서 직접(기록 없이)', 'await structure.restoreScene(s, slot);'],
    ['씬 삭제 기록 시작', 'const rec = beginSceneDelete(s);'],
    ['씬 삭제 recorder 의 휴지통 이동', 'await rec.trash(scene);'],
    ['이미지 삭제 기록 시작', 'const rec = beginImageDelete(s);'],
    ['이미지 삭제(기록)', 'await deleteImageFilesRecorded(s, paths, scene);'],
    ['사전 세팅 삭제(확인 창 + 되돌리기뿐 — 닫힘)', 's.removePreset(type, name);'],
    ['로컬 캐릭터 프리셋 삭제(닫힘)', 'cur.removeCharacterPreset(name);'],
    ['작가 삭제(영구)', 'artistLibraryService.deleteArtist(id);'],
    ['전역 조각 그룹 삭제', 'globalPieceService.deleteLibrary(name);'],
    ['프로젝트 삭제 흐름', 'await runProjectTrashDelete(name);'],
    ['프로젝트 삭제(기록)', 'await deleteProjectRecorded(name);'],
    ['글로벌 삭제 준비', "const p = prepareGlobalDelete('presets', ids);"],
    ['토큰 프리셋 삭제(영구)', 'await loginService.deleteTokenProfile(id);'],
    ['씬 휴지통 되살리기(기록) — 다음 파트에서 정확한 호출식 예외로 연다', 'await restoreSceneFromTrashRecorded(s, slot);'],
    ['이미지 휴지통 되살리기(기록) — 다음 파트에서 정확한 호출식 예외로 연다', 'await restoreTrashImagesRecorded(s, scene, names);'],
    ['서비스 이름 — 작가 라이브러리', 'const a = artistLibraryService.list;'],
    ['서비스 이름 — 글로벌 캐릭터', 'const c = globalCharacterPresetService.list();'],
    ['서비스 이름 — 전역 조각(읽기 배선 밖)', 'await globalPieceService.load();'],
    ['서비스 이름 — 토큰', 'const t = loginService.profiles;'],
    ['서비스 이름 — 이미지 목록(순서·순위 쓰기)', 'gameService.applyRanking(s, scene, snap);'],
    ['서비스 이름 — 불러오기 줄', "import { artistLibraryService } from '..';"],
    ['변형 씬 이미지 칸 업로드 — 바깥 파일(E28b)','await uploadVariantImageRecorded(s, scene, files);'],
    ['로컬 캐릭터 프리셋 기록(C5)', 'editCharacterPresets(s, label, () => {});'],
    ['바깥 파일 가져오기 입구(C7·C11)', 'handleFile(file);'],
    ['외부 편집기(backend — E30)', 'await backend.openImageEditor(path);'],
    ['설정 파일 백업 후 초기화(backend — D1)', 'await backend.backupFailedConfig();'],
  ];
  test.each(A5_HOLES)('A5-1 구멍: %s', (_name, line) => {
    expect({ line, before: forbiddenHits(line, [], FORBIDDEN_BEFORE_A5).length > 0 }).toEqual({ line, before: false });
    expect({ line, now: forbiddenHits(line, []).length > 0 }).toEqual({ line, now: true });
  });

  // 묶음 3 파트 3-1: 프로젝트·사본·씬 템플릿 만들기와 폴더 조작 원본 — 도구를 붙이기 전에 직접 호출 길을 막는다.
  // (서비스 객체 이름은 이미 금지지만, deps 로 건네받은 손잡이의 메서드 호출은 종전 목록에 걸리지 않았다)
  const B3_HOLES: [string, string][] = [
    ['템플릿으로 프로젝트 만들기', 'await projects.createSessionFromProjectTemplate(id, name);'],
    ['프로젝트 템플릿 쪽 만들기 입구', 'await tpl.createFromTemplate(id, name);'],
    ['템플릿으로 여러 개 만들기', 'await projects.batchCreateFromTemplate(opts);'],
    ['이미지 미포함 복제', 'await projects.cloneSessionShallow(src, name);'],
    ['이미지 포함 복제', 'await projects.duplicateSessionDeep(src, name);'],
    ['물리 폴더 등록', 'await projects.ensureWorkspaceProject(name);'],
    ['프로젝트(씬 템플릿 포함) 이름 변경 — 되돌리기 없음', 'await projects.renameProject(a, b);'],
    ['씬 템플릿 만들기(서비스 안에서 이름 입력 창을 띄움)', 'await tpl.createSceneTemplate(session);'],
    ['빈 씬 템플릿 만들기(만든 뒤 연다)', 'await tpl.createEmptySceneTemplate();'],
    ['숨김 템플릿 지정', 'await tpl.designateHiddenTemplate(name);'],
    ['폴더 만들기 원본(기록 없음)', 'await projects.createFolder(path);'],
    ['폴더 이름 변경 원본', 'await projects.renameFolder(a, b);'],
    ['폴더 이동 원본(다른 창 잠금이면 말없이 돌아옴)', 'await projects.moveToFolder(name, folder);'],
    ['폴더 색 원본', 'projects.setFolderColor(folder, color);'],
    ['폴더 순서 원본', 'projects.setFolderOrder(order);'],
    ['즐겨찾기 원본', 'projects.toggleFavorite(name);'],
    ['폴더 기본 템플릿 지정', 'tpl.setFolderTemplate(folder, id);'],
  ];
  const FORBIDDEN_BEFORE_B3: readonly RegExp[] = RULES.forbidden
    .filter((r) => r.added !== 'B3-1')
    .map((r) => new RegExp(r.re, r.flags));
  test.each(B3_HOLES)('묶음 3 파트 3-1 구멍: %s', (_name, line) => {
    expect({ line, before: forbiddenHits(line, [], FORBIDDEN_BEFORE_B3).length > 0 }).toEqual({ line, before: false });
    expect({ line, now: forbiddenHits(line, []).length > 0 }).toEqual({ line, now: true });
  });

  test('묶음 3 파트 3-1: 기록 래퍼 이름은 새 금지 이름에 걸리지 않는다(뒤 파트가 정확한 호출식 예외 없이 쓸 수 있는지는 그 파트에서 확인)', () => {
    const b3 = RULES.forbidden.filter((r) => r.added === 'B3-1').map((r) => new RegExp(r.re, r.flags));
    expect(b3).toHaveLength(2);
    for (const line of [
      'createFolderRecorded(path);',
      'await moveToFolderRecorded(name, folder);',
      'setFolderColorRecorded(folder, color);',
      'setFolderOrderRecorded(order);',
      'toggleFavoriteRecorded(name);',
    ]) {
      expect({ line, hit: forbiddenHits(line, [], b3).length > 0 }).toEqual({ line, hit: false });
    }
  });

  test('A5-1: 읽기 배선의 정확한 호출식(gameService.getOutputs·globalPieceService.library)만 열리고, 같은 서비스의 다른 호출은 걸린다', () => {
    const ex = ALLOWED_EXPRESSIONS['agentRuntime.ts'];
    expect(forbiddenHits('getOutputs: (s, c) => gameService.getOutputs(s, c) ?? [],', ex)).toEqual([]);
    expect(forbiddenHits('globalPieceLibrary: () => globalPieceService.library,', ex)).toEqual([]);
    expect(forbiddenHits('gameService.refreshList(s, c);', ex).length).toBeGreaterThan(0);
    expect(forbiddenHits('globalPieceService.deleteLibrary(n);', ex).length).toBeGreaterThan(0);
  });

  test('A5-1: 이름 고정 — 같은 모듈에서 이름을 하나 더 불러오거나 같은 모듈을 한 줄 더 불러오면 고정 목록과 달라진다', () => {
    const pinned = pinnedBindings('agentWriteRuntime.ts');
    const base = importBindingsOf(
      stripComments("import { backend, sceneStructureOps, sessionService, workFlowService } from '..';"),
    ).table['..'];
    expect(base).toEqual(pinned['..']);
    const extraName = importBindingsOf(
      stripComments("import { artistLibraryService, backend, sceneStructureOps, sessionService, workFlowService } from '..';"),
    ).table['..'];
    expect(extraName).not.toEqual(pinned['..']);
    const extraLine = importBindingsOf(
      stripComments(
        [
          "import { backend, sceneStructureOps, sessionService, workFlowService } from '..';",
          "import { loginService } from '..';",
        ].join('\n'),
      ),
    ).table['..'];
    expect(extraLine).not.toEqual(pinned['..']);
    // 형식 전용·as·여러 줄도 같은 표로 읽는다
    expect(
      importBindingsOf(stripComments("import {\n  a,\n  type B,\n} from './x';\nimport type { C } from './x';\nimport { v4 as uuidv4 } from 'uuid';")).table,
    ).toEqual({ './x': { names: ['a'], types: ['B', 'C'] }, uuid: { names: ['v4 as uuidv4'], types: [] } });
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

// ── 통폐합으로 없앤 도구 이름(2026-12-04 통폐합 1군) ──
// scene_detail·prompt_preview·trash_list 는 scene_read 의 인자로, project_duplicate 는 project_create 의 인자로 합쳤다(별칭 없음).
// 옛 이름이 도구 목록·서버 안내문·에이전트 코드의 글자(문구·결과·기록 값)에 남으면 호스트 모델이 없는 도구를 부르게 된다.
// 주석에는 이력으로 남아도 된다(stripComments 로 뺀 뒤 본다). 식별자(sceneDetailMany·SCENE_DETAIL_NAMES_MAX 등)는 걸리지 않게 밑줄 이름 그대로만 잡는다.

// 2026-12-12 이름 정리 — 옛 이름 아홉(project_manage·scene_read·preset_read·prompt_insert·scene_prompt_edit·scene_manage·preset_manage·scene_slots_edit·image_derive 의 앞 이름)도 남기지 않는다.
// 이 파일이 일괄 치환에 다시 걸리지 않게 두 조각으로 적는다.
const REMOVED_TOOL_NAMES = [
  'scene_detail',
  'prompt_preview',
  'trash_list',
  'project_duplicate',
  'project_' + 'folder',
  'scene_' + 'list',
  'preset_' + 'detail',
  'batch_' + 'insert',
  'scene_' + 'edit',
  'scene_' + 'arrange',
  'preset_' + 'arrange',
  'combo_' + 'edit',
  'image_' + 'use',
] as const;
const REMOVED_TOOL_PATTERN = new RegExp(`\\b(${REMOVED_TOOL_NAMES.join('|')})\\b`, 'g');
const removedNameHits = (code: string) => Array.from(new Set(Array.from(code.matchAll(REMOVED_TOOL_PATTERN)).map((m) => m[1])));

/** 검사 대상: models/agent/*.ts, models/agent*App.ts, models/agentActivity.ts, main/agent/*.ts */
function removedNameScanFiles(): string[] {
  const inDir = (dir: string, keep: (f: string) => boolean) =>
    fs.readdirSync(dir).filter((f) => keep(f)).map((f) => path.join(dir, f));
  return [
    ...inDir(AGENT_DIR, (f) => /\.ts$/.test(f)),
    ...inDir(MODELS_DIR, (f) => /^agent.*App\.ts$/.test(f) || f === 'agentActivity.ts'),
    ...inDir(path.join(SRC_DIR, 'main', 'agent'), (f) => /\.ts$/.test(f)),
  ];
}

describe('통폐합 1군에서 없앤 도구 이름이 남지 않는다', () => {
  test('도구 목록(tools/list — desktop)의 JSON 에 없다', () => {
    const json = JSON.stringify(endpointToolList(AGENT_ACTIONS, 'desktop'));
    expect(removedNameHits(json)).toEqual([]);
    // 묶음 4 에서 queue_edit 하나를 더해 28, 시작 도구 묶음에서 queue_run 하나를 더해 29
    // image_derive(생성 이미지로 새것 만들기)를 더해 32
    expect(AGENT_ACTIONS.defs).toHaveLength(33);
  });

  test('서버 안내문에 없다', () => {
    expect(removedNameHits(AGENT_SERVER_INSTRUCTIONS)).toEqual([]);
  });

  test('에이전트 코드(주석을 뺀 글자)에 없다 — models/agent·models/agent*App·agentActivity·main/agent', () => {
    const files = removedNameScanFiles();
    // 검사 대상이 실제로 잡힌다(빈 목록으로 통과하지 않게)
    expect(files.some((f) => f.endsWith(`${path.sep}agentReadTools.ts`))).toBe(true);
    expect(files.some((f) => f.endsWith(`${path.sep}agentProjectDeepCopyApp.ts`))).toBe(true);
    expect(files.some((f) => f.endsWith(`${path.sep}agentActivity.ts`))).toBe(true);
    expect(files.some((f) => f.endsWith(`${path.sep}mcpProtocol.ts`))).toBe(true);
    for (const f of files) {
      expect({ file: path.relative(SRC_DIR, f), hits: removedNameHits(stripComments(read(f))) }).toEqual({ file: path.relative(SRC_DIR, f), hits: [] });
    }
  });

  test('대조: 글자열 안의 옛 이름은 잡고, 주석 안·식별자는 잡지 않는다', () => {
    expect(removedNameHits(stripComments("const t = '그 이름들로 scene_detail 을 다시 부르세요';"))).toEqual(['scene_detail']);
    expect(removedNameHits(stripComments("const k = `${'x'}project_duplicate`;"))).toEqual(['project_duplicate']);
    expect(removedNameHits(stripComments('// 옛 trash_list\nconst a = 1; /* 옛 prompt_preview */'))).toEqual([]);
    expect(removedNameHits('sceneDetailMany(SCENE_DETAIL_NAMES_MAX, PROMPT_PREVIEW_MAX_LIMIT, TRASH_LIST_MAX_LIMIT)')).toEqual([]);
  });
});

// 2026-12-05 — NovelAI 가 생성 API 설명에 「개별 생성은 사람의 행동으로」 권고와 서드파티 미지원을 적었다. 그에 맞춘 안내 한 단락:
// 생성을 시작하는 도구가 없다는 것, 다른 길로 대신 생성하지 말 것, NovelAI 지원에 문의하지 말 것. 생성을 시작하는 도구를 더하게 되면
// 이 단락과 첫 확인을 함께 고친다(그냥 지우지 않는다).
// 시작 도구 묶음(2026-12-06): 생성을 시작하는 도구 queue_run 을 더했다 — 첫 확인을 「자동 모드이고 사용자가 켜 두었을 때만, 아니면 사용자가 시작」으로 바꿨다.
describe('서버 안내문의 생성·문의 안내', () => {
  test('생성은 사용자가 켜 둔 경우의 queue_run 말고는 사용자가 시작하고, NovelAI 지원에 문의하지 않는다는 단락이 있다', () => {
    expect(AGENT_SERVER_INSTRUCTIONS).toContain('queue_run works only in 「전체 허용」 and if the user enabled it in SDStudio; otherwise the user starts it');
    expect(AGENT_SERVER_INSTRUCTIONS).toContain('queue_edit waits for user approval; do not call again');
    expect(AGENT_SERVER_INSTRUCTIONS).toContain('never contact NovelAI support');
    expect(AGENT_SERVER_INSTRUCTIONS).toContain('unofficial tool that NovelAI does not support');
  });

  test('대조: 생성 종류(generate)의 도구는 queue_run 하나뿐이다', () => {
    expect(AGENT_ACTIONS.defs.filter((d) => d.kind === 'generate').map((d) => d.name)).toEqual(['queue_run']);
  });
});
