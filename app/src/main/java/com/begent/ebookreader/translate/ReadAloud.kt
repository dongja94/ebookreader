package com.begent.ebookreader.translate

import android.content.Context
import android.os.Handler
import android.os.Looper
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import java.text.BreakIterator
import java.util.Locale

/**
 * 책 읽어주기 (안드로이드 TTS).
 * 문단(블록)을 문장으로 나눠 차례로 읽고, 지금 읽는 문장 위치를 [state] 로 알려 준다
 * (화면은 그 문장을 칠하고, 페이지를 따라 넘긴다).
 * 끊김 없이 이어 읽도록 지금 문단 뒤로 두 문단을 미리 TTS 대기열에 넣어 둔다.
 *
 * @param texts 블록마다 읽을 글 (그림처럼 글이 없으면 null)
 * @param language 책 언어 (EPUB 의 dc:language). 비어 있으면 글자로 짐작한다
 */
class ReadAloud(context: Context, private val texts: List<String?>, language: String, rate: Float) {
    /** 지금 읽는 곳: 블록 번호와 그 글의 [start, end) */
    data class Pos(val block: Int, val start: Int, val end: Int)

    data class Status(
        /** 읽어주기 화면(조절 버튼)이 켜져 있음 */
        val active: Boolean = false,
        val playing: Boolean = false,
        val cur: Pos? = null,
        val rate: Float = 1f,
        val message: String? = null,
    )

    private val main = Handler(Looper.getMainLooper())
    private val _state = MutableStateFlow(Status(rate = rate))
    val state: StateFlow<Status> = _state.asStateFlow()

    private var ready = false
    private var pending: Pos? = null // TTS 준비 전에 누른 "읽기"
    private var gen = 0 // stop 할 때마다 올려서, 그 전에 넣은 문장의 콜백은 무시한다
    private var lastQueued = -1 // 대기열에 넣은 마지막 블록
    private var lastId: String? = null // 대기열의 마지막 문장
    private val locale = pickLocale(language)
    private var spoken: Locale? = null // 지금 TTS 에 정해 둔 언어 (문장마다 바꿀 때 같은 값이면 다시 정하지 않는다)
    private val missing = HashSet<String>() // 음성이 없다고 이미 알린 언어

    private val tts: TextToSpeech = TextToSpeech(context.applicationContext) { status -> main.post { onInit(status) } }

