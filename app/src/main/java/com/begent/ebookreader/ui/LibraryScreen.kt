package com.begent.ebookreader.ui

import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.HelpOutline
import androidx.compose.material.icons.automirrored.outlined.MenuBook
import androidx.compose.material.icons.outlined.FileOpen
import androidx.compose.material.icons.outlined.SystemUpdate
import androidx.compose.material3.IconButton
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Card
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ExtendedFloatingActionButton
import androidx.compose.material3.Icon
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import coil.compose.AsyncImage
import com.begent.ebookreader.data.AppGraph
import com.begent.ebookreader.data.BookEntry
import com.begent.ebookreader.data.BookFormat
import kotlinx.coroutines.launch
import java.io.File

@OptIn(ExperimentalMaterial3Api::class, ExperimentalFoundationApi::class)
@Composable
fun LibraryScreen(
    books: List<BookEntry>,
    onOpen: (BookEntry) -> Unit,
    snackbar: SnackbarHostState,
    onUploadPrivate: ((BookEntry) -> Unit)? = null,
    /** 스토어에 새 버전이 있는지 직접 확인 */
    onCheckUpdate: (() -> Unit)? = null,
    /** 새 버전이 있다고 확인됨 (아이콘에 점 표시) */
    updateAvailable: Boolean = false,
) {
    val library = AppGraph.library
    val scope = rememberCoroutineScope()
    var importing by remember { mutableStateOf(false) }
    var toDelete by remember { mutableStateOf<BookEntry?>(null) }
    var guide by remember { mutableStateOf(false) }
    if (guide) EbookGuideDialog { guide = false }

    val picker = rememberLauncherForActivityResult(ActivityResultContracts.OpenMultipleDocuments()) { uris ->
        if (uris.isEmpty()) return@rememberLauncherForActivityResult
        scope.launch {
            importing = true
            var ok = 0
            val errors = mutableListOf<String>()
            for (uri in uris) {
                runCatching { library.importUri(uri) }
                    .onSuccess { ok++ }
                    .onFailure { errors += it.message ?: "알 수 없는 오류" }
            }
            importing = false
            val msg = buildString {
                if (ok > 0) append("${ok}권을 가져왔습니다. ")
                if (errors.isNotEmpty()) append("실패: ${errors.first()}")
            }
            snackbar.showSnackbar(msg.trim())
        }
    }

    Scaffold(
        contentWindowInsets = WindowInsets(0, 0, 0, 0),
        topBar = {
            TopAppBar(
                title = { Text("내 서재") },
                actions = {
                    IconButton(onClick = { guide = true }) {
                        Icon(Icons.AutoMirrored.Outlined.HelpOutline, "종이책으로 ebook 만드는 방법")
                    }
                    if (onCheckUpdate != null) {
                        IconButton(onClick = onCheckUpdate) {
                            androidx.compose.material3.BadgedBox(badge = { if (updateAvailable) androidx.compose.material3.Badge() }) {
                                Icon(Icons.Outlined.SystemUpdate, if (updateAvailable) "새 버전이 있습니다" else "업데이트 확인")
                            }
                        }
                    }
                },
            )
        },
        floatingActionButton = {
            ExtendedFloatingActionButton(
                onClick = {
                    picker.launch(
                        arrayOf("application/epub+zip", "application/pdf", "application/octet-stream", "application/zip")
                    )
                },
                icon = { Icon(Icons.Outlined.FileOpen, null) },
                text = { Text("ebook 가져오기") },
            )
        },
    ) { pad ->
        Box(Modifier.fillMaxSize().padding(pad)) {
            if (books.isEmpty()) {
                EmptyLibrary(Modifier.align(Alignment.Center), onGuide = { guide = true })
            } else {
                LazyVerticalGrid(
                    columns = GridCells.Adaptive(112.dp),
                    contentPadding = PaddingValues(start = 12.dp, end = 12.dp, top = 8.dp, bottom = 96.dp),
                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                    verticalArrangement = Arrangement.spacedBy(16.dp),
                ) {
                    items(books, key = { it.id }) { book ->
                        BookTile(
                            book,
                            Modifier.combinedClickable(onClick = { onOpen(book) }, onLongClick = { toDelete = book }),
                        )
                    }
                }
            }
            if (importing) {
                CircularProgressIndicator(Modifier.align(Alignment.Center))
            }
        }
    }

    toDelete?.let { book ->
        AlertDialog(
            onDismissRequest = { toDelete = null },
            title = { Text(book.title, maxLines = 2, overflow = TextOverflow.Ellipsis) },
            text = {
                Column {
                    if (onUploadPrivate != null && book.privateId == null) {
                        Text("개인 ebook 에 올리면 다른 기기에서 받고, 읽던 위치에서 이어 읽을 수 있습니다.")
                        TextButton(onClick = { onUploadPrivate(book); toDelete = null }) { Text("개인 ebook 에 올리기") }
                        Spacer(Modifier.height(8.dp))
                    } else if (book.privateId != null) {
                        Text("개인 ebook 과 연결된 책입니다. 읽은 위치가 서버와 동기화됩니다.")
                        Spacer(Modifier.height(8.dp))
                    }
                    Text("서재에서 삭제하면 이 기기의 파일만 지워집니다.", color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
            },
            confirmButton = {
                TextButton(onClick = { library.delete(book.id); toDelete = null }) { Text("서재에서 삭제") }
            },
            dismissButton = { TextButton(onClick = { toDelete = null }) { Text("닫기") } },
        )
    }
}

@Composable
private fun EmptyLibrary(modifier: Modifier, onGuide: () -> Unit) {
    Column(modifier.padding(32.dp), horizontalAlignment = Alignment.CenterHorizontally) {
        Icon(
            Icons.AutoMirrored.Outlined.MenuBook, null,
            Modifier.size(64.dp), tint = MaterialTheme.colorScheme.primary,
        )
        Spacer(Modifier.height(16.dp))
        Text("서재가 비어 있습니다", style = MaterialTheme.typography.titleMedium)
        Spacer(Modifier.height(8.dp))
        Text(
            "Claude Desktop에서 만든 EPUB·PDF 파일을 휴대폰으로 옮긴 뒤 " +
                "'ebook 가져오기'를 누르거나, 파일 앱·드라이브에서 '공유 → 이북 리더'로 보내세요.\n\n" +
                "'무료 ebook' 탭에서는 Project Gutenberg의 공개 도서를 내려받을 수 있습니다.",
            style = MaterialTheme.typography.bodyMedium,
            textAlign = TextAlign.Center,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
        Spacer(Modifier.height(8.dp))
        TextButton(onClick = onGuide) { Text("종이책으로 ebook 만드는 방법") }
    }
}

@Composable
private fun BookTile(book: BookEntry, modifier: Modifier = Modifier) {
    Column(modifier) {
        Card(shape = RoundedCornerShape(6.dp), modifier = Modifier.fillMaxWidth().aspectRatio(0.68f)) {
            if (book.coverPath != null) {
                AsyncImage(
                    model = File(book.coverPath),
                    contentDescription = book.title,
                    contentScale = ContentScale.Crop,
                    modifier = Modifier.fillMaxSize(),
                )
            } else {
                Box(
                    Modifier.fillMaxSize().background(MaterialTheme.colorScheme.primaryContainer).padding(10.dp),
                    contentAlignment = Alignment.Center,
                ) {
                    Text(
                        book.title,
                        style = MaterialTheme.typography.titleSmall,
                        fontWeight = FontWeight.Bold,
                        textAlign = TextAlign.Center,
                        color = MaterialTheme.colorScheme.onPrimaryContainer,
                        maxLines = 5,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
            }
        }
        if (book.progress > 0f) {
            LinearProgressIndicator(
                progress = { book.progress },
                modifier = Modifier.fillMaxWidth().padding(top = 4.dp).height(3.dp).clip(RoundedCornerShape(2.dp)),
            )
        }
        Text(
            book.title,
            style = MaterialTheme.typography.bodyMedium,
            maxLines = 2,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.padding(top = 6.dp),
        )
        val sub = listOfNotNull(
            book.author.ifBlank { null },
            if (book.format == BookFormat.PDF) "PDF" else null,
        ).joinToString(" · ")
        if (sub.isNotEmpty()) {
            Text(
                sub,
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }
    }
}
