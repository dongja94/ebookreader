package com.begent.ebookreader.ui

import android.content.ActivityNotFoundException
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.RadioButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import com.begent.ebookreader.data.AiRegistry
import com.begent.ebookreader.data.AppGraph
import com.begent.ebookreader.data.ConnectorAi
import com.begent.ebookreader.net.AiApi
import com.begent.ebookreader.net.PComment
import com.begent.ebookreader.net.PrivateEbook
import kotlinx.coroutines.CancellationException

/**
 * 책 내용을 AI 와 이야기하기 (웹 public/ai.js·room.js 와 같은 두 방식).
 *  - ⚡ API 키 방식: AI 연결에 넣은 내 Claude·GPT·Gemini API 키로 앱이 바로 답을 받고, 원하면 그 문단에 🤖 코멘트로 남긴다
 *  - 커넥터 방식: 내 Claude·ChatGPT·Gemini 앱(없으면 웹)으로 보낸다. 그 AI 에 개인 ebook 커넥터가 연결되어 있고
 *    서버에 있는 EPUB 이면 책 번호·문단 범위만 보내 AI 가 직접 읽고, 아니면 본문을 글에 담는다 (구독 그대로, 추가 요금 없음)
 */
class AiSource(
    val title: String,
    val author: String,
    val count: Int,
    /** 블록의 글 (그림 등은 null) */
    val text: (Int) -> String?,
    /** 블록이 속한 장의 범위와 제목 */
    val chapterOf: (Int) -> Pair<IntRange, String>,
    /** 개인 ebook 서버의 책 번호 (EPUB 일 때만; 커넥터가 직접 읽을 수 있음) */
    val serverBookId: Int? = null,
)

/** API 키 방식으로 답 받기 요청 (SocialUi.aiAnswer) */
class AiAnswerReq(val p: String, val prompt: String, val position: Int, val question: String)

private const val AI_TEXT_MAX = 60_000
private const val AI_URL_MAX = 6_000
private const val OTHER = "OTHER"

private enum class AiScope(val label: String, val what: String, val ask: String) {
    PARA("이 문단", "한 문단", "이 문단의 뜻과 앞뒤 맥락을 쉽게 설명해 주고, 함께 생각해 볼 질문을 2~3개 던져 주세요."),
    NEAR("이 문단과 앞뒤 문맥", "일부", "이 부분의 내용을 정리해 주고, 함께 토론할 만한 질문을 3개 던져 주세요. 제가 답하면 이어서 토론해 주세요."),
    CHAPTER("이 장 전체", "", "이 장의 핵심 내용을 정리해 주고, 저와 토론할 질문을 3개 던져 주세요. 제가 답하면 이어서 토론해 주세요."),
}

private fun joinText(src: AiSource, range: IntRange): String {
    val sb = StringBuilder()
    for (k in range.first.coerceAtLeast(0)..range.last.coerceAtMost(src.count - 1)) {
        val t = src.text(k) ?: continue
        if (sb.isNotEmpty()) sb.append("\n\n")
        sb.append(t)
        if (sb.length > AI_TEXT_MAX) return sb.substring(0, AI_TEXT_MAX) + "\n…(이하 생략)"
    }
    return sb.toString()
}

private class Built(val full: String, val what: String, val range: IntRange, val question: String)

