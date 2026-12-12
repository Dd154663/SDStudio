// 휴지통의 「에이전트가 넣음」 표시(2026-12-02 덩어리 1 파트 1-2) — 순수 함수·형식·상수의 단일 출처.
//
// 2026-12-12 사용자 결정 — 만료 규칙 하나: 사람이 넣은 것과 에이전트가 넣은 것이 같다(이미지 3일·씬 14일 뒤 자동 정리).
// 표시는 이제 「누가 넣었나」 이름표(휴지통 목록의 「에이전트」)용일 뿐 자동 정리 판정에 쓰지 않는다.
// 만료 판정 = 저장된 시각 칸 + 보존 기간(이미지 = `.trash_meta.json` 의 값 + 3일, 씬 = 기록의 `deletedAt` + 14일).
// 형식:
//  · 이미지 — 표시의 진실 = 그 씬의 이미지 휴지통 폴더 안 점 파일 `<씬>/.trash/.agent_trash.json`
//    (`{ 파일이름: { at, metaAt, tool? } }`). 새로 넣는 것은 `metaAt` = `at` = 실제 넣은 시각(`.trash_meta.json` 값도 같다).
//    점 파일은 모든 버전의 휴지통 목록(v4 = png 확장자 검사·v5 = `isOutputImageFile`)과 「기록에 없는 파일 등록」 필터에 걸리지 않는다.
//  · 씬 — `trash.json` 씬 기록의 선택 칸 `agent: { at, byAgent, tool? }`, 새로 넣는 것은 `deletedAt` = `at` = 실제 넣은 시각.
//    구버전은 씬 기록을 통째로 들고 있다가 다시 쓰므로 칸이 보존된다(무시만 함).
//  · 옛 형식(2026-12-02 ~ 12-12) — 저장된 시각 칸을 「확인 기한 − 보존 기간」으로 뒤로 밀어 썼고 `due`(미루기)·`inner`
//    (사람이 넣은 씬 안의 표시 이미지) 칸이 있을 수 있다. 시각을 당기지 않으므로 위 판정만으로 「넣은 지 30일째(미뤘으면 그
//    기한)」에 지워진다. `due`·`inner` 는 읽을 때 무시한다(파일은 그대로 받아 줌).
//  · 진짜 넣은 시각은 표시의 `at`. 목록·정렬·날짜 표시는 표시가 있으면 `at` 을 쓴다(realTrashTime).
// 표시가 유효한지는 「그 파일이 지금 휴지통 폴더에 있는가」로 판정한다 — 구버전이 복원·비우기하면 표시 파일만 남는데,
// 그 줄은 파일이 없으니 저절로 무효(새 버전 자동 정리가 걷어 낸다).

/** 이미지 휴지통 폴더(`<씬>/.trash`) 안의 표시 파일 이름(점 파일 — 이미지 목록·입양 필터에 걸리지 않는다). */
export const AGENT_TRASH_MARK_FILE = '.agent_trash.json';

/** 휴지통에 넣은 주체. 넘기지 않으면 사람 — 지금까지와 같은 파일·기록을 쓴다. */
export interface TrashOrigin {
  by: 'agent';
  /** 넣은 도구 이름(기록용 — 화면에 내지 않는다) */
  tool?: string;
}

/** 이미지 한 장의 표시 */
export interface AgentImageMark {
  /** 실제로 휴지통에 넣은 시각 */
  at: number;
  /**
   * `.trash_meta.json` 에 써 둔 값 — 「기록에 없는 파일 등록」이 이 값으로 되살린다. 새 표시는 at 과 같고,
   * 옛 형식 표시는 뒤로 민 값(그대로 두어 옛 항목이 넣은 지 30일째에 지워지게 한다).
   */
  metaAt: number;
  tool?: string;
}
export type AgentImageMarks = { [filename: string]: AgentImageMark };

/** 씬 휴지통 기록의 표시 */
export interface TrashSceneAgentMark {
  /** 실제로 휴지통에 넣은 시각(옛 형식이면 deletedAt 은 뒤로 민 값) */
  at: number;
  /** true = 에이전트가 이 씬을 넣음. 없으면 옛 형식의 「사람이 넣었지만 안쪽에 표시 이미지가 있던 씬」(이름표 없음) */
  byAgent?: true;
  tool?: string;
}

const isTime = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0;

