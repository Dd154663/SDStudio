// AI 에이전트 A2 파트 1 — 행동 정의 등록 검사·열림/닫힘·judge 판정표·권한 모드·접속점 노출 규칙·도구 목록 불변.
import { AGENT_SERVER_INSTRUCTIONS } from '../../../main/agent/mcpProtocol';
import {
  ActionContext,
  ActionDef,
  ActionInputError,
  ActionKind,
  ActionRecovery,
  ActionRegistryError,
  AgentWriteReadiness,
  createActionRegistry,
  readArgs,
} from '../agent/agentActions';
import {
  CLOSED_REASON_ANDROID_OS_TRASH,
  CLOSED_REASON_BAD_RECOVERY,
  CLOSED_REASON_CONFIRM_UNDO,
  CLOSED_REASON_RECOVERY_NONE,
  WRITE_REASON_BUSY,
  WRITE_REASON_LOCK,
  WRITE_REASON_LOCK_PENDING,
  WRITE_REASON_MIRROR,
  WRITE_REASON_NO_PROJECT,
  WRITE_REASON_UNKNOWN,
  closedReasonException,
  editingSceneReason,
  isActionOpen,
  judge,
  staticClosedReason,
} from '../agent/agentGate';
import {
  CONFIRM_BUSY,
  CONFIRM_CANCELLED,
  CONFIRM_DENIED,
  CONFIRM_UNAVAILABLE,
  confirmTimeoutText,
} from '../agent/agentConfirm';
import type { AgentConfirmAnswer, AgentConfirmRequest } from '../agent/agentActions';
import {
  AGENT_ENDPOINT_KINDS,
  NOT_YET_PREVIEWABLE,
  callEndpointAction,
  endpointToolList,
  slimInputSchema,
  findEndpointAction,
} from '../agent/agentEndpoint';
import {
  AGENT_MODE_INFO,
  AGENT_MODE_TABLE,
  AGENT_PERMISSION_MODES,
  AGENT_SELECTABLE_PERMISSION_MODES,
  AgentPermissionMode,
  DEFAULT_AGENT_PERMISSION_MODE,
  agentModeDecision,
  agentModeDenyReason,
  agentModeDescription,
  AGENT_MODE_MCP_DESCRIPTIONS,
  modesAllowing,
  normalizeAgentConnectionKind,
  normalizeAgentPermissionMode,
} from '../agent/agentPermission';
import type { AgentConnectionKind } from '../agent/agentPermission';
import { applyAgentSettingsPatch, normalizeAgentSettings, runtimeAgentPermissionMode } from '../../../shared/agentSettings';
import { contextSettingsOf } from '../agent/agentBridge';
import { AGENT_ACTIONS, AgentReadDeps, isAgentToolName, listAgentTools } from '../agent/agentReadTools';
import { AGENT_TOOL_DEFS, AGENT_TOOL_NAMES } from '../agent/agentToolDefs';
import { handleAgentToolCall } from '../agent/agentBridge';

type FakeInput = { scenes: string[] };

