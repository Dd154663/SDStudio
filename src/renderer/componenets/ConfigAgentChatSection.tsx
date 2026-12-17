// 환경설정 「에이전트」 탭의 「API」 구획(PC 전용) — 앱 안 대화가 쓸 API 프로필. 지시문은 「작성 규칙」 구획에 있다(2026-12-13 정비).
// 프로필 = 이름·종류·주소·모델 + 키 + 호출 상세 설정. 키는 저장하는 순간 main 으로 넘어가 암호화되고, 화면으로 돌아오지 않는다
// (「등록됨 / 없음」만 보인다 — 다시 보기·복사 없음, 교체·삭제만). 요청 형식·주소가 바뀌면 키를 다시 입력해야 한다.
// 「종류」는 프리셋(shared/agentChatPresets.ts)이다: 고르면 요청 형식·주소·추천 모델이 채워진다. 「커스텀」만 요청 형식을 직접 고른다.
// 모델은 「모델 불러오기」로 그 주소의 목록을 최신순으로 받아 선택하거나 직접 입력한다.
// 상세 설정은 「고급」으로 접어 둔다(기본값으로도 쓰는 데 문제없다). Claude 의 캐시 보관 시간만 밖에 둔다.
// Vertex AI 만 다르다: 키가 서비스 계정 JSON 파일이라 파일 고르기·붙여넣기로 받고(받은 글은 화면에 남기지 않는다),
// 주소 대신 위치를 고르며, 모델 목록은 받지 않는다. 등록 뒤에는 프로젝트 ID 만 보인다.
// 기능이 없으면(상태 조회 null) 아무것도 그리지 않는다.
import { useCallback, useEffect, useRef, useState } from 'react';
import { backend, isMobile } from '../models';
import { appState } from '../models/AppService';
import {
  AGENT_CHAT_DEFAULT_BASE_URL,
  AGENT_CHAT_DEFAULT_MODEL,
  AGENT_CHAT_DEFAULT_OPTIONS,
  AGENT_CHAT_EFFORTS,
  AGENT_CHAT_MAX_PROFILES,
  AGENT_CHAT_MAX_TOKENS_MAX,
  AGENT_CHAT_MAX_TOKENS_MIN,
  agentChatKeyBindingChanged,
  normalizeAgentChatBaseUrl,
  parseAgentChatExtraBody,
  type AgentChatEffort,
  type AgentChatProfile,
  type AgentChatProfileOptions,
  type AgentChatProviderKind,
  type AgentChatSaveFailure,
  type AgentChatState,
} from '../../shared/agentChat';
import {
  AGENT_CHAT_COMPAT_SERVICES,
  AGENT_CHAT_PRESETS,
  agentChatPreset,
  agentChatPresetDefaultModel,
  resolveAgentChatPreset,
  type AgentChatPresetId,
} from '../../shared/agentChatPresets';
import {
  AGENT_CHAT_VERTEX_DEFAULT_LOCATION,
  AGENT_CHAT_VERTEX_KEY_MAX,
  AGENT_CHAT_VERTEX_LOCATIONS,
  parseAgentChatVertexKey,
} from '../../shared/agentChatVertex';
import { agentChatWindow, pingAgentChatProfile } from '../models/agentChat/chatApp';
import { parseAgentChatModelList, type AgentChatModelItem } from '../models/agentChat/modelList';
import { resolveAgentChatPrice } from '../models/agentChat/cost';
import { deleteConfirmText } from '../models/deleteFlowRules';
import { SettingField, SettingGroup } from './SettingControls';

