import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react-swc";
import path from "path";
import { componentTagger } from "lovable-tagger";
import { fetchAfrozstreamChannels, mintAfrozstreamChannel } from "./api/afrozstream/_shared.js";
import { signLicenseToken, verifyLicenseToken } from "./api/afrozstream/_security.js";

const FAWA_BASE_URL = "http://www.fawanews.sc/";
const FAWA_USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";

const ESPN_SCOREBOARD_URLS = [
  { sport: "Soccer", url: "https://site.api.espn.com/apis/site/v2/sports/soccer/all/scoreboard" },
  { sport: "NBA Basketball", url: "https://site.api.espn.com/apis/site/v2/sports/basketball/nba/scoreboard" },
  { sport: "NHL Hockey", url: "https://site.api.espn.com/apis/site/v2/sports/hockey/nhl/scoreboard" },
  { sport: "NFL Football", url: "https://site.api.espn.com/apis/site/v2/sports/football/nfl/scoreboard" },
];

function decodeHtmlEntities(str: string) {
  if (!str) return "";
  return str
    .replace(/&#(\d+);/g, (_, dec) => String.fromCharCode(Number(dec)))
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/\uFFFD/g, "")
    .trim();
}

function normTeamName(name = "") {
  return name
    .toLowerCase()
    .replace(/\b(fc|cf|sc|ac|afc|club|united|city|real|sporting|deportivo|los angeles|la|ny|new york)\b/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function teamsMatch(a = "", b = "") {
  if (!a || !b) return false;
  const al = a.toLowerCase().trim();
  const bl = b.toLowerCase().trim();
  if (al === bl || al.includes(bl) || bl.includes(al)) return true;
  const na = normTeamName(a)
    .split(/\s+/)
    .filter((w) => w.length >= 3);
  const nb = normTeamName(b)
    .split(/\s+/)
    .filter((w) => w.length >= 3);
  return na.some((w) => nb.includes(w));
}

function inferStatusFromTime(matchTime: string): "live" | "upcoming" | "done" {
  const m = (matchTime || "").match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return "live";
  const now = new Date();
  // FawaNews times are UK / UTC+1
  const utcMinutes = now.getUTCHours() * 60 + now.getUTCMinutes() + 60;
  const currentMin = ((utcMinutes % 1440) + 1440) % 1440;
  const matchMin = parseInt(m[1], 10) * 60 + parseInt(m[2], 10);
  let diff = currentMin - matchMin;
  if (diff < -720) diff += 1440;
  if (diff > 720) diff -= 1440;
  if (diff < -15) return "upcoming";
  if (diff <= 150) return "live";
  return "done";
}

async function fetchWithTimeout(url: string, options: RequestInit = {}, timeoutMs = 4500) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function fetchEspnScoreboardEvents() {
  const results = await Promise.allSettled(
    ESPN_SCOREBOARD_URLS.map(async (item) => {
      const r = await fetchWithTimeout(item.url, {}, 3500);
      const data = await r.json();
      return { sport: item.sport, data };
    })
  );
  const events: any[] = [];
  for (const r of results) {
    if (r.status === "fulfilled" && Array.isArray(r.value.data?.events)) {
      const defaultLeague = r.value.data?.leagues?.[0]?.name || r.value.sport;
      const defaultLogo = r.value.data?.leagues?.[0]?.logos?.[0]?.href || "";
      for (const ev of r.value.data.events) {
        const comp = ev.competitions?.[0];
        const home = comp?.competitors?.find((c: any) => c.homeAway === "home");
        const away = comp?.competitors?.find((c: any) => c.homeAway === "away");
        if (!home || !away) continue;
        const state = ev.status?.type?.state || "pre"; // pre | in | post
        let matchTime = "LIVE";
        if (ev.date) {
          const d = new Date(ev.date);
          if (!isNaN(d.getTime())) {
            matchTime = d.toTimeString().slice(0, 5);
          }
        }
        events.push({
          espnId: String(ev.id || ""),
          homeTeam: home.team?.displayName || home.team?.name || "",
          awayTeam: away.team?.displayName || away.team?.name || "",
          homeLogo: home.team?.logo || "",
          awayLogo: away.team?.logo || "",
          homeScore: state === "pre" ? undefined : String(home.score ?? "0"),
          awayScore: state === "pre" ? undefined : String(away.score ?? "0"),
          status: state === "in" ? "live" : state === "post" ? "done" : "upcoming",
          statusDetail: ev.status?.type?.shortDetail || (state === "post" ? "FT" : matchTime),
          matchTime,
          competition: ev.league?.name || defaultLeague,
          leagueLogo: defaultLogo,
        });
      }
    }
  }
  return events;
}

function parseFawaHomepageHtml(html: string) {
  const itemRegex = /<div class="user-item[^"]*">([\s\S]*?)<\/div>\s*<\/div>\s*<\/div>/g;
  const matchMap = new Map<string, any>();
  let m: RegExpExecArray | null;

  while ((m = itemRegex.exec(html)) !== null) {
    const block = m[1];
    const href = block.match(/href="([^"]+)"/)?.[1]?.trim() || "";
    const img = block.match(/<img\s+src="([^"]+)"/)?.[1]?.trim() || "";
    const rawName = decodeHtmlEntities(
      block.match(/<div class="user-item__name">([\s\S]*?)<\/div>/)?.[1]?.replace(/<[^>]+>/g, "") || ""
    );
    const rawPlaying = decodeHtmlEntities(
      block.match(/<div class="user-item__playing">([\s\S]*?)<\/div>/)?.[1]?.replace(/<[^>]+>/g, "") || ""
    );

    if (!href || !rawName || href === "contact.html" || href === "privacy_policy.html" || href === "index.html") {
      continue;
    }

    const pageUrl = new URL(encodeURI(href), FAWA_BASE_URL).href;
    const thumbUrl = img ? new URL(encodeURI(img), FAWA_BASE_URL).href : undefined;

    const hasVs = /\s+vs\.?\s+/i.test(rawName);
    if (!rawPlaying && !hasVs) {
      continue;
    }

    let chLabel = "HD";
    let cleanTitle = rawName;
    const chMatch = cleanTitle.match(/\s*[-—]+\s*(CH\s*\d+|Channel\s*\d+|Server\s*\d+|Table\s*\d+|\d+)\s*$/i);
    if (chMatch && chMatch.index !== undefined) {
      chLabel = chMatch[1].toUpperCase().replace(/\s+/g, " ");
      cleanTitle = cleanTitle.slice(0, chMatch.index).trim();
    }

    cleanTitle = cleanTitle.replace(/^[A-Z0-9]{2,10}_+/i, "").trim();

    let homeTeam = cleanTitle;
    let awayTeam = "";
    const vsSplit = cleanTitle.split(/\s+vs\.?\s+/i);
    if (vsSplit.length >= 2) {
      homeTeam = vsSplit[0].trim();
      awayTeam = vsSplit.slice(1).join(" vs ").trim();
    }

    let competition = rawPlaying.replace(/--:--/g, "").trim() || "Live Sports";
    let matchTime = "LIVE";
    const timeMatch = rawPlaying.match(/\b(\d{1,2}:\d{2})\b/);
    if (timeMatch) {
      matchTime = timeMatch[1];
      competition = rawPlaying.replace(timeMatch[0], "").replace(/[-–—:]+$/, "").trim() || "Live Sports";
    }

    const normKey = `${homeTeam.toLowerCase()}__${awayTeam.toLowerCase()}`;

    if (!matchMap.has(normKey)) {
      const inferredStatus = inferStatusFromTime(matchTime);
      matchMap.set(normKey, {
        matchId: normKey.replace(/[^a-z0-9_]/g, "_"),
        homeTeam,
        awayTeam: awayTeam || undefined,
        competition,
        matchTime,
        thumbnail: thumbUrl,
        sourceIcon: thumbUrl,
        status: inferredStatus,
        statusDetail: inferredStatus === "done" ? "FT" : matchTime,
        fromFawa: true,
        pages: [{ chLabel, pageUrl }],
        streams: [],
      });
    } else {
      const existing = matchMap.get(normKey);
      if (!existing.pages.some((p: any) => p.pageUrl === pageUrl)) {
        existing.pages.push({ chLabel, pageUrl });
      }
    }
  }

  return Array.from(matchMap.values());
}

