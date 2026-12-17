package io.sunho.SDStudio

// AI 에이전트 앱 안 대화(Android) — 안드로이드 클래스에 기대지 않는 순수 규칙.
//
// PC 의 원본을 그대로 옮긴 것이다(바꿀 때는 원본과 함께, 대조 벡터 agentChatVectors.json 도 함께):
// - src/shared/agentChat.ts: 주소 정규화, 대화와 모델 목록 주소, 허용 헤더 거르기, 인증 헤더, 모델 이름, 오류 글 가리기
// - src/shared/agentChatVertex.ts: 서비스 계정 키 읽기, 위치, Vertex 주소
// - src/main/agentChat/transport.ts: Retry-After, 시간 제한, 키 입력 규칙
// JVM 단위 테스트(AgentChatCoreTest)가 이 파일을 직접 부른다. org.json 만 쓴다(테스트에는 실제 org.json 을 싣는다).
//
// 주소 정규화는 WHATWG URL 파서 전체를 옮기지 않는다. 흔한 모양(영문 호스트, IPv4 네 마디, IPv6, 포트, 평범한 경로)은
// PC 와 같은 글을 돌려주고, 드문 모양(빈 쿼리 `?`, 빈 사용자 정보 `@`, 국제화 도메인, 점 마디, 역슬래시 등)은 거절한다.
// PC 보다 엄격할 수는 있어도 PC 가 거절하는 주소를 받지는 않는 쪽으로 맞췄다.

import org.json.JSONObject
import java.nio.ByteBuffer
import java.nio.CharBuffer
import java.nio.charset.CodingErrorAction
import java.text.ParseException
import java.text.SimpleDateFormat
import java.util.Locale
import java.util.TimeZone

object AgentChatCore {
  val PROVIDER_KINDS = listOf("anthropic", "openai-compatible", "openai-responses", "gemini", "openrouter", "vertex")

  const val URL_MAX = 500
  const val KEY_MAX = 8192
  const val MODEL_MAX = 200
  const val BODY_MAX = 48 * 1024 * 1024
  const val RESPONSE_MAX = 16 * 1024 * 1024
  const val TIMEOUT_MS = 180_000L
  const val TIMEOUT_MAX_MS = 600_000L
  const val TIMEOUT_MIN_MS = 1_000L
  const val MODELS_TIMEOUT_MS = 30_000L
  const val RETRY_AFTER_MAX_MS = 5 * 60_000L
  const val REQUEST_ID_MAX = 100
  const val PROFILE_ID_MAX = 100
  const val MAX_PROFILES = 20
  const val ANTHROPIC_VERSION = "2023-06-01"
  val ALLOWED_HEADERS = listOf("anthropic-version", "anthropic-beta")

  const val VERTEX_BASE_URL = "https://aiplatform.googleapis.com/v1"
  const val VERTEX_TOKEN_URL = "https://oauth2.googleapis.com/token"
  const val VERTEX_SCOPE = "https://www.googleapis.com/auth/cloud-platform"
  const val VERTEX_DEFAULT_LOCATION = "global"
  const val VERTEX_KEY_MAX = 16 * 1024

