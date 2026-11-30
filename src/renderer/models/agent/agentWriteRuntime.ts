// AI 에이전트 A2 파트 4 — 쓰기 도구의 실행기(AgentWriteOps)를 실제 앱에 잇는 **유일한** 곳.
//
// 이 폴더의 소스 검사(agentGuard.test.ts)는 금지 이름을 폴더 전체에 그대로 적용하고, 이 파일에서만 아래 호출식을
// 「정확한 호출식」 예외 표로 연다. 표에 없는 금지 이름이 이 파일에 나오면 검사가 실패한다.
//
// 넣는 것(모두 기존 함수 — 새 저장 경로·새 기록 방식 없음):
//   · 되돌리기 1항목이 되는 묶음 편집 함수(조사 요약 Q1): 생성 씬 editScenesFields, 변형 씬 editVariantScenesFields,
//     사전 세팅 editWorkflowFields, 일괄 삽입 applyBatchInsertRecorded. 1초 병합되는 setSceneField·setWorkflowField 는 쓰지 않는다.
//     생성 씬과 변형 씬이 한 호출에 섞이면 바깥 묶음(beginGroup) 하나로 감싼다 — 안쪽 두 묶음이 그 묶음의 하위 항목이 되어
//     되돌리기 1항목(deleteUndo.copyImageToOriginalRecorded 가 기록 함수 둘을 묶는 것과 같은 길). 일괄 삽입도 바깥 묶음 하나로
//     감싸 이름표를 「에이전트: …」로 바꾼다. 바깥 묶음을 열기 **전에** 열린 편집 세션을 확정한다(flushSceneFieldEdit — 묶음 안에서
//     확정되면 사람의 편집이 묶음에 섞이므로). 모든 기록은 프로젝트 스택(Session) — 전역 스택을 건드리는 함수는 넣지 않는다.
//   · 쓰기 가능 판정 재료: curSession · sessionService.isMirror · backend.queryProjectLock 의 mine(과 locked — 아무 창도 잡지 않음) · 리소스 상태(busy).
//     리소스 상태는 공개 조회가 없어 sessionService 의 entries 를 읽기만 한다(값을 바꾸지 않음).
//   · 사람이 입력 중: openSceneFieldEditOwner(열린 편집 세션의 주인 — 세션을 여는 쪽이 붙인 꼬리표. 입력 칸에 초점이 있는 동안
//     열리고, 창 전환으로는 닫히지 않는다). 주인을 가릴 수 없으면 unknown → 전부 거부.
//   · 편집 창에 열린 씬: sceneEditingRegistry 의 editingScenesNow(편집기 컴포넌트가 마운트 때 등록·언마운트 때 해제).
//     readiness 의 editingScenes(관문)와 대입 직전 재확인(editingScenesNow)이 같은 출처.
//   · 창이 숨겨져 있을 때: 창을 숨길 때 ResourceSyncService 가 부르는 바로 그 즉시 저장(flushAllNow)을 한 번.
//     그 함수는 잠금(withLock)을 잡지 않고, 리소스마다 writeResource(직렬화 → guardResourceWrite → 상태 재확인 → persist 큐)를
//     거친다 — 저장 가드·persist 순서는 그대로이고, 주기 저장·가시성 저장과 겹쳐도 persist 큐가 순서·최신본 병합을 맡는다.
//   · 조합 구조 편집(A4 파트 2 combo_edit): editScenesFields(session, [scene], ['slots'], …) 한 번 = 1항목(화면의 조합 에디터
//     editSlots 와 같은 길 — 생성 씬·조합 변형 모두 slots 만). 그 안에서 comboSlotOps.applyComboSlotOps(미리 계산과 같은 함수)를
//     진짜 scene.slots 에 돌리고, 새 조각은 화면과 같이 PromptPiece.fromJSON + uuid 로 만든다.
//   · 고친 뒤 기록·알림(A3 파트 4): 묶음 편집 함수를 부르기 전·후의 프로젝트 스택 맨 위(UndoEntry.id — 공개 조회 entries)를 견줘
//     그 호출이 쌓은 항목을 잡아 두고, recordApplied 가 그 id 와 함께 models/agentActivityApp 의 recordAgentActivity 에 넘긴다
//     (알림의 「되돌리기」 단추가 「맨 위가 그 항목인가」를 볼 때 쓴다). 잡아 둔 값은 이 실행기 객체(호출 하나) 안에만 있다.

