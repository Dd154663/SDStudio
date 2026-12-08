// 개정 번호의 대체 값 "last_read"(2026-12-08) — 판정(compareRevision 한 곳)·내준 번호 모으기(issuedRevisionsIn)·기억 상한·
// 접속점의 기록 지점(callEndpointAction). 실제 도구로 본 흐름은 agentWriteTools·agentPieceEdit·agentProjectBin·agentProjectFolder 테스트.

import { ActionDef, createActionRegistry, readArgs } from '../agent/agentActions';
import { callEndpointAction } from '../agent/agentEndpoint';
import {
  compareRevision,
  issuedRevisionsIn,
  LAST_READ_REVISION,
  makeRevision,
  rememberIssuedRevisions,
  WORKSPACE_REVISION_PROJECT,
} from '../agent/agentRevision';
import {
  ISSUED_REVISIONS_MAX,
  issuedRevisionCount,
  noteIssuedRevisions,
  resetIssuedRevisionsForTest,
  wasRevisionIssued,
} from '../agent/agentRevisionMemory';
import {
  listRevisionProblem,
  REVISION_CHANGED,
  REVISION_LIST_MALFORMED,
  REVISION_LIST_UNREAD,
  REVISION_MALFORMED,
  REVISION_OTHER_PROJECT,
  REVISION_UNREAD,
  revisionProblem,
} from '../agent/agentWriteShared';

const R1 = 'r1.proj.aaa';
const R2 = 'r1.proj.bbb';
const OTHER = 'r1.other.aaa';

beforeEach(() => resetIssuedRevisionsForTest());

describe('compareRevision — "last_read"', () => {
  test('지금 번호를 내준 적이 있으면 same, 없으면 unread(읽지 않음·읽은 뒤 바뀜)', () => {
    expect(compareRevision(LAST_READ_REVISION, R1)).toBe('unread');
    noteIssuedRevisions([R1]);
    expect(compareRevision(LAST_READ_REVISION, R1)).toBe('same');
    // 읽은 뒤 대상이 바뀜 = 지금 번호가 내준 적 없는 번호
    expect(compareRevision(LAST_READ_REVISION, R2)).toBe('unread');
    // 지금 번호가 모양이 아니면(있을 수 없는 경우) malformed
    expect(compareRevision(LAST_READ_REVISION, 'x')).toBe('malformed');
  });

  test('마지막으로 읽은 프로젝트가 아닌 프로젝트의 대상이면 other-project(예전에 읽어 둔 번호여도), 다시 읽으면 통과', () => {
    // 프로젝트 other 를 읽고, 그 뒤 proj 를 읽음 → 마지막 프로젝트 = proj
    noteIssuedRevisions([OTHER]);
    noteIssuedRevisions([R1]);
    expect(compareRevision(LAST_READ_REVISION, R1)).toBe('same');
    // 창이 other 로 바뀜: other 의 대상은 예전에 읽은 그대로여도 통과시키지 않는다
    expect(compareRevision(LAST_READ_REVISION, OTHER)).toBe('other-project');
    expect(revisionProblem(LAST_READ_REVISION, OTHER)).toBe(REVISION_OTHER_PROJECT);
    // other 에서 다시 읽으면 통과
    noteIssuedRevisions([OTHER]);
    expect(compareRevision(LAST_READ_REVISION, OTHER)).toBe('same');
    expect(compareRevision(LAST_READ_REVISION, R1)).toBe('other-project');
  });

  test('작업 공간 번호(프로젝트 목록·휴지통)는 마지막 프로젝트를 바꾸지 않고, 프로젝트 판정도 받지 않는다', () => {
    const ws = makeRevision(WORKSPACE_REVISION_PROJECT, { kind: 'x' });
    rememberIssuedRevisions({ revision: R1 });
    rememberIssuedRevisions({ listRevision: ws });
    expect(compareRevision(LAST_READ_REVISION, R1)).toBe('same');
    expect(compareRevision(LAST_READ_REVISION, ws)).toBe('same');
  });

  test('긴 번호는 종전과 같다(기억과 무관)', () => {
    noteIssuedRevisions([R1, R2]);
    expect(compareRevision(R1, R1)).toBe('same');
    expect(compareRevision(R1, R2)).toBe('changed');
    expect(compareRevision(OTHER, R1)).toBe('other-project');
    expect(compareRevision('r1.1khy50wqwy0.1khy50wqwy0.2fofudtcsyw', R1)).toBe('malformed');
    // 정확히 last_read 만 대체 값 — 대소문자·공백이 다르면 모양이 다름
    expect(compareRevision('LAST_READ', R1)).toBe('malformed');
    expect(compareRevision(' last_read', R1)).toBe('malformed');
  });

  test('문구 — 항목·목록 구분은 revisionProblem 의 scope 를 따른다, 모양이 다름 문구는 "last_read" 길을 알린다', () => {
    expect(revisionProblem(LAST_READ_REVISION, R1)).toBe(REVISION_UNREAD);
    expect(listRevisionProblem(LAST_READ_REVISION, R1)).toBe(REVISION_LIST_UNREAD);
    noteIssuedRevisions([R1]);
    expect(revisionProblem(LAST_READ_REVISION, R1)).toBeNull();
    expect(listRevisionProblem(LAST_READ_REVISION, R1)).toBeNull();
    expect(revisionProblem(R2, R1)).toBe(REVISION_CHANGED);
    expect(revisionProblem('bad', R1)).toBe(REVISION_MALFORMED);
    expect(listRevisionProblem('bad', R1)).toBe(REVISION_LIST_MALFORMED);
    expect(REVISION_MALFORMED).toContain('"last_read"');
    expect(REVISION_LIST_MALFORMED).toContain('"last_read"');
  });
});