  /** PC 의 AGENT_CHAT_TEXT 와 같은 글(transport.ts) */
  object Text {
    const val unavailable = "이 실행에서는 앱 안 대화를 쓸 수 없습니다."
    const val invalidRequest = "요청 형식이 올바르지 않습니다."
    const val duplicate = "같은 요청 번호가 이미 진행 중입니다."
    const val tooLargeRequest = "보낼 내용이 너무 큽니다."
    const val tooLargeResponse = "받은 응답이 너무 커서 끊었습니다."
    const val noProfile = "선택한 연결 프로필을 찾을 수 없습니다."
    const val aborted = "요청을 취소했습니다."
    const val timeout = "응답이 제한 시간 안에 오지 않았습니다."
    const val redirect = "주소가 다른 곳으로 넘깁니다. 프로필의 주소를 확인해 주세요(다른 주소로는 따라가지 않습니다)."
    const val network = "제공자에 연결하지 못했습니다."
    const val invalidModel = "모델 이름을 주소에 쓸 수 없습니다. 프로필의 모델 이름을 확인해 주세요(영문, 숫자, 마침표, 밑줄, 하이픈만)."
    const val vertexNoKey = "Vertex AI는 서비스 계정 JSON 키가 있어야 합니다. 프로필에서 JSON 키를 등록해 주세요."
    const val vertexNoModels = "Vertex AI는 모델 목록을 받지 않습니다. 모델 이름을 직접 입력해 주세요."
    fun vertexAuthFailed(detail: String) = "구글 인증에 실패했습니다. 서비스 계정과 JSON 키가 유효한지 확인해 주세요($detail)."
    // vertexAuth.ts 의 VERTEX_AUTH_TEXT
    const val badKey = "등록한 JSON 키를 읽지 못했습니다. 프로필에서 키를 다시 등록해 주세요."
    const val badSign = "JSON 키의 개인 키로 서명하지 못했습니다. 키 파일이 온전한지 확인해 주세요."
    const val badResponse = "구글 인증 서버의 응답을 해석하지 못했습니다."
  }

  fun isProviderKind(value: Any?): Boolean = value is String && value in PROVIDER_KINDS

  // ── 글 다루기 ──

  /** JS String.prototype.trim 과 같은 공백 집합 */
  private fun isJsSpace(c: Char): Boolean =
    c in '\u0009'..'\u000D' || c == ' ' || c == ' ' || c == ' ' || c in ' '..' ' ||
      c == ' ' || c == ' ' || c == ' ' || c == ' ' || c == '　' || c == '﻿'

  fun jsTrim(s: String): String = s.trim { isJsSpace(it) }

  private fun hasControl(s: String): Boolean = s.any { it.code <= 0x1f || it.code == 0x7f }

  /** JSON.stringify 의 문자열 인용(줄 밖으로 새지 않게 제어 문자는 \\u 로) */
  fun jsonQuote(s: String): String {
    val sb = StringBuilder(s.length + 2).append('"')
    for (c in s) {
      when (c) {
        '"' -> sb.append("\\\"")
        '\\' -> sb.append("\\\\")
        '\n' -> sb.append("\\n")
        '\r' -> sb.append("\\r")
        '\t' -> sb.append("\\t")
        '\b' -> sb.append("\\b")
        '\u000C' -> sb.append("\\f")
        else -> if (c.code < 0x20) sb.append(String.format(Locale.ROOT, "\\u%04x", c.code)) else sb.append(c)
      }
    }
    return sb.append('"').toString()
  }

  // ── 주소 정규화(normalizeAgentChatBaseUrl) ──

  private val SCHEME_RE = Regex("^([A-Za-z][A-Za-z0-9+.-]*)://(.*)$")
  private val PATH_CHAR_RE = Regex("^[A-Za-z0-9\\-._~!$&'()*+,;=:@/]*$")

  fun normalizeBaseUrl(raw: Any?): String? {
    if (raw !is String) return null
    val text = jsTrim(raw)
    if (text.isEmpty() || text.length > URL_MAX) return null
    // 공백, 제어 문자, ASCII 밖 문자, 역슬래시는 받지 않는다(WHATWG 가 고쳐 쓰는 모양 — 엄격하게 거절)
    for (c in text) if (c.code <= 0x20 || c.code >= 0x7f || c == '\\') return null
    val m = SCHEME_RE.find(text) ?: return null
    val scheme = m.groupValues[1].lowercase(Locale.ROOT)
    if (scheme != "http" && scheme != "https") return null
    val rest = m.groupValues[2]
    if (rest.contains('?') || rest.contains('#')) return null
    val slash = rest.indexOf('/')
    val authority = if (slash < 0) rest else rest.substring(0, slash)
    val path = if (slash < 0) "" else rest.substring(slash)
    if (authority.isEmpty() || authority.contains('@')) return null

    val host: String
    val portText: String?
    if (authority.startsWith("[")) {
      val close = authority.indexOf(']')
      if (close < 0) return null
      host = "[" + (canonicalIpv6(authority.substring(1, close)) ?: return null) + "]"
      val after = authority.substring(close + 1)
      portText = when {
        after.isEmpty() -> null
        after.startsWith(":") -> after.substring(1)
        else -> return null
      }
    } else {
      val colon = authority.indexOf(':')
      host = normalizeDomain(if (colon < 0) authority else authority.substring(0, colon)) ?: return null
      portText = if (colon < 0) null else authority.substring(colon + 1)
    }
    var port = ""
    if (!portText.isNullOrEmpty()) {
      if (!portText.all { it in '0'..'9' }) return null
      val digits = portText.trimStart('0')
      if (digits.length > 5) return null
      val n = if (digits.isEmpty()) 0 else digits.toInt()
      if (n > 65535) return null
      val default = if (scheme == "https") 443 else 80
      if (n != default) port = ":$n"
    }
    val normPath = normalizePath(path) ?: return null
    return "$scheme://$host$port$normPath"
  }

