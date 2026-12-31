package com.begent.ebookreader.ui

import android.content.Context
import android.content.Intent
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material.icons.outlined.Forum
import androidx.compose.material.icons.outlined.Link
import androidx.compose.material.icons.outlined.MoreVert
import androidx.compose.material.icons.outlined.Refresh
import androidx.compose.material.icons.outlined.Videocam
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.AssistChip
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ExtendedFloatingActionButton
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.RadioButton
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import coil.compose.AsyncImage
import coil.request.ImageRequest
import com.begent.ebookreader.net.PBook
import com.begent.ebookreader.net.PRoom
import com.begent.ebookreader.net.PScope
import com.begent.ebookreader.net.PrivateEbook
import com.begent.ebookreader.net.UnauthorizedException
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch

/** 탭을 오가도 유지되는 독서토론방 목록 */
class RoomsState {
    val rooms = mutableStateListOf<PRoom>()
    var loading by mutableStateOf(false)
    var error by mutableStateOf<String?>(null)
    var loadedFor: String? = null
    /** 개인 ebook 목록에서 "독서토론방 만들기"를 눌렀을 때 고른 책 */
    var createFor by mutableStateOf<Int?>(null)

    suspend fun refresh(token: String) {
        loading = true
        error = null
        try {
            val list = PrivateEbook.rooms(token)
            rooms.clear()
            rooms.addAll(list)
            loadedFor = token
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            error = if (e is UnauthorizedException) "로그인이 만료되었습니다. 개인 ebook 탭에서 다시 로그인하세요" else "불러오기 실패: ${e.message}"
        } finally {
            loading = false
        }
    }
}