private fun buildPrompt(src: AiSource, scope: AiScope, at: Int, question: String, notes: List<Pair<Int, PComment>>): Built? {
    var chapter = src.chapterOf(at)
    // 표지·그림만 있는 장이면 글이 있는 다음 장으로
    var n = 0
    while (scope == AiScope.CHAPTER && n++ < 5 && joinText(src, chapter.first).isBlank() && chapter.first.last + 1 < src.count) {
        chapter = src.chapterOf(chapter.first.last + 1)
    }
    val range = when (scope) {
        AiScope.PARA -> at..at
        AiScope.NEAR -> (at - 4).coerceAtLeast(0)..(at + 4).coerceAtMost(src.count - 1)
        AiScope.CHAPTER -> chapter.first
    }
    val text = joinText(src, range)
    if (text.isBlank()) return null
    val what = if (scope == AiScope.CHAPTER) (if (chapter.second.isNotBlank()) "「${chapter.second}」 장" else "한 부분") else scope.what
    val q = question.ifBlank { scope.ask }
    val inRange = notes.filter { (k, _) -> k in range }.take(30)
    val full = buildString {
        append("『${src.title}』${if (src.author.isNotBlank()) " (${src.author})" else ""}의 ${what}입니다.\n")
        append(q).append("\n\n[본문]\n").append(text)
        if (inRange.isNotEmpty()) {
            append("\n\n[독자들이 남긴 코멘트]\n")
            inRange.forEach { (_, c) -> append("- \"${c.quote.take(60)}\" → ${c.text} (${c.userName})\n") }
        }
    }
    return Built(full, what, range, q)
}

/** 커넥터가 연결된 AI 에게: 책 번호·문단 범위만 주고 AI 가 개인 ebook 커넥터로 직접 읽게 한다 */
private fun linkedPrompt(src: AiSource, b: Built, at: Int, ai: ConnectorAi): String {
    val id = src.serverBookId
    val a = b.range.first
    val z = b.range.last
    return buildString {
        append("[개인 ebook] 『${src.title}』(책 번호 $id)의 ${b.what}(문단 [$a]~[$z])에 대해 이야기하고 싶어.\n")
        append("개인 ebook 커넥터의 read_book(book_id=$id, from=$a, to=$z) 로 본문을 읽고, get_comments(book_id=$id, from=$a, to=$z) 로 그 부분의 코멘트도 봐 줘.\n\n")
        append(b.question)
        if (ai.write) append("\n\n이야기가 끝나고 내가 \"코멘트로 남겨 줘\" 라고 하면 add_comment(book_id=$id, position=$at) 로 정리해서 남겨 줘.")
    }
}

private fun copy(ctx: Context, text: String) {
    val cm = ctx.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
    cm.setPrimaryClip(ClipData.newPlainText("AI 에게 묻기", text))
}

/** 글을 클립보드에 넣고 그 AI 앱으로 공유한다 (없으면 웹). 사용자에게 보일 안내를 돌려준다. 웹 브리지(AiBridge)도 쓴다 */
fun shareToAi(ctx: Context, ai: ConnectorAi, prompt: String): String {
    copy(ctx, prompt)
    val send = Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, prompt)
    try {
        ctx.startActivity(Intent(send).setPackage(ai.pkg).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        return "${ai.name} 로 보냈습니다. 안 보이면 입력창에 붙여넣으세요 (복사해 두었습니다)"
    } catch (_: ActivityNotFoundException) { /* 앱이 없으면 웹으로 */ }
    val short = ai.prefill && prompt.length <= AI_URL_MAX
    val url = ai.web + if (short) "?q=" + Uri.encode(prompt) else ""
    return try {
        ctx.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        when {
            short -> "${ai.name} 웹에서 열었습니다"
            !ai.prefill -> "질문을 복사해 두었습니다. ${ai.name} 입력창을 길게 눌러 붙여넣으세요"
            else -> "글이 길어 복사해 두었습니다. ${ai.name} 입력창에 붙여넣으세요"
        }
    } catch (_: ActivityNotFoundException) {
        "복사해 두었습니다. AI 대화창에 붙여넣으세요"
    }
}

private fun shareToOther(ctx: Context, prompt: String): String {
    copy(ctx, prompt)
    val send = Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, prompt)
    ctx.startActivity(Intent.createChooser(send, "AI 에게 묻기").addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    return "보낼 앱을 고르세요 (복사도 해 두었습니다)"
}

/** 예전 저장값(CLAUDE·CHATGPT)도 읽는다 */
private fun lastTarget(): String = when (val v = AppGraph.prefs.aiTarget) {
    "CLAUDE" -> "ai:claude"
    "CHATGPT" -> "ai:chatgpt"
    "GEMINI" -> "ai:gemini"
    else -> v
}

