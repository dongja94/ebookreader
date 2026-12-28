package com.begent.ebookreader.ui

import android.app.Activity
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.gestures.detectTransformGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.VolumeUp
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.Translate
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Slider
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.core.view.WindowCompat
import coil.compose.AsyncImage
import com.begent.ebookreader.data.ReaderTheme
import com.begent.ebookreader.translate.DictionaryService
import com.begent.ebookreader.translate.Speaker
import com.begent.ebookreader.translate.TranslatorService
import com.begent.ebookreader.translate.WordInfo
import kotlinx.coroutines.launch
import kotlin.math.roundToInt

data class ReaderColors(
    val bg: Color,
    val text: Color,
    val sub: Color,
    val transBg: Color,
    val highlight: Color,
)

fun readerColors(theme: ReaderTheme): ReaderColors = when (theme) {
    ReaderTheme.LIGHT -> ReaderColors(
        Color(0xFFFFFFFF), Color(0xFF1F1F1F), Color(0xFF707070), Color(0xFFEAF3EE), Color(0x66F2B84B),
    )
    ReaderTheme.SEPIA -> ReaderColors(
        Color(0xFFF4ECD8), Color(0xFF4B3A2A), Color(0xFF7D6A55), Color(0xFFE6D9BC), Color(0x66D9822B),
    )
    ReaderTheme.DARK -> ReaderColors(
        Color(0xFF141414), Color(0xFFD9D9D9), Color(0xFF9A9A9A), Color(0xFF1E2B26), Color(0x80B58B2E),
    )
}

/** 리더 테마에 맞춰 상태바 아이콘 색을 바꾸고, 나갈 때 되돌린다. */
@Composable
fun SystemBarAppearance(lightBars: Boolean) {
    val view = LocalView.current
    if (view.isInEditMode) return
    DisposableEffect(lightBars) {
        val window = (view.context as? Activity)?.window
        val controller = window?.let { WindowCompat.getInsetsController(it, view) }
        val prevStatus = controller?.isAppearanceLightStatusBars
        val prevNav = controller?.isAppearanceLightNavigationBars
        controller?.isAppearanceLightStatusBars = lightBars
        controller?.isAppearanceLightNavigationBars = lightBars
        onDispose {
            if (controller != null && prevStatus != null && prevNav != null) {
                controller.isAppearanceLightStatusBars = prevStatus
                controller.isAppearanceLightNavigationBars = prevNav
            }
        }
    }
}