export const AGENT_CHAT_SECTION_TEXT = {
  section: 'API',
  profilesGroup: 'API 프로필',
  intro: 'SDStudio 안에서 에이전트와 대화할 때 쓸 API를 등록합니다. 요금은 등록한 키의 계정에 청구됩니다.',
  empty: '등록한 프로필이 없습니다.',
  add: '프로필 추가',
  edit: '편집',
  remove: '삭제',
  removeExtra: '등록한 키도 함께 지워집니다.',
  keyOn: '키 등록됨',
  keyOff: '키 없음',
  name: '이름',
  provider: '종류',
  format: '요청 형식',
  baseUrl: '주소',
  model: '모델',
  loadModels: '모델 불러오기',
  loadingModels: '불러오는 중…',
  modelsPick: (n: number) => `불러온 모델 ${n}개 중에서 선택(최신순)`,
  modelsEmpty: '불러온 모델이 없습니다. 모델 이름을 직접 입력해 주세요.',
  modelsFailed: (message: string) => `모델 목록을 불러오지 못했습니다: ${message}`,
  modelNote: '목록에 없는 모델은 이름을 직접 입력하면 됩니다.',
  key: 'API 키',
  keyPlaceholderNew: '키 입력',
  keyPlaceholderReplace: '등록됨(바꾸려면 새 키 입력)',
  keyNote: '키는 저장하는 즉시 암호화되며, 다시 보거나 복사할 수 없습니다.',
  keyBindingNote: '종류나 주소를 바꾸면 등록한 키가 지워집니다. 새 키를 함께 입력해 주세요.',
  clearKey: '키 삭제',
  vertexKey: '서비스 계정 JSON 키',
  vertexPickFile: 'JSON 파일 고르기',
  vertexPastePlaceholder: '또는 JSON 키의 내용을 여기에 붙여 넣기',
  vertexKeyRead: (projectId: string) => `JSON 키를 읽었습니다(프로젝트 ${projectId}). 저장하면 등록됩니다.`,
  vertexKeyDrop: '읽은 키 지우기',
  vertexKeyOn: (projectId: string) => (projectId ? `등록됨(프로젝트 ${projectId})` : '등록됨'),
  vertexKeyOff: '등록한 키가 없습니다.',
  vertexKeyInvalid: '서비스 계정 JSON 키가 아닙니다. Google Cloud에서 받은 서비스 계정 키 파일인지 확인해 주세요.',
  vertexKeyNote:
    '키는 저장하는 즉시 암호화되며, 다시 보거나 복사할 수 없습니다. JSON 키는 만료되지 않으니 원본 파일은 안전한 곳에 두거나 지워 주세요.',
  vertexLocation: '위치',
  vertexLocationNote: '모델을 호출할 지역입니다. 잘 모르면 global로 두면 됩니다.',
  vertexModelNote: 'Vertex AI는 모델 목록을 받지 않습니다. 모델 이름을 직접 입력해 주세요.',
  cacheTtl: '캐시 보관 시간',
  cacheTtl5m: '5분(캐시 쓰기 +25%)',
  cacheTtl1h: '1시간(캐시 쓰기 +100%)',
  cacheTtlNote:
    '도구 목록과 안내문을 캐시에 두는 시간입니다. 메시지 사이에 5분 넘게 쉬는 일이 잦으면 1시간이 유리합니다. 캐시에서 읽는 입력은 훨씬 쌉니다.',
  advanced: '고급',
  advancedNote: '비워 두면 모델 기본값을 씁니다.',
  stream: '응답을 받는 대로 표시(스트리밍)',
  effort: '추론 강도',
  effortDefault: '모델 기본',
  thinking: '추론 직접 켜기(구형 Claude 모델용)',
  maxTokens: '최대 출력 토큰',
  temperature: '온도',
  topP: 'Top-P',
  frequencyPenalty: 'Frequency Penalty',
  presencePenalty: 'Presence Penalty',
  extraBody: '추가 본문(JSON)',
  extraBodyNote: '요청 본문에 합칠 JSON 객체입니다. 모델, 대화 내용, 도구, 안내문, 스트리밍 칸은 바꿀 수 없습니다.',
  extraBodyInvalid: '추가 본문이 JSON 객체가 아닙니다.',
  price: '가격 직접 입력($ / 100만 토큰)',
  priceInput: '입력',
  priceOutput: '출력',
  priceCacheRead: '캐시 읽기',
  priceCacheWrite: '캐시 쓰기',
  priceNote: '예상 비용 계산에만 씁니다. 비워 두면 알려진 모델의 가격표를 씁니다.',
  priceKnown: (input: number, output: number) => `이 모델의 가격표: 입력 $${input} · 출력 $${output}`,
  priceUnknown: '이 모델은 가격표에 없습니다. 예상 비용을 보려면 가격을 입력해 주세요.',
  save: '저장',
  cancel: '취소',
  saved: '프로필을 저장했습니다.',
  savedKeyCleared: '프로필을 저장했습니다. 종류나 주소가 바뀌어 등록한 키를 지웠습니다.',
  saveFailed: '프로필을 저장하지 못했습니다.',
  memoryOnly: '이 PC에서는 키를 안전하게 암호화해 저장할 수 없습니다. 키는 앱을 끄면 사라집니다.',
  test: '연결 확인',
  testing: '확인 중…',
  testOk: (text: string) => `응답을 받았습니다${text ? `: ${text}` : '.'}`,
  testFail: (message: string) => `연결하지 못했습니다: ${message}`,
  testNote: '짧은 글 하나를 보내 응답이 오는지 확인합니다(토큰을 조금 씁니다).',
  openChat: '대화 열기',
  openChatNeedsProfile: '프로필을 먼저 등록해 주세요.',
  // 모바일의 「대화 열기」는 작업 화면의 「에이전트」 탭으로 간다(작은 창은 PC 전용) — 그 탭은 프로젝트를 연 동안에만 있다
  openChatNeedsProject: '프로젝트를 먼저 열어 주세요.',
  presetLabel: {
    claude: 'Claude',
    openai: 'OpenAI',
    gemini: 'Gemini',
    vertex: 'Vertex AI',
    openrouter: 'OpenRouter',
    'openai-compatible': 'OpenAI 호환',
    custom: '커스텀',
  } as Record<AgentChatPresetId, string>,
  presetGroupExternal: '외부 프로바이더',
  presetNote: {
    claude: '',
    openai: 'OpenAI의 Responses 형식으로 호출합니다.',
    gemini: 'Gemini의 전용 형식으로 호출합니다.',
    vertex: 'Google Cloud의 Vertex AI를 서비스 계정 JSON 키로 호출합니다. Gemini 모델을 쓸 수 있습니다.',
    openrouter: 'OpenRouter를 거쳐 여러 회사의 모델을 호출합니다. 모델은 「모델 불러오기」로 선택합니다.',
    'openai-compatible': 'Chat Completions 형식을 받는 서비스나 로컬 서버의 주소를 입력합니다.',
    custom: '요청 형식과 주소를 직접 정합니다. 프록시나 게이트웨이에 씁니다.',
  } as Record<AgentChatPresetId, string>,
  formatLabel: {
    anthropic: 'Claude(Messages)',
    'openai-responses': 'OpenAI(Responses)',
    gemini: 'Gemini(generateContent)',
    vertex: 'Vertex AI(generateContent)',
    openrouter: 'OpenRouter(Chat Completions)',
    'openai-compatible': 'OpenAI 호환(Chat Completions)',
  } as Record<AgentChatProviderKind, string>,
  openrouterHint:
    '이 주소는 OpenRouter입니다. 종류를 「OpenRouter」로 바꾸면 추론 기록, 캐시, 실제 비용까지 맞춰 호출합니다(키는 다시 입력해야 합니다).',
  quickFill: '주소 빠른 채우기',
  quickFillPick: '서비스 선택',
  quickFillNote: '주소만 채웁니다. 서비스마다 다른 세부 동작은 맞추지 않습니다.',
  noTools: '도구 호출 안 됨',
  openaiHint:
    '이 주소는 OpenAI입니다. OpenAI의 최신 모델은 이 형식에서 도구 호출을 받지 않을 수 있습니다. 종류를 「OpenAI」로 바꾸면 Responses 형식으로 호출합니다(키는 다시 입력해야 합니다).',
  failure: {
    'invalid-name': '이름을 입력해 주세요.',
    'invalid-provider': '종류를 선택해 주세요.',
    'invalid-url': '주소가 올바르지 않습니다. http:// 또는 https:// 로 시작하는 주소를 입력해 주세요.',
    'invalid-model': '모델을 입력해 주세요.',
    'invalid-key': '키가 올바르지 않습니다. 줄바꿈 없이 입력해 주세요.',
    'invalid-vertex-key': '서비스 계정 JSON 키가 아닙니다. Google Cloud에서 받은 서비스 계정 키 파일인지 확인해 주세요.',
    'invalid-location': '위치가 올바르지 않습니다. 영문 소문자, 숫자, 하이픈만 쓸 수 있습니다(예: global, us-central1).',
    'not-found': '프로필을 찾을 수 없습니다.',
    limit: `프로필은 ${AGENT_CHAT_MAX_PROFILES}개까지 만들 수 있습니다.`,
  } as Record<AgentChatSaveFailure, string>,
} as const;

