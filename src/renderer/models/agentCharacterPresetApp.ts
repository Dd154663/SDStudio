// AI 에이전트 — character_preset_write(프로젝트 캐릭터 프리셋 쓰기)를 실제 앱에 잇는 곳(models/agent 의 순수 파일은 기록 함수·앱 상태를 모른다).
//
// 부르는 쪽은 실행기(agent/agentWriteRuntime.ts)의 applyCharacterPresetWrite·characterPresetBlockNow·replaceAcross(모두 바꾸기의 캐릭터 프리셋
// 글 칸 — replaceCharacterPresetTextsForAgent)뿐. 기능을 꺼 두면(끄는 스위치) 접속점이 없어
// 부르는 길이 없다.
// · 기록: 닫혀 있는 기록 함수 editCharacterPresets(로컬 캐릭터 프리셋 + 공용 설정의 캐릭터 항목을 통째 보관·복원 — 표 C5 의 「삭제」 때문에
//   에이전트 폴더에서는 금지 이름)를 **이 파일에서만** 부른다(2026-12-05 사용자 결정 4). 이 파일에는 삭제 함수를 두지 않고, 같은 기록 안에서
//   「있던 프리셋 객체가 하나도 줄지 않았다」를 확인해 줄었으면 통째로 되돌리고(snapCharacterState/restoreCharacterState) 실패로 답한다 —
//   되돌린 뒤라 기록 전후가 같아 되돌리기 항목도 생기지 않는다.
// · 단계는 준비 단계(agent/agentCharacterPresetWrite.ts — 사본 위에서 끝까지 돌려 본 것)가 정한 그대로 실행만 한다. 화면과 같은 함수:
//     고침 = 살아 있는 프리셋 객체의 글 칸 대입, 이름 변경 = Session.updateCharacterPreset(적용 태그 renameAppliedCharacterPresetTags 가 따라감)
//     새로 만들기 = new CharacterPreset / 복제 = CharacterPreset.fromJSON(toJSON) + 글로벌 링크 끊음(화면 handleDuplicate 와 같은 사본 —
//       바이브·레퍼런스·대표 이미지는 원본과 같은 파일), Session.addCharacterPreset(맨 끝 — 준비 단계가 겹치지 않는 이름만 넘긴다)
//     순서 = Map 을 새 순서로 다시 세움(moveCharacterPreset 과 같은 대입) / 적용 = AppService.applyCharacterPresetToSession(코어 — 토스트·창 닫기 없음,
//       「캐릭터 프롬프트로 적용」만) / 해제 = AppService.removeAppliedCharacterPresetsQuiet(토스트 없는 해제 코어 — 대상 = curSession)
// · 사람 충돌 재료(characterPresetBlockForAgent): 캐릭터 프리셋 관리 창(appState.characterPresetsOpen)·순차 생성(cyclingSessionService.state —
//   running·paused, agentProjectOpenApp 과 같은 조회). 읽기만.
// · 글로벌 불러오기(import_global): 목록 읽기(characterPresetGlobalsForAgent — 안 읽혔으면 load, agentProjectBatchApp 과 같은 방식)와
//   복사(instantiateGlobalCharacterPresetsForAgent — 화면 CharacterPresetEditor.handleLoadGlobal 과 같은 instantiateGlobalCharacterPresetsRecorded +
//   GlobalCharacterPresetService.instantiateIntoSession, 되돌리기 1항목). 뜻(「X (글로벌)」 접미·같은 글로벌 사본 재사용·갱신·이미지 복사)은 서비스 그대로.
import { runInAction } from 'mobx';
import { cyclingSessionService, globalCharacterPresetService } from '.';
import { appState } from './AppService';
import { editCharacterPresets, instantiateGlobalCharacterPresetsRecorded, restoreCharacterState, snapCharacterState } from './presetUndo';
import { CharacterPreset } from './types';
import type { Session } from './types';
import { UNDO_TEXT } from './undoService';
import type { UndoService } from './undoService';
import type {
  AgentGlobalCharacterPresetList,
  AgentGlobalImportOutcome,
  AgentCharacterPresetBlock,
  AgentCharacterPresetReplace,
  AgentCharacterPresetRunOutcome,
  AgentCharacterPresetStep,
  AgentCharacterPresetTextField,
} from './agent/agentWriteShared';

