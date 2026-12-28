package com.begent.ebookreader.ui

import androidx.compose.foundation.background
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
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material.icons.outlined.MoreVert
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.runtime.remember
import androidx.compose.ui.platform.LocalContext
import com.begent.ebookreader.net.PBook
import androidx.compose.material.icons.outlined.Clear
import androidx.compose.material.icons.outlined.Search
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import coil.compose.AsyncImage
import com.begent.ebookreader.data.BookEntry
import com.begent.ebookreader.net.GBook
import com.begent.ebookreader.net.GutenbergCatalog
import kotlinx.coroutines.launch

/** 탭을 오가도 검색 결과가 유지되도록 AppRoot에서 보관 */
class StoreState {
    var query by mutableStateOf("")
    /** 웹과 같은 언어 목록. "" 은 모든 언어 */
    var lang by mutableStateOf(com.begent.ebookreader.data.AppGraph.prefs.freeLang)
    val results = mutableStateListOf<GBook>()
    var next by mutableStateOf<String?>(null)
    var total by mutableStateOf(0)
    var loading by mutableStateOf(false)
    var error by mutableStateOf<String?>(null)
    var loadedOnce = false
    val downloads = mutableStateMapOf<Int, Float>()
    /** "내 ebook 에 담기" 한 책 (Gutenberg 번호 → 내 계정의 책) */
    val added = mutableStateMapOf<Int, PBook>()
    val adding = mutableStateMapOf<Int, Boolean>()

    suspend fun search() {
        loading = true
        error = null
        try {
            val page = GutenbergCatalog.search(query, lang.ifBlank { null })
            results.clear()
            results.addAll(page.books)
            next = page.next
            total = page.count
            loadedOnce = true
        } catch (e: Exception) {
            error = "검색 실패: ${e.message ?: "네트워크를 확인하세요"}"
        } finally {
            loading = false
        }
    }

