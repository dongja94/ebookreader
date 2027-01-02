package com.begent.ebookreader.net

import com.begent.ebookreader.data.AiRegistry
import com.begent.ebookreader.data.AppGraph
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withContext
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response
import org.json.JSONArray
import org.json.JSONObject
import java.io.IOException
import java.net.URLEncoder
import java.util.concurrent.TimeUnit

/**
 * API 키 방식: 이 기기에 넣은 키로 Claude·GPT·Gemini API 를 앱이 직접 부른다 (웹 public/ai.js 의 어댑터와 같은 규칙).
 * 모두 llm(p, system, text, onText) 하나로 부르고, 실패는 사람 말로 된 IOException 으로 던진다.
 */
object AiApi {
    data class Answer(val text: String, val model: String, val author: String)

    private val JSON = "application/json".toMediaType()
    // 답을 조금씩 받으므로 읽기 시간은 넉넉히
    private val client: OkHttpClient = Http.client.newBuilder().readTimeout(180, TimeUnit.SECONDS).build()

    private const val READER = "당신은 개인 ebook 독자와 함께 책을 읽는 친절한 독서 친구입니다. 한국어로, 짧은 문단으로 답하세요. " +
        "본문에 근거해 설명하고, 인용할 때는 짧게 따옴표로 씁니다. 독자가 아직 읽지 않은 뒷부분(결말 등)은 먼저 말하지 마세요. " +
        "마지막에 함께 생각해 볼 질문을 2~3개 던지세요. 마크다운 제목(#)은 쓰지 말고 목록(-)과 굵게(**)만 씁니다."

    fun label(p: String): String = "${AiRegistry.api(p)?.name ?: "AI"} (${AppGraph.ai.modelOf(p).removePrefix("claude-")})"

    /** 책의 한 부분으로 이야기하기 (본문을 담은 글). onText 는 지금까지 받은 전체 글 */
    suspend fun talk(p: String, prompt: String, onText: (String) -> Unit): Answer {
        val r = llm(p, READER, prompt, maxTokens = 4000, effort = "low", onText = onText)
        return Answer(r.first, r.second, label(p))
    }

    suspend fun llm(p: String, system: String, text: String, maxTokens: Int = 16000, effort: String = "medium", onText: ((String) -> Unit)? = null): Pair<String, String> =
        withContext(Dispatchers.IO) {
            val name = AiRegistry.api(p)?.name ?: "AI"
            val key = AppGraph.ai.keyOf(p)
            if (key.isBlank()) throw IOException("$name API 키가 없습니다. 내 정보 → AI 연결에서 넣어 주세요")
            val model = AppGraph.ai.modelOf(p)
            try {
                when (p) {
                    "claude" -> claude(key, model, system, text, maxTokens, effort, onText)
                    "chatgpt" -> openai(key, model, system, text, maxTokens, onText)
                    "gemini" -> gemini(key, model, system, text, maxTokens, onText)
                    else -> throw IOException("알 수 없는 AI 입니다")
                } to model
            } catch (e: IOException) {
                throw e
            } catch (e: kotlinx.coroutines.CancellationException) {
                throw e
            } catch (e: Exception) {
                throw IOException("$name API 오류: ${e.message}", e)
            }
        }

    private fun apiError(resp: Response, p: String): IOException {
        val name = AiRegistry.api(p)?.name ?: "AI"
        val body = runCatching { resp.body?.string().orEmpty() }.getOrDefault("")
        val msg = runCatching {
            val t = body.trim()
            val e = if (t.startsWith("[")) JSONArray(t).getJSONObject(0).optJSONObject("error") else JSONObject(t).optJSONObject("error")
            e?.optString("message").orEmpty()
        }.getOrDefault("")
        return IOException(
            when (resp.code) {
                401, 403 -> "$name API 키가 올바르지 않거나 쓸 수 없습니다. AI 연결에서 확인하세요 (${resp.code})"
                429 -> "$name: 요청이 너무 많거나 사용 한도를 넘었습니다. 잠시 뒤 다시 해 보세요"
                else -> "$name API 오류 (${resp.code})${if (msg.isNotBlank()) ": $msg" else ""}"
            },
        )
    }

