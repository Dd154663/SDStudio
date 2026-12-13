// 앱 안 대화 — 「이 답변의 편집 N건 되돌리기」의 판정과 실행. 가벼운 순수 모듈(되돌리기 서비스는 주입받는다).
//
// · 한 턴 동안 쓰기 도구가 쌓은 되돌리기 항목(UndoEntry.id)을 차례로 모은 것이 refs 다(agentActivityApp.onAgentApplied).
// · 버튼은 새 저장 방식을 만들지 않는다 — 앱의 보통 되돌리기(Ctrl+Z 와 같은 길)를 건마다 확인하며 여러 번 부를 뿐이다.
// · 켜지는 조건: 아직 되돌리지 않은 항목들이 「열린 프로젝트 스택 + 전역 스택」을 합쳐 최근 순으로 봤을 때 맨 위에 그대로 있을 것.
//   사이에 사람의 편집이나 다른 답변의 편집이 끼었으면 꺼진다(엉뚱한 것을 되돌리지 않는 쪽).
// · 프로젝트 항목은 그 프로젝트가 지금 열려 있을 때만 되돌린다.
// · 되돌리기 기록은 앱을 끄면 사라지므로, 저장했다 다시 연 대화에는 이 버튼이 없다.

import { GLOBAL_UNDO_SCOPE } from '../undoService';
import type { UndoEntry, UndoScope } from '../undoService';

export interface TurnUndoRef {
  scope: 'project' | 'workspace';
  /** scope 가 project 일 때 고친 프로젝트(Session 객체 — 같은 객체인지로 견준다) */
  session?: object;
  entryId: number;
}

export interface TurnUndoReader {
  entries(scope: UndoScope): { past: readonly UndoEntry[]; future: readonly UndoEntry[] };
}

export type TurnUndoBlock = 'other-project' | 'buried' | 'gone';

export interface TurnUndoPlan {
  /** ready = 지금 remaining 건을 되돌릴 수 있다 / done = 모두 이미 되돌렸다 / blocked = 지금은 되돌릴 수 없다 */
  state: 'ready' | 'done' | 'blocked';
  /** 아직 되돌리지 않은(되돌릴 수 있는 기록에 남아 있는) 건수 */
  remaining: number;
  /** 이미 되돌린 건수 */
  undone: number;
  reason?: TurnUndoBlock;
}

function scopeOf(ref: TurnUndoRef): UndoScope | undefined {
  if (ref.scope === 'workspace') return GLOBAL_UNDO_SCOPE;
  return ref.session as UndoScope | undefined;
}

/** 같은 항목이 두 번 들어 있으면(연달아 한 편집이 한 항목으로 합쳐진 경우) 하나로 센다. */
export function uniqueTurnUndoRefs(refs: readonly TurnUndoRef[]): TurnUndoRef[] {
  const out: TurnUndoRef[] = [];
  for (const ref of refs) {
    if (!out.some((x) => x.scope === ref.scope && x.session === ref.session && x.entryId === ref.entryId)) out.push(ref);
  }
  return out;
}

export function turnUndoPlan(
  reader: TurnUndoReader,
  curSession: object | undefined,
  refsRaw: readonly TurnUndoRef[],
): TurnUndoPlan {
  const refs = uniqueTurnUndoRefs(refsRaw);
  const left: TurnUndoRef[] = [];
  let undone = 0;
  for (const ref of refs) {
    const scope = scopeOf(ref);
    if (!scope) continue;
    const st = reader.entries(scope);
    if (st.past.some((e) => e.id === ref.entryId)) left.push(ref);
    else if (st.future.some((e) => e.id === ref.entryId)) undone += 1;
  }
  if (left.length === 0) {
    return undone > 0
      ? { state: 'done', remaining: 0, undone }
      : { state: 'blocked', remaining: 0, undone, reason: 'gone' };
  }
  if (left.some((ref) => ref.scope === 'project' && ref.session !== curSession)) {
    return { state: 'blocked', remaining: left.length, undone, reason: 'other-project' };
  }
  // 보통 되돌리기가 고르는 순서 = 열린 프로젝트 스택과 전역 스택 가운데 맨 위가 더 최근인 쪽부터
  const merged: { scope: 'project' | 'workspace'; entry: UndoEntry }[] = [];
  if (curSession) {
    for (const entry of reader.entries(curSession as UndoScope).past) merged.push({ scope: 'project', entry });
  }
  for (const entry of reader.entries(GLOBAL_UNDO_SCOPE).past) merged.push({ scope: 'workspace', entry });
  merged.sort((a, b) => b.entry.seq - a.entry.seq);
  const top = merged.slice(0, left.length);
  const ours = top.every((m) => left.some((ref) => ref.scope === m.scope && ref.entryId === m.entry.id));
  if (!ours || top.length < left.length) {
    return { state: 'blocked', remaining: left.length, undone, reason: 'buried' };
  }
  return { state: 'ready', remaining: left.length, undone };
}

export interface TurnUndoDeps {
  reader: TurnUndoReader;
  curSession: () => object | undefined;
  /** 열린 편집 세션을 확정한다(판정 뒤에 확정되면 사람의 입력이 맨 위가 되어 엉뚱한 것이 되돌아간다) */
  flushEdit: () => void;
  /** 앱의 보통 되돌리기 한 번 — 되돌렸으면 true */
  undo: (session: object | undefined) => Promise<boolean> | boolean;
}

export interface TurnUndoRunResult {
  /** 이번에 되돌린 건수 */
  undone: number;
  /** 끝난 뒤의 판정 */
  plan: TurnUndoPlan;
}

/**
 * 남은 편집을 최근 것부터 하나씩 되돌린다. 건마다 다시 판정한다 — 예상과 다르게 움직이면(되돌리기가 거절됨, 남은 수가 하나 줄지 않음)
 * 그 자리에서 멈춘다.
 */
export async function runTurnUndo(deps: TurnUndoDeps, refs: readonly TurnUndoRef[]): Promise<TurnUndoRunResult> {
  try {
    deps.flushEdit();
  } catch {
    /* 확정할 편집이 없거나 실패 — 아래 판정이 가른다 */
  }
  let undone = 0;
  let plan = turnUndoPlan(deps.reader, deps.curSession(), refs);
  // 항목 수보다 많이 돌지 않는다
  for (let guard = uniqueTurnUndoRefs(refs).length; guard > 0 && plan.state === 'ready'; guard -= 1) {
    const before = plan.remaining;
    let ok = false;
    try {
      ok = !!(await deps.undo(deps.curSession()));
    } catch {
      ok = false;
    }
    plan = turnUndoPlan(deps.reader, deps.curSession(), refs);
    if (plan.remaining < before) undone += before - plan.remaining;
    if (!ok || plan.remaining !== before - 1) break;
  }
  return { undone, plan };
}