/** 사람 충돌 재료(동기, 읽기만) */
export function characterPresetBlockForAgent(): AgentCharacterPresetBlock {
  const cycling = cyclingSessionService?.state;
  return {
    managerOpen: appState.characterPresetsOpen === true,
    cycling: cycling === 'running' || cycling === 'paused',
  };
}

/** 단계 하나를 실행하는 기본 함수(테스트가 감싸 가짜 단계를 끼울 수 있게 — 실제 배선은 이것 그대로) */
export type CharacterPresetStepRunner = (session: Session, step: AgentCharacterPresetStep) => void;

export interface CharacterPresetWriteOptions {
  /** 되돌리기 서비스(테스트용 — 기본은 앱의 것) */
  service?: UndoService;
  /** 단계 실행 감싸기(테스트용) — 받은 기본 실행 함수를 부르거나 말거나 */
  wrapStep?: (run: CharacterPresetStepRunner) => CharacterPresetStepRunner;
}

function assignFields(
  preset: CharacterPreset,
  fields: Readonly<Partial<Record<AgentCharacterPresetTextField, string>>>,
): void {
  if (fields.characterPrompt !== undefined) preset.characterPrompt = fields.characterPrompt;
  if (fields.characterUC !== undefined) preset.characterUC = fields.characterUC;
  if (fields.backgroundPrompt !== undefined) preset.backgroundPrompt = fields.backgroundPrompt;
  if (fields.filenamePrefix !== undefined) preset.filenamePrefix = fields.filenamePrefix;
  if (fields.filenameSuffix !== undefined) preset.filenameSuffix = fields.filenameSuffix;
}

function presetOf(session: Session, name: string): CharacterPreset {
  const p = session.getCharacterPreset(name);
  // 준비 단계(같은 동기 흐름에서 다시 확인함)가 있다고 본 프리셋이라 없을 수 없다 — 그래도 없으면 조용히 넘기지 않는다(통째로 되돌림)
  if (!p) throw new Error(`캐릭터 프리셋 「${name}」을(를) 찾지 못했습니다.`);
  return p;
}

/** 기본 단계 실행(화면과 같은 함수 — 머리 주석) */
const runStepNow: CharacterPresetStepRunner = (session, step) => {
  switch (step.kind) {
    case 'edit': {
      const p = presetOf(session, step.name);
      assignFields(p, step.fields);
      if (step.newName !== undefined && step.newName !== step.name) {
        p.name = step.newName;
        session.updateCharacterPreset(step.name, p);
      }
      return;
    }
    case 'create': {
      let p: CharacterPreset;
      if (step.copyFrom !== undefined) {
        // 화면 「복제」와 같은 사본 — 바이브·레퍼런스·대표 이미지는 원본과 같은 파일을 가리키고, 글로벌 유래 링크는 끊는다
        p = CharacterPreset.fromJSON(presetOf(session, step.copyFrom).toJSON());
        p.fromGlobalId = '';
        p.fromGlobalRev = 0;
      } else {
        p = new CharacterPreset();
      }
      p.name = step.name;
      assignFields(p, step.fields);
      session.addCharacterPreset(p);
      // addCharacterPreset 은 겹치면 숫자를 붙인다 — 준비 단계가 겹치지 않는 이름만 넘기므로 바뀌면 이상(통째로 되돌림)
      if (p.name !== step.name) throw new Error(`캐릭터 프리셋 「${step.name}」의 이름이 「${p.name}」(으)로 바뀌어 만들지 않았습니다.`);
      return;
    }
    case 'order': {
      const cur = session.characterPresets;
      if (step.names.length !== cur.size) throw new Error('캐릭터 프리셋 순서: 이름 수가 지금 목록과 다릅니다.');
      session.characterPresets = new Map(step.names.map((n) => [n, presetOf(session, n)] as [string, CharacterPreset]));
      return;
    }
    case 'apply': {
      const workflowType = session.selectedWorkflow?.workflowType;
      if (!workflowType) throw new Error('지금 선택한 작업 종류가 없어 적용하지 못했습니다.');
      appState.applyCharacterPresetToSession(session, workflowType, presetOf(session, step.name), 'character');
      return;
    }
    case 'unapply':
      appState.removeAppliedCharacterPresetsQuiet([step.name]);
      return;
    default:
      throw new Error('캐릭터 프리셋 쓰기: 모르는 단계입니다.');
  }
};

