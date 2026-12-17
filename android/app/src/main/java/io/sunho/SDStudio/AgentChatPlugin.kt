package io.sunho.SDStudio

// AI 에이전트 앱 안 대화(Android) — 키 보관과 전송 플러그인 「AgentChat」.
//
// PC 에서는 main 프로세스가 맡는 일(src/main/agentChat/keyVault.ts·transport.ts·vertexAuth.ts)을 옮긴 것이다.
// 계약 원본은 guides/plans/2026-12-17-agent-android.md 「네이티브 플러그인 계약」, 순수 규칙은 AgentChatCore.kt.
//
// 지킬 것(바꾸지 않는다):
// - 키, 암호문, 구글 출입증, 그것에서 나온 어떤 값도 JS 로 돌려주지 않는다. loadState·saveState 는 프로필마다 참과 거짓만.
// - request 는 JS 에서 주소를 받지 않는다. 주소는 state.json 에 저장된 묶음(형식, 주소, 모델, 위치)과
//   Vertex 는 저장된 키 안의 프로젝트 ID 로만 계산한다. models 는 (형식, 주소)를 받되 저장된 키는
//   그 프로필의 형식과 주소가 같을 때만 싣는다.
// - 헤더는 허용 목록만, 인증 헤더는 여기서 붙인다. 키는 주소에 넣지 않는다. 리다이렉트를 따라가지 않는다.
// - Logcat 에는 실패 종류와 상태 코드만 남긴다(키, 헤더, 본문, 주소, 호출 인자 없음).
// - Vertex 출입증 주소는 고정 상수다(키 파일의 token_uri 는 읽지 않는다). 출입증은 메모리에만, 만료 1분 전 갱신, 401 이면 버림.
// - 키는 AndroidKeyStore 의 열쇠로 암호화한다(AgentChatKeyCipher). API 23 미만에서는 기능이 없다.
// - 모든 메서드는 이 플러그인의 실행기에서 돈다(긴 스트리밍 중에도 cancel 과 다른 플러그인이 돌게).

import android.os.Build
import android.util.Base64
import android.util.Log
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import okhttp3.Call
import okhttp3.FormBody
import okhttp3.Headers
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.io.IOException
import java.io.InputStream
import java.io.InterruptedIOException
import java.security.KeyFactory
import java.security.MessageDigest
import java.security.Signature
import java.security.spec.PKCS8EncodedKeySpec
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import java.util.concurrent.ScheduledExecutorService
import java.util.concurrent.TimeUnit

@CapacitorPlugin(name = "AgentChat")
class AgentChatPlugin : Plugin() {
  companion object {
    private const val TAG = "AgentChat"
    private const val DIR = "agent-chat"
    private const val STATE_FILE = "state.json"
    private const val FILES_DIR = "files"
    /** state.json 의 data(화면이 맡긴 글) 상한(글자) */
    private const val DATA_MAX = 4 * 1024 * 1024
    /** 파일 메서드의 쓰기 상한(바이트) */
    private const val FILE_WRITE_MAX = 64 * 1024 * 1024
    private const val TOKEN_RESPONSE_MAX = 64 * 1024
    private const val ASSERTION_LIFETIME_S = 3600L
    private const val EXPIRY_MARGIN_MS = 60_000L
    private const val READ_BUFFER = 64 * 1024
  }

  private val core = AgentChatCore
  private val executor: ExecutorService = Executors.newCachedThreadPool()
  private val timer: ScheduledExecutorService = Executors.newSingleThreadScheduledExecutor()

  // 리다이렉트를 따라가지 않는다(인증 헤더나 서명이 다른 호스트로 넘어가지 않게). 시간 제한은 호출마다 다시 정한다.
  private val client: OkHttpClient = OkHttpClient.Builder()
    .followRedirects(false)
    .followSslRedirects(false)
    .retryOnConnectionFailure(false)
    .build()

  private val available: Boolean = Build.VERSION.SDK_INT >= 23

  // API 23 미만에서는 만들지 않는다(KeyGenParameterSpec 등이 없다)
  private val keyCipher: AgentChatKeyCipher? by lazy {
    if (Build.VERSION.SDK_INT >= 23) AgentChatKeyCipher() else null
  }

  // ── 상태(state.json) ──

  /** 키가 묶인 저장 기록. key = 암호문(없으면 null) */
  private data class Binding(
    val provider: String,
    val baseUrl: String,
    val model: String,
    val location: String?,
    val key: String?,
  )

  private class StoredState(val data: String?, val profiles: Map<String, Binding>)

  private val stateLock = Any()
  private val fileLock = Any()
  @Volatile private var state: StoredState? = null

  private fun baseDir(): File = File(context.noBackupFilesDir, DIR)
  private fun stateFile(): File = File(baseDir(), STATE_FILE)
  private fun filesRoot(): File = File(baseDir(), FILES_DIR)

