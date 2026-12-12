// AI 에이전트 덩어리 1 묶음 3 파트 3-2 — 관문 기반(도구는 등록하지 않음, 가짜 정의로만 확인).
//   · 행동 종류 create(권한 종류 = 편집), 권한 종류가 없는 종류는 read 뿐(명시 목록) — 빠뜨린 종류는 허용으로 흐르지 않음
//   · 대상 범위 scope(project 기본 / workspace) — 판정표 「모드 3 × 종류 4 × 범위 2 × 연결 2」, 작업 공간 범위가 여전히 막는 것
//   · 닫힘 규칙·등록 검사(create 의 recovery, scope·annotations 칸)
//   · 접속점: create 노출과 annotations, 정의 단위 annotations 덮어쓰기(조심스러운 쪽만), 기존 정의는 그대로
//   · 작업 공간 실행 순서 executeWorkspaceWrite(세션 없음 — 준비 → 다시 확인 → 실행 → 기록)
//   · 세션 없는 활동 기록·알림(전역 되돌리기 항목 id 가 있을 때만 단추)
import {
  ACTION_ANNOTATION_CAUTIOUS,
  ACTION_KINDS,
  ActionContext,
  ActionDef,
  ActionKind,
  ActionRecovery,
  ActionRegistryError,
  actionScopeOf,
  AgentWriteReadiness,
  createActionRegistry,
  readArgs,
  RECOVERY_NONE_NEEDED_KINDS,
  validateActionDef,
} from '../agent/agentActions';
import {
  blockedForWorkspaceWrite,
  CLOSED_REASON_ANDROID_OS_TRASH,
  CLOSED_REASON_BAD_KIND,
  CLOSED_REASON_BAD_RECOVERY,
  CLOSED_REASON_CONFIRM_UNDO,
  CLOSED_REASON_RECOVERY_NONE,
  closedReasonFor,
  editingSceneReason,
  judge,
  WRITE_REASON_BUSY,
  WRITE_REASON_LOCK,
  WRITE_REASON_LOCK_PENDING,
  WRITE_REASON_MIRROR,
  WRITE_REASON_NO_PROJECT,
  WRITE_REASON_UNKNOWN,
} from '../agent/agentGate';
import {
  AGENT_ENDPOINT_KINDS,
  annotationsForDef,
  annotationsForKind,
  callEndpointAction,
  endpointToolList,
} from '../agent/agentEndpoint';
import { agentModeDenyReason, permissionKindOf } from '../agent/agentPermission';
import type { AgentConnectionKind } from '../agent/agentPermission';
import { CONFIRM_CANCELLED } from '../agent/agentConfirm';
import {
  executeWorkspaceWrite,
  NO_WRITER,
} from '../agent/agentWriteShared';
import type {
  AgentWorkspaceAppliedActivity,
  AgentWriteOps,
  AsyncWriteOutcome,
  WorkspaceWriteSteps,
} from '../agent/agentWriteShared';
import { AGENT_ACTIONS } from '../agent/agentReadTools';
import type { AgentReadDeps, AgentSessionView } from '../agent/agentReadTools';
import type { AgentToolResult } from '../agent/agentEndpoint';
import {
  AGENT_ACTIVITY_TEXT,
  AgentActivityLog,
  agentGlobalUndoState,
  createAgentActivityNotifier,
  workspaceActivityFields,
} from '../agentActivity';
import type { UndoEntriesReader } from '../agentActivity';
import type { ToastAction } from '../toastKind';

type FakeInput = { scenes: string[] };

function fakeDef(over: Partial<ActionDef<FakeInput, any, unknown>> = {}): ActionDef<FakeInput, any, unknown> {
  return {
    name: 'fake_edit',
    title: '가짜',
    description: '테스트 전용',
    kind: 'edit',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    parse: (args) => {
      const obj = readArgs(args, ['scenes']);
      return { scenes: (obj.scenes as string[]) ?? [] };
    },
    humanConfirm: false,
    recovery: 'undo',
    available: () => true,
    describe: () => '가짜 작업',
    run: jest.fn(async () => ({ content: [{ type: 'text', text: 'run' }] })),
    ...over,
  };
}

const okWrite: AgentWriteReadiness = {
  projectOpen: true,
  readOnlyMirror: false,
  lockMine: true,
  resourceBusy: false,
  editingScenes: [],
};

function ctxOf(
  write: AgentWriteReadiness | null = okWrite,
  connection?: AgentConnectionKind,
  platform: 'desktop' | 'android' = 'desktop',
): ActionContext<unknown> {
  return { platform, deps: {}, write: write ?? undefined, ...(connection ? { connection } : {}) };
}

const input: FakeInput = { scenes: ['a'] };

/** 종류별 가짜 정의의 되살릴 길(열림이 되는 값) */
const RECOVERY_OF: Record<'read' | 'edit' | 'delete' | 'create', ActionRecovery> = {
  read: 'none-needed',
  edit: 'undo',
  delete: 'trash',
  create: 'trash',
};

