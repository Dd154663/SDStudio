// AI 에이전트 — 앱 안 대화의 제공자 프리셋(사용자가 고르는 「종류」).
//
// 두 층으로 나눈다:
// - 형식(AgentChatProviderKind): 요청·응답을 만드는 방식. 키는 형식·주소와 한 묶음이다.
// - 프리셋(여기): 형식·주소·추천 모델을 한 번에 정해 주는 이름표. 요청을 보내는 데는 쓰지 않는다(화면 표시·폼 채우기용).
// 프리셋 값은 늘 (형식, 주소)에서 다시 확인한다 — 맞지 않으면 맞는 프리셋으로 바꿔 읽는다(resolveAgentChatPreset).
// 순수 값·함수만 둔다(main·렌더러 공용).

import type { AgentChatProviderKind } from './agentChat';
import { AGENT_CHAT_CLAUDE_MODELS } from './agentChat';

export type AgentChatPresetId = 'claude' | 'openai' | 'gemini' | 'vertex' | 'openrouter' | 'openai-compatible' | 'custom';

export interface AgentChatPreset {
  id: AgentChatPresetId;
  /** 이 프리셋의 형식(custom 은 처음 골라 둘 값) */
  provider: AgentChatProviderKind;
  /** 고를 수 있는 형식 — custom 만 여럿 */
  providers: readonly AgentChatProviderKind[];
  /** 주소(fixedUrl 이 아니면 처음 채워 둘 값. 빈 글 = 직접 입력) */
  baseUrl: string;
  /** true = 주소가 정해져 있다(폼에서 고치지 않는다) */
  fixedUrl: boolean;
  /** 추천 모델 — 첫째가 기본값(빈 배열 = 직접 입력) */
  models: readonly string[];
  /** 'external' = 「외부 프로바이더」 묶음(여러 회사의 모델을 중계하는 서비스 가운데 이 앱이 맞춰 둔 것) */
  group?: 'external';
}

/** 「OpenAI 호환」의 주소 빠른 채우기 — 주소만 채운다(서비스마다 다른 세부 동작은 맞추지 않는다). 2026-12 문서 기준. */
export interface AgentChatCompatService {
  id: string;
  label: string;
  baseUrl: string;
}

export const AGENT_CHAT_COMPAT_SERVICES: readonly AgentChatCompatService[] = [
  { id: 'deepseek', label: 'DeepSeek', baseUrl: 'https://api.deepseek.com' },
  { id: 'xai', label: 'xAI', baseUrl: 'https://api.x.ai/v1' },
  { id: 'mistral', label: 'Mistral', baseUrl: 'https://api.mistral.ai/v1' },
  { id: 'groq', label: 'Groq', baseUrl: 'https://api.groq.com/openai/v1' },
  { id: 'together', label: 'Together', baseUrl: 'https://api.together.ai/v1' },
  { id: 'fireworks', label: 'Fireworks', baseUrl: 'https://api.fireworks.ai/inference/v1' },
  { id: 'ollama', label: 'Ollama(이 PC)', baseUrl: 'http://localhost:11434/v1' },
  { id: 'lmstudio', label: 'LM Studio(이 PC)', baseUrl: 'http://localhost:1234/v1' },
];

