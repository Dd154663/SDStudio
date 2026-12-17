package io.sunho.SDStudio

import io.sunho.SDStudio.AgentChatCore.KeyBinding
import io.sunho.SDStudio.AgentChatCore.KeyDecision
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Test

// 대조 벡터(agentChatVectors.json — TypeScript 함수로 만든 기대값)를 Kotlin 쪽에서 확인한다.
// 같은 파일을 jest(src/shared/__tests__/agentChatNativeParity.test.ts)가 읽어 TypeScript 쪽을 확인한다.
class AgentChatCoreTest {
  private val vectors: JSONObject by lazy {
    val stream = javaClass.classLoader!!.getResourceAsStream("agentChatVectors.json")
    JSONObject(stream.bufferedReader(Charsets.UTF_8).use { it.readText() })
  }

  private fun nul(v: Any?): Any? = if (v == JSONObject.NULL) null else v

  private fun cases(name: String): List<JSONObject> {
    val arr = vectors.getJSONArray(name)
    return (0 until arr.length()).map { arr.getJSONObject(it) }
  }

  @Test
  fun vectorsMatchTypeScript() {
    for (c in cases("baseUrl")) {
      val input = nul(c.opt("input"))
      assertEquals("baseUrl $input", nul(c.opt("expected")), AgentChatCore.normalizeBaseUrl(input))
    }
    for (c in cases("endpoint")) {
      val got = AgentChatCore.chatEndpoint(
        c.getString("provider"),
        c.getString("baseUrl"),
        nul(c.opt("model")),
        c.optBoolean("stream", false),
      )
      assertEquals("endpoint $c", nul(c.opt("expected")), got)
    }
    for (c in cases("modelsEndpoint")) {
      assertEquals("models $c", c.getString("expected"), AgentChatCore.modelsEndpoint(c.getString("provider"), c.getString("baseUrl")))
    }
    for (c in cases("headers")) {
      val raw = nul(c.opt("pairs")) as JSONArray?
      val pairs = raw?.let { arr ->
        (0 until arr.length()).map { i ->
          val p = arr.getJSONArray(i)
          p.getString(0) to nul(p.opt(1))
        }
      }
      val expectedObj = c.getJSONObject("expected")
      val expected = expectedObj.keys().asSequence().associateWith { expectedObj.getString(it) }
      assertEquals("headers $raw", expected, AgentChatCore.filterHeaders(pairs).toMap())
    }
    for (c in cases("vertexEndpoint")) {
      val got = AgentChatCore.vertexEndpoint(
        nul(c.opt("projectId")),
        nul(c.opt("location")),
        nul(c.opt("model")),
        c.optBoolean("stream", false),
      )
      assertEquals("vertex $c", nul(c.opt("expected")), got)
    }
    for (c in cases("vertexKey")) {
      // 예제 파일에는 개인 키 머리글을 그대로 적지 않는다(자리표를 여기서 바꿔 넣는다)
      val word = listOf("PRIVATE", "KEY").joinToString(" ")
      val input = (c.opt("input") as? String)?.replace("<<PEM-BEGIN>>", "-----BEGIN $word-----")?.replace("<<PEM-END>>", "-----END $word-----")
      val k = AgentChatCore.parseVertexKey(input ?: c.opt("input"))
      val exp = nul(c.opt("expected")) as JSONObject?
      val expected = exp?.let { listOf(it.getString("projectId"), it.getString("clientEmail"), it.getString("privateKeyId")) }
      assertEquals("vertexKey", expected, k?.let { listOf(it.projectId, it.clientEmail, it.privateKeyId) })
    }
  }

  @Test
  fun keyCarryOverFollowsBinding() {
    val a = KeyBinding("anthropic", "https://api.anthropic.com/v1")
    val prev = mapOf("same" to a, "prov" to a, "url" to a, "clear" to a, "set" to a, "gone" to a)
    val prevWithKey = prev.keys
    val next = mapOf(
      "same" to a,
      "prov" to KeyBinding("openai-compatible", a.baseUrl),
      "url" to KeyBinding("anthropic", "https://proxy.example.com/v1"),
      "clear" to a,
      "set" to a,
      "new" to a,
    )
    val got = AgentChatCore.decideKeys(prev, prevWithKey, next, mapOf("set" to "sk-new", "clear" to ""), setOf("clear", "set"))
    assertEquals(
      mapOf(
        "same" to KeyDecision.Keep,
        "prov" to KeyDecision.None,
        "url" to KeyDecision.None,
        "clear" to KeyDecision.None,
        "set" to KeyDecision.Set("sk-new"),
        "new" to KeyDecision.None,
      ),
      got,
    )
  }
}
