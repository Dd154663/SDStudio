// AI 에이전트 A5-1 — 「지키는 장치」: 사용자 데이터를 없애거나 덮어쓰는 동작 61건(2026-11-24 조사)을 지금 코드에 다시 대조한
// 고정 사례(fixtures/unrecoverableActions.json)로 다섯 가지를 고정한다.
//   ① 계산 고정 — 행의 속성을 관문 closedReasonFor 에 넣은 결과 = expect(데스크톱·Android 각각)
//   ② 등록 일치 — tool 이 있는 행은 등록부의 그 정의와 속성이 같다. 삭제·되살릴 길이 되돌리기가 아닌 도구는 반드시 어느 행이 가리킨다
//   ③ 이름 검사 연결 — 닫힌 행의 「파일#이름」이 실행기(실제 앱에 잇는 두 파일)가 닿는 모듈에 있으면 그 이름은 금지 이름에 걸린다
//      (금지 이름·실행기 import 는 agentGuard.test.ts 와 같은 값 — fixtures/agentGuardRules.json)
//   ④ 분류표 연결 — agentCoverage.json 의 later A5·A6 줄은 표의 어느 행을 가리키거나 「61건 밖」 사유를 가진다
//   ⑤ 행이 낡지 않게 — entry 의 파일이 있고 그 소스에 이름이 정의(#)·호출(@)로 나온다
import fs from 'fs';
import path from 'path';
import {
  ACTION_EXCEPTION_LABELS,
  ACTION_KINDS,
  ACTION_RECOVERIES,
  ActionException,
  ActionKind,
  ActionRecovery,
  AgentPlatform,
} from '../agent/agentActions';
import {
  CLOSED_REASON_ANDROID_OS_TRASH,
  CLOSED_REASON_BAD_RECOVERY,
  CLOSED_REASON_CONFIRM_UNDO,
  CLOSED_REASON_RECOVERY_NONE,
  closedReasonException,
  closedReasonFor,
  staticClosedReason,
} from '../agent/agentGate';
import { AGENT_ACTIONS } from '../agent/agentReadTools';
import table from './fixtures/unrecoverableActions.json';
import guardRules from './fixtures/agentGuardRules.json';
import coverage from './fixtures/agentCoverage.json';

const SRC_DIR = path.join(__dirname, '..', '..', '..');
const AGENT_DIR = path.join(__dirname, '..', 'agent');
const read = (file: string) => fs.readFileSync(file, 'utf-8').replace(/\r\n/g, '\n');
const rel = (file: string) => path.relative(SRC_DIR, file).split(path.sep).join('/');

// ── 표 ──

type PlatformPair<T> = { desktop: T; android: T };
interface Row {
  id: string;
  grade: string;
  title: string;
  entry: string[];
  auto?: true;
  kind?: ActionKind;
  humanConfirm?: boolean;
  recovery?: PlatformPair<ActionRecovery>;
  exception?: ActionException;
  expect?: PlatformPair<string>;
  tool?: string;
  /** tool 의 recovery 가 입력에 따라 갈리는 함수일 때 — 이 행의 동작이 되는 입력(정의의 parse 에 넣어 recovery 를 계산한다, 2026-12-12) */
  toolArgs?: unknown;
  coverage?: string[];
  note?: string;
  added?: string;
}
const ROWS = (table as unknown as { rows: Row[] }).rows;
const OUTSIDE = (table as unknown as { coverageOutside: { reasons: Record<string, string> } }).coverageOutside.reasons;
const PLATFORMS: AgentPlatform[] = ['desktop', 'android'];
const ROW_KEYS = new Set(['id', 'grade', 'title', 'entry', 'auto', 'kind', 'humanConfirm', 'recovery', 'exception', 'expect', 'tool', 'toolArgs', 'coverage', 'note', 'added']);

