// 앱 안 대화 — 「이 답변의 편집 되돌리기」의 판정과 실행(turnUndo), 지시문 조립과 지문(systemPrompt), 추론 블록 빼기.
import { GLOBAL_UNDO_SCOPE } from '../undoService';
import { runTurnUndo, turnUndoPlan, uniqueTurnUndoRefs } from '../agentChat/turnUndo';
import type { TurnUndoRef } from '../agentChat/turnUndo';
import { stripThinkingBlocks } from '../agentChat/providers';
import {
  agentChatPromptMark,
  agentChatTextMark,
  buildInAppSystemPrompt,
  defaultInAppSystemPrompt,
  defaultInAppSystemPromptMark,
  IN_APP_EXTRA_INSTRUCTIONS_HEAD,
} from '../agentChat/systemPrompt';

jest.mock('../../../main/agent/mcpProtocol', () => ({ AGENT_SERVER_INSTRUCTIONS: 'SERVER INSTRUCTIONS' }));

function world() {
  const A = { name: 'A' };
  const B = { name: 'B' };
  const stacks = new Map<object, { past: any[]; future: any[] }>();
  for (const s of [A, B, GLOBAL_UNDO_SCOPE]) stacks.set(s, { past: [], future: [] });
  let seq = 0;
  const push = (scope: object, id: number) => stacks.get(scope)!.past.push({ id, seq: (seq += 1) });
  const reader = { entries: (scope: any) => stacks.get(scope) ?? { past: [], future: [] } };
  let cur: object | undefined = A;
  const undo = jest.fn(async (session: object | undefined) => {
    const a = session ? stacks.get(session)! : { past: [], future: [] };
    const g = stacks.get(GLOBAL_UNDO_SCOPE)!;
    const ta = a.past[a.past.length - 1];
    const tg = g.past[g.past.length - 1];
    const pick = !ta ? g : !tg ? a : ta.seq > tg.seq ? a : g;
    const e = pick.past.pop();
    if (!e) return false;
    e.seq = seq += 1;
    pick.future.push(e);
    return true;
  });
  return { A, B, stacks, push, reader, undo, curSession: () => cur, setCur: (s: object | undefined) => (cur = s) };
}

const P = (session: object, entryId: number): TurnUndoRef => ({ scope: 'project', session, entryId });
const G = (entryId: number): TurnUndoRef => ({ scope: 'workspace', entryId });

describe('turnUndoPlan', () => {
  test('남은 편집이 합친 스택의 맨 위에 그대로 있으면 ready(프로젝트 + 전역 섞임)', () => {
    const w = world();
    w.push(w.A, 1); // 앞선 사람 편집
    w.push(w.A, 2);
    w.push(GLOBAL_UNDO_SCOPE, 3);
    w.push(w.A, 4);
    const refs = [P(w.A, 2), G(3), P(w.A, 4)];
    expect(turnUndoPlan(w.reader, w.A, refs)).toEqual({ state: 'ready', remaining: 3, undone: 0 });
  });

  test('사이나 위에 다른 편집이 끼면 buried', () => {
    const w = world();
    w.push(w.A, 1);
    w.push(GLOBAL_UNDO_SCOPE, 2); // 다른 편집(전역)
    expect(turnUndoPlan(w.reader, w.A, [P(w.A, 1)])).toMatchObject({ state: 'blocked', reason: 'buried', remaining: 1 });
    const v = world();
    v.push(v.A, 1);
    v.push(v.A, 2); // 사이에 낀 것
    v.push(v.A, 3);
    expect(turnUndoPlan(v.reader, v.A, [P(v.A, 1), P(v.A, 3)])).toMatchObject({ state: 'blocked', reason: 'buried' });
  });

  test('다른 프로젝트의 편집은 그 프로젝트가 열려 있을 때만', () => {
    const w = world();
    w.push(w.B, 1);
    expect(turnUndoPlan(w.reader, w.A, [P(w.B, 1)])).toMatchObject({ state: 'blocked', reason: 'other-project' });
    expect(turnUndoPlan(w.reader, w.B, [P(w.B, 1)])).toMatchObject({ state: 'ready', remaining: 1 });
    expect(turnUndoPlan(w.reader, undefined, [P(w.B, 1)])).toMatchObject({ state: 'blocked', reason: 'other-project' });
  });

  test('모두 되돌렸으면 done, 기록에서 사라졌으면 gone, 일부만 되돌렸으면 남은 것으로 판정', () => {
    const w = world();
    w.push(w.A, 1);
    w.push(w.A, 2);
    const refs = [P(w.A, 1), P(w.A, 2)];
    w.stacks.get(w.A)!.future.push(w.stacks.get(w.A)!.past.pop());
    expect(turnUndoPlan(w.reader, w.A, refs)).toEqual({ state: 'ready', remaining: 1, undone: 1 });
    w.stacks.get(w.A)!.future.push(w.stacks.get(w.A)!.past.pop());
    expect(turnUndoPlan(w.reader, w.A, refs)).toEqual({ state: 'done', remaining: 0, undone: 2 });
    expect(turnUndoPlan(w.reader, w.A, [P(w.A, 77)])).toEqual({ state: 'blocked', remaining: 0, undone: 0, reason: 'gone' });
  });

  test('같은 항목은 한 번만 센다', () => {
    const w = world();
    expect(uniqueTurnUndoRefs([P(w.A, 1), P(w.A, 1), G(1), P(w.B, 1)])).toHaveLength(3);
  });
});

