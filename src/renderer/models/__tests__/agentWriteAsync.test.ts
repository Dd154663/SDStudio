// AI 에이전트 A4 파트 1 — 기다림이 끼는 행동의 실행 순서(agentWriteShared.executeAsyncWrite·applyEachInOrder)를 가짜 단계로 확인한다.
// 쓰는 도구는 아직 없다(파트 3 의 씬 이름 변경이 처음). 확인하는 것:
//   · 순서: 준비 → 작성 방식 검사 → 동기 확인(같은 세션·미러·busy·준비 다시·사람 충돌·취소) → 서비스 호출 시작 → (기다림) → 기록·알림 → 숨김 창 저장 → 결과
//   · 동기 확인이 끝난 뒤 서비스 호출을 시작하기까지 틈이 없다(그 사이에 마이크로태스크가 돌지 않음)
//   · 서비스 실패 = reportFailure(일부가 바뀌었을 수 있으면 숨김 창 저장 한 번), 기록·알림은 성공해서 바뀌었을 때만
//   · 취소 신호는 호출 시작 전에만 본다
//   · 대상 하나씩(applyEachInOrder): 첫 대상은 같은 동기 흐름에서 시작, 실패 뒤는 건너뜀(선택)
// 기존 동기 길(executeWrite)의 동작은 agentWriteTools.test.ts 가 그대로 지킨다.
import {
  ALL_OR_NOTHING_HEAD,
  applyEachInOrder,
  AsyncWriteOutcome,
  AsyncWriteSteps,
  executeAsyncWrite,
  executeWrite,
  HUMAN_TYPING,
  listRevisionProblem,
  PARTIAL_CHANGE_NOTE,
  REVISION_CHANGED,
  REVISION_LIST_CHANGED,
  REVISION_LIST_MALFORMED,
  REVISION_OTHER_PROJECT,
  revisionProblem,
  WriteSteps,
} from '../agent/agentWriteShared';
import type { AgentHumanEdit, AgentWriteOps } from '../agent/agentWriteShared';
import { CONFIRM_CANCELLED } from '../agent/agentConfirm';
import { WRITE_REASON_BUSY, WRITE_REASON_MIRROR } from '../agent/agentGate';
import type { ActionContext } from '../agent/agentActions';
import type { AgentReadDeps, AgentSessionView } from '../agent/agentReadTools';
import type { AgentToolResult } from '../agent/agentEndpoint';
import { makeRevision, sceneListRevision } from '../agent/agentRevision';

const session: AgentSessionView = { name: '프로젝트', id: 'uuid-1', scenes: new Map(), inpaints: new Map() };

interface Harness {
  log: string[];
  state: { mirror: boolean; busy: boolean; human: AgentHumanEdit; hidden: boolean; fingerprint: string; session: AgentSessionView };
  writer: AgentWriteOps;
  ctx: ActionContext<AgentReadDeps>;
  controller: AbortController;
  recorded: unknown[];
}

function harness(): Harness {
  const log: string[] = [];
  const recorded: unknown[] = [];
  const state = { mirror: false, busy: false, human: { kind: 'none' } as AgentHumanEdit, hidden: false, fingerprint: 'f1', session };
  const writer = {
    readiness: async () => ({ projectOpen: true, readOnlyMirror: false, lockMine: true, resourceBusy: false, editingScenes: [] }),
    humanEditOwner: () => {
      log.push('check:human');
      return state.human;
    },
    editingScenesNow: () => {
      log.push('check:editing');
      return [];
    },
    resourceBusyNow: () => {
      log.push('check:busy');
      return state.busy;
    },
    mirrorNow: () => {
      log.push('check:mirror');
      return state.mirror;
    },
    isWindowHidden: () => state.hidden,
    flushHiddenWindow: async () => {
      log.push('flushHidden');
    },
    recordApplied: (rec: unknown) => {
      log.push('record');
      recorded.push(rec);
    },
  } as unknown as AgentWriteOps;
  const controller = new AbortController();
  const deps = { getSession: () => state.session, writer } as unknown as AgentReadDeps;
  const ctx: ActionContext<AgentReadDeps> = { platform: 'desktop', deps, promptStyle: 'natural', signal: controller.signal };
  return { log, state, writer, ctx, controller, recorded };
}