const T = AGENT_CHAT_SECTION_TEXT;
// 모바일은 손가락으로 누르기 좋게 크게, 칸 묶음은 좁은 폭(360px)에서 둘씩
const GRAY_BTN = isMobile
  ? 'btn text-sm back-gray px-3 py-1.5 rounded disabled:opacity-50'
  : 'btn text-xs back-gray px-2 py-0.5 rounded disabled:opacity-50';
const GRID_3 = isMobile ? 'grid grid-cols-2 gap-2' : 'grid grid-cols-3 gap-2';
const GRID_4 = isMobile ? 'grid grid-cols-2 gap-2' : 'grid grid-cols-4 gap-2';
const DATALIST_ID = 'agent-chat-preset-models';
const LOCATION_DATALIST_ID = 'agent-chat-vertex-locations';
const OPENAI_HOST = 'https://api.openai.com';
const OPENROUTER_HOST = 'https://openrouter.ai';
const LABEL = 'block text-xs text-muted';
const INPUT = 'mt-0.5 w-full gray-input text-sm';

interface Draft {
  id?: string;
  name: string;
  /** 고른 종류(프리셋) */
  preset: AgentChatPresetId;
  /** 요청 형식 */
  provider: AgentChatProviderKind;
  baseUrl: string;
  model: string;
  apiKey: string;
  /** Vertex AI 만 쓰는 칸 */
  location: string;
  options: AgentChatProfileOptions;
}

type ModelsState =
  | { state: 'idle' }
  | { state: 'loading' }
  | { state: 'ok'; models: AgentChatModelItem[] }
  | { state: 'fail'; message: string };

function cloneOptions(o: AgentChatProfileOptions): AgentChatProfileOptions {
  return { ...o, price: { ...o.price } };
}

function newDraft(): Draft {
  const preset = agentChatPreset('claude');
  return {
    name: T.presetLabel.claude,
    preset: preset.id,
    provider: preset.provider,
    baseUrl: preset.baseUrl,
    model: agentChatPresetDefaultModel(preset.id),
    apiKey: '',
    location: AGENT_CHAT_VERTEX_DEFAULT_LOCATION,
    options: cloneOptions(AGENT_CHAT_DEFAULT_OPTIONS),
  };
}

function draftOf(p: AgentChatProfile): Draft {
  return {
    id: p.id,
    name: p.name,
    preset: presetOf(p),
    provider: p.provider,
    baseUrl: p.baseUrl,
    model: p.model,
    apiKey: '',
    location: p.location ?? AGENT_CHAT_VERTEX_DEFAULT_LOCATION,
    options: cloneOptions(p.options ?? AGENT_CHAT_DEFAULT_OPTIONS),
  };
}

/** 프로필의 종류 — 값이 없으면(옛 상태) 형식·주소로 추정한다 */
function presetOf(p: Pick<AgentChatProfile, 'preset' | 'provider' | 'baseUrl'>): AgentChatPresetId {
  return resolveAgentChatPreset(p.preset, p.provider, p.baseUrl);
}

/** 숫자 칸 — 빈 글은 null(모델 기본). 숫자가 아니면 그대로 두지 않고 null. */
function numOrNull(text: string): number | null {
  if (!text.trim()) return null;
  const n = Number(text);
  return Number.isFinite(n) ? n : null;
}

function NumberField({
  label,
  value,
  onChange,
  min,
  max,
  step,
  name,
}: {
  label: string;
  value: number | null;
  onChange: (v: number | null) => void;
  min: number;
  max: number;
  step: number;
  name: string;
}) {
  return (
    <label className={LABEL}>
      {label}
      <input
        type="number"
        className={INPUT}
        value={value ?? ''}
        min={min}
        max={max}
        step={step}
        placeholder={T.effortDefault}
        onChange={(e) => onChange(numOrNull(e.target.value))}
        data-agent-chat-option={name}
      />
    </label>
  );
}