  /** 처음 부를 때 읽는다. 복호화되지 않는 키는 버린다(파일은 다음 저장 때 고쳐진다). */
  private fun currentState(): StoredState {
    state?.let { return it }
    synchronized(stateLock) {
      state?.let { return it }
      val loaded = readStateFile()
      state = loaded
      return loaded
    }
  }

  private fun readStateFile(): StoredState {
    val f = stateFile()
    if (!f.exists()) return StoredState(null, emptyMap())
    val root = try {
      JSONObject(f.readText(Charsets.UTF_8))
    } catch (e: Exception) {
      // 읽지 못한 파일은 옆으로 치워 두고 빈 상태로 시작한다(덮어써서 잃지 않게)
      Log.w(TAG, "상태 파일을 읽지 못함")
      try {
        f.renameTo(File(baseDir(), "state.broken.json"))
      } catch (_: Exception) {
      }
      return StoredState(null, emptyMap())
    }
    val data = root.opt("data") as? String
    val profiles = LinkedHashMap<String, Binding>()
    val obj = root.optJSONObject("profiles")
    if (obj != null) {
      for (id in obj.keys()) {
        val p = obj.optJSONObject(id) ?: continue
        val b = bindingFrom(id, p) ?: continue
        val key = (p.opt("key") as? String)?.takeIf { it.isNotEmpty() && decryptOrNull(it) != null }
        profiles[id] = b.copy(key = key)
      }
    }
    return StoredState(data, profiles)
  }

  /** 저장된 기록 하나를 읽는다(규칙에 맞지 않으면 null). */
  private fun bindingFrom(id: String, p: JSONObject): Binding? {
    if (!core.validProfileId(id)) return null
    val provider = p.opt("provider")
    if (!core.isProviderKind(provider)) return null
    provider as String
    val baseUrl = p.opt("baseUrl") as? String ?: return null
    if (!validBaseUrl(provider, baseUrl)) return null
    val model = core.cleanModel(p.opt("model")) ?: return null
    val location = if (provider == "vertex") core.normalizeVertexLocation(nul(p.opt("location"))) ?: return null else null
    return Binding(provider, baseUrl, model, location, null)
  }

  private fun validBaseUrl(provider: String, baseUrl: String): Boolean =
    if (provider == "vertex") baseUrl == AgentChatCore.VERTEX_BASE_URL else core.normalizeBaseUrl(baseUrl) == baseUrl

  private fun writeStateFile(next: StoredState) {
    val root = JSONObject()
    root.put("v", 1)
    root.put("data", next.data ?: "")
    val profiles = JSONObject()
    for ((id, b) in next.profiles) {
      val p = JSONObject()
      p.put("provider", b.provider)
      p.put("baseUrl", b.baseUrl)
      p.put("model", b.model)
      if (b.location != null) p.put("location", b.location)
      if (b.key != null) p.put("key", b.key)
      profiles.put(id, p)
    }
    root.put("profiles", profiles)
    atomicWrite(stateFile(), root.toString().toByteArray(Charsets.UTF_8))
  }

  private fun decryptOrNull(stored: String): String? = try {
    keyCipher?.decrypt(stored)
  } catch (e: Exception) {
    null
  }

  /** 요청에 실을 평문 키(없거나 풀리지 않으면 '') — 이 파일 안에서만 쓴다. */
  private fun keyOf(b: Binding?): String = b?.key?.let { decryptOrNull(it) } ?: ""

  // ── 공용 도우미 ──

  /** JSONObject.NULL 을 null 로 */
  private fun nul(v: Any?): Any? = if (v == JSONObject.NULL) null else v

  private fun runAsync(call: PluginCall, body: () -> Unit) {
    try {
      executor.execute {
        try {
          body()
        } catch (e: Throwable) {
          // 예외 글에는 인자가 섞일 수 있어 종류만 남긴다
          Log.w(TAG, "처리 중 예외: ${e.javaClass.simpleName}")
          call.reject("처리하지 못했습니다.", "IO")
        }
      }
    } catch (e: Exception) {
      call.reject("처리하지 못했습니다.", "IO")
    }
  }

  private fun rejectUnavailable(call: PluginCall) = call.reject(AgentChatCore.Text.unavailable, "UNAVAILABLE")

  // ── 메서드: 상태와 키 ──

  @PluginMethod
  fun status(call: PluginCall) {
    runAsync(call) { call.resolve(JSObject().put("available", available)) }
  }

  @PluginMethod
  fun loadState(call: PluginCall) {
    if (!available) return rejectUnavailable(call)
    runAsync(call) {
      val s = currentState()
      val ret = JSObject()
      ret.put("data", s.data ?: JSONObject.NULL)
      ret.put("keys", keysOf(s))
      call.resolve(ret)
    }
  }

  private fun keysOf(s: StoredState): JSObject {
    val keys = JSObject()
    for ((id, b) in s.profiles) keys.put(id, b.key != null)
    return keys
  }

  private class InvalidInput : Exception()

