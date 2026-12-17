package io.sunho.SDStudio

// AI 에이전트 앱 안 대화 — API 키 암호화(AndroidKeyStore 의 AES 256 GCM 열쇠).
//
// - 열쇠는 기기 보안 저장소 안에서 만들고 밖으로 꺼내지 않는다. 사용자 인증(지문 등)은 요구하지 않는다.
// - 저장 모양: base64(IV 12바이트 || 암호문 + 태그 16바이트).
// - Android 6(API 23) 이상 전용. 이 클래스는 API 23 이상에서만 만든다(AgentChatPlugin 이 확인한다).

import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import androidx.annotation.RequiresApi
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

@RequiresApi(23)
internal class AgentChatKeyCipher {
  companion object {
    private const val ALIAS = "sdstudio-agent-chat-key-v1"
    private const val PROVIDER = "AndroidKeyStore"
    private const val IV_BYTES = 12
    private const val TAG_BITS = 128
  }

  @Synchronized
  private fun secretKey(): SecretKey {
    val store = KeyStore.getInstance(PROVIDER).apply { load(null) }
    (store.getKey(ALIAS, null) as? SecretKey)?.let { return it }
    val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, PROVIDER)
    generator.init(
      KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
        .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
        .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
        .setKeySize(256)
        .setUserAuthenticationRequired(false)
        .build(),
    )
    return generator.generateKey()
  }

  /** 평문 → 저장할 글. 실패하면 던진다. */
  fun encrypt(plain: String): String {
    val cipher = Cipher.getInstance("AES/GCM/NoPadding")
    cipher.init(Cipher.ENCRYPT_MODE, secretKey())
    val iv = cipher.iv
    if (iv == null || iv.size != IV_BYTES) throw IllegalStateException("iv")
    val sealed = cipher.doFinal(plain.toByteArray(Charsets.UTF_8))
    return Base64.encodeToString(iv + sealed, Base64.NO_WRAP)
  }

  /** 저장한 글 → 평문. 열쇠가 바뀌었거나 글이 상했으면 던진다. */
  fun decrypt(stored: String): String {
    val all = Base64.decode(stored, Base64.NO_WRAP)
    if (all.size <= IV_BYTES) throw IllegalStateException("short")
    val cipher = Cipher.getInstance("AES/GCM/NoPadding")
    cipher.init(Cipher.DECRYPT_MODE, secretKey(), GCMParameterSpec(TAG_BITS, all, 0, IV_BYTES))
    return String(cipher.doFinal(all, IV_BYTES, all.size - IV_BYTES), Charsets.UTF_8)
  }
}