describe('행동 종류 create 와 권한 종류(1-1 의 함정)', () => {
  /** 권한 종류가 없어도(null) 되는 종류 — 이 목록 밖의 종류가 null 이면 실패한다. 늘리려면 이유를 적고 관문(judge)도 함께 본다. */
  const NULL_OK: readonly ActionKind[] = ['read'];

  test('모든 행동 종류를 돌며: 목록 안은 null, 목록 밖은 null 이 아님', () => {
    expect(ACTION_KINDS).toContain('create');
    for (const kind of ACTION_KINDS) {
      if (NULL_OK.includes(kind)) expect({ kind, perm: permissionKindOf(kind) }).toEqual({ kind, perm: null });
      else expect({ kind, isNull: permissionKindOf(kind) === null }).toEqual({ kind, isNull: false });
    }
  });

  test('create → edit(편집과 같은 급)', () => {
    expect(permissionKindOf('create')).toBe('edit');
  });

  test('read 가 아닌데 권한 종류가 없는 종류(정의 오류)는 허용이 아니라 금지 — 쓰기 재료가 없어도 그 사유가 먼저', () => {
    const bogus = fakeDef({ kind: 'bogus' as ActionKind });
    for (const mode of ['plan', 'edit-auto', 'auto', 'confirm'] as const) {
      expect(judge(bogus, input, ctxOf(), mode)).toEqual({ verdict: 'forbidden', reason: CLOSED_REASON_BAD_KIND });
    }
  });

  test('create 는 「복원 불필요」 종류가 아니다', () => {
    expect(RECOVERY_NONE_NEEDED_KINDS).not.toContain('create');
  });
});

describe('판정표 — 모드 3 × 종류(create·edit·delete·read) × 범위 2 × 연결 2', () => {
  type K = 'create' | 'edit' | 'delete' | 'read';
  const expected: Record<'plan' | 'edit-auto' | 'auto', Record<K, Record<'mcp' | 'in-app', string>>> = {
    plan: {
      create: { mcp: 'preview', 'in-app': 'preview' },
      edit: { mcp: 'preview', 'in-app': 'preview' },
      delete: { mcp: 'preview', 'in-app': 'preview' },
      read: { mcp: 'allow', 'in-app': 'allow' },
    },
    'edit-auto': {
      create: { mcp: 'allow', 'in-app': 'allow' },
      edit: { mcp: 'allow', 'in-app': 'allow' },
      delete: { mcp: 'forbidden', 'in-app': 'ask' },
      read: { mcp: 'allow', 'in-app': 'allow' },
    },
    auto: {
      create: { mcp: 'allow', 'in-app': 'allow' },
      edit: { mcp: 'allow', 'in-app': 'allow' },
      delete: { mcp: 'allow', 'in-app': 'allow' },
      read: { mcp: 'allow', 'in-app': 'allow' },
    },
  };
  for (const mode of ['plan', 'edit-auto', 'auto'] as const) {
    for (const kind of ['create', 'edit', 'delete', 'read'] as const) {
      for (const scope of ['project', 'workspace'] as const) {
        for (const connection of ['mcp', 'in-app'] as const) {
          test(`${mode} × ${kind} × ${scope} × ${connection}`, () => {
            const def = fakeDef({ kind, scope, recovery: RECOVERY_OF[kind] });
            const v = judge(def, input, ctxOf(okWrite, connection), mode);
            expect(v.verdict).toBe(expected[mode][kind][connection]);
            if (v.verdict === 'ask') expect(v.kind).toBe(permissionKindOf(kind));
            if (v.verdict === 'forbidden') {
              expect(v.reason).toBe(agentModeDenyReason(mode, permissionKindOf(kind)!, connection));
            }
          });
        }
      }
    }
  }

  test('scope 를 적지 않은 정의 = project(기존 정의 그대로)', () => {
    expect(actionScopeOf(fakeDef())).toBe('project');
    expect(actionScopeOf(fakeDef({ scope: 'workspace' }))).toBe('workspace');
    // 적지 않은 정의와 project 를 적은 정의는 모든 쓰기 재료에서 같은 판정
    const writes: (AgentWriteReadiness | null)[] = [
      null,
      okWrite,
      { ...okWrite, projectOpen: false },
      { ...okWrite, readOnlyMirror: true },
      { ...okWrite, lockMine: false },
      { ...okWrite, lockMine: false, lockFree: true },
      { ...okWrite, resourceBusy: true },
      { ...okWrite, editingScenes: [{ type: 'scene', name: 'a' }] },
    ];
    const targetScenes = (i: FakeInput) => i.scenes.map((name) => ({ type: 'scene' as const, name }));
    for (const w of writes) {
      for (const mode of ['plan', 'edit-auto', 'auto'] as const) {
        expect(judge(fakeDef({ targetScenes }), input, ctxOf(w), mode)).toEqual(
          judge(fakeDef({ targetScenes, scope: 'project' }), input, ctxOf(w), mode),
        );
      }
    }
  });
});