    private fun onInit(status: Int) {
        if (status != TextToSpeech.SUCCESS) {
            update { it.copy(playing = false, message = "이 기기에서 음성 읽기(TTS)를 쓸 수 없습니다") }
            return
        }
        useLocale(locale)
        tts.setSpeechRate(_state.value.rate)
        tts.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
            override fun onStart(id: String) = main.post { started(id) }.let { }
            override fun onDone(id: String) = main.post { done(id) }.let { }
            @Deprecated("Deprecated in Java")
            override fun onError(id: String) = main.post { done(id) }.let { }
            override fun onError(id: String, errorCode: Int) = main.post { done(id) }.let { }
        })
        ready = true
        pending?.let { pending = null; speakFrom(it.block, it.start) }
    }

    private inline fun update(f: (Status) -> Status) { _state.value = f(_state.value) }

    /** 그 블록의 그 글자부터 읽기 시작 (읽어주기 화면도 켠다) */
    fun start(block: Int, char: Int = 0) {
        update { it.copy(active = true, message = null) }
        speakFrom(block, char)
    }

    fun pause() {
        gen++
        if (ready) tts.stop()
        update { it.copy(playing = false) }
    }

    fun resume() {
        val c = _state.value.cur ?: Pos(firstText(0) ?: return, 0, 0)
        speakFrom(c.block, c.start)
    }

    /** 다음 문단 */
    fun next() {
        val c = _state.value.cur ?: return
        val b = firstText(c.block + 1) ?: return
        speakFrom(b, 0)
    }

    /** 이 문단 처음으로 (이미 처음이면 앞 문단) */
    fun prev() {
        val c = _state.value.cur ?: return
        val b = if (c.start > 0) c.block else lastText(c.block - 1) ?: c.block
        speakFrom(b, 0)
    }

    fun setRate(rate: Float) {
        update { it.copy(rate = rate) }
        if (ready) tts.setSpeechRate(rate)
        if (_state.value.playing) _state.value.cur?.let { speakFrom(it.block, it.start) }
    }

    /** 읽기를 멈추고 조절 버튼도 닫는다 */
    fun close() {
        pause()
        update { it.copy(active = false, cur = null, message = null) }
    }

    fun clearMessage() = update { it.copy(message = null) }

    fun shutdown() {
        gen++
        runCatching { tts.stop(); tts.shutdown() }
    }

    // ---------------------------------------------------------------

    private fun speakFrom(block: Int, char: Int) {
        val b = firstText(block)
        if (b == null) { update { it.copy(playing = false) }; return }
        if (!ready) {
            pending = Pos(b, char, char)
            update { it.copy(playing = true) }
            return
        }
        gen++
        tts.stop()
        lastQueued = -1
        lastId = null
        val from = if (b == block) char else 0
        val firstPos = sentences(texts[b]!!, from).firstOrNull()?.let { Pos(b, it.first, it.last + 1) }
        update { it.copy(playing = true, cur = firstPos ?: Pos(b, from, from)) }
        enqueue(b, from, TextToSpeech.QUEUE_FLUSH)
        fillAhead(b)
    }

    /** 블록 하나를 문장 단위로 대기열에 넣는다 */
    private fun enqueue(block: Int, from: Int, mode: Int) {
        var m = mode
        val text = texts[block] ?: return
        for (r in sentences(text, from)) {
            val id = "$gen:$block:${r.first}:${r.last + 1}"
            val sentence = text.substring(r.first, r.last + 1)
            // 언어는 speak 할 때 정해진 값이 그 문장에 붙는다: 영어 책 속 한글 문장은 한국어 음성으로
            useLocale(scriptLocale(sentence, strict = false) ?: locale)
            tts.speak(sentence, m, null, id)
            m = TextToSpeech.QUEUE_ADD
            lastId = id
        }
        lastQueued = block
    }

    /** 지금 읽는 블록 뒤로 두 블록이 대기열에 있게 한다 */
    private fun fillAhead(current: Int) {
        var guard = 0
        while (guard++ < 50) {
            val queuedAhead = (current + 1..lastQueued).count { texts.getOrNull(it)?.isNotBlank() == true }
            if (queuedAhead >= 2) return
            val nb = firstText(lastQueued + 1) ?: return
            enqueue(nb, 0, TextToSpeech.QUEUE_ADD)
        }
    }

    private fun parse(id: String): Pair<Int, Pos>? {
        val p = id.split(':')
        if (p.size != 4) return null
        return p[0].toInt() to Pos(p[1].toInt(), p[2].toInt(), p[3].toInt())
    }

    private fun started(id: String) {
        val (g, pos) = parse(id) ?: return
        if (g != gen) return
        update { it.copy(cur = pos, playing = true) }
        fillAhead(pos.block)
    }

    private fun done(id: String) {
        val (g, _) = parse(id) ?: return
        if (g != gen) return
        // 대기열의 마지막 문장을 다 읽었고 더 읽을 블록이 없으면 끝
        if (id == lastId && firstText(lastQueued + 1) == null) {
            update { it.copy(playing = false, message = "책 끝까지 읽었습니다") }
        }
    }

    private fun firstText(from: Int): Int? =
        (from.coerceAtLeast(0) until texts.size).firstOrNull { texts[it]?.isNotBlank() == true }

    private fun lastText(from: Int): Int? =
        (from.coerceAtMost(texts.size - 1) downTo 0).firstOrNull { texts[it]?.isNotBlank() == true }

    /** from 부터 문장들의 범위 (앞뒤 공백 제외, 너무 긴 문장은 나눈다) */
    private fun sentences(text: String, from: Int): List<IntRange> {
        val out = ArrayList<IntRange>()
        val it = BreakIterator.getSentenceInstance(locale)
        it.setText(text)
        var s = it.first()
        var e = it.next()
        while (e != BreakIterator.DONE) {
            var a = maxOf(s, from)
            var b = e
            while (a < b && text[a].isWhitespace()) a++
            while (b > a && text[b - 1].isWhitespace()) b--
            while (a < b) { // TTS 한 번에 넣을 수 있는 길이 제한
                val end = minOf(b, a + MAX_CHUNK)
                out += a until end
                a = end
            }
            s = e
            e = it.next()
        }
        return out.filter { it.last >= from }
    }

    /** TTS 언어를 바꾼다. 그 언어 음성이 없으면 한 번 알린다 */
    private fun useLocale(l: Locale) {
        if (l == spoken) return
        spoken = l
        val r = tts.setLanguage(l)
        if ((r == TextToSpeech.LANG_MISSING_DATA || r == TextToSpeech.LANG_NOT_SUPPORTED) && missing.add(l.language)) {
            update { it.copy(message = "${l.getDisplayLanguage(Locale.KOREAN)} 음성이 설치되어 있지 않습니다. 설정 → 텍스트 음성 변환에서 음성 데이터를 설치하세요") }
        }
    }

    /**
     * 책 언어. 실제 글자를 먼저 본다: 한글 책인데 dc:language 가 en 으로 잘못 적힌 EPUB 이 많아서,
     * 적힌 언어를 그대로 쓰면 영어 음성이 한글을 읽지 못한다.
     */
    private fun pickLocale(language: String): Locale {
        val sample = texts.asSequence().filterNotNull().take(60).joinToString(" ").take(6000)
        scriptLocale(sample, strict = true)?.let { return it }
        val tag = language.trim()
        if (tag.isNotEmpty()) {
            val l = Locale.forLanguageTag(tag)
            if (l.language.length in 2..3) return withCountry(l)
        }
        return if (sample.any { it in 'a'..'z' || it in 'A'..'Z' }) Locale.US else withCountry(Locale.getDefault())
    }

    companion object {
        private val MAX_CHUNK = minOf(TextToSpeech.getMaxSpeechInputLength(), 3000)

        /** 국가가 없으면 흔한 지역을 붙인다 (일부 TTS 엔진은 "ko" 만으로는 음성을 못 고른다) */
        fun withCountry(l: Locale): Locale = if (l.country.isNotEmpty()) l else when (l.language) {
            "ko" -> Locale.KOREA
            "ja" -> Locale.JAPAN
            "zh" -> Locale.CHINA
            "en" -> Locale.US
            else -> l
        }

        /**
         * 글자로 본 언어. 한글·가나는 조금만 있어도 그 언어로 본다.
         * strict 면(책 전체 표본) 영어 글자보다 많을 때만, 아니면(문장 하나) 한 글자라도 있으면.
         */
        fun scriptLocale(text: String, strict: Boolean): Locale? {
            var hangul = 0; var kana = 0; var han = 0; var latin = 0
            for (c in text) when (c) {
                in '\uAC00'..'\uD7A3', in '\u3131'..'\u318E' -> hangul++
                in '\u3040'..'\u30FF' -> kana++
                in '\u4E00'..'\u9FFF' -> han++
                in 'a'..'z', in 'A'..'Z' -> latin++
            }
            // 영어 글자는 한 글자가 한 음절보다 짧으므로 4로 나눠 견준다
            val words = latin / 4
            return when {
                hangul > 0 && (!strict || hangul >= words) -> Locale.KOREA
                kana > 0 && (!strict || kana + han >= words) -> Locale.JAPAN
                strict && han > 0 && han >= words -> Locale.CHINA
                else -> null
            }
        }
    }
}
