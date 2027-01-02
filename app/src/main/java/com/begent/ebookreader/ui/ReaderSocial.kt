package com.begent.ebookreader.ui

import androidx.compose.runtime.DisposableEffect
import androidx.compose.ui.platform.LocalLifecycleOwner
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.BookmarkAdd
import androidx.compose.material.icons.outlined.ChatBubbleOutline
import androidx.compose.material.icons.outlined.Forum
import androidx.compose.material.icons.outlined.SmartToy
import androidx.compose.material.icons.outlined.Translate
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.ListItem
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.RadioButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.begent.ebookreader.data.AppGraph
import com.begent.ebookreader.data.BookEntry
import com.begent.ebookreader.data.BookmarkStore
import com.begent.ebookreader.data.CommentStore
import com.begent.ebookreader.data.moveLocalNotesToServer
import com.begent.ebookreader.net.PBookmark
import com.begent.ebookreader.net.PComment
import com.begent.ebookreader.net.PRoom
import com.begent.ebookreader.net.PrivateEbook
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/**
 * 리더의 책갈피·코멘트.
 * 코멘트는 책을 읽다가 언제든 남긴다 (처음에는 나만 보기). 개인 ebook 이면 같은 책의 독서토론방에 공유할 수 있고,
 * 그 방 참가자들이 남긴 코멘트도 함께 보인다.
 */
class ReaderSocial(val book: BookEntry) {
    val store = BookmarkStore(book)
    val notes = CommentStore(book)
    val bookmarks = mutableStateListOf<PBookmark>()
    val comments = mutableStateListOf<PComment>()
    var rooms by mutableStateOf<List<PRoom>>(emptyList())
        private set
    private val token get() = AppGraph.prefs.privateToken
    val me: String? get() = AppGraph.prefs.privateUser

    /** 독서토론방에 공유할 수 있는지 (내 계정의 책이고, 같은 책으로 만든 방에 참가 중) */
    val canShare get() = notes.remote && rooms.isNotEmpty()

    fun isMine(c: PComment) = c.isPrivate || (me != null && c.username.equals(me, ignoreCase = true))

    suspend fun load() {
        runCatching { store.list() }.onSuccess { bookmarks.clear(); bookmarks.addAll(it) }
        val t = token
        val id = book.privateId
        if (t != null && id != null) {
            // 로그인하지 않았을 때 이 기기에 남긴 책갈피·코멘트가 있으면 먼저 내 계정으로 옮긴다
            if (notes.localList().isNotEmpty() || store.hasLocal()) {
                runCatching { moveLocalNotesToServer(book.id, id, t) }
                runCatching { store.list() }.onSuccess { bookmarks.clear(); bookmarks.addAll(it) }
            }
            runCatching { PrivateEbook.bookComments(t, id) }.onSuccess { (r, c) ->
                rooms = r
                comments.clear()
                comments.addAll(c)
            }
        } else {
            runCatching { notes.localList() }.onSuccess { comments.clear(); comments.addAll(it) }
        }
    }

    /** 서버의 코멘트만 다시 (AI 가 커넥터로 남긴 코멘트를 보이게) */
    suspend fun reloadComments() {
        val t = token ?: return
        val id = book.privateId ?: return
        runCatching { PrivateEbook.bookComments(t, id) }.onSuccess { (r, c) ->
            rooms = r
            comments.clear()
            comments.addAll(c)
        }
    }

    suspend fun addBookmark(position: Int, anchor: String, name: String) {
        bookmarks += store.add(position, 0, anchor, name)
    }

    suspend fun renameBookmark(bm: PBookmark, name: String) {
        val nb = store.rename(bm, name)
        val i = bookmarks.indexOfFirst { it.id == bm.id }
        if (i >= 0) bookmarks[i] = nb
    }

    suspend fun deleteBookmark(bm: PBookmark) {
        store.delete(bm)
        bookmarks.removeAll { it.id == bm.id }
    }

    private fun upsert(c: PComment) {
        val i = comments.indexOfFirst { it.id == c.id }
        if (i >= 0) comments[i] = c else comments += c
    }

