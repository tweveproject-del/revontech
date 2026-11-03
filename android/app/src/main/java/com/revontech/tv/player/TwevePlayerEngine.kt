package com.revontech.tv.player

import android.content.Context
import android.os.Handler
import android.os.Looper
import android.util.Log
import androidx.annotation.OptIn
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.MimeTypes
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.DefaultDataSource
import androidx.media3.datasource.okhttp.OkHttpDataSource
import androidx.media3.exoplayer.DefaultLoadControl
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.dash.DashMediaSource
import androidx.media3.exoplayer.drm.DefaultDrmSessionManager
import androidx.media3.exoplayer.drm.FrameworkMediaDrm
import androidx.media3.exoplayer.drm.LocalMediaDrmCallback
import androidx.media3.exoplayer.hls.HlsMediaSource
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import androidx.media3.exoplayer.source.MediaSource
import androidx.media3.exoplayer.upstream.DefaultAllocator
import androidx.media3.exoplayer.upstream.DefaultLoadErrorHandlingPolicy
import okhttp3.ConnectionPool
import okhttp3.OkHttpClient
import java.net.CookieHandler
import java.net.CookieManager
import java.net.CookiePolicy
import java.util.concurrent.TimeUnit

/**
 * Robust Media3-based player engine for RevonTV.
 * Handles HLS and DASH streams with optional ClearKey DRM, custom Referer headers,
 * anti-buffering buffer control, and smart stall recovery.
 */
@OptIn(UnstableApi::class)
class TwevePlayerEngine(private val context: Context) {

    companion object {
        private const val TAG = "TwevePlayerEngine"
        private const val CHROME_UA =
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36"

        private val sharedHttpClient: OkHttpClient by lazy {
            OkHttpClient.Builder()
                .connectTimeout(15, TimeUnit.SECONDS)
                .readTimeout(20, TimeUnit.SECONDS)
                .followRedirects(true)
                .followSslRedirects(true)
                .retryOnConnectionFailure(true)
                .connectionPool(ConnectionPool(10, 5, TimeUnit.MINUTES))
                .build()
        }
    }

    var player: ExoPlayer? = null
        private set

    var onStateChanged: ((Int) -> Unit)? = null
    var onError: ((PlaybackException) -> Unit)? = null
    var onStallDetected: (() -> Unit)? = null

    private var currentUrl: String? = null
    private var currentType: String = "hls"
    private var currentKid: String? = null
    private var currentKey: String? = null
    private var currentReferer: String? = null

    private val handler = Handler(Looper.getMainLooper())
    private var lastPosition = -1L
    private var stallCount = 0
    private var softRecoveryAttempted = false

    private val watchdog = object : Runnable {
        override fun run() {
            val p = player ?: return
            if (p.playWhenReady && (p.playbackState == Player.STATE_READY || p.playbackState == Player.STATE_BUFFERING)) {
                val pos = p.currentPosition
                if (p.playbackState == Player.STATE_BUFFERING || (pos == lastPosition && pos >= 0)) {
                    stallCount++
                    val threshold = 12 // ~18 seconds before intervention
                    if (stallCount >= threshold) {
                        stallCount = 0
                        if (!softRecoveryAttempted) {
                            softRecoveryAttempted = true
                            Log.w(TAG, "Soft stall recovery at position $pos")
                            try {
                                p.seekToDefaultPosition()
                                p.prepare()
                                p.playWhenReady = true
                            } catch (e: Exception) {
                                onStallDetected?.invoke()
                            }
                        } else {
                            softRecoveryAttempted = false
                            Log.w(TAG, "Hard stall detected at position $pos")
                            onStallDetected?.invoke()
                        }
                    }
                } else {
                    stallCount = 0
                    softRecoveryAttempted = false
                    lastPosition = pos
                }
            } else {
                stallCount = 0
            }
            handler.postDelayed(this, 1500)
        }
    }

