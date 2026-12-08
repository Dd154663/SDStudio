// AI 에이전트 — 에이전트에게 내준 개정 번호의 기억(2026-12-08, 「last_read」 대체 값).
//
// 편집 도구의 revision 칸에 긴 번호 대신 "last_read" 를 넣으면, 지금 번호가 이 기억에 있는가로 대조한다(agentRevision.compareRevision).
// 기록은 결과가 에이전트에게 나가는 한 지점(agentEndpoint.callEndpointAction)에서만 한다 — 읽기·쓰기·미리보기 결과 모두.
//
// 메모리 전용(저장하지 않음 — 앱을 다시 켜면 비어 있다). 상한을 넘으면 오래 전에 내준 것부터 버린다.
// main 은 MCP 연결을 구분하지 않아 기억은 앱(창)에 하나다 — 한 연결이 읽은 번호를 다른 연결의 "last_read" 도 통과시킨다.
//
// 「다른 프로젝트」 판정용으로, 마지막으로 내준 번호의 프로젝트 부분도 하나 기억한다(작업 공간 번호는 빼고 — 부르는 쪽이 알려 줌).
// 지금 번호의 프로젝트 부분이 그것과 다르면 에이전트가 마지막으로 읽은 프로젝트가 아닌 프로젝트가 열려 있는 것이다.
//
// 순수 모듈(불러오는 것 없음). 모듈 상태는 아래 넷뿐이고, 테스트는 resetIssuedRevisionsForTest 로 비운다.

/** 기억하는 번호 수 상한(같은 번호를 다시 내주면 한 칸을 더 쓴다 — 서로 다른 번호는 이 수 이하). */
export const ISSUED_REVISIONS_MAX = 50_000;

/** 번호 → 마지막으로 내준 차례(seq). 고리의 그 칸이 덮일 때 이 값이 같으면 버린다. */
let lastIssued: Record<string, number> = Object.create(null);
/** 내준 차례대로의 고리 — 칸 하나에 번호 하나(seq % 상한 자리). */
let ring: (string | undefined)[] = [];
let seq = 0;
/** 마지막으로 내준 번호의 프로젝트 부분(작업 공간 번호 제외). 아직 없으면 undefined. */
let lastProjectPart: string | undefined;

/**
 * 번호들을 내준 것으로 기억한다(모양 검사는 부르는 쪽 — agentRevision.issuedRevisionsIn).
 * skipProjectPart = 프로젝트에 속하지 않는 번호(작업 공간 — 프로젝트 목록·휴지통)의 프로젝트 부분. 그런 번호는 「마지막 프로젝트」를 바꾸지 않는다.
 */
export function noteIssuedRevisions(revisions: readonly string[], skipProjectPart?: string): void {
  for (const rev of revisions) {
    const part = rev.split('.')[1];
    if (part && part !== skipProjectPart) lastProjectPart = part;
    const slot = seq % ISSUED_REVISIONS_MAX;
    const old = ring[slot];
    // 덮이는 칸이 그 번호의 마지막 기록이면 기억에서 뺀다(뒤에 다시 내준 번호는 그 뒤 칸이 남아 있다)
    if (old !== undefined && lastIssued[old] === seq - ISSUED_REVISIONS_MAX) delete lastIssued[old];
    ring[slot] = rev;
    lastIssued[rev] = seq;
    seq += 1;
  }
}

/** 이 번호를 에이전트에게 내준 적이 있는가(상한으로 버려진 것은 없음). */
export function wasRevisionIssued(revision: string): boolean {
  return Object.prototype.hasOwnProperty.call(lastIssued, revision);
}

/** 마지막으로 내준 번호(작업 공간 번호 제외)의 프로젝트 부분 — 아직 내준 것이 없으면 undefined. */
export function lastIssuedProjectPart(): string | undefined {
  return lastProjectPart;
}

/** 기억하는 서로 다른 번호 수(테스트·진단용). */
export function issuedRevisionCount(): number {
  return Object.keys(lastIssued).length;
}

/** 테스트용 — 기억을 비운다. */
export function resetIssuedRevisionsForTest(): void {
  lastIssued = Object.create(null);
  ring = [];
  seq = 0;
  lastProjectPart = undefined;
}
