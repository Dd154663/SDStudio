import * as React from 'react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { observer } from 'mobx-react-lite';
import { DelegateButton } from './AgentDelegateFlow';
import type { FieldTarget } from '../models/agentDelegate/fieldJob';
import {
  FaArrowLeft,
  FaCheck,
  FaChevronDown,
  FaChevronRight,
  FaChevronUp,
  FaToggleOff,
  FaToggleOn,
  FaTrash,
  FaUserAlt,
} from 'react-icons/fa';
import Tooltip from './Tooltip';
import { CharacterPreset, ReferenceItem, VibeItem } from '../models/types';
import { appState } from '../models/AppService';
import { FileUploadBase64 } from './UtilComponents';
import { attachedNameOfFile } from '../models/attachedImageName';
import PromptEditTextArea from './PromptEditTextArea';
import { useGlobalModelVersion } from './useGlobalModelVersion';
import {
  REFERENCE_EDITOR_TEXT,
  referenceEditorSpec,
  showCostumeUnsupported,
} from '../models/referenceEditorSpec';
import { referenceDefaultsFor } from '../models/referenceDefaults';
import { VIBE_NEW_DEFAULTS } from '../models/vibeEditorSpec';
import { ReferenceTypeControl } from './ReferenceTypeControl';
import { EditableSliderValue } from './VibeEditor';
import { ReferenceStrengthSlider } from './ReferenceStrengthSlider';
import { PresetImageBackend, VibeImage } from './CharacterPresetCards';
import { useBackLayer } from '../models/BackStackService';
import { useGuardedClose } from './backdropClose';
import { OverlayFooterBar, DIALOG_PRIMARY_BTN, DIALOG_SECONDARY_BTN } from './ModalOverlay';

// CharacterPresetEditor.tsx 에서 분리된 프리셋 편집 폼.
// ─── 편집 폼 ─────────────────────────────────────────────────
interface CharacterPresetInnerEditorProps {
  delegateDraft?: 'local' | 'global';
  preset: CharacterPreset;
  onSave: (preset: CharacterPreset) => void;
  onCancel: () => void;
  isNew: boolean;
  imageBackend: PresetImageBackend;
  /**
   * 미저장 판정을 바깥 창(캐릭터 프리셋 관리 ModalOverlay 의 dirty)에 알려 주는 자리(2026-10-03 E2-4).
   * 편집 중에는 「처음 값과 다른가」 함수를, 편집이 끝나면(언마운트) null 을 넣는다.
   * 이 prop 을 준 곳(캐릭터 프리셋 관리)만 미저장 가드·「목록으로」 닫기 층이 켜진다 — 일괄 생성·템플릿 관리의
   * 인라인 편집은 예전 그대로.
   */
  dirtyRef?: React.MutableRefObject<(() => boolean) | null>;
  /**
   * 배치(2026-11-15 C-3). 'inline'(기본) = 종전 한 열 폼(템플릿 관리·일괄 생성·모바일 — DOM 그대로).
   * 'frame' = 캐릭터 프리셋 관리(PC) 전용 — 창 본문(bodyPadding 'none')을 채우는 h-full 배치:
   * 돌아가기 줄 → 두 열(열마다 스크롤) → 표시 전용 바닥줄 [프리셋 저장/추가][취소].
   */
  layout?: 'inline' | 'frame';
}

