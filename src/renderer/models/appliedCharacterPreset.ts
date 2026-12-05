import type { CharacterPreset, Session } from './types';

// 프로젝트(세션)별 「적용 중인 캐릭터 프리셋」 판정 — 단일 출처.
// appState.appliedCharacterPreset·getAppliedCharacterPreset(지금 열린 프로젝트)과
// 이미지 내보내기의 캐릭터 파일명 접두/접미사(프로젝트·폴더 일괄 공용, 2026-11-16 M5 묶음 b-2)가 함께 쓴다.
// 규칙 = 그 세션의 선택된 워크플로우 shared 의 `_appliedPresetName`(마지막 적용 이름) → 그 세션의 캐릭터 프리셋.

/** 세션의 적용 캐릭터 프리셋 이름(없으면 undefined) */
export function appliedCharacterPresetNameOf(session: Session | undefined): string | undefined {
  if (!session) return undefined;
  const workflowType = session.selectedWorkflow?.workflowType;
  if (!workflowType) return undefined;
  const shared = session.presetShareds?.get(workflowType);
  return shared?._appliedPresetName || undefined;
}

/** appliedCharacterPresetNamesOf 가 읽는 칸(구조형 — Session 과 에이전트의 세션 보기가 함께 맞는다) */
export interface AppliedCharacterPresetSource {
  selectedWorkflow?: { workflowType: string };
  presetShareds?: { get(workflowType: string): any };
}

/**
 * 세션의 「적용 중인 캐릭터 프리셋」 이름 목록(W4 다중 적용) — 선택된 워크플로우 shared 의 캐릭터 프롬프트·바이브·레퍼런스 항목에 붙은
 * fromPreset 태그에서 유도(첫 등장 순서 유지, 별도 필드 없음 — 구버전과 그대로 호환). appState.appliedCharacterPresetNames(지금 열린
 * 프로젝트)와 에이전트의 캐릭터 프리셋 읽기·쓰기(character_preset_write)가 함께 쓴다.
 */
export function appliedCharacterPresetNamesOf(session: AppliedCharacterPresetSource | undefined): string[] {
  if (!session) return [];
  const workflowType = session.selectedWorkflow?.workflowType;
  if (!workflowType) return [];
  const shared = session.presetShareds?.get(workflowType);
  if (!shared) return [];
  const names: string[] = [];
  const collect = (items: any[] | undefined) => {
    for (const item of items || []) {
      if (item?.fromPreset && !names.includes(item.fromPreset)) {
        names.push(item.fromPreset);
      }
    }
  };
  collect(shared.characterPrompts);
  collect(shared.vibes);
  collect(shared.characterReferences);
  return names;
}

/** 세션의 적용 캐릭터 프리셋 객체(없으면 undefined) */
export function appliedCharacterPresetOf(session: Session | undefined): CharacterPreset | undefined {
  const name = appliedCharacterPresetNameOf(session);
  if (!session || !name) return undefined;
  return session.getCharacterPreset(name);
}

/** 이미지 내보내기 파일명에 붙는 캐릭터 프리셋 접두/접미사 */
export interface CharacterFilenameAffix {
  filenamePrefix?: string;
  filenameSuffix?: string;
}

/** 세션의 적용 캐릭터 프리셋 기준 파일명 접두/접미사(적용 프리셋이 없으면 둘 다 undefined) */
export function characterFilenameAffixOf(session: Session | undefined): CharacterFilenameAffix {
  const character = appliedCharacterPresetOf(session);
  return { filenamePrefix: character?.filenamePrefix, filenameSuffix: character?.filenameSuffix };
}
