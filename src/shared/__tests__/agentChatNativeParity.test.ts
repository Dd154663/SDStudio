/**
 * @jest-environment node
 */
// Android 네이티브(AgentChatCore.kt)와 같은 답을 내는지 — 대조 벡터를 TypeScript 쪽에서 확인한다.
// 같은 파일을 JUnit(AgentChatCoreTest)이 읽어 Kotlin 쪽을 확인한다. 여기가 깨지면 Kotlin 도 함께 고친다.
import * as fs from 'fs';
import * as path from 'path';
import {
  agentChatEndpoint,
  agentChatModelsEndpoint,
  filterAgentChatHeaders,
  normalizeAgentChatBaseUrl,
} from '../agentChat';
import { agentChatVertexEndpoint, parseAgentChatVertexKey } from '../agentChatVertex';

const vectors = JSON.parse(
  fs.readFileSync(path.join(__dirname, '../../../android/app/src/test/resources/agentChatVectors.json'), 'utf8'),
);

const PEM_WORD = ['PRIVATE', 'KEY'].join(' ');

describe('agentChat native parity vectors', () => {
  it('주소 계산·헤더 거르기·주소 정규화·Vertex 키가 벡터와 같다', () => {
    for (const c of vectors.baseUrl) expect([c.input, normalizeAgentChatBaseUrl(c.input)]).toEqual([c.input, c.expected]);
    for (const c of vectors.endpoint) {
      expect([c, agentChatEndpoint(c.provider, c.baseUrl, { model: c.model, stream: c.stream })]).toEqual([c, c.expected]);
    }
    for (const c of vectors.modelsEndpoint) expect([c, agentChatModelsEndpoint(c.provider, c.baseUrl)]).toEqual([c, c.expected]);
    for (const c of vectors.headers) {
      const input = c.pairs === null ? null : Object.fromEntries(c.pairs);
      expect([c.pairs, filterAgentChatHeaders(input)]).toEqual([c.pairs, c.expected]);
    }
    for (const c of vectors.vertexEndpoint) expect([c, agentChatVertexEndpoint(c)]).toEqual([c, c.expected]);
    for (const c of vectors.vertexKey) {
      // 예제 파일에는 개인 키 머리글을 그대로 적지 않는다(자리표를 여기서 바꿔 넣는다)
      const input = c.input.split('<<PEM-BEGIN>>').join(`-----BEGIN ${PEM_WORD}-----`).split('<<PEM-END>>').join(`-----END ${PEM_WORD}-----`);
      const k = parseAgentChatVertexKey(input);
      const got = k ? { projectId: k.projectId, clientEmail: k.clientEmail, privateKeyId: k.privateKeyId } : null;
      expect([c.input, got]).toEqual([c.input, c.expected]);
    }
  });
});