const ok = (text: string): AgentToolResult => ({ content: [{ type: 'text', text }], structuredContent: { text } });
const textOf = (r: AgentToolResult) => r.content[0].text;

interface Outcome extends AsyncWriteOutcome {
  value: string;
}

/** 가짜 단계 — service 가 서비스 호출(첫 await 전에 log 'service:start'). */
function steps(
  h: Harness,
  service: () => Promise<Outcome>,
  over: Partial<AsyncWriteSteps<string, Outcome>> = {},
): AsyncWriteSteps<string, Outcome> {
  return {
    session,
    prepare: () => {
      h.log.push('prepare');
      return { ok: true, plan: 'plan', edits: [], fingerprint: h.state.fingerprint };
    },
    preview: () => {
      h.log.push('preview');
      return ok('preview');
    },
    hasChanges: () => true,
    targets: () => ({ scenes: [{ type: 'scene', name: '씬' }], workflow: false }),
    applyAsync: () => {
      h.log.push('service:start');
      return service();
    },
    report: (_plan, _style, extra) => {
      h.log.push(`report:${extra.outcome ? extra.outcome.value : 'null'}:${extra.savedNow}`);
      return ok('done');
    },
    reportFailure: (_plan, error) => {
      h.log.push(`failure:${(error as Error).message}`);
      return { content: [{ type: 'text', text: `실패 ${PARTIAL_CHANGE_NOTE}` }], isError: true };
    },
    activity: (_plan, outcome) => ({ tool: 'scene_prompt_edit', label: `에이전트: ${outcome.value}`, changedCount: 1, targets: ['씬'] }),
    ...over,
  };
}

const settle = () => new Promise((r) => setTimeout(r, 0));

