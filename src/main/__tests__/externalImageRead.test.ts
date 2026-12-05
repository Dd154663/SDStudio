/**
 * @jest-environment node
 */
import {
  EXTERNAL_IMAGE_MAX_BYTES_CEILING,
  ExternalImageFs,
  externalImageLimit,
  externalImagePathProblem,
  readExternalImageFile,
} from '../externalImageRead';
import {
  IMPORT_IMAGE_EXTS,
  IMPORT_IMAGE_MIMES,
  importImageMimeFromBase64,
  importImageMimeOfFileName,
} from '../../renderer/models/imageFormats';

// 바깥 이미지 파일 읽기(에이전트 image_attach, 2026-12-05) — 경로 판정은 순수, 읽기는 가짜 fs.

describe('externalImagePathProblem', () => {
  test('Windows: 드라이브 절대 경로 + png·jpg·jpeg·webp(대소문자 무관)만', () => {
    for (const p of ['C:\\a.png', 'd:/x/y.JPG', 'C:\\p\\q.jpeg', 'Z:\\b.WebP']) expect(externalImagePathProblem(p, 'win32')).toBeNull();
    expect(externalImagePathProblem('a.png', 'win32')).toBe('not-absolute');
    expect(externalImagePathProblem('C:a.png', 'win32')).toBe('not-absolute');
    expect(externalImagePathProblem('\\a.png', 'win32')).toBe('not-absolute');
    expect(externalImagePathProblem('/a.png', 'win32')).toBe('not-absolute');
    expect(externalImagePathProblem('C:\\a.gif', 'win32')).toBe('extension');
    expect(externalImagePathProblem('C:\\a', 'win32')).toBe('extension');
    expect(externalImagePathProblem('C:\\a.png.exe', 'win32')).toBe('extension');
  });

  test('네트워크·장치 경로(\\\\ 또는 //)는 거부', () => {
    for (const p of ['\\\\server\\share\\a.png', '//server/share/a.png', '\\\\?\\C:\\a.png', '\\\\.\\C:\\a.png']) {
      expect(externalImagePathProblem(p, 'win32')).toBe('network');
      expect(externalImagePathProblem(p, 'linux')).toBe('network');
    }
  });

  test('그 밖 플랫폼: / 시작만, 널 문자·문자열 아님·빈 값 거부', () => {
    expect(externalImagePathProblem('/home/u/a.png', 'linux')).toBeNull();
    expect(externalImagePathProblem('u/a.png', 'darwin')).toBe('not-absolute');
    expect(externalImagePathProblem('/a\0.png', 'linux')).toBe('not-absolute');
    expect(externalImagePathProblem(3, 'linux')).toBe('not-absolute');
    expect(externalImagePathProblem('', 'win32')).toBe('not-absolute');
  });

  test('상한은 천장(20MB) 안으로', () => {
    expect(EXTERNAL_IMAGE_MAX_BYTES_CEILING).toBe(20 * 1024 * 1024);
    expect(externalImageLimit(10)).toBe(10);
    expect(externalImageLimit(10.7)).toBe(10);
    expect(externalImageLimit(1e12)).toBe(EXTERNAL_IMAGE_MAX_BYTES_CEILING);
    expect(externalImageLimit('5')).toBe(EXTERNAL_IMAGE_MAX_BYTES_CEILING);
    expect(externalImageLimit(0)).toBe(EXTERNAL_IMAGE_MAX_BYTES_CEILING);
    expect(externalImageLimit(NaN)).toBe(EXTERNAL_IMAGE_MAX_BYTES_CEILING);
  });
});

function fakeFs(opts: { stat?: { isFile: boolean; size: number } | Error; data?: Buffer | Error }) {
  const calls: string[] = [];
  const fsx: ExternalImageFs = {
    stat: async (p) => {
      calls.push(`stat:${p}`);
      if (opts.stat instanceof Error) throw opts.stat;
      const st = opts.stat ?? { isFile: true, size: 3 };
      return { isFile: () => st.isFile, size: st.size };
    },
    readFile: async (p) => {
      calls.push(`read:${p}`);
      if (opts.data instanceof Error) throw opts.data;
      return opts.data ?? Buffer.from([1, 2, 3]);
    },
  };
  return { fsx, calls };
}

const errCode = (code: string) => Object.assign(new Error(code), { code });

