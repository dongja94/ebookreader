package com.begent.ebookreader.ui

import android.graphics.BitmapFactory
import androidx.compose.ui.text.TextMeasurer
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.unit.Constraints
import com.begent.ebookreader.epub.Block
import kotlinx.coroutines.yield
import kotlin.math.ceil
import kotlin.math.min

/**
 * 페이지 방식으로 읽을 때 한 화면에 들어가는 조각.
 * 문단은 줄 단위로 나뉘어 여러 페이지에 걸칠 수 있다.
 * [offsetPx] 는 조각이 문단 맨 위에서 몇 px 아래에서 시작하는지로, 스크롤 방식의 offset 과 같은 뜻이다.
 */
sealed interface Piece {
    val block: Int
    val offsetPx: Float
}

/** 문단의 [start, end) 글자. first/last 는 문단의 처음·끝 조각인지 */
data class TextPiece(
    override val block: Int,
    val start: Int,
    val end: Int,
    override val offsetPx: Float,
    val first: Boolean,
    val last: Boolean,
) : Piece

data class ImagePiece(override val block: Int, val heightPx: Int) : Piece {
    override val offsetPx: Float get() = 0f
}

class BookPage(val pieces: List<Piece>) {
    val block: Int get() = pieces.first().block
    val offsetPx: Float get() = pieces.first().offsetPx
}

/** 나눈 페이지들과 처음 보여 줄 페이지 */
class Paged(val pages: List<BookPage>, val start: Int, val fontSize: Float)

/** 페이지 나누기에 쓰는 크기 (모두 px). 여백은 화면이 그릴 때처럼 정수 px(roundToPx) 로 받는다 */
data class PageMetrics(
    val width: Int,
    val height: Int,
    val paraGap: Int,
    val headingTop: Int,
    /** 그림 위아래 여백 합 */
    val imagePad: Int,
    /** 본문 한 줄 높이: 제목 밑에 본문이 두 줄도 안 들어가면 제목을 다음 페이지로 넘긴다 */
    val bodyLine: Float,
)

fun Block.textOrNull(): String? = when (this) {
    is Block.Para -> text
    is Block.Heading -> text
    is Block.Image -> null
}

private fun imageSize(path: String): Pair<Int, Int>? = runCatching {
    val o = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    BitmapFactory.decodeFile(path, o)
    if (o.outWidth > 0 && o.outHeight > 0) o.outWidth to o.outHeight else null
}.getOrNull()

/** 그림이 페이지에서 차지할 높이 (페이지보다 크면 줄인다) */
fun imageHeight(path: String, m: PageMetrics): Int {
    val (w, h) = imageSize(path) ?: (4 to 3)
    val natural = m.width * h / w.toFloat()
    return min(natural, (m.height - m.imagePad).toFloat()).coerceAtLeast(24f).toInt()
}

/**
 * 블록들을 페이지로 나눈다. 문단은 TextMeasurer 로 줄을 재서, 화면에 남은 높이만큼 줄 단위로 자른다.
 * 그려 볼 때와 같은 스타일([styleFor], LineBreak.Simple)을 써야 줄이 똑같이 나뉜다.
 * 높이는 화면이 그리는 대로 센다: 조각마다 따로 그린 Text 의 높이(정수 px 로 올림)와 정수 px 여백.
 * (소수 px 로 더하면 한 페이지에 조각이 많을 때 오차가 쌓여 맨 아래 줄이 잘렸다)
 * 글자 재기는 화면을 그리는 메인 스레드에서 한다 (다른 스레드에서 재면 가끔 결과가 달라진다).
 * 대신 조금씩 쉬어 가며 화면이 멈추지 않게 한다.
 */
