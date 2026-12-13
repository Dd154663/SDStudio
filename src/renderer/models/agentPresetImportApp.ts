// AI 에이전트 — preset_manage 의 import_global(글로벌 사전 세팅을 지금 프로젝트로 복사)을 실제 앱에 잇는 곳(models/agent 의 순수 파일은
// 서비스 이름을 모른다).
//
// 부르는 쪽은 실행기(agent/agentWriteRuntime.ts)의 stylePresetGlobals·instantiateGlobalStylePresets 뿐. 기능을 꺼 두면(끄는 스위치) 접속점이 없어
// 부르는 길이 없다.
// · 목록 읽기(stylePresetGlobalsForAgent): 안 읽혔으면 load(agentCharacterPresetApp 의 글로벌 캐릭터 목록과 같은 방식) — id·이름만, 쓰기 없음.
// · 복사(instantiateGlobalStylePresetsForAgent): 화면 GlobalPresetTab.handleBulkImportToSession(여러 개 「프로젝트로 복사」)과 같은 길 —
//   beginPresetListRecord(session, 이름표) → id 마다 globalPresetService.instantiateIntoSession(session, id, target) → commit(이름표) = 되돌리기 1항목.
//   뜻은 서비스 그대로: 늘 새 사본을 더함(두 번 부르면 둘)·이름이 겹치면 뒤에 숫자(Session.addPreset)·지금 고른 사전 세팅의 캐릭터 프롬프트를
//   이어받음·대표 이미지를 프로젝트로 복사(되돌려도 복사한 파일은 남음 — 화면과 같음). 화면처럼 불러온 것을 고르지 않는다.
// · 서비스 모듈의 상수(SUPPORTED_GLOBAL_PRESET_TYPES)를 값으로 불러오면 무거운 모듈이 따라오므로 같은 값을 형식으로 묶어 둔다(형식이 줄면
//   컴파일 오류 — 늘면 여기에도 더한다).
import { globalPresetService } from '.';
import type { GlobalPresetType } from './GlobalPresetService';
import { beginPresetListRecord } from './presetUndo';
import type { Session } from './types';
import { UNDO_TEXT } from './undoService';
import type { UndoService } from './undoService';
import type { AgentGlobalStylePresetList, AgentStylePresetImportOutcome } from './agent/agentWriteShared';

/** 서비스가 받는 작업 종류(GlobalPresetService.SUPPORTED_GLOBAL_PRESET_TYPES 와 같은 값) */
const TARGET_TYPES: readonly GlobalPresetType[] = ['SDImageGenEasy', 'SDImageGen'];
/** 새 기능을 넣지 않는 작업 종류(동결 등급) — 이 종류로는 불러오지 않는다 */
const FROZEN_TYPES: readonly GlobalPresetType[] = ['SDImageGenEasy'];

const errText = (e: unknown): string => (e instanceof Error && e.message ? e.message : String(e));

/** 글로벌 사전 세팅 목록 — 안 읽혔으면 읽는다. 아무것도 쓰지 않는다. */
export async function stylePresetGlobalsForAgent(): Promise<AgentGlobalStylePresetList> {
  const base = { targetTypes: TARGET_TYPES.slice(), frozenTypes: FROZEN_TYPES.slice() };
  try {
    if (!globalPresetService.loaded) await globalPresetService.load();
  } catch {
    /* 아래 loaded 로 판단 */
  }
  const ok = globalPresetService.loaded === true && globalPresetService.loadFailed !== true;
  if (!ok) return { loaded: false, list: [], ...base };
  return {
    loaded: true,
    list: globalPresetService
      .list()
      .filter((e) => e && typeof e.id === 'string' && typeof e.name === 'string')
      .map((e) => ({ id: e.id, name: e.name })),
    ...base,
  };
}

/** 이미 읽혀 있는 글로벌 사전 세팅(id·이름) — 읽지 않았거나 읽기 실패·던지면 undefined. 읽기를 부르지 않는다. */
export function stylePresetGlobalsNowForAgent(): readonly { id: string; name: string }[] | undefined {
  try {
    if (globalPresetService.loaded !== true || globalPresetService.loadFailed === true) return undefined;
    return globalPresetService
      .list()
      .filter((e) => e && typeof e.id === 'string' && typeof e.name === 'string')
      .map((e) => ({ id: e.id, name: e.name }));
  } catch {
    return undefined;
  }
}

/**
 * 글로벌 사전 세팅을 프로젝트로 복사(머리 주석). 첫 복사는 부른 동기 흐름에서 시작되고, 둘째부터는 시작 전에 recheck 를 본다(문제면 그 항목
 * 실패). 하나도 들어가지 않으면 기록이 남지 않는다(commit 이 전후가 같으면 기록하지 않음). 던지지 않는다.
 */
export async function instantiateGlobalStylePresetsForAgent(
  session: Session,
  ids: readonly string[],
  workflowType: string,
  recheck: () => string | null,
  opts: { service?: UndoService } = {},
): Promise<AgentStylePresetImportOutcome> {
  const target = workflowType as GlobalPresetType;
  if (!TARGET_TYPES.includes(target) || FROZEN_TYPES.includes(target)) {
    return { items: ids.map((id) => ({ id, ok: false as const, reason: `작업 종류 「${workflowType}」로는 불러오지 않습니다.` })), changed: false };
  }
  const label = (names: readonly string[]) => UNDO_TEXT.agentStylePresetFromGlobal(names);
  const rec = beginPresetListRecord(
    session,
    label(ids.map((id) => globalPresetService.get(id)?.name ?? id)),
    opts.service ? { service: opts.service } : {},
  );
  let items: AgentStylePresetImportOutcome['items'] = [];
  try {
    for (let i = 0; i < ids.length; i++) {
      const id = ids[i];
      if (i > 0) {
        const why = recheck();
        if (why) {
          items = items.concat([{ id, ok: false, reason: why }]);
          continue;
        }
      }
      try {
        const preset = await globalPresetService.instantiateIntoSession(session, id, target);
        const name = preset && typeof preset.name === 'string' ? preset.name : undefined;
        items = items.concat([name !== undefined ? { id, ok: true, name } : { id, ok: false, reason: '복사한 사전 세팅을 찾지 못했습니다.' }]);
      } catch (e) {
        items = items.concat([{ id, ok: false, reason: errText(e) }]);
      }
    }
  } finally {
    const names = items.flatMap((it) => (it.ok ? [it.name] : []));
    rec.commit(label(names));
  }
  return { items, changed: items.some((it) => it.ok) };
}
