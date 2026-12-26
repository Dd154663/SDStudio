package io.sunho.SDStudio

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.net.Uri
import androidx.core.content.FileProvider
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import java.io.File

// 안드로이드 OS 클립보드에 이미지 자체를 넣는다.
// @capacitor/clipboard 의 write({image}) 는 안드로이드 구현이 ClipData.newPlainText
// 하나뿐이라 데이터 URI 가 "텍스트"로 복사된다(iOS 전용 기능). 그래서 직접 구현한다.
//
// 이미지는 Directory.Documents(= /storage/emulated/0/Android/data/<pkg>/files/Documents)
// 아래에 있고, AndroidManifest 의 FileProvider 가 file_paths.xml 의
// <external-path path="."/> 로 /storage/emulated/0 전체를 이미 덮으므로
// 원본 파일을 그대로 content:// 로 넘길 수 있다(임시 복사본 불필요).
@CapacitorPlugin(name = "ImageClipboard")
class ImageClipboard : Plugin() {

  @PluginMethod
  fun copyImage(call: PluginCall) {
    val raw = call.getString("path")
    if (raw.isNullOrEmpty()) {
      call.reject("path is required")
      return
    }
    try {
      // file:// URI 와 절대 경로를 모두 받는다.
      val resolved = if (raw.startsWith("file://")) Uri.parse(raw).path else raw
      if (resolved == null) {
        call.reject("invalid path: $raw")
        return
      }
      val file = File(resolved)
      if (!file.exists()) {
        call.reject("file not found: $resolved")
        return
      }
      val ctx: Context = getContext()
      val uri = FileProvider.getUriForFile(
        ctx,
        ctx.packageName + ".fileprovider",
        file
      )
      // newUri 는 ContentResolver 에서 mime 을 조회해 ClipDescription 에 넣는다.
      // FileProvider 가 확장자(.png)로 image/png 를 돌려주므로 붙여넣는 앱이
      // 이미지로 인식한다.
      val clip = ClipData.newUri(ctx.contentResolver, "SDStudio image", uri)
      val manager = ctx.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
      manager.setPrimaryClip(clip)
      call.resolve()
    } catch (e: Exception) {
      call.reject("clipboard copy failed: " + e.message, e)
    }
  }
}