describe('issuedRevisionsIn — 결과에서 내준 번호 모으기', () => {
  test('이름이 revision 으로 끝나는 칸(대소문자 무관)과 revisions 칸 바로 아래의 글, 배열·중첩을 따라 내려간다', () => {
    const found = issuedRevisionsIn({
      revision: 'r1.p.a1',
      listRevision: 'r1.p.a2',
      libraryRevision: 'r1.p.a3',
      newRevision: 'r1.p.a4',
      list_revision: 'r1.p.a5',
      groups: [{ name: 'g', revision: 'r1.p.a6' }],
      nested: { deeper: [{ items: [{ REVISION: 'r1.p.a7' }] }] },
      listRevisions: { scene: 'r1.p.a8', inpaint: 'r1.p.a9' },
      revisions: { scenes: [{ type: 'scene', name: 'S', revision: 'r1.p.b1' }] },
    });
    expect(found.sort()).toEqual(['r1.p.a1', 'r1.p.a2', 'r1.p.a3', 'r1.p.a4', 'r1.p.a5', 'r1.p.a6', 'r1.p.a7', 'r1.p.a8', 'r1.p.a9', 'r1.p.b1']);
  });

  test('다른 칸의 글(프롬프트·이름·메모)에 든 번호 모양은 모으지 않고, revision 칸이라도 모양이 아니면 모으지 않는다', () => {
    const found = issuedRevisionsIn({
      prompt: 'r1.p.zz',
      name: 'r1.p.yy',
      items: ['r1.p.xx'],
      text: 'revision: r1.p.ww',
      revision: 'last_read',
      listRevision: 'r1.p.a.b',
      revisionNote: 'r1.p.vv', // 끝이 revision 이 아님
    });
    expect(found).toEqual([]);
  });

  test('객체가 아니면 빈 목록', () => {
    expect(issuedRevisionsIn(undefined)).toEqual([]);
    expect(issuedRevisionsIn('r1.p.a')).toEqual([]);
    expect(issuedRevisionsIn(null)).toEqual([]);
  });
});

