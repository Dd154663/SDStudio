import { observer } from 'mobx-react-lite';
import { useEffect, useState } from 'react';
import {
  GenericScene,
  ImportableMetadata,
  PromptPiece,
  VibeItem,
  ReferenceItem,
} from '../models/types';
import {
  importedModelVersionOf,
  planPromptImport,
  sceneSlotsMatchMiddle,
  skipsFixedSamplingImport,
} from '../models/sdstudioPromptImport';
import {
  samplingFamilyForModel,
  switchSessionSamplingFamily,
} from '../models/modelSamplingProfiles';
import { base64ToDataUri } from './BrushTool';
import { PromptHighlighter } from './SceneEditor';
import { extractPromptDataFromBase64 } from '../models/util';
import { appState } from '../models/AppService';
import {
  backend,
  imageService,
  sessionService,
  workFlowService,
  globalPresetService,
} from '../models';
import {
  GenerationUcPreset,
  ModelVersion,
  Resolution,
  Sampling,
} from '../backends/imageGen';
import { runInAction } from 'mobx';
import { beginMetaApplyRecord } from '../models/imageStateUndo';
import { undoService, UNDO_TEXT } from '../models/undoService';
import { FaTimes } from 'react-icons/fa';
import { v4 } from 'uuid';
import { useBackdropClose } from './backdropClose';

interface ImportOptions {
  prompt: boolean;
  uc: boolean;
  characters: boolean;
  charactersAppend: boolean;
  vibes: boolean;
  vibesAppend: boolean;
  characterReferences: boolean;
  settings: boolean;
  seed: boolean;
  resolution: boolean;
  modelSettings: boolean;
  /** SDStudio 구획 메타가 있을 때 씬(중간) 구획으로 현재 씬 조합을 교체할지(기본: 현재 사전설정 대상만). */
  sceneMiddle: boolean;
}

interface ExternalImageViewProps {
  image: string;
  onClose: () => void;
  scene?: GenericScene;
}