    suspend fun loadMore() {
        val url = next ?: return
        loading = true
        try {
            val page = GutenbergCatalog.page(url, lang.ifBlank { null })
            results.addAll(page.books.filter { b -> results.none { it.id == b.id } })
            next = page.next
        } catch (e: Exception) {
            error = "불러오기 실패: ${e.message}"
        } finally {
            loading = false
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun StoreScreen(
    state: StoreState,
    books: List<BookEntry>,
    onDownload: (GBook) -> Unit,
    onOpen: (BookEntry) -> Unit,
    onAddPrivate: ((GBook) -> Unit)? = null,
    onCreateRoom: (Int) -> Unit = {},
) {
    val scope = rememberCoroutineScope()
    val context = LocalContext.current
    val focus = LocalFocusManager.current

    LaunchedEffect(Unit) {
        if (!state.loadedOnce && !state.loading) state.search()
    }

    Scaffold(
        contentWindowInsets = WindowInsets(0, 0, 0, 0),
        topBar = { TopAppBar(title = { Text("무료 ebook · Project Gutenberg") }) },
    ) { pad ->
        Column(Modifier.fillMaxSize().padding(pad)) {
            OutlinedTextField(
                value = state.query,
                onValueChange = { state.query = it },
                modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp),
                placeholder = { Text("제목 또는 저자 (예: Sherlock Holmes)") },
                leadingIcon = { Icon(Icons.Outlined.Search, null) },
                trailingIcon = {
                    if (state.query.isNotEmpty()) {
                        IconButton(onClick = { state.query = ""; scope.launch { state.search() } }) {
                            Icon(Icons.Outlined.Clear, "지우기")
                        }
                    }
                },
                singleLine = true,
                keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
                keyboardActions = KeyboardActions(onSearch = {
                    focus.clearFocus()
                    scope.launch { state.search() }
                }),
            )
            Row(
                Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(horizontal = 16.dp, vertical = 4.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                FREE_LANGS.forEach { (code, label) ->
                    FilterChip(
                        selected = state.lang == code,
                        onClick = {
                            state.lang = code
                            com.begent.ebookreader.data.AppGraph.prefs.freeLang = code
                            scope.launch { state.search() }
                        },
                        label = { Text(label) },
                    )
                }
            }
            Text(
                if (onAddPrivate != null) "Project Gutenberg 의 저작권이 끝난 책입니다 (인기순). \"내 ebook 에 담기\" 를 누르면 내 계정에 들어가 PC·휴대폰 어디서나 이어 읽을 수 있습니다."
                else "Project Gutenberg 의 저작권이 끝난 책입니다 (인기순). 개인 ebook 탭에서 로그인하면 내 ebook 에 담아 PC·휴대폰에서 이어 읽을 수 있습니다.",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.padding(horizontal = 16.dp, vertical = 2.dp),
            )

            Box(Modifier.fillMaxSize()) {
                LazyColumn(contentPadding = PaddingValues(bottom = 24.dp)) {
                    items(state.results, key = { it.id }) { g ->
                        val owned = books.firstOrNull { it.gutenbergId == g.id }
                        GutenbergRow(
                            g,
                            owned = owned,
                            progress = state.downloads[g.id],
                            onDownload = { onDownload(g) },
                            onOpen = { owned?.let(onOpen) },
                            added = state.added[g.id],
                            adding = state.adding[g.id] == true,
                            onAddPrivate = onAddPrivate?.let { f -> { f(g) } },
                            onCreateRoom = { state.added[g.id]?.let { onCreateRoom(it.id) } },
                            onAbout = { runCatching { context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse("https://www.gutenberg.org/ebooks/${g.id}"))) } },
                        )
                        HorizontalDivider(Modifier.padding(start = 92.dp))
                    }
                    if (state.next != null && state.results.isNotEmpty()) {
                        item {
                            Box(Modifier.fillMaxWidth().padding(16.dp), contentAlignment = Alignment.Center) {
                                OutlinedButton(
                                    onClick = { scope.launch { state.loadMore() } },
                                    enabled = !state.loading,
                                ) { Text("더 보기") }
                            }
                        }
                    }
                }
                if (state.loading && state.results.isEmpty()) {
                    CircularProgressIndicator(Modifier.align(Alignment.Center))
                }
                state.error?.let { err ->
                    Column(
                        Modifier.align(Alignment.Center).padding(24.dp),
                        horizontalAlignment = Alignment.CenterHorizontally,
                    ) {
                        Text(err, color = MaterialTheme.colorScheme.error)
                        Spacer(Modifier.height(8.dp))
                        Button(onClick = { scope.launch { state.search() } }) { Text("다시 시도") }
                    }
                }
                if (!state.loading && state.error == null && state.loadedOnce && state.results.isEmpty()) {
                    Text("검색 결과가 없습니다", Modifier.align(Alignment.Center))
                }
            }
        }
    }
}

@Composable
private fun GutenbergRow(
    g: GBook,
    owned: BookEntry?,
    progress: Float?,
    onDownload: () -> Unit,
    onOpen: () -> Unit,
    added: PBook?,
    adding: Boolean,
    onAddPrivate: (() -> Unit)?,
    onCreateRoom: () -> Unit,
    onAbout: () -> Unit,
) {
    var menu by remember { mutableStateOf(false) }
    Row(
        Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(
            Modifier.size(width = 60.dp, height = 88.dp).clip(RoundedCornerShape(4.dp))
                .background(MaterialTheme.colorScheme.surfaceVariant),
        ) {
            if (g.coverUrl != null) {
                AsyncImage(
                    model = g.coverUrl,
                    contentDescription = null,
                    contentScale = ContentScale.Crop,
                    modifier = Modifier.fillMaxSize(),
                )
            }
        }
        Spacer(Modifier.width(16.dp))
        Column(Modifier.weight(1f)) {
            Text(g.title, style = MaterialTheme.typography.titleSmall, maxLines = 2, overflow = TextOverflow.Ellipsis)
            if (g.authors.isNotEmpty()) {
                Text(
                    g.authors.joinToString(", "),
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    maxLines = 1, overflow = TextOverflow.Ellipsis,
                )
            }
        }
        Spacer(Modifier.width(8.dp))
        when {
            progress != null -> Box(Modifier.size(48.dp), contentAlignment = Alignment.Center) {
                if (progress > 0f) CircularProgressIndicator(progress = { progress })
                else CircularProgressIndicator()
            }
            owned != null -> FilledTonalButton(onClick = onOpen) { Text("읽기") }
            g.epubUrl != null -> Button(onClick = onDownload) { Text("받기") }
            else -> Text("EPUB 없음", style = MaterialTheme.typography.labelSmall)
        }
        // 웹 카드의 단추: 내 ebook 에 담기 · 소개 (담은 뒤에는 독서토론방 만들기)
        Box {
            IconButton(onClick = { menu = true }) {
                if (adding) CircularProgressIndicator(Modifier.size(20.dp), strokeWidth = 2.dp) else Icon(Icons.Outlined.MoreVert, "더 보기")
            }
            DropdownMenu(expanded = menu, onDismissRequest = { menu = false }) {
                if (added == null && onAddPrivate != null) {
                    DropdownMenuItem(text = { Text("내 ebook 에 담기") }, enabled = !adding, onClick = { menu = false; onAddPrivate() })
                }
                if (added != null) DropdownMenuItem(text = { Text("독서토론방 만들기") }, onClick = { menu = false; onCreateRoom() })
                DropdownMenuItem(text = { Text("소개") }, onClick = { menu = false; onAbout() })
            }
        }
    }
}

/** 웹의 무료 ebook 언어 목록과 같다 */
val FREE_LANGS = listOf(
    "en" to "영어", "" to "모든 언어", "ko" to "한국어", "fr" to "프랑스어", "de" to "독일어", "es" to "스페인어",
    "it" to "이탈리아어", "ja" to "일본어", "zh" to "중국어", "pt" to "포르투갈어", "nl" to "네덜란드어", "ru" to "러시아어",
)