describe('작업 공간 범위가 여전히 막는 것 / 막지 않는 것', () => {
  const targetScenes = (i: FakeInput) => i.scenes.map((name) => ({ type: 'scene' as const, name }));
  // [이름, 쓰기 재료, 열린 프로젝트 범위의 결과, 작업 공간 범위의 결과] — null = 통과(auto 에서 allow)
  const rows: [string, AgentWriteReadiness | null, string | null, string | null][] = [
    ['상태 모름(재료 없음)', null, WRITE_REASON_UNKNOWN, WRITE_REASON_UNKNOWN],
    ['열린 프로젝트 없음', { ...okWrite, projectOpen: false, lockMine: false }, WRITE_REASON_NO_PROJECT, null],
    ['열린 프로젝트가 미러', { ...okWrite, readOnlyMirror: true }, WRITE_REASON_MIRROR, null],
    ['열린 프로젝트를 다른 창이 잠금', { ...okWrite, lockMine: false }, WRITE_REASON_LOCK, null],
    ['잠금을 아직 잡지 않음', { ...okWrite, lockMine: false, lockFree: true }, WRITE_REASON_LOCK_PENDING, null],
    ['편집 중인 씬', { ...okWrite, editingScenes: [{ type: 'scene', name: 'a' }] }, editingSceneReason('a'), null],
    ['열린 프로젝트의 리소스가 바쁨', { ...okWrite, resourceBusy: true }, WRITE_REASON_BUSY, WRITE_REASON_BUSY],
    ['미러 + 바쁨', { ...okWrite, readOnlyMirror: true, resourceBusy: true }, WRITE_REASON_MIRROR, WRITE_REASON_BUSY],
  ];
  for (const kind of ['create', 'edit', 'delete'] as const) {
    test.each(rows)(`${kind}: %s`, (_n, write, projectReason, workspaceReason) => {
      const project = fakeDef({ kind, recovery: RECOVERY_OF[kind], targetScenes });
      const workspace = fakeDef({ kind, recovery: RECOVERY_OF[kind], scope: 'workspace' });
      const verdictOf = (reason: string | null) => (reason === null ? { verdict: 'allow' } : { verdict: 'forbidden', reason });
      expect(judge(project, input, ctxOf(write), 'auto')).toEqual(verdictOf(projectReason));
      expect(judge(workspace, input, ctxOf(write), 'auto')).toEqual(verdictOf(workspaceReason));
    });
  }

  // 범위를 입력으로 정하는 정의(휴지통으로 보내기·되살리기 — 씬은 project, 프로젝트는 workspace): 같은 정의가 입력에 따라
  // 위 두 열과 똑같이 판정된다. targetScenes 는 범위가 project 로 정해진 호출에서만 본다.
  for (const kind of ['edit', 'delete'] as const) {
    test.each(rows)(`${kind} · 범위가 입력에 따름: %s`, (_n, write, projectReason, workspaceReason) => {
      const seen: FakeInput[] = [];
      const def = fakeDef({
        kind,
        recovery: RECOVERY_OF[kind],
        scope: (i) => (i.scenes.length === 0 ? 'workspace' : 'project'),
        targetScenes: (i) => {
          seen.push(i);
          return targetScenes(i);
        },
      });
      const verdictOf = (reason: string | null) => (reason === null ? { verdict: 'allow' } : { verdict: 'forbidden', reason });
      const workspaceInput: FakeInput = { scenes: [] };
      expect(judge(def, input, ctxOf(write), 'auto')).toEqual(verdictOf(projectReason));
      expect(judge(def, workspaceInput, ctxOf(write), 'auto')).toEqual(verdictOf(workspaceReason));
      // 작업 공간으로 정해진 호출은 targetScenes 를 부르지 않는다
      expect(seen.includes(workspaceInput)).toBe(false);
    });
  }

  test('범위 함수: 입력으로 정해지고, 모르는 값을 내면 조심스러운 쪽(project)', () => {
    const byInput = fakeDef({ scope: (i) => (i.scenes.length === 0 ? 'workspace' : 'project') });
    expect(actionScopeOf(byInput, { scenes: [] })).toBe('workspace');
    expect(actionScopeOf(byInput, { scenes: ['a'] })).toBe('project');
    const odd = fakeDef({ scope: (() => 'global') as any });
    expect(actionScopeOf(odd, input)).toBe('project');
    // 모르는 값을 낸 정의는 열린 프로젝트가 없으면 막힌다(작업 공간 범위로 새지 않음)
    expect(judge(odd, input, ctxOf({ ...okWrite, projectOpen: false, lockMine: false }), 'auto')).toEqual({
      verdict: 'forbidden',
      reason: WRITE_REASON_NO_PROJECT,
    });
  });

  test('등록 검사: scope 함수는 통과하고 targetScenes 와 함께 둘 수 있다(고정값 workspace 와는 여전히 함께 못 둠)', () => {
    expect(() =>
      validateActionDef(fakeDef({ scope: () => 'workspace', targetScenes: (i) => targetScenes(i) }) as any),
    ).not.toThrow();
    expect(() =>
      validateActionDef(fakeDef({ scope: 'workspace', targetScenes: (i) => targetScenes(i) }) as any),
    ).toThrow(/targetScenes/);
    expect(() => validateActionDef(fakeDef({ scope: 42 as any }) as any)).toThrow(/scope/);
  });

  test('read 는 범위와 무관하게 쓰기 재료를 보지 않는다(project_open 자리 — 방법 A)', () => {
    for (const [, write] of rows) {
      expect(judge(fakeDef({ kind: 'read', recovery: 'none-needed', scope: 'workspace' }), input, ctxOf(write), 'plan')).toEqual({
        verdict: 'allow',
      });
    }
  });

  test('막힘이 모드보다 먼저 — 계획 모드라도 상태 모름·바쁨이면 미리보기가 아니라 금지', () => {
    const def = fakeDef({ kind: 'create', recovery: 'trash', scope: 'workspace' });
    expect(judge(def, input, ctxOf(null), 'plan')).toEqual({ verdict: 'forbidden', reason: WRITE_REASON_UNKNOWN });
    expect(judge(def, input, ctxOf({ ...okWrite, resourceBusy: true }), 'plan')).toEqual({
      verdict: 'forbidden',
      reason: WRITE_REASON_BUSY,
    });
    expect(blockedForWorkspaceWrite(okWrite)).toBeNull();
  });

  test('닫힘·available 은 작업 공간 범위도 먼저 거친다', () => {
    expect(judge(fakeDef({ kind: 'create', recovery: 'none', scope: 'workspace' }), input, ctxOf(), 'auto')).toEqual({
      verdict: 'forbidden',
      reason: CLOSED_REASON_RECOVERY_NONE,
    });
    expect(
      judge(fakeDef({ kind: 'create', recovery: 'trash', scope: 'workspace', available: () => '안 됨' }), input, ctxOf(), 'auto'),
    ).toEqual({ verdict: 'forbidden', reason: '안 됨' });
  });
});