function fakeDef(over: Partial<ActionDef<FakeInput, any, unknown>> = {}): ActionDef<FakeInput, any, unknown> {
  return {
    name: 'fake_edit',
    title: '가짜 편집',
    description: '테스트 전용',
    kind: 'edit',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    parse: (args) => {
      const obj = readArgs(args, ['scenes']);
      const scenes = obj.scenes ?? [];
      if (!Array.isArray(scenes)) throw new ActionInputError('scenes 는 배열이어야 합니다.');
      return { scenes: scenes as string[] };
    },
    humanConfirm: false,
    recovery: 'undo',
    available: () => true,
    describe: (input) => `씬 ${input.scenes.length}개 편집`,
    targetScenes: (input) => input.scenes.map((name) => ({ type: 'scene' as const, name })),
    run: jest.fn(async () => ({ content: [{ type: 'text', text: 'done' }] })),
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

/** write 에 null 을 주면 쓰기 재료 없음(undefined). */
function ctxOf(write: AgentWriteReadiness | null = okWrite, platform: 'desktop' | 'android' = 'desktop'): ActionContext<unknown> {
  return { platform, deps: {}, write: write ?? undefined };
}

const input: FakeInput = { scenes: ['a'] };

describe('열림/닫힘 계산', () => {
  const cases: [string, Partial<ActionDef<FakeInput, any, unknown>>, string | null, string | null][] = [
    // 이름, 속성, PC 결과, Android 결과
    ['exception 있음', { exception: 'settings' }, closedReasonException('settings'), closedReasonException('settings')],
    ['recovery none', { recovery: 'none' }, CLOSED_REASON_RECOVERY_NONE, CLOSED_REASON_RECOVERY_NONE],
    ['humanConfirm + undo', { humanConfirm: true, recovery: 'undo' }, CLOSED_REASON_CONFIRM_UNDO, CLOSED_REASON_CONFIRM_UNDO],
    ['os-trash', { kind: 'delete', recovery: 'os-trash' }, null, CLOSED_REASON_ANDROID_OS_TRASH],
    ['humanConfirm + trash 는 열림', { kind: 'delete', humanConfirm: true, recovery: 'trash' }, null, null],
    ['undo(확인 없음)는 열림', { recovery: 'undo' }, null, null],
    ['read none-needed 는 열림', { kind: 'read', recovery: 'none-needed' }, null, null],
    ['exception 이 recovery 보다 먼저', { exception: 'account', recovery: 'none' }, closedReasonException('account'), closedReasonException('account')],
  ];
  test.each(cases)('%s', (_n, over, pc, android) => {
    const def = fakeDef(over);
    expect(staticClosedReason(def, 'desktop')).toBe(pc);
    expect(staticClosedReason(def, 'android')).toBe(android);
    expect(isActionOpen(def, 'desktop')).toBe(pc === null);
  });

  test('입력에 따라 갈리는 recovery — 목록에는 열림, 호출 때 그 입력으로 닫힘', () => {
    const def = fakeDef({ recovery: (i: FakeInput) => (i.scenes.length > 1 ? 'none' : 'undo') });
    expect(isActionOpen(def, 'desktop')).toBe(true);
    expect(judge(def, { scenes: ['a'] }, ctxOf(), 'edit-auto')).toEqual({ verdict: 'allow' });
    expect(judge(def, { scenes: ['a', 'b'] }, ctxOf(), 'edit-auto')).toEqual({
      verdict: 'forbidden',
      reason: CLOSED_REASON_RECOVERY_NONE,
    });
  });

  test('함수 recovery 가 edit 에 none-needed 를 내면 금지', () => {
    const def = fakeDef({ recovery: () => 'none-needed' as ActionRecovery });
    expect(judge(def, input, ctxOf(), 'auto')).toEqual({ verdict: 'forbidden', reason: CLOSED_REASON_BAD_RECOVERY });
  });
});

describe('judge 판정표', () => {
  const expected: Record<AgentPermissionMode, Record<'edit' | 'delete' | 'generate', string>> = {
    // 덩어리 1 파트 1-3 — 계획 모드의 삭제는 미리보기(편집과 같게)
    plan: { edit: 'preview', delete: 'preview', generate: 'forbidden' },
    confirm: { edit: 'ask', delete: 'ask', generate: 'ask' },
    'edit-auto': { edit: 'allow', delete: 'ask', generate: 'ask' },
    auto: { edit: 'allow', delete: 'allow', generate: 'allow' },
  };
  const recoveryOf: Record<'edit' | 'delete' | 'generate', ActionRecovery> = {
    edit: 'undo',
    delete: 'trash',
    generate: 'none-needed',
  };
  for (const mode of AGENT_PERMISSION_MODES) {
    for (const kind of ['edit', 'delete', 'generate'] as const) {
      test(`${mode} × ${kind}`, () => {
        const def = fakeDef({ kind, recovery: recoveryOf[kind] });
        const v = judge(def, input, ctxOf(), mode);
        expect(v.verdict).toBe(expected[mode][kind]);
        if (v.verdict === 'ask') {
          expect(v.kind).toBe(kind === 'generate' ? 'anlas' : kind);
          expect(v.summary).toBe('씬 1개 편집');
        }
        if (v.verdict === 'forbidden') {
          expect(v.reason).toBe(agentModeDenyReason(mode, kind === 'generate' ? 'anlas' : kind));
        }
      });
    }
    test(`${mode} × read — 쓰기 재료 없이도 allow`, () => {
      const def = fakeDef({ kind: 'read', recovery: 'none-needed' });
      expect(judge(def, input, ctxOf(null), mode)).toEqual({ verdict: 'allow' });
      const mirror = ctxOf({ ...okWrite, projectOpen: false, readOnlyMirror: true, lockMine: false, resourceBusy: true });
      expect(judge(def, input, mirror, mode)).toEqual({ verdict: 'allow' });
    });
  }

  test('read 도 닫힘·available 은 거친다', () => {
    expect(judge(fakeDef({ kind: 'read', recovery: 'none-needed', available: () => '지금은 안 됩니다.' }), input, ctxOf(), 'auto')).toEqual({
      verdict: 'forbidden',
      reason: '지금은 안 됩니다.',
    });
    expect(judge(fakeDef({ kind: 'read', recovery: 'none-needed', exception: 'settings' }), input, ctxOf(), 'auto').verdict).toBe(
      'forbidden',
    );
  });

  const blocks: [string, AgentWriteReadiness | null, string][] = [
    ['쓰기 재료 없음', null, WRITE_REASON_UNKNOWN],
    ['프로젝트 없음', { ...okWrite, projectOpen: false }, WRITE_REASON_NO_PROJECT],
    ['미러', { ...okWrite, readOnlyMirror: true }, WRITE_REASON_MIRROR],
    ['잠금 남의 것', { ...okWrite, lockMine: false }, WRITE_REASON_LOCK],
    ['잠금 남의 것(lockFree false)', { ...okWrite, lockMine: false, lockFree: false }, WRITE_REASON_LOCK],
    ['잠금 아직 없음(연 직후)', { ...okWrite, lockMine: false, lockFree: true }, WRITE_REASON_LOCK_PENDING],
    ['busy', { ...okWrite, resourceBusy: true }, WRITE_REASON_BUSY],
    ['편집 중인 씬', { ...okWrite, editingScenes: [{ type: 'scene', name: 'a' }] }, editingSceneReason('a')],
  ];
  test.each(blocks)('금지: %s — 어느 모드에서도 forbidden(모드보다 먼저)', (_n, write, reason) => {
    for (const mode of AGENT_PERMISSION_MODES) {
      expect(judge(fakeDef(), input, ctxOf(write), mode)).toEqual({ verdict: 'forbidden', reason });
    }
  });

  test('편집 중인 씬이 대상이 아니면(다른 씬·다른 종류) 통과', () => {
    const write = { ...okWrite, editingScenes: [{ type: 'scene' as const, name: 'b' }, { type: 'inpaint' as const, name: 'a' }] };
    expect(judge(fakeDef(), input, ctxOf(write), 'edit-auto')).toEqual({ verdict: 'allow' });
  });

  test('우선순위: 닫힘 → available → 프로젝트 → 미러 → 잠금 → busy → 편집 중 → 모드', () => {
    const all: AgentWriteReadiness = {
      projectOpen: false,
      readOnlyMirror: true,
      lockMine: false,
      resourceBusy: true,
      editingScenes: [{ type: 'scene', name: 'a' }],
    };
    const na = () => '안 됨';
    expect(judge(fakeDef({ recovery: 'none', available: na }), input, ctxOf(all), 'confirm')).toEqual({
      verdict: 'forbidden',
      reason: CLOSED_REASON_RECOVERY_NONE,
    });
    expect(judge(fakeDef({ available: na }), input, ctxOf(all), 'confirm')).toEqual({ verdict: 'forbidden', reason: '안 됨' });
    const steps: [Partial<AgentWriteReadiness>, string][] = [
      [{}, WRITE_REASON_NO_PROJECT],
      [{ projectOpen: true }, WRITE_REASON_MIRROR],
      [{ projectOpen: true, readOnlyMirror: false }, WRITE_REASON_LOCK],
      [{ projectOpen: true, readOnlyMirror: false, lockMine: true }, WRITE_REASON_BUSY],
      [{ projectOpen: true, readOnlyMirror: false, lockMine: true, resourceBusy: false }, editingSceneReason('a')],
    ];
    for (const [fix, reason] of steps) {
      expect(judge(fakeDef(), input, ctxOf({ ...all, ...fix }), 'confirm')).toEqual({ verdict: 'forbidden', reason });
    }
    // 예: confirm 모드라도 미러면 ask 가 아니라 forbidden
    expect(judge(fakeDef(), input, ctxOf({ ...okWrite, readOnlyMirror: true }), 'confirm').verdict).toBe('forbidden');
    expect(judge(fakeDef(), input, ctxOf(), 'confirm').verdict).toBe('ask');
  });

  test('Android 에서 os-trash 삭제는 auto 라도 금지', () => {
    const def = fakeDef({ kind: 'delete', recovery: 'os-trash' });
    expect(judge(def, input, ctxOf(okWrite, 'android'), 'auto')).toEqual({
      verdict: 'forbidden',
      reason: CLOSED_REASON_ANDROID_OS_TRASH,
    });
    expect(judge(def, input, ctxOf(okWrite, 'desktop'), 'auto')).toEqual({ verdict: 'allow' });
  });
});

describe('권한 모드', () => {
  test('모드·처음 값·고를 수 있는 것·이름', () => {
    expect(AGENT_PERMISSION_MODES).toEqual(['plan', 'confirm', 'edit-auto', 'auto']);
    // 「확인」은 고를 수 없다(2026-11-30 — 건별 승인은 연결한 도구 쪽). 판정표·확인 창 장치에는 남아 있다
    // 덩어리 1 파트 1-3 — 「자동」을 고를 수 있게(삭제 도구와 함께)
    expect(AGENT_SELECTABLE_PERMISSION_MODES).toEqual(['plan', 'edit-auto', 'auto']);
    expect(DEFAULT_AGENT_PERMISSION_MODE).toBe('edit-auto');
    expect(AGENT_MODE_INFO.plan.label).toBe('계획');
    expect(AGENT_MODE_INFO.confirm.label).toBe('확인');
    expect(AGENT_MODE_INFO['edit-auto'].label).toBe('편집 허용');
    expect(AGENT_MODE_INFO.auto.label).toBe('전체 허용');
    for (const m of AGENT_PERMISSION_MODES) expect(AGENT_MODE_INFO[m].description).toMatch(/[가-힣]/);
  });

  test('판정표', () => {
    expect(AGENT_MODE_TABLE).toEqual({
      // 묶음 4 — 예약(reserve): 계획 = 미리보기, 편집 자동부터 바로
      plan: { edit: 'preview', delete: 'preview', anlas: 'deny', reserve: 'preview' },
      confirm: { edit: 'ask', delete: 'ask', anlas: 'ask', reserve: 'ask' },
      // 편집 자동의 삭제·Anlas 는 표에서 「묻기」 그대로 — MCP 연결에서만 거부로 읽는다(아래 「연결 종류」)
      'edit-auto': { edit: 'allow', delete: 'ask', anlas: 'ask', reserve: 'allow' },
      auto: { edit: 'allow', delete: 'allow', anlas: 'allow', reserve: 'allow' },
    });
  });

  test('정규화 — 모르는 값은 처음 값, 「자동」은 그대로(덩어리 1 파트 1-3), 예전에 고른 「확인」은 계획(더 조심스러운 쪽)', () => {
    for (const m of ['plan', 'edit-auto', 'auto'] as const) expect(normalizeAgentPermissionMode(m)).toBe(m);
    expect(normalizeAgentPermissionMode('confirm')).toBe('plan');
    for (const bad of ['Auto', 'bypass', '', null, undefined, 3, {}]) {
      expect(normalizeAgentPermissionMode(bad)).toBe('edit-auto');
    }
  });
});

describe('등록 검사', () => {
  test('이름 중복 거부', () => {
    expect(() => createActionRegistry([fakeDef(), fakeDef()])).toThrow(ActionRegistryError);
  });

  test('none-needed 는 read·generate 에만', () => {
    expect(() => createActionRegistry([fakeDef({ kind: 'edit', recovery: 'none-needed' })])).toThrow(/none-needed/);
    expect(() => createActionRegistry([fakeDef({ kind: 'delete', recovery: 'none-needed' })])).toThrow(/none-needed/);
    expect(() => createActionRegistry([fakeDef({ kind: 'read', recovery: 'none-needed' })])).not.toThrow();
    expect(() => createActionRegistry([fakeDef({ kind: 'generate', recovery: 'none-needed' })])).not.toThrow();
  });

  test('필수 속성', () => {
    const missing = (key: string) => {
      const d: any = fakeDef();
      delete d[key];
      return d;
    };
    for (const key of ['kind', 'humanConfirm', 'recovery', 'parse', 'available', 'describe', 'run', 'title', 'description']) {
      expect(() => createActionRegistry([missing(key)])).toThrow(ActionRegistryError);
    }
    expect(() => createActionRegistry([fakeDef({ kind: 'write' as ActionKind })])).toThrow(ActionRegistryError);
    expect(() => createActionRegistry([fakeDef({ recovery: 'maybe' as ActionRecovery })])).toThrow(ActionRegistryError);
    expect(() => createActionRegistry([fakeDef({ name: 'Bad-Name' })])).toThrow(ActionRegistryError);
    expect(() => createActionRegistry([fakeDef({ exception: 'other' as any })])).toThrow(ActionRegistryError);
    expect(() =>
      createActionRegistry([fakeDef({ inputSchema: { type: 'object', properties: {}, additionalProperties: true } })]),
    ).toThrow(ActionRegistryError);
    expect(() =>
      createActionRegistry([
        fakeDef({ inputSchema: { type: 'object', properties: { a: { oneOf: [] } }, additionalProperties: false } }),
      ]),
    ).toThrow(ActionRegistryError);
  });

  test('실제 등록부 = 읽기 다섯(read·확인 없음·none-needed — 2026-12-04 통폐합 1군) 뒤에 쓰기 여덟(edit·확인 없음·undo), 그 뒤에 읽기 prompt_search(A4 파트 6)·쓰기 prompt_replace(A4 파트 7), 그 뒤에 씬 삭제·되살리기(덩어리 1 파트 1-3 — 휴지통 읽기는 scene_list 의 trash), 그 뒤에 작업 공간 읽기 project_list·이 창의 프로젝트 바꾸기 project_open(묶음 3), 이름 순서 고정', () => {
    expect(AGENT_ACTIONS.defs.map((d) => d.name)).toEqual([...AGENT_TOOL_NAMES, 'scene_edit', 'preset_edit', 'batch_insert', 'combo_edit', 'scene_arrange', 'scene_rename', 'preset_arrange', 'piece_edit', 'prompt_search', 'prompt_replace', 'delete', 'trash_restore', 'project_list', 'project_open', 'project_create', 'project_folder', 'job_status', 'job_cancel', 'project_batch_create', 'scene_write', 'character_preset_write', 'image_attach', 'queue_edit', 'queue_run', 'image_view', 'image_mark', 'image_use']);
    const byName = (n: string) => AGENT_ACTIONS.find(n)!;
    const reads = AGENT_ACTIONS.defs.slice(0, AGENT_TOOL_NAMES.length).concat([byName('prompt_search'), byName('project_list'), byName('project_open'), byName('job_status'), byName('job_cancel')]);
    const writes = AGENT_ACTIONS.defs.slice(AGENT_TOOL_NAMES.length, AGENT_TOOL_NAMES.length + 8).concat([byName('prompt_replace'), byName('trash_restore')]);
    expect(writes).toHaveLength(10);
    // 씬 삭제 — 종류 delete·사람 확인 있음(조건부 — 뜨는 쪽)·휴지통, 미리보기 있음, 관문 계산상 열림
    const del = byName('delete');
    expect({ kind: del.kind, humanConfirm: del.humanConfirm, recovery: del.recovery, exception: del.exception }).toEqual({
      kind: 'delete',
      humanConfirm: true,
      recovery: 'trash',
      exception: undefined,
    });
    expect(typeof del.preview).toBe('function');
    expect(isActionOpen(del, 'desktop')).toBe(true);
    expect(isActionOpen(del, 'android')).toBe(true);
    for (const d of reads) {
      expect(d.kind).toBe('read');
      expect(d.humanConfirm).toBe(false);
      expect(d.recovery).toBe('none-needed');
      expect(d.preview).toBeUndefined();
    }
    for (const d of writes) {
      expect(d.kind).toBe('edit');
      expect(d.humanConfirm).toBe(false);
      expect(d.recovery).toBe('undo');
      expect(typeof d.preview).toBe('function');
      expect(isActionOpen(d, 'desktop')).toBe(true);
    }
  });
});

describe('접속점 노출 규칙', () => {
  const read = fakeDef({ name: 'fake_read', kind: 'read', recovery: 'none-needed' });
  const testRegistry = () =>
    createActionRegistry<unknown>([
      read,
      fakeDef({ name: 'fake_edit', run: jest.fn(async () => ({ content: [] })) }),
      fakeDef({ name: 'fake_delete', kind: 'delete', recovery: 'trash' }),
      fakeDef({ name: 'fake_generate', kind: 'generate', recovery: 'none-needed' }),
    ]);

  test('여는 종류는 read·edit(A3 파트 3)·delete(덩어리 1 파트 1-3)·create(묶음 3 파트 3-2)·reserve(묶음 4)·generate(시작 도구 묶음) — generate 는 열림, 스위치·모드로 거른다', () => {
    // 묶음 4 — reserve(생성 예약 넣기·빼기)를 연다. 시작 도구 묶음 — generate(생성 시작·멈춤 queue_run)를 연다(정의의 available·권한 표가 거른다)
    expect(AGENT_ENDPOINT_KINDS).toEqual(['read', 'edit', 'delete', 'create', 'reserve', 'generate']);
  });

  test('생성 종류도 목록에 나오고 찾아짐(등록 순서대로, 삭제는 파괴적 표시, 생성은 열린 세계 표시) — 거르기는 정의의 available·권한 표', () => {
    const reg = testRegistry();
    expect(endpointToolList(reg, 'desktop').tools.map((t) => t.name)).toEqual(['fake_read', 'fake_edit', 'fake_delete', 'fake_generate']);
    expect(endpointToolList(reg, 'desktop').tools[3].annotations).toEqual({
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: true,
      title: '가짜 편집',
    });
    expect(endpointToolList(reg, 'desktop').tools[2].annotations).toEqual({
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: false,
      openWorldHint: false,
      title: '가짜 편집',
    });
    expect(findEndpointAction(reg, 'fake_read', 'desktop')).toBe(read);
    expect(findEndpointAction(reg, 'fake_edit', 'desktop')).toBe(reg.find('fake_edit'));
    expect(findEndpointAction(reg, 'fake_delete', 'desktop')).toBe(reg.find('fake_delete'));
    expect(findEndpointAction(reg, 'fake_generate', 'desktop')).toBe(reg.find('fake_generate'));
  });

  test('다리: 생성 종류는 목록에 있고, 모드 표가 자동에서만 실행(계획·편집 자동(MCP) = 거절, run 불리지 않음), available 이 거절하면 그 사유', async () => {
    const reg = testRegistry();
    const list = await handleAgentToolCall({ id: '1', method: 'tools/list' }, {} as AgentReadDeps, reg as any);
    expect(list.ok && (list.result as any).tools.map((t: any) => t.name)).toEqual(['fake_read', 'fake_edit', 'fake_delete', 'fake_generate']);
    const gen = reg.find('fake_generate')!;
    for (const mode of ['plan', 'edit-auto'] as const) {
      const r = await callEndpointAction(reg, 'fake_generate', {}, { ...ctxOf(), connection: 'mcp' }, mode);
      expect(r.isError).toBe(true);
      expect(gen.run).not.toHaveBeenCalled();
    }
    const ok = await callEndpointAction(reg, 'fake_generate', {}, { ...ctxOf(), connection: 'mcp' }, 'auto');
    expect(ok.isError).toBeFalsy();
    expect(gen.run).toHaveBeenCalledTimes(1);
    const off = createActionRegistry<unknown>([fakeDef({ name: 'fake_generate', kind: 'generate', recovery: 'none-needed', available: () => '스위치 꺼짐' })]);
    const r = await callEndpointAction(off, 'fake_generate', {}, { ...ctxOf(), connection: 'mcp' }, 'auto');
    expect(r).toEqual({ content: [{ type: 'text', text: '스위치 꺼짐' }], isError: true });
    expect(off.find('fake_generate')!.run).not.toHaveBeenCalled();
  });

  test('실제 등록부: 읽기 다섯 + 쓰기·작업 공간 도구를 이름으로 부를 수 있음, 통폐합 1군에서 없앤 이름은 모르는 이름(별칭 없음)', () => {
    for (const n of AGENT_TOOL_NAMES) expect(isAgentToolName(n)).toBe(true);
    for (const n of ['scene_edit', 'preset_edit', 'batch_insert', 'combo_edit', 'scene_arrange', 'scene_rename', 'preset_arrange', 'piece_edit', 'prompt_search', 'prompt_replace', 'delete', 'trash_restore', 'project_list', 'project_open', 'project_create', 'project_folder', 'job_status', 'job_cancel', 'project_batch_create']) expect(isAgentToolName(n)).toBe(true);
    for (const n of ['fake_edit', 'delete_all', '', undefined, 3]) expect(isAgentToolName(n)).toBe(false);
    for (const n of ['scene_detail', 'prompt_preview', 'trash_list', 'project_duplicate']) expect(isAgentToolName(n)).toBe(false);
  });

  test('확인 모드(ask)의 답 문구(A3 파트 5): 거부·시간 초과·다른 창·취소·실행기 없음 — 모두 「바뀌지 않음」', () => {
    expect(CONFIRM_DENIED).toBe(
      '사용자가 SDStudio 의 확인 창에서 거부했습니다. 아무것도 바뀌지 않았습니다. 같은 요청을 되풀이하지 말고 사용자에게 어떻게 할지 물어보세요.',
    );
    expect(confirmTimeoutText()).toBe(
      '사용자가 45초 안에 답하지 않아 실행하지 않았습니다(아무것도 바뀌지 않음). 사용자에게 SDStudio 창의 확인 창에 답해 달라고 알려 주세요.',
    );
    expect(CONFIRM_BUSY).toContain('다른 창');
    expect(CONFIRM_BUSY).toContain('잠시 뒤 다시');
    expect(CONFIRM_CANCELLED).toContain('호출이 취소되어 실행하지 않았습니다');
    for (const t of [CONFIRM_DENIED, confirmTimeoutText(), CONFIRM_BUSY, CONFIRM_CANCELLED, CONFIRM_UNAVAILABLE]) {
      expect(t).toMatch(/바뀌지 않/);
    }
    // 「확인 창은 준비 중」 안내는 없어졌다
    expect(CONFIRM_UNAVAILABLE).not.toContain('준비 중');
    expect(AGENT_MODE_INFO.confirm.description).toContain('「허용」');
    expect(AGENT_MODE_INFO.confirm.description).toContain('45초');
  });

  test('편집 표시의 멱등(idempotentHint) 근거: 등록부의 edit 정의는 모두 revision 을 필수로 받는다', () => {
    const edits = AGENT_ACTIONS.defs.filter((d) => d.kind === 'edit');
    expect(edits.map((d) => d.name)).toEqual(['scene_edit', 'preset_edit', 'batch_insert', 'combo_edit', 'scene_arrange', 'scene_rename', 'preset_arrange', 'piece_edit', 'prompt_replace', 'trash_restore', 'project_folder', 'scene_write', 'character_preset_write', 'image_attach', 'image_mark']);
    for (const d of edits) {
      if (d.name === 'prompt_replace') {
        // A4 파트 7 — 개정 번호 대신 바꿀 곳의 수(expected_matches)를 대조한다(같은 입력을 다시 부르면 지금 수 0 과 달라 거부 — 멱등).
        // dry_run 은 바꾸지 않으므로 수 없이 받는다 — 스키마의 required 로는 적지 못해 parse 가 지킨다.
        expect(() => d.parse({ query: 'a', replacement: 'b' })).toThrow('expected_matches');
        expect(() => d.parse({ query: 'a', replacement: 'b', dry_run: false })).toThrow('expected_matches');
        expect(() => d.parse({ query: 'a', replacement: 'b', dry_run: true })).not.toThrow();
        expect(() => d.parse({ query: 'a', replacement: 'b', expected_matches: 3 })).not.toThrow();
        continue;
      }
      if (d.name === 'piece_edit') {
        // A4 파트 5 — 번호가 연산마다 달라(add_group = library_revision, add_piece·edit_piece = 그 그룹의 revision, 같은 호출의 add_group 으로
        // 만든 그룹 = 번호 없음) 스키마의 required 로는 적지 못한다. 같은 뜻을 parse 가 지킨다: 번호 없는 연산은 입력 오류.
        expect(() => d.parse({ ops: [{ op: 'add_group', group: 'g' }] })).toThrow('library_revision');
        expect(() => d.parse({ ops: [{ op: 'add_piece', group: 'g', name: 'n' }] })).toThrow('revision');
        expect(() => d.parse({ ops: [{ op: 'edit_piece', group: 'g', name: 'n', text: 'x' }] })).toThrow('revision');
        // 같은 호출에서 만든 그룹만 번호 없이(그 그룹은 다시 부르면 add_group 이 「이미 있음」으로 거부된다)
        expect(() => d.parse({ library_revision: 'r1.a.b', ops: [{ op: 'add_group', group: 'g' }, { op: 'add_piece', group: 'g', name: 'n' }] })).not.toThrow();
        continue;
      }
      if (d.name === 'trash_restore') {
        // 2026-12-08 조각 휴지통 — 항목 모양이 갈래마다 달라(씬·프로젝트 = name·revision, 조각 = 휴지통 항목 id) 항목 required 를 스키마에서 뺐다.
        // 씬·프로젝트의 revision 은 parse 가 지키고, 조각은 휴지통 항목 id 하나가 한 번만 되살아나 두 번 불러도 같은 결과(「이미 없음」)다.
        expect(() => d.parse({ items: [{ name: 'A' }] })).toThrow('revision');
        expect(() => d.parse({ target: 'project', items: [{ name: 'A' }] })).toThrow('revision');
        expect(() => d.parse({ target: 'piece', items: [{ id: 'x' }] })).not.toThrow();
        // 묶음 5 파트 2 — 이미지 갈래는 휴지통 항목의 넣은 시각(trashedAt)이 번호 구실(그 항목이 아니면 거부, 되살아난 뒤 다시 부르면 「휴지통에 없음」)
        expect(() => d.parse({ target: 'image', items: [{ scene: 'A', name: 'a.png' }] })).toThrow('trashedAt');
        expect(() => d.parse({ target: 'image', items: [{ scene: 'A', name: 'a.png', trashedAt: '2026-12-08T00:00:00.000Z' }] })).not.toThrow();
        continue;
      }
      if (d.name === 'image_attach') {
        // 2026-12-10 variant — 변형 씬 갈래는 항목마다 그 씬의 revision 이라 최상위 required 를 스키마에서 뺐다.
        // 프리셋·공용 설정 갈래의 revision 은 parse 가 지키고, variant 항목은 스키마 items.required 와 parse 둘 다 revision 필수.
        expect(() => d.parse({ add_references: ['C:\a.png'] })).toThrow('revision');
        expect(() => d.parse({ variant: [{ scene: 'A', focus: { enabled: false } }] })).toThrow('revision');
        expect((d.inputSchema as any).properties.variant.items.required).toContain('revision');
        expect(() => d.parse({ variant: [{ scene: 'A', revision: 'r', focus: { enabled: false } }] })).not.toThrow();
        continue;
      }
      if (d.name === 'image_mark') {
        // 묶음 5 파트 2 — 즐겨찾기·이미지 북마크를 절대값(true·false)으로 정한다. 같은 입력을 다시 부르면 바뀌는 것이 없어 멱등이고,
        // 대상 검사는 번호 대신 지금 보이는 이미지 목록과 대조한다(목록에 없는 이름이 하나라도 있으면 전부 거부).
        expect(() => d.parse({ items: [{ scene: 'A', names: ['a.png'], favorite: true }] })).not.toThrow();
        expect(() => d.parse({ items: [{ scene: 'A', names: ['a.png'], favorite: 'on' }] })).toThrow();
        expect(() => d.parse({ items: [{ scene: 'A', names: ['a.png'] }] })).toThrow();
        continue;
      }
      const schema = d.inputSchema as any;
      const required: string[] = schema.required ?? [];
      // 목록 단위 번호(A4 파트 3 scene_arrange·scene_rename 의 list_revision)도 같은 근거 — 읽은 뒤 바뀌면 거부
      const top = required.includes('revision') || required.includes('list_revision');
      // 필수 배열 칸의 항목마다 revision 필수(scene_edit.edits·batch_insert.scenes)
      const inItems = Object.entries(schema.properties as Record<string, any>).some(
        ([k, p]) => required.includes(k) && p.type === 'array' && (p.items?.required ?? []).includes('revision'),
      );
      expect({ name: d.name, requiresRevision: top || inItems }).toEqual({ name: d.name, requiresRevision: true });
    }
  });

  test('종류를 열면(A3 의 한 줄) 나오고, 실행기는 parse → judge 를 거친다', async () => {
    const reg = testRegistry();
    const kinds: ActionKind[] = ['read', 'edit'];
    expect(endpointToolList(reg, 'desktop', kinds).tools.map((t) => t.name)).toEqual(['fake_read', 'fake_edit']);
    const edit = reg.find('fake_edit')!;
    const editTool = endpointToolList(reg, 'desktop', kinds).tools[1];
    expect(editTool.annotations).toEqual({
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
      title: '가짜 편집',
    });
    // 입력 검증 실패 → 금지와 같은 모양의 오류
    expect(await callEndpointAction(reg, 'fake_edit', { scenes: 'x' }, ctxOf(), 'auto', kinds)).toEqual({
      content: [{ type: 'text', text: 'scenes 는 배열이어야 합니다.' }],
      isError: true,
    });
    expect(await callEndpointAction(reg, 'fake_edit', { other: 1 }, ctxOf(), 'auto', kinds)).toMatchObject({ isError: true });
    // 금지
    expect(
      await callEndpointAction(reg, 'fake_edit', {}, ctxOf({ ...okWrite, readOnlyMirror: true }), 'auto', kinds),
    ).toEqual({ content: [{ type: 'text', text: WRITE_REASON_MIRROR }], isError: true });
    // 확인 실행기·미리보기가 없으면 ask 는 실행하지 않는다 / 미리보기가 없으면 preview 도
    expect(await callEndpointAction(reg, 'fake_edit', {}, ctxOf(), 'confirm', kinds)).toEqual({
      content: [{ type: 'text', text: CONFIRM_UNAVAILABLE }],
      isError: true,
    });
    expect(
      await callEndpointAction(reg, 'fake_edit', {}, { ...ctxOf(), confirm: async () => 'allow' as const }, 'confirm', kinds),
    ).toEqual({ content: [{ type: 'text', text: CONFIRM_UNAVAILABLE }], isError: true });
    expect(await callEndpointAction(reg, 'fake_edit', {}, ctxOf(), 'plan', kinds)).toEqual({
      content: [{ type: 'text', text: NOT_YET_PREVIEWABLE }],
      isError: true,
    });
    expect(edit.run).not.toHaveBeenCalled();
    // allow 면 실행
    expect(await callEndpointAction(reg, 'fake_edit', {}, ctxOf(), 'edit-auto', kinds)).toEqual({ content: [] });
    expect(edit.run).toHaveBeenCalledTimes(1);
  });

  test('A2 파트 4: preview 칸이 있으면 계획 모드에서 그것을 부르고 run 은 부르지 않음(확인 실행기가 없으면 ask 는 실행 안 함)', async () => {
    const preview = jest.fn(async () => ({ content: [{ type: 'text' as const, text: '바뀔 내용' }] }));
    const reg = createActionRegistry<unknown>([fakeDef({ name: 'fake_edit', preview })]);
    const kinds: ActionKind[] = ['read', 'edit'];
    expect(await callEndpointAction(reg, 'fake_edit', {}, ctxOf(), 'plan', kinds)).toEqual({
      content: [{ type: 'text', text: '바뀔 내용' }],
    });
    expect(preview).toHaveBeenCalledTimes(1);
    expect(reg.find('fake_edit')!.run).not.toHaveBeenCalled();
    expect(await callEndpointAction(reg, 'fake_edit', {}, ctxOf(), 'confirm', kinds)).toEqual({
      content: [{ type: 'text', text: CONFIRM_UNAVAILABLE }],
      isError: true,
    });
    // 실행기가 없으면 미리보기도 돌리지 않는다
    expect(preview).toHaveBeenCalledTimes(1);
    // 금지(쓰기 불가)는 미리보기보다 먼저
    expect(
      await callEndpointAction(reg, 'fake_edit', {}, ctxOf({ ...okWrite, readOnlyMirror: true }), 'plan', kinds),
    ).toEqual({ content: [{ type: 'text', text: WRITE_REASON_MIRROR }], isError: true });
    expect(preview).toHaveBeenCalledTimes(1);
    // preview 가 함수가 아니면 등록 거부
    expect(() => createActionRegistry([fakeDef({ preview: 'x' as any })])).toThrow(ActionRegistryError);
  });

  test('닫힌 행동은 종류를 열어도 목록에 없음(Android 의 os-trash 등)', () => {
    const reg = createActionRegistry<unknown>([
      fakeDef({ name: 'os_del', kind: 'delete', recovery: 'os-trash' }),
      fakeDef({ name: 'confirm_undo', humanConfirm: true, recovery: 'undo' }),
    ]);
    const kinds: ActionKind[] = ['read', 'edit', 'delete', 'generate'];
    expect(endpointToolList(reg, 'desktop', kinds).tools.map((t) => t.name)).toEqual(['os_del']);
    expect(endpointToolList(reg, 'android', kinds).tools.map((t) => t.name)).toEqual([]);
  });
});

describe('확인 모드(ask) — 미리보기 → 확인 → 허용이면 run(A3 파트 5)', () => {
  const kinds: ActionKind[] = ['read', 'edit'];
  const okPreview = () => ({
    content: [{ type: 'text' as const, text: '{}' }],
    structuredContent: { ok: true, preview: true },
  });
  function setup(answer: AgentConfirmAnswer | (() => Promise<AgentConfirmAnswer>), previewResult: any = okPreview()) {
    const preview = jest.fn(async () => previewResult);
    const run = jest.fn(async () => ({ content: [{ type: 'text' as const, text: 'done' }] }));
    const reg = createActionRegistry<unknown>([fakeDef({ name: 'fake_edit', preview, run })]);
    const requests: AgentConfirmRequest[] = [];
    const confirm = jest.fn(async (req: AgentConfirmRequest) => {
      requests.push(req);
      return typeof answer === 'function' ? answer() : answer;
    });
    return { reg, preview, run, confirm, requests };
  }

  test('미리보기가 거부(isError)면 묻지 않고 그 거부를 그대로 답한다', async () => {
    const refused = { content: [{ type: 'text' as const, text: '읽은 뒤 바뀌었습니다' }], isError: true };
    const { reg, run, confirm } = setup('allow', refused);
    expect(await callEndpointAction(reg, 'fake_edit', {}, { ...ctxOf(), confirm }, 'confirm', kinds)).toBe(refused);
    expect(confirm).not.toHaveBeenCalled();
    expect(run).not.toHaveBeenCalled();
  });

  test('통과면 확인 요청(글·요약·도구 이름·signal) → 허용이면 run 한 번', async () => {
    const { reg, preview, run, confirm, requests } = setup('allow');
    const signal = new AbortController().signal;
    const r = await callEndpointAction(reg, 'fake_edit', { scenes: ['a', 'b'] }, { ...ctxOf(), confirm, signal }, 'confirm', kinds);
    expect(r).toEqual({ content: [{ type: 'text', text: 'done' }] });
    expect(preview).toHaveBeenCalledTimes(1);
    expect(run).toHaveBeenCalledTimes(1);
    expect(requests[0]).toMatchObject({ tool: 'fake_edit', title: '가짜 편집', summary: '씬 2개 편집' });
    expect(requests[0].signal).toBe(signal);
    expect(requests[0].text).toContain('연결된 도구(에이전트)가 다음을 하려고 합니다.');
    expect(requests[0].text).toContain('씬 2개 편집');
    expect(requests[0].text).toContain('45초 안에 답하지 않으면 거부됩니다.');
  });

  test.each([
    ['deny', CONFIRM_DENIED],
    ['timeout', confirmTimeoutText()],
    ['busy', CONFIRM_BUSY],
    ['cancelled', CONFIRM_CANCELLED],
    ['이상한 값', CONFIRM_UNAVAILABLE],
  ] as const)('답 %s → run 을 부르지 않고 문구', async (answer, message) => {
    const { reg, run, confirm } = setup(answer as AgentConfirmAnswer);
    expect(await callEndpointAction(reg, 'fake_edit', {}, { ...ctxOf(), confirm }, 'confirm', kinds)).toEqual({
      content: [{ type: 'text', text: message }],
      isError: true,
    });
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(run).not.toHaveBeenCalled();
  });

  test('취소: 시작 전에 취소됐으면 아무것도 부르지 않음, 허용과 동시에 취소되면 취소가 이긴다', async () => {
    const pre = setup('allow');
    const aborted = new AbortController();
    aborted.abort();
    expect(
      await callEndpointAction(pre.reg, 'fake_edit', {}, { ...ctxOf(), confirm: pre.confirm, signal: aborted.signal }, 'confirm', kinds),
    ).toEqual({ content: [{ type: 'text', text: CONFIRM_CANCELLED }], isError: true });
    expect(pre.preview).not.toHaveBeenCalled();
    expect(pre.confirm).not.toHaveBeenCalled();

    const late = new AbortController();
    const race = setup(async () => {
      late.abort(); // 사람이 「허용」을 누른 순간 main 의 취소가 도착
      return 'allow';
    });
    expect(
      await callEndpointAction(race.reg, 'fake_edit', {}, { ...ctxOf(), confirm: race.confirm, signal: late.signal }, 'confirm', kinds),
    ).toEqual({ content: [{ type: 'text', text: CONFIRM_CANCELLED }], isError: true });
    expect(race.run).not.toHaveBeenCalled();
  });

  test('편집 자동·계획 모드는 확인 실행기를 부르지 않는다(동작 불변)', async () => {
    const { reg, preview, run, confirm } = setup('deny');
    await callEndpointAction(reg, 'fake_edit', {}, { ...ctxOf(), confirm }, 'edit-auto', kinds);
    await callEndpointAction(reg, 'fake_edit', {}, { ...ctxOf(), confirm }, 'plan', kinds);
    expect(run).toHaveBeenCalledTimes(1);
    expect(preview).toHaveBeenCalledTimes(1);
    expect(confirm).not.toHaveBeenCalled();
  });
});

describe('도구 목록 불변(읽기 다섯은 agentToolDefs 의 표와 글자 하나까지 같음 — 2026-12-04 통폐합 1군 뒤)', () => {
  // 실린 스키마는 길이·범위 값을 골라 뺀 것(slimInputSchema, 2026-12-05) — 그 밖의 값·키 순서는 표와 같다
  const before = () => ({ tools: AGENT_TOOL_DEFS.map((d) => ({ ...d, inputSchema: slimInputSchema(d.inputSchema) })) });

  const readTools = () => ({ tools: listAgentTools().tools.slice(0, AGENT_TOOL_DEFS.length) });

  test('listAgentTools 의 앞 다섯 = agentToolDefs 의 결과(값·키 순서), 뒤에 쓰기 도구(A3 파트 3)', () => {
    expect(readTools()).toEqual(before());
    expect(JSON.stringify(readTools())).toBe(JSON.stringify(before()));
    const all = listAgentTools().tools;
    // 묶음 4 — queue_edit(종류 reserve), 시작 도구 묶음 — 맨 뒤에 queue_run(종류 generate — 열린 세계 표시)
    expect(all).toHaveLength(32);
    expect(all[27].name).toBe('queue_edit');
    expect(all[28].name).toBe('queue_run');
    expect(all[28].annotations).toEqual({ readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true, title: '생성 시작·멈춤' });
    expect(all[27].annotations).toEqual({ readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false, title: '생성 예약 넣기·빼기' });
    // 덩어리 1 파트 1-3 — 씬 삭제(파괴적)·되살리기(편집) 가 이 순서로(휴지통 읽기는 scene_list 의 trash — 통폐합 1군), 묶음 3 의 도구가 그 뒤
    expect(all.slice(15).map((t) => t.name)).toEqual(['delete', 'trash_restore', 'project_list', 'project_open', 'project_create', 'project_folder', 'job_status', 'job_cancel', 'project_batch_create', 'scene_write', 'character_preset_write', 'image_attach', 'queue_edit', 'queue_run', 'image_view', 'image_mark', 'image_use']);
    // 묶음 3 — 폴더 정리는 종류 edit 의 값 그대로(되살리기와 같은 표시)
    expect(all[20].annotations).toEqual({ readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false, title: '프로젝트 폴더 정리' });
    // 묶음 3 파트 3-5a — 만들기(복제는 source 인자 — 통폐합 1군)는 종류 create 의 값 그대로(읽기 전용 아님·파괴적 아님·멱등 아님)
    expect(all[19].annotations).toEqual({ readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false, title: '프로젝트 만들기' });
    expect(all[19].description).toContain('source');
    // 묶음 3 파트 3-6 — 긴 작업 상태는 read 의 값 그대로, 중단은 read 의 값에 읽기 전용 표시만 끔(project_open 과 같은 방식)
    expect(all[21].annotations).toEqual({ readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false, title: '긴 작업 상태' });
    expect(all[22].annotations).toEqual({ readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false, title: '긴 작업 중단' });
    // 묶음 3 — 작업 공간 읽기는 읽기 전용 표시(종류 read 의 값 그대로)
    expect(all[17].annotations).toEqual({ readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false, title: '프로젝트 목록' });
    // 묶음 3 — 이 창의 프로젝트 바꾸기는 종류 read 지만 화면을 바꾸므로 읽기 전용 표시만 끈다(나머지는 read 의 값, 칸 순서 그대로)
    expect(all[18].annotations).toEqual({ readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false, title: '프로젝트 열기' });
    expect(Object.keys(all[18].annotations)).toEqual(['readOnlyHint', 'destructiveHint', 'idempotentHint', 'openWorldHint', 'title']);
    expect(all[15].annotations).toEqual({ readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false, title: '씬 삭제(휴지통으로)' });
    expect(all[16].annotations).toEqual({ readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false, title: '씬 휴지통에서 되살리기' });
    for (const phrase of ['씬 휴지통', 'trash_restore', '되돌리기 한 번', '「전체 허용」에서만', '하나씩 차례로']) {
      expect(all[15].description).toContain(phrase);
    }
    expect(all[16].description).toContain('scene_list 의 trash: true');
    expect(all[16].description).toContain('목록 맨 끝');
    // 휴지통 목록은 scene_list(읽기 전용 표시)의 trash 인자
    expect(all[1].description).toContain('trash: true');
    // 2026-12-04 도구 설명 다이어트 — 전부 아니면 전무·새 revision·권한 모드·preview·되돌리기 같은 공통 규칙은 서버 안내문에 한 번만 둔다
    // (거부 사유 — 대기 중인 예약 등 — 는 도구가 거부할 때 답하므로 설명에 나열하지 않는다)
    // 2026-12-12: 모드 이름은 화면 라벨 그대로 적는다(영어 옛 이름 Plan·Edit-auto·Auto 를 에이전트가 「자동」으로 옮겨 읽어 도구 설명의 「전체 허용」과 어긋났음)
    expect(AGENT_SERVER_INSTRUCTIONS).toContain(`「${AGENT_MODE_INFO.plan.label}」 = edits, creations and deletions are only previewed`);
    expect(AGENT_SERVER_INSTRUCTIONS).toContain(`「${AGENT_MODE_INFO['edit-auto'].label}」 = edits, creations, reservations run`);
    expect(AGENT_SERVER_INSTRUCTIONS).not.toMatch(/Edit-auto|\bAuto\b|\bPlan =/);
    expect(AGENT_SERVER_INSTRUCTIONS).toContain(`「${AGENT_MODE_INFO.auto.label}」 = deletion to the trash runs too`);
    expect(AGENT_SERVER_INSTRUCTIONS).toMatch(/Item-by-item tools \([^)]*delete[^)]*\) are not all or nothing/);
    // 설명은 다른 도구와 같이 한국어
    for (const t of all.slice(15)) expect(t.description).toMatch(/[가-힣]/);
    for (const t of all.slice(15)) expect(t.description).not.toMatch(/[$]ref|oneOf|anyOf|allOf|nullable/);
    // A4 파트 7 — 쓰기 도구 prompt_replace 는 prompt_search 뒤(2026-12-04 통폐합 1군 뒤 순번)
    expect(all[14].name).toBe('prompt_replace');
    expect(Object.keys(all[14])).toEqual(['name', 'title', 'description', 'inputSchema', 'annotations']);
    expect(all[14].annotations).toEqual({ readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false, title: '프롬프트 모두 바꾸기' });
    expect(Object.keys((all[14].inputSchema as any).properties)).toEqual([
      'query',
      'replacement',
      'match',
      'scope',
      'type',
      'scenes',
      'dry_run',
      'expected_matches',
      'comments', // A4 파트 8 — 선택 입력(생략 = 종전 그대로), 맨 뒤에 더함
    ]);
    expect((all[14].inputSchema as any).required).toEqual(['query', 'replacement']);
    for (const phrase of ['dry_run', 'expected_matches', '전역 조각·글로벌 프리셋']) {
      expect(all[14].description).toContain(phrase);
    }
    expect(all.slice(5, 13).map((t) => t.name)).toEqual(['scene_edit', 'preset_edit', 'batch_insert', 'combo_edit', 'scene_arrange', 'scene_rename', 'preset_arrange', 'piece_edit']);
    // A4 파트 6 — 읽기 도구 prompt_search 는 쓰기 도구들 뒤, 맨 끝(이미 나간 순서를 바꾸지 않음)
    expect(all[13].name).toBe('prompt_search');
    expect(Object.keys(all[13])).toEqual(['name', 'title', 'description', 'inputSchema', 'annotations']);
    expect(all[13].annotations).toEqual({ readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false, title: '프롬프트 찾기' });
    // A4 파트 8 — 선택 입력 comments 를 맨 뒤에 더함(생략 = 종전 그대로)
    expect(Object.keys((all[13].inputSchema as any).properties)).toEqual(['query', 'match', 'scope', 'type', 'offset', 'limit', 'comments']);
    expect((all[13].inputSchema as any).required).toEqual(['query']);
    for (const t of all.slice(5, 13)) {
      expect(Object.keys(t)).toEqual(['name', 'title', 'description', 'inputSchema', 'annotations']);
      expect(t.annotations).toEqual({
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
        title: t.title,
      });
      // 모델이 읽는 설명: 개정 번호를 어느 읽기 도구에서 받는가 + 그 도구가 하는 일. 형제 도구와의 차이만 적는다
      // (2026-12-05 설명 다시 보기 — 「먼저 … 읽어」 문장 대신 「revision = 읽기 도구」 꼴, 연산마다 쓰는 칸을 ops: 뒤에 적는다)
      expect(t.description).toMatch(/revision/i);
      expect(t.description).toMatch(/scene_list|preset_detail|piece_list/);
      if (t.name === 'combo_edit') {
        expect(t.description).toContain('조합 구조(열·조각)');
        expect(t.description).toContain('글·켬끔은 scene_edit');
        expect(t.description).toContain('ops: create_first_piece');
      } else if (t.name === 'scene_arrange') {
        // A4 파트 3 — 씬 목록 구성(추가·복제·순서), 지우기는 delete
        expect(t.description).toContain('add(name, columns? — 생성 씬을 끝에;');
        expect(t.description).toContain('삭제·이름 변경은 delete·scene_rename');
      } else if (t.name === 'scene_rename') {
        // A4 파트 3 — 하나씩 차례로·폴더 이동
        expect(t.description).toContain('하나씩 차례로');
        expect(t.description).toContain('이미지 폴더도 새 이름으로 옮겨집니다');
      } else if (t.name === 'preset_arrange') {
        // A4 파트 4 — 사전 세팅 목록 구성(추가·복제·이름·고르기), 고르기는 생성에 쓰는 그림체를 바꿈, add·duplicate 는 선택 불변
        expect(t.description).toContain('duplicate(name, new_name? — 끝에, 고른 것은 그대로)');
        expect(t.description).toContain('select(name — 생성 그림체가 바뀌니 사용자가 바랄 때만)');
        // (2026-12-12 사전 세팅 휴지통 — 사전 세팅 삭제는 delete 의 target: preset 으로 열림)
        expect(t.description).toContain('삭제는 delete');
      } else if (t.name === 'piece_edit') {
        // A4 파트 5 — 이 프로젝트의 조각만, 이름 바꾸기·지우기·전역 편집은 못 함, 글을 고치면 쓰는 씬이 모두 바뀜
        // (2026-12-08 조각 관리 넓히기 — 전역과의 그룹 복사 import_global·to_global 만 열림, 전역의 편집·삭제는 여전히 못 함)
        expect(t.description).toContain('이 프로젝트의 프롬프트 조각');
        // (2026-12-08 조각 휴지통 — 프로젝트 조각의 삭제는 delete 의 target: piece 로 열림)
        expect(t.description).toContain('이름 변경·전역 편집 못 함, 삭제는 delete');
        expect(t.description).toContain('import_global·to_global');
        expect(t.description).toContain('그 조각을 쓰는 모든 씬이 바뀝니다');
      } else if (t.name === 'scene_edit') {
        expect(t.description).toContain('씬 프롬프트의 글(text)과 조각 켬끔');
      } else if (t.name === 'preset_edit') {
        // 묶음 4 파트 5 — 글자만 고치던 도구가 샘플링 칸·새 씬 해상도까지 받으므로, 계열 값 보존을 알리는 구절을 본다
        expect(t.description).toContain('settings 는 지금 모델 계열의 값만 바꿉니다');
      } else {
        expect(t.description).toContain('같은 말을 쉼표로 이어 넣습니다');
      }
      expect(t.description).not.toMatch(/[$]ref|oneOf|anyOf|allOf|nullable/);
    }
    // 2026-12-04 도구 설명 다이어트 — 전부 아니면 전무·새 revision·권한 모드·preview·되돌리기 같은 공통 규칙은 서버 안내문에 한 번만 둔다
    expect(AGENT_SERVER_INSTRUCTIONS).toContain('the call changes nothing and lists every reason (all or nothing)');
    expect(AGENT_SERVER_INSTRUCTIONS).toContain('pass "last_read" as its revision (or listRevision)');
    expect(AGENT_SERVER_INSTRUCTIONS).toContain('the user chooses it in SDStudio; no tool can change it');
    expect(AGENT_SERVER_INSTRUCTIONS).toContain('preview: true means nothing was changed - tell the user so');
  });

  test('이름·순서·항목 키·annotations 고정', () => {
    const { tools } = readTools();
    expect(tools.map((t) => t.name)).toEqual([
      'project_overview',
      'scene_list',
      'tag_search',
      'preset_detail',
      'piece_list',
    ]);
    for (const t of tools) {
      expect(Object.keys(t)).toEqual(['name', 'title', 'description', 'inputSchema', 'annotations']);
      expect(t.annotations).toEqual({
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
        title: t.title,
      });
    }
    expect(tools.map((t) => t.title)).toEqual([
      '프로젝트 개요',
      '씬 목록',
      '태그 찾기',
      '사전 세팅 상세',
      '프롬프트 조각 목록',
    ]);
    // 2026-12-04 통폐합 1군 — scene_list 에 옛 scene_detail(names)·prompt_preview(preview)·trash_list(trash)를 인자로 합침(required 없음)
    expect(tools.map((t) => Object.keys((t.inputSchema as any).properties))).toEqual([
      [],
      // 묶음 5 파트 1 — images(씬마다 이미지 파일 목록)를 trash 뒤에(스키마 정의 순서)
      ['type', 'query', 'offset', 'limit', 'names', 'preview', 'trash', 'images', 'cost', 'preset'],
      ['query', 'category', 'limit'],
      // 2026-12-12 사전 세팅·캐릭터 프리셋 휴지통 — preset_detail 에 trash 와 쪽 나누기(offset·limit)를 맨 끝에
      ['workflow', 'name', 'characterPresets', 'trash', 'offset', 'limit'],
      // 2026-12-08 조각 휴지통 — piece_list 에 trash(이 프로젝트의 조각 휴지통 목록)를 맨 끝에
      ['scope', 'group', 'query', 'offset', 'limit', 'trash'],
    ]);
    expect(tools.map((t) => (t.inputSchema as any).required ?? null)).toEqual([
      null,
      null,
      ['query'],
      null,
      null,
    ]);
  });
});