export const ExternalImageView = observer(
  ({ image, onClose, scene }: ExternalImageViewProps) => {
    const [job, setJob] = useState<ImportableMetadata | undefined>(undefined);
    // 추출이 끝났는데 생성 정보가 없음(메타데이터 없는 이미지, 읽기 실패). 「추출하는 중」에 머물지 않게 따로 둔다.
    const [extractFailed, setExtractFailed] = useState(false);
    // 바깥 클릭은 누름·뗌 모두 배경일 때만 닫기(글자 드래그 선택 중 닫힘 방지, 2026-10-03 U1·X6).
    // Esc·뒤로 가기는 감싼 FloatView 가 닫기 관문으로 처리한다.
    const backdrop = useBackdropClose(onClose);
    const [target, setTarget] = useState<string>('new-normal');
    const [importing, setImporting] = useState(false);
    const [options, setOptions] = useState<ImportOptions>({
      prompt: true,
      uc: true,
      characters: true,
      charactersAppend: false,
      vibes: false,
      vibesAppend: false,
      characterReferences: false,
      settings: true,
      seed: false,
      resolution: false,
      modelSettings: true,
      sceneMiddle: false,
    });

    useEffect(() => {
      let cancelled = false;
      setJob(undefined);
      setExtractFailed(false);
      (async () => {
        if (!image) return;
        let newJob: ImportableMetadata | undefined;
        try {
          newJob = await extractPromptDataFromBase64(image);
        } catch (e) {
          newJob = undefined;
        }
        if (cancelled) return;
        if (!newJob) {
          setExtractFailed(true);
          return;
        }
        newJob.prompt = newJob.prompt ?? '';
        newJob.uc = newJob.uc ?? '';
        newJob.characterPrompts = newJob.characterPrompts ?? [];
        setJob(newJob);
        setOptions((prev) => ({
          ...prev,
          characters: (newJob.characterPrompts?.length ?? 0) > 0,
        }));
      })();
      return () => {
        cancelled = true;
      };
    }, [image]);

    const setOpt = (key: keyof ImportOptions, value: boolean) => {
      setOptions((prev) => ({ ...prev, [key]: value }));
    };

    const hasCharacters = (job?.characterPrompts?.length ?? 0) > 0;
    const hasVibes = (job?.vibes?.length ?? 0) > 0;
    const hasVibeImages = (job?.vibeImageData?.length ?? 0) > 0;
    const hasRefImages = (job?.referenceImageData?.length ?? 0) > 0;
    const hasCharRefs = (job?.characterReferences?.length ?? 0) > 0;
    const hasResolution = !!job?.resolution;
    const exactSource = job?.sdstudioMetadata?.promptSource;
    // 맞출 모델(SDStudio 메타 또는 공식 PNG 의 V5 Medium 해시) — 고정값 모델이면 스텝·샘플러·리스케일은 적용하지 않는다.
    const importedModel = importedModelVersionOf(job);
    const skipFixedSampling = skipsFixedSamplingImport(importedModel);
    const currentWorkflowType = appState.curSession?.selectedWorkflow?.workflowType;
    const isGlobalTarget = target.startsWith('new-global');
    // 새 그림체를 만들 때 프로젝트 공용 값과 씬 설정은 직접 선택한 경우에만 적용한다.
    useEffect(() => {
      const current = target === 'current';
      setOptions((prev) => ({
        ...prev,
        sceneMiddle: current,
        seed: current && job?.seed != null,
        vibes: current && hasVibes,
        characterReferences: false,
        resolution: current && !!job?.resolution && !!scene,
      }));
    }, [target, job, hasVibes, scene]);
    // 구획 분배 계획(단일 출처 sdstudioPromptImport) — 메타가 없거나 생성 프리셋이 아니면 통합 프롬프트 → 상위.
    const targetPresetType =
      target === 'new-easy'
        ? 'SDImageGenEasy'
        : target === 'current'
          ? currentWorkflowType
          : 'SDImageGen';
    const normalScene = scene?.type === 'scene' ? scene : undefined;
    const middleMode: 'scene' | 'omit' | 'fold' = !normalScene
      ? 'fold'
      : options.sceneMiddle && !isGlobalTarget
        ? 'scene'
        : 'omit';
    const promptPlan = job
      ? planPromptImport(job.prompt, exactSource, {
          targetType: targetPresetType,
          placeExtra: !isGlobalTarget,
          middle: middleMode,
        })
      : undefined;
    const splitPrompt = !!promptPlan?.split;

    const applyImport = async () => {
      const session = appState.curSession;
      if (!job || !session || !promptPlan) return;
      if (options.prompt && promptPlan.split) {
        // 프로젝트·씬 단위로 덮어쓰는 것이 있으면(값이 실제로 바뀔 때만) 확인을 받는다.
        const overwrites: string[] = [];
        const curExtra = session.extraPrompt ?? '';
        if (
          promptPlan.extraPrompt !== undefined &&
          promptPlan.extraPrompt !== curExtra
        ) {
          overwrites.push('프로젝트 추가 프롬프트를 생성 당시 값으로 바꿉니다.');
        }
        if (
          promptPlan.middlePrompt !== undefined &&
          normalScene &&
          !sceneSlotsMatchMiddle(normalScene.slots, promptPlan.middlePrompt)
        ) {
          overwrites.push(
            `「${normalScene.name}」 씬의 조합을 생성에 사용된 한 조합으로 교체합니다.`,
          );
        }
        if (overwrites.length > 0) {
          const ok = await appState.confirmAsync(
            '상위·추가·씬·하위 프롬프트를 이미지 생성 당시 구획대로 적용합니다. ' +
              overwrites.join(' '),
            '정확히 적용',
            { danger: true },
          );
          if (!ok || appState.curSession !== session) return;
        }
      }
      setImporting(true);

      try {
        const isGlobal = target.startsWith('new-global');
        const isNew = target.startsWith('new-') && !isGlobal;
        // 통합 글로벌 프리셋은 풍부한 타입(SDImageGen)으로 저장하고, 적용 시 현재 모드로 변환된다.
        let presetType =
          target === 'new-easy' ? 'SDImageGenEasy' : 'SDImageGen';

        let preset: any;
        if (isGlobal) {
          // 글로벌 프리셋 대상 — 메모리상에서만 빌드, 세션엔 넣지 않음
          preset = workFlowService.buildPreset(presetType);
          preset.name = 'external image';
        } else if (isNew) {
          preset = workFlowService.buildPreset(presetType);
          preset.name = 'external image';
        } else if (target === 'current') {
          const wf = session.selectedWorkflow;
          if (!wf) { setImporting(false); return; }
          presetType = wf.workflowType;
          const presets = session.presets.get(presetType);
          preset = presets?.find((p: any) => p.name === wf.presetName);
          if (!preset) { setImporting(false); return; }
        }

        // 되돌리기 기록(U3a) — 프로젝트(세션) 부분만: 추가 프롬프트·그림체·공용 설정·씬 조합·해상도·새 그림체 추가.
        // 환경설정(모델 설정)·글로벌 프리셋 대상은 기록하지 않는다. 대상마다 바꾸기 직전에 이전 값을 보관하고 끝에 1항목.
        const undoRec = beginMetaApplyRecord(session);
        let configWritten = false;
        try {
          const ensureShared = () => {
            let shared = session.presetShareds.get(presetType);
            if (!shared) {
              shared = workFlowService.buildShared(presetType);
              session.presetShareds.set(presetType, shared);
            }
            undoRec.shared(shared);
            return shared;
          };

          // 모델도 맞출 때는 값을 넣기 전에 대상 계열 프로필로 먼저 전환한다 — 넣은 뒤 config 변경으로 편집기가 계열을
          // 바꾸면 방금 넣은 값이 이전 계열 프로필로 들어가 사라진다(2026-11-06). 되돌리기는 전환 뒤 값부터 기록.
          const applyModel =
            target === 'current' && options.modelSettings ? importedModel : undefined;
          const applyFamily = applyModel ? samplingFamilyForModel(applyModel) : undefined;
          if (applyFamily) switchSessionSamplingFamily(session, applyFamily);
          if (target === 'current') undoRec.preset(preset);
          undoRec.scene(normalScene, ['slots']);
          if (options.resolution && job.resolution) undoRec.scene(scene, ['resolution', 'resolutionWidth', 'resolutionHeight']);

          runInAction(() => {
            if (options.prompt) {
              preset.frontPrompt = promptPlan.frontPrompt;
              if (promptPlan.split) {
                preset.backPrompt = promptPlan.backPrompt ?? '';
                if (!isGlobal && promptPlan.extraPrompt !== undefined) {
                  session.extraPrompt = promptPlan.extraPrompt;
                }
                if (
                  promptPlan.middlePrompt !== undefined &&
                  normalScene &&
                  !sceneSlotsMatchMiddle(normalScene.slots, promptPlan.middlePrompt)
                ) {
                  normalScene.slots = promptPlan.middlePrompt.trim()
                    ? [[
                        PromptPiece.fromJSON({
                          id: v4(),
                          prompt: promptPlan.middlePrompt,
                          characterPrompts: [],
                          enabled: true,
                        }),
                      ]]
                    : [];
                }
                if (
                  !isGlobal &&
                  presetType === 'SDImageGenEasy' &&
                  promptPlan.characterPrompt !== undefined
                ) {
                  const shared = ensureShared();
                  shared.characterPrompt = promptPlan.characterPrompt;
                  shared.backgroundPrompt = promptPlan.backgroundPrompt ?? '';
                }
              } else if (isNew || isGlobal) {
                preset.backPrompt = '';
              }
            }
            if (options.uc) {
              preset.uc = job.uc ?? '';
            }
            if (options.characters && hasCharacters) {
              if (options.charactersAppend && !isNew && !isGlobal) {
                preset.characterPrompts = [
                  ...(preset.characterPrompts || []),
                  ...job.characterPrompts.map((cp, i) => ({
                    ...cp,
                    id: `imported_${Date.now()}_${i}`,
                  })),
                ];
              } else {
                preset.characterPrompts = job.characterPrompts ?? [];
              }
            }
            if (options.settings) {
              if (!skipFixedSampling) {
                preset.sampling = job.sampling ?? Sampling.KEulerAncestral;
                preset.steps = job.steps ?? 28;
                preset.cfgRescale = job.cfgRescale ?? 0;
              }
              preset.noiseSchedule = job.noiseSchedule ?? 'karras';
              preset.promptGuidance = job.promptGuidance ?? 5;
              preset.useCoords = job.useCoords ?? false;
              preset.varietyPlus = job.varietyPlus ?? false;
              preset.deliberateEulerAncestralBug = job.deliberateEulerAncestralBug ?? false;
              preset.legacyPromptConditioning = job.legacyPromptConditioning ?? false;
            }
          });

          if (
            applyModel &&
            !job.sdstudioMetadata?.generationSettings
          ) {
            // 공식 웹 V5 Medium 이미지 — 모델만 맞춘다(품질·UC 프리셋 등은 SDStudio 메타가 있을 때만).
            const config = await backend.getConfig();
            await backend.setConfig({ ...config, modelVersion: applyModel });
            sessionService.configChanged();
            configWritten = true;
          }
          if (
            applyModel &&
            job.sdstudioMetadata?.generationSettings
          ) {
            const saved = job.sdstudioMetadata.generationSettings;
            const config = await backend.getConfig();
            await backend.setConfig({
              ...config,
              modelVersion: applyModel,
              furryMode: saved.furryMode,
              disableQuality: saved.disableQuality,
              qualityPreset: saved.qualityPreset,
              ucPreset: saved.ucPreset as GenerationUcPreset,
              transparentBackground: saved.transparentBackground ?? false,
            });
            sessionService.configChanged();
            configWritten = true;
          }

          // 글로벌 프리셋 대상: shared state(시드/바이브/캐릭터 레퍼런스)는 저장 안 함
          // (글로벌 프리셋은 그림체 설정만 저장. 시드/바이브/레퍼런스는 세션 단위 데이터)
          if (isGlobal) {
            try {
              const entry = await globalPresetService.addFromPresetAndImage(
                preset,
                image,
                preset.name,
              );
              appState.pushDialog({
                type: 'yes-only',
                text: `"${entry.name}" 프리셋을 글로벌로 복사했습니다.`,
              });
              onClose();
            } catch (e: any) {
              appState.pushMessage(
                '글로벌로 복사 실패: ' + (e?.message || e),
              );
            }
            return;
          }

          // 시드는 presetShared에 저장
          if (options.seed && job.seed != null) {
            const shared = ensureShared();
            runInAction(() => {
              shared.seed = job.seed;
            });
          }

          if (options.vibes && hasVibes) {
            const shared = ensureShared();
            const newVibes: VibeItem[] = [];
            for (let i = 0; i < job.vibes.length; i++) {
              const vibe = job.vibes[i];
              // 더미 파일명 생성 (인코딩된 데이터의 키로 사용)
              const dummyName = v4() + '.png';
              if (job.vibeImageData?.[i]) {
                // 메타데이터의 바이브 데이터는 이미 인코딩된 상태
                // storeVibeImage (raw 이미지 저장) 대신 storeEncodedVibeImage로 직접 저장
                await imageService.storeEncodedVibeImage(
                  session, dummyName, job.vibeImageData[i], vibe.info,
                );
              }
              const item = new VibeItem();
              item.path = dummyName;
              item.strength = vibe.strength;
              item.info = vibe.info;
              newVibes.push(item);
            }
            runInAction(() => {
              if (options.vibesAppend && !isNew) {
                shared.vibes = [...(shared.vibes || []), ...newVibes];
              } else {
                shared.vibes = newVibes;
              }
              shared.normalizeStrength = job.normalizeStrength ?? true;
            });
          }

          if (options.characterReferences && hasCharRefs) {
            const shared = ensureShared();
            const newRefs: ReferenceItem[] = [];
            for (let i = 0; i < job.characterReferences.length; i++) {
              const ref = job.characterReferences[i];
              let path = '';
              if (job.referenceImageData?.[i]) {
                path = await imageService.storeReferenceImage(session, job.referenceImageData[i]);
              }
              const item = new ReferenceItem();
              item.path = path;
              item.strength = ref.strength;
              item.fidelity = ref.fidelity;
              item.info = ref.info;
              item.referenceType = ref.referenceType;
              // 「같은 의상 선호」 명시 값(V5 메타). 원본 크기는 적지 않는다 — 이미 가공된 그림이라 보낼 때 탐지에 맡긴다.
              if (typeof ref.preferSameOutfit === 'boolean') item.preferSameOutfit = ref.preferSameOutfit;
              item.enabled = true;
              newRefs.push(item);
            }
            runInAction(() => {
              shared.characterReferences = newRefs;
            });
          }

          if (options.resolution && job.resolution && scene) {
            runInAction(() => {
              scene.resolution = Resolution.Custom;
              scene.resolutionWidth = job.resolution!.width;
              scene.resolutionHeight = job.resolution!.height;
            });
          }

          if (isNew) {
            const prevSelected = session.selectedWorkflow;
            session.addPreset(preset);
            session.selectedWorkflow = {
              workflowType: preset.type,
              presetName: preset.name,
            };
            undoRec.presetAdded(preset, prevSelected);
          }
          onClose();
        } finally {
          undoRec.commit();
          if (configWritten && undoService.canRecord(session)) {
            appState.pushMessage(UNDO_TEXT.metaApplyConfigNotUndone, 'info');
          }
        }
      } finally {
        setImporting(false);
      }
    };

    const CheckboxRow = ({
      label,
      checked,
      onChange,
      disabled,
      children,
      right,
    }: {
      label: string;
      checked: boolean;
      onChange: (v: boolean) => void;
      disabled?: boolean;
      children?: React.ReactNode;
      right?: React.ReactNode;
    }) => (
      <div className={'mb-2.5 rounded-lg border line-color p-3' + (disabled ? ' opacity-40' : '')}>
        <div className="flex items-center gap-2.5">
          <input
            type="checkbox"
            aria-label={label}
            checked={checked}
            onChange={(e) => onChange(e.target.checked)}
            disabled={disabled}
            className="setting-check"
          />
          <span className="font-semibold text-sm text-default flex-1">{label}</span>
          {right}
        </div>
        {checked && !disabled && children && (
          <div className="mt-2">{children}</div>
        )}
      </div>
    );

    return (
      <div
        className="absolute inset-0 flex items-center justify-center"
        style={{
          backgroundColor: 'rgba(0, 0, 0, 0.3)',
          backdropFilter: 'blur(8px)',
          WebkitBackdropFilter: 'blur(8px)',
        }}
        {...backdrop}
      >
        <div
          className="w-[95vw] max-w-5xl max-h-[90vh] bg-[var(--c-zone)] rounded-xl shadow-2xl flex flex-col overflow-hidden border line-color"
          onClick={(e) => e.stopPropagation()}
        >
          {/* 헤더 */}
          <div className="flex items-center justify-between px-5 py-3 border-b line-color flex-none">
            <div>
              <h1 className="text-base font-semibold text-default">메타데이터 적용</h1>
              <p className="text-xs text-muted mt-0.5">
                이미지에서 생성 설정을 추출하여 프리셋에 적용합니다.
              </p>
            </div>
            <button
              className="p-1 rounded hover:bg-[var(--c-hover)] text-muted transition-colors"
              aria-label="닫기"
              onClick={onClose}
            >
              <FaTimes size={16} />
            </button>
          </div>

          {/* 본문 */}
          <div className="flex-1 flex flex-col md:flex-row overflow-hidden" style={{ minHeight: 0 }}>
            {/* 왼쪽: 설정 패널 */}
            <div className="flex-1 overflow-y-auto p-4 md:p-5">
              {!job && (
                <div className="text-muted text-sm py-8 text-center" data-extract-state={extractFailed ? 'none' : 'loading'}>
                  {extractFailed
                    ? '이 이미지에서 생성 정보를 찾지 못했습니다.'
                    : '메타데이터를 추출하는 중...'}
                </div>
              )}

              {job && (
                <>
                  {job.naiDiagnostics && (
                    <div className="mb-4 rounded-lg border line-color p-3 bg-[var(--c-surface)]">
                      <div className="text-sm font-semibold text-default mb-2">
                        NAI 생성 정보
                      </div>
                      <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs">
                        <div className="text-muted">모델</div>
                        <div className="text-body">
                          {job.naiDiagnostics.model}
                          {job.naiDiagnostics.modelHash
                            ? ` (${job.naiDiagnostics.modelHash})`
                            : ''}
                        </div>
                        <div className="text-muted">요청 형식</div>
                        <div className="text-body">
                          {job.naiDiagnostics.paramsVersion !== undefined
                            ? `params ${job.naiDiagnostics.paramsVersion}`
                            : job.naiDiagnostics.requestType
                              ? `${job.naiDiagnostics.requestType}${
                                  job.naiDiagnostics.metadataVersion !== undefined
                                    ? ` / metadata v${job.naiDiagnostics.metadataVersion}`
                                    : ''
                                }`
                              : job.naiDiagnostics.metadataVersion !== undefined
                                ? `metadata v${job.naiDiagnostics.metadataVersion}`
                                : '알 수 없음'}
                        </div>
                        <div className="text-muted">Noise Schedule</div>
                        <div className="text-body">
                          {job.naiDiagnostics.noiseSchedule ?? '알 수 없음'}
                        </div>
                        <div className="text-muted">품질 / UC 힌트</div>
                        <div className="text-body">
                          {job.naiDiagnostics.qualityHint ?? '-'} / {' '}
                          {job.naiDiagnostics.ucHint ?? '-'}
                        </div>
                        <div className="text-muted">투명 배경</div>
                        <div className="text-body">
                          {job.naiDiagnostics.transparentBackground ? 'ON' : 'OFF'}
                          {job.naiDiagnostics.straightAlpha !== undefined
                            ? ` / straight alpha ${job.naiDiagnostics.straightAlpha ? 'ON' : 'OFF'}`
                            : ''}
                        </div>
                      </div>
                    </div>
                  )}
                  <div className="mb-4 rounded-lg border line-color p-3 bg-[var(--c-surface)] text-sm">
                    <div className="font-semibold text-default">
                      {splitPrompt
                        ? 'SDStudio 생성 구획대로 적용'
                        : '통합 프롬프트로 적용'}
                    </div>
                    <div className="text-xs text-muted mt-1">
                      {splitPrompt
                        ? isGlobalTarget
                          ? '그림체에는 상위(+추가)·하위 프롬프트만 나눠 담습니다. 씬 프롬프트는 프로젝트의 씬에 남습니다.'
                          : '상위·하위는 사전설정에, 추가는 프로젝트 추가 프롬프트에 나눠 적용합니다.'
                        : job.sdstudioMetadata
                          ? '이 사전설정 종류에는 구획을 나눌 수 없어 긍정 프롬프트를 상위 프롬프트에 통합해 적용합니다.'
                          : '이전 SDStudio·NAI 공식 이미지 또는 이미지 수정 결과로, 긍정 프롬프트를 상위 프롬프트에 통합해 적용합니다.'}
                    </div>
                  </div>
                  {/* 적용 대상 */}
                  <div className="mb-4">
                    <label className="text-xs font-medium text-muted mb-1 block">적용할 프리셋</label>
                    <select
                      className="app-select text-sm w-full"
                      value={target}
                      onChange={(e) => setTarget(e.target.value)}
                    >
                      <optgroup label="현재 세션">
                        <option value="new-normal">새 일반 사전설정</option>
                        {appState.legacyWorkflowMode && (
                          <option value="new-easy">새 이지모드 사전설정</option>
                        )}
                        {appState.curSession?.selectedWorkflow && (
                          <option value="current">현재 사전설정에 적용</option>
                        )}
                      </optgroup>
                      <optgroup label="글로벌 프리셋">
                        <option value="new-global">새 글로벌 그림체</option>
                      </optgroup>
                    </select>
                    {target.startsWith('new-global') && (
                      <p className="text-xs text-muted mt-1.5 leading-snug">
                        ⓘ 글로벌 프리셋은 그림체 설정(프롬프트·파라미터)만 저장됩니다.
                        시드·바이브·캐릭터 레퍼런스는 저장되지 않습니다.
                      </p>
                    )}
                  </div>

                  {/* 프롬프트 */}
                  <CheckboxRow
                    label="프롬프트"
                    checked={options.prompt}
                    onChange={(v) => setOpt('prompt', v)}
                  >
                    {promptPlan?.split ? (
                      <div className="flex flex-col gap-2">
                        {(
                          [
                            ['상위 프롬프트', promptPlan.frontPrompt],
                            ...(promptPlan.characterPrompt !== undefined
                              ? [['캐릭터 관련 태그', promptPlan.characterPrompt]]
                              : []),
                            ...(promptPlan.extraPrompt !== undefined
                              ? [['추가 프롬프트(프로젝트)', promptPlan.extraPrompt]]
                              : []),
                            ...(promptPlan.middlePrompt !== undefined
                              ? [[`씬 프롬프트(${normalScene?.name ?? ''})`, promptPlan.middlePrompt]]
                              : []),
                            ...(promptPlan.backgroundPrompt !== undefined
                              ? [['배경 관련 태그', promptPlan.backgroundPrompt]]
                              : []),
                            ['하위 프롬프트', promptPlan.backPrompt ?? ''],
                          ] as [string, string][]
                        ).map(([label, text]) => (
                          <div key={label}>
                            <div className="text-xs text-muted mb-0.5">{label}</div>
                            {text.trim() ? (
                              <PromptHighlighter
                                text={text}
                                className="w-full max-h-28 overflow-auto text-sm p-2 rounded"
                              />
                            ) : (
                              <div className="text-xs text-muted px-2">(비어 있음)</div>
                            )}
                          </div>
                        ))}
                        {normalScene && !isGlobalTarget && (
                          <label className="flex items-center gap-1.5 text-xs text-muted">
                            <input
                              type="checkbox"
                              checked={options.sceneMiddle}
                              onChange={(e) => setOpt('sceneMiddle', e.target.checked)}
                              className="setting-check setting-check-sm"
                            />
                            씬 프롬프트도 「{normalScene.name}」 씬에 적용(조합을 생성 당시 한 조합으로 교체)
                          </label>
                        )}
                      </div>
                    ) : (
                      <PromptHighlighter
                        text={job.prompt}
                        className="w-full max-h-28 overflow-auto text-sm p-2 rounded"
                      />
                    )}
                  </CheckboxRow>

                  {/* 네거티브 */}
                  <CheckboxRow
                    label="네거티브 프롬프트"
                    checked={options.uc}
                    onChange={(v) => setOpt('uc', v)}
                  >
                    <PromptHighlighter
                      text={job.uc}
                      className="w-full max-h-28 overflow-auto text-sm p-2 rounded"
                    />
                  </CheckboxRow>

                  {/* 캐릭터 프롬프트 */}
                  <CheckboxRow
                    label="캐릭터 프롬프트"
                    checked={options.characters}
                    onChange={(v) => setOpt('characters', v)}
                    disabled={!hasCharacters}
                    right={
                      hasCharacters && options.characters && !target.startsWith('new-') ? (
                        <label className="flex items-center gap-1 text-xs text-muted">
                          <input
                            type="checkbox"
                            checked={options.charactersAppend}
                            onChange={(e) => setOpt('charactersAppend', e.target.checked)}
                            className="setting-check setting-check-sm"
                          />
                          추가 모드
                        </label>
                      ) : undefined
                    }
                  >
                    {job.characterPrompts.map((cp) => (
                      <div key={cp.id} className="mb-2 p-2.5 bg-[var(--c-surface)] rounded-lg text-sm">
                        <div className="text-muted text-xs mb-1">
                          Pos: ({cp.position?.x?.toFixed(2) ?? '-'}, {cp.position?.y?.toFixed(2) ?? '-'})
                        </div>
                        <div className="text-body break-words">{cp.prompt}</div>
                        {cp.uc && (
                          <div className="text-muted mt-1 break-words text-xs">UC: {cp.uc}</div>
                        )}
                      </div>
                    ))}
                  </CheckboxRow>

                  {/* 바이브 트랜스퍼 */}
                  <CheckboxRow
                    label={`바이브 트랜스퍼${hasVibes ? ` (${job.vibes.length}개)` : ''}`}
                    checked={options.vibes}
                    onChange={(v) => setOpt('vibes', v)}
                    disabled={!hasVibes || isGlobalTarget}
                    right={
                      hasVibes && options.vibes && !target.startsWith('new-') ? (
                        <label className="flex items-center gap-1 text-xs text-muted">
                          <input
                            type="checkbox"
                            checked={options.vibesAppend}
                            onChange={(e) => setOpt('vibesAppend', e.target.checked)}
                            className="setting-check setting-check-sm"
                          />
                          추가 모드
                        </label>
                      ) : undefined
                    }
                  >
                    {hasVibeImages ? (
                      <div className="flex gap-2 flex-wrap">
                        {job.vibeImageData!.map((img, i) => (
                          <div key={i} className="text-center">
                            <img
                              src={`data:image/png;base64,${img}`}
                              className="w-16 h-16 object-cover rounded-md border line-color"
                            />
                            <div className="text-xs text-muted mt-1">
                              S:{job.vibes[i]?.strength?.toFixed(2)} I:{job.vibes[i]?.info?.toFixed(2)}
                            </div>
                          </div>
                        ))}
                      </div>
                    ) : hasVibes ? (
                      <div className="text-sm text-muted">
                        <p className="text-xs text-muted mb-2">
                          원본 이미지는 없지만, 인코딩된 바이브 데이터로 적용합니다.
                        </p>
                        {job.vibes.map((v, i) => (
                          <div key={i} className="flex items-center gap-3 py-1.5 px-2.5 bg-[var(--c-surface)] rounded-lg mb-1.5">
                            <div className="w-10 h-10 rounded bg-gray-300 dark:bg-slate-600 flex items-center justify-center text-xs text-muted flex-none">
                              데이터
                            </div>
                            <div className="text-xs text-muted">
                              <div>강도 (RS): {v.strength?.toFixed(2)}</div>
                              <div>정보 (IS): {v.info?.toFixed(2)}</div>
                            </div>
                          </div>
                        ))}
                      </div>
                    ) : null}
                  </CheckboxRow>

                  {/* 캐릭터 레퍼런스 */}
                  {hasCharRefs && !isGlobalTarget && (
                    <CheckboxRow
                      label={`캐릭터 레퍼런스 (${job.characterReferences.length}개) · 기존 목록 교체`}
                      checked={options.characterReferences}
                      onChange={(v) => setOpt('characterReferences', v)}
                    >
                      {hasRefImages ? (
                        <div className="flex gap-2 flex-wrap">
                          {job.referenceImageData!.map((img, i) => (
                            <div key={i} className="text-center">
                              <img
                                src={`data:image/png;base64,${img}`}
                                className="w-16 h-16 object-cover rounded-md border line-color"
                              />
                              <div className="text-xs text-muted mt-1">
                                S:{job.characterReferences[i]?.strength?.toFixed(2)}
                              </div>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <div className="text-xs text-muted">
                          원본 이미지는 없지만, 인코딩된 레퍼런스 데이터로 적용합니다.
                        </div>
                      )}
                    </CheckboxRow>
                  )}

                  {/* 파라미터 */}
                  <CheckboxRow
                    label="파라미터"
                    checked={options.settings}
                    onChange={(v) => setOpt('settings', v)}
                  >
                    <div className="grid grid-cols-2 gap-x-4 gap-y-1.5 text-sm">
                      <div><span className="text-muted">Steps:</span> <span className="text-body">{job.steps}</span></div>
                      <div><span className="text-muted">CFG:</span> <span className="text-body">{job.promptGuidance}</span></div>
                      <div><span className="text-muted">Rescale:</span> <span className="text-body">{job.cfgRescale}</span></div>
                      <div><span className="text-muted">Sampler:</span> <span className="text-body">{job.sampling}</span></div>
                      <div><span className="text-muted">Noise:</span> <span className="text-body">{job.noiseSchedule}</span></div>
                      <div><span className="text-muted">Variety+:</span> <span className="text-body">{job.varietyPlus ? 'ON' : 'OFF'}</span></div>
                      <div><span className="text-muted">Euler A Bug:</span> <span className="text-body">{job.deliberateEulerAncestralBug ? 'ON' : 'OFF'}</span></div>
                      <div><span className="text-muted">Coords:</span> <span className="text-body">{job.useCoords ? 'ON' : 'OFF'}</span></div>
                      <div><span className="text-muted">Legacy UC:</span> <span className="text-body">{job.legacyPromptConditioning ? 'ON' : 'OFF'}</span></div>
                    </div>
                      {skipFixedSampling && (
                        <div className="text-xs text-muted mt-2" data-v5m-import-note="">
                          V5M(Medium) 이미지라 스텝·샘플러·CFG 리스케일은 고정값이어서 적용하지 않습니다.
                        </div>
                      )}
                  </CheckboxRow>

                  {/* 시드 */}
                  <CheckboxRow
                    label={`시드${job.seed != null ? ': ' + job.seed : ''}`}
                    checked={options.seed}
                    onChange={(v) => setOpt('seed', v)}
                    disabled={job.seed == null || isGlobalTarget}
                  />

                  {(job.sdstudioMetadata?.generationSettings || importedModel) && (
                    <CheckboxRow
                      label="모델·품질 전역 설정"
                      checked={options.modelSettings}
                      onChange={(v) => setOpt('modelSettings', v)}
                      disabled={target !== 'current'}
                    >
                      <div className="text-xs text-muted">
                        {job.sdstudioMetadata?.generationSettings
                          ? '현재 설정에 적용할 때 모델, 품질, UC 프리셋과 투명 배경 설정을 생성 당시 값으로 맞춥니다.'
                          : '현재 설정에 적용할 때 모델을 V5M(Medium)으로 맞춥니다.'}
                      </div>
                    </CheckboxRow>
                  )}

                  {/* 해상도 */}
                  <CheckboxRow
                    label={`해상도${hasResolution ? `: ${job.resolution!.width} × ${job.resolution!.height}` : ''}`}
                    checked={options.resolution}
                    onChange={(v) => setOpt('resolution', v)}
                    disabled={!hasResolution || !scene || isGlobalTarget}
                  />
                </>
              )}
            </div>

            {/* 오른쪽: 이미지 프리뷰 */}
            <div className="hidden md:flex flex-none w-72 lg:w-80 border-l line-color items-center justify-center bg-[var(--c-surface)] p-3">
              {image && (
                <img
                  src={base64ToDataUri(image)}
                  draggable={false}
                  className="max-w-full max-h-full object-contain rounded-lg"
                />
              )}
            </div>
          </div>

          {/* 하단 버튼 */}
          <div className="flex-none p-4 border-t line-color">
            <button
              className="w-full btn back-sky py-2.5 rounded-lg font-medium"
              onClick={applyImport}
              disabled={importing || !job}
            >
              {importing ? '적용 중...' : '적용'}
            </button>
          </div>
        </div>
      </div>
    );
  },
);