function extractStreamsFromFawaMatchHtml(html: string, baseLabel = "CH 1") {
  const urls: string[] = [];

  const arrMatch = html.match(/var\s+\w+\s*=\s*\[\s*(['"]https?:\/\/[\s\S]*?)\]/i);
  const s2Match = html.match(/var\s+S2\s*=\s*['"]([^'"]+)['"]/i);
  const s3Match = html.match(/var\s+S3\s*=\s*['"]([^'"]+)['"]/i);
  if (arrMatch && s2Match) {
    const s2 = s2Match[1];
    const s3 = s3Match ? s3Match[1] : ".m3u8";
    const strRegex = /['"](https?:\/\/[^'"]+)['"]/gi;
    let sm: RegExpExecArray | null;
    while ((sm = strRegex.exec(arrMatch[1])) !== null) {
      const u = sm[1] + s2 + s3;
      if (!urls.includes(u)) urls.push(u);
    }
  }

  const threeVarRegex =
    /var\s+\w+\s*=\s*['"](https?:\/\/[^'"]+)['"]\s*;\s*var\s+\w+\s*=\s*['"]([^'"]+)['"]\s*;\s*var\s+\w+\s*=\s*['"]([^'"]*\.m3u8[^'"]*)['"]/gi;
  let tm: RegExpExecArray | null;
  while ((tm = threeVarRegex.exec(html)) !== null) {
    const u = tm[1] + tm[2] + tm[3];
    if (!urls.includes(u)) urls.push(u);
  }

  const directRegex = /['"](https?:\/\/[^'"\s]+\.m3u8[^'"\s]*)['"]/gi;
  let dm: RegExpExecArray | null;
  while ((dm = directRegex.exec(html)) !== null) {
    if (!urls.includes(dm[1])) urls.push(dm[1]);
  }

  return urls.map((rawUrl, idx) => ({
    streamId: `${baseLabel.replace(/\s+/g, "_")}_${idx + 1}`,
    label: urls.length > 1 ? `${baseLabel} (${idx + 1})` : baseLabel,
    rawUrl,
  }));
}

function fawaDevPlugin() {
  let cachedPayload: any | null = null;
  let cachedAt = 0;
  const pageStreamsCache = new Map<string, any[]>();

  async function resolveMatchPagesInBackground(matches: any[]) {
    await Promise.allSettled(
      matches.map(async (match) => {
        if (!Array.isArray(match.pages)) return;
        const pageResults = await Promise.all(
          match.pages.map(async (p: any) => {
            if (pageStreamsCache.has(p.pageUrl)) {
              return pageStreamsCache.get(p.pageUrl) || [];
            }
            try {
              const pr = await fetchWithTimeout(
                p.pageUrl,
                { headers: { "User-Agent": FAWA_USER_AGENT, Referer: FAWA_BASE_URL } },
                4500
              );
              const phtml = await pr.text();
              const extracted = extractStreamsFromFawaMatchHtml(phtml, p.chLabel);
              if (extracted.length > 0) {
                pageStreamsCache.set(p.pageUrl, extracted);
              }
              return extracted;
            } catch {
              return [];
            }
          })
        );
        const seen = new Set<string>();
        match.streams = pageResults.flat().filter((s: any) => {
          if (seen.has(s.rawUrl)) return false;
          seen.add(s.rawUrl);
          return true;
        });
      })
    );
  }

  return {
    name: "fawa-dev-proxy",
    configureServer(server: any) {
      server.middlewares.use(async (req: any, res: any, next: any) => {
        const urlStr = req.url || "";
        if (urlStr.startsWith("/api/fawa-matches")) {
          try {
            const parsedUrl = new URL(urlStr, "http://localhost");
            const force = parsedUrl.searchParams.get("refresh") === "1";
            if (!force && cachedPayload && Date.now() - cachedAt < 25000) {
              res.setHeader("Content-Type", "application/json; charset=utf-8");
              res.end(JSON.stringify(cachedPayload));
              return;
            }

            const [homeResResult, espnEvents] = await Promise.all([
              fetchWithTimeout(FAWA_BASE_URL, { headers: { "User-Agent": FAWA_USER_AGENT } }, 5000).catch(
                () => null
              ),
              fetchEspnScoreboardEvents().catch(() => []),
            ]);

            let fawaMatches: any[] = [];
            if (homeResResult && homeResResult.ok) {
              const homeHtml = await homeResResult.text();
              fawaMatches = parseFawaHomepageHtml(homeHtml);
            }

            // Populate any already-cached streams immediately without blocking response
            for (const match of fawaMatches) {
              if (Array.isArray(match.pages)) {
                const seen = new Set<string>();
                const cachedStreams = match.pages
                  .flatMap((p: any) => pageStreamsCache.get(p.pageUrl) || [])
                  .filter((s: any) => {
                    if (seen.has(s.rawUrl)) return false;
                    seen.add(s.rawUrl);
                    return true;
                  });
                if (cachedStreams.length > 0) {
                  match.streams = cachedStreams;
                }
              }
            }

            // Resolve any uncached stream pages with a short 1.8s race so UI never waits long
            await Promise.race([
              resolveMatchPagesInBackground(fawaMatches),
              new Promise((r) => setTimeout(r, 1800)),
            ]);

            const matchedEspnIds = new Set<string>();
            for (const match of fawaMatches) {
              const ev = espnEvents.find(
                (e) =>
                  (teamsMatch(match.homeTeam, e.homeTeam) && teamsMatch(match.awayTeam || "", e.awayTeam)) ||
                  (teamsMatch(match.homeTeam, e.awayTeam) && teamsMatch(match.awayTeam || "", e.homeTeam))
              );
              if (ev) {
                matchedEspnIds.add(ev.espnId);
                const reversed =
                  teamsMatch(match.homeTeam, ev.awayTeam) && !teamsMatch(match.homeTeam, ev.homeTeam);
                match.homeLogo = reversed ? ev.awayLogo : ev.homeLogo;
                match.awayLogo = reversed ? ev.homeLogo : ev.awayLogo;
                match.homeScore = reversed ? ev.awayScore : ev.homeScore;
                match.awayScore = reversed ? ev.homeScore : ev.awayScore;
                match.status = ev.status;
                match.statusDetail = ev.statusDetail;
                match.leagueLogo = ev.leagueLogo;
              }
            }

            const extraMatches = espnEvents
              .filter((ev) => !matchedEspnIds.has(ev.espnId))
              .slice(0, 36)
              .map((ev) => ({
                matchId: `m_${ev.espnId}`,
                homeTeam: ev.homeTeam,
                awayTeam: ev.awayTeam,
                homeLogo: ev.homeLogo,
                awayLogo: ev.awayLogo,
                homeScore: ev.homeScore,
                awayScore: ev.awayScore,
                competition: ev.competition,
                matchTime: ev.matchTime,
                thumbnail: ev.leagueLogo || ev.homeLogo,
                sourceIcon: ev.leagueLogo || ev.homeLogo,
                leagueLogo: ev.leagueLogo,
                status: ev.status,
                statusDetail: ev.statusDetail,
                fromFawa: false,
                streams: [],
              }));

            const allMatches = [...fawaMatches, ...extraMatches];
            cachedPayload = { ok: true, matches: allMatches };
            cachedAt = Date.now();
            res.setHeader("Content-Type", "application/json; charset=utf-8");
            res.end(JSON.stringify(cachedPayload));
          } catch {
            res.statusCode = 502;
            res.setHeader("Content-Type", "application/json; charset=utf-8");
            res.end(
              JSON.stringify({
                ok: false,
                matches: cachedPayload?.matches || [],
              })
            );
          }
          return;
        }

        if (urlStr.startsWith("/api/fawa-resolve")) {
          try {
            const parsedUrl = new URL(urlStr, "http://localhost");
            const pageUrl = (parsedUrl.searchParams.get("url") || "").trim();
            const label = (parsedUrl.searchParams.get("label") || "CH 1").trim();
            if (!pageUrl || !pageUrl.startsWith("http")) {
              res.statusCode = 400;
              res.end(JSON.stringify({ ok: false, streams: [] }));
              return;
            }
            if (pageStreamsCache.has(pageUrl)) {
              res.setHeader("Content-Type", "application/json; charset=utf-8");
              res.end(JSON.stringify({ ok: true, streams: pageStreamsCache.get(pageUrl) }));
              return;
            }
            const pr = await fetchWithTimeout(
              pageUrl,
              { headers: { "User-Agent": FAWA_USER_AGENT, Referer: FAWA_BASE_URL } },
              5000
            );
            const phtml = await pr.text();
            const streams = extractStreamsFromFawaMatchHtml(phtml, label);
            if (streams.length > 0) {
              pageStreamsCache.set(pageUrl, streams);
            }
            res.setHeader("Content-Type", "application/json; charset=utf-8");
            res.end(JSON.stringify({ ok: true, streams }));
          } catch {
            res.statusCode = 502;
            res.setHeader("Content-Type", "application/json; charset=utf-8");
            res.end(JSON.stringify({ ok: false, streams: [] }));
          }
          return;
        }

        if (urlStr.startsWith("/api/fawa-stream")) {
          try {
            const parsedUrl = new URL(urlStr, "http://localhost");
            const targetUrl = (parsedUrl.searchParams.get("url") || "").trim();
            if (!targetUrl || !/^https?:\/\//i.test(targetUrl)) {
              res.statusCode = 400;
              res.end("Missing url parameter");
              return;
            }

            const upstreamRes = await fetch(targetUrl, {
              headers: {
                "User-Agent": FAWA_USER_AGENT,
                Referer: FAWA_BASE_URL,
                Origin: "http://www.fawanews.sc",
                Accept: "*/*",
              },
            });

            if (!upstreamRes.ok) {
              res.statusCode = upstreamRes.status;
              res.end(`Upstream error ${upstreamRes.status}`);
              return;
            }

            const finalUrl = upstreamRes.url || targetUrl;
            const contentType = (upstreamRes.headers.get("content-type") || "").toLowerCase();
            const isM3u8 =
              targetUrl.toLowerCase().includes(".m3u8") ||
              finalUrl.toLowerCase().includes(".m3u8") ||
              contentType.includes("mpegurl");

            res.setHeader("Access-Control-Allow-Origin", "*");

            if (isM3u8) {
              const text = await upstreamRes.text();
              const proxyPrefix = "/api/fawa-stream?url=";
              const rewritten = text
                .split(/\r?\n/)
                .map((line) => {
                  const trimmed = line.trim();
                  if (!trimmed) return line;
                  if (trimmed.startsWith("#")) {
                    return trimmed.replace(/URI="([^"]+)"/gi, (_m, uri) => {
                      try {
                        const abs = new URL(uri, finalUrl).href;
                        return `URI="${proxyPrefix}${encodeURIComponent(abs)}"`;
                      } catch {
                        return _m;
                      }
                    });
                  }
                  try {
                    const abs = new URL(trimmed, finalUrl).href;
                    return `${proxyPrefix}${encodeURIComponent(abs)}`;
                  } catch {
                    return line;
                  }
                })
                .join("\n");

              res.setHeader("Content-Type", "application/vnd.apple.mpegurl; charset=utf-8");
              res.setHeader("Cache-Control", "no-cache, no-store, must-revalidate");
              res.end(rewritten);
            } else {
              const ab = await upstreamRes.arrayBuffer();
              res.setHeader("Content-Type", contentType || "video/mp2t");
              res.setHeader("Cache-Control", "public, max-age=60");
              res.end(Buffer.from(ab));
            }
          } catch (err: any) {
            res.statusCode = 502;
            res.end(err?.message || "Stream proxy error");
          }
          return;
        }

        if (urlStr.startsWith("/api/selcom-pull") && req.method === "POST") {
          let bodyStr = "";
          req.on("data", (chunk: any) => { bodyStr += chunk; });
          req.on("end", async () => {
            try {
              const parsed = JSON.parse(bodyStr || "{}");
              const { checkoutUrl, phone } = parsed;
              if (!checkoutUrl) {
                res.statusCode = 400;
                res.end(JSON.stringify({ error: "Missing checkoutUrl" }));
                return;
              }
              const pageRes = await fetch(checkoutUrl, {
                headers: { "User-Agent": "Mozilla/5.0 (Linux; Android 10; Mobile)" }
              });
              const setCookie = pageRes.headers.get("set-cookie") || "";
              const html = await pageRes.text();
              const transKeyMatch = html.match(/trans_key\s*:\s*["']?(\d+)["']?/i);
              const transKey = transKeyMatch ? transKeyMatch[1] : "";
              const csrfMatch = html.match(/name=["']csrfmiddlewaretoken["']\s+value=["']([^"']+)["']/i);
              const csrf = csrfMatch ? csrfMatch[1] : "";

              if (transKey) {
                const urlObj = new URL(checkoutUrl);
                const pullUrl = urlObj.origin + "/paymentgw/mmoney-pull";
                const formData = new URLSearchParams();
                formData.append("trans_key", transKey);
                const intlPhone = phone.startsWith("0") ? "255" + phone.substring(1) : (phone.startsWith("255") ? phone : "255" + phone);
                formData.append("msisdn", intlPhone);
                if (csrf) formData.append("csrfmiddlewaretoken", csrf);

                const pullRes = await fetch(pullUrl, {
                  method: "POST",
                  headers: {
                    "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
                    "User-Agent": "Mozilla/5.0 (Linux; Android 10; Mobile)",
                    "Referer": checkoutUrl,
                    ...(setCookie ? { "Cookie": setCookie } : {})
                  },
                  body: formData.toString()
                });
                const pullData = await pullRes.text();
                res.setHeader("Content-Type", "application/json; charset=utf-8");
                res.end(JSON.stringify({ success: true, transKey, result: pullData }));
              } else {
                res.setHeader("Content-Type", "application/json; charset=utf-8");
                res.end(JSON.stringify({ success: false, error: "trans_key not found in checkout page" }));
              }
            } catch (err: any) {
              res.statusCode = 500;
              res.end(JSON.stringify({ success: false, error: err.message }));
            }
          });
          return;
        }

        next();
      });
    },
  };
}

function afrozstreamDevPlugin(apiKey: string) {
  if (apiKey && !process.env.AFROZSTREAM_API_KEY) {
    process.env.AFROZSTREAM_API_KEY = apiKey;
  }
  return {
    name: "afrozstream-dev-middleware",
    configureServer(server: any) {
      server.middlewares.use(async (req: any, res: any, next: any) => {
        const reqUrl = String(req.url || "");
        if (!reqUrl.startsWith("/api/afrozstream/")) return next();
        try {
          const parsed = new URL(reqUrl, "http://localhost");
          if (parsed.pathname === "/api/afrozstream/channels") {
            const force = parsed.searchParams.get("refresh") === "1";
            const data = await fetchAfrozstreamChannels(force);
            res.statusCode = 200;
            res.setHeader("Content-Type", "application/json; charset=utf-8");
            res.setHeader("Cache-Control", "no-store");
            res.end(JSON.stringify({ ok: true, base: data.base, channels: data.channels }));
            return;
          }
          if (parsed.pathname === "/api/afrozstream/stream") {
            if (req.method !== "POST") {
              res.statusCode = 405;
              res.end(JSON.stringify({ error: "Method not allowed" }));
              return;
            }
            const chunks: Buffer[] = [];
            for await (const c of req) chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c));
            let body: any = {};
            try { body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}"); } catch {}
            const ch = String(body?.ch || parsed.searchParams.get("ch") || "").trim();
            if (!ch) {
              res.statusCode = 400;
              res.end(JSON.stringify({ error: "Missing channel id" }));
              return;
            }
            const minted = await mintAfrozstreamChannel(ch);
            if (!minted) {
              res.statusCode = 502;
              res.end(JSON.stringify({ error: "Afrozstream unavailable" }));
              return;
            }
            const licToken = signLicenseToken(ch, 180);
            res.statusCode = 200;
            res.setHeader("Content-Type", "application/json; charset=utf-8");
            res.setHeader("Cache-Control", "no-store");
            res.end(JSON.stringify({
              ok: true,
              mpdUrl: minted.mpdUrl,
              drmUrl: `/api/afrozstream/license?ch=${encodeURIComponent(ch)}&t=${encodeURIComponent(licToken)}`,
            }));
            return;
          }
          const ch = (parsed.searchParams.get("ch") || "").trim();
          if (!ch) {
            res.statusCode = 400;
            res.end(JSON.stringify({ error: "Missing channel id" }));
            return;
          }
          if (parsed.pathname === "/api/afrozstream/license") {
            if (req.method === "OPTIONS") {
              res.statusCode = 204;
              res.end();
              return;
            }
            const tParam = (parsed.searchParams.get("t") || "").trim();
            if (!verifyLicenseToken(ch, tParam)) {
              res.statusCode = 403;
              res.end(JSON.stringify({ error: "Invalid or expired playback session" }));
              return;
            }
            const minted = await mintAfrozstreamChannel(ch);
            if (!minted) {
              res.statusCode = 502;
              res.end(JSON.stringify({ error: "Afrozstream unavailable" }));
              return;
            }
            const chunks: Buffer[] = [];
            for await (const c of req) chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c));
            const challenge = Buffer.concat(chunks);
            const up = await fetch(minted.widevineLicenseServer, {
              method: "POST",
              headers: {
                "Content-Type": "application/octet-stream",
                "nv-authorizations": minted.authXmlToken,
              },
              body: challenge,
            });
            const buf = Buffer.from(await up.arrayBuffer());
            res.statusCode = up.status;
            res.setHeader("Content-Type", up.headers.get("content-type") || "application/octet-stream");
            res.setHeader("Cache-Control", "no-store");
            res.end(buf);
            return;
          }
        } catch (err: any) {
          res.statusCode = 500;
          res.end(JSON.stringify({ error: err?.message || "Dev middleware error" }));
          return;
        }
        next();
      });
    },
  };
}

// https://vitejs.dev/config/
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "");
  return {
  server: {
    host: "::",
    port: 8080,
    hmr: {
      overlay: false,
    },
    proxy: {
      "/api/fastlipa": {
        target: "https://api.fastlipa.com",
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api\/fastlipa/, ""),
      },
      "/api/palmpesa": {
        target: "https://palmpesa.drmlelwa.co.tz",
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api\/palmpesa/, ""),
      },
      "/api/sonicpesa": {
        target: "https://api.sonicpesa.com/api/v1",
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api\/sonicpesa/, ""),
      },
      "/api/snippe": {
        target: "https://api.snippe.sh",
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api\/snippe/, ""),
      },
      "/api/azam-epg": {
        target: "https://api.aztv.videoready.tv",
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api\/azam-epg/, ""),
        headers: {
          platform: "web",
          language: "eng",
          local: "tz",
          tenantCode: "azamtv",
        },
      },
      "/api/payment/initiate": {
        target: "https://us-central1-revontech-6c62d.cloudfunctions.net",
        changeOrigin: true,
        rewrite: () => "/initiatePayment",
      },
      "/api/payment/status": {
        target: "https://us-central1-revontech-6c62d.cloudfunctions.net",
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api\/payment\/status/, "/checkPaymentStatus"),
      },
      "/api/pressopay": {
        target: "https://pressopay.com",
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api\/pressopay/, ""),
      },
    },
  },
  plugins: [react(), fawaDevPlugin(), afrozstreamDevPlugin(env.AFROZSTREAM_API_KEY || ""), mode === "development" && componentTagger()].filter(Boolean),
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
};
});