suspend fun paginate(
    blocks: List<Block>,
    measurer: TextMeasurer,
    styleFor: (Block) -> TextStyle,
    m: PageMetrics,
    chapterStarts: Set<Int> = emptySet(),
): List<BookPage> {
    val pages = ArrayList<BookPage>()
    var cur = ArrayList<Piece>()
    var y = 0
    val limit = m.height - 1 // 1px 여유
    fun flush() {
        if (cur.isNotEmpty()) {
            pages += BookPage(cur)
            cur = ArrayList()
        }
        y = 0
    }
    // 화면에 그릴 조각과 똑같은 글자(끝 줄바꿈 제외)를 따로 재서 높이를 정수 px 로
    fun pieceHeight(text: String, start: Int, end: Int, style: TextStyle): Int {
        val slice = text.substring(start, end).trimEnd('\n', '\r')
        return ceil(measurer.measure(slice, style, constraints = Constraints(maxWidth = m.width), skipCache = true).size.height.toFloat()).toInt()
    }
    blocks.forEachIndexed { i, b ->
        if (i % 25 == 0) yield()
        if (i in chapterStarts) flush() // 장은 새 페이지에서 시작한다
        when (b) {
            is Block.Image -> {
                val h = imageHeight(b.path, m)
                if (cur.isNotEmpty() && y + h + m.imagePad > limit) flush()
                cur += ImagePiece(i, h)
                y += h + m.imagePad
            }
            is Block.Para, is Block.Heading -> {
                val text = b.textOrNull().orEmpty()
                val style = styleFor(b)
                val layout = measurer.measure(
                    text = text,
                    style = style,
                    constraints = Constraints(maxWidth = m.width),
                    skipCache = true,
                )
                val n = layout.lineCount
                val headingGap = if (b is Block.Heading) m.headingTop else 0
                // 제목이 페이지 맨 아래에 혼자 남지 않게
                if (b is Block.Heading && cur.isNotEmpty() &&
                    y + headingGap + layout.size.height + m.paraGap + m.bodyLine * 2 > limit
                ) flush()
                var k = 0
                while (k < n) {
                    if (k == 0 && cur.isNotEmpty()) y += headingGap // 제목 위 여백은 페이지 맨 위가 아닐 때만
                    val s = k
                    val base = layout.getLineTop(s)
                    while (k < n && y + (layout.getLineBottom(k) - base) <= limit) k++
                    if (k == s) {
                        if (cur.isEmpty()) k++ // 한 줄도 안 들어가는 아주 작은 화면: 그래도 한 줄은 넣는다
                        else { flush(); continue }
                    }
                    val startC = layout.getLineStart(s)
                    // 실제로 그릴 높이로 확인하고, 넘치면 줄을 하나씩 뺀다
                    var h = pieceHeight(text, startC, if (k < n) layout.getLineStart(k) else text.length, style)
                    while (y + h > limit && k - s > 1) {
                        k--
                        h = pieceHeight(text, startC, layout.getLineStart(k), style)
                    }
                    if (y + h > limit && cur.isNotEmpty()) { flush(); k = s; continue }
                    val endC = if (k < n) layout.getLineStart(k) else text.length
                    cur += TextPiece(i, startC, endC, base, first = s == 0, last = k >= n)
                    y += h
                    if (k < n) flush()
                }
                y += m.paraGap
            }
        }
    }
    flush()
    if (pages.isEmpty()) pages += BookPage(listOf(ImagePiece(0, 0)))
    return pages
}

/** 블록의 그 글자가 들어 있는 페이지 (책 읽어주기가 따라 넘길 때) */
fun List<BookPage>.pageForChar(block: Int, char: Int): Int {
    val from = pageFor(block)
    for (p in from until minOf(size, from + 200)) {
        val hit = this[p].pieces.any { it is TextPiece && it.block == block && char >= it.start && char < it.end }
        if (hit) return p
        if (this[p].block > block) break
    }
    return from
}

/** 블록의 그 위치(문단 맨 위에서 offsetPx 아래)가 들어 있는 페이지 */
fun List<BookPage>.pageFor(block: Int, offsetPx: Float = 0f): Int {
    var lo = 0
    var hi = size - 1
    var ans = 0
    while (lo <= hi) {
        val mid = (lo + hi) ushr 1
        val p = this[mid]
        val before = p.block < block || (p.block == block && p.offsetPx <= offsetPx + 1f)
        if (before) { ans = mid; lo = mid + 1 } else hi = mid - 1
    }
    return ans
}