  @PluginMethod
  fun saveState(call: PluginCall) {
    if (!available) return rejectUnavailable(call)
    runAsync(call) {
      synchronized(stateLock) {
        val prev = currentState()
        val next = try {
          buildNextState(call.data, prev)
        } catch (e: InvalidInput) {
          call.reject("받을 수 없는 값입니다.", "INVALID")
          return@runAsync
        }
        if (next == null) {
          call.reject("키를 암호화하지 못했습니다.", "IO")
          return@runAsync
        }
        try {
          writeStateFile(next)
        } catch (e: Exception) {
          Log.w(TAG, "상태 저장 실패")
          call.reject("저장하지 못했습니다.", "IO")
          return@runAsync
        }
        state = next
        call.resolve(JSObject().put("keys", keysOf(next)))
      }
    }
  }

  /** 입력을 검사해 다음 상태를 만든다. 받을 수 없는 값은 InvalidInput, 암호화 실패는 null. */
  private fun buildNextState(d: JSObject, prev: StoredState): StoredState? {
    val data = d.opt("data") as? String ?: throw InvalidInput()
    if (data.length > DATA_MAX) throw InvalidInput()
    val arr = d.opt("profiles") as? JSONArray ?: throw InvalidInput()
    if (arr.length() > AgentChatCore.MAX_PROFILES) throw InvalidInput()
    val next = LinkedHashMap<String, Binding>()
    for (i in 0 until arr.length()) {
      val p = arr.opt(i) as? JSONObject ?: throw InvalidInput()
      val id = p.opt("id")
      if (!core.validProfileId(id) || next.containsKey(id as String)) throw InvalidInput()
      next[id] = bindingFrom(id, p) ?: throw InvalidInput()
    }

    val setKeys = LinkedHashMap<String, String>()
    when (val raw = nul(d.opt("setKeys"))) {
      null -> {}
      is JSONObject -> for (id in raw.keys()) {
        val b = next[id] ?: throw InvalidInput()
        val value = raw.opt(id) as? String ?: throw InvalidInput()
        if (value.isEmpty()) continue
        if (b.provider == "vertex") {
          // JSON 키는 읽어서 쓰는 칸만 남긴 한 줄 글로 둔다(PC 의 encodeAgentChatVertexKey)
          val parsed = core.parseVertexKey(value) ?: throw InvalidInput()
          setKeys[id] = core.encodeVertexKey(parsed)
        } else {
          val clean = core.cleanKey(value) ?: throw InvalidInput()
          if (clean.isNotEmpty()) setKeys[id] = clean
        }
      }
      else -> throw InvalidInput()
    }
    val clearKeys = HashSet<String>()
    when (val raw = nul(d.opt("clearKeys"))) {
      null -> {}
      is JSONArray -> for (i in 0 until raw.length()) clearKeys.add(raw.opt(i) as? String ?: throw InvalidInput())
      else -> throw InvalidInput()
    }

    val decisions = core.decideKeys(
      prev = prev.profiles.mapValues { AgentChatCore.KeyBinding(it.value.provider, it.value.baseUrl) },
      prevWithKey = prev.profiles.filterValues { it.key != null }.keys,
      next = next.mapValues { AgentChatCore.KeyBinding(it.value.provider, it.value.baseUrl) },
      setKeys = setKeys,
      clearKeys = clearKeys,
    )
    val out = LinkedHashMap<String, Binding>()
    for ((id, b) in next) {
      val key = when (val decision = decisions[id]) {
        is AgentChatCore.KeyDecision.Set -> try {
          keyCipher?.encrypt(decision.key) ?: return null
        } catch (e: Exception) {
          return null
        }
        AgentChatCore.KeyDecision.Keep -> prev.profiles[id]?.key
        else -> null
      }
      out[id] = b.copy(key = key)
    }
    return StoredState(data, out)
  }

  // ── 메서드: 전송 ──

  /** AgentChatResponse */
  private sealed class Resp {
    data class Ok(val status: Int, val body: String, val retryAfterMs: Long?, val streamed: Boolean) : Resp()
    data class Fail(val reason: String, val message: String) : Resp()

    fun toJS(): JSObject {
      val o = JSObject()
      when (this) {
        is Ok -> {
          o.put("ok", true)
          o.put("status", status)
          o.put("body", body)
          if (retryAfterMs != null) o.put("retryAfterMs", retryAfterMs)
          if (streamed) o.put("streamed", true)
        }
        is Fail -> {
          o.put("ok", false)
          o.put("reason", reason)
          o.put("message", message)
        }
      }
      return o
    }
  }

  private fun fail(reason: String, message: String) = Resp.Fail(reason, message)
  private fun invalid() = fail("invalid-request", AgentChatCore.Text.invalidRequest)

  private fun logged(r: Resp): Resp {
    if (r is Resp.Fail) Log.w(TAG, "요청 실패: ${r.reason}")
    return r
  }

  private class InFlight {
    @Volatile var call: Call? = null
    @Volatile var cancelled = false
    @Volatile var timedOut = false

    fun attach(c: Call) {
      call = c
      if (cancelled || timedOut) c.cancel()
    }
  }

