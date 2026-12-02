// 휴지통의 「에이전트가 넣음」 표시(2026-12-02 덩어리 1 파트 1-2) — 순수 함수·형식·상수의 단일 출처.
//
// 확정 전제: 에이전트가 휴지통에 넣은 것은 무확인 자동 정리(이미지 3일·씬 14일)에서 빼고, 30일 뒤 사람에게 묻는다.
// 형식 = 「별도 표시 + 기존 시각 칸을 뒤로」:
//  · 이미지 — 표시의 진실 = 그 씬의 이미지 휴지통 폴더 안 점 파일 `<씬>/.trash/.agent_trash.json`
//    (`{ 파일이름: { at, metaAt, due?, tool? } }`). 기존 `.trash_meta.json` 의 값은 `metaAt` = 만료 시각 − 3일
//    (구버전 앱은 표시를 모르고 `지금 − 값 ≥ 3일` 로 지우므로, 이렇게 써 두면 구버전도 만료 시각까지는 지우지 않는다).
//    점 파일은 모든 버전의 휴지통 목록(v4 = png 확장자 검사·v5 = `isOutputImageFile`)과 「기록에 없는 파일 등록」 필터에 걸리지 않는다.
//  · 씬 — `trash.json` 씬 기록의 선택 칸 `agent: { at, byAgent?, tool?, due?, inner? }`, `deletedAt` = 만료 시각 − 14일.
//    구버전은 씬 기록을 통째로 들고 있다가 다시 쓰므로 칸이 보존된다(무시만 함).
//  · 진짜 넣은 시각은 표시의 `at`. 목록·정렬·날짜 표시·만료 판정은 표시가 있으면 `at` 을 쓴다(realTrashTime).
// 표시가 유효한지는 「그 파일이 지금 휴지통 폴더에 있는가」로 판정한다 — 구버전이 복원·비우기하면 표시 파일만 남는데,
// 그 줄은 파일이 없으니 저절로 무효(새 버전 자동 정리가 걷어 낸다).
// 보존 기간(3일·14일)의 단일 출처는 TrashService 다. 이 모듈은 TrashService 가 불러 쓰므로(순환 회피) 그 값을 인자로 받는다.

/** 에이전트가 넣은 것의 확인 기한(일) — 이 날짜가 지나면 사람에게 묻는다(묻지 않고 지우지 않는다). */
export const AGENT_TRASH_RETENTION_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;
export const AGENT_TRASH_RETENTION_MS = AGENT_TRASH_RETENTION_DAYS * DAY_MS;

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
  /** `.trash_meta.json` 에 써 둔 값(구버전 보험) — 「기록에 없는 파일 등록」이 이 값으로 되살린다 */
  metaAt: number;
  /** 미루기로 바뀐 확인 기한(없으면 at + 30일) */
  due?: number;
  tool?: string;
}
export type AgentImageMarks = { [filename: string]: AgentImageMark };

/** 씬 휴지통 기록의 표시 */
export interface TrashSceneAgentMark {
  /** 실제로 휴지통에 넣은 시각(deletedAt 은 구버전 보험으로 뒤로 민 값) */
  at: number;
  /** true = 에이전트가 이 씬을 넣음. 없으면 사람이 넣었지만 안쪽에 에이전트 표시 이미지가 있던 씬 */
  byAgent?: true;
  tool?: string;
  /** 미루기로 바뀐 확인 기한(byAgent 일 때만 의미) */
  due?: number;
  /** 넣을 때 안쪽 표시 이미지 중 가장 늦은 확인 기한(보험 계산용 — 진실은 안쪽 표시 파일) */
  inner?: number;
}

/** trash.json 의 빠른 조회용 색인 한 줄 — 활성 씬 폴더 중 에이전트 표시 이미지가 있는 곳(진실은 표시 파일). */
export interface AgentImageIndexEntry {
  project: string;
  root: 'outs' | 'inpaints';
  scene: string;
  /** 그 폴더 표시 중 가장 이른 확인 기한 */
  first: number;
}

const isTime = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0;

/** 디스크에서 읽은 이미지 표시 한 줄 — 모양이 맞으면 정리해서, 아니면 undefined. */
export function normalizeAgentImageMark(raw: unknown): AgentImageMark | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const r = raw as any;
  if (!isTime(r.at) || !isTime(r.metaAt)) return undefined;
  const out: AgentImageMark = { at: r.at, metaAt: r.metaAt };
  if (isTime(r.due)) out.due = r.due;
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