fun shareRoomLink(context: Context, room: PRoom) {
    val text = "독서토론방 \"${room.title}\" 에 초대합니다.\n📖 ${room.bookTitle}\n참가 방식: ${room.joinLabel}\n${room.url}"
    context.startActivity(Intent.createChooser(Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, text), "초대 링크 보내기"))
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun RoomsScreen(
    state: RoomsState,
    privateState: PrivateState,
    onOpenRoom: (code: String, call: Boolean) -> Unit,
    onNeedLogin: () -> Unit,
    onMessage: (String) -> Unit,
) {
    val token = privateState.token
    val scope = rememberCoroutineScope()
    val context = LocalContext.current
    var showJoin by remember { mutableStateOf(false) }
    var showCreate by remember { mutableStateOf(false) }

    LaunchedEffect(token) {
        if (token != null && state.loadedFor != token && !state.loading) state.refresh(token)
    }
    LaunchedEffect(state.createFor) {
        if (state.createFor != null && token != null) showCreate = true
    }

    Scaffold(
        contentWindowInsets = WindowInsets(0, 0, 0, 0),
        topBar = {
            TopAppBar(
                title = { Text("독서토론") },
                actions = {
                    if (token != null) {
                        IconButton(onClick = { showJoin = true }) { Icon(Icons.Outlined.Link, "초대 링크로 참가") }
                        IconButton(onClick = { scope.launch { state.refresh(token) } }, enabled = !state.loading) {
                            Icon(Icons.Outlined.Refresh, "새로 고침")
                        }
                    }
                },
            )
        },
        floatingActionButton = {
            if (token != null) {
                ExtendedFloatingActionButton(onClick = { showCreate = true }, icon = { Icon(Icons.Outlined.Add, null) }, text = { Text("방 만들기") })
            }
        },
    ) { pad ->
        if (token == null) {
            Column(
                Modifier.fillMaxSize().padding(pad).padding(32.dp),
                horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.Center,
            ) {
                Icon(Icons.Outlined.Forum, null, Modifier.size(56.dp), tint = MaterialTheme.colorScheme.primary)
                Spacer(Modifier.height(16.dp))
                Text("함께 읽고 이야기해요", style = MaterialTheme.typography.titleLarge)
                Spacer(Modifier.height(8.dp))
                Text(
                    "내 ebook 으로 독서토론방을 만들고 초대 링크를 보내면,\n참가한 사람과 같은 책을 읽으며 대화·코멘트·화상토론을 할 수 있습니다.\n\n먼저 개인 ebook 탭에서 Begent 계정으로 로그인하세요.",
                    textAlign = TextAlign.Center, color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                Spacer(Modifier.height(20.dp))
                Button(onClick = onNeedLogin) { Text("Begent 계정으로 로그인") }
            }
            return@Scaffold
        }
        PullToRefreshBox(
            isRefreshing = state.loading && state.loadedFor != null,
            onRefresh = { scope.launch { state.refresh(token) } },
            modifier = Modifier.fillMaxSize().padding(pad),
        ) {
            LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = 96.dp)) {
                items(state.rooms, key = { it.code }) { r ->
                    RoomRow(r, token, onOpen = { onOpenRoom(r.code, false) }, onCall = { onOpenRoom(r.code, true) }, onShare = { shareRoomLink(context, r) })
                    HorizontalDivider(Modifier.padding(start = 92.dp))
                }
            }
            if (state.loading && state.loadedFor == null) CircularProgressIndicator(Modifier.align(Alignment.Center))
            state.error?.let { Text(it, color = MaterialTheme.colorScheme.error, modifier = Modifier.align(Alignment.Center).padding(24.dp), textAlign = TextAlign.Center) }
            if (!state.loading && state.error == null && state.loadedFor != null && state.rooms.isEmpty()) {
                Column(Modifier.align(Alignment.Center).padding(32.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                    Text("참가한 독서토론방이 없습니다", style = MaterialTheme.typography.titleMedium)
                    Spacer(Modifier.height(8.dp))
                    Text(
                        "\"방 만들기\"로 내 ebook 한 권을 골라 방을 만들거나,\n받은 초대 링크를 열어 참가하세요.",
                        textAlign = TextAlign.Center, color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
            }
        }
    }

    if (showJoin) {
        var link by remember { mutableStateOf("") }
        val code = PrivateEbook.roomCodeOf(link)
        AlertDialog(
            onDismissRequest = { showJoin = false },
            title = { Text("초대 링크로 참가") },
            text = {
                OutlinedTextField(
                    value = link, onValueChange = { link = it }, singleLine = true, modifier = Modifier.fillMaxWidth(),
                    label = { Text("초대 링크 또는 방 코드") }, placeholder = { Text("https://privateebook.begentgroup.com/r/…") },
                )
            },
            confirmButton = { TextButton(onClick = { showJoin = false; onOpenRoom(code!!, false) }, enabled = code != null) { Text("열기") } },
            dismissButton = { TextButton(onClick = { showJoin = false }) { Text("취소") } },
        )
    }

    if (showCreate) {
        CreateRoomDialog(
            token = token ?: return,
            preselect = state.createFor,
            onDismiss = { showCreate = false; state.createFor = null },
            onCreated = { room ->
                showCreate = false
                state.createFor = null
                state.rooms.add(0, room)
                onMessage("독서토론방을 만들었습니다. 초대 링크를 보내세요")
                shareRoomLink(context, room)
            },
        )
    }
}

@Composable
private fun RoomRow(r: PRoom, token: String, onOpen: () -> Unit, onCall: () -> Unit, onShare: () -> Unit) {
    val context = LocalContext.current
    var menu by remember { mutableStateOf(false) }
    Row(Modifier.fillMaxWidth().clickable(onClick = onOpen).padding(horizontal = 16.dp, vertical = 12.dp), verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.size(width = 60.dp, height = 80.dp).clip(RoundedCornerShape(6.dp)).background(MaterialTheme.colorScheme.primaryContainer), contentAlignment = Alignment.Center) {
            if (r.coverUrl != null) {
                AsyncImage(
                    model = ImageRequest.Builder(context).data(r.coverUrl).addHeader("Authorization", "Bearer $token").build(),
                    contentDescription = null, contentScale = ContentScale.Crop, modifier = Modifier.fillMaxSize(),
                )
            } else {
                Text(r.bookTitle, style = MaterialTheme.typography.labelSmall, textAlign = TextAlign.Center, maxLines = 4, modifier = Modifier.padding(4.dp))
            }
        }
        Spacer(Modifier.width(16.dp))
        Column(Modifier.weight(1f)) {
            Text(r.title, style = MaterialTheme.typography.titleMedium, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Text("📖 ${r.bookTitle}", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Text(
                "방장 ${r.ownerName.ifBlank { r.owner }} · ${r.memberCount}명${if (r.online > 0) " · 지금 ${r.online}명 접속" else ""}",
                style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
            val tag = when {
                r.myStatus == "pending" -> "승인 대기"
                r.myStatus == "owner" && r.pendingCount > 0 -> "참가 신청 ${r.pendingCount}"
                r.myStatus == "owner" -> "방장 · ${r.joinLabel}"
                else -> r.joinLabel
            }
            Text(tag, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.primary)
        }
        if (r.isMember) {
            IconButton(onClick = onCall) { Icon(Icons.Outlined.Videocam, "화상토론") }
        }
        Box {
            IconButton(onClick = { menu = true }) { Icon(Icons.Outlined.MoreVert, "더 보기") }
            DropdownMenu(expanded = menu, onDismissRequest = { menu = false }) {
                DropdownMenuItem(text = { Text("열기") }, onClick = { menu = false; onOpen() })
                DropdownMenuItem(text = { Text("초대 링크 보내기") }, onClick = { menu = false; onShare() })
            }
        }
    }
}

private val JOIN_MODES = listOf(
    "open" to "신청 즉시 참가",
    "password" to "비밀번호 입력 후 참가",
    "approval" to "방장이 승인하면 참가",
)

@Composable
private fun CreateRoomDialog(token: String, preselect: Int?, onDismiss: () -> Unit, onCreated: (PRoom) -> Unit) {
    val scope = rememberCoroutineScope()
    var books by remember { mutableStateOf<List<PBook>?>(null) }
    var bookId by remember { mutableStateOf(preselect) }
    var title by remember { mutableStateOf("") }
    var titleTouched by remember { mutableStateOf(false) }
    var mode by remember { mutableStateOf("open") }
    var password by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    var err by remember { mutableStateOf<String?>(null) }

    LaunchedEffect(Unit) {
        runCatching { PrivateEbook.books(token, PScope.MINE) }
            .onSuccess { list ->
                books = list
                if (bookId == null || list.none { it.id == bookId }) bookId = list.firstOrNull()?.id
                list.firstOrNull { it.id == bookId }?.let { if (!titleTouched) title = "${it.title} 독서토론" }
            }
            .onFailure { err = it.message }
    }

    AlertDialog(
        onDismissRequest = { if (!busy) onDismiss() },
        title = { Text("독서토론방 만들기") },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                val list = books
                when {
                    list == null && err == null -> CircularProgressIndicator(Modifier.size(24.dp))
                    list != null && list.isEmpty() -> Text("먼저 개인 ebook 탭에서 내 ebook 을 올리세요. 독서토론방은 내 ebook 으로 만듭니다.")
                    list != null -> {
                        Text("함께 읽을 책", style = MaterialTheme.typography.labelLarge)
                        Column(Modifier.heightIn(max = 200.dp).verticalScroll(rememberScrollState())) {
                            list.forEach { b ->
                                Row(
                                    Modifier.fillMaxWidth().selectable(bookId == b.id, role = Role.RadioButton) {
                                        bookId = b.id
                                        if (!titleTouched) title = "${b.title} 독서토론"
                                    }.padding(vertical = 2.dp),
                                    verticalAlignment = Alignment.CenterVertically,
                                ) {
                                    RadioButton(selected = bookId == b.id, onClick = null)
                                    Text(b.title, Modifier.padding(start = 8.dp), maxLines = 1, overflow = TextOverflow.Ellipsis)
                                }
                            }
                        }
                        OutlinedTextField(
                            value = title, onValueChange = { title = it.take(80); titleTouched = true },
                            label = { Text("방 이름") }, singleLine = true, modifier = Modifier.fillMaxWidth(),
                        )
                        Text("참가 방식", style = MaterialTheme.typography.labelLarge)
                        JOIN_MODES.forEach { (value, label) ->
                            Row(
                                Modifier.fillMaxWidth().selectable(mode == value, role = Role.RadioButton) { mode = value },
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                RadioButton(selected = mode == value, onClick = null)
                                Text(label, Modifier.padding(start = 8.dp))
                            }
                        }
                        if (mode == "password") {
                            OutlinedTextField(
                                value = password, onValueChange = { password = it },
                                label = { Text("참가 비밀번호 (4자 이상)") }, singleLine = true, modifier = Modifier.fillMaxWidth(),
                                visualTransformation = PasswordVisualTransformation(),
                            )
                        }
                        Text(
                            "방에 참가한 사람은 이 책을 받아 읽을 수 있습니다. 책을 구매하지 않은 사람이 ebook 을 받으면 저작권법 위반이 될 수 있으니, 참가자에게 각자 책을 구매하도록 안내하세요.",
                            style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                }
                err?.let { Text(it, color = MaterialTheme.colorScheme.error) }
            }
        },
        confirmButton = {
            TextButton(
                enabled = !busy && bookId != null && title.isNotBlank() && (mode != "password" || password.length >= 4),
                onClick = {
                    busy = true
                    err = null
                    scope.launch {
                        try {
                            onCreated(PrivateEbook.createRoom(token, bookId!!, title.trim(), "", mode, password))
                        } catch (e: CancellationException) {
                            throw e
                        } catch (e: Exception) {
                            err = e.message ?: "만들지 못했습니다"
                        } finally {
                            busy = false
                        }
                    }
                },
            ) { Text(if (busy) "만드는 중…" else "만들기") }
        },
        dismissButton = { TextButton(onClick = onDismiss, enabled = !busy) { Text("취소") } },
    )
}
