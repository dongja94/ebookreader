package com.begent.ebookreader.translate

import android.content.Context
import android.speech.tts.TextToSpeech
import com.google.mlkit.common.model.DownloadConditions
import com.google.mlkit.common.model.RemoteModelManager
import com.google.mlkit.nl.translate.TranslateLanguage
import com.google.mlkit.nl.translate.TranslateRemoteModel
import com.google.mlkit.nl.translate.Translation
import com.google.mlkit.nl.translate.TranslatorOptions
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.tasks.await
import java.io.IOException
import java.util.Locale

/**
 * Google ML Kit 온디바이스 번역 (영어 → 한국어).
 * 처음 한 번 약 30MB 모델을 내려받은 뒤에는 오프라인으로 동작한다.
 */
object TranslatorService {
    enum class ModelState { UNKNOWN, NOT_DOWNLOADED, DOWNLOADING, READY }

    private val client by lazy {
        Translation.getClient(
            TranslatorOptions.Builder()
                .setSourceLanguage(TranslateLanguage.ENGLISH)
                .setTargetLanguage(TranslateLanguage.KOREAN)
                .build()
        )
    }
    private val downloadLock = Mutex()
    private val _state = MutableStateFlow(ModelState.UNKNOWN)
    val state: StateFlow<ModelState> = _state.asStateFlow()

    suspend fun refreshState() {
        if (_state.value == ModelState.READY || _state.value == ModelState.DOWNLOADING) return
        val model = TranslateRemoteModel.Builder(TranslateLanguage.KOREAN).build()
        val downloaded = runCatching {
            RemoteModelManager.getInstance().isModelDownloaded(model).await()
        }.getOrDefault(false)
        _state.value = if (downloaded) ModelState.READY else ModelState.NOT_DOWNLOADED
    }

    private suspend fun ensureModel() = downloadLock.withLock {
        if (_state.value == ModelState.READY) return@withLock
        _state.value = ModelState.DOWNLOADING
        try {
            client.downloadModelIfNeeded(DownloadConditions.Builder().build()).await()
            _state.value = ModelState.READY
        } catch (e: Exception) {
            _state.value = ModelState.NOT_DOWNLOADED
            throw IOException("번역 모델을 내려받지 못했습니다. 인터넷 연결을 확인하세요.", e)
        }
    }

    suspend fun translate(text: String): String {
        ensureModel()
        return client.translate(text).await()
    }
}

/** 단어·문장 발음 (안드로이드 TTS, 미국 영어) */
class Speaker(context: Context) : TextToSpeech.OnInitListener {
    private val tts = TextToSpeech(context.applicationContext, this)
    private var ready = false

    override fun onInit(status: Int) {
        if (status == TextToSpeech.SUCCESS) {
            tts.language = Locale.US
            tts.setSpeechRate(0.9f)
            ready = true
        }
    }

    fun speak(text: String) {
        if (ready) tts.speak(text, TextToSpeech.QUEUE_FLUSH, null, "utt")
    }

    fun stop() {
        if (ready) tts.stop()
    }

    fun shutdown() {
        tts.stop()
        tts.shutdown()
    }
}
