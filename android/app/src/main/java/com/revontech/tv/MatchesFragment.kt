package com.revontech.tv

import android.content.Intent
import android.content.res.ColorStateList
import android.graphics.Color
import android.graphics.drawable.ColorDrawable
import android.graphics.drawable.GradientDrawable
import android.os.Bundle
import android.text.Editable
import android.text.TextWatcher
import android.view.Gravity
import android.view.LayoutInflater
import android.view.View
import android.view.ViewGroup
import android.widget.EditText
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import androidx.fragment.app.Fragment
import androidx.recyclerview.widget.GridLayoutManager
import androidx.recyclerview.widget.RecyclerView
import androidx.swiperefreshlayout.widget.SwipeRefreshLayout
import com.bumptech.glide.Glide
import com.bumptech.glide.load.model.GlideUrl
import com.bumptech.glide.load.model.LazyHeaders
import com.bumptech.glide.load.resource.drawable.DrawableTransitionOptions
import com.google.android.material.button.MaterialButton
import com.google.android.material.card.MaterialCardView
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import okhttp3.ConnectionPool
import okhttp3.OkHttpClient
import okhttp3.Request
import org.json.JSONArray
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Locale
import java.util.TimeZone
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.TimeUnit

class MatchesFragment : Fragment() {

    companion object {
        private const val FAWA_BASE_URL = "http://www.fawanews.sc"
        private const val FAWA_CLOUD_FN_URL = "https://us-central1-revontech-6c62d.cloudfunctions.net/fawaMatches"
        private const val USER_AGENT =
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36"

        private val ESPN_ENDPOINTS = listOf(
            "Soccer" to "https://site.api.espn.com/apis/site/v2/sports/soccer/all/scoreboard",
            "NBA Basketball" to "https://site.api.espn.com/apis/site/v2/sports/basketball/nba/scoreboard",
            "NHL Hockey" to "https://site.api.espn.com/apis/site/v2/sports/hockey/nhl/scoreboard",
            "NFL Football" to "https://site.api.espn.com/apis/site/v2/sports/football/nfl/scoreboard"
        )

        private val httpClient: OkHttpClient by lazy {
            OkHttpClient.Builder()
                .connectionPool(ConnectionPool(10, 5, TimeUnit.MINUTES))
                .connectTimeout(12, TimeUnit.SECONDS)
                .readTimeout(12, TimeUnit.SECONDS)
                .followRedirects(true)
                .followSslRedirects(true)
                .build()
        }

        private val pageStreamCache = ConcurrentHashMap<String, List<StreamSource>>()
        @Volatile private var memoryCachedMatches: List<MatchItem> = emptyList()
    }

    data class StreamSource(
        val label: String,
        val url: String
    )

    data class ChannelPageRef(
        val label: String,
        val pageUrl: String
    )

    data class EspnEvent(
        val espnId: String,
        val homeTeam: String,
        val awayTeam: String,
        val homeLogo: String,
        val awayLogo: String,
        val homeScore: String?,
        val awayScore: String?,
        val status: String, // "live" | "upcoming" | "done"
        val statusDetail: String,
        val matchTime: String,
        val competition: String,
        val leagueLogo: String
    )

    data class MatchItem(
        val matchId: String,
        val title: String,
        val homeTeam: String,
        val awayTeam: String,
        val competition: String,
        val timeText: String,
        val thumbnail: String,
        var sourceIcon: String = "",
        var homeLogo: String = "",
        var awayLogo: String = "",
        var homeScore: String? = null,
        var awayScore: String? = null,
        var status: String = "live", // "live" | "upcoming" | "done"
        var statusDetail: String = "LIVE",
        var fromFawa: Boolean = true,
        val channelPages: MutableList<ChannelPageRef> = mutableListOf(),
        val streams: MutableList<StreamSource> = mutableListOf()
    )

    private lateinit var rvMatches: RecyclerView
    private lateinit var swipeRefresh: SwipeRefreshLayout
    private lateinit var statusTabContainer: LinearLayout
    private lateinit var scrollCompetitions: View
    private lateinit var categoryContainer: LinearLayout
    private lateinit var loadingContainer: View
    private lateinit var emptyContainer: View
    private lateinit var tvMatchesCount: TextView
    private lateinit var etSearchMatches: EditText
    private lateinit var btnVipPass: MaterialButton
    private lateinit var btnRetryMatches: MaterialButton

    private val allMatches = mutableListOf<MatchItem>()
    private val filteredMatches = mutableListOf<MatchItem>()
    private val competitions = mutableListOf("All")
    private var selectedStatusTab = "all" // "all" | "live" | "upcoming" | "done"
    private var selectedCompetition = "All"
    private var searchQuery = ""

    private lateinit var adapter: MatchAdapter
    private val fragmentScope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
    private var fetchJob: Job? = null

    override fun onCreateView(
        inflater: LayoutInflater,
        container: ViewGroup?,
        savedInstanceState: Bundle?
    ): View? {
        val view = inflater.inflate(R.layout.fragment_matches, container, false)

        rvMatches = view.findViewById(R.id.rv_matches)
        swipeRefresh = view.findViewById(R.id.swipe_refresh_matches)
        statusTabContainer = view.findViewById(R.id.status_tab_container)
        scrollCompetitions = view.findViewById(R.id.scroll_competitions)
        categoryContainer = view.findViewById(R.id.category_container)
        loadingContainer = view.findViewById(R.id.loading_matches_container)
        emptyContainer = view.findViewById(R.id.empty_matches_container)
        tvMatchesCount = view.findViewById(R.id.tv_matches_count)
        etSearchMatches = view.findViewById(R.id.et_search_matches)
        btnVipPass = view.findViewById(R.id.btn_vip_pass)
        btnRetryMatches = view.findViewById(R.id.btn_retry_matches)

        setupRecyclerView()
        setupListeners()
        loadMatches(showLoading = true)

        return view
    }

