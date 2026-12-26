import { promises as fs } from 'fs';
import path from 'path';
import { INSIDE_INSTALL_DIR_CODE, INSTALL_DIR_UNVERIFIED } from '../shared/installDir';

// child 가 parent 와 같은 폴더이거나 그 아래이면 true.
// - 구분자(/, \) 혼용과 상대 세그먼트(., ..)는 path.resolve 로 정규화한다.
// - Windows(win32)만 대소문자를 무시한다(NTFS 기본 동작). 그 밖의 플랫폼은 그대로 비교한다.
// - 다른 드라이브면 path.relative 가 절대 경로를 돌려주므로 false.
// - 빈 문자열은 판정하지 않는다(false) — resolve 가 현재 폴더로 바꿔 오판하는 것을 막는다.
export function isSameOrInside(
  child: string,
  parent: string,
  platform: NodeJS.Platform = process.platform,
): boolean {
  if (!child || !parent) return false;
  const p = platform === 'win32' ? path.win32 : path.posix;
  let c = p.resolve(child);
  let par = p.resolve(parent);
  if (platform === 'win32') {
    c = c.toLowerCase();
    par = par.toLowerCase();
  }
  const rel = p.relative(par, c);
  if (rel === '') return true;
  if (p.isAbsolute(rel)) return false;
  return rel !== '..' && !rel.startsWith('..' + p.sep);
}

// 생성 전 경로는 존재하는 가장 가까운 상위 폴더까지 실제 위치를 확인한다.
// 끊긴 연결은 새 폴더로 해석하지 않는다.
async function physicalPath(candidate: string): Promise<string> {
  let parent = path.resolve(candidate);
  const suffix: string[] = [];
  for (;;) {
    try {
      await fs.lstat(parent);
      break;
    } catch (err) {
      const next = path.dirname(parent);
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT' || next === parent) throw err;
      suffix.unshift(path.basename(parent));
      parent = next;
    }
  }
  return path.join(await fs.realpath(parent), ...suffix);
}

function overlap(a: string, b: string): boolean {
  return isSameOrInside(a, b) || isSameOrInside(b, a);
}

// 선택 시에는 검사 불능도 쓰기 전에 거부한다. 기존 데이터는 부팅 안내만 한다.
export async function installDirProblem(candidate: string, installDir: string) {
  if (!candidate || !installDir) return INSTALL_DIR_UNVERIFIED;
  if (overlap(candidate, installDir)) return INSIDE_INSTALL_DIR_CODE;
  try {
    const [data, app] = await Promise.all([physicalPath(candidate), fs.realpath(installDir)]);
    return overlap(data, app) ? INSIDE_INSTALL_DIR_CODE : null;
  } catch {
    return INSTALL_DIR_UNVERIFIED;
  }
}

// 패키징된 앱의 설치 폴더(실행 파일이 있는 폴더). 개발 실행(electron .)은 실행 파일이
// node_modules 의 electron 이므로 판정 대상이 아니다(null).
export function resolveInstallDir(
  isPackaged: boolean,
  execPath: string,
  platform: NodeJS.Platform = process.platform,
): string | null {
  if (!isPackaged || !execPath) return null;
  const p = platform === 'win32' ? path.win32 : path.posix;
  return p.dirname(execPath);
}
