package com.begent.ebookreader.data

import android.content.Context
import androidx.core.content.edit
import org.json.JSONArray

/**
 * AI 연동 설정과 레지스트리 (웹 public/ai.js 와 같은 규칙·같은 저장 이름).
 *  - 커넥터 방식(AIS): 내 Claude·ChatGPT·Gemini 앱으로 요청을 넘기면 그 AI 가 개인 ebook 커넥터(MCP)로 책을 읽는다
 *  - API 키 방식(API_AIS): 이 기기에 넣은 API 키로 앱이 직접 부른다 (키는 서버로 보내지 않는다)
 * 앱 안의 웹 화면(AI 연결·독서토론방)은 JS 브리지(AiBridge)로 이 저장소를 localStorage 대신 쓴다.
 * 그래서 웹의 "AI 연결" 에서 넣은 키·켠 AI 가 네이티브 리더의 "AI 에게 묻기" 에도 그대로 쓰인다.
 */
class ApiAi(
    val key: String, val name: String, val icon: String, val vendor: String, val keyHint: String, val keyUrl: String,
    /** (모델 ID, 설명, 토큰 100만 개당 입력/출력 가격) */
    val models: List<Triple<String, String, String>>,
    /** 질문 한 번 대략 비용 */
    val cost: Map<String, String>,
)

class ConnectorAi(
    val key: String, val name: String, val icon: String, val pkg: String, val web: String,
    /** 주소(?q=)로 질문을 채워 열 수 있나 */
    val prefill: Boolean,
    /** 쓰기 도구(add_comment)를 쓸 수 있나 */
    val write: Boolean = true,
)

object AiRegistry {
    // 모델 ID·가격: 웹(public/ai.js)과 같게. 바꿀 때는 각 회사 공식 문서로 먼저 확인하고 두 곳을 함께 고친다
    val API_AIS = listOf(
        ApiAi(
            "claude", "Claude", "🟠", "Anthropic", "sk-ant-...", "https://platform.claude.com/settings/keys",
            listOf(
                Triple("claude-sonnet-5-6", "Claude Sonnet 5.6 — 추천, 빠르고 똑똑함", "$2 / $10"),
                Triple("claude-haiku-5-5", "Claude Haiku 5.5 — 가장 저렴", "$0.10 / $0.50"),
                Triple("claude-opus-5-6", "Claude Opus 5.6 — 가장 똑똑함, 비쌈", "$4 / $20"),
            ),
            mapOf("claude-sonnet-5-6" to "약 20~30원", "claude-haiku-5-5" to "약 1~2원", "claude-opus-5-6" to "약 40~60원"),
        ),
        ApiAi(
            "chatgpt", "GPT", "🟢", "OpenAI", "sk-...", "https://platform.openai.com/api-keys",
            listOf(
                Triple("gpt-6.2-sol", "GPT-6.2 Sol — 추천, 빠르고 똑똑함", "$2 / $10"),
                Triple("gpt-6-luna", "GPT-6 Luna — 가장 저렴", "$0.10 / $0.50"),
                Triple("gpt-6.3-astra", "GPT-6.3 Astra — 가장 똑똑함, 비쌈", "$8 / $40"),
            ),
            mapOf("gpt-6.2-sol" to "약 20~30원", "gpt-6-luna" to "약 1~2원", "gpt-6.3-astra" to "약 80~120원"),
        ),
        ApiAi(
            "gemini", "Gemini", "🔵", "Google", "AIza...", "https://aistudio.google.com/apikey",
            listOf(
                Triple("gemini-helium", "Gemini Helium — 추천, 빠르고 똑똑함", "$1.50 / $7.50"),
                Triple("gemini-3.5-flash-lite", "Gemini 3.5 Flash-Lite — 가장 저렴", "$0.30 / $2.50"),
                Triple("gemini-4-carbon", "Gemini 4 Carbon — 가장 똑똑함, 비쌈", "$4 / $20"),
            ),
            mapOf("gemini-helium" to "약 15~25원", "gemini-3.5-flash-lite" to "약 5~8원", "gemini-4-carbon" to "약 40~60원"),
        ),
    )

    val AIS = listOf(
        ConnectorAi("claude", "Claude", "🟠", "com.anthropic.claude", "https://claude.ai/new", prefill = true),
        ConnectorAi("chatgpt", "ChatGPT", "🟢", "com.openai.chatgpt", "https://chatgpt.com/", prefill = true),
        ConnectorAi("gemini", "Gemini", "🔵", "com.google.android.apps.bard", "https://gemini.google.com/app", prefill = false),
    )

