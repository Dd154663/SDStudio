// AI 에이전트 A0 — 접속 상태 파일(켜짐 여부·접속 토큰). main 만 읽고 쓴다.
//
// 위치: app.getPath('userData')/agent-connection.json — google-drive-auth.json 과 같은 자리(데이터 루트
// userData/SDStudio 또는 사용자 지정 저장 경로 밖)라 전체 백업(목록에 적힌 파일만)·설정 동기화(config.json)·
// 내보내기·데이터 폴더 상대 경로 IPC(read-file 등) 어느 것에도 걸리지 않는다. config.json 에 넣지 않는다.
// 1회성 유일 경로라 PersistenceService 를 거치지 않고 tmp → rename 원자 쓰기. 토큰 값은 로그에 남기지 않는다.
// 손상된 파일은 「꺼짐·토큰 없음」으로 읽고(다음 쓰기가 덮어씀), 앱을 막지 않는다.

import path from 'path';
import { promises as fs } from 'fs';
import { randomBytes } from 'crypto';

export const AGENT_CONNECTION_FILE = 'agent-connection.json';

export interface AgentConnectionRecord {
  version: 1;
  enabled: boolean;
  /** 32바이트 무작위 hex(64자). 처음 켤 때 만든다. */
  token: string | null;
}

export const DEFAULT_CONNECTION_RECORD: AgentConnectionRecord = Object.freeze({
  version: 1,
  enabled: false,
  token: null,
}) as AgentConnectionRecord;

const TOKEN_RE = /^[0-9a-f]{64}$/;

export function isValidAgentToken(token: unknown): token is string {
  return typeof token === 'string' && TOKEN_RE.test(token);
}

/** 새 접속 토큰 — 32바이트 무작위 hex. */
export function generateAgentToken(): string {
  return randomBytes(32).toString('hex');
}

/** 저장된 JSON 을 해석한다. 형식이 어긋나면 corrupted=true 와 기본값. */
export function decodeConnectionRecord(text: string): {
  record: AgentConnectionRecord;
  corrupted: boolean;
} {
  let json: any;
  try {
    json = JSON.parse(text);
  } catch {
    return { record: { ...DEFAULT_CONNECTION_RECORD }, corrupted: true };
  }
  if (!json || typeof json !== 'object' || Array.isArray(json) || json.version !== 1) {
    return { record: { ...DEFAULT_CONNECTION_RECORD }, corrupted: true };
  }
  const token = isValidAgentToken(json.token) ? json.token : null;
  const tokenBroken = json.token != null && token === null;
  return {
    record: { version: 1, enabled: json.enabled === true && token !== null, token },
    corrupted: tokenBroken || typeof json.enabled !== 'boolean',
  };
}

export async function readConnectionRecord(
  filePath: string,
): Promise<{ record: AgentConnectionRecord; corrupted: boolean }> {
  let text: string;
  try {
    text = await fs.readFile(filePath, 'utf-8');
  } catch (e: any) {
    // 없음 = 정상 최초 상태. 그 밖의 읽기 오류도 꺼짐으로(앱을 막지 않음).
    return { record: { ...DEFAULT_CONNECTION_RECORD }, corrupted: e?.code !== 'ENOENT' };
  }
  return decodeConnectionRecord(text);
}

/** userData 의 작은 에이전트 파일 원자 쓰기 — 같은 폴더의 tmp 에 쓰고 rename(실패하면 tmp 를 지운다). 설정 파일도 함께 쓴다. */
export async function writeAgentFileAtomic(filePath: string, body: string): Promise<void> {
  const dir = path.dirname(filePath);
  await fs.mkdir(dir, { recursive: true });
  const tmp = path.join(dir, `${path.basename(filePath)}.${randomBytes(6).toString('hex')}.tmp`);
  await fs.writeFile(tmp, body, { encoding: 'utf-8', mode: 0o600 });
  try {
    await fs.rename(tmp, filePath);
  } catch (e) {
    await fs.rm(tmp, { force: true }).catch(() => {});
    throw e;
  }
}

export async function writeConnectionRecord(
  filePath: string,
  record: AgentConnectionRecord,
): Promise<void> {
  const body = JSON.stringify({
    version: 1,
    enabled: record.enabled,
    token: record.token,
  });
  await writeAgentFileAtomic(filePath, body);
}
