// AI 에이전트 A3 파트 1 — 에이전트 설정 파일(권한 모드·작성 방식 + 2026-12-06 생성 맡기기 세 칸). main 만 읽고 쓴다(2026-11-29).
//
// 위치: app.getPath('userData')/agent-settings.json — 접속 상태 파일(agent-connection.json)과 같은 폴더지만 **다른 파일**.
// 중계기(assets/agent/mcpb-relay.js)는 요청마다 접속 상태 파일만 읽으므로 이 파일과 섞지 않는다. 토큰을 넣지 않는다.
// 데이터 루트 밖이라 전체 백업·설정 동기화(config.json)·내보내기에 걸리지 않는다. config.json 에 넣지 않는다.
// 1회성 유일 경로라 PersistenceService 를 거치지 않고 tmp → rename 원자 쓰기(connectionStore 와 같은 함수).
// 없거나 깨졌거나 모르는 값이면 처음 값(edit-auto·guided)으로 읽는다 — 아직 닫힌 auto 도 처음 값. 앱을 막지 않는다.
// 기능을 꺼 두면(끄는 스위치) setupAgentPreview 가 이 파일을 읽지도 만들지도 않는다.
// 해석·글 만들기는 shared/agentSettings.ts(Android 도 같은 함수로 플러그인 폴더에 쓴다).

import { promises as fs } from 'fs';
import { AgentSettings, DEFAULT_AGENT_SETTINGS, decodeAgentSettings, encodeAgentSettings } from '../../shared/agentSettings';
import { writeAgentFileAtomic } from './connectionStore';

export { AGENT_SETTINGS_FILE, decodeAgentSettings } from '../../shared/agentSettings';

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
  await writeAgentFileAtomic(filePath, encodeAgentSettings(settings));
}