describe('runTurnUndo', () => {
  test('최근 것부터 건수만큼 되돌린다(전역과 프로젝트가 섞여도). 편집 세션을 먼저 확정한다', async () => {
    const w = world();
    w.push(w.A, 1);
    w.push(w.A, 2);
    w.push(GLOBAL_UNDO_SCOPE, 3);
    const flushEdit = jest.fn();
    const res = await runTurnUndo({ reader: w.reader, curSession: w.curSession, flushEdit, undo: w.undo }, [P(w.A, 2), G(3)]);
    expect(flushEdit).toHaveBeenCalledTimes(1);
    expect(res.undone).toBe(2);
    expect(res.plan.state).toBe('done');
    expect(w.undo).toHaveBeenCalledTimes(2);
    // 앞선 사람 편집은 남아 있다
    expect(w.stacks.get(w.A)!.past.map((e) => e.id)).toEqual([1]);
  });

  test('확정으로 사람의 편집이 맨 위가 되면 하나도 되돌리지 않는다', async () => {
    const w = world();
    w.push(w.A, 1);
    const flushEdit = () => w.push(w.A, 50);
    const res = await runTurnUndo({ reader: w.reader, curSession: w.curSession, flushEdit, undo: w.undo }, [P(w.A, 1)]);
    expect(res.undone).toBe(0);
    expect(res.plan).toMatchObject({ state: 'blocked', reason: 'buried' });
    expect(w.undo).not.toHaveBeenCalled();
  });

  test('되돌리기가 거절되면 그 자리에서 멈춘다', async () => {
    const w = world();
    w.push(w.A, 1);
    w.push(w.A, 2);
    const undo = jest
      .fn()
      .mockImplementationOnce(w.undo)
      .mockImplementationOnce(async () => false);
    const res = await runTurnUndo({ reader: w.reader, curSession: w.curSession, flushEdit: () => {}, undo }, [P(w.A, 1), P(w.A, 2)]);
    expect(res.undone).toBe(1);
    expect(res.plan).toMatchObject({ state: 'ready', remaining: 1, undone: 1 });
    expect(undo).toHaveBeenCalledTimes(2);
  });
});

describe('지시문 조립과 지문', () => {
  test('기본 = 안내문 + 덧붙임. 추가 지시는 뒤에 붙고, 고친 안내문이 있으면 기본 대신 쓴다', () => {
    const base = defaultInAppSystemPrompt();
    expect(base.startsWith('SERVER INSTRUCTIONS\n\n')).toBe(true);
    expect(buildInAppSystemPrompt()).toBe(base);
    expect(buildInAppSystemPrompt({ extra: '  ', custom: null })).toBe(base);
    expect(buildInAppSystemPrompt({ extra: ' 존댓말로 ', custom: null })).toBe(
      `${base}\n\n${IN_APP_EXTRA_INSTRUCTIONS_HEAD}\n존댓말로`,
    );
    expect(buildInAppSystemPrompt({ extra: '', custom: 'MINE' })).toBe('MINE');
    expect(buildInAppSystemPrompt({ extra: 'x', custom: 'MINE' })).toBe(`MINE\n\n${IN_APP_EXTRA_INSTRUCTIONS_HEAD}\nx`);
    // 공백뿐인 고친 안내문은 없는 것으로 본다
    expect(buildInAppSystemPrompt({ extra: '', custom: '   ' })).toBe(base);
  });

  test('지문은 글이 같으면 같고 한 글자만 달라도 다르다(저장 칸 상한 64자 안)', () => {
    expect(agentChatTextMark('abc')).toBe(agentChatTextMark('abc'));
    expect(agentChatTextMark('abc')).not.toBe(agentChatTextMark('abd'));
    expect(agentChatTextMark('ab')).not.toBe(agentChatTextMark('ba'));
    expect(defaultInAppSystemPromptMark()).toBe(agentChatTextMark(defaultInAppSystemPrompt()));
    expect(defaultInAppSystemPromptMark().length).toBeLessThanOrEqual(64);
    const tools = [{ name: 'a', description: 'd', inputSchema: {} }] as any[];
    expect(agentChatPromptMark('s', tools)).toBe(agentChatPromptMark('s', [...tools]));
    expect(agentChatPromptMark('s', tools)).not.toBe(agentChatPromptMark('t', tools));
    expect(agentChatPromptMark('s', tools)).not.toBe(agentChatPromptMark('s', [{ ...tools[0], description: 'e' }]));
  });
});

describe('stripThinkingBlocks', () => {
  test('추론 블록만 빼고 글·도구 호출은 남긴다. 다 빠진 메시지에는 자리 표시 글을 둔다', () => {
    const messages = [
      { role: 'user', content: 'q' },
      {
        role: 'assistant',
        content: [
          { type: 'thinking', thinking: 't', signature: 's' },
          { type: 'text', text: 'a' },
          { type: 'tool_use', id: 'u1', name: 'x', input: {} },
        ],
      },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'u1', content: 'r' }] },
      { role: 'assistant', content: [{ type: 'redacted_thinking', data: 'd' }] },
    ];
    const out = stripThinkingBlocks(messages) as any[];
    expect(out).not.toBe(messages);
    expect(out[0]).toBe(messages[0]);
    expect(out[1].content.map((b: any) => b.type)).toEqual(['text', 'tool_use']);
    expect(out[2]).toBe(messages[2]);
    expect(out[3].content).toEqual([{ type: 'text', text: '(no text)' }]);
    // 원본은 그대로
    expect((messages[1].content as any[]).length).toBe(3);
  });

  test('뺄 것이 없으면 같은 배열을 돌려준다(OpenAI 형식 포함)', () => {
    const messages = [
      { role: 'user', content: 'q' },
      { role: 'assistant', content: 'a', tool_calls: [] },
      { role: 'assistant', content: [{ type: 'text', text: 'a' }] },
    ];
    expect(stripThinkingBlocks(messages)).toBe(messages);
  });
});