describe('닫힘 규칙·등록 검사 — create', () => {
  // [이름, 속성, PC, Android]
  const rows: [string, Partial<ActionDef<FakeInput, any, unknown>>, string | null, string | null][] = [
    ['확인 없음 + trash = 열림', { humanConfirm: false, recovery: 'trash' }, null, null],
    ['확인 있음 + trash = 열림', { humanConfirm: true, recovery: 'trash' }, null, null],
    ['확인 없음 + undo = 열림', { humanConfirm: false, recovery: 'undo' }, null, null],
    ['확인 있음 + undo = 닫힘', { humanConfirm: true, recovery: 'undo' }, CLOSED_REASON_CONFIRM_UNDO, CLOSED_REASON_CONFIRM_UNDO],
    ['none = 닫힘', { humanConfirm: false, recovery: 'none' }, CLOSED_REASON_RECOVERY_NONE, CLOSED_REASON_RECOVERY_NONE],
    ['none-needed = 정의 오류', { humanConfirm: false, recovery: 'none-needed' }, CLOSED_REASON_BAD_RECOVERY, CLOSED_REASON_BAD_RECOVERY],
    ['os-trash = Android 에서 닫힘', { humanConfirm: false, recovery: 'os-trash' }, null, CLOSED_REASON_ANDROID_OS_TRASH],
  ];
  test.each(rows)('%s', (_n, over, pc, android) => {
    const def = fakeDef({ kind: 'create', ...over });
    expect(closedReasonFor(def, def.recovery as ActionRecovery, 'desktop')).toBe(pc);
    expect(closedReasonFor(def, def.recovery as ActionRecovery, 'android')).toBe(android);
  });

  test('등록 검사: create + none-needed 는 거부, create + trash 는 통과', () => {
    expect(() => validateActionDef(fakeDef({ kind: 'create', recovery: 'none-needed' }) as any)).toThrow(ActionRegistryError);
    expect(() => validateActionDef(fakeDef({ kind: 'create', recovery: 'trash' }) as any)).not.toThrow();
  });

  test('등록 검사: scope 는 project·workspace 만, 작업 공간 범위에는 targetScenes 를 둘 수 없음', () => {
    expect(() => validateActionDef(fakeDef({ scope: 'project' }) as any)).not.toThrow();
    expect(() => validateActionDef(fakeDef({ scope: 'workspace' }) as any)).not.toThrow();
    expect(() => validateActionDef(fakeDef({ scope: 'global' as any }) as any)).toThrow(/scope/);
    expect(() =>
      validateActionDef(fakeDef({ scope: 'workspace', targetScenes: () => [{ type: 'scene', name: 'a' }] }) as any),
    ).toThrow(/targetScenes/);
  });

  test('등록 검사: annotations 는 아는 칸·조심스러운 값만', () => {
    expect(() => validateActionDef(fakeDef({ kind: 'read', recovery: 'none-needed', annotations: { readOnlyHint: false } }) as any)).not.toThrow();
    expect(() => validateActionDef(fakeDef({ annotations: { ...ACTION_ANNOTATION_CAUTIOUS } }) as any)).not.toThrow();
    // 덜 조심스러운 쪽으로는 덮을 수 없다(예: 쓰기 도구를 읽기 전용으로, 삭제를 파괴적이지 않다고)
    expect(() => validateActionDef(fakeDef({ annotations: { readOnlyHint: true } }) as any)).toThrow(/readOnlyHint/);
    expect(() => validateActionDef(fakeDef({ kind: 'delete', recovery: 'trash', annotations: { destructiveHint: false } }) as any)).toThrow(
      /destructiveHint/,
    );
    expect(() => validateActionDef(fakeDef({ annotations: { idempotentHint: true } }) as any)).toThrow(/idempotentHint/);
    expect(() => validateActionDef(fakeDef({ annotations: { openWorldHint: false } }) as any)).toThrow(/openWorldHint/);
    expect(() => validateActionDef(fakeDef({ annotations: { title: false } as any }) as any)).toThrow(/title/);
    expect(() => validateActionDef(fakeDef({ annotations: [] as any }) as any)).toThrow(/annotations/);
  });
});