import { runInAction } from 'mobx';
import { v4 as uuidv4 } from 'uuid';
import { backend, sessionService } from '..';
import { appState } from '../AppService';
import { applyBatchInsertRecorded, batchInsertSummary, countBatchInsert, insertTargetKind } from '../batchInsert';
import { editScenesFields, flushSceneFieldEdit, openSceneFieldEditOwner } from '../sceneFieldUndo';
import { editingScenesNow } from '../sceneEditingRegistry';
import type { SceneFieldKey } from '../sceneFieldUndo';
import { editWorkflowFields } from '../presetUndo';
import type { WorkflowFieldType } from '../presetUndo';
import { editVariantScenesFields } from '../variantSceneUndo';
import type { VariantFieldKeys } from '../variantSceneUndo';
import { undoService, UNDO_TEXT } from '../undoService';
import type { UndoService } from '../undoService';
import { PromptPiece } from '../types';
import type { GenericScene, InpaintScene, Session } from '../types';
import { applyComboSlotOps } from '../comboSlotOps';
import type { ComboFirstPieceRule, ComboSlotOp, SlotPieceInit } from '../comboSlotOps';
import type { AgentWriteReadiness } from './agentActions';
import type { AgentBatchInsertCounts, AgentBatchInsertOptions, AgentScenePromptEdit, AgentWriteOps } from './agentWriteShared';
import { newTopUndoEntryId, topUndoEntryId } from '../agentActivity';
import type { AgentActivityRecord } from '../agentActivity';
import { recordAgentActivity } from '../agentActivityApp';

export interface AgentWriteRuntimeOptions {
  /** 되돌리기 서비스(테스트용 — 기본은 앱의 것) */
  service?: UndoService;
  /** 고친 뒤 기록·알림(테스트용 — 기본은 앱의 recordAgentActivity) */
  activity?: (rec: AgentActivityRecord) => void;
}

const NOT_OPEN: AgentWriteReadiness = {
  projectOpen: false,
  readOnlyMirror: false,
  lockMine: false,
  resourceBusy: false,
  editingScenes: [],
};

/** 리소스 상태 — 'ready' 가 아니면(이름 변경·이동·삭제 중의 busy, 로드 중) 바쁨. 엔트리가 없으면 모름 → 바쁘지 않음. */
function resourceBusyOf(name: string): boolean {
  const entries = (sessionService as unknown as { entries?: { get(n: string): { state?: string } | undefined } }).entries;
  const state = entries?.get(name)?.state;
  return state !== undefined && state !== 'ready';
}

