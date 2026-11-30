// 사전 세팅(그림체 프리셋) 목록 구성 계산의 순수 부분 — 불러오는 것은 순수 모듈(copyName·nameRules)과 형식뿐.
// 2026-11-30 AI 에이전트 A4 파트 4: 사전 세팅 편집기(PreSetEdtior.tsx)의 「추가」·「복제」·「이름 변경」 콜백 안에 있던 계산을 옮겼다.
// 화면과 에이전트(agent/agentPresetArrange.ts preset_arrange)가 같은 함수를 부른다 — 규칙을 두 벌로 두지 않는다.
//   · 새 프리셋 = 작업 종류의 처음 값(부르는 쪽이 넘기는 build — 화면·실행기 = workFlowService.buildPreset) + 이름. 넣는 자리는
//     Session.addPreset(목록 맨 끝)이 정한다(여기서 다루지 않음).
//   · 복제 = 원본 toJSON 의 재역직렬화(부르는 쪽이 넘기는 fromJSON — workFlowService.presetFromJSON) + 새 이름. 대표 이미지(profile)
//     같은 파일 이름 칸은 그대로 베껴져 원본과 같은 파일을 가리킨다(화면 동작 그대로).
//   · 복제 이름 = copyName.suggestFolderCopyName(같은 작업 종류 목록 안에서 겹침 — 「X 복사본」→「X 복사본 (2)」).
//   · 이름 검사 규칙 = nameRules.validateName 에 넘길 규칙(종류 라벨·자기 자신을 뺀 같은 이름) — 화면의 이름 입력 창·인라인 이름 변경과
//     에이전트가 같은 규칙 객체를 쓴다.
//   · 목록 칸의 모양 = 작업 종류 정의의 편집 칸 트리에 든 선택 요소(presetSelect = 드롭다운 「사전 세팅」, profilePresetSelect = 그림체
//     카드 줄 「그림체」) — 화면이 그 요소마다 그리는 컴포넌트(PreSetSelect·ProfilePreSetSelect)와 같은 판정.

import { suggestFolderCopyName } from './copyName';
import type { NameKind, NameRules } from './nameRules';

/** 사전 세팅 이름 입력의 종류 라벨 — 드롭다운(PreSetSelect) = 'preset'(「사전 세팅」), 그림체 카드(ProfilePreSetSelect) = 'style'(「그림체」) */
export type PresetNameKind = Extract<NameKind, 'style' | 'preset'>;

interface NamedPreset {
  name: string;
}

/**
 * 사전 세팅 이름 검사 규칙(validateName·promptName 에 그대로 넘김). self 를 주면 이름 변경 — 지금 이름(current)과 같으면 통과,
 * 같은 이름 판정에서 자기 자신을 뺀다. 없으면 새 이름(추가) — 목록에 같은 이름이 있으면 거부.
 */
export function presetNameRules(
  kind: PresetNameKind,
  list: readonly NamedPreset[],
  self?: NamedPreset,
): Pick<NameRules, 'kind' | 'current' | 'existing'> {
  return {
    kind,
    ...(self ? { current: self.name } : {}),
    existing: (n: string) => list.some((x) => x !== self && x.name === n),
  };
}

/** 새 프리셋 — 작업 종류의 처음 값(build)에 이름만. 화면 「새 사전 세팅」·「새 그림체 추가」와 preset_arrange 의 add 가 함께 쓴다. */
export function newPresetNamed<P extends NamedPreset>(build: () => P, name: string): P {
  const preset = build();
  preset.name = name;
  return preset;
}

/** 복제본의 이름 — 같은 작업 종류 목록 안에서 겹치지 않는 「X 복사본」·「X 복사본 (2)」… */
export function presetCopyName(sourceName: string, list: readonly NamedPreset[]): string {
  return suggestFolderCopyName(sourceName, (n) => list.some((x) => x.name === n));
}

/** 복제본 — 원본 toJSON 의 재역직렬화(fromJSON) + 새 이름. 화면 「그림체 복제」와 preset_arrange 의 duplicate 가 함께 쓴다. */
export function duplicatePresetOf<P extends NamedPreset>(
  source: { toJSON(): unknown },
  newName: string,
  fromJSON: (json: any) => P,
): P {
  const preset = fromJSON(source.toJSON());
  preset.name = newName;
  return preset;
}

/** 작업 종류의 사전 세팅 목록 칸 모양 — 'dropdown'(presetSelect) / 'cards'(profilePresetSelect) / 없음 */
export type PresetPanel = 'dropdown' | 'cards';

/** 칸 모양별 이름 종류 라벨(화면의 이름 입력 창이 쓰는 kind) */
export const PRESET_PANEL_NAME_KIND: Readonly<Record<PresetPanel, PresetNameKind>> = {
  dropdown: 'preset',
  cards: 'style',
};

/** 편집 칸 트리(WFIElement)에서 사전 세팅 선택 요소를 찾는다(화면 순서 첫 것). 없으면 undefined. */
export function presetPanelOf(editor: unknown, depth = 0): PresetPanel | undefined {
  if (!editor || typeof editor !== 'object' || depth > 20) return undefined;
  const e = editor as { type?: unknown; inputs?: unknown; element?: unknown };
  if (e.type === 'presetSelect') return 'dropdown';
  if (e.type === 'profilePresetSelect') return 'cards';
  const children: unknown[] = Array.isArray(e.inputs) ? e.inputs : e.element ? [e.element] : [];
  for (const child of children) {
    const found = presetPanelOf(child, depth + 1);
    if (found) return found;
  }
  return undefined;
}