/** 디스크에서 읽은 씬 표시 — 모양이 맞으면 정리해서, 아니면 undefined. */
export function normalizeSceneAgentMark(raw: unknown): TrashSceneAgentMark | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const r = raw as any;
  if (!isTime(r.at)) return undefined;
  const out: TrashSceneAgentMark = { at: r.at };
  if (r.byAgent === true) out.byAgent = true;
  if (typeof r.tool === 'string' && r.tool) out.tool = r.tool;
  if (isTime(r.due)) out.due = r.due;
  if (isTime(r.inner)) out.inner = r.inner;
  return out;
}

/** 색인 — 모양이 틀린 줄은 버린다(색인은 힌트라 틀려도 자동 정리가 다시 채운다). */
export function normalizeAgentImageIndex(raw: unknown): AgentImageIndexEntry[] {
  if (!Array.isArray(raw)) return [];
  const out: AgentImageIndexEntry[] = [];
  for (const r of raw as any[]) {
    if (!r || typeof r !== 'object') continue;
    if (typeof r.project !== 'string' || !r.project) continue;
    if (r.root !== 'outs' && r.root !== 'inpaints') continue;
    if (typeof r.scene !== 'string' || !r.scene) continue;
    if (!isTime(r.first)) continue;
    out.push({ project: r.project, root: r.root, scene: r.scene, first: r.first });
  }
  return out;
}

/**
 * 시각 칸을 읽는 공용 함수 — 표시가 있으면 실제 넣은 시각(`at`), 없으면 저장된 시각 그대로.
 * 이미지(`.trash_meta.json` 값)·씬(`deletedAt`) 모두 화면·정렬·만료 계산은 이 값을 쓴다.
 */
export function realTrashTime(stored: number, mark?: { at?: unknown } | null): number {
  if (mark && isTime(mark.at)) return mark.at;
  return stored;
}

/** 이미지 표시의 확인 기한 */
export function agentImageDue(mark: AgentImageMark): number {
  return mark.due ?? mark.at + AGENT_TRASH_RETENTION_MS;
}

/** 에이전트가 넣은 씬의 확인 기한 */
export function agentSceneDue(mark: TrashSceneAgentMark): number {
  return mark.due ?? mark.at + AGENT_TRASH_RETENTION_MS;
}

/** 이미지 표시 새로 만들기 — `.trash_meta.json` 에 쓸 값은 만료 시각 − 이미지 보존 기간(구버전 보험). */
export function newAgentImageMark(now: number, origin: TrashOrigin, imageRetentionMs: number): AgentImageMark {
  const mark: AgentImageMark = { at: now, metaAt: now + AGENT_TRASH_RETENTION_MS - imageRetentionMs };
  if (origin.tool) mark.tool = origin.tool;
  return mark;
}

/** 미루기 — 확인 기한을 지금 + 30일로, 보험 값도 그에 맞춰(실제 넣은 시각 at 은 그대로). */
export function deferAgentImageMark(mark: AgentImageMark, now: number, imageRetentionMs: number): AgentImageMark {
  const due = now + AGENT_TRASH_RETENTION_MS;
  return { ...mark, due, metaAt: Math.max(mark.metaAt, due - imageRetentionMs) };
}

/**
 * 씬 기록의 `deletedAt`(구버전 보험) — 구버전은 `지금 − deletedAt ≥ 14일` 이면 씬 폴더째(안쪽 이미지 포함) 지우므로,
 * 지켜야 할 가장 늦은 기한 − 14일로 민다. 지킬 것이 없으면 실제 시각 그대로.
 */
export function insuredSceneDeletedAt(at: number, keepUntil: number[], sceneRetentionMs: number): number {
  let v = at;
  for (const t of keepUntil) {
    if (isTime(t)) v = Math.max(v, t - sceneRetentionMs);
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

/** 표시들 가운데 가장 이른/늦은 확인 기한(없으면 undefined) */
export function earliestAgentDue(marks: AgentImageMarks): number | undefined {
  let v: number | undefined;
  for (const m of Object.values(marks)) {
    const d = agentImageDue(m);
    if (v === undefined || d < v) v = d;
  }
  return v;
}
export function latestAgentDue(marks: AgentImageMarks): number | undefined {
  let v: number | undefined;
  for (const m of Object.values(marks)) {
    const d = agentImageDue(m);
    if (v === undefined || d > v) v = d;
  }
  return v;
}