    /** room 이 null 이면 나만 보기 */
    suspend fun addComment(room: String?, position: Int, anchor: String, quote: String, text: String, parentId: Int? = null) {
        upsert(notes.add(position, anchor, quote, text, room, parentId))
    }

    suspend fun editComment(c: PComment, text: String) = upsert(notes.edit(c, text))

    /** room: 방 코드 = 그 방에 공유, "" = 나만 보기로 */
    suspend fun moveComment(c: PComment, room: String) = upsert(notes.move(c, room))

    suspend fun deleteComment(c: PComment) {
        notes.delete(c)
        comments.removeAll { it.id == c.id || it.parentId == c.id }
    }
}

private val timeFmt = SimpleDateFormat("M/d HH:mm", Locale.KOREA)
private fun fmt(ms: Long) = timeFmt.format(Date(ms))

/** 문단을 길게 눌렀을 때 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ParagraphActionsSheet(
    preview: String,
    translateLabel: String?,
    commentCount: Int,
    canShare: Boolean,
    onTranslate: () -> Unit,
    onBookmark: () -> Unit,
    onComment: () -> Unit,
    onShowComments: () -> Unit,
    onAskAi: (() -> Unit)?,
    onDismiss: () -> Unit,
) {
    ModalBottomSheet(onDismissRequest = onDismiss) {
        Column(Modifier.navigationBarsPadding().padding(bottom = 12.dp)) {
            Text(
                preview, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant,
                maxLines = 3, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(horizontal = 24.dp, vertical = 8.dp),
            )
            HorizontalDivider()
            if (translateLabel != null) {
                ListItem(
                    headlineContent = { Text(translateLabel) },
                    leadingContent = { Icon(Icons.Outlined.Translate, null) },
                    modifier = Modifier.clickable { onDismiss(); onTranslate() },
                )
            }
            ListItem(
                headlineContent = { Text("책갈피 만들기") },
                supportingContent = { Text("이름을 붙여 두고 나중에 이 위치로 바로 갑니다") },
                leadingContent = { Icon(Icons.Outlined.BookmarkAdd, null) },
                modifier = Modifier.clickable { onDismiss(); onBookmark() },
            )
            ListItem(
                headlineContent = { Text("코멘트 남기기") },
                supportingContent = { Text(if (canShare) "나만 보거나 독서토론방에 공유합니다" else "나만 보는 코멘트 (나중에 독서토론방에 공유할 수 있습니다)") },
                leadingContent = { Icon(Icons.Outlined.ChatBubbleOutline, null) },
                modifier = Modifier.clickable { onDismiss(); onComment() },
            )
            if (commentCount > 0) {
                ListItem(
                    headlineContent = { Text("코멘트 보기 ($commentCount)") },
                    leadingContent = { Icon(Icons.Outlined.Forum, null) },
                    modifier = Modifier.clickable { onDismiss(); onShowComments() },
                )
            }
            if (onAskAi != null) {
                ListItem(
                    headlineContent = { Text("AI 에게 묻기") },
                    supportingContent = { Text("이 부분을 Claude·ChatGPT 앱으로 보내 이야기합니다 (추가 요금 없음)") },
                    leadingContent = { Icon(Icons.Outlined.SmartToy, null) },
                    modifier = Modifier.clickable { onDismiss(); onAskAi() },
                )
            }
        }
    }
}

/** 책갈피 목록 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun BookmarksSheet(
    bookmarks: List<PBookmark>,
    remote: Boolean,
    commentCount: Int,
    previewOf: (PBookmark) -> String,
    onAddHere: () -> Unit,
    onJump: (PBookmark) -> Unit,
    onRename: (PBookmark) -> Unit,
    onDelete: (PBookmark) -> Unit,
    onShowComments: () -> Unit,
    onDismiss: () -> Unit,
) {
    ModalBottomSheet(onDismissRequest = onDismiss) {
        Column(Modifier.navigationBarsPadding()) {
            Row(Modifier.fillMaxWidth().padding(horizontal = 24.dp), verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f)) {
                    Text("책갈피", style = MaterialTheme.typography.titleMedium)
                    Text(
                        if (remote) "내 계정에 저장 · 다른 기기·웹에서도 보입니다" else "이 기기에 저장",
                        style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
                TextButton(onClick = onShowComments) { Text(if (commentCount > 0) "코멘트 $commentCount" else "코멘트") }
                TextButton(onClick = onAddHere) { Text("+ 지금 위치") }
            }
            if (bookmarks.isEmpty()) {
                Text(
                    "책갈피가 없습니다.\n문단을 길게 눌러 \"책갈피 만들기\"를 고르거나 위의 \"+ 지금 위치\"를 누르세요.",
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.padding(24.dp),
                )
            }
            LazyColumn(Modifier.heightIn(max = 480.dp), contentPadding = PaddingValues(bottom = 24.dp)) {
                items(bookmarks.sortedWith(compareBy({ it.position }, { it.id })), key = { it.id }) { bm ->
                    ListItem(
                        headlineContent = { Text("🔖 ${bm.name}", maxLines = 1, overflow = TextOverflow.Ellipsis) },
                        supportingContent = { Text(previewOf(bm), maxLines = 1, overflow = TextOverflow.Ellipsis) },
                        trailingContent = {
                            Row {
                                TextButton(onClick = { onRename(bm) }) { Text("이름") }
                                TextButton(onClick = { onDelete(bm) }) { Text("삭제", color = MaterialTheme.colorScheme.error) }
                            }
                        },
                        modifier = Modifier.clickable { onJump(bm) },
                    )
                }
            }
        }
    }
}

/**
 * 코멘트 목록 (답글 포함). preview 가 있으면 한 위치의 코멘트, 없으면 책 전체 (위치를 누르면 그리로 이동).
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun CommentsSheet(
    preview: String?,
    comments: List<PComment>,
    social: ReaderSocial,
    quoteOf: (PComment) -> String,
    onJump: (PComment) -> Unit,
    onReply: (PComment) -> Unit,
    onEdit: (PComment) -> Unit,
    onShare: (PComment) -> Unit,
    onDelete: (PComment) -> Unit,
    onOpenRoom: (String) -> Unit,
    onDismiss: () -> Unit,
) {
    ModalBottomSheet(onDismissRequest = onDismiss) {
        Column(Modifier.navigationBarsPadding()) {
            Text(if (preview == null) "이 책의 코멘트 ${comments.size}" else "코멘트", style = MaterialTheme.typography.titleMedium, modifier = Modifier.padding(horizontal = 24.dp))
            Text(
                preview ?: if (social.canShare) "🔒 나만 보기 코멘트는 \"토론방에 공유\"로 독서토론방에 올릴 수 있습니다" else "문단을 길게 눌러 코멘트를 남기세요",
                style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant,
                maxLines = 2, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(horizontal = 24.dp, vertical = 4.dp),
            )
            HorizontalDivider()
            val ids = comments.map { it.id }.toSet()
            // 원 코멘트가 안 보이는 답글은 따로 한 줄로
            val roots = comments.filter { it.parentId == null || it.parentId !in ids }.sortedWith(compareBy({ it.position }, { it.id }))
            if (roots.isEmpty()) {
                Text("코멘트가 없습니다.", color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.padding(24.dp))
            }
            LazyColumn(Modifier.heightIn(max = 560.dp), contentPadding = PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                items(roots, key = { it.id }) { c ->
                    val mine = social.isMine(c)
                    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        if (preview == null) {
                            Text(
                                "📖 ${quoteOf(c)}", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant,
                                maxLines = 2, overflow = TextOverflow.Ellipsis, modifier = Modifier.fillMaxWidth().clickable { onJump(c) }.padding(vertical = 2.dp),
                            )
                        }
                        CommentCard(c, mine, onDelete)
                        comments.filter { it.parentId == c.id }.sortedBy { it.id }.forEach { r ->
                            Row { Spacer(Modifier.width(20.dp)); CommentCard(r, social.isMine(r), onDelete) }
                        }
                        Row {
                            if (c.parentId == null && (!c.isPrivate || mine)) TextButton(onClick = { onReply(c) }) { Text("답글") }
                            if (mine) TextButton(onClick = { onEdit(c) }) { Text("고치기") }
                            if (mine && c.parentId == null && social.canShare) {
                                TextButton(onClick = { onShare(c) }) { Text(if (c.isPrivate) "토론방에 공유" else "공유 바꾸기") }
                            }
                            c.roomCode?.let { code ->
                                TextButton(onClick = { onOpenRoom(code) }) { Text("💬 ${c.roomTitle ?: "토론방"}", maxLines = 1, overflow = TextOverflow.Ellipsis) }
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun CommentCard(c: PComment, mine: Boolean, onDelete: (PComment) -> Unit) {
    Surface(color = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.5f), shape = RoundedCornerShape(10.dp), modifier = Modifier.fillMaxWidth()) {
        Column(Modifier.padding(horizontal = 12.dp, vertical = 8.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(c.userName, fontWeight = FontWeight.Bold, fontSize = 13.sp)
                Text(
                    " · ${fmt(c.createdAt)}${if (c.edited) " (고침)" else ""}${if (c.isPrivate && c.parentId == null) " · 🔒 나만 보기" else ""}",
                    fontSize = 12.sp, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.weight(1f),
                )
                if (mine) {
                    Text("삭제", fontSize = 12.sp, color = MaterialTheme.colorScheme.error, modifier = Modifier.clickable { onDelete(c) }.padding(4.dp))
                }
            }
            Text(c.text, style = MaterialTheme.typography.bodyMedium)
        }
    }
}

/**
 * 한 줄(여러 줄) 입력. rooms 가 있으면 "나만 보기 / 방 이름" 중에서 고른다 (onConfirm 의 roomCode 가 null 이면 나만 보기).
 */
