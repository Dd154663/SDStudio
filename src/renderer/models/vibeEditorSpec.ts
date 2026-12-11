/**
 * 바이브 편집 규칙(2026-12-10) — 화면(VibeEditor 의 바이브 버튼 잠금·슬라이더, CharacterPresetInnerEditor 의 바이브 칸)과
 * 에이전트 image_attach(add_vibes·edit_vibes)가 같은 값·같은 판정을 쓰게 하는 순수 모델. 모델 능력은 naiModelCapabilities 단일 출처.
 *
 * · 새 바이브 기본값 = 정보 추출 1.0·세기 0.6(두 편집기의 VibeItem.fromJSON 처음 값).
 * · 정보 추출(info)·세기(strength) 슬라이더는 0~1, 숫자 입력은 소수 둘째 자리로 반올림(EditableSliderValue).
 * · 켬끔 칸은 없다(VibeItem 에 enabled 가 없음). 장 수 상한도 화면에는 없다.
 * · 공용 설정의 바이브 버튼 잠금: 모델이 바이브를 받지 않음(V5 계열) 또는 V4.5 계열에서 이 모델로 실제 보낼 캐릭터 레퍼런스가 있음
 *   (작업 조립 TaskHandlers 의 「V4.5 + 레퍼런스면 바이브를 버림」과 같은 조건). 캐릭터 프리셋 편집기의 바이브 칸은 잠그지 않는다.
 */
import { ModelVersion } from '../backends/imageGen';
import { naiCapabilitiesOf } from '../backends/genVendors/naiModelCapabilities';

/** 새 바이브 항목의 처음 값 */
export const VIBE_NEW_DEFAULTS: Readonly<{ info: number; strength: number }> = Object.freeze({ info: 1.0, strength: 0.6 });

/** 정보 추출·세기 슬라이더의 범위 */
export const VIBE_VALUE_MIN = 0;
export const VIBE_VALUE_MAX = 1;

export interface VibeEditorSpec {
  /** 이 모델이 바이브를 받는가 */
  supported: boolean;
  /** 이 모델에서는 보낼 캐릭터 레퍼런스가 있으면 바이브를 쓰지 않는가(V4.5 계열) */
  exclusiveWithReferences: boolean;
}

export function vibeEditorSpec(version: unknown): VibeEditorSpec {
  return {
    supported: naiCapabilitiesOf(version).supportsVibeTransfer,
    exclusiveWithReferences: version === ModelVersion.V4_5 || version === ModelVersion.V4_5Curated,
  };
}

/**
 * 공용 설정의 바이브 버튼 잠금 사유. activeReferenceCount = 이 모델로 실제 보낼 캐릭터 레퍼런스 수(referencesForModel 의 길이).
 * 잠기지 않으면 undefined.
 */
export function vibeLockReason(version: unknown, activeReferenceCount: number): 'no-vibe' | 'references' | undefined {
  const spec = vibeEditorSpec(version);
  if (!spec.supported) return 'no-vibe';
  if (spec.exclusiveWithReferences && activeReferenceCount > 0) return 'references';
  return undefined;
}
