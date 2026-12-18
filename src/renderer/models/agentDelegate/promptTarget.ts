import { agentRuntimeDeps } from '../agent/agentRuntime';
import { presetRevisionOfTarget, resolvePresetTarget } from '../agent/agentPromptTools';
import { revisionOfScene } from '../agent/agentRevision';
import type { AgentSceneView } from '../agent/agentReadTools';
import type { Field, FieldTarget } from './fieldJob';

export interface PromptSelection {
  owner: object;
  character?: { id: string; number: number };
  layout?: 'single' | 'snapshot' | 'sceneNegative';
  lockNegative?: boolean;
}

// 화면 번호는 표시 전용이다. 공용 프리셋이 섞여도 직접 입력한 캐릭터의 원래 배열에서 찾는다.
export function promptTarget(selection: PromptSelection): FieldTarget | undefined {
  const { owner, character, layout, lockNegative } = selection;
  const deps = agentRuntimeDeps();
  const session = deps.getSession();
  if (!session) return;
  const scene: AgentSceneView | undefined = layout || character
    ? [...session.inpaints.values()].find(s => s.preset === owner) ??
      (character ? [...session.scenes.values()].find(s => s === owner) : undefined)
    : undefined;
  if (layout && !scene) return;
  const workflow = 'SDImageGen';
  const presetName = session.selectedWorkflow?.presetName;
  const revisionNow = () => {
    if (deps.getSession() !== session) return;
    if (scene) {
      const live = (scene.type === 'scene' ? session.scenes : session.inpaints).get(scene.name);
      if (live !== scene || (live !== owner && live.preset !== owner)) return;
      return revisionOfScene(session, scene);
    }
    const selected = session.selectedWorkflow;
    if (!presetName || selected?.workflowType !== workflow || selected.presetName !== presetName) return;
    const resolved = resolvePresetTarget(session, deps, { workflow, name: presetName });
    if (!resolved.ok || resolved.target.preset !== owner || resolved.target.names.filter(n => n === presetName).length !== 1) return;
    return presetRevisionOfTarget(session, resolved.target);
  };
  const revision = revisionNow();
  if (!revision) return;
  const preset = owner as Record<string, unknown>;
  const list = scene?.type === 'scene' ? scene.sceneCharacterPrompts : preset.characterPrompts;
  const index = character && Array.isArray(list) ? list.findIndex(c => c.id === character.id) : -1;
  if (character && (!character.id || index < 0 || !Array.isArray(list) ||
      list.filter(c => c.id === character.id).length !== 1 || list[index].fromPreset)) return;
  const source = character && Array.isArray(list) ? list[index] : preset;
  const fields: Field[] = [];
  const add = (key: string, label: string, negative = false) => {
    if (typeof source[key] === 'string') fields.push({ key, label, before: source[key], negative });
  };
  if (character || layout === 'single') add('prompt', character ? '캐릭터 프롬프트' : '프롬프트');
  else if (layout !== 'sceneNegative') {
    add('frontPrompt', '상위 프롬프트');
    if (!scene) fields.push({ key: 'extraPrompt', label: '추가 프롬프트', before: session.extraPrompt ?? '' });
    add('backPrompt', '하위 프롬프트');
  }
  if (!lockNegative) add(layout === 'snapshot' ? 'globalUc' : 'uc', '네거티브', true);
  if (!fields.length) return;
  const label = character ? (scene?.type === 'scene' ? '씬 역할 ' : '캐릭터 ') + character.number :
    layout === 'sceneNegative' ? '씬 네거티브' : '스타일';
  return {
    kind: 'fields', session, fields, input: scene?.type === 'scene' ? 'scene' : 'workflow',
    name: (scene?.name ?? presetName) + ' · ' + label,
    guide: scene ? '이 씬의 선택한 문구만 바뀝니다.' : '이 사전 세팅을 쓰는 다른 씬에도 반영됩니다.',
    scene: scene && { type: scene.type, name: scene.name },
    current: () => revisionNow() === revision,
    refresh: () => promptTarget(selection),
    request(values) {
      if (scene) {
        const edits = Object.entries(values).map(([field, text]) => ({
          type: scene.type, name: scene.name, revision, text,
          ...(character ? { target: field === 'uc' ? 'character_negative' : 'character_prompt', index }
            : { target: 'preset_field', field }),
        }));
        return { name: 'scene_prompt_edit', args: { edits } };
      }
      const edits = Object.entries(values).map(([field, text]) => ({
        source: field === 'extraPrompt' ? 'session' : 'preset', text, ...(character ? { field: 'characterPrompts', index, part: field } : { field }),
      }));
      return { name: 'preset_edit', args: { workflow, name: presetName, revision, edits } };
    },
  };
}
