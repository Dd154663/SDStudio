// AI 에이전트 A2 파트 4 — 쓰기 도구 셋의 묶음(등록 순서). agentReadTools.ts 의 등록부가 읽기 일곱 뒤에 붙인다.
// 종류는 모두 edit·되살릴 방법 undo·사람 확인 없음(사람이 같은 일을 할 때 확인 창이 없다 — 조사 요약 Q4).
// 접속점에는 A3 파트 3(AGENT_ENDPOINT_KINDS 에 edit)부터 나온다 — tools/list 에서 읽기 일곱 뒤에 이 순서로.

import type { AnyActionDef } from './agentActions';
import { BATCH_INSERT_DEF } from './agentBatchInsertTool';
import { PRESET_EDIT_DEF } from './agentPresetEdit';
import { SCENE_EDIT_DEF } from './agentSceneEdit';
import type { AgentReadDeps } from './agentReadTools';

export const AGENT_WRITE_TOOL_NAMES = ['scene_edit', 'preset_edit', 'batch_insert'] as const;

export const AGENT_WRITE_ACTIONS: readonly AnyActionDef<AgentReadDeps>[] = [
  SCENE_EDIT_DEF,
  PRESET_EDIT_DEF,
  BATCH_INSERT_DEF,
];