    private val listener = object : Player.Listener {
        override fun onPlaybackStateChanged(state: Int) {
            if (state == Player.STATE_READY) {
                stallCount = 0
                softRecoveryAttempted = false
                lastPosition = -1
            }
            onStateChanged?.invoke(state)
        }

        override fun onPlayerError(error: PlaybackException) {
            Log.e(TAG, "Player error: ${error.errorCodeName}", error)
            onError?.invoke(error)
        }
    }

    /**
     * Create the player, build the media source, and start playback.
     */
    fun startPlayback(
        url: String,
        type: String = "hls",
        kid: String? = null,
        key: String? = null,
        referer: String? = null
    ) {
        release() // Always start fresh

        currentUrl = url
        currentType = type
        currentKid = kid
        currentKey = key
        currentReferer = referer

        Log.d(TAG, "startPlayback: type=$type url=$url referer=$referer kid=${kid?.take(8)}...")

        // Cookie management for session-based streams
        if (CookieHandler.getDefault() == null) {
            val cm = CookieManager()
            cm.setCookiePolicy(CookiePolicy.ACCEPT_ORIGINAL_SERVER)
            CookieHandler.setDefault(cm)
        }

        // Determine Referer and Origin headers
        val isFawaStream = !referer.isNullOrBlank() ||
            url.contains("193.47.62.", ignoreCase = true) ||
            url.contains("rtmpcdn.com", ignoreCase = true) ||
            url.contains("kinescopecdn.net", ignoreCase = true) ||
            url.contains("aarray.cn", ignoreCase = true) ||
            url.contains("fawanews", ignoreCase = true)

        val effectiveReferer = when {
            !referer.isNullOrBlank() -> referer
            isFawaStream -> "http://www.fawanews.sc/"
            else -> "https://www.google.com/"
        }
        val effectiveOrigin = try {
            val u = java.net.URI(effectiveReferer)
            "${u.scheme}://${u.authority}"
        } catch (_: Exception) {
            if (isFawaStream) "http://www.fawanews.sc" else "https://www.google.com"
        }

        // OkHttp DataSource factory with connection pooling and CDN headers
        val httpFactory = OkHttpDataSource.Factory(sharedHttpClient)
            .setUserAgent(CHROME_UA)
            .setDefaultRequestProperties(
                mapOf(
                    "Referer" to effectiveReferer,
                    "Origin" to effectiveOrigin
                )
            )

        val dataSourceFactory = DefaultDataSource.Factory(context, httpFactory)

        // Determine stream format
        val isDash = type.equals("dash", true) || type.equals("shaka", true) || url.contains(".mpd", true)

        // Build MediaItem with live configuration to prevent edge starvation buffering
        val mimeType = if (isDash) MimeTypes.APPLICATION_MPD else MimeTypes.APPLICATION_M3U8
        val liveConfig = MediaItem.LiveConfiguration.Builder()
            .setTargetOffsetMs(12_000)
            .setMinOffsetMs(6_000)
            .setMaxOffsetMs(45_000)
            .setMinPlaybackSpeed(0.97f)
            .setMaxPlaybackSpeed(1.03f)
            .build()

        val mediaItemBuilder = MediaItem.Builder()
            .setUri(url)
            .setMimeType(mimeType)
            .setLiveConfiguration(liveConfig)

        // DRM setup
        var drmManager: DefaultDrmSessionManager? = null
        if (!kid.isNullOrBlank() && !key.isNullOrBlank()) {
            try {
                val kidB64 = toBase64Url(kid.trim())
                val keyB64 = toBase64Url(key.trim())
                Log.d(TAG, "ClearKey DRM: kid=$kidB64 key=$keyB64")

                val json = """{"keys":[{"kty":"oct","k":"$keyB64","kid":"$kidB64"}],"type":"temporary"}"""
                val callback = LocalMediaDrmCallback(json.toByteArray(Charsets.UTF_8))

                drmManager = DefaultDrmSessionManager.Builder()
                    .setUuidAndExoMediaDrmProvider(C.CLEARKEY_UUID, FrameworkMediaDrm.DEFAULT_PROVIDER)
                    .setMultiSession(true)
                    .build(callback)

                mediaItemBuilder.setDrmConfiguration(
                    MediaItem.DrmConfiguration.Builder(C.CLEARKEY_UUID).build()
                )
            } catch (e: Exception) {
                Log.e(TAG, "DRM setup failed", e)
            }
        }

        val mediaItem = mediaItemBuilder.build()

        // Resilient error handling policy (6 retries per segment/manifest before failing)
        val loadErrorPolicy = DefaultLoadErrorHandlingPolicy(6)

        // Build MediaSource
        val mediaSource: MediaSource = if (isDash) {
            val factory = DashMediaSource.Factory(dataSourceFactory)
                .setLoadErrorHandlingPolicy(loadErrorPolicy)
            if (drmManager != null) factory.setDrmSessionManagerProvider { drmManager }
            factory.createMediaSource(mediaItem)
        } else {
            val factory = HlsMediaSource.Factory(dataSourceFactory)
                .setAllowChunklessPreparation(true)
                .setLoadErrorHandlingPolicy(loadErrorPolicy)
            factory.createMediaSource(mediaItem)
        }

        // Anti-buffering load control: fast startup (1.5s) + generous buffer cushion (25s - 75s)
        val loadControl = DefaultLoadControl.Builder()
            .setAllocator(DefaultAllocator(true, 16 * 1024))
            .setBufferDurationsMs(
                25_000, // minBufferMs
                75_000, // maxBufferMs
                1_500,  // bufferForPlaybackMs (fast initial start)
                3_000   // bufferForPlaybackAfterRebufferMs (smooth rebuffer recovery)
            )
            .setBackBuffer(15_000, true)
            .setTargetBufferBytes(C.LENGTH_UNSET)
            .setPrioritizeTimeOverSizeThresholds(true)
            .build()

        // Build default media source factory for the ExoPlayer builder
        val msFactory = DefaultMediaSourceFactory(dataSourceFactory)
            .setLoadErrorHandlingPolicy(loadErrorPolicy)
        if (drmManager != null) msFactory.setDrmSessionManagerProvider { drmManager }

        // Create ExoPlayer
        val exo = ExoPlayer.Builder(context)
            .setLoadControl(loadControl)
            .setMediaSourceFactory(msFactory)
            .build()

        exo.addListener(listener)
        exo.setMediaSource(mediaSource)
        exo.prepare()
        exo.playWhenReady = true

        player = exo
        Log.d(TAG, "Player created and playing. player=$exo")

        // Start watchdog
        handler.removeCallbacks(watchdog)
        handler.postDelayed(watchdog, 3000)
    }