private sealed interface Res<out T> {
    data object Loading : Res<Nothing>
    data class Ok<T>(val value: T) : Res<T>
    data class Err(val message: String) : Res<Nothing>
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun WordSheet(sel: WordSel, speaker: Speaker, onDismiss: () -> Unit) {
    val scope = rememberCoroutineScope()
    val normalized = remember(sel.word) { DictionaryService.normalize(sel.word) }
    val modelState by TranslatorService.state.collectAsState()

    val dict by produceState<Res<WordInfo?>>(Res.Loading, normalized) {
        value = try {
            Res.Ok(DictionaryService.lookup(normalized))
        } catch (e: Exception) {
            Res.Err("사전을 불러오지 못했습니다 (인터넷 연결 확인)")
        }
    }
    val korean by produceState<Res<String>>(Res.Loading, normalized) {
        value = try {
            Res.Ok(TranslatorService.translate(normalized))
        } catch (e: Exception) {
            Res.Err(e.message ?: "번역 실패")
        }
    }
    var sentenceKo by remember(sel) { mutableStateOf<Res<String>?>(null) }

    val d = dict
    val headword = (d as? Res.Ok)?.value?.word?.ifBlank { null } ?: normalized

    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = false),
    ) {
        Column(
            Modifier.fillMaxWidth().verticalScroll(rememberScrollState())
                .padding(horizontal = 24.dp).padding(bottom = 32.dp).navigationBarsPadding(),
        ) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f)) {
                    Text(headword, style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.Bold)
                    val phonetic = (d as? Res.Ok)?.value?.phonetic
                    if (phonetic != null) {
                        Text(phonetic, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                }
                IconButton(onClick = { speaker.speak(headword) }) {
                    Icon(Icons.AutoMirrored.Outlined.VolumeUp, "발음 듣기")
                }
            }

            SectionLabel("한국어 뜻")
            when (val k = korean) {
                Res.Loading -> LoadingRow(
                    if (modelState == TranslatorService.ModelState.DOWNLOADING)
                        "번역 모델 내려받는 중… (최초 1회, 약 30MB)" else "번역 중…"
                )
                is Res.Ok -> Text(k.value, style = MaterialTheme.typography.titleLarge, color = MaterialTheme.colorScheme.primary)
                is Res.Err -> ErrorText(k.message)
            }

            SectionLabel("영영 사전")
            when (d) {
                Res.Loading -> LoadingRow("사전 검색 중…")
                is Res.Err -> ErrorText(d.message)
                is Res.Ok -> {
                    val info = d.value
                    if (info == null || info.parts.isEmpty()) {
                        Text("사전에서 찾을 수 없는 단어입니다.", color = MaterialTheme.colorScheme.onSurfaceVariant)
                    } else {
                        info.parts.forEach { pos ->
                            Text(
                                pos.name,
                                style = MaterialTheme.typography.labelLarge,
                                fontStyle = FontStyle.Italic,
                                color = MaterialTheme.colorScheme.secondary,
                                modifier = Modifier.padding(top = 8.dp, bottom = 2.dp),
                            )
                            pos.senses.forEachIndexed { idx, s ->
                                Text("${idx + 1}. ${s.definition}", style = MaterialTheme.typography.bodyMedium)
                                s.example?.let {
                                    Text(
                                        "“$it”",
                                        style = MaterialTheme.typography.bodySmall,
                                        fontStyle = FontStyle.Italic,
                                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                                        modifier = Modifier.padding(start = 14.dp, bottom = 4.dp),
                                    )
                                }
                            }
                            if (pos.synonyms.isNotEmpty()) {
                                Text(
                                    "유의어: " + pos.synonyms.joinToString(", "),
                                    style = MaterialTheme.typography.bodySmall,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                                    modifier = Modifier.padding(top = 2.dp),
                                )
                            }
                        }
                    }
                }
            }

            SectionLabel("문장")
            Text(sel.sentence, style = MaterialTheme.typography.bodyMedium)
            Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                TextButton(onClick = { speaker.speak(sel.sentence) }) {
                    Icon(Icons.AutoMirrored.Outlined.VolumeUp, null, Modifier.size(18.dp))
                    Spacer(Modifier.width(6.dp))
                    Text("듣기")
                }
                TextButton(
                    onClick = {
                        sentenceKo = Res.Loading
                        scope.launch {
                            sentenceKo = try {
                                Res.Ok(TranslatorService.translate(sel.sentence))
                            } catch (e: Exception) {
                                Res.Err(e.message ?: "번역 실패")
                            }
                        }
                    },
                    enabled = sentenceKo == null,
                ) {
                    Icon(Icons.Outlined.Translate, null, Modifier.size(18.dp))
                    Spacer(Modifier.width(6.dp))
                    Text("문장 해석")
                }
            }
            when (val s = sentenceKo) {
                null -> Unit
                Res.Loading -> LoadingRow("번역 중…")
                is Res.Ok -> Text(
                    s.value,
                    style = MaterialTheme.typography.bodyMedium,
                    color = MaterialTheme.colorScheme.primary,
                )
                is Res.Err -> ErrorText(s.message)
            }
        }
    }
}