  private fun normalizeDomain(raw: String): String? {
    if (raw.isEmpty()) return null
    val h = raw.lowercase(Locale.ROOT)
    if (!h.all { it in 'a'..'z' || it in '0'..'9' || it == '.' || it == '-' || it == '_' }) return null
    val labels = h.split('.')
    val trailingDot = labels.size > 1 && labels.last().isEmpty()
    val core = if (trailingDot) labels.dropLast(1) else labels
    if (core.any { it.isEmpty() }) return null
    // 국제화 도메인(xn--)은 PC 가 퓨니코드를 검사한다 — 여기서는 받지 않는다
    if (core.any { it.startsWith("xn--") }) return null
    val last = core.last()
    val endsInNumber = last.all { it in '0'..'9' } ||
      (last.startsWith("0x") && last.substring(2).all { it in '0'..'9' || it in 'a'..'f' })
    if (endsInNumber) {
      // IPv4 는 이미 정규형인 네 마디만 받는다(127.1, 0x7f.0.0.1 같은 모양은 거절)
      if (trailingDot || core.size != 4) return null
      for (part in core) {
        if (!part.all { it in '0'..'9' } || part.length > 3) return null
        if (part.length > 1 && part[0] == '0') return null
        if (part.toInt() > 255) return null
      }
    }
    return h
  }

  /** IPv6 를 WHATWG 의 직렬화 모양으로(가장 긴 0 묶음을 :: 로). 점 표기(IPv4 섞임)는 거절. */
  fun canonicalIpv6(raw: String): String? {
    if (raw.isEmpty() || raw.contains('.')) return null
    val lower = raw.lowercase(Locale.ROOT)
    if (!lower.all { it in '0'..'9' || it in 'a'..'f' || it == ':' }) return null
    val dbl = lower.indexOf("::")
    if (dbl >= 0 && lower.indexOf("::", dbl + 1) >= 0) return null
    fun groups(s: String): List<Int>? {
      if (s.isEmpty()) return emptyList()
      val out = ArrayList<Int>()
      for (g in s.split(':')) {
        if (g.isEmpty() || g.length > 4) return null
        out.add(g.toInt(16))
      }
      return out
    }
    val pieces = IntArray(8)
    if (dbl >= 0) {
      val head = groups(lower.substring(0, dbl)) ?: return null
      val tail = groups(lower.substring(dbl + 2)) ?: return null
      if (head.size + tail.size > 7) return null
      head.forEachIndexed { i, v -> pieces[i] = v }
      tail.forEachIndexed { i, v -> pieces[8 - tail.size + i] = v }
    } else {
      val all = groups(lower) ?: return null
      if (all.size != 8) return null
      all.forEachIndexed { i, v -> pieces[i] = v }
    }
    // 가장 긴 0 묶음(2개 이상, 같으면 앞의 것)
    var compress = -1
    var bestLen = 1
    var i = 0
    while (i < 8) {
      if (pieces[i] == 0) {
        var j = i
        while (j < 8 && pieces[j] == 0) j++
        if (j - i > bestLen) {
          bestLen = j - i
          compress = i
        }
        i = j
      } else {
        i++
      }
    }
    val sb = StringBuilder()
    var ignore0 = false
    for (k in 0 until 8) {
      if (ignore0 && pieces[k] == 0) continue
      ignore0 = false
      if (compress == k) {
        sb.append(if (k == 0) "::" else ":")
        ignore0 = true
        continue
      }
      sb.append(Integer.toHexString(pieces[k]))
      if (k != 7) sb.append(':')
    }
    return sb.toString()
  }