describe('executeAsyncWrite — 순서', () => {
  test('준비 → 동기 확인 → 서비스 호출 시작 → 기다림 → 기록 → 숨김 창 저장 → 결과', async () => {
    const h = harness();
    h.state.hidden = true;
    let resolve!: (v: Outcome) => void;
    const run = executeAsyncWrite(
      h.ctx,
      steps(h, () => {
        h.log.push('service:waiting');
        return new Promise<Outcome>((r) => {
          resolve = r;
        });
      }),
      false,
    );
    await settle();
    // 서비스가 끝나기 전 — 기록·결과가 아직 없다
    expect(h.log).toEqual([
      'prepare',
      'check:mirror',
      'check:busy',
      'prepare',
      'check:human',
      'check:editing',
      'service:start',
      'service:waiting',
    ]);
    h.log.push('service:done');
    resolve({ changed: true, value: 'v' });
    const r = await run;
    expect(textOf(r)).toBe('done');
    expect(h.log.slice(-4)).toEqual(['service:done', 'record', 'flushHidden', 'report:v:true']);
    expect(h.recorded).toEqual([
      { tool: 'scene_prompt_edit', label: '에이전트: v', changedCount: 1, targets: ['씬'], session, project: '프로젝트' },
    ]);
  });

  test('동기 확인과 서비스 호출 시작 사이에 틈이 없다 — 마지막 확인 때 넣은 마이크로태스크가 시작보다 늦게 돈다', async () => {
    const h = harness();
    const writer = h.writer as any;
    const editing = writer.editingScenesNow;
    writer.editingScenesNow = () => {
      // 마지막 동기 확인 중에 마이크로태스크를 넣는다 — 확인과 호출 사이에 await 가 있으면 이것이 먼저 돈다
      void Promise.resolve().then(() => h.log.push('microtask'));
      return editing();
    };
    let startedBeforeMicrotask: boolean | undefined;
    await executeAsyncWrite(
      h.ctx,
      steps(h, async () => {
        startedBeforeMicrotask = !h.log.includes('microtask');
        return { changed: true, value: 'v' };
      }),
      false,
    );
    expect(startedBeforeMicrotask).toBe(true);
    expect(h.log.indexOf('service:start')).toBeLessThan(h.log.indexOf('microtask'));
  });

  test('작성 방식 검사(기다림) 도중 대상이 바뀌면 시작하지 않는다(지문 대조) — 미러·busy·입력 중도 시작 전에 거부', async () => {
    for (const [change, reason] of [
      [(h: Harness) => (h.state.fingerprint = 'f2'), REVISION_CHANGED],
      [(h: Harness) => (h.state.mirror = true), WRITE_REASON_MIRROR],
      [(h: Harness) => (h.state.busy = true), WRITE_REASON_BUSY],
      [(h: Harness) => (h.state.human = { kind: 'unknown' }), HUMAN_TYPING],
      [(h: Harness) => (h.state.session = { ...session }), REVISION_OTHER_PROJECT],
    ] as const) {
      const h = harness();
      const service = jest.fn(async () => ({ changed: true, value: 'v' }));
      const s = steps(h, service);
      const prepare = s.prepare;
      let calls = 0;
      s.prepare = () => {
        const out = prepare();
        // 첫 준비 뒤(작성 방식 검사의 기다림 동안) 사람이 무엇인가 바꾼다
        if (++calls === 1) void Promise.resolve().then(() => change(h));
        return out;
      };
      const r = await executeAsyncWrite(h.ctx, s, false);
      expect(r.isError).toBe(true);
      expect(textOf(r)).toContain(reason);
      expect(service).not.toHaveBeenCalled();
      expect(h.recorded).toEqual([]);
    }
  });

  test('계획 모드는 서비스를 부르지 않는다, 바뀌는 것이 없으면 부르지 않고 outcome null 로 답한다(기록 없음)', async () => {
    const h = harness();
    const service = jest.fn(async () => ({ changed: true, value: 'v' }));
    expect(textOf(await executeAsyncWrite(h.ctx, steps(h, service), true))).toBe('preview');
    expect(service).not.toHaveBeenCalled();
    const h2 = harness();
    await executeAsyncWrite(h2.ctx, steps(h2, service, { hasChanges: () => false }), false);
    expect(service).not.toHaveBeenCalled();
    expect(h2.log[h2.log.length - 1]).toBe('report:null:false');
    expect(h2.recorded).toEqual([]);
  });

  test('서비스가 끝났지만 바뀐 것이 없으면(changed false) 기록·숨김 창 저장을 하지 않는다', async () => {
    const h = harness();
    h.state.hidden = true;
    await executeAsyncWrite(h.ctx, steps(h, async () => ({ changed: false, value: 'same' })), false);
    expect(h.log).not.toContain('record');
    expect(h.log).not.toContain('flushHidden');
    expect(h.log[h.log.length - 1]).toBe('report:same:false');
  });

  test('실행기가 없으면 시작하지 않는다', async () => {
    const h = harness();
    const service = jest.fn(async () => ({ changed: true, value: 'v' }));
    const ctx = { ...h.ctx, deps: { ...h.ctx.deps, writer: undefined } };
    const r = await executeAsyncWrite(ctx, steps(h, service), false);
    expect(r.isError).toBe(true);
    expect(service).not.toHaveBeenCalled();
  });
});

