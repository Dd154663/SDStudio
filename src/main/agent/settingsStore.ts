// AI 에이전트 A3 파트 1 — 에이전트 설정 파일(권한 모드·작성 방식 + 2026-12-06 생성 맡기기 세 칸). main 만 읽고 쓴다(2026-11-29).
//
// 위치: app.getPath('userData')/agent-settings.json — 접속 상태 파일(agent-connection.json)과 같은 폴더지만 **다른 파일**.
// 중계기(assets/agent/mcpb-relay.js)는 요청마다 접속 상태 파일만 읽으므로 이 파일과 섞지 않는다. 토큰을 넣지 않는다.
// 데이터 루트 밖이라 전체 백업·설정 동기화(config.json)·내보내기에 걸리지 않는다. config.json 에 넣지 않는다.
// 1회성 유일 경로라 PersistenceService 를 거치지 않고 tmp → rename 원자 쓰기(connectionStore 와 같은 함수).
// 없거나 깨졌거나 모르는 값이면 처음 값(edit-auto·guided)으로 읽는다 — 아직 닫힌 auto 도 처음 값. 앱을 막지 않는다.
// 기능을 꺼 두면(끄는 스위치) setupAgentPreview 가 이 파일을 읽지도 만들지도 않는다.

import { promises as fs } from 'fs';
import {
  AgentSettings,
  DEFAULT_AGENT_SETTINGS,
  normalizeAgentSettings,
  persistedAgentSettings,
} from '../../shared/agentSettings';
import { writeAgentFileAtomic } from './connectionStore';

export { AGENT_SETTINGS_FILE } from '../../shared/agentSettings';

/** 저장된 JSON 을 해석한다. JSON 이 아니거나 객체가 아니면 corrupted=true 와 처음 값, 칸마다 모르는 값은 처음 값. */
export function decodeAgentSettings(text: string): { settings: AgentSettings; corrupted: boolean } {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return { settings: { ...DEFAULT_AGENT_SETTINGS }, corrupted: true };
  }
  if (!json || typeof json !== 'object' || Array.isArray(json)) {
    return { settings: { ...DEFAULT_AGENT_SETTINGS }, corrupted: true };
  }
  // 「권한 무시」는 저장하지 않는 값이다 — 손으로 고친 파일에 있어도 auto 로 내려 읽는다(아래 비교에서 깨짐으로 잡힌다)
  const settings = persistedAgentSettings(normalizeAgentSettings(json));
  const raw = json as Record<string, unknown>;
  // 생성 맡기기 세 칸(2026-12-06 추가)은 칸이 없으면 옛 파일 — 처음 값으로 읽되 깨짐으로 보지 않는다. 있는데 틀리면 깨짐.
  const laterKeyBad = (['generationStart', 'generationScope', 'generationLimit', 'projectScope'] as const).some(
    (k) => k in raw && raw[k] !== settings[k],
  );
  const corrupted =
    raw.permissionMode !== settings.permissionMode || raw.promptStyle !== settings.promptStyle || laterKeyBad;
  return { settings, corrupted };
}

export async function readAgentSettings(
  filePath: string,
): Promise<{ settings: AgentSettings; corrupted: boolean }> {
  let text: string;
  try {
    text = await fs.readFile(filePath, 'utf-8');
  } catch (e: any) {
    // 없음 = 정상 최초 상태. 그 밖의 읽기 오류도 처음 값으로(앱을 막지 않음).
    return { settings: { ...DEFAULT_AGENT_SETTINGS }, corrupted: e?.code !== 'ENOENT' };
  }
  return decodeAgentSettings(text);
}

export async function writeAgentSettings(filePath: string, settings: AgentSettings): Promise<void> {
  // 「권한 무시」는 파일에 auto 로 적는다(메모리 값은 부르는 쪽이 그대로 든다 — 앱을 다시 켜면 「전체 허용」)
  const clean = persistedAgentSettings(normalizeAgentSettings(settings));
  await writeAgentFileAtomic(
    filePath,
    // version 은 1 그대로 — 칸을 더하기만 했다(옛 앱은 모르는 칸을 무시하고 두 칸만 읽는다).
    JSON.stringify({
      version: 1,
      permissionMode: clean.permissionMode,
      promptStyle: clean.promptStyle,
      generationStart: clean.generationStart,
      generationScope: clean.generationScope,
      generationLimit: clean.generationLimit,
      projectScope: clean.projectScope,
    }),
  );
}
