// 생성 이미지를 공용 설정의 캐릭터 레퍼런스·바이브에 추가(outputImageAttach — 이미지 우클릭 메뉴, 2026-12-11)
import { ModelVersion } from '../../backends/imageGen';

jest.mock('..', () => ({
  backend: { getConfig: async () => ({}) },
  cyclingSessionService: { state: 'idle' },
  imageService: {},
  workFlowService: {
    getDef: (type: string) =>
      type === 'SDImageGen'
        ? {
            i2i: false,
            sharedVars: [
              { name: 'characterReferences', type: 'characterReferences' },
              { name: 'vibes', type: 'vibeSet' },
            ],
          }
        : type === 'NoSlots'
          ? { i2i: false, sharedVars: [] }
          : undefined,
  },
}));
jest.mock('../ImageService', () => ({
  dataUriToBase64: (s: string) => (s.includes(',') ? s.slice(s.indexOf(',') + 1) : s),
}));

import { attachOutputImagesToShared, OUTPUT_ATTACH_TEXT } from '../outputImageAttach';
import type { OutputAttachDeps } from '../outputImageAttach';
import { ReferenceItem } from '../types';
import { UndoService, UNDO_TEXT } from '../undoService';
import { readReferenceDefaults, referenceDefaultsFamily } from '../referenceDefaults';
import { VIBE_NEW_DEFAULTS } from '../vibeEditorSpec';

function makeSession(type = 'SDImageGen') {
  const shared: any = { characterReferences: [], vibes: [] };
  const session: any = {
    name: 'P',
    selectedWorkflow: { workflowType: type },
    presetShareds: new Map([[type, shared]]),
  };
  current.session = session;
  return { session, shared };
}

/** 되돌리기 서비스가 「지금 열린 프로젝트」로 보는 것(테스트마다 makeSession 이 바꿈) */
const current: { session: any } = { session: undefined };

function makeDeps(over: Partial<OutputAttachDeps> = {}): { deps: OutputAttachDeps; stored: string[]; service: UndoService } {
  const stored: string[] = [];
  const service = new UndoService({ curSession: () => current.session, isMirror: () => false, toast: jest.fn() } as any);
  const deps: OutputAttachDeps = {
    modelVersion: async () => ModelVersion.V4_5,
    fetch: async (p) => (p.startsWith('bad') ? null : `data:image/png;base64,B64_${p}`),
    storeReference: async (_s, b) => {
      stored.push(b);
      return { path: `ref_${stored.length}.png`, srcWidth: 832, srcHeight: 1216 };
    },
    storeVibe: async (_s, b) => {
      stored.push(b);
      return `vibe_${stored.length}.png`;
    },
    cycling: () => false,
    service,
    ...over,
  };
  return { deps, stored, service };
}

const labels = (service: UndoService, session: any) => service.entries(session).past.map((e) => e.label);