describe('접속점 — create 노출·annotations 덮어쓰기', () => {
  test('여는 종류에 create, create 의 annotations = 읽기 전용 아님·파괴적 아님·멱등 아님', () => {
    expect(AGENT_ENDPOINT_KINDS).toContain('create');
    expect(annotationsForKind('create')).toEqual({
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
    });
  });

  test('목록: create 정의가 나오고(시작 도구 묶음부터 generate 도 — 거르기는 정의의 available·권한 표), 덮어쓴 read 정의는 readOnlyHint false(칸 순서는 종류의 값 그대로)', () => {
    const reg = createActionRegistry<unknown>([
      fakeDef({ name: 'fake_read', kind: 'read', recovery: 'none-needed' }),
      fakeDef({ name: 'fake_open', kind: 'read', recovery: 'none-needed', scope: 'workspace', annotations: { readOnlyHint: false } }),
      fakeDef({ name: 'fake_create', kind: 'create', recovery: 'trash', scope: 'workspace' }),
      fakeDef({ name: 'fake_generate', kind: 'generate', recovery: 'none-needed' }),
    ]);
    const tools = endpointToolList(reg, 'desktop').tools;
    expect(tools.map((t) => t.name)).toEqual(['fake_read', 'fake_open', 'fake_create', 'fake_generate']);
    expect(tools[0].annotations).toEqual({ ...annotationsForKind('read'), title: '가짜' });
    expect(tools[1].annotations).toEqual({
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
      title: '가짜',
    });
    expect(Object.keys(tools[1].annotations)).toEqual(['readOnlyHint', 'destructiveHint', 'idempotentHint', 'openWorldHint', 'title']);
    expect(tools[2].annotations).toEqual({ ...annotationsForKind('create'), title: '가짜' });
  });

  test('칸이 없는 정의의 annotations 는 종류의 값과 같다', () => {
    for (const kind of ACTION_KINDS) expect(annotationsForDef({ kind })).toEqual(annotationsForKind(kind));
  });

  test('실제 등록부: scope 칸은 project_list·project_open·project_create(복제는 source 인자 — 통폐합 1군)·project_manage(묶음 3 — workspace)와 job_status·job_cancel(파트 3-6)·project_batch_create 만, annotations 칸은 project_open·job_cancel(읽기 전용 표시 끔)만, create 종류 정의는 만들기 둘(project_create·project_batch_create)만(폴더 정리는 edit — 기존 도구의 판정·표시 그대로)', () => {
    // 시작 도구 묶음 — queue_run(큐 전체 — 열린 프로젝트와 무관)도 workspace
    const workspace = ['project_list', 'project_open', 'project_create', 'project_manage', 'job_status', 'job_cancel', 'project_batch_create', 'queue_run'];
    // image_derive(생성 이미지로 복제·복사·새 변형 씬 — 열린 프로젝트 범위의 만들기, 2026-12-10)
    const creates = ['project_create', 'project_batch_create', 'image_derive'];
    const readOnlyOff = ['project_open', 'job_cancel'];
    // 범위를 입력으로 정하는 정의(휴지통이 있는 삭제 묶음 2026-12-06) — 삭제·되살리기 둘뿐. target: project 만 workspace, 그 밖은 project.
    const byInput = ['delete', 'trash_restore'];
    for (const d of AGENT_ACTIONS.defs) {
      const annotations = readOnlyOff.includes(d.name) ? { readOnlyHint: false } : undefined;
      if (byInput.includes(d.name)) {
        expect({ name: d.name, scope: typeof d.scope, annotations: d.annotations }).toEqual({ name: d.name, scope: 'function', annotations });
        expect(actionScopeOf(d, { target: 'project' })).toBe('workspace');
        expect(actionScopeOf(d, { target: 'scene' })).toBe('project');
        expect(actionScopeOf(d, {})).toBe('project');
      } else {
        const scope = workspace.includes(d.name) ? 'workspace' : undefined;
        expect({ name: d.name, scope: d.scope, annotations: d.annotations }).toEqual({ name: d.name, scope, annotations });
      }
      expect({ name: d.name, create: d.kind === 'create' }).toEqual({ name: d.name, create: creates.includes(d.name) });
      if (d.name === 'project_manage') expect(d.kind).toBe('edit');
      if (readOnlyOff.includes(d.name)) {
        expect(d.kind).toBe('read');
        expect(annotationsForDef(d)).toEqual({ ...annotationsForKind('read'), readOnlyHint: false });
      } else {
        expect(annotationsForDef(d)).toEqual(annotationsForKind(d.kind));
      }
    }
  });

  test('create 의 계획 모드 = 정의의 preview(run 은 불리지 않음), 편집 자동(MCP) = run', async () => {
    const preview = jest.fn(async () => ({ content: [{ type: 'text' as const, text: 'preview' }] }));
    const run = jest.fn(async () => ({ content: [{ type: 'text' as const, text: 'run' }] }));
    const reg = createActionRegistry<unknown>([
      fakeDef({ name: 'fake_create', kind: 'create', recovery: 'trash', scope: 'workspace', preview, run }),
    ]);
    const noProject = { ...okWrite, projectOpen: false, lockMine: false };
    expect(await callEndpointAction(reg, 'fake_create', {}, ctxOf(noProject, 'mcp'), 'plan')).toEqual({
      content: [{ type: 'text', text: 'preview' }],
    });
    expect(run).not.toHaveBeenCalled();
    expect(await callEndpointAction(reg, 'fake_create', {}, ctxOf(noProject, 'mcp'), 'edit-auto')).toEqual({
      content: [{ type: 'text', text: 'run' }],
    });
    expect(run).toHaveBeenCalledTimes(1);
  });
});