/** at < 0 이면 지금 읽는 곳(current)의 장 전체가 기본 */
@Composable
fun AiAskDialog(
    src: AiSource,
    at: Int,
    current: Int,
    notes: List<Pair<Int, PComment>>,
    onDismiss: () -> Unit,
    onResult: (String) -> Unit,
    onApi: (AiAnswerReq) -> Unit,
) {
    val ctx = LocalContext.current
    val conf = AppGraph.ai
    val idx = if (at >= 0) at else current
    val scopes = if (at >= 0) AiScope.entries else listOf(AiScope.CHAPTER, AiScope.NEAR)
    var scope by remember { mutableStateOf(scopes.first()) }
    var question by remember { mutableStateOf("") }
    var synced by remember { mutableIntStateOf(0) }
    // 커넥터가 연결된 AI·대리 계정 아이디를 서버에서 맞춘다 (웹과 같은 규칙: 처음 본 연결된 AI 는 자동으로 켠다)
    LaunchedEffect(Unit) {
        val t = AppGraph.prefs.privateToken ?: return@LaunchedEffect
        runCatching { conf.syncConnected(PrivateEbook.aiConnected(t)) }
        runCatching { conf.forUser = PrivateEbook.connectorFor(t) }
        synced++
    }
    val targets = remember(synced) {
        conf.apiList.map { "api:$it" } + conf.enabled.map { "ai:$it" } + OTHER
    }
    var target by remember(synced) {
        val last = lastTarget()
        mutableStateOf(
            when {
                last in targets -> last
                conf.apiList.isNotEmpty() -> "api:${conf.api}"
                else -> "ai:${conf.provider}"
            },
        )
    }
    fun labelOf(t: String): String = when {
        t.startsWith("api:") -> AiRegistry.api(t.substring(4))!!.let { "⚡ ${it.name} API 로 바로 답 받기 (내 키)" }
        t.startsWith("ai:") -> AiRegistry.ai(t.substring(3))!!.let { "${it.icon} ${it.name} 앱에서 이야기하기${if (conf.linked(it.key)) " (커넥터)" else ""}" }
        else -> "다른 앱으로 보내기"
    }
    fun hintOf(t: String): String = when {
        t.startsWith("api:") -> {
            val p = t.substring(4)
            val a = AiRegistry.api(p)!!
            val m = conf.modelOf(p)
            "${a.name} API 로 이 화면에서 바로 답을 받습니다 ($m, 한 번에 ${a.cost[m] ?: "조금"}). 사용한 만큼 ${a.vendor} 에 요금이 나옵니다."
        }
        t.startsWith("ai:") -> {
            val a = AiRegistry.ai(t.substring(3))!!
            if (conf.linked(a.key) && src.serverBookId != null) "${a.name} 에 커넥터가 연결되어 있어, 책 번호와 위치만 보내고 ${a.name} 가 본문을 직접 읽습니다. 추가 요금이 없습니다."
            else "본문과 질문을 담은 글을 ${a.name} 앱으로 보냅니다. 구독 그대로라 추가 요금이 없습니다."
        }
        else -> "본문과 질문을 담은 글을 고른 앱으로 보냅니다 (복사도 해 둡니다)."
    }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("AI 와 이야기하기") },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Text("보낼 본문", style = MaterialTheme.typography.labelLarge)
                scopes.forEach { s -> Choice(s.label, scope == s) { scope = s } }
                OutlinedTextField(
                    value = question, onValueChange = { if (it.length <= 1000) question = it },
                    label = { Text("묻고 싶은 것 (비우면 기본 질문)") }, modifier = Modifier.fillMaxWidth(), maxLines = 4,
                )
                Text("어떤 AI 와 이야기할까요?", style = MaterialTheme.typography.labelLarge, modifier = Modifier.padding(top = 8.dp))
                targets.forEach { t -> Choice(labelOf(t), target == t) { target = t } }
                Text(hintOf(target), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                if (conf.apiList.isEmpty()) {
                    Text(
                        "API 키를 넣으면 앱에서 바로 답을 받을 수 있습니다: 개인 ebook → 내 정보 → AI 연결",
                        style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
            }
        },
        confirmButton = {
            TextButton(onClick = {
                val b = buildPrompt(src, scope, idx, question.trim(), notes)
                if (b == null) { onResult("보낼 글이 없습니다"); return@TextButton }
                AppGraph.prefs.aiTarget = target
                onDismiss()
                val position = if (scope == AiScope.CHAPTER) b.range.first else idx
                when {
                    target.startsWith("api:") -> {
                        val p = target.substring(4)
                        conf.api = p
                        onApi(AiAnswerReq(p, b.full, position, b.question))
                    }
                    target.startsWith("ai:") -> {
                        val ai = AiRegistry.ai(target.substring(3))!!
                        conf.provider = ai.key
                        val linked = conf.linked(ai.key) && src.serverBookId != null
                        val prompt = conf.withMyId(if (linked) linkedPrompt(src, b, idx, ai) else b.full, linked)
                        onResult(runCatching { shareToAi(ctx, ai, prompt) }.getOrElse { "보내지 못했습니다: ${it.message}" })
                    }
                    else -> onResult(runCatching { shareToOther(ctx, b.full) }.getOrElse { "보내지 못했습니다: ${it.message}" })
                }
            }) { Text("보내기") }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text("취소") } },
    )
}