export const CharacterPresetInnerEditor = observer(({
  preset,
  onSave,
  onCancel,
  isNew,
  imageBackend,
  dirtyRef,
  delegateDraft,
  layout = 'inline',
}: CharacterPresetInnerEditorProps) => {
  // 레퍼런스 편집 규칙(상한·Fidelity·의상) — 전역 생성 모델 기준(세 편집기 공용 referenceEditorSpec).
  const globalModelVersion = useGlobalModelVersion();
  const refSpec = referenceEditorSpec(globalModelVersion);
  const [name, setName] = useState(preset.name);
  const [characterPrompt, setCharacterPrompt] = useState(preset.characterPrompt);
  const [characterUC, setCharacterUC] = useState(preset.characterUC);
  const [backgroundPrompt] = useState(preset.backgroundPrompt);
  const [vibes, setVibes] = useState<VibeItem[]>([...preset.vibes]);
  const [characterReferences, setCharacterReferences] = useState<ReferenceItem[]>([...preset.characterReferences]);
  const [isDraggingVibe, setIsDraggingVibe] = useState(false);
  const [isDraggingRef, setIsDraggingRef] = useState(false);
  const [representativeImage, setRepresentativeImage] = useState(preset.representativeImage || '');
  // 파일명 옵션
  const [filenamePrefix, setFilenamePrefix] = useState(preset.filenamePrefix || '');
  const [filenameSuffix, setFilenameSuffix] = useState(preset.filenameSuffix || '');
  const [showFilenameOptions, setShowFilenameOptions] = useState(
    !!(preset.filenamePrefix || preset.filenameSuffix)
  );
  // 대표 이미지 선택 모드
  const [showRepImagePicker, setShowRepImagePicker] = useState(false);

  // 편집 창이 닫히거나 다른 프리셋으로 바뀐 뒤 늦게 도착하는 결과는 반영하지 않는다.
  const live = useRef<{ preset: CharacterPreset; name: string; prompt: string; uc: string } | null>(null);
  React.useLayoutEffect(() => {
    live.current = { preset, name, prompt: characterPrompt, uc: characterUC };
    return () => { live.current = null; };
  }, [preset, name, characterPrompt, characterUC]);

  const draftTarget = (): FieldTarget | undefined => {
    const session = appState.curSession;
    const before = live.current;
    if (!delegateDraft || !session || !before || before.preset !== preset) return;
    let after: typeof before | undefined;
    const same = (expected: typeof before) => appState.curSession === session && live.current?.preset === preset &&
      live.current.name === expected.name && live.current.prompt === expected.prompt && live.current.uc === expected.uc;
    const fill = (value: typeof before) => {
      live.current = value;
      setCharacterPrompt(value.prompt);
      setCharacterUC(value.uc);
    };
    return {
      kind: 'fields', input: 'draft', session, name: (before.name || '새 캐릭터 프리셋') + ' · 초안',
      guide: delegateDraft === 'global'
        ? '현재 초안만 바뀝니다. 저장을 누르면 글로벌 프리셋에 반영됩니다.'
        : '현재 초안만 바뀝니다. 저장을 누르면 로컬 프리셋에 반영됩니다.',
      fields: [
        { key: 'prompt', label: '캐릭터 프롬프트', before: before.prompt },
        { key: 'uc', label: '네거티브', before: before.uc, negative: true },
      ],
      current: () => same(before),
      refresh: draftTarget,
      request: values => ({ name: 'draft_prompt_edit', args: values }),
      draft: {
        apply(values) {
          after = { ...before, prompt: values.prompt ?? before.prompt, uc: values.uc ?? before.uc };
          fill(after);
        },
        undo() {
          if (!after || !same(after)) return false;
          fill(before);
          return true;
        },
      },
    };
  };

  // ── 미저장 가드(2026-10-03 E2-3·E2-4) ──
  // 저장 대상 필드의 처음 값과 비교한다(바이브·레퍼런스는 toJSON 으로 비교).
  const formSnapshot = () =>
    JSON.stringify({
      name,
      characterPrompt,
      characterUC,
      vibes,
      characterReferences,
      representativeImage,
      filenamePrefix,
      filenameSuffix,
    });
  const initialSnapshot = useRef<string | null>(null);
  if (initialSnapshot.current === null) initialSnapshot.current = formSnapshot();
  const isDirty = () => formSnapshot() !== initialSnapshot.current;
  if (dirtyRef) dirtyRef.current = isDirty;
  useEffect(
    () => () => {
      if (dirtyRef) dirtyRef.current = null;
    },
    [dirtyRef],
  );
  // 안쪽 편집의 Esc·뒤로 가기·「돌아가기」·[취소] = 목록으로(편집 폼 자체가 한 겹 — 관리 창 전체를 닫지 않는다).
  // 변경이 있으면 「버리고 닫을까요?」 확인 뒤 목록으로. 이름 칸 등 data-esc-cancel 입력칸의 Esc 는 그 칸이 처리한다.
  const guarded = !!dirtyRef;
  const requestBackToList = useGuardedClose(guarded ? isDirty : undefined, onCancel);
  useBackLayer(guarded, requestBackToList);

  // 바이브 이미지 추가
  const handleVibeChange = async (vibe: string, fileName?: string) => {
    if (!vibe) return;
    const srcName = attachedNameOfFile(fileName);
    const path = await imageBackend.storeVibe(vibe);
    const newVibe = VibeItem.fromJSON({ path: path, ...VIBE_NEW_DEFAULTS, ...(srcName ? { srcName } : {}) });
    setVibes((prev) => [...prev, newVibe]);
  };

  // 캐릭터 레퍼런스 이미지 추가
  const handleReferenceChange = async (reference: string, fileName?: string) => {
    if (!reference) return;
    const srcName = attachedNameOfFile(fileName);
    // 사용자가 원본을 직접 넣는 경로 — 원본 크기를 항목에 적는다.
    const stored = await imageBackend.storeReference(reference);
    const defaults = referenceDefaultsFor(globalModelVersion);
    const newRef = ReferenceItem.fromJSON({
      path: stored.path,
      info: 1.0,
      strength: defaults.strength,
      fidelity: defaults.fidelity,
      referenceType: defaults.referenceType,
      ...(stored.srcWidth && stored.srcHeight
        ? { srcWidth: stored.srcWidth, srcHeight: stored.srcHeight }
        : {}),
      ...(srcName ? { srcName } : {}),
    }) as ReferenceItem;
    setCharacterReferences((prev) => [...prev, newRef]);
  };

  // 드래그 핸들러 (바이브)
  const handleVibeDragEnter = (e: React.DragEvent) => { e.preventDefault(); e.stopPropagation(); setIsDraggingVibe(true); };
  const handleVibeDragLeave = (e: React.DragEvent) => { e.preventDefault(); e.stopPropagation(); setIsDraggingVibe(false); };
  const handleVibeDragOver = (e: React.DragEvent) => { e.preventDefault(); e.stopPropagation(); setIsDraggingVibe(true); };
  const handleVibeDrop = async (e: React.DragEvent) => {
    e.preventDefault(); e.stopPropagation(); setIsDraggingVibe(false);
    const files = e.dataTransfer.files;
    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      if (file.type.startsWith('image/')) {
        const reader = new FileReader();
        reader.onload = async (event) => {
          const base64 = (event.target?.result as string)?.split(',')[1];
          if (base64) await handleVibeChange(base64, file.name);
        };
        reader.readAsDataURL(file);
      }
    }
  };

  // 드래그 핸들러 (레퍼런스)
  const handleRefDragEnter = (e: React.DragEvent) => { e.preventDefault(); e.stopPropagation(); setIsDraggingRef(true); };
  const handleRefDragLeave = (e: React.DragEvent) => { e.preventDefault(); e.stopPropagation(); setIsDraggingRef(false); };
  const handleRefDragOver = (e: React.DragEvent) => { e.preventDefault(); e.stopPropagation(); setIsDraggingRef(true); };
  const handleRefDrop = async (e: React.DragEvent) => {
    e.preventDefault(); e.stopPropagation(); setIsDraggingRef(false);
    const files = e.dataTransfer.files;
    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      if (file.type.startsWith('image/')) {
        const reader = new FileReader();
        reader.onload = async (event) => {
          const base64 = (event.target?.result as string)?.split(',')[1];
          if (base64) await handleReferenceChange(base64, file.name);
        };
        reader.readAsDataURL(file);
      }
    }
  };

  // 대표 이미지 업로드
  const handleRepImageUpload = async (base64: string) => {
    if (!base64) return;
    const path = await imageBackend.storeVibe(base64);
    setRepresentativeImage(path);
  };

  // 바이브 슬라이더 업데이트
  const updateVibeField = (index: number, field: 'info' | 'strength', value: number) => {
    setVibes((prev) => {
      const updated = [...prev];
      const vibe = VibeItem.fromJSON(updated[index].toJSON());
      vibe[field] = value;
      updated[index] = vibe;
      return updated;
    });
  };

  // 레퍼런스 슬라이더 업데이트
  const updateRefField = (index: number, field: string, value: any) => {
    setCharacterReferences((prev) => {
      const updated = [...prev];
      const ref = ReferenceItem.fromJSON(updated[index].toJSON());
      (ref as any)[field] = value;
      // 종류를 바꾸면 「같은 의상 선호」 명시 값을 지워 그 종류의 기본으로
      if (field === 'referenceType') ref.preferSameOutfit = undefined;
      updated[index] = ref;
      return updated;
    });
  };

  // 저장 핸들러
  const handleSave = () => {
    if (!name.trim()) {
      appState.pushMessage('프리셋 이름을 입력해주세요');
      return;
    }
    const newPreset = new CharacterPreset();
    newPreset.name = name;
    newPreset.characterPrompt = characterPrompt;
    newPreset.characterUC = characterUC;
    newPreset.backgroundPrompt = backgroundPrompt;
    newPreset.vibes = vibes;
    newPreset.characterReferences = characterReferences;
    newPreset.filenamePrefix = filenamePrefix;
    newPreset.filenameSuffix = filenameSuffix;
    newPreset.representativeImage = representativeImage;
    onSave(newPreset);
  };

  // 파일명 미리보기
  const getFilenamePreview = () => {
    const parts: string[] = [];
    if (filenamePrefix) parts.push(filenamePrefix);
    parts.push('씬이름');
    if (filenameSuffix) parts.push(filenameSuffix);
    return parts.join('_') + '.png';
  };

  // 바이브/레퍼런스에서 대표 이미지 선택 가능한 이미지 목록
  const selectableImages = useMemo(() => {
    const images: { path: string; type: 'vibe' | 'reference' }[] = [];
    vibes.forEach((v) => images.push({ path: v.path, type: 'vibe' }));
    characterReferences.forEach((r) => images.push({ path: r.path, type: 'reference' }));
    return images;
  }, [vibes, characterReferences]);

  // ── 화면 조각(2026-11-15 C-3) — inline 은 종전 순서 그대로, frame 은 캐릭터 프리셋 관리(PC) 전용 두 열 배치 ──
  // 상단 바 — 돌아가기만
  const backButton = (
        <button
          className="flex items-center gap-1.5 text-sm text-muted hover:text-gray-800 dark:hover:text-gray-200 transition-colors"
          onClick={requestBackToList}
        >
          <FaArrowLeft size={12} />
          돌아가기
        </button>
  );
  const backBar = (
      <div className="flex items-center mb-4">
        {backButton}
      </div>
  );

  // 프리셋 이름
  const nameSection = (
      <div className="mb-4">
        <label className="text-sm font-medium text-gray-700 dark:text-gray-300 mb-1 block">프리셋 이름 *</label>
        <input
          className="w-full px-3 py-2 rounded-lg border line-color bg-[var(--c-input-bg)] text-default text-sm focus:outline-none focus:ring-2 focus:ring-[color:var(--c-focus-ring)]"
          type="text"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="캐릭터 프리셋 이름"
        />
      </div>
  );

  // 대표 이미지
  const repImageSection = (
      <div className="mb-4 p-3 border line-color rounded-lg">
        <div className="text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">대표 이미지</div>
        <div className="flex items-start gap-3">
          {representativeImage ? (
            <VibeImage
              path={imageBackend.vibePath(representativeImage)}
              className="w-20 h-20 object-cover rounded-lg flex-none"
            />
          ) : (
            <div className="w-20 h-20 flex items-center justify-center bg-[var(--c-surface)] rounded-lg flex-none border border-dashed line-color">
              <FaUserAlt className="text-faint" />
            </div>
          )}
          <div className="flex flex-col gap-1.5">
            <FileUploadBase64
              notext
              disabled={false}
              onFileSelect={handleRepImageUpload}
            />
            {selectableImages.length > 0 && (
              <button
                className="text-xs text-sky-500 hover:text-sky-600 dark:text-sky-400 dark:hover:text-sky-300 text-left inline-flex items-center gap-1"
                aria-expanded={showRepImagePicker}
                onClick={() => setShowRepImagePicker(!showRepImagePicker)}
              >
                {/* 기호 ▲/▼ → 셰브론 아이콘(2026-11-20 그룹 1-c), 문구 그대로 */}
                {showRepImagePicker ? '선택 닫기' : '바이브/레퍼런스에서 선택'}
                {showRepImagePicker ? (
                  <FaChevronUp size={9} className="flex-none" aria-hidden="true" />
                ) : (
                  <FaChevronDown size={9} className="flex-none" aria-hidden="true" />
                )}
              </button>
            )}
            {representativeImage && (
              <button
                className="text-xs text-red-500 hover:text-red-600 text-left"
                onClick={() => setRepresentativeImage('')}
              >
                삭제
              </button>
            )}
          </div>
        </div>
        {/* 바이브/레퍼런스 이미지 선택기 */}
        {showRepImagePicker && selectableImages.length > 0 && (
          <div className="mt-2 flex flex-wrap gap-2 p-2 bg-[var(--c-surface)] rounded-lg">
            {selectableImages.map((item, i) => (
              <div
                key={item.path + i}
                className={`relative cursor-pointer rounded-lg overflow-hidden border-2 transition-colors ${
                  representativeImage === item.path
                    ? 'border-sky-500'
                    : 'border-transparent hover:border-gray-400'
                }`}
                onClick={() => { setRepresentativeImage(item.path); setShowRepImagePicker(false); }}
              >
                <VibeImage
                  path={
                    item.type === 'vibe'
                      ? imageBackend.vibePath(item.path)
                      : imageBackend.referencePath(item.path)
                  }
                  className="w-14 h-14 object-cover"
                />
                {representativeImage === item.path && (
                  <div className="absolute inset-0 bg-sky-500/30 flex items-center justify-center">
                    <FaCheck className="text-white drop-shadow" />
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
  );

  // 캐릭터 프롬프트
  const promptSection = (
      <div className="mb-4">
        <div className="text-sm font-medium text-default mb-1">캐릭터 프롬프트</div>
        {/* 프롬프트 칸 높이 규칙(2026-11-15 사용자 실기 피드백 2건): flex 열 min-h-20·max-h-40 + 편집기 flex-1 min-h-0 —
            비어 있어도 3줄(80px, 조각 칸 h-20 기준)로 클릭이 쉽고, 길어도 약 6줄(160px)까지만 자란 뒤 칸 안에서
            스크롤해 창 열의 스크롤이 밀리지 않는다(SPEC 높이 규칙 우선순위 (3) 입력칸 고정 높이 허용). */}
        <div className="flex flex-col min-h-20 max-h-40" data-preset-prompt-box="prompt">
          <PromptEditTextArea
            className="flex-1 min-h-0"
            value={characterPrompt}
            delegate={delegateDraft && <DelegateButton field="prompt" make={draftTarget} />}
            onChange={setCharacterPrompt}
            disabled={false}
          />
        </div>
      </div>
  );

  // 캐릭터 네거티브 프롬프트
  const ucSection = (
      <div className="mb-4">
        <div className="text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">캐릭터 네거티브 프롬프트</div>
        <div className="flex flex-col min-h-20 max-h-40" data-preset-prompt-box="uc">
          <PromptEditTextArea
            className="flex-1 min-h-0"
            value={characterUC}
            delegate={delegateDraft && <DelegateButton field="uc" make={draftTarget} />}
            onChange={setCharacterUC}
            disabled={false}
          />
        </div>
      </div>
  );

  // 배경 프롬프트 - 레거시 (읽기 전용)
  const legacyBgSection = (
    <>
      {backgroundPrompt && (
        <div className="mb-4 p-3 border rounded-lg border-amber-300 dark:border-amber-600 bg-amber-50 dark:bg-amber-900/20">
          <div className="text-sm font-medium text-amber-600 dark:text-amber-400 mb-1">
            Legacy: 배경 프롬프트
          </div>
          <div className="text-sm text-muted bg-[var(--c-surface)] p-2 rounded font-mono whitespace-pre-wrap break-all">
            {backgroundPrompt}
          </div>
          <div className="text-xs text-amber-600 dark:text-amber-400 mt-1">
            이 필드는 더 이상 편집할 수 없습니다. 이지모드 적용 시에만 기존 값이 사용됩니다.
          </div>
        </div>
      )}
    </>
  );

  // 바이브 트랜스퍼
  const vibeSection = (
      <div
        className={`mb-4 p-3 border rounded-lg transition-colors ${isDraggingVibe ? 'ring-2 ring-sky-500 bg-sky-50 dark:bg-sky-900/20 border-sky-400' : 'line-color'}`}
        onDragEnter={handleVibeDragEnter}
        onDragLeave={handleVibeDragLeave}
        onDragOver={handleVibeDragOver}
        onDrop={handleVibeDrop}
      >
        <div className="mb-2">
          <div className="text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">바이브 트랜스퍼</div>
          <FileUploadBase64
            notext
            disabled={false}
            onFileSelect={handleVibeChange}
          />
        </div>
        {vibes.length === 0 && (
          <div className="text-center py-4 text-sm text-faint">
            드래그하거나 클릭하여 이미지 추가
          </div>
        )}
        {vibes.map((vibe, index) => (
          <div key={vibe.path + index} className="border line-color mt-2 p-2 flex md:flex-row flex-col gap-2 items-start rounded-lg">
            <VibeImage
              path={imageBackend.vibePath(vibe.path)}
              className="flex-none w-28 h-28 object-cover rounded"
            />
            <div className="flex flex-col gap-2 w-full min-w-0">
              <div className="flex w-full items-center md:flex-row flex-col">
                <div className="whitespace-nowrap flex-none mr-auto md:mr-2 gray-label">정보 추출률 (IS):</div>
                <div className="flex flex-1 md:w-auto w-full gap-1">
                  <input className="flex-1 min-w-0" type="range" step="0.01" min="0" max="1"
                    value={vibe.info}
                    onChange={(e) => updateVibeField(index, 'info', parseFloat(e.target.value))}
                  />
                  <EditableSliderValue value={vibe.info} min={0} max={1} onChange={(v) => updateVibeField(index, 'info', v)} />
                </div>
              </div>
              <div className="flex w-full items-center md:flex-row flex-col">
                <div className="whitespace-nowrap flex-none mr-auto md:mr-2 gray-label">레퍼런스 강도 (RS):</div>
                <div className="flex flex-1 md:w-auto w-full gap-1">
                  <input className="flex-1 min-w-0" type="range" step="0.01" min="0" max="1"
                    value={vibe.strength}
                    onChange={(e) => updateVibeField(index, 'strength', parseFloat(e.target.value))}
                  />
                  <EditableSliderValue value={vibe.strength} min={0} max={1} onChange={(v) => updateVibeField(index, 'strength', v)} />
                </div>
              </div>
              <div className="flex justify-end mt-auto">
                <Tooltip content="바이브 삭제">
                  <button
                    className="round-button icon-only h-8 back-red"
                    onClick={() => {
                      if (representativeImage === vibe.path) setRepresentativeImage('');
                      setVibes(vibes.filter((_, i) => i !== index));
                    }}
                  >
                    <FaTrash />
                  </button>
                </Tooltip>
              </div>
            </div>
          </div>
        ))}
      </div>
  );

  // 캐릭터 레퍼런스
  const refSection = (
      <div
        className={`mb-4 p-3 border rounded-lg transition-colors ${isDraggingRef ? 'ring-2 ring-sky-500 bg-sky-50 dark:bg-sky-900/20 border-sky-400' : 'line-color'}`}
        onDragEnter={handleRefDragEnter}
        onDragLeave={handleRefDragLeave}
        onDragOver={handleRefDragOver}
        onDrop={handleRefDrop}
      >
        <div className="mb-2">
          <div className="text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">캐릭터 레퍼런스</div>
          <FileUploadBase64
            notext
            disabled={false}
            onFileSelect={handleReferenceChange}
          />
        </div>
        {characterReferences.length === 0 && (
          <div className="text-center py-4 text-sm text-faint">
            드래그하거나 클릭하여 이미지 추가
          </div>
        )}
        {characterReferences.map((ref, index) => (
          <div
            key={ref.path + index}
            className={`mt-2 p-2 flex md:flex-row flex-col gap-2 items-start rounded-lg ${
              ref.enabled !== false
                ? 'border border-sky-500 bg-[var(--c-surface-2)]'
                : 'border line-color opacity-60'
            }`}
          >
            <VibeImage
              path={imageBackend.referencePath(ref.path)}
              className="flex-none w-28 h-28 object-cover rounded"
            />
            <div className="flex flex-col gap-2 w-full min-w-0">
              {/* 활성화 토글 + 삭제 */}
              <div className="flex items-center justify-between">
                <button
                  className={`text-sm px-3 py-1 rounded flex items-center gap-1 transition-colors ${
                    ref.enabled !== false
                      ? 'bg-sky-600 text-white dark:bg-sky-500'
                      : 'bg-gray-200 dark:bg-slate-600 text-muted'
                  }`}
                  onClick={() => updateRefField(index, 'enabled', ref.enabled === false)}
                >
                  {ref.enabled !== false ? <FaToggleOn size={13} /> : <FaToggleOff size={13} />}
                  {ref.enabled !== false ? '활성화됨' : '비활성화됨'}
                </button>
                <Tooltip content="레퍼런스 삭제">
                  <button
                    className="round-button icon-only h-8 back-red"
                    onClick={() => {
                      if (representativeImage === ref.path) setRepresentativeImage('');
                      setCharacterReferences(characterReferences.filter((_, i) => i !== index));
                    }}
                  >
                    <FaTrash />
                  </button>
                </Tooltip>
              </div>
              {/* Strength */}
              <div className="flex w-full items-center md:flex-row flex-col">
                <div className="whitespace-nowrap flex-none mr-auto md:mr-2 gray-label">Strength:</div>
                <div className="flex flex-1 md:w-auto w-full gap-1">
                  <ReferenceStrengthSlider
                    value={ref.strength}
                    max={refSpec.strengthMax}
                    onChange={(v) => updateRefField(index, 'strength', v)}
                  />
                  <EditableSliderValue value={ref.strength} min={0} max={refSpec.strengthMax} onChange={(v) => updateRefField(index, 'strength', v)} />
                </div>
              </div>
              {/* Fidelity — 모델이 받지 않으면 숨김(저장값은 그대로) */}
              {refSpec.showFidelity && (
              <div className="flex w-full items-center md:flex-row flex-col">
                <div className="whitespace-nowrap flex-none mr-auto md:mr-2 gray-label">Fidelity:</div>
                <div className="flex flex-1 md:w-auto w-full gap-1">
                  <input className="flex-1 min-w-0" type="range" step="0.01" min="0" max="2"
                    value={ref.fidelity}
                    onChange={(e) => updateRefField(index, 'fidelity', parseFloat(e.target.value))}
                  />
                  <EditableSliderValue value={ref.fidelity} min={0} max={2} onChange={(v) => updateRefField(index, 'fidelity', v)} />
                </div>
              </div>
              )}
              {/* 레퍼런스 타입 */}
              <ReferenceTypeControl
                type={ref.referenceType}
                preferSameOutfit={ref.preferSameOutfit}
                spec={refSpec}
                onTypeChange={(t) => updateRefField(index, 'referenceType', t)}
                onSameOutfitChange={(checked) => updateRefField(index, 'preferSameOutfit', checked)}
              />
              {showCostumeUnsupported(refSpec, ref.referenceType) && (
                <div className="text-xs text-muted">{REFERENCE_EDITOR_TEXT.costumeUnsupported}</div>
              )}
            </div>
          </div>
        ))}
      </div>
  );

  // 파일명 옵션 (옵셔널 섹션)
  const filenameSection = (
      <div className="mb-4 p-3 border line-color rounded-lg">
        {/* 접기 머리 = button + aria-expanded, 표시는 SceneEditor FoldHead 와 같은 셰브론(2026-11-20 그룹 1-c, 종전 div·▼/▶ 글자) */}
        <button
          type="button"
          className="w-full flex items-center justify-between cursor-pointer text-left"
          aria-expanded={showFilenameOptions}
          onClick={() => setShowFilenameOptions(!showFilenameOptions)}
        >
          <span className="text-sm font-medium text-gray-700 dark:text-gray-300">파일명 옵션 (선택사항)</span>
          <span className="text-muted" aria-hidden="true">
            <FaChevronRight size={10} className={'block transition-transform' + (showFilenameOptions ? ' rotate-90' : '')} />
          </span>
        </button>
        {showFilenameOptions && (
          <div className="mt-3 space-y-3">
            <div>
              <label className="text-sm text-muted mb-1 block">파일명 접두사:</label>
              <input
                type="text"
                className="w-full px-3 py-1.5 rounded border line-color bg-[var(--c-input-bg)] text-default text-sm focus:outline-none focus:ring-2 focus:ring-[color:var(--c-focus-ring)]"
                value={filenamePrefix}
                onChange={(e) => setFilenamePrefix(e.target.value)}
                placeholder="예: 캐릭터이름"
              />
            </div>
            <div>
              <label className="text-sm text-muted mb-1 block">파일명 접미사:</label>
              <input
                type="text"
                className="w-full px-3 py-1.5 rounded border line-color bg-[var(--c-input-bg)] text-default text-sm focus:outline-none focus:ring-2 focus:ring-[color:var(--c-focus-ring)]"
                value={filenameSuffix}
                onChange={(e) => setFilenameSuffix(e.target.value)}
                placeholder="예: 표정"
              />
            </div>
            <div className="text-xs text-muted bg-[var(--c-surface)] p-2 rounded">
              <div className="font-medium mb-1">파일명 미리보기:</div>
              <code className="text-sky-600 dark:text-sky-400">
                {getFilenamePreview()}
              </code>
            </div>
          </div>
        )}
      </div>
  );

  // 하단 저장 버튼
  const saveBar = (
      <div className="flex gap-2 pt-2 border-t line-color">
        <button
          className={DIALOG_PRIMARY_BTN + ' flex-1'}
          onClick={handleSave}
        >
          <FaCheck className="inline mr-1.5" size={11} />
          {isNew ? '프리셋 추가' : '프리셋 저장'}
        </button>
        <button
          className={DIALOG_SECONDARY_BTN + ' flex-1'}
          onClick={requestBackToList}
        >
          취소
        </button>
      </div>
  );

  if (layout === 'inline') {
    return (
      <div className="flex flex-col text-default">
        {backBar}
        {nameSection}
        {repImageSection}
        {promptSection}
        {ucSection}
        {legacyBgSection}
        {vibeSection}
        {refSection}
        {filenameSection}
        {saveBar}
      </div>
    );
  }

  // frame(2026-11-15 C-3): 창 본문을 채우는 h-full 세로 배치 = [돌아가기 줄(고정)] → [두 열, 열마다 스크롤 하나:
  // 왼쪽 이름·대표 이미지·프롬프트·네거티브(·레거시 배경), 오른쪽 바이브·레퍼런스·파일명 옵션] → [바닥줄(고정) 저장·취소].
  // 바닥줄은 래퍼 바닥줄과 같은 모양의 표시 전용 OverlayFooterBar(상태는 이 편집기 안에 그대로).
  return (
    <div className="h-full min-h-0 flex flex-col text-default" data-preset-editor-layout="frame">
      <div className="flex-none flex items-center px-5 py-3 border-b line-color">
        {backButton}
      </div>
      <div className="flex-1 min-h-0 flex gap-5 px-5" data-preset-editor-columns="">
        <div className="flex-1 min-w-0 min-h-0 overflow-y-auto py-4" data-preset-editor-col="left">
          {nameSection}
          {repImageSection}
          {promptSection}
          {ucSection}
          {legacyBgSection}
        </div>
        <div className="flex-1 min-w-0 min-h-0 overflow-y-auto py-4" data-preset-editor-col="right">
          {vibeSection}
          {refSection}
          {filenameSection}
        </div>
      </div>
      <OverlayFooterBar>
        <button
          className={DIALOG_PRIMARY_BTN}
          onClick={handleSave}
          data-preset-editor-save=""
        >
          {isNew ? '프리셋 추가' : '프리셋 저장'}
        </button>
        <button
          className={DIALOG_SECONDARY_BTN}
          onClick={requestBackToList}
        >
          취소
        </button>
      </OverlayFooterBar>
    </div>
  );
});