export const AGENT_CHAT_PRESETS: readonly AgentChatPreset[] = [
  {
    id: 'claude',
    provider: 'anthropic',
    providers: ['anthropic'],
    baseUrl: 'https://api.anthropic.com/v1',
    fixedUrl: true,
    models: AGENT_CHAT_CLAUDE_MODELS,
  },
  {
    id: 'openai',
    provider: 'openai-responses',
    providers: ['openai-responses'],
    baseUrl: 'https://api.openai.com/v1',
    fixedUrl: true,
    // 2026-12 문서 기준의 이름 — 실제 목록은 「모델 불러오기」로 받는다
    models: ['gpt-6.3-astra', 'gpt-6.2-sol', 'gpt-6.1-terra'],
  },
  {
    id: 'gemini',
    provider: 'gemini',
    providers: ['gemini'],
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    fixedUrl: true,
    // 2026-12 문서 기준의 이름 — 실제 목록은 「모델 불러오기」로 받는다
    models: ['gemini-4-hydrogen', 'gemini-4-neon', 'gemini-4-carbon'],
  },
  {
    // Google Cloud Vertex AI — 서비스 계정 JSON 키로 인증한다(shared/agentChatVertex.ts). Gemini 모델만.
    // 「커스텀」의 형식 목록에는 넣지 않는다(주소를 사용자가 정하지 않는다 — 호스트는 늘 다리가 계산한다).
    id: 'vertex',
    provider: 'vertex',
    providers: ['vertex'],
    baseUrl: 'https://aiplatform.googleapis.com/v1',
    fixedUrl: true,
    // 모델 목록을 받는 주소가 없다 — 직접 입력
    models: ['gemini-4-hydrogen', 'gemini-4-neon', 'gemini-4-carbon'],
  },
  {
    id: 'openrouter',
    provider: 'openrouter',
    providers: ['openrouter'],
    baseUrl: 'https://openrouter.ai/api/v1',
    fixedUrl: true,
    // 모델 이름이 `회사/모델` 꼴이고 자주 바뀐다 — 추천 없이 「모델 불러오기」로 고른다
    models: [],
    group: 'external',
  },
  {
    id: 'openai-compatible',
    provider: 'openai-compatible',
    providers: ['openai-compatible'],
    baseUrl: '',
    fixedUrl: false,
    models: [],
  },
  {
    id: 'custom',
    provider: 'openai-compatible',
    providers: ['anthropic', 'openai-responses', 'gemini', 'openai-compatible'],
    baseUrl: '',
    fixedUrl: false,
    models: [],
  },
];

export const AGENT_CHAT_PRESET_IDS: readonly AgentChatPresetId[] = AGENT_CHAT_PRESETS.map((p) => p.id);

export function isAgentChatPresetId(value: unknown): value is AgentChatPresetId {
  return typeof value === 'string' && (AGENT_CHAT_PRESET_IDS as readonly string[]).includes(value);
}

export function agentChatPreset(id: AgentChatPresetId): AgentChatPreset {
  return AGENT_CHAT_PRESETS.find((p) => p.id === id) ?? AGENT_CHAT_PRESETS[AGENT_CHAT_PRESETS.length - 1];
}

/** 프리셋의 기본 모델(없으면 빈 글 = 직접 입력) */
export function agentChatPresetDefaultModel(id: AgentChatPresetId): string {
  return agentChatPreset(id).models[0] ?? '';
}

function fits(preset: AgentChatPreset, provider: AgentChatProviderKind, baseUrl: string): boolean {
  return preset.providers.includes(provider) && (!preset.fixedUrl || preset.baseUrl === baseUrl);
}

/**
 * (형식, 주소)에 맞는 프리셋. raw 가 맞는 프리셋이면 그대로, 아니면(없음·모르는 값·맞지 않음) 추정한다:
 * 주소가 정해진 프리셋과 형식·주소가 같으면 그것, Chat Completions 형식이면 「OpenAI 호환」, 그 밖은 「커스텀」.
 * baseUrl 은 정규화된 값(normalizeAgentChatBaseUrl)이어야 한다.
 */
export function resolveAgentChatPreset(raw: unknown, provider: AgentChatProviderKind, baseUrl: string): AgentChatPresetId {
  if (isAgentChatPresetId(raw) && fits(agentChatPreset(raw), provider, baseUrl)) return raw;
  const fixed = AGENT_CHAT_PRESETS.find((p) => p.fixedUrl && fits(p, provider, baseUrl));
  if (fixed) return fixed.id;
  return provider === 'openai-compatible' ? 'openai-compatible' : 'custom';
}