describe('기억 상한', () => {
  test(`${ISSUED_REVISIONS_MAX}개를 넘으면 오래 전에 내준 것부터 버린다(다시 내준 번호는 새로 내준 차례로)`, () => {
    noteIssuedRevisions(['r1.p.first', 'r1.p.second']);
    const many = Array.from({ length: ISSUED_REVISIONS_MAX - 2 }, (_, i) => `r1.p.n${i.toString(36)}`);
    noteIssuedRevisions(many);
    expect(issuedRevisionCount()).toBe(ISSUED_REVISIONS_MAX);
    // second 를 다시 내준 뒤 하나 더 넣으면 first 가 버려진다(second 는 남는다)
    noteIssuedRevisions(['r1.p.second']);
    expect(wasRevisionIssued('r1.p.first')).toBe(false);
    expect(wasRevisionIssued('r1.p.second')).toBe(true);
    // 다음 칸은 second 의 옛 기록 자리라 아무것도 버리지 않고, 그다음에 가장 오래된 many[0] 이 버려진다
    noteIssuedRevisions(['r1.p.newest']);
    expect(wasRevisionIssued('r1.p.second')).toBe(true);
    expect(wasRevisionIssued(many[0])).toBe(true);
    noteIssuedRevisions(['r1.p.newest2']);
    expect(wasRevisionIssued(many[0])).toBe(false);
    expect(wasRevisionIssued(many[1])).toBe(true);
    expect(wasRevisionIssued('r1.p.newest')).toBe(true);
    expect(issuedRevisionCount()).toBeLessThanOrEqual(ISSUED_REVISIONS_MAX);
  });

  test('초기화하면 비어 있다', () => {
    noteIssuedRevisions([R1]);
    resetIssuedRevisionsForTest();
    expect(wasRevisionIssued(R1)).toBe(false);
    expect(issuedRevisionCount()).toBe(0);
  });
});

describe('접속점의 기록 지점(callEndpointAction)', () => {
  type In = { out: unknown };
  const readDef = (run: (input: In) => Promise<unknown>): ActionDef<In, unknown, unknown> => ({
    name: 'fake_read',
    title: '가짜 읽기',
    description: '테스트 전용',
    kind: 'read',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    parse: (args) => ({ out: readArgs(args, ['out']).out }),
    humanConfirm: false,
    recovery: 'none-needed',
    available: () => true,
    describe: () => '가짜 읽기',
    run: (input) => run(input),
  });
  const callWith = (run: (input: In) => Promise<unknown>) =>
    callEndpointAction(createActionRegistry([readDef(run)]), 'fake_read', {}, { platform: 'desktop', deps: undefined }, 'edit-auto', [
      'read',
    ]);

  test('structuredContent 의 번호를 기억하고, 결과는 그대로 나간다', async () => {
    const data = { items: [{ name: 'S', revision: R1, prompt: R2 }], listRevision: OTHER };
    const result = { content: [{ type: 'text', text: JSON.stringify(data) }], structuredContent: data };
    const r = await callWith(async () => result);
    expect(r).toBe(result);
    expect(wasRevisionIssued(R1)).toBe(true);
    expect(wasRevisionIssued(OTHER)).toBe(true);
    expect(wasRevisionIssued(R2)).toBe(false); // 프롬프트 칸의 글
  });

  test('structuredContent 가 없으면 JSON 글 결과에서 모은다, JSON 이 아닌 글은 보지 않는다', async () => {
    await callWith(async () => ({ content: [{ type: 'text', text: JSON.stringify({ revision: R1 }) }] }));
    expect(wasRevisionIssued(R1)).toBe(true);
    await callWith(async () => ({ content: [{ type: 'text', text: `revision ${R2}` }], isError: true }));
    expect(wasRevisionIssued(R2)).toBe(false);
  });

  test('기록이 실패해도 결과는 그대로 나간다', async () => {
    const data: Record<string, unknown> = {};
    Object.defineProperty(data, 'revision', {
      enumerable: true,
      get() {
        throw new Error('boom');
      },
    });
    const result = { content: [{ type: 'text', text: '{}' }], structuredContent: data };
    const r = await callWith(async () => result);
    expect(r).toBe(result);
    expect(issuedRevisionCount()).toBe(0);
  });
});