  private val inflight = ConcurrentHashMap<String, InFlight>()

  private class Plan(
    val requestId: String,
    val url: String,
    val method: String,
    val headers: Map<String, String>,
    val body: String?,
    val timeoutMs: Long,
    /** 오류 글에서 가릴 값 */
    val secret: String,
    val stream: Boolean,
    /** Vertex AI: 보내기 전에 출입증을 받는다 */
    val vertexKeyJson: String? = null,
  )

  @PluginMethod
  fun request(call: PluginCall) {
    if (!available) return call.resolve(fail("unavailable", AgentChatCore.Text.unavailable).toJS())
    runAsync(call) { call.resolve(safely { doRequest(call.data) }.toJS()) }
  }

  @PluginMethod
  fun models(call: PluginCall) {
    if (!available) return call.resolve(fail("unavailable", AgentChatCore.Text.unavailable).toJS())
    runAsync(call) { call.resolve(safely { doModels(call.data) }.toJS()) }
  }

  @PluginMethod
  fun cancel(call: PluginCall) {
    if (!available) return rejectUnavailable(call)
    runAsync(call) {
      val id = call.data.opt("requestId")
      if (id is String) {
        inflight[id]?.let {
          it.cancelled = true
          it.call?.cancel()
        }
      }
      call.resolve()
    }
  }

  private fun safely(block: () -> Resp): Resp = try {
    block()
  } catch (e: Exception) {
    Log.w(TAG, "전송 중 예외: ${e.javaClass.simpleName}")
    logged(fail("network", AgentChatCore.Text.network))
  }

  private fun doRequest(d: JSObject): Resp {
    val requestId = d.opt("requestId")
    if (!core.validRequestId(requestId)) return invalid()
    val profileId = d.opt("profileId")
    val body = d.opt("body")
    if (profileId !is String || body !is String) return invalid()
    if (body.length > AgentChatCore.BODY_MAX) return fail("too-large", AgentChatCore.Text.tooLargeRequest)
    val binding = currentState().profiles[profileId] ?: return fail("no-profile", AgentChatCore.Text.noProfile)
    val key = keyOf(binding)
    val timeoutMs = core.clampTimeout(nul(d.opt("timeoutMs")))
    val stream = d.opt("stream") == true
    requestId as String

    if (binding.provider == "vertex") {
      // 키(JSON)는 싣지 않는다. 화면이 준 헤더도 쓰지 않는다.
      val creds = core.parseVertexKey(key) ?: return fail("invalid-request", AgentChatCore.Text.vertexNoKey)
      val url = core.vertexEndpoint(creds.projectId, binding.location, binding.model, stream)
        ?: return fail("invalid-request", AgentChatCore.Text.invalidModel)
      return send(Plan(requestId, url, "POST", emptyMap(), body, timeoutMs, "", stream, vertexKeyJson = key))
    }
    val headers = LinkedHashMap<String, String>(core.filterHeaders(headerEntries(d.opt("headers"))))
    core.authHeader(binding.provider, key)?.let { headers[it.first] = it.second }
    val url = core.chatEndpoint(binding.provider, binding.baseUrl, binding.model, stream)
      ?: return fail("invalid-request", AgentChatCore.Text.invalidModel)
    return send(Plan(requestId, url, "POST", headers, body, timeoutMs, key, stream))
  }

  /** JS 객체 → (이름, 값) 목록. 객체가 아니면 null. 값이 OkHttp 헤더로 실을 수 없는 글이면 뺀다. */
  private fun headerEntries(raw: Any?): List<Pair<String, Any?>>? {
    if (raw !is JSONObject) return null
    val out = ArrayList<Pair<String, Any?>>()
    for (name in raw.keys()) {
      val v = raw.opt(name)
      if (v is String && v.any { it != '\t' && (it.code < 0x20 || it.code > 0x7e) }) continue
      out.add(name to v)
    }
    return out
  }

  private fun doModels(d: JSObject): Resp {
    val requestId = d.opt("requestId")
    if (!core.validRequestId(requestId)) return invalid()
    val provider = d.opt("provider")
    if (!core.isProviderKind(provider)) return invalid()
    provider as String
    if (provider == "vertex") return fail("invalid-request", AgentChatCore.Text.vertexNoModels)
    val baseUrl = core.normalizeBaseUrl(d.opt("baseUrl")) ?: return invalid()
    val given = core.cleanKey(nul(d.opt("apiKey"))) ?: return invalid()
    val profileId = nul(d.opt("profileId"))
    if (profileId != null && profileId !is String) return invalid()

    var key = given
    if (key.isEmpty() && profileId is String && profileId.isNotEmpty()) {
      val b = currentState().profiles[profileId]
      // 키는 형식과 주소에 묶여 있다 — 같은 곳으로 갈 때만 등록된 키를 싣는다
      if (b != null && b.provider == provider && b.baseUrl == baseUrl) key = keyOf(b)
    }
    val headers = LinkedHashMap<String, String>()
    if (provider == "anthropic") headers["anthropic-version"] = AgentChatCore.ANTHROPIC_VERSION
    core.authHeader(provider, key)?.let { headers[it.first] = it.second }
    return send(
      Plan(
        requestId as String,
        core.modelsEndpoint(provider, baseUrl),
        "GET",
        headers,
        null,
        AgentChatCore.MODELS_TIMEOUT_MS,
        key,
        false,
      ),
    )
  }