const errText = (e: unknown): string => (e instanceof Error && e.message ? e.message : String(e));

/**
 * 모두 바꾸기(prompt_replace)의 캐릭터 프리셋 글 칸(빈 곳 메우기 1차) — 실행기 replaceAcross 의 바깥 묶음 안에서 부른다(editCharacterPresets
 * 한 번 = 그 묶음의 하위 칸 → 호출 전체가 되돌리기 1항목). 화면의 「모두 변환」(findReplaceUndo.replaceAllRecorded 의 캐릭터 프리셋 —
 * beginCharacterPresetRecord 안에서 살아 있는 프리셋 객체의 글 칸 대입)과 같은 자료: 글 칸만 대입하고, 적용된 사본(공용 설정)은 건드리지도
 * 다시 적용하지도 않는다. 대상은 준비 단계가 같은 동기 흐름에서 확인한 이름이라 없을 수 없다 — 그래도 없으면 대입 전에 던진다.
 */
export function replaceCharacterPresetTextsForAgent(
  session: Session,
  items: readonly AgentCharacterPresetReplace[],
  label: string,
  opts: { service?: UndoService } = {},
): void {
  const targets = items.map((it) => ({ it, preset: presetOf(session, it.name) }));
  editCharacterPresets(
    session,
    label,
    () =>
      runInAction(() => {
        for (const { it, preset } of targets) preset[it.field] = it.text;
      }),
    opts.service ? { service: opts.service } : {},
  );
}

/**
 * 캐릭터 프리셋 쓰기 — editCharacterPresets 한 번 = 되돌리기 1항목. 같은 기록 안에서 있던 프리셋 객체가 줄었거나 단계가 실패하면 통째로
 * 되돌리고(기록 전후가 같아 항목이 생기지 않음) 실패로 답한다. 던지지 않는다.
 */
export function applyCharacterPresetWriteForAgent(
  session: Session,
  steps: readonly AgentCharacterPresetStep[],
  label: string,
  opts: CharacterPresetWriteOptions = {},
): AgentCharacterPresetRunOutcome {
  const touchesApplied = steps.some((s) => s.kind === 'apply' || s.kind === 'unapply');
  // 해제 코어는 curSession 을 본다 — 적용·해제가 든 호출은 대상이 지금 창의 프로젝트일 때만(실행기가 이미 같은 동기 흐름에서 확인함)
  if (touchesApplied && appState.curSession !== session) return { ok: false, reason: 'not-current' };
  if (touchesApplied && !session.selectedWorkflow?.workflowType) return { ok: false, reason: 'no-workflow' };
  const run = opts.wrapStep ? opts.wrapStep(runStepNow) : runStepNow;
  const before = snapCharacterState(session);
  const objects = Array.from(session.characterPresets.values());
  let outcome: AgentCharacterPresetRunOutcome = { ok: true, changed: false };
  editCharacterPresets(
    session,
    label,
    () => {
      try {
        runInAction(() => {
          for (const step of steps) run(session, step);
        });
      } catch (e) {
        restoreCharacterState(session, before);
        outcome = { ok: false, reason: 'failed', detail: errText(e) };
        return;
      }
      // 있던 프리셋 객체가 하나도 줄지 않았는가(이름 변경은 같은 객체를 새 키로 — 그대로 남음). 줄었으면 통째로 되돌린다.
      const now = new Set<CharacterPreset>(Array.from(session.characterPresets.values()));
      if (objects.some((p) => !now.has(p))) {
        restoreCharacterState(session, before);
        outcome = { ok: false, reason: 'shrank' };
        return;
      }
      outcome = { ok: true, changed: JSON.stringify(snapCharacterState(session)) !== JSON.stringify(before) };
    },
    opts.service ? { service: opts.service } : {},
  );
  return outcome;
}