// ── 작업 공간 실행 순서 ──

interface WsOutcome extends AsyncWriteOutcome {
  value: string;
}

function wsHarness(opts: { session?: AgentSessionView; noWriter?: boolean } = {}) {
  const log: string[] = [];
  const state = { busy: false, hidden: false, session: opts.session };
  const recorded: AgentWorkspaceAppliedActivity[] = [];
  const writer = {
    resourceBusyNow: () => {
      log.push('check:busy');
      return state.busy;
    },
    isWindowHidden: () => state.hidden,
    flushHiddenWindow: async () => {
      log.push('flushHidden');
    },
    recordApplied: () => {
      log.push('recordApplied(project)');
    },
    recordWorkspaceApplied: (rec: AgentWorkspaceAppliedActivity) => {
      log.push('record');
      recorded.push(rec);
    },
  } as unknown as AgentWriteOps;
  const controller = new AbortController();
  const deps = {
    getSession: () => {
      log.push('getSession');
      return state.session;
    },
    ...(opts.noWriter ? {} : { writer }),
  } as unknown as AgentReadDeps;
  const ctx: ActionContext<AgentReadDeps> = { platform: 'desktop', deps, signal: controller.signal };
  return { log, state, recorded, ctx, controller };
}

const ok = (text: string): AgentToolResult => ({ content: [{ type: 'text', text }] });
const textOf = (r: AgentToolResult) => r.content[0].text;

function wsSteps(
  h: ReturnType<typeof wsHarness>,
  service: () => Promise<WsOutcome>,
  over: Partial<WorkspaceWriteSteps<string, WsOutcome>> = {},
): WorkspaceWriteSteps<string, WsOutcome> {
  return {
    prepare: async () => {
      h.log.push('prepare');
      return { ok: true, plan: 'plan' };
    },
    recheck: () => {
      h.log.push('recheck');
      return null;
    },
    preview: () => {
      h.log.push('preview');
      return ok('preview');
    },
    apply: () => {
      h.log.push('service:start');
      return service();
    },
    report: (_plan, extra) => {
      h.log.push(`report:${extra.outcome ? extra.outcome.value : 'null'}:${extra.savedNow}`);
      return ok('done');
    },
    reportFailure: (_plan, error) => {
      h.log.push(`failure:${(error as Error).message}`);
      return { content: [{ type: 'text', text: 'failed' }], isError: true };
    },
    activity: (_plan, outcome) => ({ tool: 'scene_manage', label: `에이전트: ${outcome.value}`, project: '새 프로젝트' }),
    ...over,
  };
}