  /** 리다이렉트 응답(출입증 받기에서) */
  private class RedirectException : IOException("redirect")

  /** 공용 송신 — 진행 중 표, 시간 제한(주고받기 전체), 리다이렉트 판정, 상한 읽기, 스트리밍. */
  private fun send(plan: Plan): Resp {
    val entry = InFlight()
    if (inflight.putIfAbsent(plan.requestId, entry) != null) {
      return fail("invalid-request", AgentChatCore.Text.duplicate)
    }
    val deadline = System.currentTimeMillis() + plan.timeoutMs
    val timerTask = timer.schedule(
      Runnable {
        entry.timedOut = true
        entry.call?.cancel()
      },
      plan.timeoutMs,
      TimeUnit.MILLISECONDS,
    )
    var secret = plan.secret

    fun failFromError(e: Exception): Resp = when {
      entry.cancelled -> fail("aborted", AgentChatCore.Text.aborted)
      entry.timedOut || e is InterruptedIOException -> fail("timeout", AgentChatCore.Text.timeout)
      e is RedirectException -> fail("network", AgentChatCore.Text.redirect)
      else -> {
        val msg = e.message
        val detail = if (!msg.isNullOrEmpty()) " ($msg)" else ""
        fail("network", core.redact("${AgentChatCore.Text.network}$detail", secret))
      }
    }

    try {
      val headers = LinkedHashMap(plan.headers)
      if (plan.vertexKeyJson != null) {
        val got = try {
          vertexToken(plan.vertexKeyJson, entry, deadline)
        } catch (e: IOException) {
          return logged(failFromError(e))
        }
        when (got) {
          is VertexToken.Failed -> {
            // 구글이 준 상태와 까닭을 제공자 오류 모양으로(화면의 형식 코드가 그대로 보인다)
            val err = JSONObject()
              .put("code", got.status)
              .put("message", AgentChatCore.Text.vertexAuthFailed(got.message))
              .put("status", "UNAUTHENTICATED")
            return Resp.Ok(got.status, JSONObject().put("error", err).toString(), null, false)
          }
          is VertexToken.Got -> {
            headers["authorization"] = "Bearer ${got.token}"
            secret = got.token
          }
        }
      }

      val builder = Request.Builder()
      try {
        builder.url(plan.url)
        val hb = Headers.Builder()
        for ((k, v) in headers) hb.add(k, v)
        builder.headers(hb.build())
      } catch (e: IllegalArgumentException) {
        // 헤더에 실을 수 없는 키(ASCII 밖 글자 등)
        return logged(invalid())
      }
      if (plan.method == "POST") {
        builder.post((plan.body ?: "").toByteArray(Charsets.UTF_8).toRequestBody("application/json".toMediaType()))
      } else {
        builder.get()
      }
      val call = newCall(builder.build(), deadline) ?: return logged(fail("timeout", AgentChatCore.Text.timeout))
      entry.attach(call)
      val res = try {
        call.execute()
      } catch (e: IOException) {
        return logged(failFromError(e))
      }
      res.use {
        val status = res.code
        if (status == 401 && plan.vertexKeyJson != null) invalidateToken(plan.vertexKeyJson)
        if (status in 300..399) return logged(fail("network", AgentChatCore.Text.redirect))
        val retryAfterMs = core.parseRetryAfter(res.header("retry-after"), System.currentTimeMillis())
        val type = res.header("content-type")?.trim()?.lowercase()
        val eventStream = type != null && type.startsWith("text/event-stream")
        if (plan.stream && status in 200..299 && eventStream) {
          val ok = try {
            readLimited(res, entry) { text ->
              try {
                notifyListeners("streamChunk", JSObject().put("requestId", plan.requestId).put("text", text))
              } catch (_: Exception) {
              }
            }
          } catch (e: IOException) {
            return logged(failFromError(e))
          }
          if (ok == null) return logged(fail("too-large", AgentChatCore.Text.tooLargeResponse))
          return Resp.Ok(status, "", retryAfterMs, true)
        }
        val text = try {
          readLimited(res, entry, null)
        } catch (e: IOException) {
          return logged(failFromError(e))
        } ?: return logged(fail("too-large", AgentChatCore.Text.tooLargeResponse))
        if (status < 200 || status >= 300) Log.w(TAG, "응답 상태 $status")
        return Resp.Ok(status, text, retryAfterMs, false)
      }
    } finally {
      timerTask.cancel(false)
      inflight.remove(plan.requestId, entry)
    }
  }