@Composable
fun TextInputDialog(
    title: String,
    label: String,
    initial: String,
    confirm: String,
    note: String? = null,
    rooms: List<PRoom> = emptyList(),
    defaultRoom: String? = null,
    onDismiss: () -> Unit,
    onConfirm: (text: String, roomCode: String?) -> Unit,
) {
    var field by remember { mutableStateOf(TextFieldValue(initial, TextRange(0, initial.length))) } // 기본값은 선택해 두어 바로 덮어쓸 수 있게
    val text = field.text
    var room by remember { mutableStateOf(defaultRoom) }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(title) },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                note?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant) }
                OutlinedTextField(
                    value = field, onValueChange = { if (it.text.length <= 2000) field = it },
                    label = { Text(label) }, modifier = Modifier.fillMaxWidth(), maxLines = 6,
                )
                if (rooms.isNotEmpty()) {
                    Text("누가 볼까요?", style = MaterialTheme.typography.labelLarge)
                    RoomChoice("🔒 나만 보기", room == null) { room = null }
                    rooms.forEach { r -> RoomChoice("💬 ${r.title} 에 공유", room == r.code) { room = r.code } }
                }
            }
        },
        confirmButton = { TextButton(onClick = { onConfirm(text.trim(), room) }, enabled = text.isNotBlank()) { Text(confirm) } },
        dismissButton = { TextButton(onClick = onDismiss) { Text("취소") } },
    )
}

