// AI 에이전트 — 대화에 붙인 이미지를 도구가 읽는 길(2026-12-13 사용자 결정). 순수 TypeScript.
//
// 붙인 이미지는 앱 안 대화에만 있다. 그래서 읽는 기능(writer.imageAttachReadAttachment)을 실행기에 늘 두지 않고, 앱 안 대화의 도구 실행기가
// 호출마다 끼워 넣는다(원래 객체는 그대로 — 프로토타입으로 덧댄다). MCP 연결의 호출에는 이 기능이 없어 도구가 「앱 안 대화에서만」으로 거부한다.
import type { AgentReadDeps } from './agentReadTools';
import type { AgentImageReadOutcome } from './agentWriteShared';

export type AgentAttachmentReader = (index: number, maxBytes: number) => Promise<AgentImageReadOutcome>;

/** 붙인 이미지를 읽을 수 있는 deps — writer 가 없으면(쓰기 기능 없음) 받은 그대로. */
export function withAttachmentReader(deps: AgentReadDeps, read: AgentAttachmentReader): AgentReadDeps {
  const writer = deps.writer;
  if (!writer) return deps;
  const w = Object.create(writer) as NonNullable<AgentReadDeps['writer']>;
  w.imageAttachReadAttachment = read;
  const d = Object.create(deps) as AgentReadDeps;
  d.writer = w;
  return d;
}