  /** 남은 시간으로 호출을 만든다(이미 지났으면 null). */
  private fun newCall(request: Request, deadline: Long): Call? {
    val remaining = deadline - System.currentTimeMillis()
    if (remaining <= 0) return null
    return client.newBuilder()
      .connectTimeout(remaining, TimeUnit.MILLISECONDS)
      .readTimeout(remaining, TimeUnit.MILLISECONDS)
      .writeTimeout(remaining, TimeUnit.MILLISECONDS)
      .callTimeout(remaining, TimeUnit.MILLISECONDS)
      .build()
      .newCall(request)
  }

  /**
   * 상한(누적 바이트)까지 읽는다. 넘으면 끊고 null.
   * onText 가 있으면 조각마다 UTF-8 로 풀어 넘기고 '' 를 돌려준다.
   */
  private fun readLimited(res: Response, entry: InFlight, onText: ((String) -> Unit)?): String? {
    val input: InputStream = res.body?.byteStream() ?: return ""
    val decoder = AgentChatCore.Utf8StreamDecoder()
    val collected = if (onText == null) ByteArrayOutputStream() else null
    val buf = ByteArray(READ_BUFFER)
    var total = 0L
    while (true) {
      val n = input.read(buf)
      if (n < 0) break
      if (n == 0) continue
      total += n
      if (total > AgentChatCore.RESPONSE_MAX) {
        entry.call?.cancel()
        return null
      }
      if (onText != null) {
        val text = decoder.decode(buf, n)
        if (text.isNotEmpty()) onText(text)
      } else {
        collected!!.write(buf, 0, n)
      }
    }
    if (onText != null) {
      val tail = decoder.finish()
      if (tail.isNotEmpty()) onText(tail)
      return ""
    }
    val all = collected!!.toByteArray()
    return decoder.decode(all) + decoder.finish()
  }

  // ── Vertex AI 출입증(vertexAuth.ts) ──

  private sealed class VertexToken {
    data class Got(val token: String) : VertexToken()
    data class Failed(val status: Int, val message: String) : VertexToken()
  }

  private class CachedToken(val token: String, val expiresAt: Long)

  private val tokenCache = ConcurrentHashMap<String, CachedToken>()

  private fun cacheKey(keyJson: String): String {
    val digest = MessageDigest.getInstance("SHA-256").digest(keyJson.toByteArray(Charsets.UTF_8))
    return digest.joinToString("") { String.format("%02x", it) }
  }

  private fun invalidateToken(keyJson: String) {
    tokenCache.remove(cacheKey(keyJson))
  }

  private fun base64url(bytes: ByteArray): String =
    Base64.encodeToString(bytes, Base64.URL_SAFE or Base64.NO_PADDING or Base64.NO_WRAP)

  private val pemBody = Regex("-----BEGIN (RSA )?PRIVATE KEY-----([\\s\\S]+?)-----END (RSA )?PRIVATE KEY-----")

  private fun signRs256(pem: String, data: ByteArray): ByteArray {
    val m = pemBody.find(pem) ?: throw IllegalArgumentException("pem")
    val der = Base64.decode(m.groupValues[2].filterNot { it.isWhitespace() }, Base64.DEFAULT)
    val pkcs8 = if (m.groupValues[1].isNotEmpty()) AgentChatCore.wrapPkcs1(der) else der
    val key = KeyFactory.getInstance("RSA").generatePrivate(PKCS8EncodedKeySpec(pkcs8))
    val sig = Signature.getInstance("SHA256withRSA")
    sig.initSign(key)
    sig.update(data)
    return sig.sign()
  }

