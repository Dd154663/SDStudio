// 1파트 「공유 자료로 시작 (빠른 사용)」 내장 레퍼런스 프리셋 불러오기·다운로드 헬퍼.
// guideInteractive.ts(순수 테스트 모듈)와 분리해 런타임 UI(UserGuide·GuideSpotlight)만 참조한다.
import samplePresetData from '../assets/guideSamplePreset80.json';
import { backend, sessionService } from '.';
import { appState } from './AppService';
import { pickWalkthroughExampleName } from './guideInteractive';
import type { ISession, Session } from './types';

export const GUIDE_SAMPLE_PROJECT_BASE_NAME = '80종 표정 프리셋 (예제)';
export const GUIDE_SAMPLE_EXPORT_FILENAME = 'SDStudio_80종_표정_프리셋_예제.json';

export const GUIDE_SAMPLE_META = {
  sceneCount: Object.keys(samplePresetData.scenes ?? {}).length,
  pieceGroupCount: Object.keys(samplePresetData.library ?? {}).length,
  sampleSingleScene: 'standing',
} as const;

/** 내장 레퍼런스 프리셋을 기존 프로젝트 이름과 겹치지 않는 새 프로젝트로 바로 불러와 연다. */
export async function importGuideSamplePreset(): Promise<Session | null> {
  const existing = sessionService.list();
  const safeName = pickWalkthroughExampleName(GUIDE_SAMPLE_PROJECT_BASE_NAME, existing);
  const cloned = JSON.parse(JSON.stringify(samplePresetData)) as ISession;
  cloned.name = safeName;
  await sessionService.importSessionShallow(cloned, safeName);
  const imported = await sessionService.get(safeName);
  if (!imported) {
    appState.pushMessage('예제 프리셋을 불러온 뒤 여는 데 실패했습니다.', 'error');
    return null;
  }
  appState.curSession = imported;
  appState.pushMessage(`「${safeName}」 예제 프로젝트를 불러왔습니다.`);
  return imported;
}

/** 내장 레퍼런스 프리셋을 .json 파일로 내보낸다(PC·Android 공통 publishExport 경로). */
export async function downloadGuideSamplePreset(): Promise<void> {
  const exportPath = `exports/${GUIDE_SAMPLE_EXPORT_FILENAME}`;
  const cloned = JSON.parse(JSON.stringify(samplePresetData)) as ISession;
  cloned.name = GUIDE_SAMPLE_PROJECT_BASE_NAME;
  await backend.writeFile(exportPath, JSON.stringify(cloned, null, 2));
  await backend.publishExport(exportPath);
}