describe('attachOutputImagesToShared', () => {
  test('레퍼런스 한 장 — 화면과 같은 처음 값, 원본 크기, 되돌리기 1항목(화면과 같은 이름표)', async () => {
    const { session, shared } = makeSession();
    const { deps, stored, service } = makeDeps();
    const out = await attachOutputImagesToShared(session, 'reference', ['a.png'], deps);
    expect(out).toEqual({ ok: true, count: 1, skipped: 0, message: OUTPUT_ATTACH_TEXT.done('reference', 1, 0) });
    expect(stored).toEqual(['B64_a.png']);
    const d = readReferenceDefaults(referenceDefaultsFamily(ModelVersion.V4_5));
    expect(shared.characterReferences).toHaveLength(1);
    expect(shared.characterReferences[0]).toMatchObject({
      path: 'ref_1.png',
      strength: d.strength,
      fidelity: d.fidelity,
      referenceType: d.referenceType,
      srcWidth: 832,
      srcHeight: 1216,
    });
    // 원래 이름 — 기본은 파일 이름만, 메뉴가 씬을 알려 주면(nameOf) 그 이름
    expect(shared.characterReferences[0].srcName).toBe('a.png');
    expect(labels(service, session)).toEqual([UNDO_TEXT.referenceAdd]);
    await service.undo(session);
    expect(shared.characterReferences).toHaveLength(0);
  });

  test('바이브 여러 장 — 한 번에 붙고 되돌리기 1항목(이름표에 장 수), 못 읽은 장은 건너뛰고 알림', async () => {
    const { session, shared } = makeSession();
    const { deps, service } = makeDeps();
    const out = await attachOutputImagesToShared(session, 'vibe', ['a.png', 'bad.png', 'c.png'], { ...deps, nameOf: (p) => `default/${p}` });
    expect(out).toMatchObject({ ok: true, count: 2, skipped: 1, message: OUTPUT_ATTACH_TEXT.done('vibe', 2, 1) });
    expect(shared.vibes.map((v: any) => [v.path, v.info, v.strength])).toEqual([
      ['vibe_1.png', VIBE_NEW_DEFAULTS.info, VIBE_NEW_DEFAULTS.strength],
      ['vibe_2.png', VIBE_NEW_DEFAULTS.info, VIBE_NEW_DEFAULTS.strength],
    ]);
    expect(shared.vibes.map((v: any) => v.srcName)).toEqual(['default/a.png', 'default/c.png']);
    expect(labels(service, session)).toEqual([UNDO_TEXT.imagesAddedMany(UNDO_TEXT.vibeAdd, 2)]);
    await service.undo(session);
    expect(shared.vibes).toHaveLength(0);
  });

  test('잠금 — V5 는 바이브 없음, V4.5 는 보낼 레퍼런스가 있으면 바이브 잠김, V4 는 레퍼런스 잠김(저장하지 않음)', async () => {
    const a = makeSession();
    const d1 = makeDeps({ modelVersion: async () => ModelVersion.V5 });
    expect(await attachOutputImagesToShared(a.session, 'vibe', ['a.png'], d1.deps)).toEqual({ ok: false, message: OUTPUT_ATTACH_TEXT.vibeNoModel });
    const b = makeSession();
    b.shared.characterReferences.push(ReferenceItem.fromJSON({ path: 'r.png', info: 1, strength: 0.6, fidelity: 1, referenceType: 'character' } as any));
    const d2 = makeDeps();
    expect(await attachOutputImagesToShared(b.session, 'vibe', ['a.png'], d2.deps)).toEqual({ ok: false, message: OUTPUT_ATTACH_TEXT.vibeReferences });
    const c = makeSession();
    const d3 = makeDeps({ modelVersion: async () => ModelVersion.V4 });
    const out = await attachOutputImagesToShared(c.session, 'reference', ['a.png'], d3.deps);
    expect(out.ok).toBe(false);
    expect(d1.stored.concat(d2.stored, d3.stored)).toEqual([]);
    expect(b.shared.vibes).toHaveLength(0);
  });

  test('붙일 곳이 없음 — 프로젝트 없음, 작업 종류 없음, 칸 없음, 순차 생성 중', async () => {
    const { deps } = makeDeps();
    expect(await attachOutputImagesToShared(undefined, 'reference', ['a.png'], deps)).toEqual({ ok: false, message: OUTPUT_ATTACH_TEXT.noProject });
    const a = makeSession();
    a.session.selectedWorkflow = undefined;
    expect(await attachOutputImagesToShared(a.session, 'reference', ['a.png'], deps)).toEqual({ ok: false, message: OUTPUT_ATTACH_TEXT.noWorkflow });
    const b = makeSession('NoSlots');
    expect(await attachOutputImagesToShared(b.session, 'vibe', ['a.png'], deps)).toEqual({ ok: false, message: OUTPUT_ATTACH_TEXT.noField('vibe') });
    const c = makeSession();
    const busy = makeDeps({ cycling: () => true });
    expect(await attachOutputImagesToShared(c.session, 'reference', ['a.png'], busy.deps)).toEqual({ ok: false, message: OUTPUT_ATTACH_TEXT.cycling });
    expect(busy.stored).toEqual([]);
  });

  test('전부 못 읽으면 실패, 기다리는 사이 프로젝트·작업 종류가 바뀌면 붙이지 않음', async () => {
    const a = makeSession();
    const d1 = makeDeps();
    expect(await attachOutputImagesToShared(a.session, 'reference', ['bad1', 'bad2'], d1.deps)).toEqual({ ok: false, message: OUTPUT_ATTACH_TEXT.readFailed });
    const b = makeSession();
    const d2 = makeDeps({ isCurrent: () => false });
    expect(await attachOutputImagesToShared(b.session, 'reference', ['a.png'], d2.deps)).toEqual({ ok: false, message: OUTPUT_ATTACH_TEXT.changed });
    expect(b.shared.characterReferences).toHaveLength(0);
    const c = makeSession();
    const d3 = makeDeps({
      storeVibe: async () => {
        c.session.selectedWorkflow = { workflowType: 'NoSlots' };
        return 'v.png';
      },
    });
    expect(await attachOutputImagesToShared(c.session, 'vibe', ['a.png'], d3.deps)).toEqual({ ok: false, message: OUTPUT_ATTACH_TEXT.changed });
    expect(c.shared.vibes).toHaveLength(0);
    expect(labels(d3.service, c.session)).toEqual([]);
  });
});