  /** 출입증. 네트워크 오류·취소·리다이렉트는 IOException 으로 던진다(send 가 판정한다). */
  private fun vertexToken(keyJson: String, entry: InFlight, deadline: Long): VertexToken {
    val key = core.parseVertexKey(keyJson) ?: return VertexToken.Failed(400, AgentChatCore.Text.badKey)
    val id = cacheKey(keyJson)
    val now = System.currentTimeMillis()
    tokenCache[id]?.let { if (now < it.expiresAt - EXPIRY_MARGIN_MS) return VertexToken.Got(it.token) }

    val issuedAt = now / 1000
    val header = StringBuilder("{\"alg\":\"RS256\",\"typ\":\"JWT\"")
    if (key.privateKeyId.isNotEmpty()) header.append(",\"kid\":").append(AgentChatCore.jsonQuote(key.privateKeyId))
    header.append('}')
    val claims = "{\"iss\":${AgentChatCore.jsonQuote(key.clientEmail)}," +
      "\"scope\":${AgentChatCore.jsonQuote(AgentChatCore.VERTEX_SCOPE)}," +
      "\"aud\":${AgentChatCore.jsonQuote(AgentChatCore.VERTEX_TOKEN_URL)}," +
      "\"iat\":$issuedAt,\"exp\":${issuedAt + ASSERTION_LIFETIME_S}}"
    val unsigned = base64url(header.toString().toByteArray(Charsets.UTF_8)) + "." +
      base64url(claims.toByteArray(Charsets.UTF_8))
    val assertion = try {
      unsigned + "." + base64url(signRs256(key.privateKey, unsigned.toByteArray(Charsets.UTF_8)))
    } catch (e: Exception) {
      return VertexToken.Failed(400, AgentChatCore.Text.badSign)
    }

    val form = FormBody.Builder()
      .add("grant_type", "urn:ietf:params:oauth:grant-type:jwt-bearer")
      .add("assertion", assertion)
      .build()
    val request = Request.Builder().url(AgentChatCore.VERTEX_TOKEN_URL).post(form).build()
    val call = newCall(request, deadline) ?: throw InterruptedIOException("timeout")
    entry.attach(call)
    call.execute().use { res ->
      if (res.code in 300..399) throw RedirectException()
      val text = readCapped(res, TOKEN_RESPONSE_MAX)
      val json = try {
        JSONObject(text)
      } catch (e: Exception) {
        null
      }
      if (res.code < 200 || res.code >= 300) {
        val name = json?.opt("error") as? String ?: ""
        val detail = json?.opt("error_description") as? String ?: ""
        val message = listOf(name, detail).filter { it.isNotEmpty() }.joinToString(": ").ifEmpty { "HTTP ${res.code}" }
        return VertexToken.Failed(res.code, core.redact(message, assertion).take(300))
      }
      val token = json?.opt("access_token") as? String
      if (token.isNullOrEmpty()) return VertexToken.Failed(502, AgentChatCore.Text.badResponse)
      val rawLife = (json.opt("expires_in") as? Number)?.toDouble()
      val lifetime = if (rawLife != null && rawLife > 0 && !rawLife.isInfinite()) rawLife else ASSERTION_LIFETIME_S.toDouble()
      tokenCache[id] = CachedToken(token, System.currentTimeMillis() + (lifetime * 1000).toLong())
      return VertexToken.Got(token)
    }
  }

  /** 앞의 max 바이트까지만 읽어 글로(넘는 것은 버린다) */
  private fun readCapped(res: Response, max: Int): String {
    val input = res.body?.byteStream() ?: return ""
    val out = ByteArrayOutputStream()
    val buf = ByteArray(8192)
    while (out.size() < max) {
      val n = input.read(buf, 0, minOf(buf.size, max - out.size()))
      if (n < 0) break
      out.write(buf, 0, n)
    }
    return String(out.toByteArray(), Charsets.UTF_8)
  }

  override fun handleOnDestroy() {
    inflight.values.forEach {
      it.cancelled = true
      it.call?.cancel()
    }
    super.handleOnDestroy()
  }

  // ── 메서드: 전용 폴더 파일(files/ 아래) ──

  private fun fileOf(segments: List<String>): File {
    var f = filesRoot()
    for (s in segments) f = File(f, s)
    return f
  }

  /** 경로 검사 → 파일. 맞지 않으면 reject 하고 null. */
  private fun pathArg(call: PluginCall, name: String, allowRoot: Boolean = false): File? {
    val segs = AgentChatCore.pathSegments(call.data.opt(name), allowRoot)
    if (segs == null) {
      call.reject("경로가 올바르지 않습니다.", "INVALID")
      return null
    }
    return fileOf(segs)
  }

  private fun atomicWrite(target: File, bytes: ByteArray) {
    atomicWriteFrom(target) { it.write(bytes) }
  }

  private fun atomicWriteFrom(target: File, writer: (FileOutputStream) -> Unit) {
    if (target.isDirectory) throw IOException("dir")
    val parent = target.parentFile ?: throw IOException("parent")
    if (!parent.isDirectory && !parent.mkdirs()) throw IOException("mkdirs")
    val tmp = File(parent, ".${target.name}.${UUID.randomUUID()}.tmp")
    try {
      FileOutputStream(tmp).use {
        writer(it)
        it.fd.sync()
      }
      if (!tmp.renameTo(target)) throw IOException("rename")
    } finally {
      if (tmp.exists()) tmp.delete()
    }
  }

  private fun guarded(call: PluginCall, body: () -> Unit) {
    if (!available) return rejectUnavailable(call)
    runAsync(call) {
      try {
        body()
      } catch (e: IOException) {
        Log.w(TAG, "파일 처리 실패")
        call.reject("파일을 처리하지 못했습니다.", "IO")
      }
    }
  }

  @PluginMethod
  fun fileList(call: PluginCall) = guarded(call) {
    val dir = pathArg(call, "dir", allowRoot = true) ?: return@guarded
    val names = JSONArray()
    dir.list()?.filter { AgentChatCore.isPathSegment(it) }?.sorted()?.forEach { names.put(it) }
    call.resolve(JSObject().put("names", names))
  }