    fun api(k: String) = API_AIS.firstOrNull { it.key == k }
    fun ai(k: String) = AIS.firstOrNull { it.key == k }
}

class AiConfig(context: Context) {
    private val sp = context.getSharedPreferences("ai", Context.MODE_PRIVATE)

    // ----- 웹 브리지: 웹 localStorage 이름 중 AI 설정만 받는다 -----
    fun bridgeAllowed(name: String) = name in BRIDGE_NAMES || BRIDGE_PREFIXES.any { name.startsWith(it) && name.length > it.length }
    fun rawGet(name: String): String? = if (bridgeAllowed(name)) sp.getString(name, null) else null
    fun rawSet(name: String, value: String?) {
        if (!bridgeAllowed(name)) return
        sp.edit { if (value == null) remove(name) else putString(name, value.take(4000)) }
    }

    private fun list(name: String): List<String> =
        runCatching { JSONArray(sp.getString(name, "[]")).let { a -> (0 until a.length()).map { a.getString(it) } } }.getOrDefault(emptyList())
    private fun putList(name: String, v: List<String>) = sp.edit { putString(name, JSONArray(v).toString()) }

    // ----- API 키 방식 -----
    fun keyOf(p: String) = sp.getString("pe.apiKey.$p", null).orEmpty()
    fun modelOf(p: String): String {
        val ms = AiRegistry.api(p)?.models ?: return ""
        val m = sp.getString("pe.model.$p", null)
        return if (ms.any { it.first == m }) m!! else ms.first().first
    }
    val apiList get() = AiRegistry.API_AIS.map { it.key }.filter { keyOf(it).isNotBlank() }
    var api: String
        get() = apiList.let { l -> sp.getString("pe.apiAi", null)?.takeIf { it in l } ?: l.firstOrNull() ?: "claude" }
        set(v) = sp.edit { putString("pe.apiAi", v) }

    // ----- 커넥터 방식 -----
    var provider: String
        get() = sp.getString("pe.ai", null)?.takeIf { AiRegistry.ai(it) != null } ?: "claude"
        set(v) {
            sp.edit { putString("pe.ai", v) }
            if (v !in enabled) enabled = enabled + v
        }
    var enabled: List<String>
        get() = list("pe.ais").filter { AiRegistry.ai(it) != null }.ifEmpty { listOf(provider) }
        set(v) {
            val keep = AiRegistry.AIS.map { it.key }.filter { it in v }
            putList("pe.ais", keep)
            if (keep.isNotEmpty() && provider !in keep) sp.edit { putString("pe.ai", keep.first()) }
        }
    /** 커넥터가 연결된 AI (서버 /api/ai/grants 의 connected) */
    var connected: List<String>
        get() = list("pe.aisConnected")
        set(v) = putList("pe.aisConnected", v)
    /** 대리 커넥터 계정을 쓸 때 내 아이디 */
    var forUser: String
        get() = sp.getString("pe.connectorFor", null).orEmpty()
        set(v) = sp.edit { if (v.isBlank()) remove("pe.connectorFor") else putString("pe.connectorFor", v) }

    fun linked(k: String) = k in connected

    /** 연결된 AI 를 처음 보면 쓰는 AI 에 더한다 (사용자가 끈 것은 다시 켜지 않음). 새로 켠 것을 돌려준다 */
    fun syncConnected(keys: List<String>): List<String> {
        connected = keys
        val seen = list("pe.aisSeen")
        val fresh = keys.filter { AiRegistry.ai(it) != null && it !in seen }
        if (fresh.isEmpty()) return emptyList()
        val before = enabled
        val had = sp.contains("pe.ais")
        val base = if (had || provider in keys) before else emptyList()
        enabled = base + fresh
        putList("pe.aisSeen", seen + fresh)
        return fresh.filter { it !in before }
    }

    /** 요청 글 끝에 내 아이디 (AI 가 MCP 도구에 user 로 넘긴다) */
    fun withMyId(prompt: String, linked: Boolean): String {
        val id = forUser
        return if (id.isNotBlank() && linked) "$prompt\n\n[개인 ebook 아이디: $id] 개인 ebook 커넥터 도구를 부를 때마다 user:\"$id\" 를 꼭 넣어 줘." else prompt
    }

    private companion object {
        val BRIDGE_NAMES = setOf("pe.ai", "pe.ais", "pe.aisSeen", "pe.aisConnected", "pe.connectorFor", "pe.apiAi")
        val BRIDGE_PREFIXES = listOf("pe.apiKey.", "pe.model.", "pe.pasteHint.")
    }
}