    /** SSE: data: 줄마다 JSON */
    private suspend fun readSse(resp: Response, onEvent: (JSONObject) -> Unit) {
        val src = resp.body?.source() ?: return
        while (true) {
            currentCoroutineContext().ensureActive()
            val line = src.readUtf8Line() ?: break
            if (!line.startsWith("data: ") || line == "data: [DONE]") continue
            val ev = runCatching { JSONObject(line.substring(6)) }.getOrNull() ?: continue
            onEvent(ev)
        }
    }

    // Claude (Anthropic Messages API)
    private suspend fun claude(key: String, model: String, system: String, text: String, maxTokens: Int, effort: String, onText: ((String) -> Unit)?): String {
        val haiku = model.startsWith("claude-haiku")
        val body = JSONObject()
            .put("model", model).put("max_tokens", maxTokens).put("system", system).put("stream", onText != null)
            .put("output_config", JSONObject().put("effort", effort))
            .put("messages", JSONArray().put(JSONObject().put("role", "user").put("content", JSONArray().put(JSONObject().put("type", "text").put("text", text)))))
        if (!haiku) body.put("fallbacks", "default") // 안전 분류기가 거절하면 서버가 다른 모델로 이어 답한다
        val req = Request.Builder().url("https://api.anthropic.com/v1/messages")
            .header("x-api-key", key).header("anthropic-version", "2026-10-21")
            .apply { if (!haiku) header("anthropic-beta", "server-side-fallback-2026-07-01") }
            .post(body.toString().toRequestBody(JSON)).build()
        client.newCall(req).execute().use { resp ->
            if (!resp.isSuccessful) throw apiError(resp, "claude")
            var out = ""
            var stop: String? = null
            if (onText != null) {
                readSse(resp) { ev ->
                    when (ev.optString("type")) {
                        "content_block_delta" -> ev.optJSONObject("delta")?.takeIf { it.optString("type") == "text_delta" }?.let { out += it.optString("text"); onText(out) }
                        "message_delta" -> ev.optJSONObject("delta")?.optString("stop_reason")?.takeIf { it.isNotBlank() && it != "null" }?.let { stop = it }
                        "error" -> throw IOException(ev.optJSONObject("error")?.optString("message") ?: "Claude API 오류")
                    }
                }
            } else {
                val msg = JSONObject(resp.body?.string().orEmpty())
                stop = msg.optString("stop_reason")
                val c = msg.optJSONArray("content") ?: JSONArray()
                out = (0 until c.length()).map { c.getJSONObject(it) }.filter { it.optString("type") == "text" }.joinToString("") { it.optString("text") }
            }
            if (stop == "refusal" && out.isBlank()) throw IOException("Claude 가 이 요청에는 답하지 않았습니다. 내용을 바꿔 보세요")
            if (stop == "max_tokens" && out.isBlank()) throw IOException("답이 너무 길어 잘렸습니다. 양을 줄여 보세요")
            return out
        }
    }

