package com.begent.ebookreader.ui

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp

/** 직접 만든 ebook 을 공유·공개할 때의 주의 (올리기 화면에 표시) */
internal const val SHARE_COPYRIGHT_NOTE =
    "직접 만든 ebook 을 \"특정 사용자\" 나 \"전체 공개\" 로 올리면 저작권법 위반이 될 수 있습니다. 저작권이 있는 책은 비공개로 두세요."

/** 종이책으로 ebook 만드는 방법과 저작권 안내 (웹 app.js 의 makeEbookGuide 와 같은 내용) */
@Composable
internal fun EbookGuideDialog(onDismiss: () -> Unit) {
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("종이책으로 ebook 만드는 방법") },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState())) {
                listOf(
                    "밝은 곳에서 책을 펼쳐 놓고 휴대폰으로 동영상 촬영을 시작합니다.",
                    "한 페이지씩 천천히 넘기면서, 페이지마다 1~2초씩 글자가 흔들리지 않고 또렷하게 보이도록 찍습니다.",
                    "찍은 동영상 파일을 PC 로 옮깁니다 (예: D:\\책\\책제목.mp4).",
                    "PC 의 Claude Desktop 에서 파일 위치를 알려 주고 \"D:\\책\\책제목.mp4 는 책을 한 페이지씩 넘기며 찍은 동영상이야. 이 파일로 EPUB ebook 을 만들어 줘\" 라고 요청합니다. Claude 가 동영상에서 페이지를 뽑아 글자를 읽고 EPUB 파일을 만들어 줍니다. Gemini 를 쓴다면 Antigravity 에서 같은 방법으로 할 수 있습니다.",
                    "만들어진 EPUB 파일을 'ebook 가져오기' 나 개인 ebook 의 '올리기' 로 등록하면 됩니다.",
                ).forEachIndexed { i, s ->
                    Text("${i + 1}. $s", style = MaterialTheme.typography.bodyMedium)
                    Spacer(Modifier.height(6.dp))
                }
                Spacer(Modifier.height(10.dp))
                Text("저작권 안내", style = MaterialTheme.typography.titleSmall)
                Spacer(Modifier.height(6.dp))
                listOf(
                    "내가 가진 책을 나 혼자 읽으려고 ebook 으로 만드는 것은 개인적 이용이라 문제가 되지 않습니다.",
                    "만든 ebook 을 다른 사람에게 보내거나, \"특정 사용자\" 공유·\"전체 공개\" 로 올리면 저작권법 위반이 될 수 있습니다.",
                    "독서토론방을 만들면 참가자가 그 ebook 을 받을 수 있습니다. 책을 구매하지 않은 사람이 ebook 을 받으면 저작권법 위반이 될 수 있으니, 참가자는 각자 책을 구매한 뒤 받도록 안내하세요.",
                ).forEach { s ->
                    Text("• $s", style = MaterialTheme.typography.bodyMedium)
                    Spacer(Modifier.height(6.dp))
                }
            }
        },
        confirmButton = { TextButton(onClick = onDismiss) { Text("닫기") } },
    )
}