/** API 키 방식: 답을 조금씩 받아 보여 주고, 원하면 그 문단에 🤖 코멘트(나만 보기)로 남긴다 */
@Composable
fun AiAnswerDialog(req: AiAnswerReq, onDismiss: () -> Unit, onSave: (String) -> Unit, message: (String) -> Unit) {
    val ctx = LocalContext.current
    val name = AiRegistry.api(req.p)?.name ?: "AI"
    var text by remember(req) { mutableStateOf("") }
    var done by remember(req) { mutableStateOf<AiApi.Answer?>(null) }
    var error by remember(req) { mutableStateOf<String?>(null) }
    LaunchedEffect(req) {
        try {
            done = AiApi.talk(req.p, req.prompt) { t -> text = t }.also { text = it.text.ifBlank { "(답이 비었습니다)" } }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            error = e.message ?: "실패했습니다"
        }
    }
    val scroll = rememberScrollState()
    LaunchedEffect(text) { if (done == null) scroll.scrollTo(scroll.maxValue) }
    AlertDialog(
        onDismissRequest = {},
        title = { Text("⚡ $name 의 답") },
        text = {
            Column(Modifier.heightIn(max = 480.dp).verticalScroll(scroll), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(req.question, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                when {
                    error != null -> Text(error!!, color = MaterialTheme.colorScheme.error)
                    text.isEmpty() -> Text("생각하는 중…", color = MaterialTheme.colorScheme.onSurfaceVariant)
                    else -> SelectionContainer { Text(text) }
                }
            }
        },
        confirmButton = {
            val a = done
            if (a != null) {
                TextButton(onClick = {
                    val head = "🤖 ${a.author}: "
                    val body = if (head.length + a.text.length > 2000) a.text.take(2000 - head.length - 1) + "…" else a.text
                    onSave(head + body)
                    onDismiss()
                }) { Text("코멘트로 남기기") }
            }
        },
        dismissButton = {
            Row {
                if (done != null) TextButton(onClick = { copy(ctx, done!!.text); message("복사했습니다") }) { Text("복사") }
                TextButton(onClick = onDismiss) { Text(if (done == null && error == null) "그만" else "닫기") }
            }
        },
    )
}

@Composable
private fun Choice(label: String, selected: Boolean, onClick: () -> Unit) {
    Row(
        Modifier.fillMaxWidth().selectable(selected, role = Role.RadioButton, onClick = onClick).padding(vertical = 2.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        RadioButton(selected = selected, onClick = null)
        Text(label, modifier = Modifier.padding(start = 8.dp))
    }
}