describe('연결 종류(덩어리 1 파트 1-3) — 판정표는 그대로, MCP 에서만 「묻기」를 거부로', () => {
  type Conn = AgentConnectionKind | undefined;
  const conns: [string, Conn][] = [
    ['MCP', 'mcp'],
    ['앱 안', 'in-app'],
    ['없음', undefined],
  ];
  const recoveryOf: Record<'edit' | 'delete', ActionRecovery> = { edit: 'undo', delete: 'trash' };
  // 고를 수 있는 세 모드 × 종류(편집·삭제) × 연결 종류
  const expected: Record<'plan' | 'edit-auto' | 'auto', Record<'edit' | 'delete', Record<string, string>>> = {
    plan: { edit: { MCP: 'preview', '앱 안': 'preview', 없음: 'preview' }, delete: { MCP: 'preview', '앱 안': 'preview', 없음: 'preview' } },
    'edit-auto': { edit: { MCP: 'allow', '앱 안': 'allow', 없음: 'allow' }, delete: { MCP: 'forbidden', '앱 안': 'ask', 없음: 'ask' } },
    auto: { edit: { MCP: 'allow', '앱 안': 'allow', 없음: 'allow' }, delete: { MCP: 'allow', '앱 안': 'allow', 없음: 'allow' } },
  };
  for (const mode of ['plan', 'edit-auto', 'auto'] as const) {
    for (const kind of ['edit', 'delete'] as const) {
      for (const [label, connection] of conns) {
        test(`${mode} × ${kind} × ${label}`, () => {
          const def = fakeDef({ kind, recovery: recoveryOf[kind], humanConfirm: kind === 'delete' });
          const v = judge(def, input, { ...ctxOf(), ...(connection ? { connection } : {}) }, mode);
          expect(v.verdict).toBe(expected[mode][kind][label]);
        });
      }
    }
  }

  test('MCP 에서 편집 자동의 삭제 = 거부, 사유는 「지금 모드에서는 하지 않았고, 「자동」으로 바꾸면 된다」', () => {
    const def = fakeDef({ kind: 'delete', recovery: 'trash', humanConfirm: true });
    const v = judge(def, input, { ...ctxOf(), connection: 'mcp' }, 'edit-auto');
    const reason =
      '지금 권한 모드(「편집 허용」)에서는 삭제 작업을 하지 않았습니다(아무것도 바뀌지 않음). 하려면 사용자가 SDStudio 에서 권한 모드를 「전체 허용」(으)로 바꾸면 됩니다 — 도구로는 바꿀 수 없으니 사용자에게 알려 주세요.';
    expect(v).toEqual({ verdict: 'forbidden', reason });
    expect(agentModeDenyReason('edit-auto', 'delete', 'mcp')).toBe(reason);
    // 생성(Anlas)도 같은 규칙(지금 도구는 없음)
    expect(agentModeDecision('edit-auto', 'anlas', 'mcp')).toBe('deny');
    expect(agentModeDecision('edit-auto', 'anlas', 'in-app')).toBe('ask');
    expect(modesAllowing('delete', 'mcp')).toEqual(['auto']);
  });

  test('MCP 연결에서는 편집 자동의 삭제에 확인 창을 띄우지 않는다(확인 실행기·미리보기·run 모두 안 불림), 앱 안·없음은 지금처럼 확인 창 장치로', async () => {
    const preview = jest.fn(async () => ({ content: [{ type: 'text' as const, text: '{}' }], structuredContent: { ok: true, preview: true } }));
    const run = jest.fn(async () => ({ content: [{ type: 'text' as const, text: 'done' }] }));
    const reg = createActionRegistry<unknown>([fakeDef({ name: 'fake_delete', kind: 'delete', recovery: 'trash', humanConfirm: true, preview, run })]);
    const confirm = jest.fn(async () => 'allow' as const);
    const mcp = await callEndpointAction(reg, 'fake_delete', {}, { ...ctxOf(), confirm, connection: 'mcp' }, 'edit-auto');
    expect(mcp).toEqual({ content: [{ type: 'text', text: agentModeDenyReason('edit-auto', 'delete', 'mcp') }], isError: true });
    expect(confirm).not.toHaveBeenCalled();
    expect(preview).not.toHaveBeenCalled();
    expect(run).not.toHaveBeenCalled();
    for (const connection of ['in-app', undefined] as const) {
      const r = await callEndpointAction(reg, 'fake_delete', {}, { ...ctxOf(), confirm, ...(connection ? { connection } : {}) }, 'edit-auto');
      expect(r).toEqual({ content: [{ type: 'text', text: 'done' }] });
    }
    expect(confirm).toHaveBeenCalledTimes(2);
    expect(run).toHaveBeenCalledTimes(2);
    // 계획 모드의 삭제는 어느 연결에서든 미리보기만
    for (const connection of ['mcp', 'in-app', undefined] as const) {
      await callEndpointAction(reg, 'fake_delete', {}, { ...ctxOf(), confirm, ...(connection ? { connection } : {}) }, 'plan');
    }
    expect(run).toHaveBeenCalledTimes(2);
    expect(confirm).toHaveBeenCalledTimes(2);
  });

  test('확인 모드(꺼 둔 장치)도 연결 종류가 없거나 앱 안이면 지금처럼 ask, MCP 면 거부', () => {
    const def = fakeDef();
    expect(judge(def, input, ctxOf(), 'confirm').verdict).toBe('ask');
    expect(judge(def, input, { ...ctxOf(), connection: 'in-app' }, 'confirm').verdict).toBe('ask');
    expect(judge(def, input, { ...ctxOf(), connection: 'mcp' }, 'confirm').verdict).toBe('forbidden');
  });

  test('모드 설명 — 「자동」은 지금 되는 일(편집·휴지통 삭제, 「생성 맡기기」를 켜 둔 경우의 생성 시작·멈춤), 편집 자동은 연결 종류에 따라', () => {
    expect(AGENT_MODE_INFO.auto.description).toBe(
      '편집·만들기·휴지통 삭제를 바로 실행합니다. 이미지 생성 시작은 아래 「생성 맡기기」를 켠 경우에만 합니다.',
    );
    // 편집 자동은 여전히 생성 시작을 하지 않는다(사용자가 시작)
    expect(agentModeDescription('edit-auto', 'mcp')).toContain('이미지 생성 시작은 하지 않습니다');
    expect(AGENT_MODE_INFO.plan.description).toContain('삭제·만들기 포함');
    expect(agentModeDescription('edit-auto', 'mcp')).toBe(AGENT_MODE_MCP_DESCRIPTIONS['edit-auto']);
    // 묶음 3 파트 3-2: 「생성」은 이미지 생성 — 만들기(프로젝트·씬 템플릿)는 편집과 같은 급
    expect(agentModeDescription('edit-auto', 'mcp')).toContain('삭제와 이미지 생성 시작은 하지 않습니다');
    expect(agentModeDescription('edit-auto', 'in-app')).toContain('삭제와 이미지 생성은 먼저 묻습니다');
    for (const c of ['mcp', 'in-app'] as const) expect(agentModeDescription('edit-auto', c)).toContain('편집·만들기·생성 예약은 바로 실행하고');
    expect(agentModeDescription('edit-auto')).toBe(AGENT_MODE_INFO['edit-auto'].description);
    for (const m of ['plan', 'auto'] as const) expect(agentModeDescription(m, 'mcp')).toBe(AGENT_MODE_INFO[m].description);
  });

  test('연결 종류·실행 쪽 모드·설정 패치의 정규화(옛 「확인」 저장값은 계획 그대로)', () => {
    expect(normalizeAgentConnectionKind('mcp')).toBe('mcp');
    expect(normalizeAgentConnectionKind('in-app')).toBe('in-app');
    for (const bad of ['MCP', 'app', '', null, undefined, 1, {}]) expect(normalizeAgentConnectionKind(bad)).toBeUndefined();
    for (const m of ['plan', 'confirm', 'edit-auto', 'auto'] as const) expect(runtimeAgentPermissionMode(m)).toBe(m);
    expect(runtimeAgentPermissionMode('bypass')).toBe('edit-auto');
    expect(normalizeAgentSettings({ permissionMode: 'confirm' }).permissionMode).toBe('plan');
    expect(normalizeAgentSettings({ permissionMode: 'auto' }).permissionMode).toBe('auto');
    const cur = normalizeAgentSettings({});
    expect(applyAgentSettingsPatch(cur, { permissionMode: 'auto' })).toEqual({ ...cur, permissionMode: 'auto' });
    expect(applyAgentSettingsPatch(cur, { permissionMode: 'confirm' })).toBeNull();
  });

  test('다리: 요청의 context 에서 연결 종류를 꺼낸다(모르는 값은 없음 — 판정표 그대로)', () => {
    expect(contextSettingsOf({ context: { permissionMode: 'auto', promptStyle: 'guided', connection: 'mcp' } })).toEqual({
      mode: 'auto',
      promptStyle: 'guided',
      connection: 'mcp',
    });
    expect(contextSettingsOf({ context: { permissionMode: 'edit-auto', promptStyle: 'guided', connection: 'x' as any } })).toEqual({
      mode: 'edit-auto',
      promptStyle: 'guided',
    });
    expect(contextSettingsOf({})).toEqual({ mode: 'edit-auto', promptStyle: 'guided' });
  });

  test('다리: MCP 연결의 편집 자동 삭제 호출은 확인 실행기를 부르지 않고 거부 문구', async () => {
    const run = jest.fn(async () => ({ content: [{ type: 'text' as const, text: 'done' }] }));
    const reg = createActionRegistry<AgentReadDeps>([fakeDef({ name: 'fake_delete', kind: 'delete', recovery: 'trash', humanConfirm: true, run }) as any]);
    const confirm = jest.fn(async () => 'allow' as const);
    const deps = { writer: { readiness: async () => okWrite }, confirm } as unknown as AgentReadDeps;
    const res = await handleAgentToolCall(
      { id: '9', method: 'tools/call', params: { name: 'fake_delete', arguments: {} }, context: { permissionMode: 'edit-auto', promptStyle: 'guided', connection: 'mcp' } },
      deps,
      reg,
    );
    expect(res).toEqual({
      id: '9',
      ok: true,
      result: { content: [{ type: 'text', text: agentModeDenyReason('edit-auto', 'delete', 'mcp') }], isError: true },
    });
    expect(confirm).not.toHaveBeenCalled();
    expect(run).not.toHaveBeenCalled();
    const auto = await handleAgentToolCall(
      { id: '10', method: 'tools/call', params: { name: 'fake_delete', arguments: {} }, context: { permissionMode: 'auto', promptStyle: 'guided', connection: 'mcp' } },
      deps,
      reg,
    );
    expect(auto).toEqual({ id: '10', ok: true, result: { content: [{ type: 'text', text: 'done' }] } });
  });
});
