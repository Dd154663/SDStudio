// 「편집 창에 열린 씬」 등록소(AI 에이전트 A3 파트 2) — 등록·해제·중복·이름 변경, 그리고 편집기 컴포넌트가 등록 효과를 갖는지(소스 고정).
// 빠른 프롬프트 편집(SceneQuickPromptModal)은 실제 렌더로 quickPromptSlots.test.tsx 에서 확인한다.
import * as fs from 'fs';
import * as path from 'path';
import { editingScenesNow, registerEditingScene, resetEditingScenesForTest } from '../sceneEditingRegistry';

afterEach(() => resetEditingScenesForTest());

describe('등록소', () => {
  test('등록하면 보이고 해제하면 빠진다, 해제 함수는 여러 번 불러도 한 번만', () => {
    const a = { type: 'scene', name: 'A' };
    const off = registerEditingScene(a);
    expect(editingScenesNow()).toEqual([{ type: 'scene', name: 'A' }]);
    off();
    off();
    expect(editingScenesNow()).toEqual([]);
  });

  test('같은 씬을 두 편집기가 잡으면 둘 다 해제돼야 빠진다(개수 세기)', () => {
    const a = { type: 'inpaint', name: 'M' };
    const off1 = registerEditingScene(a);
    const off2 = registerEditingScene(a);
    expect(editingScenesNow()).toEqual([{ type: 'inpaint', name: 'M' }]);
    off1();
    off1();
    expect(editingScenesNow()).toEqual([{ type: 'inpaint', name: 'M' }]);
    off2();
    expect(editingScenesNow()).toEqual([]);
  });

  test('이름이 아니라 객체를 잡는다 — 열린 채 이름이 바뀌면 조회는 새 이름', () => {
    const a = { type: 'scene', name: 'A' };
    registerEditingScene(a);
    a.name = 'A2';
    expect(editingScenesNow()).toEqual([{ type: 'scene', name: 'A2' }]);
  });

  test('여러 씬·같은 이름 다른 종류는 따로, 모르는 종류·빈 값은 무시', () => {
    registerEditingScene({ type: 'scene', name: 'A' });
    registerEditingScene({ type: 'inpaint', name: 'A' });
    registerEditingScene({ type: 'other', name: 'X' });
    const off = registerEditingScene(undefined);
    off();
    expect(editingScenesNow()).toEqual([
      { type: 'scene', name: 'A' },
      { type: 'inpaint', name: 'A' },
    ]);
  });
});

describe('편집기 컴포넌트가 마운트 때 등록하고 언마운트 때 해제(useEffect 의 정리 함수 = 해제 함수)', () => {
  const comp = (file: string) => fs.readFileSync(path.join(__dirname, '..', '..', 'componenets', file), 'utf-8');
  const slice = (src: string, from: string, to: string) => {
    const start = src.indexOf(from);
    expect(start).toBeGreaterThanOrEqual(0);
    const end = src.indexOf(to, start + from.length);
    return src.slice(start, end < 0 ? undefined : end);
  };
  const IMPORT = "import { registerEditingScene } from '../models/sceneEditingRegistry';";

  test('생성 씬 편집 창(SceneEditor — 단순·클래식 공용)', () => {
    const src = comp('SceneEditor.tsx');
    expect(src).toContain(IMPORT);
    const body = slice(src, 'const SceneEditor = observer(', 'export default SceneEditor;');
    expect(body).toContain('useEffect(() => registerEditingScene(scene), [scene]);');
    // 다른 하위 컴포넌트(SlotEditor·BigPromptEditor 등 — 사전 세팅에서도 쓰임)에는 넣지 않는다
    expect(src.split('registerEditingScene(').length - 1).toBe(1);
  });

  test('변형 씬 편집 창(InPaintEditor)', () => {
    const src = comp('InPaintEditor.tsx');
    expect(src).toContain(IMPORT);
    expect(src).toContain('useEffect(() => registerEditingScene(editingScene), [editingScene]);');
  });

  test('빠른 프롬프트 편집(SceneQuickPromptModal)', () => {
    const src = comp('SceneQuickPromptModal.tsx');
    expect(src).toContain(IMPORT);
    expect(src).toContain('useEffect(() => registerEditingScene(scene), [scene]);');
  });

  test('조합 퀵 토글(SceneQueueControl 의 CombinationQuickToggle) — 열려 있는 동안만', () => {
    const src = comp('SceneQueueControl.tsx');
    expect(src).toContain(IMPORT);
    const body = slice(src, 'const CombinationQuickToggle = observer(', '\n);\n');
    expect(body).toContain('useEffect(() => (open ? registerEditingScene(scene) : undefined), [open, scene]);');
  });
});
