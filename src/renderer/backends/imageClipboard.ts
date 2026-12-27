import { registerPlugin } from '@capacitor/core';

export interface ImageClipboardPlugin {
  // SDStudio 저장소 상대 경로만 전달한다. 네이티브는 캐시 사본의 URI만 공유한다.
  copyImage(options: { path: string }): Promise<void>;
}

const ImageClipboard = registerPlugin<ImageClipboardPlugin>('ImageClipboard');

export default ImageClipboard;