    // GPT (OpenAI Responses API)
    private suspend fun openai(key: String, model: String, system: String, text: String, maxTokens: Int, onText: ((String) -> Unit)?): String {
        val body = JSONObject()
            .put("model", model).put("instructions", system).put("max_output_tokens", maxTokens).put("stream", onText != null)
            .put("input", JSONArray().put(JSONObject().put("role", "user").put("content", JSONArray().put(JSONObject().put("type", "input_text").put("text", text)))))
        val req = Request.Builder().url("https://api.openai.com/v1/responses")
            .header("authorization", "Bearer $key").post(body.toString().toRequestBody(JSON)).build()
        client.newCall(req).execute().use { resp ->
            if (!resp.isSuccessful) throw apiError(resp, "chatgpt")
            var out = ""
            var status = "completed"
            var reason = ""
            fun fromResponse(r: JSONObject): String {
                status = r.optString("status").ifBlank { status }
                reason = r.optJSONObject("incomplete_details")?.optString("reason").orEmpty()
                if (r.has("output_text") && !r.isNull("output_text")) return r.optString("output_text")
                val o = r.optJSONArray("output") ?: return ""
                return (0 until o.length()).map { o.getJSONObject(it) }.filter { it.optString("type") == "message" }
                    .flatMap { m -> m.optJSONArray("content")?.let { c -> (0 until c.length()).map { c.getJSONObject(it) } } ?: emptyList() }
                    .filter { it.optString("type") == "output_text" }.joinToString("") { it.optString("text") }
            }
            if (onText != null) {
                readSse(resp) { ev ->
                    when (ev.optString("type")) {
                        "response.output_text.delta" -> { out += ev.optString("delta"); onText(out) }
                        "response.completed", "response.incomplete" -> { val t = fromResponse(ev.optJSONObject("response") ?: JSONObject()); if (t.length >= out.length && t.isNotEmpty()) out = t }
                        "response.failed", "error" -> throw IOException(
                            ev.optJSONObject("response")?.optJSONObject("error")?.optString("message") ?: ev.optString("message").ifBlank { "GPT API 오류" },
                        )
                    }
                }
            } else out = fromResponse(JSONObject(resp.body?.string().orEmpty()))
            if (status == "incomplete" && out.isBlank()) {
                throw IOException(if (reason == "content_filter") "GPT 가 이 요청에는 답하지 않았습니다. 내용을 바꿔 보세요" else "답이 너무 길어 잘렸습니다. 양을 줄여 보세요")
            }
            return out
        }
    }

    // Gemini (generateContent). 스트리밍 없이 끝에 한 번 onText
    private fun gemini(key: String, model: String, system: String, text: String, maxTokens: Int, onText: ((String) -> Unit)?): String {
        val body = JSONObject()
            .put("systemInstruction", JSONObject().put("parts", JSONArray().put(JSONObject().put("text", system))))
            .put("contents", JSONArray().put(JSONObject().put("role", "user").put("parts", JSONArray().put(JSONObject().put("text", text)))))
            .put("generationConfig", JSONObject().put("maxOutputTokens", maxTokens))
        val url = "https://generativelanguage.googleapis.com/v1beta/models/${URLEncoder.encode(model, "UTF-8")}:generateContent?key=${URLEncoder.encode(key, "UTF-8")}"
        client.newCall(Request.Builder().url(url).post(body.toString().toRequestBody(JSON)).build()).execute().use { resp ->
            if (!resp.isSuccessful) throw apiError(resp, "gemini")
            val r = JSONObject(resp.body?.string().orEmpty())
            val c = r.optJSONArray("candidates")?.optJSONObject(0)
            val parts = c?.optJSONObject("content")?.optJSONArray("parts") ?: JSONArray()
            val out = (0 until parts.length()).map { parts.getJSONObject(it) }.filter { it.has("text") && !it.optBoolean("thought") }.joinToString("") { it.optString("text") }
            val fin = c?.optString("finishReason").orEmpty().ifBlank { r.optJSONObject("promptFeedback")?.optString("blockReason").orEmpty() }
            if (out.isBlank() && Regex("SAFETY|PROHIBITED|BLOCK|RECITATION|SPII", RegexOption.IGNORE_CASE).containsMatchIn(fin)) {
                throw IOException("Gemini 가 이 요청에는 답하지 않았습니다. 내용을 바꿔 보세요")
            }
            if (fin == "MAX_TOKENS" && out.isBlank()) throw IOException("답이 너무 길어 잘렸습니다. 양을 줄여 보세요")
            onText?.invoke(out)
            return out
        }
    }
}