  private fun normalizePath(path: String): String? {
    if (path.isEmpty()) return ""
    if (!PATH_CHAR_RE.matches(path.replace(Regex("%[0-9A-Fa-f]{2}"), ""))) return null
    for (seg in path.split('/')) {
      val s = seg.lowercase(Locale.ROOT).replace("%2e", ".")
      if (s == "." || s == "..") return null
    }
    return path.trimEnd('/')
  }

  // ── 주소 계산 ──

  private val CHAT_PATH = mapOf(
    "anthropic" to "/messages",
    "openai-compatible" to "/chat/completions",
    "openai-responses" to "/responses",
    "openrouter" to "/chat/completions",
  )

  private val MODEL_NAME_RE = Regex("^[A-Za-z0-9._-]{1,200}$")
  private val DOTS_RE = Regex("^\\.+$")

  /** agentChatModelPathName */
  fun modelPathName(raw: Any?): String? {
    if (raw !is String) return null
    val name = jsTrim(raw).removePrefix("models/")
    if (!MODEL_NAME_RE.matches(name) || DOTS_RE.matches(name)) return null
    return name
  }

  /** agentChatEndpoint. Vertex 와 쓸 수 없는 Gemini 모델 이름은 null. */
  fun chatEndpoint(provider: String, baseUrl: String, model: Any?, stream: Boolean): String? {
    val root = baseUrl.trimEnd('/')
    if (provider == "vertex") return null
    if (provider == "gemini") {
      val name = modelPathName(model) ?: return null
      return "$root/models/$name:" + (if (stream) "streamGenerateContent?alt=sse" else "generateContent")
    }
    val suffix = CHAT_PATH[provider] ?: CHAT_PATH.getValue("openai-compatible")
    return if (root.endsWith(suffix)) root else "$root$suffix"
  }

  /** agentChatModelsEndpoint */
  fun modelsEndpoint(provider: String, baseUrl: String): String {
    var root = baseUrl.trimEnd('/')
    if (provider == "gemini" || provider == "vertex") return "$root/models?pageSize=1000"
    val suffix = CHAT_PATH[provider] ?: CHAT_PATH.getValue("openai-compatible")
    if (root.endsWith(suffix)) root = root.substring(0, root.length - suffix.length)
    return if (provider == "anthropic") "$root/models?limit=1000" else "$root/models"
  }

  /** agentChatAuthHeader(이름은 소문자). 키가 없으면 null. */
  fun authHeader(provider: String, apiKey: String): Pair<String, String>? {
    if (apiKey.isEmpty()) return null
    return when (provider) {
      "anthropic" -> "x-api-key" to apiKey
      "gemini" -> "x-goog-api-key" to apiKey
      else -> "authorization" to "Bearer $apiKey"
    }
  }

  /**
   * filterAgentChatHeaders. 입력은 (이름, 값) 의 순서 있는 목록(같은 이름이 둘이면 뒤의 것) — null = 객체가 아님.
   * 결과는 넣은 순서를 지킨다.
   */
  fun filterHeaders(entries: List<Pair<String, Any?>>?): LinkedHashMap<String, String> {
    val out = LinkedHashMap<String, String>()
    if (entries == null) return out
    for ((rawName, rawValue) in entries) {
      val name = jsTrim(rawName).lowercase(Locale.ROOT)
      if (name !in ALLOWED_HEADERS) continue
      if (rawValue !is String) continue
      val value = jsTrim(rawValue)
      if (value.isEmpty() || value.length > 200 || value.contains('\r') || value.contains('\n')) continue
      out[name] = value
    }
    return out
  }

  // ── Vertex AI ──