const ConfigAgentChatSection = ({ onClose }: { onClose?: () => void } = {}) => {
  const [state, setState] = useState<AgentChatState | null | undefined>(undefined);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);
  const [test, setTest] = useState<{ id: string; text: string; ok: boolean } | null>(null);
  const [testingId, setTestingId] = useState<string | null>(null);
  const [models, setModels] = useState<ModelsState>({ state: 'idle' });
  const modelsSeq = useRef(0);

  useEffect(() => {
    let alive = true;
    backend
      .agentChatState()
      .then((s) => alive && setState(s))
      .catch(() => alive && setState(null));
    return () => {
      alive = false;
    };
  }, []);

  const run = useCallback(async (fn: () => Promise<void>) => {
    setBusy(true);
    try {
      await fn();
    } catch {
      appState.pushMessage(T.saveFailed, 'error');
    } finally {
      setBusy(false);
    }
  }, []);

  /** 그 주소의 모델 목록을 받는다. 키: 폼에 입력한 것, 없으면 (종류·주소가 그대로일 때만) 등록된 것 — 판정은 main 이 한다. */
  const loadModels = useCallback(async (d: Draft) => {
    const seq = (modelsSeq.current += 1);
    setModels({ state: 'loading' });
    try {
      const res = await backend.agentChatModels({
        requestId: `models-${Date.now().toString(36)}-${seq}`,
        provider: d.provider,
        baseUrl: d.baseUrl,
        ...(d.id ? { profileId: d.id } : {}),
        ...(d.apiKey ? { apiKey: d.apiKey } : {}),
      });
      if (modelsSeq.current !== seq) return;
      if (!res.ok) {
        setModels({ state: 'fail', message: res.message });
        return;
      }
      const parsed = parseAgentChatModelList(d.provider, res.status, res.body);
      setModels(parsed.ok ? { state: 'ok', models: parsed.models } : { state: 'fail', message: parsed.message });
    } catch (e: any) {
      if (modelsSeq.current === seq) setModels({ state: 'fail', message: e?.message || String(e) });
    }
  }, []);

  const openDraft = (d: Draft | null, autoLoad = false) => {
    modelsSeq.current += 1;
    setModels({ state: 'idle' });
    setDraft(d);
    // 저장된 프로필을 열면 목록을 바로 받아 둔다(키가 있거나, 키 없는 로컬 서버). Vertex AI 는 목록이 없다.
    if (d && autoLoad && d.provider !== 'vertex') void loadModels(d);
  };

  if (!state) return null;

  const editing = draft?.id ? state.profiles.find((p) => p.id === draft.id) : undefined;
  const bindingChanged =
    !!editing &&
    editing.hasKey &&
    !!draft &&
    agentChatKeyBindingChanged(editing, {
      provider: draft.provider,
      baseUrl: normalizeAgentChatBaseUrl(draft.baseUrl) ?? draft.baseUrl,
    });

  const setOption = <K extends keyof AgentChatProfileOptions>(key: K, value: AgentChatProfileOptions[K]) => {
    if (draft) setDraft({ ...draft, options: { ...draft.options, [key]: value } });
  };
  const setPrice = (key: keyof AgentChatProfileOptions['price'], value: number | null) => {
    if (draft) setDraft({ ...draft, options: { ...draft.options, price: { ...draft.options.price, [key]: value } } });
  };

  const onPreset = (id: AgentChatPresetId) => {
    if (!draft || draft.preset === id) return;
    const prev = agentChatPreset(draft.preset);
    const next = agentChatPreset(id);
    // 「커스텀」으로 가면 지금 형식·주소를 그대로 들고 간다(같은 형식에 주소만 바꾸려는 경우). 그 밖에는 프리셋의 형식.
    const provider = id === 'custom' ? draft.provider : next.provider;
    // 주소: 정해진 프리셋이면 그 주소, 「커스텀」이면 그대로, 직접 입력 프리셋이면 앞 프리셋의 정해진 주소는 비운다
    const baseUrl = next.fixedUrl ? next.baseUrl : id === 'custom' || !prev.fixedUrl ? draft.baseUrl : next.baseUrl;
    // 모델: 형식이 바뀌면 새 종류의 기본 모델(없으면 비움), 형식이 그대로면 둔다(비어 있으면 기본 모델)
    const model =
      provider !== draft.provider ? agentChatPresetDefaultModel(id) : draft.model || agentChatPresetDefaultModel(id);
    // 이름은 앞 종류의 기본값일 때만 새 기본값으로 바꾼다(직접 입력한 값은 둔다)
    const wasDefaultName = draft.name === T.presetLabel[prev.id];
    modelsSeq.current += 1;
    setModels({ state: 'idle' });
    setDraft({
      ...draft,
      preset: id,
      provider,
      baseUrl,
      model,
      // 한 줄 키와 JSON 키는 서로 쓸 수 없다 — Vertex AI 를 드나들면 입력해 둔 키를 비운다
      apiKey: (provider === 'vertex') !== (draft.provider === 'vertex') ? '' : draft.apiKey,
      name: wasDefaultName ? T.presetLabel[id] : draft.name,
    });
  };

  /** 요청 형식(「커스텀」에서만 고른다) — 주소·모델이 앞 형식의 기본값(또는 빈 값)일 때만 새 형식의 기본값으로 */
  const onFormat = (provider: AgentChatProviderKind) => {
    if (!draft || draft.provider === provider) return;
    const wasDefaultUrl = !draft.baseUrl || draft.baseUrl === AGENT_CHAT_DEFAULT_BASE_URL[draft.provider];
    const wasDefaultModel = !draft.model || draft.model === AGENT_CHAT_DEFAULT_MODEL[draft.provider];
    modelsSeq.current += 1;
    setModels({ state: 'idle' });
    setDraft({
      ...draft,
      provider,
      baseUrl: wasDefaultUrl ? AGENT_CHAT_DEFAULT_BASE_URL[provider] : draft.baseUrl,
      model: wasDefaultModel ? AGENT_CHAT_DEFAULT_MODEL[provider] : draft.model,
    });
  };

  const onPickModel = (id: string) => {
    if (!draft || !id) return;
    const item = models.state === 'ok' ? models.models.find((m) => m.id === id) : undefined;
    const price = draft.options.price;
    // 목록이 가격을 주고(OpenRouter 등) 가격 칸이 비어 있으면 그 값으로 채운다(캐시 값은 목록에 있고 칸이 비어 있을 때만)
    const listed = item?.price;
    const fill = listed && price.input === null && price.output === null;
    setDraft({
      ...draft,
      model: id,
      options: fill
        ? {
            ...draft.options,
            price: {
              input: listed.input,
              output: listed.output,
              cacheRead: price.cacheRead ?? listed.cacheRead ?? null,
              cacheWrite: price.cacheWrite ?? listed.cacheWrite ?? null,
            },
          }
        : draft.options,
    });
  };

  /** 「OpenAI 호환」의 주소 빠른 채우기 — 주소만 채운다(이름은 기본 이름이거나 다른 서비스 이름일 때만 바꾼다) */
  const onQuickFill = (id: string) => {
    const service = AGENT_CHAT_COMPAT_SERVICES.find((s) => s.id === id);
    if (!draft || !service) return;
    const defaultName =
      draft.name === T.presetLabel['openai-compatible'] || AGENT_CHAT_COMPAT_SERVICES.some((s) => s.label === draft.name);
    modelsSeq.current += 1;
    setModels({ state: 'idle' });
    setDraft({ ...draft, baseUrl: service.baseUrl, name: defaultName ? service.label : draft.name });
  };

  const onSave = () =>
    run(async () => {
      if (!draft) return;
      if (parseAgentChatExtraBody(draft.options.extraBody) === null) {
        appState.pushMessage(T.extraBodyInvalid, 'error');
        return;
      }
      const res = await backend.agentChatSaveProfile({
        ...(draft.id ? { id: draft.id } : {}),
        name: draft.name,
        provider: draft.provider,
        preset: draft.preset,
        baseUrl: draft.baseUrl,
        model: draft.model,
        ...(draft.apiKey ? { apiKey: draft.apiKey } : {}),
        ...(draft.provider === 'vertex' ? { location: draft.location } : {}),
        options: draft.options,
      });
      if (!res) return;
      if (!res.ok) {
        appState.pushMessage(T.failure[res.reason] ?? T.saveFailed, 'error');
        return;
      }
      setState(res.state);
      openDraft(null);
      setTest(null);
      appState.pushMessage(res.keyCleared ? T.savedKeyCleared : T.saved, res.keyCleared ? 'info' : 'success');
    });

  const onClearKey = async () => {
    if (!editing) return;
    const ok = await appState.confirmAsync(deleteConfirmText({ kind: 'apiKey', outcome: 'permanent' }));
    if (!ok) return;
    await run(async () => {
      const res = await backend.agentChatSaveProfile({
        id: editing.id,
        name: editing.name,
        provider: editing.provider,
        preset: presetOf(editing),
        baseUrl: editing.baseUrl,
        model: editing.model,
        clearKey: true,
      });
      if (res?.ok) setState(res.state);
    });
  };

  const onRemove = async (p: AgentChatProfile) => {
    const ok = await appState.confirmAsync(
      deleteConfirmText({ kind: 'apiProfile', name: p.name, outcome: 'permanent', extra: T.removeExtra }),
    );
    if (!ok) return;
    await run(async () => {
      const next = await backend.agentChatDeleteProfile(p.id);
      if (next) setState(next);
      if (draft?.id === p.id) openDraft(null);
    });
  };

  const onActive = (id: string) =>
    run(async () => {
      const next = await backend.agentChatSetActive(id);
      if (next) setState(next);
    });

  const onTest = async (p: AgentChatProfile) => {
    setTestingId(p.id);
    setTest(null);
    try {
      const res = await pingAgentChatProfile(p);
      setTest({ id: p.id, ok: res.ok, text: res.ok ? T.testOk(res.text) : T.testFail(res.message) });
    } catch (e: any) {
      setTest({ id: p.id, ok: false, text: T.testFail(e?.message || String(e)) });
    } finally {
      setTestingId(null);
    }
  };

  const renderAdvanced = (d: Draft) => {
    const o = d.options;
    const claude = d.provider === 'anthropic';
    const responses = d.provider === 'openai-responses';
    const router = d.provider === 'openrouter';
    // 벌점 두 칸은 Chat Completions 계열에서만
    const chat = d.provider === 'openai-compatible' || router;
    // 추론 강도: Claude·Responses 는 max 까지, OpenRouter 는 xhigh 까지, 그 밖은 high 까지
    const effortShown = (v: string) =>
      claude || responses ? true : router ? v !== 'max' : v !== 'xhigh' && v !== 'max';
    const known = resolveAgentChatPrice(d.model, AGENT_CHAT_DEFAULT_OPTIONS.price);
    return (
      <details className="rounded border line-color px-2 py-1" data-agent-chat-advanced="">
        <summary className="cursor-pointer text-xs text-muted select-none">{T.advanced}</summary>
        <div className="mt-2 space-y-2">
          <p className="text-xs text-faint">{T.advancedNote}</p>
          <label className="flex items-center gap-2 text-xs text-default cursor-pointer">
            <input
              type="checkbox"
              className="setting-check"
              checked={o.stream}
              onChange={(e) => setOption('stream', e.target.checked)}
              data-agent-chat-option="stream"
            />
            {T.stream}
          </label>
          <label className={LABEL}>
            {T.effort}
            <select
              className="mt-0.5 block app-select text-sm"
              value={o.effort}
              onChange={(e) => setOption('effort', e.target.value as AgentChatEffort)}
              data-agent-chat-option="effort"
            >
              {AGENT_CHAT_EFFORTS.filter(effortShown).map((v) => (
                <option key={v} value={v}>
                  {v === 'default' ? T.effortDefault : v}
                </option>
              ))}
            </select>
          </label>
          {claude && (
            <label className="flex items-center gap-2 text-xs text-default cursor-pointer">
              <input
                type="checkbox"
                className="setting-check"
                checked={o.thinking === 'adaptive'}
                onChange={(e) => setOption('thinking', e.target.checked ? 'adaptive' : 'default')}
                data-agent-chat-option="thinking"
              />
              {T.thinking}
            </label>
          )}
          <div className={GRID_3}>
            <NumberField
              label={T.maxTokens}
              name="maxTokens"
              value={o.maxTokens}
              min={AGENT_CHAT_MAX_TOKENS_MIN}
              max={AGENT_CHAT_MAX_TOKENS_MAX}
              step={256}
              onChange={(v) => setOption('maxTokens', v)}
            />
            {/* 지금 Claude 모델은 기본값이 아닌 온도·Top-P 를 거절한다 — OpenAI 계열 형식에서만 보인다 */}
            {!claude && (
              <NumberField label={T.temperature} name="temperature" value={o.temperature} min={0} max={2} step={0.1} onChange={(v) => setOption('temperature', v)} />
            )}
            {!claude && <NumberField label={T.topP} name="topP" value={o.topP} min={0} max={1} step={0.05} onChange={(v) => setOption('topP', v)} />}
          </div>
          {chat && (
            <div className="grid grid-cols-2 gap-2">
              <NumberField
                label={T.frequencyPenalty}
                name="frequencyPenalty"
                value={o.frequencyPenalty}
                min={-2}
                max={2}
                step={0.1}
                onChange={(v) => setOption('frequencyPenalty', v)}
              />
              <NumberField
                label={T.presencePenalty}
                name="presencePenalty"
                value={o.presencePenalty}
                min={-2}
                max={2}
                step={0.1}
                onChange={(v) => setOption('presencePenalty', v)}
              />
            </div>
          )}
          <label className={LABEL}>
            {T.extraBody}
            <textarea
              className={INPUT + ' font-mono resize-y'}
              rows={2}
              value={o.extraBody}
              spellCheck={false}
              placeholder='{"service_tier": "flex"}'
              onChange={(e) => setOption('extraBody', e.target.value)}
              data-agent-chat-option="extraBody"
            />
          </label>
          <p className="text-xs text-faint">{T.extraBodyNote}</p>
          <div className="text-xs text-muted">{T.price}</div>
          <div className={GRID_4}>
            <NumberField label={T.priceInput} name="priceInput" value={o.price.input} min={0} max={10000} step={0.01} onChange={(v) => setPrice('input', v)} />
            <NumberField label={T.priceOutput} name="priceOutput" value={o.price.output} min={0} max={10000} step={0.01} onChange={(v) => setPrice('output', v)} />
            <NumberField label={T.priceCacheRead} name="priceCacheRead" value={o.price.cacheRead} min={0} max={10000} step={0.01} onChange={(v) => setPrice('cacheRead', v)} />
            <NumberField label={T.priceCacheWrite} name="priceCacheWrite" value={o.price.cacheWrite} min={0} max={10000} step={0.01} onChange={(v) => setPrice('cacheWrite', v)} />
          </div>
          <p className="text-xs text-faint" data-agent-chat-price-note="">
            {T.priceNote} {known ? T.priceKnown(known.input, known.output) : T.priceUnknown}
          </p>
        </div>
      </details>
    );
  };

  const renderForm = (d: Draft) => {
    const preset = agentChatPreset(d.preset);
    const cleanUrl = normalizeAgentChatBaseUrl(d.baseUrl) ?? '';
    const openaiByChat = d.provider === 'openai-compatible' && cleanUrl.startsWith(OPENAI_HOST);
    const routerByChat = d.provider === 'openai-compatible' && cleanUrl.startsWith(OPENROUTER_HOST);
    const quickService = AGENT_CHAT_COMPAT_SERVICES.find((s) => s.baseUrl === cleanUrl);
    // 「외부 프로바이더」 프리셋은 한 묶음으로 보인다
    const presetOption = (p: (typeof AGENT_CHAT_PRESETS)[number]) => (
      <option key={p.id} value={p.id}>
        {T.presetLabel[p.id]}
      </option>
    );
    const externalAt = AGENT_CHAT_PRESETS.findIndex((p) => p.group === 'external');
    const vertex = d.provider === 'vertex';
    // 읽어 둔 JSON 키(저장 전) — 글은 보이지 않고 프로젝트 ID 만 꺼내 보인다
    const vertexRead = vertex && d.apiKey ? parseAgentChatVertexKey(d.apiKey) : null;
    /** 붙여 넣은 글·고른 파일의 글을 키로 받는다. 서비스 계정 키가 아니면 받지 않고 알린다. */
    const onVertexKeyText = (text: string) => {
      if (!text.trim()) return;
      if (text.length > AGENT_CHAT_VERTEX_KEY_MAX || !parseAgentChatVertexKey(text)) {
        appState.pushMessage(T.vertexKeyInvalid, 'error');
        return;
      }
      setDraft({ ...d, apiKey: text });
    };
    const onVertexKeyFile = async (file: File) => {
      if (file.size > AGENT_CHAT_VERTEX_KEY_MAX) {
        appState.pushMessage(T.vertexKeyInvalid, 'error');
        return;
      }
      try {
        onVertexKeyText(await file.text());
      } catch {
        appState.pushMessage(T.vertexKeyInvalid, 'error');
      }
    };
    return (
    <div className="space-y-2 rounded border line-color p-2" data-agent-chat-form="">
      <label className={LABEL}>
        {T.name}
        <input className={INPUT} value={d.name} maxLength={60} onChange={(e) => setDraft({ ...d, name: e.target.value })} data-agent-chat-name />
      </label>
      <label className={LABEL}>
        {T.provider}
        <select
          className="mt-0.5 block app-select text-sm"
          value={d.preset}
          onChange={(e) => onPreset(e.target.value as AgentChatPresetId)}
          data-agent-chat-provider
        >
          {AGENT_CHAT_PRESETS.map((p, i) =>
            p.group !== 'external' ? (
              presetOption(p)
            ) : i === externalAt ? (
              <optgroup key="external" label={T.presetGroupExternal}>
                {AGENT_CHAT_PRESETS.filter((x) => x.group === 'external').map(presetOption)}
              </optgroup>
            ) : null,
          )}
        </select>
      </label>
      {T.presetNote[d.preset] && (
        <p className="text-xs text-faint" data-agent-chat-preset-note="">
          {T.presetNote[d.preset]}
        </p>
      )}
      {preset.providers.length > 1 && (
        <label className={LABEL}>
          {T.format}
          <select
            className="mt-0.5 block app-select text-sm"
            value={d.provider}
            onChange={(e) => onFormat(e.target.value as AgentChatProviderKind)}
            data-agent-chat-format
          >
            {preset.providers.map((k) => (
              <option key={k} value={k}>
                {T.formatLabel[k]}
              </option>
            ))}
          </select>
        </label>
      )}
      {d.preset === 'openai-compatible' && (
        <label className={LABEL}>
          {T.quickFill}
          <select
            className="mt-0.5 block app-select text-sm"
            value={quickService?.id ?? ''}
            onChange={(e) => onQuickFill(e.target.value)}
            data-agent-chat-quick-fill
          >
            <option value="">{T.quickFillPick}</option>
            {AGENT_CHAT_COMPAT_SERVICES.map((s) => (
              <option key={s.id} value={s.id}>
                {s.label}
              </option>
            ))}
          </select>
          <span className="mt-0.5 block text-xs text-faint">{T.quickFillNote}</span>
        </label>
      )}
      {vertex ? (
        <label className={LABEL}>
          {T.vertexLocation}
          <input
            className={INPUT + ' font-mono'}
            value={d.location}
            spellCheck={false}
            maxLength={40}
            list={LOCATION_DATALIST_ID}
            onChange={(e) => setDraft({ ...d, location: e.target.value })}
            data-agent-chat-location
          />
          <datalist id={LOCATION_DATALIST_ID}>
            {AGENT_CHAT_VERTEX_LOCATIONS.map((l) => (
              <option key={l} value={l} />
            ))}
          </datalist>
          <span className="mt-0.5 block text-xs text-faint">{T.vertexLocationNote}</span>
        </label>
      ) : (
        <label className={LABEL}>
          {T.baseUrl}
          <input
            className={INPUT + ' font-mono' + (preset.fixedUrl ? ' opacity-60' : '')}
            value={d.baseUrl}
            spellCheck={false}
            readOnly={preset.fixedUrl}
            onChange={(e) => setDraft({ ...d, baseUrl: e.target.value })}
            data-agent-chat-url
          />
        </label>
      )}
      {openaiByChat && (
        <p className="text-xs text-amber-600 dark:text-amber-400" data-agent-chat-openai-hint="">
          {T.openaiHint}
        </p>
      )}
      {routerByChat && (
        <p className="text-xs text-amber-600 dark:text-amber-400" data-agent-chat-openrouter-hint="">
          {T.openrouterHint}
        </p>
      )}
      {vertex ? (
        <div className="space-y-1" data-agent-chat-vertex-key="">
          <div className={LABEL}>{T.vertexKey}</div>
          {/* 읽은 글은 화면에 남기지 않는다 — 읽었다는 것과 프로젝트 ID 만 보인다 */}
          {vertexRead ? (
            <div className="flex flex-wrap items-center gap-2 text-xs text-default">
              <span className="min-w-0 break-all" data-agent-chat-vertex-read="">
                {T.vertexKeyRead(vertexRead.projectId)}
              </span>
              <button type="button" className={GRAY_BTN} onClick={() => setDraft({ ...d, apiKey: '' })}>
                {T.vertexKeyDrop}
              </button>
            </div>
          ) : (
            <>
              <p className="text-xs text-muted" data-agent-chat-vertex-state="">
                {editing?.hasKey && !bindingChanged ? T.vertexKeyOn(editing.projectId ?? '') : T.vertexKeyOff}
              </p>
              <div className="flex flex-wrap items-start gap-2">
                <label className={GRAY_BTN + ' cursor-pointer flex-none'}>
                  {T.vertexPickFile}
                  <input
                    type="file"
                    accept=".json,application/json"
                    className="hidden"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      e.target.value = '';
                      if (file) void onVertexKeyFile(file);
                    }}
                    data-agent-chat-vertex-file
                  />
                </label>
                <textarea
                  className="min-w-0 flex-1 gray-input text-xs font-mono resize-none"
                  rows={1}
                  value=""
                  spellCheck={false}
                  autoComplete="off"
                  placeholder={T.vertexPastePlaceholder}
                  // 붙여넣기만 받는다(받은 글은 칸에 남기지 않는다). 손으로 친 글자는 받지 않는다.
                  // 모바일 키보드의 클립보드 제안은 붙여넣기 이벤트 없이 글을 한 번에 넣으므로, 통째로 맞는 키일 때만 받는다(틀리면 조용히 버림).
                  onChange={(e) => {
                    const text = e.target.value;
                    if (isMobile && text.length <= AGENT_CHAT_VERTEX_KEY_MAX && parseAgentChatVertexKey(text)) onVertexKeyText(text);
                  }}
                  onPaste={(e) => {
                    e.preventDefault();
                    onVertexKeyText(e.clipboardData.getData('text'));
                  }}
                  data-agent-chat-vertex-paste
                />
              </div>
            </>
          )}
          <p className="text-xs text-faint">{T.vertexKeyNote}</p>
        </div>
      ) : (
        <>
          <label className={LABEL}>
            {T.key}
            <input
              type="password"
              className={INPUT + ' font-mono'}
              value={d.apiKey}
              autoComplete="off"
              spellCheck={false}
              placeholder={editing?.hasKey && !bindingChanged ? T.keyPlaceholderReplace : T.keyPlaceholderNew}
              onChange={(e) => setDraft({ ...d, apiKey: e.target.value })}
              data-agent-chat-key
            />
          </label>
          <p className="text-xs text-faint">{T.keyNote}</p>
        </>
      )}
      {bindingChanged && !d.apiKey && (
        <p className="text-xs text-amber-600 dark:text-amber-400" data-agent-chat-binding-note="">
          {T.keyBindingNote}
        </p>
      )}
      <div className="space-y-1">
        <label className={LABEL}>
          {T.model}
          <div className="mt-0.5 flex items-center gap-2">
            <input
              className="min-w-0 flex-1 gray-input text-sm font-mono"
              value={d.model}
              spellCheck={false}
              list={preset.models.length ? DATALIST_ID : undefined}
              onChange={(e) => setDraft({ ...d, model: e.target.value })}
              data-agent-chat-model
            />
            {!vertex && (
              <button
                type="button"
                className={GRAY_BTN + ' flex-none'}
                disabled={busy || models.state === 'loading'}
                onClick={() => void loadModels(d)}
                data-agent-chat-load-models
              >
                {models.state === 'loading' ? T.loadingModels : T.loadModels}
              </button>
            )}
          </div>
        </label>
        <datalist id={DATALIST_ID}>
          {preset.models.map((m) => (
            <option key={m} value={m} />
          ))}
        </datalist>
        {models.state === 'ok' && models.models.length > 0 && (
          <select
            className="block w-full app-select text-sm"
            value={models.models.some((m) => m.id === d.model) ? d.model : ''}
            onChange={(e) => onPickModel(e.target.value)}
            data-agent-chat-model-list
          >
            <option value="">{T.modelsPick(models.models.length)}</option>
            {models.models.map((m) => (
              <option key={m.id} value={m.id}>
                {(m.label && m.label !== m.id ? `${m.id} (${m.label})` : m.id) + (m.tools === false ? ` · ${T.noTools}` : '')}
              </option>
            ))}
          </select>
        )}
        {models.state === 'ok' && models.models.length === 0 && <p className="text-xs text-faint">{T.modelsEmpty}</p>}
        {models.state === 'fail' && (
          <p className="text-xs break-all text-amber-600 dark:text-amber-400" data-agent-chat-models-error="">
            {T.modelsFailed(models.message)}
          </p>
        )}
        <p className="text-xs text-faint">{vertex ? T.vertexModelNote : T.modelNote}</p>
      </div>
      {d.provider === 'anthropic' && (
        <div className="space-y-1">
          <label className={LABEL}>
            {T.cacheTtl}
            <select
              className="mt-0.5 block app-select text-sm"
              value={d.options.cacheTtl}
              onChange={(e) => setOption('cacheTtl', e.target.value === '1h' ? '1h' : '5m')}
              data-agent-chat-option="cacheTtl"
            >
              <option value="5m">{T.cacheTtl5m}</option>
              <option value="1h">{T.cacheTtl1h}</option>
            </select>
          </label>
          <p className="text-xs text-faint">{T.cacheTtlNote}</p>
        </div>
      )}
      {renderAdvanced(d)}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          className="px-3 py-1.5 text-sm back-sky rounded clickable disabled:opacity-50"
          disabled={busy}
          onClick={() => void onSave()}
          data-agent-chat-save
        >
          {T.save}
        </button>
        <button type="button" className={GRAY_BTN} disabled={busy} onClick={() => openDraft(null)}>
          {T.cancel}
        </button>
        {editing?.hasKey && (
          <button type="button" className={GRAY_BTN} disabled={busy} onClick={() => void onClearKey()} data-agent-chat-clear-key>
            {T.clearKey}
          </button>
        )}
      </div>
    </div>
    );
  };

  return (
    <div data-agent-chat-section="">
      <SettingGroup title={T.profilesGroup}>
        <SettingField className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-muted min-w-0 flex-1">{T.intro}</p>
            <button
              type="button"
              className="btn flex-none px-3 py-1.5 text-sm back-gray rounded disabled:opacity-50"
              disabled={state.profiles.length === 0}
              title={state.profiles.length === 0 ? T.openChatNeedsProfile : undefined}
              onClick={() => {
                if (!isMobile) {
                  agentChatWindow.show();
                  return;
                }
                if (!agentChatWindow.canOpenTab) {
                  appState.pushMessage(T.openChatNeedsProject, 'error');
                  return;
                }
                agentChatWindow.toTab();
                onClose?.();
              }}
              data-agent-chat-open
            >
              {T.openChat}
            </button>
          </div>
          {state.keyStorage === 'memory-only' && (
            <p className="text-xs text-amber-600 dark:text-amber-400" data-agent-chat-memory-only="">
              {T.memoryOnly}
            </p>
          )}
          {state.profiles.length === 0 && !draft && <p className="text-xs text-faint">{T.empty}</p>}
          {state.profiles.map((p) =>
            draft?.id === p.id ? (
              <div key={p.id}>{renderForm(draft)}</div>
            ) : (
              <div key={p.id} className="space-y-1" data-agent-chat-profile={p.id}>
                <div className="flex flex-wrap items-center gap-2 text-sm text-default">
                  <label className="flex min-w-0 flex-1 items-center gap-2 cursor-pointer">
                    <input
                      type="radio"
                      name="agent-chat-active"
                      className="flex-none"
                      checked={state.activeId === p.id}
                      disabled={busy}
                      onChange={() => void onActive(p.id)}
                    />
                    <span className="min-w-0 truncate">
                      {p.name}
                      <span className="ml-2 text-xs text-muted">
                        {T.presetLabel[presetOf(p)]} · {p.model} · {p.hasKey ? T.keyOn : T.keyOff}
                      </span>
                    </span>
                  </label>
                  <button
                    type="button"
                    className={GRAY_BTN}
                    disabled={busy || testingId !== null}
                    onClick={() => void onTest(p)}
                    data-agent-chat-test
                  >
                    {testingId === p.id ? T.testing : T.test}
                  </button>
                  <button type="button" className={GRAY_BTN} disabled={busy} onClick={() => openDraft(draftOf(p), true)}>
                    {T.edit}
                  </button>
                  <button type="button" className={GRAY_BTN} disabled={busy} onClick={() => void onRemove(p)}>
                    {T.remove}
                  </button>
                </div>
                {test?.id === p.id && (
                  <p
                    className={'text-xs break-all ' + (test.ok ? 'text-muted' : 'text-amber-600 dark:text-amber-400')}
                    data-agent-chat-test-result={test.ok ? 'ok' : 'fail'}
                  >
                    {test.text}
                  </p>
                )}
              </div>
            ),
          )}
          {draft && !draft.id && renderForm(draft)}
          {!draft && state.profiles.length < AGENT_CHAT_MAX_PROFILES && (
            <button type="button" className={GRAY_BTN} disabled={busy} onClick={() => openDraft(newDraft())} data-agent-chat-add>
              {T.add}
            </button>
          )}
          {state.profiles.length > 0 && <p className="text-xs text-faint">{T.testNote}</p>}
        </SettingField>
      </SettingGroup>
    </div>
  );
};

export default ConfigAgentChatSection;