describe('executeWorkspaceWrite — 준비 → 다시 확인 → 실행 → 기록(세션 없음)', () => {
  test('열린 프로젝트가 없어도 실행된다 — 순서와 기록(작업 공간 기록만, 프로젝트 기록은 부르지 않음)', async () => {
    const h = wsHarness();
    const r = await executeWorkspaceWrite(h.ctx, wsSteps(h, async () => ({ changed: true, value: 'made' })), false);
    expect(textOf(r)).toBe('done');
    expect(h.log).toEqual(['prepare', 'recheck', 'getSession', 'service:start', 'record', 'report:made:false']);
    expect(h.recorded).toEqual([{ tool: 'scene_manage', label: '에이전트: made', project: '새 프로젝트' }]);
  });

  test('계획 모드: 같은 준비와 다시 확인을 거친 미리보기, 서비스·기록 없음', async () => {
    const h = wsHarness();
    const service = jest.fn(async () => ({ changed: true, value: 'x' }));
    const r = await executeWorkspaceWrite(h.ctx, wsSteps(h, service), true);
    expect(textOf(r)).toBe('preview');
    expect(h.log).toEqual(['prepare', 'recheck', 'preview']);
    expect(service).not.toHaveBeenCalled();
    // 다시 확인이 거절하면 미리보기도 그 거절
    const h2 = wsHarness();
    const r2 = await executeWorkspaceWrite(h2.ctx, wsSteps(h2, service, { recheck: () => ok('거절') }), true);
    expect(textOf(r2)).toBe('거절');
  });

  test('준비가 거절하면 그대로(다시 확인·서비스 없음)', async () => {
    const h = wsHarness();
    const r = await executeWorkspaceWrite(
      h.ctx,
      wsSteps(h, async () => ({ changed: true, value: 'x' }), { prepare: () => ({ ok: false, result: ok('준비 거절') }) }),
      false,
    );
    expect(textOf(r)).toBe('준비 거절');
    expect(h.log).toEqual([]);
  });

  test('다시 확인이 거절하면 서비스를 부르지 않음', async () => {
    const h = wsHarness();
    const r = await executeWorkspaceWrite(
      h.ctx,
      wsSteps(h, async () => ({ changed: true, value: 'x' }), { recheck: () => ok('같은 이름') }),
      false,
    );
    expect(textOf(r)).toBe('같은 이름');
    expect(h.log).not.toContain('service:start');
  });

  test('열린 프로젝트가 바쁘면 거절(관문과 같은 조건), 열린 프로젝트가 없으면 바쁨을 보지 않음', async () => {
    const session = { name: 'P', scenes: new Map(), inpaints: new Map() } as unknown as AgentSessionView;
    const h = wsHarness({ session });
    h.state.busy = true;
    const r = await executeWorkspaceWrite(h.ctx, wsSteps(h, async () => ({ changed: true, value: 'x' })), false);
    expect(r.isError).toBe(true);
    expect(textOf(r)).toContain(WRITE_REASON_BUSY);
    expect(h.log).not.toContain('service:start');
    const h2 = wsHarness();
    h2.state.busy = true;
    await executeWorkspaceWrite(h2.ctx, wsSteps(h2, async () => ({ changed: true, value: 'x' })), false);
    expect(h2.log).not.toContain('check:busy');
    expect(h2.log).toContain('service:start');
  });

  test('준비 도중 취소되면 시작하지 않음, 실행기가 없으면 실행하지 않음', async () => {
    const h = wsHarness();
    const r = await executeWorkspaceWrite(
      h.ctx,
      wsSteps(h, async () => ({ changed: true, value: 'x' }), {
        prepare: async () => {
          h.controller.abort();
          return { ok: true, plan: 'plan' };
        },
      }),
      false,
    );
    expect(textOf(r)).toContain(CONFIRM_CANCELLED);
    expect(h.log).not.toContain('service:start');
    const h2 = wsHarness({ noWriter: true });
    const r2 = await executeWorkspaceWrite(h2.ctx, wsSteps(h2, async () => ({ changed: true, value: 'x' })), false);
    expect(textOf(r2)).toContain(NO_WRITER);
  });

  test('다시 확인과 서비스 시작 사이에 틈이 없다(마이크로태스크가 끼지 않음)', async () => {
    const h = wsHarness();
    let between = false;
    const r = executeWorkspaceWrite(
      h.ctx,
      wsSteps(h, async () => ({ changed: true, value: 'x' }), {
        recheck: () => {
          h.log.push('recheck');
          void Promise.resolve().then(() => {
            between = !h.log.includes('service:start');
          });
          return null;
        },
      }),
      false,
    );
    await r;
    expect(between).toBe(false);
  });

  test('바뀌는 것이 없으면 서비스를 부르지 않고 outcome null, 바뀌지 않은 결과는 기록하지 않음', async () => {
    const h = wsHarness();
    await executeWorkspaceWrite(h.ctx, wsSteps(h, async () => ({ changed: true, value: 'x' }), { hasChanges: () => false }), false);
    expect(h.log).toEqual(['prepare', 'recheck', 'getSession', 'report:null:false']);
    const h2 = wsHarness();
    await executeWorkspaceWrite(h2.ctx, wsSteps(h2, async () => ({ changed: false, value: 'same' })), false);
    expect(h2.log).not.toContain('record');
    expect(h2.log[h2.log.length - 1]).toBe('report:same:false');
  });

  test('서비스 실패 = reportFailure, 기록 없음 / 숨김 창 저장은 정의가 원할 때만', async () => {
    const h = wsHarness();
    h.state.hidden = true;
    const r = await executeWorkspaceWrite(
      h.ctx,
      wsSteps(h, async () => {
        throw new Error('boom');
      }, { mayHaveChangedOnFailure: () => true }),
      false,
    );
    expect(textOf(r)).toBe('failed');
    expect(h.log).toEqual(['prepare', 'recheck', 'getSession', 'service:start', 'failure:boom']);
    const h2 = wsHarness();
    h2.state.hidden = true;
    await executeWorkspaceWrite(
      h2.ctx,
      wsSteps(h2, async () => {
        throw new Error('boom');
      }, { mayHaveChangedOnFailure: () => true, flushWhenHidden: true }),
      false,
    );
    expect(h2.log).toContain('flushHidden');
    const h3 = wsHarness();
    h3.state.hidden = true;
    await executeWorkspaceWrite(h3.ctx, wsSteps(h3, async () => ({ changed: true, value: 'y' }), { flushWhenHidden: true }), false);
    expect(h3.log.slice(-3)).toEqual(['record', 'flushHidden', 'report:y:true']);
    const h4 = wsHarness();
    h4.state.hidden = true;
    await executeWorkspaceWrite(h4.ctx, wsSteps(h4, async () => ({ changed: true, value: 'z' })), false);
    expect(h4.log).not.toContain('flushHidden');
  });

  test('기록이 던져도 결과는 그대로', async () => {
    const h = wsHarness();
    const r = await executeWorkspaceWrite(
      h.ctx,
      wsSteps(h, async () => ({ changed: true, value: 'x' }), {
        activity: () => {
          throw new Error('기록 실패');
        },
      }),
      false,
    );
    expect(textOf(r)).toBe('done');
  });
});

// ── 세션 없는 활동 기록·알림 ──

interface FakeEntry {
  id: number;
  seq: number;
  label: string;
}

function fakeUndo() {
  const global = { past: [] as FakeEntry[], future: [] as FakeEntry[] };
  const project = new Map<object, { past: FakeEntry[]; future: FakeEntry[] }>();
  const service: UndoEntriesReader = {
    entries: (scope) => {
      const st = (scope as any)?.kind === 'global' ? global : project.get(scope as object) ?? { past: [], future: [] };
      return { past: [...st.past], future: [...st.future] } as any;
    },
  };
  return { global, project, service };
}

