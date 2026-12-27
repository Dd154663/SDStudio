package io.sunho.SDStudio

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.graphics.BitmapFactory
import android.os.Build
import android.os.Environment
import android.widget.Toast
import androidx.core.content.FileProvider
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import java.io.File

// Capacitor Directory.Documents의 앱 루트를 네이티브에서 고정한다. FileProvider의 허용 범위는 더 넓다.
internal fun clipboardSource(documents: File, path: String): File {
  require(!File(path).isAbsolute && '\\' !in path && ':' !in path)
  require(path.split('/').none { it.isEmpty() || it == "." || it == ".." })
  val root = File(documents.canonicalFile, ".SDStudio")
  val file = File(root, path)
  require(file.canonicalFile == file && file.isFile)
  return file
}

@CapacitorPlugin(name = "ImageClipboard")
class ImageClipboard : Plugin() {
  @PluginMethod
  @Synchronized
  fun copyImage(call: PluginCall) {
    try {
      val documents = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOCUMENTS)
      val source = clipboardSource(documents, requireNotNull(call.getString("path")))
      publishCopy(source)
      // Android 13부터는 시스템에서 복사 완료를 표시한다.
      if (Build.VERSION.SDK_INT < 33) {
        bridge.executeOnMainThread {
          Toast.makeText(context, "이미지를 클립보드에 복사했습니다.", Toast.LENGTH_SHORT).show()
        }
      }
      call.resolve()
    } catch (e: Exception) {
      call.reject("이미지를 클립보드에 복사하지 못했습니다.", e)
    }
  }

  private fun publishCopy(source: File) {
    // imageFormats.isDragOutImageFile과 같은 형식만 허용하고 사본의 실제 형식도 검증한다.
    val ext = source.extension.lowercase()
    val mime = when (ext) {
      "png", "webp" -> "image/$ext"
      "jpg", "jpeg" -> "image/jpeg"
      else -> throw IllegalArgumentException("지원하지 않는 이미지 형식")
    }
    val dir = File(context.cacheDir, "image-clipboard")
    check(dir.isDirectory || dir.mkdir())
    val snapshot = File.createTempFile("clip-", ".$ext", dir)
    try {
      source.inputStream().use { input -> snapshot.outputStream().use { input.copyTo(it) } }
      val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
      BitmapFactory.decodeFile(snapshot.path, bounds)
      require(bounds.outWidth > 0 && bounds.outHeight > 0 && bounds.outMimeType == mime)

      val uri = FileProvider.getUriForFile(context, context.packageName + ".fileprovider", snapshot)
      val clip = ClipData.newUri(context.contentResolver, "SDStudio image", uri)
      val manager = context.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
      manager.setPrimaryClip(clip)
    } catch (e: Exception) {
      snapshot.delete()
      throw e
    }
    // 새 URI를 게시한 뒤에만 직전 사본을 정리한다. 원본 이동·삭제와 무관하게 붙여넣을 수 있다.
    dir.listFiles()?.forEach {
      if (it != snapshot && it.name.startsWith("clip-")) it.delete()
    }
  }
}