    private fun setupRecyclerView() {
        val screenWidthDp = resources.configuration.screenWidthDp
        val columns = when {
            screenWidthDp >= 900 -> 3
            screenWidthDp >= 600 -> 2
            else -> 1
        }
        rvMatches.layoutManager = GridLayoutManager(context, columns)
        adapter = MatchAdapter(filteredMatches) { item ->
            openMatchStream(item)
        }
        rvMatches.adapter = adapter
    }

    private fun setupListeners() {
        swipeRefresh.setColorSchemeResources(R.color.primary, R.color.accent_gold)
        swipeRefresh.setOnRefreshListener {
            loadMatches(showLoading = false)
        }

        btnRetryMatches.setOnClickListener {
            loadMatches(showLoading = true)
        }

        btnVipPass.setOnClickListener {
            (activity as? MainActivity)?.loadPaymentFragment()
        }

        etSearchMatches.addTextChangedListener(object : TextWatcher {
            override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) {}
            override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) {
                searchQuery = s?.toString()?.trim() ?: ""
                filterMatches()
            }
            override fun afterTextChanged(s: Editable?) {}
        })
    }

    private fun applyMatchesToUi(fetchedMatches: List<MatchItem>) {
        if (!isAdded || context == null) return
        swipeRefresh.isRefreshing = false
        loadingContainer.visibility = View.GONE

        allMatches.clear()
        allMatches.addAll(fetchedMatches)

        val liveCount = allMatches.count { it.status == "live" }
        val upcomingCount = allMatches.count { it.status == "upcoming" }
        val doneCount = allMatches.count { it.status == "done" }

        tvMatchesCount.text = "$liveCount LIVE • $upcomingCount ZIJAZO • $doneCount MATOKEO (FT)"

        val uniqueComps = allMatches.map { it.competition }.distinct().filter { it.isNotEmpty() }
        competitions.clear()
        competitions.add("All")
        competitions.addAll(uniqueComps)
        if (!competitions.contains(selectedCompetition)) {
            selectedCompetition = "All"
        }

        setupStatusTabs()
        setupCompetitionChips()
        filterMatches()
    }

    private fun loadMatches(showLoading: Boolean) {
        fetchJob?.cancel()
        if (allMatches.isEmpty() && memoryCachedMatches.isNotEmpty()) {
            applyMatchesToUi(memoryCachedMatches)
        } else if (showLoading && allMatches.isEmpty()) {
            loadingContainer.visibility = View.VISIBLE
            emptyContainer.visibility = View.GONE
        }

        fetchJob = fragmentScope.launch {
            val fawaDeferred = async(Dispatchers.IO) {
                val html = fetchHtmlWithFallbacks("$FAWA_BASE_URL/")
                if (html.isNotEmpty()) parseHomepageMatches(html)
                else mutableListOf()
            }
            val espnDeferred = async(Dispatchers.IO) {
                fetchEspnScoreboardEvents()
            }

            val fawaMatches = fawaDeferred.await()
            if (fawaMatches.isNotEmpty() && allMatches.isEmpty()) {
                applyMatchesToUi(fawaMatches)
            }

            val espnEvents = espnDeferred.await()
            val mergedMatches = withContext(Dispatchers.IO) {
                mergeFawaAndEspn(fawaMatches, espnEvents)
            }

            if (mergedMatches.isNotEmpty()) {
                memoryCachedMatches = mergedMatches
                applyMatchesToUi(mergedMatches)
            } else if (!isAdded) {
                return@launch
            } else {
                swipeRefresh.isRefreshing = false
                loadingContainer.visibility = View.GONE
                filterMatches()
            }

            // Prefetch streams for matches in background
            launch(Dispatchers.IO) {
                prefetchAllStreams(allMatches.filter { it.fromFawa })
            }
        }
    }

    private fun createShadedPillDrawable(bgHex: String, strokeHex: String, cornerRadiusDp: Float = 16f): GradientDrawable {
        val density = resources.displayMetrics.density
        return GradientDrawable().apply {
            shape = GradientDrawable.RECTANGLE
            cornerRadius = cornerRadiusDp * density
            setColor(Color.parseColor(bgHex))
            setStroke((1f * density).toInt(), Color.parseColor(strokeHex))
        }
    }

    private fun setupStatusTabs() {
        if (!isAdded || context == null) return
        statusTabContainer.removeAllViews()

        val liveCount = allMatches.count { it.status == "live" }
        val upcomingCount = allMatches.count { it.status == "upcoming" }
        val doneCount = allMatches.count { it.status == "done" }

        data class TabSpec(
            val key: String,
            val label: String,
            val activeBg: String,
            val activeStroke: String,
            val activeText: String
        )

        val tabs = listOf(
            TabSpec("all", "Zote (${allMatches.size})", "#262563EB", "#663B82F6", "#60A5FA"),
            TabSpec("live", "Live ($liveCount)", "#26EF4444", "#66EF4444", "#F87171"),
            TabSpec("upcoming", "Zijazo ($upcomingCount)", "#263B82F6", "#6660A5FA", "#60A5FA"),
            TabSpec("done", "Matokeo / Done ($doneCount)", "#2610B981", "#6610B981", "#34D399")
        )

        for (tab in tabs) {
            val tv = TextView(requireContext()).apply {
                text = tab.label
                textSize = 12f
                setPadding(34, 16, 34, 16)
                gravity = Gravity.CENTER
                layoutParams = LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.WRAP_CONTENT,
                    LinearLayout.LayoutParams.WRAP_CONTENT
                ).apply {
                    setMargins(0, 0, 12, 0)
                }

                if (selectedStatusTab == tab.key) {
                    background = createShadedPillDrawable(tab.activeBg, tab.activeStroke, 18f)
                    setTextColor(Color.parseColor(tab.activeText))
                } else {
                    background = createShadedPillDrawable("#14FFFFFF", "#22FFFFFF", 18f)
                    setTextColor(Color.parseColor("#9CA3AF"))
                }

                setOnClickListener {
                    selectedStatusTab = tab.key
                    scrollCompetitions.visibility = View.VISIBLE
                    setupStatusTabs()
                    filterMatches()
                }
            }
            statusTabContainer.addView(tv)
        }
    }

    private fun setupCompetitionChips() {
        if (!isAdded || context == null) return
        categoryContainer.removeAllViews()

        for (comp in competitions) {
            val textView = TextView(requireContext()).apply {
                text = if (comp == "All") "Ligi Zote" else comp
                textSize = 11f
                setPadding(30, 13, 30, 13)
                gravity = Gravity.CENTER
                layoutParams = LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.WRAP_CONTENT,
                    LinearLayout.LayoutParams.WRAP_CONTENT
                ).apply {
                    setMargins(0, 0, 12, 0)
                }

                if (selectedCompetition == comp) {
                    setBackgroundResource(R.drawable.chip_selected)
                    setTextColor(Color.WHITE)
                } else {
                    setBackgroundResource(R.drawable.chip_unselected)
                    setTextColor(Color.parseColor("#9CA3AF"))
                }

                setOnClickListener {
                    selectedCompetition = comp
                    setupCompetitionChips()
                    filterMatches()
                }
            }
            categoryContainer.addView(textView)
        }
    }

    private fun filterMatches() {
        filteredMatches.clear()
        val q = searchQuery.lowercase()

        for (m in allMatches) {
            val matchesStatus = when (selectedStatusTab) {
                "live" -> m.status == "live"
                "upcoming" -> m.status == "upcoming"
                "done" -> m.status == "done"
                else -> true
            }
            val matchesComp =
                selectedCompetition == "All" || m.competition.equals(selectedCompetition, ignoreCase = true)
            val matchesSearch = q.isEmpty() ||
                m.title.lowercase().contains(q) ||
                m.homeTeam.lowercase().contains(q) ||
                m.awayTeam.lowercase().contains(q) ||
                m.competition.lowercase().contains(q)

            if (matchesStatus && matchesComp && matchesSearch) {
                filteredMatches.add(m)
            }
        }

        adapter.notifyDataSetChanged()
        emptyContainer.visibility =
            if (filteredMatches.isEmpty() && loadingContainer.visibility != View.VISIBLE) {
                View.VISIBLE
            } else {
                View.GONE
            }
    }

    private suspend fun prefetchAllStreams(matches: List<MatchItem>) {
        val batchSize = 5
        for (i in matches.indices step batchSize) {
            val batch = matches.subList(i, minOf(i + batchSize, matches.size))
            batch.map { match ->
                fragmentScope.async(Dispatchers.IO) {
                    if (match.streams.isEmpty() && match.channelPages.isNotEmpty()) {
                        val resolved = resolveMatchStreams(match)
                        if (resolved.isNotEmpty()) {
                            synchronized(match.streams) {
                                match.streams.clear()
                                match.streams.addAll(resolved)
                            }
                            withContext(Dispatchers.Main) {
                                if (isAdded) adapter.notifyDataSetChanged()
                            }
                        }
                    }
                }
            }.awaitAll()
        }
    }

    private fun openMatchStream(match: MatchItem) {
        val existingStreams = synchronized(match.streams) { match.streams.toList() }
        if (existingStreams.isNotEmpty()) {
            launchPlayerWithStreams(match, existingStreams)
            return
        }

        if (match.channelPages.isEmpty()) {
            val msg = when (match.status) {
                "done" -> "Mechi hii imekwisha (${match.homeTeam} ${match.homeScore ?: "0"} - ${match.awayScore ?: "0"} ${match.awayTeam})."
                "upcoming" -> "Mechi hii bado haijaanza (Saa ${match.timeText}). Stream itawekwa muda mfupi kabla ya mechi."
                else -> "Stream ya mechi hii inasasishwa."
            }
            Toast.makeText(context, msg, Toast.LENGTH_LONG).show()
            return
        }

        Toast.makeText(context, "Inaunganisha seva za ${match.title}...", Toast.LENGTH_SHORT).show()
        fragmentScope.launch {
            val resolved = withContext(Dispatchers.IO) {
                resolveMatchStreams(match)
            }
            if (!isAdded || context == null) return@launch
            if (resolved.isEmpty()) {
                Toast.makeText(context, "Seva ya mechi imezimwa au bado haijaanza. Jaribu tena.", Toast.LENGTH_LONG).show()
                return@launch
            }
            synchronized(match.streams) {
                match.streams.clear()
                match.streams.addAll(resolved)
            }
            launchPlayerWithStreams(match, resolved)
        }
    }

    private fun launchPlayerWithStreams(match: MatchItem, streams: List<StreamSource>) {
        val ctx = context ?: return
        val primaryStream = streams.first()
        val scoreSuffix = if (match.homeScore != null && match.awayScore != null) {
            " (${match.homeScore}-${match.awayScore})"
        } else {
            ""
        }
        val channel = Channel(
            id = "match_${match.matchId}",
            name = "${match.title}$scoreSuffix",
            category = match.competition,
            img_url = match.sourceIcon.ifEmpty { match.thumbnail },
            url = primaryStream.url,
            link_type = "hls",
            is_free = false,
            sort_order = 0,
            active = true,
            referer = "$FAWA_BASE_URL/",
            backup_urls = ArrayList(streams.map { it.url }),
            stream_labels = ArrayList(streams.map { it.label })
        )
        val intent = Intent(ctx, PlayerActivity::class.java).apply {
            putExtra("channel", channel)
        }
        startActivity(intent)
    }

    private fun fetchHtmlWithFallbacks(targetUrl: String): String {
        try {
            val req = Request.Builder()
                .url(targetUrl)
                .header("User-Agent", USER_AGENT)
                .header("Referer", "$FAWA_BASE_URL/")
                .header("Accept", "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8")
                .build()

            httpClient.newCall(req).execute().use { res ->
                if (res.isSuccessful) {
                    val body = res.body?.string() ?: ""
                    if (body.length > 100) {
                        return body
                    }
                }
            }
        } catch (e: Exception) {
            android.util.Log.w("MatchesFragment", "Direct fetch failed for $targetUrl: ${e.message}")
        }

        val encoded = java.net.URLEncoder.encode(targetUrl, "UTF-8")
        val fallbacks = listOf(
            "https://api.codetabs.com/v1/proxy?quest=$encoded",
            "https://api.allorigins.win/raw?url=$encoded"
        )
        for (proxyUrl in fallbacks) {
            try {
                val req = Request.Builder()
                    .url(proxyUrl)
                    .header("User-Agent", USER_AGENT)
                    .build()
                httpClient.newCall(req).execute().use { res ->
                    if (res.isSuccessful) {
                        val body = res.body?.string() ?: ""
                        if (body.length > 100) {
                            return body
                        }
                    }
                }
            } catch (e: Exception) {
                android.util.Log.w("MatchesFragment", "Fallback fetch failed for $proxyUrl: ${e.message}")
            }
        }

        return ""
    }

    private fun normTeamName(name: String): String {
        return name.lowercase()
            .replace(Regex("""\b(fc|cf|sc|ac|afc|club|united|city|real|sporting|deportivo|los angeles|la|ny|new york)\b"""), " ")
            .replace(Regex("""[^a-z0-9]+"""), " ")
            .trim()
    }

    private fun teamsMatch(a: String, b: String): Boolean {
        if (a.isBlank() || b.isBlank()) return false
        val al = a.lowercase().trim()
        val bl = b.lowercase().trim()
        if (al == bl || al.contains(bl) || bl.contains(al)) return true
        val na = normTeamName(a).split(Regex("""\s+""")).filter { it.length >= 3 }
        val nb = normTeamName(b).split(Regex("""\s+""")).filter { it.length >= 3 }
        return na.any { nb.contains(it) }
    }

    private fun inferStatusFromTime(matchTime: String): String {
        val m = Regex("""^(\d{1,2}):(\d{2})$""").find(matchTime.trim()) ?: return "live"
        val cal = Calendar.getInstance(TimeZone.getTimeZone("UTC"))
        val utcMinutes = cal.get(Calendar.HOUR_OF_DAY) * 60 + cal.get(Calendar.MINUTE) + 60
        val currentMin = ((utcMinutes % 1440) + 1440) % 1440
        val matchMin = m.groupValues[1].toInt() * 60 + m.groupValues[2].toInt()
        var diff = currentMin - matchMin
        if (diff < -720) diff += 1440
        if (diff > 720) diff -= 1440
        return when {
            diff < -15 -> "upcoming"
            diff <= 150 -> "live"
            else -> "done"
        }
    }

    private fun fetchEspnScoreboardEvents(): List<EspnEvent> {
        val events = mutableListOf<EspnEvent>()
        val isoParser = SimpleDateFormat("yyyy-MM-dd'T'HH:mm'Z'", Locale.US).apply {
            timeZone = TimeZone.getTimeZone("UTC")
        }
        val localTimeFmt = SimpleDateFormat("HH:mm", Locale.getDefault())

        for ((sportLabel, url) in ESPN_ENDPOINTS) {
            try {
                val req = Request.Builder()
                    .url(url)
                    .header("User-Agent", USER_AGENT)
                    .build()
                httpClient.newCall(req).execute().use { res ->
                    if (!res.isSuccessful) return@use
                    val body = res.body?.string() ?: return@use
                    val json = JSONObject(body)
                    val leaguesArr = json.optJSONArray("leagues")
                    val firstLeague = leaguesArr?.optJSONObject(0)
                    val defaultLeague = firstLeague?.optString("name", sportLabel) ?: sportLabel
                    val defaultLogo = firstLeague
                        ?.optJSONArray("logos")
                        ?.optJSONObject(0)
                        ?.optString("href", "") ?: ""

                    val evArr = json.optJSONArray("events") ?: return@use
                    for (i in 0 until evArr.length()) {
                        val ev = evArr.optJSONObject(i) ?: continue
                        val comp = ev.optJSONArray("competitions")?.optJSONObject(0) ?: continue
                        val competitors = comp.optJSONArray("competitors") ?: continue
                        var homeObj: JSONObject? = null
                        var awayObj: JSONObject? = null
                        for (j in 0 until competitors.length()) {
                            val c = competitors.optJSONObject(j) ?: continue
                            if (c.optString("homeAway") == "home") homeObj = c
                            else if (c.optString("homeAway") == "away") awayObj = c
                        }
                        if (homeObj == null || awayObj == null) continue

                        val homeTeamObj = homeObj.optJSONObject("team")
                        val awayTeamObj = awayObj.optJSONObject("team")
                        val homeName = homeTeamObj?.optString("displayName")
                            ?.ifEmpty { homeTeamObj.optString("name") } ?: continue
                        val awayName = awayTeamObj?.optString("displayName")
                            ?.ifEmpty { awayTeamObj.optString("name") } ?: continue

                        val statusType = ev.optJSONObject("status")?.optJSONObject("type")
                        val state = statusType?.optString("state", "pre") ?: "pre"
                        val shortDetail = statusType?.optString("shortDetail", "") ?: ""

                        var timeStr = "LIVE"
                        val dateRaw = ev.optString("date", "")
                        if (dateRaw.isNotEmpty()) {
                            try {
                                val parsedDate = isoParser.parse(dateRaw)
                                if (parsedDate != null) {
                                    timeStr = localTimeFmt.format(parsedDate)
                                }
                            } catch (_: Exception) {}
                        }

                        val status = when (state) {
                            "in" -> "live"
                            "post" -> "done"
                            else -> "upcoming"
                        }

                        events.add(
                            EspnEvent(
                                espnId = ev.optString("id", "${homeName}_${awayName}"),
                                homeTeam = homeName,
                                awayTeam = awayName,
                                homeLogo = homeTeamObj.optString("logo", ""),
                                awayLogo = awayTeamObj.optString("logo", ""),
                                homeScore = if (state == "pre") null else homeObj.optString("score", "0"),
                                awayScore = if (state == "pre") null else awayObj.optString("score", "0"),
                                status = status,
                                statusDetail = shortDetail.ifEmpty { if (status == "done") "FT" else timeStr },
                                matchTime = timeStr,
                                competition = ev.optJSONObject("league")?.optString("name", defaultLeague) ?: defaultLeague,
                                leagueLogo = defaultLogo
                            )
                        )
                    }
                }
            } catch (e: Exception) {
                android.util.Log.w("MatchesFragment", "ESPN fetch failed for $sportLabel: ${e.message}")
            }
        }
        return events
    }

    private fun mergeFawaAndEspn(
        fawaMatches: MutableList<MatchItem>,
        espnEvents: List<EspnEvent>
    ): List<MatchItem> {
        val matchedEspnIds = HashSet<String>()

        for (match in fawaMatches) {
            val ev = espnEvents.firstOrNull { e ->
                (teamsMatch(match.homeTeam, e.homeTeam) && teamsMatch(match.awayTeam, e.awayTeam)) ||
                    (teamsMatch(match.homeTeam, e.awayTeam) && teamsMatch(match.awayTeam, e.homeTeam))
            }
            if (ev != null) {
                matchedEspnIds.add(ev.espnId)
                val reversed = teamsMatch(match.homeTeam, ev.awayTeam) && !teamsMatch(match.homeTeam, ev.homeTeam)
                match.homeLogo = if (reversed) ev.awayLogo else ev.homeLogo
                match.awayLogo = if (reversed) ev.homeLogo else ev.awayLogo
                match.homeScore = if (reversed) ev.awayScore else ev.homeScore
                match.awayScore = if (reversed) ev.homeScore else ev.awayScore
                match.status = ev.status
                match.statusDetail = ev.statusDetail
                if (match.sourceIcon.isEmpty()) {
                    match.sourceIcon = ev.leagueLogo
                }
            }
        }

        val extraMatches = espnEvents
            .filter { !matchedEspnIds.contains(it.espnId) }
            .take(36)
            .map { ev ->
                MatchItem(
                    matchId = "m_${ev.espnId}",
                    title = "${ev.homeTeam} vs ${ev.awayTeam}",
                    homeTeam = ev.homeTeam,
                    awayTeam = ev.awayTeam,
                    competition = ev.competition,
                    timeText = ev.matchTime,
                    thumbnail = ev.leagueLogo.ifEmpty { ev.homeLogo },
                    sourceIcon = ev.leagueLogo.ifEmpty { ev.homeLogo },
                    homeLogo = ev.homeLogo,
                    awayLogo = ev.awayLogo,
                    homeScore = ev.homeScore,
                    awayScore = ev.awayScore,
                    status = ev.status,
                    statusDetail = ev.statusDetail,
                    fromFawa = false
                )
            }

        return mutableListOf<MatchItem>().apply {
            addAll(fawaMatches)
            addAll(extraMatches)
        }
    }

    private fun decodeHtmlEntities(str: String): String {
        return str
            .replace("&amp;", "&")
            .replace("&quot;", "\"")
            .replace("&#39;", "'")
            .replace("&apos;", "'")
            .replace("&lt;", "<")
            .replace("&gt;", ">")
            .replace("&nbsp;", " ")
            .replace("\uFFFD", "")
            .trim()
    }

    private fun normalizeUrl(raw: String): String {
        val trimmed = decodeHtmlEntities(raw).trim()
        if (trimmed.isEmpty()) return ""
        val full = when {
            trimmed.startsWith("http://") || trimmed.startsWith("https://") -> trimmed
            trimmed.startsWith("//") -> "http:$trimmed"
            trimmed.startsWith("/") -> "$FAWA_BASE_URL$trimmed"
            else -> "$FAWA_BASE_URL/$trimmed"
        }
        return full.replace(" ", "%20")
    }

    private fun parseHomepageMatches(html: String): MutableList<MatchItem> {
        val grouped = LinkedHashMap<String, MatchItem>()

        val itemRegex = Regex(
            """<div\s+class="user-item[^"]*">([\s\S]*?)</div>\s*</div>\s*</div>""",
            RegexOption.IGNORE_CASE
        )
        val hrefRegex = Regex("""href="([^"]+)"""", RegexOption.IGNORE_CASE)
        val imgRegex = Regex("""<img\s+src="([^"]+)"""", RegexOption.IGNORE_CASE)
        val nameRegex = Regex("""<div\s+class="user-item__name"[^>]*>([\s\S]*?)</div>""", RegexOption.IGNORE_CASE)
        val playingRegex = Regex("""<div\s+class="user-item__playing"[^>]*>([\s\S]*?)</div>""", RegexOption.IGNORE_CASE)
        val stripTagsRegex = Regex("""<[^>]+>""")
        val chSuffixRegex = Regex(
            """\s*[-—]+\s*(CH\s*\d+|Channel\s*\d+|Server\s*\d+|Table\s*\d+|\d+)\s*$""",
            RegexOption.IGNORE_CASE
        )
        val sportPrefixRegex = Regex("""^[A-Z0-9]{2,10}_+\s*""", RegexOption.IGNORE_CASE)
        val vsSplitRegex = Regex("""\s+vs\.?\s+""", RegexOption.IGNORE_CASE)
        val timeRegex = Regex("""\b(\d{1,2}:\d{2})\b""")

        for (m in itemRegex.findAll(html)) {
            val block = m.groupValues[1]
            val rawHref = hrefRegex.find(block)?.groupValues?.get(1)?.trim() ?: ""
            val rawImg = imgRegex.find(block)?.groupValues?.get(1)?.trim() ?: ""
            val rawName = decodeHtmlEntities(
                nameRegex.find(block)?.groupValues?.get(1)?.replace(stripTagsRegex, "") ?: ""
            )
            val rawPlaying = decodeHtmlEntities(
                playingRegex.find(block)?.groupValues?.get(1)?.replace(stripTagsRegex, "") ?: ""
            )

            if (rawHref.isEmpty() || rawName.isEmpty() ||
                rawHref == "contact.html" || rawHref == "privacy_policy.html" || rawHref == "index.html"
            ) {
                continue
            }

            val pageUrl = normalizeUrl(rawHref)
            val thumbnail = normalizeUrl(rawImg)
            val hasVs = vsSplitRegex.containsMatchIn(rawName)

            if (rawPlaying.isEmpty() && !hasVs) {
                continue
            }

            var channelLabel = "HD"
            var cleanTitle = rawName
            val chMatch = chSuffixRegex.find(cleanTitle)
            if (chMatch != null) {
                channelLabel = chMatch.groupValues[1].uppercase().replace(Regex("""\s+"""), " ")
                cleanTitle = cleanTitle.substring(0, chMatch.range.first).trim()
            }

            cleanTitle = cleanTitle.replace(sportPrefixRegex, "").trim()

            var homeTeam = cleanTitle
            var awayTeam = "Live Event"
            val vsParts = cleanTitle.split(vsSplitRegex, limit = 2)
            if (vsParts.size >= 2) {
                homeTeam = vsParts[0].trim()
                awayTeam = vsParts[1].trim()
            }

            var competition = rawPlaying.replace("--:--", "").trim().ifEmpty { "Live Sports" }
            var timeText = "LIVE"
            val timeMatch = timeRegex.find(rawPlaying)
            if (timeMatch != null) {
                timeText = timeMatch.groupValues[1]
                competition = rawPlaying
                    .replace(timeMatch.value, "")
                    .replace(Regex("""[-–—:]+$"""), "")
                    .trim()
                    .ifEmpty { "Live Sports" }
            }

            val matchKey = "${homeTeam.lowercase()}__${awayTeam.lowercase()}"
                .replace(Regex("""[^a-z0-9_]+"""), "_")
                .trim('_')

            val existing = grouped[matchKey]
            if (existing == null) {
                val inferredStatus = inferStatusFromTime(timeText)
                val item = MatchItem(
                    matchId = matchKey,
                    title = if (awayTeam == "Live Event") homeTeam else "$homeTeam vs $awayTeam",
                    homeTeam = homeTeam,
                    awayTeam = awayTeam,
                    competition = competition,
                    timeText = timeText,
                    thumbnail = thumbnail,
                    sourceIcon = thumbnail,
                    status = inferredStatus,
                    statusDetail = if (inferredStatus == "done") "FT" else timeText,
                    fromFawa = true
                )
                item.channelPages.add(ChannelPageRef(channelLabel, pageUrl))
                grouped[matchKey] = item
            } else {
                if (existing.channelPages.none { it.pageUrl == pageUrl }) {
                    existing.channelPages.add(ChannelPageRef(channelLabel, pageUrl))
                }
            }
        }

        return grouped.values.toMutableList()
    }

    private fun resolveMatchStreams(match: MatchItem): List<StreamSource> {
        val allStreams = mutableListOf<StreamSource>()
        val seenUrls = HashSet<String>()

        for (chPage in match.channelPages) {
            val pageStreams = fetchStreamsFromMatchPage(chPage.pageUrl, chPage.label)
            for (s in pageStreams) {
                if (seenUrls.add(s.url)) {
                    allStreams.add(s)
                }
            }
        }
        return allStreams
    }

    private fun fetchStreamsFromMatchPage(pageUrl: String, channelLabel: String): List<StreamSource> {
        pageStreamCache[pageUrl]?.let { cached ->
            if (cached.isNotEmpty()) return cached
        }

        try {
            val html = fetchHtmlWithFallbacks(pageUrl)
            if (html.isEmpty()) return emptyList()
            val extracted = extractM3u8FromMatchHtml(html)
            val sources = extracted.mapIndexed { idx, url ->
                val label = if (extracted.size > 1) "$channelLabel • Server ${idx + 1}" else channelLabel
                StreamSource(label = label, url = url)
            }
            if (sources.isNotEmpty()) {
                pageStreamCache[pageUrl] = sources
            }
            return sources
        } catch (e: Exception) {
            android.util.Log.w("MatchesFragment", "Failed to extract stream from $pageUrl: ${e.message}")
            return emptyList()
        }
    }

    private fun extractM3u8FromMatchHtml(html: String): List<String> {
        val urls = mutableListOf<String>()
        val seen = HashSet<String>()

        fun addUrl(u: String?) {
            if (u.isNullOrBlank()) return
            val cleaned = u.trim().replace("\\/", "/")
            if ((cleaned.startsWith("http://") || cleaned.startsWith("https://")) &&
                cleaned.contains(".m3u8") &&
                seen.add(cleaned)
            ) {
                urls.add(cleaned)
            }
        }

        val s1Match = Regex("""var\s+S1\s*=\s*\[([^\]]+)\]""").find(html)
        val s2Match = Regex("""var\s+S2\s*=\s*["']([^"']+)["']""").find(html)
        val s3Match = Regex("""var\s+S3\s*=\s*["']([^"']+)["']""").find(html)
        if (s1Match != null && s2Match != null) {
            val s2 = s2Match.groupValues[1]
            val s3 = s3Match?.groupValues?.get(1) ?: ".m3u8"
            val strRegex = Regex("""["']([^"']+)["']""")
            for (m in strRegex.findAll(s1Match.groupValues[1])) {
                addUrl(m.groupValues[1] + s2 + s3)
            }
        }

        val d1Match = Regex("""var\s+d1\s*=\s*["']([^"']*?)["']""").find(html)
        val d2Match = Regex("""var\s+d2\s*=\s*["']([^"']*?)["']""").find(html)
        val d3Match = Regex("""var\s+d3\s*=\s*["']([^"']*?)["']""").find(html)
        if (d1Match != null && d2Match != null && d3Match != null) {
            addUrl(d1Match.groupValues[1] + d2Match.groupValues[1] + d3Match.groupValues[1])
        }

        val directRegex = Regex("""https?:\\?/\\?/[^\s"'<>]+?\.m3u8[^\s"'<>]*""", RegexOption.IGNORE_CASE)
        for (m in directRegex.findAll(html)) {
            addUrl(m.value)
        }

        return urls
    }

    override fun onDestroyView() {
        super.onDestroyView()
        fetchJob?.cancel()
    }

    override fun onDestroy() {
        super.onDestroy()
        fragmentScope.cancel()
    }

    private class MatchAdapter(
        private val matches: List<MatchItem>,
        private val onClick: (MatchItem) -> Unit
    ) : RecyclerView.Adapter<MatchAdapter.ViewHolder>() {

        class ViewHolder(view: View) : RecyclerView.ViewHolder(view) {
            val card: MaterialCardView = view as MaterialCardView
            val imgSourceIcon: ImageView = view.findViewById(R.id.img_source_icon)
            val tvCompetition: TextView = view.findViewById(R.id.tv_match_competition)
            val tvTime: TextView = view.findViewById(R.id.tv_match_time)
            val badgeStatusContainer: LinearLayout = view.findViewById(R.id.badge_status_container)
            val badgeStatusDot: View = view.findViewById(R.id.badge_status_dot)
            val tvStatusBadge: TextView = view.findViewById(R.id.tv_status_badge)

            val layoutMatchup: View = view.findViewById(R.id.layout_matchup)
            val imgHomeLogo: ImageView = view.findViewById(R.id.img_home_logo)
            val tvHomeTeam: TextView = view.findViewById(R.id.tv_home_team)
            val tvScoreBoard: TextView = view.findViewById(R.id.tv_score_board)
            val tvScoreDetail: TextView = view.findViewById(R.id.tv_score_detail)
            val colAwayTeam: View = view.findViewById(R.id.col_away_team)
            val imgAwayLogo: ImageView = view.findViewById(R.id.img_away_logo)
            val tvAwayTeam: TextView = view.findViewById(R.id.tv_away_team)

            val tvServersBadge: TextView = view.findViewById(R.id.tv_servers_badge)
            val btnPlayMatch: MaterialButton = view.findViewById(R.id.btn_play_match)
        }

        private fun loadImageWithHeaders(imageView: ImageView, url: String) {
            if (url.isEmpty()) {
                imageView.setImageResource(R.mipmap.ic_launcher)
                return
            }
            val glideUrl = GlideUrl(
                url,
                LazyHeaders.Builder()
                    .addHeader("User-Agent", USER_AGENT)
                    .addHeader("Referer", "$FAWA_BASE_URL/")
                    .build()
            )
            Glide.with(imageView.context)
                .load(glideUrl)
                .transition(DrawableTransitionOptions.withCrossFade())
                .placeholder(R.mipmap.ic_launcher)
                .error(R.mipmap.ic_launcher)
                .into(imageView)
        }

        override fun onCreateViewHolder(parent: ViewGroup, viewType: Int): ViewHolder {
            val view = LayoutInflater.from(parent.context)
                .inflate(R.layout.item_match, parent, false)
            return ViewHolder(view)
        }

        private fun makePill(view: View, bgHex: String, strokeHex: String, radiusDp: Float = 12f): GradientDrawable {
            val d = view.resources.displayMetrics.density
            return GradientDrawable().apply {
                shape = GradientDrawable.RECTANGLE
                cornerRadius = radiusDp * d
                setColor(Color.parseColor(bgHex))
                setStroke((1f * d).toInt(), Color.parseColor(strokeHex))
            }
        }

        override fun onBindViewHolder(holder: ViewHolder, position: Int) {
            val match = matches[position]
            holder.tvCompetition.text = match.competition.uppercase()
            loadImageWithHeaders(holder.imgSourceIcon, match.sourceIcon.ifEmpty { match.thumbnail })

            holder.layoutMatchup.visibility = View.VISIBLE
            holder.tvTime.text = if (match.timeText != "LIVE") match.timeText else ""

            // Shaded Status Badge styling (LIVE vs UPCOMING vs DONE / FT)
            when (match.status) {
                "live" -> {
                    holder.badgeStatusContainer.background = makePill(holder.itemView, "#26EF4444", "#55EF4444", 10f)
                    holder.badgeStatusDot.visibility = View.VISIBLE
                    holder.badgeStatusDot.background = makePill(holder.itemView, "#F87171", "#F87171", 4f)
                    holder.tvStatusBadge.text = "LIVE"
                    holder.tvStatusBadge.setTextColor(Color.parseColor("#F87171"))
                }
                "done" -> {
                    holder.badgeStatusContainer.background = makePill(holder.itemView, "#2610B981", "#5510B981", 10f)
                    holder.badgeStatusDot.visibility = View.GONE
                    holder.tvStatusBadge.text = "DONE • FT"
                    holder.tvStatusBadge.setTextColor(Color.parseColor("#34D399"))
                }
                else -> {
                    holder.badgeStatusContainer.background = makePill(holder.itemView, "#263B82F6", "#553B82F6", 10f)
                    holder.badgeStatusDot.visibility = View.GONE
                    holder.tvStatusBadge.text = "UPCOMING"
                    holder.tvStatusBadge.setTextColor(Color.parseColor("#60A5FA"))
                }
            }

            // Home Team
            holder.tvHomeTeam.text = match.homeTeam
            loadImageWithHeaders(holder.imgHomeLogo, match.homeLogo.ifEmpty { match.thumbnail })

            // Away Team
            if (match.awayTeam == "Live Event" || match.awayTeam.isEmpty()) {
                holder.colAwayTeam.visibility = View.GONE
            } else {
                holder.colAwayTeam.visibility = View.VISIBLE
                holder.tvAwayTeam.text = match.awayTeam
                loadImageWithHeaders(holder.imgAwayLogo, match.awayLogo.ifEmpty { match.thumbnail })
            }

            // Scoreboard / Game Result Box
            if (match.homeScore != null && match.awayScore != null) {
                holder.tvScoreBoard.text = "${match.homeScore} - ${match.awayScore}"
                holder.tvScoreBoard.setTextColor(
                    if (match.status == "live") Color.parseColor("#F87171") else Color.parseColor("#34D399")
                )
                holder.tvScoreDetail.text = match.statusDetail.uppercase()
                holder.tvScoreDetail.setTextColor(
                    if (match.status == "live") Color.parseColor("#FBBF24") else Color.parseColor("#10B981")
                )
            } else {
                holder.tvScoreBoard.text = if (match.awayTeam == "Live Event") "LIVE" else "VS"
                holder.tvScoreBoard.setTextColor(Color.WHITE)
                holder.tvScoreDetail.text = match.statusDetail.uppercase()
                holder.tvScoreDetail.setTextColor(Color.parseColor("#60A5FA"))
            }

            // Bottom bar: Server badges + Shaded Action Button
            val hasStreamPages = match.channelPages.isNotEmpty() || match.streams.isNotEmpty()
            val channelCount = maxOf(match.channelPages.size, match.streams.size)

            if (hasStreamPages) {
                val labels = match.channelPages.joinToString(", ") { it.label }
                holder.tvServersBadge.text = if (channelCount > 1) {
                    "HD STREAM • $channelCount SERVERS ($labels)"
                } else {
                    "HD STREAM • ${labels.ifEmpty { "SERVER 1" }}"
                }
                holder.tvServersBadge.setTextColor(Color.parseColor("#34D399"))
                holder.btnPlayMatch.text = if (match.status == "done") "TAZAMA STREAM" else "TAZAMA LIVE"
                holder.btnPlayMatch.backgroundTintList = ColorStateList.valueOf(Color.parseColor("#332563EB"))
                holder.btnPlayMatch.setTextColor(Color.parseColor("#60A5FA"))
            } else if (match.status == "done") {
                holder.tvServersBadge.text = "MATOKEO RASMI • ${match.statusDetail}"
                holder.tvServersBadge.setTextColor(Color.parseColor("#34D399"))
                holder.btnPlayMatch.text = "MATOKEO (FT)"
                holder.btnPlayMatch.backgroundTintList = ColorStateList.valueOf(Color.parseColor("#2610B981"))
                holder.btnPlayMatch.setTextColor(Color.parseColor("#34D399"))
            } else {
                holder.tvServersBadge.text = "INAANZA SAA ${match.timeText}"
                holder.tvServersBadge.setTextColor(Color.parseColor("#60A5FA"))
                holder.btnPlayMatch.text = "IJAYO (${match.timeText})"
                holder.btnPlayMatch.backgroundTintList = ColorStateList.valueOf(Color.parseColor("#263B82F6"))
                holder.btnPlayMatch.setTextColor(Color.parseColor("#60A5FA"))
            }

            holder.card.setOnClickListener { onClick(match) }
            holder.btnPlayMatch.setOnClickListener { onClick(match) }
        }

        override fun getItemCount(): Int = matches.size
    }
}