function notifierHarness() {
  const u = fakeUndo();
  const notes: { text: string; action?: ToastAction }[] = [];
  const state = { attended: true, cur: undefined as object | undefined, attend: undefined as undefined | (() => void) };
  const undo = jest.fn();
  const flushEdit = jest.fn();
  const notifier = createAgentActivityNotifier({
    attended: () => state.attended,
    onAttend: (l) => {
      state.attend = l;
      return () => {
        state.attend = undefined;
      };
    },
    notify: (text, action) => {
      notes.push(action ? { text, action } : { text });
    },
    curSession: () => state.cur,
    service: u.service,
    flushEdit,
    undo,
  });
  return { ...u, notes, state, undo, flushEdit, notifier };
}

describe('세션 없는 활동 기록·알림(작업 공간 범위)', () => {
  test('기록 줄의 모양 — 없는 칸은 빈 값(프로젝트 빈 칸·바뀐 수 1·대상 없음)', () => {
    expect(workspaceActivityFields({ tool: 'scene_manage', label: '에이전트: 만들기' })).toEqual({
      project: '',
      tool: 'scene_manage',
      label: '에이전트: 만들기',
      changedCount: 1,
      targets: [],
    });
    const log = new AgentActivityLog(5, () => 42);
    const item = log.add(workspaceActivityFields({ tool: 'scene_manage', label: 'x', project: 'P', targets: ['a'], changedCount: 3 }));
    expect(item).toEqual({ id: 1, at: 42, project: 'P', tool: 'scene_manage', label: 'x', changedCount: 3, targets: ['a'] });
  });

  test('되돌리기 항목 id 가 없으면 단추 없는 알림(문구 틀은 프로젝트 기록과 같음)', () => {
    const h = notifierHarness();
    h.notifier.reportWorkspace({ tool: 'scene_manage', label: '에이전트: 프로젝트 만들기: A' });
    expect(h.notes).toEqual([{ text: AGENT_ACTIVITY_TEXT.singleNoButton('프로젝트 만들기: A') }]);
  });

  test('전역 항목 id 가 있으면 단추 — 그 항목이 다음 차례면 열린 프로젝트가 없어도 보통 되돌리기 한 번', () => {
    const h = notifierHarness();
    h.global.past.push({ id: 7, seq: 10, label: 'L' });
    h.notifier.reportWorkspace({ tool: 'scene_manage', label: '에이전트: 폴더', undoEntryId: 7 });
    expect(h.notes[0].text).toBe(AGENT_ACTIVITY_TEXT.single('폴더'));
    expect(h.notes[0].action!.label).toBe(AGENT_ACTIVITY_TEXT.undoButton);
    h.notes[0].action!.run();
    expect(h.flushEdit).toHaveBeenCalledTimes(1);
    expect(h.undo).toHaveBeenCalledWith(undefined);
  });

  test('열린 프로젝트가 바뀌어도 전역 항목은 「다른 프로젝트」 안내를 하지 않는다 — 프로젝트 스택 맨 위가 더 최근이면 묻힘', () => {
    const h = notifierHarness();
    const p = {};
    h.state.cur = p;
    h.global.past.push({ id: 7, seq: 10, label: 'L' });
    h.notifier.reportWorkspace({ tool: 'scene_manage', label: 'x', undoEntryId: 7 });
    h.state.cur = {};
    h.notes[0].action!.run();
    expect(h.undo).toHaveBeenCalledTimes(1);
    expect(h.notes).toHaveLength(1);
    // 프로젝트 스택에 더 최근 항목 → 묻힘
    const q = {};
    h.state.cur = q;
    h.project.set(q, { past: [{ id: 9, seq: 11, label: 'P' }], future: [] });
    h.notes[0].action!.run();
    expect(h.undo).toHaveBeenCalledTimes(1);
    expect(h.notes[1].text).toBe(AGENT_ACTIVITY_TEXT.notTop);
  });

  test('전역 항목 상태 — 묻힘·이미 되돌림·없음', () => {
    const u = fakeUndo();
    u.global.past.push({ id: 1, seq: 1, label: 'a' }, { id: 2, seq: 2, label: 'b' });
    u.global.future.push({ id: 3, seq: 3, label: 'c' });
    expect(agentGlobalUndoState(u.service, undefined, 2)).toBe('next');
    expect(agentGlobalUndoState(u.service, undefined, 1)).toBe('buried');
    expect(agentGlobalUndoState(u.service, undefined, 3)).toBe('undone');
    expect(agentGlobalUndoState(u.service, undefined, 99)).toBe('gone');
    const p = {};
    u.project.set(p, { past: [{ id: 5, seq: 1, label: 'old' }], future: [] });
    expect(agentGlobalUndoState(u.service, p, 2)).toBe('next');
  });

  test('초점이 없으면 미뤘다가 — 프로젝트 기록과 섞여도 여러 건이면 합쳐 한 번(단추 없음)', () => {
    const h = notifierHarness();
    h.state.attended = false;
    h.notifier.reportWorkspace({ tool: 'scene_manage', label: 'w' });
    h.notifier.report({ session: {}, project: 'P', tool: 'scene_prompt_edit', label: 'p', changedCount: 1, targets: [] });
    expect(h.notifier.pendingCount()).toBe(2);
    h.state.attended = true;
    h.state.attend!();
    expect(h.notes).toEqual([{ text: AGENT_ACTIVITY_TEXT.many(2) }]);
  });
});