/** 글로벌 캐릭터 프리셋 목록 — 안 읽혔으면 읽는다(사람의 일괄 생성 탭·agentProjectBatchApp 과 같은 방식). 아무것도 쓰지 않는다. */
export async function characterPresetGlobalsForAgent(): Promise<AgentGlobalCharacterPresetList> {
  try {
    if (!globalCharacterPresetService.loaded) await globalCharacterPresetService.load();
  } catch {
    /* 아래 loaded 로 판단 */
  }
  const ok = globalCharacterPresetService.loaded === true && globalCharacterPresetService.loadFailed !== true;
  if (!ok) return { loaded: false, list: [] };
  return {
    loaded: true,
    list: globalCharacterPresetService
      .list()
      .filter((e) => e && typeof e.id === 'string' && typeof e.name === 'string')
      .map((e) => ({ id: e.id, name: e.name, updatedAt: typeof e.updatedAt === 'number' ? e.updatedAt : 0 })),
  };
}

type GlobalImportStatus = 'added' | 'updated' | 'unchanged';

/** 서비스 instantiateIntoSession 이 고를 길을 미리 읽는다(같은 판정 — fromGlobalId 링크 사본, 글로벌의 updatedAt 과 fromGlobalRev). 읽기만. */
function globalImportStatusNow(session: Session, id: string): GlobalImportStatus {
  const existing = session.getCharacterPresets().find((p) => p.fromGlobalId === id);
  if (!existing) return 'added';
  return existing.fromGlobalRev === globalCharacterPresetService.get(id)?.updatedAt ? 'unchanged' : 'updated';
}

/**
 * 글로벌 캐릭터 프리셋을 프로젝트로 복사 — 화면 「프로젝트로 복사」(handleLoadGlobal)와 같은 instantiateGlobalCharacterPresetsRecorded(되돌리기 1항목,
 * 복사한 이미지 파일은 되돌려도 남음 — 화면과 같음). 첫 복사는 부른 동기 흐름에서 시작되고, 둘째부터는 시작 전에 recheck 를 본다(문제면 그 항목 실패).
 * 던지지 않는다.
 */
export async function instantiateGlobalCharacterPresetsForAgent(
  session: Session,
  ids: readonly string[],
  recheck: () => string | null,
  opts: { service?: UndoService } = {},
): Promise<AgentGlobalImportOutcome> {
  const entries = ids.map((id) => ({ id, name: globalCharacterPresetService.get(id)?.name ?? id }));
  const statusOf: Record<string, GlobalImportStatus> = Object.create(null);
  let started = false;
  const instantiate = (id: string): Promise<CharacterPreset> => {
    if (started) {
      const why = recheck();
      if (why) return Promise.reject(new Error(why));
    }
    started = true;
    statusOf[id] = globalImportStatusNow(session, id);
    return globalCharacterPresetService.instantiateIntoSession(session, id);
  };
  let presets: CharacterPreset[] = [];
  let failures: { entry: { id: string; name: string }; error: any }[] = [];
  try {
    const r = await instantiateGlobalCharacterPresetsRecorded(
      session,
      entries,
      instantiate,
      (names) => UNDO_TEXT.agentCharacterPresetFromGlobal(names),
      undefined,
      opts.service ? { service: opts.service } : {},
    );
    presets = r.presets;
    failures = r.failures;
  } catch (e) {
    return { items: ids.map((id) => ({ id, ok: false as const, reason: errText(e) })), changed: false };
  }
  const items = ids.map((id) => {
    const failed = failures.find((f) => f.entry.id === id);
    const preset = presets.find((p) => p.fromGlobalId === id);
    if (failed || !preset) {
      return { id, ok: false as const, reason: failed ? errText(failed.error) : '복사한 프리셋을 찾지 못했습니다.' };
    }
    return { id, ok: true as const, name: preset.name, status: statusOf[id] ?? 'added' };
  });
  return { items, changed: items.some((it) => it.ok && it.status !== 'unchanged') };
}
