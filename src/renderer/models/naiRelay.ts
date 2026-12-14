// 사용자 지정 NovelAI API 주소(고급, 안전하지 않음. 2026-12-14 사용자 결정)의 화면용 상태.
//
// 값의 주인은 config 의 `naiCustomApiBase` 한 칸이고, 판정과 검사는 shared/naiEndpoints.ts 가 단일 출처다.
// 이 서비스는 화면이 「지금 주소를 바꿔 쓰는 중인가」를 새 요청 없이 알 수 있게 그 값을 들고 있을 뿐이다
// (생성 경로는 요청마다 config 를 직접 읽는다: nai.ts, TaskHandlers).
// 바꾸는 즉시 저장한다(환경설정의 「저장」 버튼과 무관. 저장은 매번 최신 config 를 읽어 합친다).
import { backend } from '.';
import {
  NAI_CUSTOM_API_BASE_KEY,
  customNaiApiBaseOf,
  normalizeCustomNaiApiBase,
} from '../../shared/naiEndpoints';

export const NAI_RELAY_TEXT = {
  groupTitle: '고급(안전하지 않음)',
  fold: 'API 주소 바꾸기',
  intro:
    'NovelAI 공식 주소 대신 직접 넣은 주소(중계 서버)로 생성 요청을 보냅니다. 로그인한 토큰과 프롬프트, 이미지가 모두 그 서버로 전달되니 믿을 수 있는 곳만 쓰세요. 이 기능을 써서 생긴 문제의 책임은 사용자에게 있습니다.',
  effects:
    '주소를 바꾼 동안에는 토큰 검증, Anlas 잔량, Opus 할당량을 확인할 수 없어 「?」로 표시합니다. 할당량 확인과 Anlas 확인 창 없이 바로 생성하고, 자동 순회와 부스트 모드는 쓰지 않습니다.',
  order: '중계 서버에서 받은 토큰은 주소를 먼저 적용한 뒤, 위의 토큰 칸에 넣어 로그인하세요.',
  inputLabel: '바꿀 API 주소',
  placeholder: 'https://example.com',
  apply: '적용',
  clear: '공식 주소로 되돌리기',
  nowOfficial: '지금 주소: NovelAI 공식 주소',
  nowCustom: (base: string) => `지금 주소: ${base}`,
  invalid: '주소 형식이 맞지 않습니다. https:// 로 시작하는 주소를 넣어 주세요.',
  confirm: (base: string) =>
    `로그인한 토큰과 생성 내용이 아래 주소로 전달됩니다.\n${base}\n\n` +
    '이 서버가 토큰과 내용을 어떻게 다루는지 앱은 확인할 수 없습니다. 계속할까요?',
  confirmButton: '위험을 이해하고 적용',
  applied: 'API 주소를 바꿨습니다.',
  cleared: '공식 주소로 되돌렸습니다.',
  saveFailed: (reason: string) => `설정을 저장하지 못했습니다: ${reason}`,
  /** 잔량, 할당량, 검증 자리에 대신 보이는 표시 */
  unknownMark: '?',
  unknownTitle: 'API 주소를 바꿔 쓰는 중이라 확인할 수 없습니다',
  unknownShort: '알 수 없음',
} as const;

export class NaiRelayService extends EventTarget {
  /** 지금 쓰는 사용자 지정 주소. 없으면 공식 주소. */
  base?: string;
  loaded = false;

  get active(): boolean {
    return !!this.base;
  }

  private setBase(base: string | undefined): void {
    const changed = base !== this.base || !this.loaded;
    this.base = base;
    this.loaded = true;
    if (changed) this.dispatchEvent(new CustomEvent('change', {}));
  }

  /** config 에서 다시 읽는다(부팅, 로그인 변경, 설정 화면이 열릴 때). 읽지 못하면 종전 값 그대로. */
  async refresh(): Promise<void> {
    try {
      this.setBase(customNaiApiBaseOf(await backend.getConfig()));
    } catch (e) {
      // 못 읽으면 그대로 둔다
    }
  }

  /** 주소를 저장한다. raw 가 비었으면 공식 주소로 되돌린다. 형식이 틀리면 false(저장하지 않음). */
  async apply(raw: string | undefined): Promise<boolean> {
    const wanted = (raw ?? '').trim();
    const base = wanted ? normalizeCustomNaiApiBase(wanted) : undefined;
    if (wanted && !base) return false;
    const next: Record<string, unknown> = { ...(await backend.getConfig()) };
    if (base) next[NAI_CUSTOM_API_BASE_KEY] = base;
    else delete next[NAI_CUSTOM_API_BASE_KEY];
    await backend.setConfig(next as any);
    this.setBase(base);
    return true;
  }
}

export const naiRelayService = new NaiRelayService();
