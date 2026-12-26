// 저장·동기화 폴더와 설치 폴더가 서로 포함되면 안 된다. 기존 IPC 코드는 유지한다.
export const INSIDE_INSTALL_DIR_CODE = 'inside-install-dir';
export const INSTALL_DIR_UNVERIFIED = 'install-dir-unverified';

export interface SaveLocationInsideInstall {
  path: string;
  installDir: string;
  unverified?: boolean;
}

const separate =
  '프로그램 설치 폴더와 겹치는 위치입니다.\n' +
  '설치 폴더 자체와 그 안의 폴더, 설치 폴더를 포함하는 상위 폴더는 사용할 수 없습니다.\n' +
  '설치 폴더와 나란히 별도의 폴더를 만들어 선택해 주세요.';

export const INSTALL_DIR_TEXT = {
  selectRejected: separate,
  syncFolderRejected: separate,
  unverified:
    '선택한 위치의 실제 경로를 확인할 수 없습니다. 폴더 연결과 접근 권한을 확인하거나 다른 위치를 선택해 주세요.',
  downloadRejected: (code: string) =>
    code === INSIDE_INSTALL_DIR_CODE
      ? '다운로드 위치가 프로그램 설치 폴더와 겹쳐 파일을 옮기지 않았습니다.'
      : '다운로드 위치의 실제 경로를 확인할 수 없어 파일을 옮기지 않았습니다.',
  syncWarning: (folder: string, code?: string) =>
    (code === INSIDE_INSTALL_DIR_CODE
      ? '동기화 폴더가 프로그램 설치 폴더와 겹칩니다.'
      : '동기화 폴더의 실제 위치를 확인할 수 없습니다.') +
    `\n\n${folder}\n\n` +
    '이 폴더에는 백업을 저장하지 않습니다. 프로젝트 교체 전 임시 백업은 다운로드 폴더에 저장을 시도합니다.\n\n' +
    '환경설정 → 드라이브 → 고급: 로컬 동기화 폴더에서 위치를 변경하거나 지우세요. ' +
    'Google 드라이브 연결 중에는 이 항목이 숨겨집니다. 기존 파일은 그대로 남습니다.',
  bootWarning: ({ path, installDir, unverified }: SaveLocationInsideInstall) =>
    (unverified
      ? '저장 위치와 설치 폴더가 겹치는지 확인하지 못했습니다. 폴더 연결과 접근 권한을 확인해 주세요.'
      : '저장 위치와 설치 폴더가 겹칩니다. 업데이트나 프로그램 제거 전에 데이터를 옮겨 주세요.') +
    `\n\n저장 위치: ${path}\n설치 폴더: ${installDir}\n\n` +
    '① 휴지통에서 필요한 항목을 먼저 복원하세요. 프로젝트 목록 → 전체 백업 / 불러오기에서 「백업 만들기 (이미지 포함)」를 선택하세요.\n\n' +
    '② 작가 라이브러리와 환경설정은 따로 백업하세요. 작가 라이브러리 탭의 「백업」과 환경설정 → 드라이브의 「환경설정 내보내기 / 불러오기」를 이용하세요. 빠진 항목을 확인하고 백업 파일은 두 폴더 밖에 보관하세요.\n\n' +
    '③ 환경설정 → 저장·이미지 → 이미지 및 데이터 저장 위치 변경에서 별도 폴더를 선택하고 재시작하세요.\n\n' +
    '④ 백업을 불러온 뒤 프로젝트, 이미지와 별도 백업 항목을 확인하세요. 기존 파일은 자동으로 옮겨지지 않습니다. 직접 넣은 파일까지 확인하기 전에는 원본 폴더를 지우지 마세요.',
};
