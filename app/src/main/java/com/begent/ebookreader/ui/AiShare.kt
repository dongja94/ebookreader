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
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.RadioButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import com.begent.ebookreader.data.AppGraph
import com.begent.ebookreader.net.PComment

/**
 * 책 내용을 AI 와 이야기하기. API 를 쓰지 않고, 본문과 질문을 담은 글을 만들어
 * 내 Claude·ChatGPT 앱(없으면 웹)으로 보낸다. 내 구독으로 대화하므로 추가 요금이 없다.
 */
class AiSource(
    val title: String,
    val author: String,
    val count: Int,
    /** 블록의 글 (그림 등은 null) */
    val text: (Int) -> String?,
    /** 블록이 속한 장의 범위와 제목 */
    val chapterOf: (Int) -> Pair<IntRange, String>,
)

private const val AI_TEXT_MAX = 60_000
private const val AI_URL_MAX = 6_000

private enum class AiScope(val label: String, val ask: String) {
    PARA("이 문단", "이 문단의 뜻과 앞뒤 맥락을 쉽게 설명해 주고, 함께 생각해 볼 질문을 2~3개 던져 주세요."),
    NEAR("이 문단과 앞뒤 문맥", "이 부분의 내용을 정리해 주고, 함께 토론할 만한 질문을 3개 던져 주세요. 제가 답하면 이어서 토론해 주세요."),
    CHAPTER("이 장 전체", "이 장의 핵심 내용을 정리해 주고, 저와 토론할 질문을 3개 던져 주세요. 제가 답하면 이어서 토론해 주세요."),
}

private enum class AiTarget(val label: String, val pkg: String?, val web: String?) {
    CLAUDE("Claude", "com.anthropic.claude", "https://claude.ai/new"),
    CHATGPT("ChatGPT", "com.openai.chatgpt", "https://chatgpt.com/"),
    OTHER("다른 앱으로 보내기", null, null),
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

private fun buildPrompt(src: AiSource, scope: AiScope, at: Int, question: String, notes: List<Pair<Int, PComment>>): String? {
    var chapter = src.chapterOf(at)
    // 표지·그림만 있는 장이면 글이 있는 다음 장으로
    var n = 0
    while (scope == AiScope.CHAPTER && n++ < 5 && joinText(src, chapter.first).isBlank() && chapter.first.last + 1 < src.count) {
        chapter = src.chapterOf(chapter.first.last + 1)
    }
    val range = when (scope) {
        AiScope.PARA -> at..at
        AiScope.NEAR -> (at - 4)..(at + 4)
        AiScope.CHAPTER -> chapter.first
    }
    val text = joinText(src, range)
    if (text.isBlank()) return null
    val what = when (scope) {
        AiScope.PARA -> "한 문단"
        AiScope.NEAR -> "일부"
        AiScope.CHAPTER -> if (chapter.second.isNotBlank()) "「${chapter.second}」 장" else "한 부분"
    }
    val inRange = notes.filter { (k, _) -> k in range }.take(30)
    return buildString {
        append("『${src.title}』${if (src.author.isNotBlank()) " (${src.author})" else ""}의 ${what}입니다.\n")
        append(question.ifBlank { scope.ask }).append("\n\n[본문]\n").append(text)
        if (inRange.isNotEmpty()) {
            append("\n\n[독자들이 남긴 코멘트]\n")
            inRange.forEach { (_, c) -> append("- \"${c.quote.take(60)}\" → ${c.text} (${c.userName})\n") }
        }
    }
}

/** 글을 클립보드에 넣고 고른 AI 로 보낸다. 사용자에게 보일 안내를 돌려준다 */
private fun sendToAi(ctx: Context, target: AiTarget, prompt: String): String {
    val cm = ctx.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
    cm.setPrimaryClip(ClipData.newPlainText("AI 에게 묻기", prompt))
    val send = Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, prompt)
    if (target.pkg != null) {
        try {
            ctx.startActivity(Intent(send).setPackage(target.pkg).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            return "${target.label} 로 보냈습니다. 안 보이면 입력창에 붙여넣으세요 (복사해 두었습니다)"
        } catch (_: ActivityNotFoundException) { /* 앱이 없으면 웹으로 */ }
        val short = prompt.length <= AI_URL_MAX
        val url = target.web + if (short) "?q=" + Uri.encode(prompt) else ""
        return try {
            ctx.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            if (short) "${target.label} 웹에서 열었습니다" else "글이 길어 복사해 두었습니다. ${target.label} 입력창에 붙여넣으세요"
        } catch (_: ActivityNotFoundException) {
            "복사해 두었습니다. AI 대화창에 붙여넣으세요"
        }
    }
    ctx.startActivity(Intent.createChooser(send, "AI 에게 묻기").addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    return "보낼 앱을 고르세요 (복사도 해 두었습니다)"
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
) {
    val ctx = LocalContext.current
    val idx = if (at >= 0) at else current
    val scopes = if (at >= 0) AiScope.entries else listOf(AiScope.CHAPTER, AiScope.NEAR)
    var scope by remember { mutableStateOf(scopes.first()) }
    var question by remember { mutableStateOf("") }
    var target by remember {
        mutableStateOf(AiTarget.entries.firstOrNull { it.name == AppGraph.prefs.aiTarget } ?: AiTarget.CLAUDE)
    }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("AI 와 이야기하기") },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Text(
                    "본문과 질문을 담은 글을 내 AI 앱으로 보냅니다. API 를 쓰지 않으므로 추가 요금이 없습니다.",
                    style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                Text("보낼 본문", style = MaterialTheme.typography.labelLarge, modifier = Modifier.padding(top = 8.dp))
                scopes.forEach { s -> Choice(s.label, scope == s) { scope = s } }
                OutlinedTextField(
                    value = question, onValueChange = { if (it.length <= 1000) question = it },
                    label = { Text("묻고 싶은 것 (비우면 기본 질문)") }, modifier = Modifier.fillMaxWidth(), maxLines = 4,
                )
                Text("어디서 이야기할까요?", style = MaterialTheme.typography.labelLarge, modifier = Modifier.padding(top = 8.dp))
                AiTarget.entries.forEach { t -> Choice(t.label, target == t) { target = t } }
            }
        },
        confirmButton = {
            TextButton(onClick = {
                val prompt = buildPrompt(src, scope, idx, question.trim(), notes)
                if (prompt == null) { onResult("보낼 글이 없습니다"); return@TextButton }
                AppGraph.prefs.aiTarget = target.name
                onDismiss()
                onResult(runCatching { sendToAi(ctx, target, prompt) }.getOrElse { "보내지 못했습니다: ${it.message}" })
            }) { Text("보내기") }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text("취소") } },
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