describe('executeAsyncWrite — 실패', () => {
  test('서비스가 거부하면 reportFailure(기록·알림 없음), 일부가 바뀌었을 수 있다고 하면 숨김 창 저장 한 번', async () => {
    for (const mayHaveChanged of [false, true]) {
      const h = harness();
      h.state.hidden = true;
      const r = await executeAsyncWrite(
        h.ctx,
        steps(h, async () => {
          throw new Error('폴더 이동 실패');
        }, { mayHaveChangedOnFailure: () => mayHaveChanged }),
        false,
      );
      expect(r.isError).toBe(true);
      expect(textOf(r)).toContain(PARTIAL_CHANGE_NOTE);
      expect(h.log).toContain('failure:폴더 이동 실패');
      expect(h.log).not.toContain('record');
      expect(h.recorded).toEqual([]);
      expect(h.log.includes('flushHidden')).toBe(mayHaveChanged);
    }
  });

  test('applyAsync 가 async 가 아닌 함수로 바로 던져도 같은 실패 길(reportFailure)', async () => {
    const h = harness();
    const s = steps(h, async () => ({ changed: true, value: 'v' }));
    s.applyAsync = () => {
      throw new Error('바로 실패');
    };
    const r = await executeAsyncWrite(h.ctx, s, false);
    expect(r.isError).toBe(true);
    expect(h.log).toContain('failure:바로 실패');
    expect(h.recorded).toEqual([]);
  });

  test('기록·알림이 던져도 결과는 정상', async () => {
    const h = harness();
    (h.writer as any).recordApplied = () => {
      throw new Error('알림 실패');
    };
    const r = await executeAsyncWrite(h.ctx, steps(h, async () => ({ changed: true, value: 'v' })), false);
    expect(textOf(r)).toBe('done');
  });
});

describe('executeAsyncWrite — 취소', () => {
  test('시작 전(작성 방식 검사 도중)에 취소되면 시작하지 않는다', async () => {
    const h = harness();
    const service = jest.fn(async () => ({ changed: true, value: 'v' }));
    const s = steps(h, service);
    const prepare = s.prepare;
    let calls = 0;
    s.prepare = () => {
      const out = prepare();
      if (++calls === 1) void Promise.resolve().then(() => h.controller.abort());
      return out;
    };
    const r = await executeAsyncWrite(h.ctx, s, false);
    expect(textOf(r)).toBe(CONFIRM_CANCELLED);
    expect(service).not.toHaveBeenCalled();
  });

  test('시작한 뒤의 취소는 보지 않는다 — 서비스가 끝까지 가고 결과·기록은 그대로', async () => {
    const h = harness();
    let resolve!: (v: Outcome) => void;
    const run = executeAsyncWrite(
      h.ctx,
      steps(h, () => new Promise<Outcome>((r) => (resolve = r))),
      false,
    );
    await settle();
    expect(h.log).toContain('service:start');
    h.controller.abort();
    resolve({ changed: true, value: 'v' });
    const r = await run;
    expect(textOf(r)).toBe('done');
    expect(h.recorded).toHaveLength(1);
  });
});

describe('applyEachInOrder — 대상 하나씩', () => {
  test('첫 대상은 부른 동기 흐름 안에서 시작한다(틈 없음), 차례대로 하나가 끝난 뒤 다음', async () => {
    const log: string[] = [];
    const pending = applyEachInOrder(['a', 'b', 'c'], async (t) => {
      log.push(`start:${t}`);
      await Promise.resolve();
      log.push(`end:${t}`);
      return t.toUpperCase();
    });
    expect(log).toEqual(['start:a']);
    const out = await pending;
    expect(log).toEqual(['start:a', 'end:a', 'start:b', 'end:b', 'start:c', 'end:c']);
    expect(out).toEqual([
      { target: 'a', status: 'done', value: 'A' },
      { target: 'b', status: 'done', value: 'B' },
      { target: 'c', status: 'done', value: 'C' },
    ]);
  });

  test('실패하면 그 뒤는 시작하지 않는다(skipped) — stopAfterFailure false 면 계속', async () => {
    const run = async (t: string) => {
      if (t === 'b') throw new Error('b 실패');
      return t;
    };
    const stopped = await applyEachInOrder(['a', 'b', 'c'], run);
    expect(stopped.map((x) => x.status)).toEqual(['done', 'failed', 'skipped']);
    expect((stopped[1] as any).error.message).toBe('b 실패');
    const continued = await applyEachInOrder(['a', 'b', 'c'], run, { stopAfterFailure: false });
    expect(continued.map((x) => x.status)).toEqual(['done', 'failed', 'done']);
  });

  test('applyAsync 에서 쓰면 대상별 결과를 모아 답한다(일부 실패 — 앞의 것은 바뀐 채, 기록은 바뀐 것이 있을 때만)', async () => {
    const h = harness();
    interface Each extends AsyncWriteOutcome {
      value: string;
      items: { target: string; status: string }[];
    }
    let results: Each | undefined;
    const s: AsyncWriteSteps<string, Each> = {
      ...(steps(h, async () => ({ changed: false, value: '' })) as unknown as AsyncWriteSteps<string, Each>),
      applyAsync: async () => {
        const items = await applyEachInOrder(['a', 'b'], async (t) => {
          if (t === 'b') throw new Error('b 실패');
          return t;
        });
        return { changed: items.some((x) => x.status === 'done'), value: 'each', items };
      },
      report: (_p, _s, extra) => {
        results = extra.outcome ?? undefined;
        return ok('each');
      },
    };
    await executeAsyncWrite(h.ctx, s, false);
    expect(results?.items.map((x) => x.status)).toEqual(['done', 'failed']);
    expect(h.recorded).toHaveLength(1);
  });
});