describe('readExternalImageFile', () => {
  test('정상: stat 뒤 읽기, base64·바이트 수', async () => {
    const { fsx, calls } = fakeFs({});
    expect(await readExternalImageFile('C:\\a.png', 100, fsx, 'win32')).toEqual({ ok: true, base64: 'AQID', bytes: 3 });
    expect(calls).toEqual(['stat:C:\\a.png', 'read:C:\\a.png']);
  });

  test('경로 판정에 걸리면 fs 를 건드리지 않음', async () => {
    const { fsx, calls } = fakeFs({});
    expect(await readExternalImageFile('\\\\srv\\a.png', 100, fsx, 'win32')).toEqual({ ok: false, reason: 'network' });
    expect(await readExternalImageFile('C:\\a.txt', 100, fsx, 'win32')).toEqual({ ok: false, reason: 'extension' });
    expect(calls).toEqual([]);
  });

  test('없음·폴더·너무 큼(stat 단계에서 — 읽지 않음)·읽은 길이가 상한 초과·읽기 실패', async () => {
    expect(await readExternalImageFile('C:\\a.png', 100, fakeFs({ stat: errCode('ENOENT') }).fsx, 'win32')).toEqual({ ok: false, reason: 'missing' });
    expect(await readExternalImageFile('C:\\a.png', 100, fakeFs({ stat: errCode('EACCES') }).fsx, 'win32')).toEqual({ ok: false, reason: 'read-failed' });
    expect(await readExternalImageFile('C:\\a.png', 100, fakeFs({ stat: { isFile: false, size: 0 } }).fsx, 'win32')).toEqual({ ok: false, reason: 'not-file' });
    const big = fakeFs({ stat: { isFile: true, size: 101 } });
    expect(await readExternalImageFile('C:\\a.png', 100, big.fsx, 'win32')).toEqual({ ok: false, reason: 'too-large', bytes: 101 });
    expect(big.calls).toEqual(['stat:C:\\a.png']);
    const grew = fakeFs({ stat: { isFile: true, size: 2 }, data: Buffer.alloc(5) });
    expect(await readExternalImageFile('C:\\a.png', 4, grew.fsx, 'win32')).toEqual({ ok: false, reason: 'too-large', bytes: 5 });
    expect(await readExternalImageFile('C:\\a.png', 100, fakeFs({ data: errCode('EBUSY') }).fsx, 'win32')).toEqual({ ok: false, reason: 'read-failed' });
    // 렌더러가 천장보다 큰 상한을 보내도 천장으로
    const huge = fakeFs({ stat: { isFile: true, size: EXTERNAL_IMAGE_MAX_BYTES_CEILING + 1 } });
    expect(await readExternalImageFile('C:\\a.png', 1e12, huge.fsx, 'win32')).toMatchObject({ ok: false, reason: 'too-large' });
  });
});

describe('imageFormats — 바깥 이미지 형식(단일 출처)', () => {
  test('확장자 표는 IMPORT_IMAGE_MIMES 안', () => {
    expect([...IMPORT_IMAGE_EXTS].sort()).toEqual(['jpeg', 'jpg', 'png', 'webp']);
    for (const ext of IMPORT_IMAGE_EXTS) expect(IMPORT_IMAGE_MIMES).toContain(importImageMimeOfFileName(`a.${ext}`));
    expect(importImageMimeOfFileName('a.PNG')).toBe('image/png');
    expect(importImageMimeOfFileName('a.gif')).toBeUndefined();
    expect(importImageMimeOfFileName('png')).toBeUndefined();
  });

  test('바이트 시그니처: PNG 8바이트·JPEG FF D8 FF·WebP 는 RIFF + WEBP(8~11) — WAV 등은 아님', () => {
    const b64 = (bytes: number[]) => Buffer.from(bytes).toString('base64');
    expect(importImageMimeFromBase64(b64([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]))).toBe('image/png');
    expect(importImageMimeFromBase64(b64([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x00]))).toBeUndefined();
    expect(importImageMimeFromBase64(b64([0xff, 0xd8, 0xff, 0xdb]))).toBe('image/jpeg');
    expect(importImageMimeFromBase64(b64([0xff, 0xd8, 0x00]))).toBeUndefined();
    expect(importImageMimeFromBase64(b64([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50]))).toBe('image/webp');
    expect(importImageMimeFromBase64(b64([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x41, 0x56, 0x45]))).toBeUndefined();
    expect(importImageMimeFromBase64(b64([0x52, 0x49, 0x46, 0x46]))).toBeUndefined();
    expect(importImageMimeFromBase64('')).toBeUndefined();
    expect(importImageMimeFromBase64('###')).toBeUndefined();
    expect(importImageMimeFromBase64(b64([0x47, 0x49, 0x46, 0x38, 0x39, 0x61]))).toBeUndefined();
  });
});