@Composable
private fun SectionLabel(text: String) {
    HorizontalDivider(Modifier.padding(top = 14.dp, bottom = 8.dp))
    Text(text, style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
    Spacer(Modifier.height(4.dp))
}

@Composable
private fun LoadingRow(text: String) {
    Row(verticalAlignment = Alignment.CenterVertically) {
        CircularProgressIndicator(Modifier.size(16.dp), strokeWidth = 2.dp)
        Spacer(Modifier.width(8.dp))
        Text(text, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
}

@Composable
private fun ErrorText(text: String) {
    Text(text, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.error)
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ReaderSettingsSheet(
    fontSize: Float,
    onFontSize: (Float) -> Unit,
    theme: ReaderTheme,
    onTheme: (ReaderTheme) -> Unit,
    lookupOn: Boolean,
    onLookup: (Boolean) -> Unit,
    pageMode: Boolean,
    onPageMode: (Boolean) -> Unit,
    onDismiss: () -> Unit,
) {
    ModalBottomSheet(onDismissRequest = onDismiss) {
        Column(Modifier.fillMaxWidth().padding(horizontal = 24.dp).padding(bottom = 32.dp).navigationBarsPadding()) {
            Text("글자 크기  ${fontSize.roundToInt()}", style = MaterialTheme.typography.titleSmall)
            Slider(
                value = fontSize,
                onValueChange = { onFontSize(it.roundToInt().toFloat()) },
                valueRange = 14f..30f,
                steps = 15,
            )
            Spacer(Modifier.height(12.dp))
            Text("배경", style = MaterialTheme.typography.titleSmall)
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.padding(top = 4.dp)) {
                listOf(ReaderTheme.LIGHT to "밝게", ReaderTheme.SEPIA to "세피아", ReaderTheme.DARK to "어둡게").forEach { (t, label) ->
                    FilterChip(selected = theme == t, onClick = { onTheme(t) }, label = { Text(label) })
                }
            }
            Spacer(Modifier.height(12.dp))
            Text("넘기는 방식", style = MaterialTheme.typography.titleSmall)
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.padding(top = 4.dp)) {
                FilterChip(selected = pageMode, onClick = { onPageMode(true) }, label = { Text("페이지 넘기기") })
                FilterChip(selected = !pageMode, onClick = { onPageMode(false) }, label = { Text("세로 스크롤") })
            }
            Spacer(Modifier.height(16.dp))
            Row(verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f)) {
                    Text("영어 해석 도우미", style = MaterialTheme.typography.titleSmall)
                    Text(
                        "단어 탭 → 뜻 보기 · 문단 길게 누르기 → 한국어 번역",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
                Switch(checked = lookupOn, onCheckedChange = onLookup)
            }
        }
    }
}

/** 사진 확대 보기 (두 손가락 확대, 두 번 탭) */
@Composable
fun ZoomImageDialog(model: Any, onDismiss: () -> Unit) {
    Dialog(onDismissRequest = onDismiss, properties = DialogProperties(usePlatformDefaultWidth = false)) {
        var scale by remember { mutableFloatStateOf(1f) }
        var offset by remember { mutableStateOf(Offset.Zero) }
        Box(
            Modifier.fillMaxSize().background(Color.Black)
                .pointerInput(Unit) {
                    detectTransformGestures { _, pan, zoom, _ ->
                        scale = (scale * zoom).coerceIn(1f, 6f)
                        offset = if (scale == 1f) Offset.Zero else offset + pan
                    }
                }
                .pointerInput(Unit) {
                    detectTapGestures(onDoubleTap = {
                        if (scale > 1f) { scale = 1f; offset = Offset.Zero } else scale = 2.5f
                    })
                },
        ) {
            AsyncImage(
                model = model,
                contentDescription = null,
                contentScale = ContentScale.Fit,
                modifier = Modifier.fillMaxSize().graphicsLayer(
                    scaleX = scale, scaleY = scale, translationX = offset.x, translationY = offset.y,
                ),
            )
            IconButton(onClick = onDismiss, modifier = Modifier.align(Alignment.TopEnd).statusBarsPadding()) {
                Icon(Icons.Outlined.Close, "닫기", tint = Color.White)
            }
        }
    }
}