/** 실제 앱의 실행기. 부를 때마다 새 객체(상태는 방금 쌓은 되돌리기 항목 id 하나뿐 — recordApplied 가 꺼내 비운다). */
export function agentWriteOps(options: AgentWriteRuntimeOptions = {}): AgentWriteOps {
  const service = options.service ?? undoService;
  const activity = options.activity ?? recordAgentActivity;
  let lastEntry: { session: object; id: number } | undefined;

  /** 씬 프롬프트 편집(생성 씬 editScenesFields, 변형 씬 editVariantScenesFields, 섞이면 바깥 묶음 하나) */
  const editScenePromptsNow = (s: Session, edit: AgentScenePromptEdit, label: string): void => {
    const gen = edit.scenes as unknown as GenericScene[];
    const vars = edit.variants as unknown as InpaintScene[];
    const runGen = () =>
      editScenesFields(s, gen, edit.sceneKeys as SceneFieldKey[], label, () => runInAction(edit.applyScenes), { service });
    const runVar = () =>
      editVariantScenesFields(
        s,
        vars,
        edit.variantKeys as VariantFieldKeys,
        () => label,
        () => runInAction(edit.applyVariants),
        { service },
      );
    if (gen.length > 0 && vars.length > 0) {
      flushSceneFieldEdit();
      const group = service.beginGroup(s, label);
      try {
        runGen();
        runVar();
      } finally {
        group.commit();
      }
      return;
    }
    if (gen.length > 0) runGen();
    else if (vars.length > 0) runVar();
  };

  /** 일괄 삽입(바깥 묶음 하나로 감싸 이름표를 「에이전트: …」로) */
  const batchInsertNow = (
    s: Session,
    scenes: readonly unknown[],
    opts: AgentBatchInsertOptions,
    label: string,
  ): AgentBatchInsertCounts => {
    flushSceneFieldEdit();
    const group = service.beginGroup(s, label);
    try {
      const out = runInAction(() => applyBatchInsertRecorded(s, scenes as unknown as GenericScene[], opts, { service }));
      return { slots: out.slots, newColumns: out.newColumns, singlePrompt: out.singlePrompt };
    } finally {
      group.commit();
    }
  };
  /** 조합 구조 편집(editScenesFields 1항목 — 화면의 editSlots 와 같은 필드) */
  const editComboSlotsNow = (
    s: Session,
    scene: GenericScene,
    ops: readonly ComboSlotOp[],
    rule: ComboFirstPieceRule,
    label: string,
  ): void => {
    const makePiece = (init: SlotPieceInit) => PromptPiece.fromJSON({ ...init, id: uuidv4() });
    editScenesFields(
      s,
      [scene],
      ['slots'],
      label,
      () =>
        runInAction(() => {
          const out = applyComboSlotOps(scene, ops, rule, makePiece);
          // 미리 계산(사본)에서 전부 된다고 확인한 연산이라 여기서 안 될 수 없다 — 그래도 안 되면 조용히 넘기지 않는다
          if (!out.ok) throw new Error(`조합 편집 ${out.at + 1}번째 연산을 적용하지 못했습니다(${out.problem.code}).`);
        }),
      { service },
    );
  };
  /** 묶음 편집 하나를 부르고, 그것이 쌓은 맨 위 항목(이름표가 같은 새 항목)을 잡아 둔다 */
  const marked = <R>(session: Session, label: string, run: () => R): R => {
    lastEntry = undefined;
    let before: number | undefined;
    let known = true;
    try {
      before = topUndoEntryId(service, session);
    } catch {
      known = false;
    }
    const out = run();
    // 조회 실패는 편집 결과와 무관 — 단추 없이 안내만 뜨게 비워 둔다
    try {
      const id = known ? newTopUndoEntryId(service, session, before, label) : undefined;
      if (id !== undefined) lastEntry = { session, id };
    } catch {
      lastEntry = undefined;
    }
    return out;
  };
  return {
    async readiness(): Promise<AgentWriteReadiness> {
      const session = appState.curSession;
      if (!session) return NOT_OPEN;
      const name = session.name;
      let lockMine = false;
      // 잠금을 아무 창도 잡지 않음(연 직후 잡기 전) — 조회가 locked 를 분명히 false 로 답할 때만. 실패하면 채우지 않는다.
      let lockFree: boolean | undefined;
      try {
        const q = await backend.queryProjectLock(name);
        lockMine = !!q?.mine;
        if (q && typeof q.locked === 'boolean') lockFree = q.locked === false;
      } catch {
        lockMine = false;
      }
      return {
        projectOpen: true,
        readOnlyMirror: sessionService.isMirror(name),
        lockMine,
        ...(lockFree !== undefined ? { lockFree } : {}),
        resourceBusy: resourceBusyOf(name),
        // 잠금 조회(await) 뒤의 값 — 낡을 수 있어 실행기가 대입 직전에 editingScenesNow 로 다시 본다
        editingScenes: editingScenesNow(),
      };
    },
    humanEditOwner: () => openSceneFieldEditOwner(),
    editingScenesNow: () => editingScenesNow(),
    resourceBusyNow: (session) => resourceBusyOf(session.name),
    mirrorNow: (session) => sessionService.isMirror(session.name),
    editScenePrompts(session, edit, label) {
      const s = session as unknown as Session;
      marked(s, label, () => editScenePromptsNow(s, edit, label));
    },
    editWorkflow(session, holders, targets, label, mutate) {
      const s = session as unknown as Session;
      marked(s, label, () =>
        editWorkflowFields(
          s,
          holders,
          targets as unknown as [WorkflowFieldType | 'session', string][],
          label,
          () => runInAction(mutate),
          { service },
        ),
      );
    },
    editComboSlots(session, scene, ops, rule, label) {
      const s = session as unknown as Session;
      marked(s, label, () => editComboSlotsNow(s, scene as unknown as GenericScene, ops, rule, label));
    },
    batchInsert(session, scenes, opts, label) {
      const s = session as unknown as Session;
      return marked(s, label, () => batchInsertNow(s, scenes, opts, label));
    },
    countBatchInsert: (scenes, opts) => countBatchInsert(scenes as unknown as GenericScene[], opts),
    batchInsertSummary: (counts, target, position, mode) => batchInsertSummary(counts, target, position, mode),
    insertTargetKind: (scene) => insertTargetKind(scene as unknown as GenericScene),
    undoLabels: {
      sceneEdit: (names) => UNDO_TEXT.agentSceneEdit(names),
      presetEdit: (owner) => UNDO_TEXT.agentPresetEdit(owner),
      batchInsert: (count) => UNDO_TEXT.agentBatchInsert(count),
      comboEdit: (name) => UNDO_TEXT.agentComboEdit(name),
    },
    isWindowHidden: () => typeof document !== 'undefined' && document.hidden === true,
    flushHiddenWindow: () => sessionService.flushAllNow(),
    recordApplied(rec) {
      const entry = lastEntry;
      lastEntry = undefined;
      const undoEntryId = entry && entry.session === (rec.session as unknown) ? entry.id : undefined;
      try {
        activity({
          session: rec.session,
          project: rec.project,
          tool: rec.tool,
          label: rec.label,
          changedCount: rec.changedCount,
          targets: rec.targets,
          ...(undoEntryId !== undefined ? { undoEntryId } : {}),
        });
      } catch {
        /* 기록·알림 실패는 도구 결과와 무관 */
      }
    },
  };
}
