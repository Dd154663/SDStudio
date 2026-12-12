// AI 에이전트 A2 파트 4 — 쓰기 도구의 묶음(등록 순서 — A4 파트 2 에서 scene_slots_edit 를 셋 뒤에, A4 파트 3 에서 scene_manage·scene_rename 을
// 그 뒤에, A4 파트 4 에서 preset_manage 를, A4 파트 5 에서 piece_edit 를 맨 뒤에). agentReadTools.ts 의 등록부가 읽기 일곱 뒤에 붙인다.
// 종류는 모두 edit·되살릴 방법 undo·사람 확인 없음(사람이 같은 일을 할 때 확인 창이 없다 — 조사 요약 Q4).
// 접속점에는 A3 파트 3(AGENT_ENDPOINT_KINDS 에 edit)부터 나온다 — tools/list 에서 읽기 일곱 뒤에 이 순서로.

import type { AnyActionDef } from './agentActions';
import { BATCH_INSERT_DEF } from './agentBatchInsertTool';
import { COMBO_EDIT_DEF } from './agentComboEdit';
import { PIECE_EDIT_DEF } from './agentPieceEdit';
import { PRESET_ARRANGE_DEF } from './agentPresetArrange';
import { PRESET_EDIT_DEF } from './agentPresetEdit';
import { SCENE_ARRANGE_DEF } from './agentSceneArrange';
import { SCENE_EDIT_DEF } from './agentSceneEdit';
import { SCENE_RENAME_DEF } from './agentSceneRename';
import type { AgentReadDeps } from './agentReadTools';

export const AGENT_WRITE_TOOL_NAMES = [
  'scene_prompt_edit',
  'preset_edit',
  'prompt_insert',
  'scene_slots_edit',
  'scene_manage',
  'scene_rename',
  'preset_manage',
  'piece_edit',
] as const;

export const AGENT_WRITE_ACTIONS: readonly AnyActionDef<AgentReadDeps>[] = [
  SCENE_EDIT_DEF,
  PRESET_EDIT_DEF,
  BATCH_INSERT_DEF,
  COMBO_EDIT_DEF,
  SCENE_ARRANGE_DEF,
  SCENE_RENAME_DEF,
  PRESET_ARRANGE_DEF,
  PIECE_EDIT_DEF,
];