  private val LOCATION_RE = Regex("^[a-z][a-z0-9-]{0,39}$")
  private val PROJECT_RE = Regex("^[a-z0-9][a-z0-9.:-]{2,61}[a-z0-9]$")
  private val EMAIL_RE =
    Regex("^[^\\s\\u00A0\\u1680\\u2000-\\u200A\\u2028\\u2029\\u202F\\u205F\\u3000\\uFEFF@\"<>]{1,200}@[a-z0-9.-]{1,200}$")
  private val PEM_RE = Regex("-----BEGIN (RSA )?PRIVATE KEY-----[\\s\\S]+-----END (RSA )?PRIVATE KEY-----")
  private val KEY_ID_RE = Regex("^[A-Za-z0-9_-]{1,100}$")

  /** normalizeAgentChatVertexLocation. 없음(null)과 빈 글은 기본값, 맞지 않으면 null. */
  fun normalizeVertexLocation(raw: Any?): String? {
    if (raw == null || raw == JSONObject.NULL) return VERTEX_DEFAULT_LOCATION
    if (raw !is String) return null
    val v = jsTrim(raw).lowercase(Locale.ROOT)
    if (v.isEmpty()) return VERTEX_DEFAULT_LOCATION
    return if (LOCATION_RE.matches(v) && !v.endsWith("-")) v else null
  }

  fun isProjectId(v: Any?): Boolean = v is String && PROJECT_RE.matches(v) && !v.contains("..")

  private fun vertexHost(location: String): String = when (location) {
    "global" -> "aiplatform.googleapis.com"
    "us", "eu" -> "aiplatform.$location.rep.googleapis.com"
    else -> "$location-aiplatform.googleapis.com"
  }

  /** agentChatVertexEndpoint */
  fun vertexEndpoint(projectId: Any?, location: Any?, model: Any?, stream: Boolean): String? {
    val loc = normalizeVertexLocation(location)
    val name = modelPathName(model)
    if (!isProjectId(projectId) || loc == null || name == null) return null
    val method = if (stream) "streamGenerateContent?alt=sse" else "generateContent"
    return "https://${vertexHost(loc)}/v1/projects/$projectId/locations/$loc/publishers/google/models/$name:$method"
  }

  data class VertexKey(val projectId: String, val clientEmail: String, val privateKey: String, val privateKeyId: String)

  /** parseAgentChatVertexKey. token_uri 등 나머지 칸은 읽지 않는다. */
  fun parseVertexKey(text: Any?): VertexKey? {
    if (text !is String || jsTrim(text).isEmpty() || text.length > VERTEX_KEY_MAX) return null
    val json = try {
      JSONObject(text.removePrefix("﻿"))
    } catch (e: Exception) {
      return null
    }
    if (json.opt("type") != "service_account") return null
    val projectId = json.opt("project_id")
    val clientEmail = json.opt("client_email")
    val privateKey = json.opt("private_key")
    if (!isProjectId(projectId)) return null
    if (clientEmail !is String || !EMAIL_RE.matches(clientEmail)) return null
    if (privateKey !is String || privateKey.length > 8192 || !PEM_RE.containsMatchIn(privateKey)) return null
    val rawId = json.opt("private_key_id")
    val keyId = if (rawId is String && KEY_ID_RE.matches(rawId)) rawId else ""
    return VertexKey(projectId as String, clientEmail, privateKey, keyId)
  }

  /** encodeAgentChatVertexKey — 쓰는 칸만 담은 한 줄 JSON */
  fun encodeVertexKey(key: VertexKey): String =
    "{\"type\":\"service_account\",\"project_id\":${jsonQuote(key.projectId)}," +
      "\"private_key_id\":${jsonQuote(key.privateKeyId)},\"private_key\":${jsonQuote(key.privateKey)}," +
      "\"client_email\":${jsonQuote(key.clientEmail)}}"

  /** PKCS#1 RSAPrivateKey DER 를 PKCS#8 PrivateKeyInfo 로 감싼다(BEGIN RSA PRIVATE KEY 용). */
  fun wrapPkcs1(pkcs1: ByteArray): ByteArray {
    val version = byteArrayOf(0x02, 0x01, 0x00)
    // SEQUENCE { OID 1.2.840.113549.1.1.1, NULL }
    val algId = byteArrayOf(
      0x30, 0x0d, 0x06, 0x09, 0x2a, 0x86.toByte(), 0x48, 0x86.toByte(), 0xf7.toByte(), 0x0d, 0x01, 0x01, 0x01, 0x05, 0x00,
    )
    val octet = derTag(0x04, pkcs1)
    return derTag(0x30, version + algId + octet)
  }

