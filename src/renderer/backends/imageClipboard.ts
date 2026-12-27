import { registerPlugin } from '@capacitor/core';

export interface ImageClipboardPlugin {
  // 절대 경로 또는 file:// URI 의 이미지 파일을 OS 클립보드에 넣는다.
  // @capacitor/clipboard 의 write({image}) 는 안드로이드에서 텍스트로만 복사되므로
  // 네이티브 ImageClipboard 플러그인(FileProvider + ClipData.newUri)을 사용한다.
  copyImage(options: { path: string }): Promise<void>;
}

const ImageClipboard = registerPlugin<ImageClipboardPlugin>('ImageClipboard');

export default ImageClipboard;