@Composable
private fun RoomChoice(label: String, selected: Boolean, onClick: () -> Unit) {
    Row(
        Modifier.fillMaxWidth().selectable(selected, role = Role.RadioButton, onClick = onClick),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        RadioButton(selected = selected, onClick = null)
        Text(label, modifier = Modifier.padding(start = 8.dp), maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}

/** 코멘트를 어느 방에 공유할지 (또는 나만 보기로) */
@Composable
fun ShareCommentDialog(c: PComment, rooms: List<PRoom>, onDismiss: () -> Unit, onPick: (room: String) -> Unit) {
    var room by remember { mutableStateOf(c.roomCode) }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("코멘트 공유") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Text(
                    "독서토론방에 공유하면 그 방 참가자들이 이 코멘트를 보고 답글을 달 수 있습니다.",
                    style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                RoomChoice("🔒 나만 보기", room == null) { room = null }
                rooms.forEach { r -> RoomChoice("💬 ${r.title}", room == r.code) { room = r.code } }
            }
        },
        confirmButton = { TextButton(onClick = { onPick(room ?: "") }, enabled = room != c.roomCode) { Text("저장") } },
        dismissButton = { TextButton(onClick = onDismiss) { Text("취소") } },
    )
}

/** 리더 화면에서 어떤 시트·대화 상자가 열려 있는지 */
class SocialUi {
    var actionAt by mutableStateOf<Int?>(null)
    var showBookmarks by mutableStateOf(false)
    var commentsAt by mutableStateOf<Int?>(null)
    var allComments by mutableStateOf(false)
    var bookmarkAt by mutableStateOf<Int?>(null)
    var commentAt by mutableStateOf<Int?>(null)
    var replyTo by mutableStateOf<PComment?>(null)
    var editing by mutableStateOf<PComment?>(null)
    var sharing by mutableStateOf<PComment?>(null)
    var renaming by mutableStateOf<PBookmark?>(null)
    /** AI 에게 묻기: 문단 번호, -1 이면 지금 읽는 장 */
    var askAi by mutableStateOf<Int?>(null)
    /** API 키 방식으로 받는 답 */
    var aiAnswer by mutableStateOf<AiAnswerReq?>(null)
}