/** 조사 원문의 61건(A·B·D 는 이번에 번호를 붙임) + 조사 ④ 의 자동 영구 삭제 중 사용자 데이터(6 = 자동 WebP 는 E31 행) */
const SURVEY_IDS = [
  ...Array.from({ length: 7 }, (_, i) => `A${i + 1}`),
  ...Array.from({ length: 4 }, (_, i) => `B${i + 1}`),
  ...Array.from({ length: 15 }, (_, i) => `C${i + 1}`),
  ...Array.from({ length: 2 }, (_, i) => `D${i + 1}`),
  ...Array.from({ length: 33 }, (_, i) => `E${i + 1}`),
];
const SURVEY_AUTO_IDS = ['AUTO1', 'AUTO2', 'AUTO3', 'AUTO4', 'AUTO5', 'AUTO7'];
const baseId = (id: string) => id.replace(/[a-z]$/, '');

interface EntryRef {
  file: string;
  name: string;
  /** # = 그 파일에 정의 / @ = 그 파일에서 부름 */
  mark: '#' | '@';
}
function parseEntry(e: string): EntryRef {
  const m = /^((?:renderer|main|shared)\/[\w./-]+\.tsx?)([#@])(\w+)$/.exec(e);
  if (!m) throw new Error(`entry 모양이 아닙니다: ${e}`);
  return { file: m[1], name: m[3], mark: m[2] as '#' | '@' };
}

// ── 관문 사유 → 키 ──

const REASON_KEY = new Map<string, string>([
  [CLOSED_REASON_RECOVERY_NONE, 'recovery-none'],
  [CLOSED_REASON_CONFIRM_UNDO, 'confirm-undo'],
  [CLOSED_REASON_ANDROID_OS_TRASH, 'android-os-trash'],
  [CLOSED_REASON_BAD_RECOVERY, 'bad-recovery'],
  ...(Object.keys(ACTION_EXCEPTION_LABELS) as ActionException[]).map(
    (e) => [closedReasonException(e), `exception:${e}`] as [string, string],
  ),
]);
const verdictKey = (reason: string | null) => (reason === null ? 'open' : `closed:${REASON_KEY.get(reason) ?? `모르는 사유 ${reason}`}`);

// ── 금지 이름·실행기 import(agentGuard.test.ts 와 같은 값) ──

const RULES = guardRules as unknown as {
  forbidden: { re: string; flags: string }[];
  runtimeImports: Record<string, { spec: string }[]>;
  allowedExpressions: Record<string, { expr: string }[]>;
};
const FORBIDDEN = RULES.forbidden.map((r) => new RegExp(r.re, r.flags));
/** 그 이름을 부르는 줄(함수 모양·메서드 모양 중 하나)이 금지 이름에 걸리는가 */
const nameCaught = (name: string) => FORBIDDEN.some((re) => re.test(`${name}(`) || re.test(`x.${name}(`));

/**
 * models/index('..')에서 불러온 이름으로 닿는 모듈(그 객체가 감싼 서비스 — 보수적으로 파일 통째). 실행기가 '..' 에서 이름을 더 불러오면
 * 여기에도 더해야 테스트가 통과한다(아래 단언).
 */
const INDEX_REACH: Record<string, string[]> = {
  backend: ['renderer/backend.ts', 'renderer/backends/electronBackend.ts', 'renderer/backends/androidBackend.ts'],
  gameService: ['renderer/models/GameService.ts'],
  globalPieceService: ['renderer/models/GlobalPieceService.ts'],
  isMobile: [],
  promptService: ['renderer/models/PromptService.ts'],
  taskQueueService: ['renderer/models/TaskQueueService.ts'],
  workFlowService: ['renderer/models/workflows/WorkFlowService.ts'],
  // 휴지통 이동·되살리기(TrashService)·씬 이름 변경(SessionService)의 배선
  sceneStructureOps: [
    'renderer/models/TrashService.ts',
    'renderer/models/trash/trashTypes.ts',
    'renderer/models/trash/TrashCore.ts',
    'renderer/models/trash/TrashImages.ts',
    'renderer/models/trash/TrashScenes.ts',
    'renderer/models/trash/TrashProjects.ts',
    'renderer/models/SessionService.ts',
  ],
  sessionService: ['renderer/models/SessionService.ts'],
  // 덩어리 1 파트 1-3 — 읽기 배선의 씬 휴지통 목록(getDeletedScenes). 휴지통 서비스 통째(층 파일 모두)
  trashService: [
    'renderer/models/TrashService.ts',
    'renderer/models/trash/trashTypes.ts',
    'renderer/models/trash/TrashCore.ts',
    'renderer/models/trash/TrashImages.ts',
    'renderer/models/trash/TrashScenes.ts',
    'renderer/models/trash/TrashProjects.ts',
  ],
};

function resolveFromAgent(spec: string): string | undefined {
  if (!spec.startsWith('.')) return undefined;
  const base = path.resolve(AGENT_DIR, spec);
  for (const cand of [base + '.ts', base + '.tsx', path.join(base, 'index.ts'), path.join(base, 'index.tsx')]) {
    if (fs.existsSync(cand)) return rel(cand);
  }
  return undefined;
}

/** 실행기 파일이 models/index('..')에서 실제로 불러오는 이름 — 소스에서 읽는다(손으로 적어 두지 않는다, 형식 전용은 뺀다) */
function indexNamesOf(file: string): string[] {
  const code = read(path.join(AGENT_DIR, file));
  const out: string[] = [];
  const re = /\bimport\s+\{([^}]*)\}\s*from\s*['"]\.\.['"]/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(code))) {
    for (const raw of m[1].split(',')) {
      const item = raw.trim().replace(/\s+as\s+.*$/, '');
      if (item && !item.startsWith('type ')) out.push(item);
    }
  }
  return out;
}

/** 실행기(실제 앱에 잇는 두 파일)가 닿는 모듈(src 기준) */
function reachableModules(): Set<string> {
  const out = new Set<string>();
  for (const [file, list] of Object.entries(RULES.runtimeImports)) {
    for (const imp of list) {
      const target = resolveFromAgent(imp.spec);
      if (target) out.add(target);
    }
    for (const n of indexNamesOf(file)) for (const f of INDEX_REACH[n] ?? []) out.add(f);
  }
  return out;
}

// ── 소스 대조(⑤) ──

// 줄 머리에서 시작하는 주석만 지운다(글자열 안의 'image/*'·'//' 를 주석으로 읽어 코드를 지우지 않게 — 줄 끝 주석은 남는 한계)
const stripRoughly = (src: string) => src.replace(/^[ \t]*\/\*[\s\S]*?\*\//gm, ' ').replace(/^[ \t]*\/\/[^\n]*/gm, '');
function definedIn(src: string, n: string): boolean {
  return new RegExp(
    `\\bfunction\\s*\\*?\\s*${n}\\b` +
      `|(?:^|\\n)[ \\t]*(?:(?:public|private|protected|static|async|abstract|override|readonly)[ \\t]+)*${n}[ \\t]*(?:<[^>\\n]*>)?[ \\t]*\\(` +
      `|\\b(?:const|let|var)\\s+${n}\\s*[=:]` +
      `|(?:^|\\n)[ \\t]*${n}\\s*:\\s*(?:async\\s*)?(?:\\(|function)`,
  ).test(src);
}
const calledIn = (src: string, n: string) => new RegExp(`\\b${n}\\s*(?:<[^>\\n]*>)?\\(`).test(src);

// ── 테스트 ──

describe('고정 사례 표의 모양', () => {
  test('id·등급·칸, 자동 행은 관문 칸이 없음, 그 밖의 행은 정의 칸이 다 있음', () => {
    const problems: string[] = [];
    const seen = new Set<string>();
    for (const r of ROWS) {
      if (seen.has(r.id)) problems.push(`${r.id}: id 중복`);
      seen.add(r.id);
      if (!/^(?:[A-E]\d+[a-z]?|AUTO\d+)$/.test(r.id)) problems.push(`${r.id}: id 모양`);
      if (!['A', 'B', 'C', 'D', 'E'].includes(r.grade)) problems.push(`${r.id}: grade ${r.grade}`);
      if (!r.title?.trim()) problems.push(`${r.id}: title`);
      for (const k of Object.keys(r)) if (!ROW_KEYS.has(k)) problems.push(`${r.id}: 모르는 칸 ${k}`);
      if (!Array.isArray(r.entry) || r.entry.length === 0) problems.push(`${r.id}: entry가 비었음`);
      for (const e of r.entry ?? []) {
        try {
          parseEntry(e);
        } catch (err) {
          problems.push(`${r.id}: ${(err as Error).message}`);
        }
      }
      if (r.auto) {
        if (r.auto !== true) problems.push(`${r.id}: auto는 true만`);
        for (const k of ['kind', 'humanConfirm', 'expect', 'tool', 'exception'] as const) {
          if (k in r) problems.push(`${r.id}: 자동 행에는 ${k}를 적지 않는다(관문 계산 제외)`);
        }
      } else {
        if (!ACTION_KINDS.includes(r.kind as ActionKind)) problems.push(`${r.id}: kind ${r.kind}`);
        if (typeof r.humanConfirm !== 'boolean') problems.push(`${r.id}: humanConfirm`);
        if (!r.expect) problems.push(`${r.id}: expect`);
        if (r.exception !== undefined && !(r.exception in ACTION_EXCEPTION_LABELS)) problems.push(`${r.id}: exception ${r.exception}`);
      }
      if (r.recovery) {
        for (const p of PLATFORMS) {
          if (!ACTION_RECOVERIES.includes(r.recovery[p])) problems.push(`${r.id}: recovery.${p} ${r.recovery[p]}`);
        }
      } else if (!r.auto) problems.push(`${r.id}: recovery`);
      if (r.expect) for (const p of PLATFORMS) if (!/^(?:open|closed:[\w:-]+)$/.test(r.expect[p])) problems.push(`${r.id}: expect.${p}`);
    }
    expect(problems).toEqual([]);
  });

  test('조사 원문 61건과 자동 영구 삭제가 모두 있고, 그 밖의 행은 added(이후에 생긴 동작)를 단다', () => {
    const bases = new Set(ROWS.map((r) => baseId(r.id)));
    expect([...SURVEY_IDS, ...SURVEY_AUTO_IDS].filter((id) => !bases.has(id))).toEqual([]);
    const known = new Set([...SURVEY_IDS, ...SURVEY_AUTO_IDS]);
    expect(ROWS.filter((r) => !known.has(baseId(r.id)) && !r.added).map((r) => r.id)).toEqual([]);
    // 조사 원문의 61건 = A7·B4·C15·D2·E33
    expect(SURVEY_IDS).toHaveLength(61);
  });

  test('「미확정」 행은 정해진 목록(늘거나 줄면 이 목록을 고치고 보고에 올린다)', () => {
    expect(ROWS.filter((r) => /미확정/.test(r.note ?? '')).map((r) => r.id)).toEqual(['B4', 'D2']);
  });
});

describe('① 계산 고정 — 행의 속성을 관문 closedReasonFor에 넣은 결과 = expect', () => {
  const gated = ROWS.filter((r) => !r.auto);
  test.each(gated.map((r) => [r.id, r.title, r] as const))('%s %s', (_id, _t, r) => {
    for (const p of PLATFORMS) {
      const got = verdictKey(closedReasonFor({ kind: r.kind!, humanConfirm: r.humanConfirm!, exception: r.exception }, r.recovery![p], p));
      expect({ id: r.id, platform: p, verdict: got }).toEqual({ id: r.id, platform: p, verdict: r.expect![p] });
    }
  });

  test('분포가 깨지지 않았다(열림이 닫힘보다 많아지면 표를 다시 본다)', () => {
    const closed = gated.filter((r) => r.expect!.desktop !== 'open').length;
    expect(closed).toBeGreaterThan(gated.length / 2);
  });
});

describe('② 등록 일치 — tool이 있는 행은 등록부의 정의와 같다', () => {
  test('tool 행의 정의: 있음 · kind·humanConfirm·exception·recovery 같음 · 정의의 열림/닫힘 = 행의 expect', () => {
    const problems: string[] = [];
    for (const r of ROWS.filter((x) => x.tool)) {
      const def = AGENT_ACTIONS.find(r.tool);
      if (!def) {
        problems.push(`${r.id}: 등록부에 없는 도구 ${r.tool}`);
        continue;
      }
      if (def.kind !== r.kind) problems.push(`${r.id}: kind 정의 ${def.kind} ≠ 행 ${r.kind}`);
      if (def.humanConfirm !== r.humanConfirm) problems.push(`${r.id}: humanConfirm 정의 ${def.humanConfirm} ≠ 행 ${r.humanConfirm}`);
      if (def.exception !== r.exception) problems.push(`${r.id}: exception 정의 ${def.exception} ≠ 행 ${r.exception}`);
      if (typeof def.recovery !== 'string') {
        // 입력에 따라 갈리는 recovery — 행의 toolArgs(이 동작이 되는 입력)를 정의의 parse 에 넣어 계산한 값과 견준다(2026-12-12 project_manage 의 duplicate)
        if (r.toolArgs === undefined) {
          problems.push(`${r.id}: ${r.tool}의 recovery가 함수 — 행에 toolArgs(이 동작이 되는 입력)를 적으세요`);
          continue;
        }
        const resolved = def.recovery(def.parse(r.toolArgs), {} as never);
        for (const p of PLATFORMS) {
          if (resolved !== r.recovery![p]) problems.push(`${r.id}: recovery.${p} 정의(toolArgs) ${resolved} ≠ 행 ${r.recovery![p]}`);
          const got = verdictKey(closedReasonFor(def, resolved, p));
          if (got !== r.expect![p]) problems.push(`${r.id}: ${p} 정의 판정 ${got} ≠ 행 ${r.expect![p]}`);
        }
        continue;
      }
      if (r.toolArgs !== undefined) problems.push(`${r.id}: toolArgs는 recovery가 함수인 도구에만`);
      for (const p of PLATFORMS) {
        if (def.recovery !== r.recovery![p]) problems.push(`${r.id}: recovery.${p} 정의 ${def.recovery} ≠ 행 ${r.recovery![p]}`);
        const got = verdictKey(staticClosedReason(def, p));
        if (got !== r.expect![p]) problems.push(`${r.id}: ${p} 정의 판정 ${got} ≠ 행 ${r.expect![p]}`);
      }
    }
    expect(problems).toEqual([]);
  });

  test('삭제 종류·예외·되돌리기가 아닌 되살릴 길(trash·os-trash·none)을 가진 도구는 반드시 표의 어느 행이 tool로 가리킨다', () => {
    const referenced = new Set(ROWS.map((r) => r.tool).filter(Boolean));
    const needRow = AGENT_ACTIONS.defs.filter(
      (d) =>
        d.kind === 'delete' ||
        d.exception !== undefined ||
        typeof d.recovery === 'function' ||
        !['undo', 'none-needed'].includes(d.recovery as string),
    );
    expect(needRow.filter((d) => !referenced.has(d.name)).map((d) => `${d.name}를 가리키는 행을 unrecoverableActions.json에 넣으세요`)).toEqual([]);
  });

  test('대조: 가짜 삭제 도구가 등록되면 행이 없다고 걸린다(행이 없는 다음 삭제 도구의 모양 — delete는 A5 행이 가리킴)', () => {
    const referenced = new Set(ROWS.map((r) => r.tool).filter(Boolean));
    expect(referenced.has('delete')).toBe(true);
    const fake = { name: 'image_delete', kind: 'delete' as const, recovery: 'trash' as const, exception: undefined };
    const needs = fake.kind === 'delete' || !['undo', 'none-needed'].includes(fake.recovery);
    expect(needs && !referenced.has(fake.name)).toBe(true);
  });
});

describe('③ 이름 검사 연결 — 닫힌 행의 함수가 실행기에서 닿는 모듈에 있으면 금지 이름에 걸린다', () => {
  test('models/index에서 불러오는 이름은 모두 닿는 곳이 적혀 있고, 그 이름·파일이 실제로 있다', () => {
    const indexSrc = read(path.join(SRC_DIR, 'renderer/models/index.ts'));
    const problems: string[] = [];
    let seen = 0;
    for (const file of Object.keys(RULES.runtimeImports)) {
      for (const n of indexNamesOf(file)) {
        seen += 1;
        if (!(n in INDEX_REACH)) problems.push(`${file}: '..'의 ${n}이 닿는 모듈을 INDEX_REACH에 적으세요`);
      }
    }
    // 빈 검사가 아니다(소스에서 이름을 읽어 냈다)
    expect(seen).toBeGreaterThan(0);
    for (const [n, files] of Object.entries(INDEX_REACH)) {
      if (!new RegExp(`export const ${n}\\b`).test(indexSrc)) problems.push(`index.ts에 export const ${n}이 없음`);
      for (const f of files) if (!fs.existsSync(path.join(SRC_DIR, f))) problems.push(`${n}: ${f} 없음`);
    }
    expect(problems).toEqual([]);
  });

  test('닫힌 행의 「파일#이름」 중 실행기가 닿는 모듈의 것은 금지 이름에 걸리고, 정확한 호출식 예외에도 없다', () => {
    const reach = reachableModules();
    const allowed = Object.values(RULES.allowedExpressions).flatMap((l) => l.map((x) => x.expr));
    const checked: string[] = [];
    const problems: string[] = [];
    for (const r of ROWS.filter((x) => !x.auto && PLATFORMS.some((p) => x.expect![p] !== 'open'))) {
      for (const e of r.entry.map(parseEntry).filter((x) => x.mark === '#')) {
        if (!reach.has(e.file)) continue;
        checked.push(`${e.file}#${e.name}`);
        if (!nameCaught(e.name)) problems.push(`${r.id}: 실행기가 닿는 ${e.file}의 ${e.name}이 금지 이름에 걸리지 않음 — agentGuardRules.json에 더하세요`);
        const hit = allowed.find((x) => x.includes(`${e.name}(`));
        if (hit) problems.push(`${r.id}: 닫힌 동작 ${e.name}이 정확한 호출식 예외(${hit})에 있음`);
      }
    }
    expect(problems).toEqual([]);
    // 빈 검사가 아니다 — 지금 실행기가 닿는 모듈(types·presetUndo·variantSceneUndo·AppService·backend·TrashService·SessionService·GlobalPieceService)의 닫힌 함수
    expect(checked).toEqual(
      expect.arrayContaining([
        'renderer/models/types.ts#removePreset',
        // 2026-12-12 표 C5(로컬 캐릭터 프리셋 삭제)가 휴지통으로 열려 presetUndo.ts#editCharacterPresets 는 닫힌 행의 entry 에서 빠졌다
        // (금지 이름 규칙 editCharacterPresets 는 그대로 — 에이전트 폴더는 계속 앱 쪽 파일로만 닿는다)
        'renderer/models/variantSceneUndo.ts#uploadVariantImageRecorded',
        'renderer/models/AppService.ts#handleFile',
        'renderer/backend.ts#openImageEditor',
        'renderer/models/trash/TrashImages.ts#permanentlyDeleteImages',
        'renderer/models/SessionService.ts#mergeScene',
        'renderer/models/GlobalPieceService.ts#deleteLibrary',
      ]),
    );
  });

  test('대조: 실행기가 deleteUndo를 불러오면(덩어리 1 파트 1-3 — 씬 삭제·되살리기) 그 모듈의 함수도 검사 대상이 된다', () => {
    expect(reachableModules().has('renderer/models/deleteUndo.ts')).toBe(true);
    expect(reachableModules().has('renderer/models/types.ts')).toBe(true);
    // 금지 이름에 걸리지 않는 이름은 닿는 순간 실패로 나온다
    expect(nameCaught('editPresetList')).toBe(false);
    expect(nameCaught('removePreset')).toBe(true);
    expect(nameCaught('splice')).toBe(true);
  });
});

describe('④ 분류표 연결 — later A5·A6 줄은 표의 행을 가리키거나 61건 밖 사유를 가진다', () => {
  const cov = coverage as unknown as Record<string, { later?: string }>;
  const later = Object.keys(cov).filter((k) => cov[k].later === 'A5' || cov[k].later === 'A6');
  const fromRows = new Set(ROWS.flatMap((r) => r.coverage ?? []));

  test('A5·A6 줄마다 행 또는 사유', () => {
    // 2026-12-06 휴지통이 있는 삭제 1단계 — 프로젝트 삭제·복원 다섯 줄이 later A5 에서 by(delete·trash_restore)로 옮겨 가 48 → 43
    // 2026-12-08 묶음 5 파트 2 — 이미지 삭제·이미지 휴지통 복원 아홉 줄(A5)이 delete·trash_restore 로, 이미지 즐겨찾기·북마크 열 줄(A6)이 image_mark 로 옮겨 가 43 → 24
    // 2026-12-10 image_derive — 이미지 복제·복사 다섯 줄(A6)이 image_derive 로, 1회 이미지 변형(transform) 한 줄은 생성 쪽(A7)으로 고쳐 24 → 18
    // 2026-12-10 inpaint_image — 변형 씬 이미지 첨부 한 줄(A6, 61건 밖 사유가 있던 줄)이 image_attach 로 옮겨 가 18 → 17
    // 2026-12-12 project_manage 의 delete(빈 폴더만) — 폴더 삭제 두 줄(drawer:folder:delete·recorded:deleteFolderRecorded, A5)이 project_manage(partial)로 옮겨 가 17 → 15
    expect(later.length).toBeGreaterThanOrEqual(15);
    expect(later.filter((k) => !fromRows.has(k) && !(k in OUTSIDE)).map((k) => `${k}: 표의 행 coverage에 넣거나 coverageOutside에 61건 밖 사유를 적으세요`)).toEqual([]);
  });

  test('행의 coverage 키는 분류표에 있고, 61건 밖 사유는 A5·A6 줄에만·행과 겹치지 않게·글이 있음', () => {
    const problems: string[] = [];
    for (const r of ROWS) for (const k of r.coverage ?? []) if (!(k in cov)) problems.push(`${r.id}: 분류표에 없는 키 ${k}`);
    for (const [k, why] of Object.entries(OUTSIDE)) {
      if (!later.includes(k)) problems.push(`61건 밖 ${k}: 분류표에서 later A5·A6가 아님(낡은 줄)`);
      if (fromRows.has(k)) problems.push(`61건 밖 ${k}: 행도 가리킴 — 하나만`);
      if (!why.trim()) problems.push(`61건 밖 ${k}: 사유가 비었음`);
    }
    expect(problems).toEqual([]);
  });
});

describe('⑤ 행이 낡지 않게 — entry의 파일과 이름이 지금 소스에 있다', () => {
  test.each(ROWS.map((r) => [r.id, r] as const))('%s', (_id, r) => {
    for (const e of r.entry.map(parseEntry)) {
      const file = path.join(SRC_DIR, e.file);
      expect({ id: r.id, file: e.file, exists: fs.existsSync(file) }).toEqual({ id: r.id, file: e.file, exists: true });
      const src = stripRoughly(read(file));
      const found = e.mark === '#' ? definedIn(src, e.name) : calledIn(src, e.name);
      expect({ id: r.id, entry: `${e.file}${e.mark}${e.name}`, found }).toEqual({ id: r.id, entry: `${e.file}${e.mark}${e.name}`, found: true });
    }
  });

  test('대조: 정의·호출 찾기는 이름이 바뀌면 못 찾는다', () => {
    const src = 'export async function deleteFoo(a) {}\nclass X {\n  async removeBar(x: string) {}\n}\nconst baz = () => qux(1);';
    expect(definedIn(src, 'deleteFoo')).toBe(true);
    expect(definedIn(src, 'removeBar')).toBe(true);
    expect(definedIn(src, 'baz')).toBe(true);
    expect(definedIn(src, 'deleteFooX')).toBe(false);
    expect(calledIn(src, 'qux')).toBe(true);
    expect(calledIn(src, 'quux')).toBe(false);
    // 줄 머리 주석은 지우고, 글자열 안의 'image/*' 뒤 코드는 지우지 않는다
    expect(stripRoughly('// removeBar(\n  /** removeBar(\n */\nconst a = 1;')).not.toContain('removeBar');
    expect(stripRoughly("const accept = 'image/*'; removeBar(x); // */")).toContain('removeBar(x)');
  });
});
