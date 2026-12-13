// 앱 안 대화 — 모델 목록 해석: 네 가지 응답 모양, 최신 위주 정렬·중복 제거·대화용 아님 뒤로, 오류.
import { parseAgentChatModelList } from '../agentChat/modelList';

describe('parseAgentChatModelList', () => {
  test('anthropic: display_name·created_at(ISO), 최신 순', () => {
    const r = parseAgentChatModelList(
      'anthropic',
      200,
      JSON.stringify({
        data: [
          { type: 'model', id: 'claude-haiku-5-5', display_name: 'Claude Haiku 5.5', created_at: '2026-06-01T00:00:00Z' },
          { type: 'model', id: 'claude-opus-5-5', display_name: 'Claude Opus 5.5', created_at: '2026-10-01T00:00:00Z' },
        ],
        has_more: false,
      }),
    );
    expect(r).toEqual({
      ok: true,
      models: [
        { id: 'claude-opus-5-5', label: 'Claude Opus 5.5', created: Date.parse('2026-10-01T00:00:00Z') },
        { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5', created: Date.parse('2026-06-01T00:00:00Z') },
      ],
    });
  });

  test('OpenAI: created(초 → ms), 대화용 아님은 뒤로, 중복 제거', () => {
    const r = parseAgentChatModelList(
      'openai-compatible',
      200,
      JSON.stringify({
        object: 'list',
        data: [
          { id: 'text-embedding-3-large', object: 'model', created: 1_800_000_000 },
          { id: 'gpt-old', object: 'model', created: 1_600_000_000 },
          { id: 'whisper-1', object: 'model', created: 1_700_000_000 },
          { id: 'gpt-new', object: 'model', created: 1_700_000_000 },
          { id: 'gpt-new', object: 'model', created: 1 },
          { id: 'gpt-image-1', object: 'model', created: 1_750_000_000 },
        ],
      }),
    );
    if (!r.ok) throw new Error(r.message);
    expect(r.models.map((m) => m.id)).toEqual(['gpt-new', 'gpt-old', 'text-embedding-3-large', 'gpt-image-1', 'whisper-1']);
    expect(r.models[0].created).toBe(1_700_000_000_000);
    expect(r.models[0].label).toBeUndefined();
  });

  test('OpenRouter: pricing(토큰당 달러 글) → 100만 토큰당, 가변(-1)은 없음', () => {
    const r = parseAgentChatModelList(
      'openai-compatible',
      200,
      JSON.stringify({
        data: [
          { id: 'anthropic/claude-opus-5-5', name: 'Anthropic: Claude Opus 5.5', created: 1_790_000_000, pricing: { prompt: '0.000004', completion: '0.00002' } },
          { id: 'openrouter/auto', name: 'Auto Router', created: 1_700_000_000, pricing: { prompt: '-1', completion: '-1' } },
        ],
      }),
    );
    if (!r.ok) throw new Error(r.message);
    expect(r.models[0]).toEqual({
      id: 'anthropic/claude-opus-5-5',
      label: 'Anthropic: Claude Opus 5.5',
      created: 1_790_000_000_000,
      price: { input: 4, output: 20 },
    });
    expect(r.models[1].price).toBeUndefined();
  });

  test('최상위 배열(글·객체 섞임), 만든 때가 없는 것은 받은 순서대로 뒤', () => {
    const r = parseAgentChatModelList(
      'openai-compatible',
      200,
      JSON.stringify(['local-b', { id: 'local-a' }, { id: 'dated', created: 1_700_000_000 }, '', { name: 'no id' }]),
    );
    if (!r.ok) throw new Error(r.message);
    expect(r.models.map((m) => m.id)).toEqual(['dated', 'local-b', 'local-a']);
  });

  test('오류: 2xx 아님(문구 뽑기·키 가림)·JSON 아님·모르는 모양', () => {
    const e = parseAgentChatModelList('openai-compatible', 401, JSON.stringify({ error: { message: 'Incorrect key sk-abcdefgh12345678901234' } }));
    expect(e.ok).toBe(false);
    if (e.ok) return;
    expect(e.message).toContain('401');
    expect(e.message).toContain('Incorrect key');
    expect(e.message).not.toContain('12345678901234');
    expect(parseAgentChatModelList('anthropic', 200, '<html>')).toEqual({ ok: false, message: expect.stringContaining('JSON') });
    expect(parseAgentChatModelList('anthropic', 200, JSON.stringify({ models: 'x' })).ok).toBe(false);
    expect(parseAgentChatModelList('anthropic', 200, JSON.stringify({ data: [] }))).toEqual({ ok: true, models: [] });
  });
});