/**
 * EPUB·PDF 리더가 함께 쓰는 책갈피·코멘트 화면.
 * index 는 블록(EPUB 문단) 또는 쪽(PDF) 번호. ai 가 null 이면 (글자가 없는 PDF) AI 에게 묻기를 숨긴다.
 */
@Composable
fun SocialLayer(
    social: ReaderSocial,
    ui: SocialUi,
    preview: (Int) -> String,
    anchor: (Int) -> String,
    resolve: (Int, String) -> Int,
    current: () -> Int,
    jump: (Int) -> Unit,
    translateLabel: (Int) -> String? = { null },
    onTranslate: (Int) -> Unit = {},
    ai: AiSource? = null,
    onOpenRoom: (String) -> Unit,
    message: (String) -> Unit,
    launch: (suspend () -> Unit) -> Unit,
) {
    fun run(ok: String?, block: suspend () -> Unit) = launch {
        try {
            block()
            ok?.let(message)
        } catch (e: Exception) {
            message(e.message ?: "실패했습니다")
        }
    }

    ui.actionAt?.let { i ->
        ParagraphActionsSheet(
            preview = preview(i),
            translateLabel = translateLabel(i),
            commentCount = social.comments.count { resolve(it.position, it.anchor) == i },
            canShare = social.canShare,
            onTranslate = { onTranslate(i) },
            onBookmark = { ui.bookmarkAt = i },
            onComment = { ui.commentAt = i },
            onShowComments = { ui.commentsAt = i },
            onAskAi = if (ai != null) ({ ui.askAi = i }) else null,
            onDismiss = { ui.actionAt = null },
        )
    }
    if (ui.showBookmarks) {
        BookmarksSheet(
            bookmarks = social.bookmarks,
            remote = social.store.remote,
            commentCount = social.comments.size,
            previewOf = { preview(resolve(it.position, it.anchor)) },
            onAddHere = { ui.showBookmarks = false; ui.bookmarkAt = current() },
            onJump = { ui.showBookmarks = false; jump(resolve(it.position, it.anchor)) },
            onRename = { ui.renaming = it },
            onDelete = { bm -> run("책갈피를 지웠습니다") { social.deleteBookmark(bm) } },
            onShowComments = { ui.showBookmarks = false; ui.allComments = true },
            onDismiss = { ui.showBookmarks = false },
        )
    }
    if (ui.commentsAt != null || ui.allComments) {
        val at = ui.commentsAt
        val close = { ui.commentsAt = null; ui.allComments = false }
        CommentsSheet(
            preview = at?.let(preview),
            comments = if (at != null) social.comments.filter { resolve(it.position, it.anchor) == at } else social.comments.toList(),
            social = social,
            quoteOf = { c -> c.quote.ifBlank { preview(resolve(c.position, c.anchor)) } },
            onJump = { c -> close(); jump(resolve(c.position, c.anchor)) },
            onReply = { ui.replyTo = it },
            onEdit = { ui.editing = it },
            onShare = { ui.sharing = it },
            onDelete = { c -> run("코멘트를 지웠습니다") { social.deleteComment(c) } },
            onOpenRoom = { close(); onOpenRoom(it) },
            onDismiss = close,
        )
    }
    ui.bookmarkAt?.let { i ->
        TextInputDialog(
            title = "책갈피 만들기", label = "이름 (나중에 이 이름으로 찾습니다)", initial = preview(i).take(30), confirm = "만들기",
            note = if (social.store.remote) "내 계정에 저장되어 다른 기기·웹에서도 보입니다." else null,
            onDismiss = { ui.bookmarkAt = null },
        ) { name, _ ->
            ui.bookmarkAt = null
            run("책갈피를 만들었습니다") { social.addBookmark(i, anchor(i), name) }
        }
    }
    ui.renaming?.let { bm ->
        TextInputDialog(title = "책갈피 이름 바꾸기", label = "이름", initial = bm.name, confirm = "저장", onDismiss = { ui.renaming = null }) { name, _ ->
            ui.renaming = null
            run(null) { social.renameBookmark(bm, name) }
        }
    }
    ui.commentAt?.let { i ->
        val rooms = if (social.canShare) social.rooms else emptyList()
        TextInputDialog(
            title = "코멘트 남기기", label = "코멘트", initial = "", confirm = "남기기",
            note = "\"${preview(i).take(40)}\"" + when {
                rooms.isNotEmpty() -> " — 나만 보기로 남겨도 나중에 독서토론방에 공유할 수 있습니다."
                social.notes.remote -> " — 나만 보는 코멘트입니다. 이 책으로 독서토론방을 만들면 거기에 공유할 수 있습니다."
                else -> " — 이 기기에만 저장되는 나만 보기 코멘트입니다. 책을 내 계정에 올리면 함께 옮겨집니다."
            },
            rooms = rooms,
            onDismiss = { ui.commentAt = null },
        ) { text, room ->
            ui.commentAt = null
            run(if (room != null) "코멘트를 남겨 독서토론방에 공유했습니다" else "코멘트를 남겼습니다 (나만 보기)") {
                social.addComment(room, i, anchor(i), preview(i).take(200), text)
            }
        }
    }
    ui.replyTo?.let { c ->
        TextInputDialog(title = "답글", label = "${c.userName} 님의 코멘트에 답글", initial = "", confirm = "남기기", onDismiss = { ui.replyTo = null }) { text, _ ->
            ui.replyTo = null
            run("답글을 남겼습니다") { social.addComment(null, c.position, c.anchor, "", text, c.id) }
        }
    }
    ui.editing?.let { c ->
        TextInputDialog(title = "코멘트 고치기", label = "코멘트", initial = c.text, confirm = "저장", onDismiss = { ui.editing = null }) { text, _ ->
            ui.editing = null
            run("고쳤습니다") { social.editComment(c, text) }
        }
    }
    ui.sharing?.let { c ->
        ShareCommentDialog(c, social.rooms, onDismiss = { ui.sharing = null }) { room ->
            ui.sharing = null
            run(if (room.isEmpty()) "나만 보기로 바꿨습니다" else "독서토론방에 공유했습니다") { social.moveComment(c, room) }
        }
    }
    if (ai != null) {
        ui.askAi?.let { at ->
            AiAskDialog(
                src = ai, at = at, current = current(),
                notes = social.comments.map { resolve(it.position, it.anchor) to it },
                onDismiss = { ui.askAi = null },
                onResult = message,
                onApi = { ui.aiAnswer = it },
            )
        }
        ui.aiAnswer?.let { req ->
            AiAnswerDialog(
                req = req,
                onDismiss = { ui.aiAnswer = null },
                onSave = { text ->
                    val i = req.position
                    run(if (social.notes.remote) "코멘트로 남겼습니다 (나만 보기)" else "이 기기에 코멘트로 남겼습니다") {
                        social.addComment(null, i, anchor(i), preview(i).take(200), text)
                    }
                },
                message = message,
            )
        }
    }
    // AI 가 커넥터로 남긴 코멘트: AI 앱에서 돌아오면 다시 불러온다
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    DisposableEffect(lifecycle, social) {
        var paused = false
        val obs = LifecycleEventObserver { _, e ->
            if (e == Lifecycle.Event.ON_PAUSE) paused = true
            if (e == Lifecycle.Event.ON_RESUME && paused) { paused = false; launch { social.reloadComments() } }
        }
        lifecycle.addObserver(obs)
        onDispose { lifecycle.removeObserver(obs) }
    }
}