/** 디스크에서 읽은 이미지 표시 한 줄 — 모양이 맞으면 정리해서, 아니면 undefined(옛 형식의 due 는 무시). */
export function normalizeAgentImageMark(raw: unknown): AgentImageMark | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const r = raw as any;
  if (!isTime(r.at) || !isTime(r.metaAt)) return undefined;
  const out: AgentImageMark = { at: r.at, metaAt: r.metaAt };
  if (typeof r.tool === 'string' && r.tool) out.tool = r.tool;
  return out;
}

/** 표시 파일 전체 — 객체가 아니면 null(손상: 호출부가 「모름」으로 다룬다), 모양이 틀린 줄은 버린다. */
export function parseAgentImageMarks(text: string): AgentImageMarks | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (e) {
    return null;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  const out: AgentImageMarks = {};
  for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
    const m = normalizeAgentImageMark(v);
    if (k && m) out[k] = m;
  }
  return out;
}

/** 디스크에서 읽은 씬 표시 — 모양이 맞으면 정리해서, 아니면 undefined(옛 형식의 due·inner 는 무시). */
export function normalizeSceneAgentMark(raw: unknown): TrashSceneAgentMark | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const r = raw as any;
  if (!isTime(r.at)) return undefined;
  const out: TrashSceneAgentMark = { at: r.at };
  if (r.byAgent === true) out.byAgent = true;
  if (typeof r.tool === 'string' && r.tool) out.tool = r.tool;
  return out;
}

/**
 * 시각 칸을 읽는 공용 함수 — 표시가 있으면 실제 넣은 시각(`at`), 없으면 저장된 시각 그대로.
 * 이미지(`.trash_meta.json` 값)·씬(`deletedAt`)의 화면 날짜·정렬은 이 값을 쓴다. 만료 판정은 저장된 시각 칸 그대로.
 */
export function realTrashTime(stored: number, mark?: { at?: unknown } | null): number {
  if (mark && isTime(mark.at)) return mark.at;
  return stored;
}

/** 이미지 표시 새로 만들기 — `.trash_meta.json` 에 쓸 값(metaAt)도 실제 넣은 시각(사람이 넣은 것과 같은 만료). */
export function newAgentImageMark(now: number, origin: TrashOrigin): AgentImageMark {
  const mark: AgentImageMark = { at: now, metaAt: now };
  if (origin.tool) mark.tool = origin.tool;
  return mark;
}

/**
 * 씬을 휴지통에 넣을 때의 `deletedAt` — 보통은 지금. 넘어가기 보험(옛 형식 표시 이미지 전용): 씬 폴더 안 이미지 휴지통의
 * `.trash_meta.json` 값 가운데 「값 + 이미지 보존 기간」이 「지금 + 씬 보존 기간」보다 늦은 것(= 옛 형식이 뒤로 밀어 쓴 값)이
 * 있으면, 씬 폴더째 지워지는 때가 그 이미지가 지워질 때보다 앞서지 않게 그만큼 늦춘다. 새로 넣는 값(넣은 시각)은 지금보다
 * 늦을 수 없어 영향이 없다 — 옛 표시 이미지가 휴지통에서 다 빠지면 이 분기는 저절로 쓰이지 않는다.
 */
export function sceneTrashDeletedAt(
  now: number,
  innerMetaValues: readonly unknown[],
  imageRetentionMs: number,
  sceneRetentionMs: number,
): number {
  let v = now;
  for (const t of innerMetaValues) {
    if (isTime(t)) v = Math.max(v, t + imageRetentionMs - sceneRetentionMs);
  }
  return v;
}

/**
 * 한 폴더의 유효한 표시 — 표시 줄 가운데 그 파일이 지금 휴지통 폴더에 있는 것만(present = 폴더의 이미지 파일 이름).
 * present 가 없으면(목록을 못 읽음) 기록(meta)에 이름이 있는 것을 대신 쓴다.
 */
export function validAgentImageMarks(
  marks: AgentImageMarks,
  present: ReadonlySet<string> | undefined,
  meta?: Record<string, unknown>,
): AgentImageMarks {
  const out: AgentImageMarks = {};
  for (const [f, m] of Object.entries(marks)) {
    const here = present ? present.has(f) : !!meta && f in meta;
    if (here) out[f] = m;
  }
  return out;
}