  private fun derTag(tag: Int, content: ByteArray): ByteArray {
    val len = content.size
    val lenBytes = when {
      len < 0x80 -> byteArrayOf(len.toByte())
      len < 0x100 -> byteArrayOf(0x81.toByte(), len.toByte())
      len < 0x10000 -> byteArrayOf(0x82.toByte(), (len shr 8).toByte(), len.toByte())
      else -> byteArrayOf(0x83.toByte(), (len shr 16).toByte(), (len shr 8).toByte(), len.toByte())
    }
    return byteArrayOf(tag.toByte()) + lenBytes + content
  }

  // ── 요청 입력 ──

  /** clampAgentChatTimeout — 숫자가 아니면 기본값 */
  fun clampTimeout(raw: Any?): Long {
    val d = (raw as? Number)?.toDouble() ?: return TIMEOUT_MS
    if (d.isNaN() || d.isInfinite()) return TIMEOUT_MS
    return minOf(TIMEOUT_MAX_MS, maxOf(TIMEOUT_MIN_MS, Math.round(d)))
  }

  fun validRequestId(v: Any?): Boolean = v is String && v.isNotEmpty() && v.length <= REQUEST_ID_MAX

  /** cleanKey·cleanModelsKey — 없음 = '', 틀리면 null */
  fun cleanKey(raw: Any?): String? {
    if (raw == null) return ""
    if (raw !is String) return null
    val v = jsTrim(raw)
    if (v.length > KEY_MAX || hasControl(v)) return null
    return v
  }

  fun validProfileId(v: Any?): Boolean = v is String && v.isNotEmpty() && v.length <= PROFILE_ID_MAX && !hasControl(v)

  /** cleanModel — 1~200자(앞뒤 공백 뗌) */
  fun cleanModel(raw: Any?): String? {
    if (raw !is String) return null
    val v = jsTrim(raw)
    return if (v.length in 1..MODEL_MAX) v else null
  }

  private val HTTP_DATE: ThreadLocal<SimpleDateFormat> = object : ThreadLocal<SimpleDateFormat>() {
    override fun initialValue() = SimpleDateFormat("EEE, dd MMM yyyy HH:mm:ss zzz", Locale.US).apply {
      timeZone = TimeZone.getTimeZone("GMT")
      isLenient = false
    }
  }

  /** parseRetryAfter — 초 또는 HTTP 날짜 → ms(상한 5분). 해석 못 하면 null. */
  fun parseRetryAfter(value: String?, now: Long): Long? {
    if (value == null) return null
    val v = jsTrim(value)
    if (v.isEmpty()) return null
    val ms: Long = if (v.all { it in '0'..'9' }) {
      if (v.length > 12) RETRY_AFTER_MAX_MS else v.toLong() * 1000
    } else {
      val at = try {
        HTTP_DATE.get()!!.parse(v)?.time
      } catch (e: ParseException) {
        null
      } ?: return null
      maxOf(0L, at - now)
    }
    return minOf(ms, RETRY_AFTER_MAX_MS)
  }

  // ── 오류 글 가리기(redactAgentChatMessage) ──

  private val REDACT_RULES = listOf(
    Regex("(sk-[A-Za-z0-9_-]{8})[A-Za-z0-9_-]{8,}") to "$1[REDACTED]",
    Regex("(AIza[A-Za-z0-9_-]{4})[A-Za-z0-9_-]{16,}") to "$1[REDACTED]",
    Regex("(xai-[A-Za-z0-9_-]{4})[A-Za-z0-9_-]{12,}") to "$1[REDACTED]",
    Regex("(ya29\\.[A-Za-z0-9_-]{4})[A-Za-z0-9._-]{12,}") to "$1[REDACTED]",
    Regex("-----BEGIN [A-Z ]*PRIVATE KEY-----[\\s\\S]*?(-----END [A-Z ]*PRIVATE KEY-----|\\z)") to "[REDACTED]",
  )