describe('동기 길(executeWrite)은 그대로 — 같은 확인 함수를 쓴다', () => {
  test('순서: 준비 → 동기 확인 → 대입 → 기록 → 결과, 대입은 동기', async () => {
    const h = harness();
    const s: WriteSteps<string> = {
      session,
      prepare: () => {
        h.log.push('prepare');
        return { ok: true, plan: 'p', edits: [], fingerprint: 'f1' };
      },
      preview: () => ok('preview'),
      apply: () => {
        h.log.push('apply');
      },
      report: (_p, _s, extra) => {
        h.log.push(`report:${extra.savedNow}`);
        return ok('done');
      },
      hasChanges: () => true,
      targets: () => ({ scenes: [], workflow: false }),
      activity: () => ({ tool: 'scene_prompt_edit', label: 'l', changedCount: 1, targets: [] }),
    };
    await executeWrite(h.ctx, s, false);
    expect(h.log).toEqual([
      'prepare',
      'check:mirror',
      'check:busy',
      'prepare',
      'check:human',
      'check:editing',
      'apply',
      'record',
      'report:false',
    ]);
  });
});

describe('목록 번호 대조 문구', () => {
  test('목록 번호는 「목록이 읽은 뒤 바뀌었다」로 구분, 다른 프로젝트 문구는 같다, 같으면 null', () => {
    const p = { id: 'uuid-1', name: '프로젝트' };
    const a = sceneListRevision(p, 'scene', ['a', 'b']);
    const b = sceneListRevision(p, 'scene', ['b', 'a']);
    const other = sceneListRevision({ id: 'uuid-2', name: '프로젝트' }, 'scene', ['a', 'b']);
    expect(listRevisionProblem(a, a)).toBeNull();
    expect(listRevisionProblem(a, b)).toBe(REVISION_LIST_CHANGED);
    expect(revisionProblem(a, b)).toBe(REVISION_CHANGED);
    expect(listRevisionProblem(other, a)).toBe(REVISION_OTHER_PROJECT);
    expect(listRevisionProblem('x', a)).toBe(REVISION_LIST_MALFORMED);
    expect(REVISION_LIST_CHANGED).not.toBe(REVISION_CHANGED);
    expect(REVISION_LIST_CHANGED).toMatch(/목록이 읽은 뒤 바뀌었습니다/);
    // 항목 번호와 목록 번호는 재료의 kind 가 달라 같은 값이 되지 않는다
    expect(makeRevision(p, { kind: 'scene', names: ['a', 'b'] })).not.toBe(a);
    expect(ALL_OR_NOTHING_HEAD).toBeTruthy();
  });
});