    fun reload() {
        val url = currentUrl ?: return
        startPlayback(url, currentType, currentKid, currentKey, currentReferer)
    }

    fun play() { player?.playWhenReady = true }
    fun pause() { player?.playWhenReady = false }
    fun currentPosition(): Long = player?.currentPosition ?: 0L

    fun release() {
        handler.removeCallbacks(watchdog)
        player?.removeListener(listener)
        player?.release()
        player = null
        stallCount = 0
        softRecoveryAttempted = false
        lastPosition = -1
    }

    /**
     * Convert a kid/key string to Base64URL format.
     * Handles hex strings (32 or 16 chars), UUID strings, and passthrough Base64.
     */
    private fun toBase64Url(input: String): String {
        val stripped = input.replace("-", "").replace(" ", "")

        // Check if it's hex (32 or 16 hex chars)
        if ((stripped.length == 32 || stripped.length == 16) && stripped.matches(Regex("^[0-9A-Fa-f]+$"))) {
            val bytes = ByteArray(stripped.length / 2) { i ->
                ((Character.digit(stripped[i * 2], 16) shl 4) + Character.digit(stripped[i * 2 + 1], 16)).toByte()
            }
            return android.util.Base64.encodeToString(bytes, android.util.Base64.URL_SAFE or android.util.Base64.NO_PADDING or android.util.Base64.NO_WRAP)
        }

        // Already Base64 — just normalize to URL-safe
        return input.replace('+', '-').replace('/', '_').trimEnd('=')
    }
}
