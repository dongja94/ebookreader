package com.begent.ebookreader.ui

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.SystemUpdate
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.begent.ebookreader.net.StoreUpdate

/** Begent Store 에 새 버전이 있을 때 알리는 창 */
@Composable
fun UpdateDialog(
    current: String,
    info: StoreUpdate.Info,
    onUpdate: () -> Unit,
    onLater: () -> Unit,
    onSkip: () -> Unit,
) {
    AlertDialog(
        onDismissRequest = onLater,
        icon = { Icon(Icons.Outlined.SystemUpdate, null) },
        title = { Text("새 버전이 있습니다") },
        text = {
            Column(Modifier.heightIn(max = 360.dp).verticalScroll(rememberScrollState())) {
                Text("지금 $current → 새 버전 ${info.version}", fontWeight = FontWeight.SemiBold)
                if (info.notes.isNotBlank()) {
                    Text("바뀐 점", style = MaterialTheme.typography.labelLarge, modifier = Modifier.padding(top = 14.dp, bottom = 4.dp))
                    Text(info.notes, style = MaterialTheme.typography.bodyMedium)
                }
                Text(
                    "업데이트를 누르면 Begent Store 에서 새 버전을 내려받습니다. 다 받으면 알림이나 다운로드 폴더에서 파일을 열어 설치하세요. 책과 설정은 그대로 남습니다.",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.padding(top = 14.dp),
                )
            }
        },
        confirmButton = { TextButton(onClick = onUpdate) { Text("업데이트") } },
        dismissButton = {
            Row {
                TextButton(onClick = onSkip) { Text("이 버전 건너뛰기") }
                TextButton(onClick = onLater) { Text("나중에") }
            }
        },
    )
}