  fun redact(message: String, secret: String? = null): String {
    var out = message
    if (secret != null && secret.length >= 6) out = out.replace(secret, "[REDACTED]")
    for ((re, rep) in REDACT_RULES) out = re.replace(out, rep)
    return if (out.length > 500) out.substring(0, 500) + "…" else out
  }

  // ── 키 이어받기(saveState) ──

  /** 키가 묶인 것 — 형식과 주소 */
  data class KeyBinding(val provider: String, val baseUrl: String)

  sealed class KeyDecision {
    /** 키 없음(버림) */
    object None : KeyDecision()

    /** 옛 키를 그대로 잇는다 */
    object Keep : KeyDecision()

    /** 새 키로 바꾼다 */
    data class Set(val key: String) : KeyDecision()
  }

  /**
   * 저장 한 번의 키 처리. 결과에는 next 의 id 만 든다(next 에 없는 id 의 키는 버려진다).
   * 우선순위: setKeys(빈 글이 아닌 것) > clearKeys > 옛 키 이어받기(같은 id 의 형식과 주소가 둘 다 같을 때만).
   */
  fun decideKeys(
    prev: Map<String, KeyBinding>,
    prevWithKey: kotlin.collections.Set<String>,
    next: Map<String, KeyBinding>,
    setKeys: Map<String, String>,
    clearKeys: kotlin.collections.Set<String>,
  ): Map<String, KeyDecision> {
    val out = LinkedHashMap<String, KeyDecision>()
    for ((id, binding) in next) {
      val given = setKeys[id]
      out[id] = when {
        !given.isNullOrEmpty() -> KeyDecision.Set(given)
        id in clearKeys -> KeyDecision.None
        id in prevWithKey && prev[id] == binding -> KeyDecision.Keep
        else -> KeyDecision.None
      }
    }
    return out
  }

  // ── 파일 경로 ──

  private val SEGMENT_RE = Regex("^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$")
  const val PATH_SEGMENTS_MAX = 3

  fun isPathSegment(s: String): Boolean = SEGMENT_RE.matches(s) && s != ".."

  /** files/ 아래 상대 경로 → 마디 목록. allowRoot = 빈 글을 뿌리로 받는다. 맞지 않으면 null. */
  fun pathSegments(raw: Any?, allowRoot: Boolean = false): List<String>? {
    if (raw !is String) return null
    if (raw.isEmpty()) return if (allowRoot) emptyList() else null
    val parts = raw.split('/')
    if (parts.size > PATH_SEGMENTS_MAX) return null
    if (parts.any { !isPathSegment(it) }) return null
    return parts
  }

  // ── UTF-8 을 조각마다 풀기(글자가 조각 경계에서 깨지지 않게) ──

  /** TextDecoder('utf-8') 처럼 맨 앞의 BOM 은 떼고, 잘못된 바이트는 U+FFFD 로 바꾼다. */
  class Utf8StreamDecoder {
    private val decoder = Charsets.UTF_8.newDecoder()
      .onMalformedInput(CodingErrorAction.REPLACE)
      .onUnmappableCharacter(CodingErrorAction.REPLACE)
    private var pending = ByteArray(0)
    private var first = true

    fun decode(bytes: ByteArray, len: Int = bytes.size): String = run(pending + bytes.copyOf(len), false)

    fun finish(): String = run(pending, true)

    private fun run(input: ByteArray, end: Boolean): String {
      val inBuf = ByteBuffer.wrap(input)
      val outBuf = CharBuffer.allocate(input.size + 2)
      decoder.decode(inBuf, outBuf, end)
      if (end) {
        decoder.flush(outBuf)
        decoder.reset()
      }
      pending = ByteArray(inBuf.remaining()).also { inBuf.get(it) }
      outBuf.flip()
      var text = outBuf.toString()
      if (first && text.isNotEmpty()) {
        first = false
        if (text[0] == '﻿') text = text.substring(1)
      }
      return text
    }
  }
}