  @PluginMethod
  fun fileReadText(call: PluginCall) = guarded(call) {
    val f = pathArg(call, "path") ?: return@guarded
    val rawMax = nul(call.data.opt("maxBytes"))
    val maxBytes: Long? = when (rawMax) {
      null -> null
      is Number -> rawMax.toLong().takeIf { it > 0 && rawMax.toDouble() == it.toDouble() }
        ?: return@guarded call.reject("값이 올바르지 않습니다.", "INVALID")
      else -> return@guarded call.reject("값이 올바르지 않습니다.", "INVALID")
    }
    if (!f.isFile) return@guarded call.resolve(JSObject().put("text", JSONObject.NULL))
    val bytes = if (maxBytes == null) {
      f.readBytes()
    } else {
      FileInputStream(f).use { input ->
        val out = ByteArrayOutputStream()
        val buf = ByteArray(8192)
        while (out.size() < maxBytes) {
          val n = input.read(buf, 0, minOf(buf.size.toLong(), maxBytes - out.size()).toInt())
          if (n < 0) break
          out.write(buf, 0, n)
        }
        out.toByteArray()
      }
    }
    // 잘린 끝의 글자는 U+FFFD 로(너그럽게 푼다)
    call.resolve(JSObject().put("text", String(bytes, Charsets.UTF_8)))
  }

  @PluginMethod
  fun fileWriteText(call: PluginCall) = guarded(call) {
    val f = pathArg(call, "path") ?: return@guarded
    val text = call.data.opt("text") as? String ?: return@guarded call.reject("값이 올바르지 않습니다.", "INVALID")
    val bytes = text.toByteArray(Charsets.UTF_8)
    if (bytes.size > FILE_WRITE_MAX) return@guarded call.reject("너무 큽니다.", "TOO_LARGE")
    synchronized(fileLock) { atomicWrite(f, bytes) }
    call.resolve()
  }

  @PluginMethod
  fun fileReadBase64(call: PluginCall) = guarded(call) {
    val f = pathArg(call, "path") ?: return@guarded
    if (!f.isFile) return@guarded call.resolve(JSObject().put("data", JSONObject.NULL))
    call.resolve(JSObject().put("data", Base64.encodeToString(f.readBytes(), Base64.NO_WRAP)))
  }

  @PluginMethod
  fun fileWriteBase64(call: PluginCall) = guarded(call) {
    val f = pathArg(call, "path") ?: return@guarded
    val data = call.data.opt("data") as? String ?: return@guarded call.reject("값이 올바르지 않습니다.", "INVALID")
    // base64 는 4글자에 3바이트 — 디코드 전에 크기를 먼저 본다
    if (data.length.toLong() * 3 / 4 > FILE_WRITE_MAX + 3) return@guarded call.reject("너무 큽니다.", "TOO_LARGE")
    val bytes = try {
      Base64.decode(data, Base64.DEFAULT)
    } catch (e: IllegalArgumentException) {
      return@guarded call.reject("값이 올바르지 않습니다.", "INVALID")
    }
    if (bytes.size > FILE_WRITE_MAX) return@guarded call.reject("너무 큽니다.", "TOO_LARGE")
    synchronized(fileLock) { atomicWrite(f, bytes) }
    call.resolve()
  }

  /** 파일이면 그 파일을, 폴더면 그 안의 파일(한 층)을 복사한다. 원본이 없으면 NOT_FOUND. */
  @PluginMethod
  fun fileCopy(call: PluginCall) = guarded(call) {
    val from = pathArg(call, "from") ?: return@guarded
    val to = pathArg(call, "to") ?: return@guarded
    synchronized(fileLock) {
      when {
        from == to -> {}
        from.isFile -> copyFileAtomic(from, to)
        from.isDirectory -> {
          if (to.isFile) throw IOException("target")
          if (!to.isDirectory && !to.mkdirs()) throw IOException("mkdirs")
          from.listFiles()?.forEach { child ->
            if (child.isFile && AgentChatCore.isPathSegment(child.name)) copyFileAtomic(child, File(to, child.name))
          }
        }
        else -> return@guarded call.reject("원본이 없습니다.", "NOT_FOUND")
      }
    }
    call.resolve()
  }

  private fun copyFileAtomic(src: File, dst: File) {
    if (src.length() > FILE_WRITE_MAX) throw IOException("size")
    atomicWriteFrom(dst) { out -> FileInputStream(src).use { it.copyTo(out) } }
  }

  @PluginMethod
  fun fileRemove(call: PluginCall) = guarded(call) {
    val f = pathArg(call, "path") ?: return@guarded
    synchronized(fileLock) {
      if (f.isDirectory) return@guarded call.reject("폴더입니다.", "INVALID")
      if (f.exists() && !f.delete()) throw IOException("delete")
    }
    call.resolve()
  }

  @PluginMethod
  fun fileRemoveDir(call: PluginCall) = guarded(call) {
    val dir = pathArg(call, "dir") ?: return@guarded
    synchronized(fileLock) {
      if (dir.isFile) return@guarded call.reject("파일입니다.", "INVALID")
      if (dir.exists() && !dir.deleteRecursively()) throw IOException("delete")
    }
    call.resolve()
  }
}
