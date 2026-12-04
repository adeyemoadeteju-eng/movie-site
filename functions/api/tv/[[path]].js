const TMDB_BASE = "https://api.themoviedb.org/3";

const ALLOWED = [
  /^trending\/(tv|movie)\/(day|week)$/,
  /^tv\/(popular|top_rated|on_the_air|airing_today)$/,
  /^search\/(tv|movie)$/,
  /^discover\/(tv|movie)$/,
  /^genre\/(tv|movie)\/list$/,
  /^movie\/(popular|top_rated|now_playing|upcoming)$/,
  /^tv\/\d+$/,
  /^tv\/\d+\/season\/\d+$/,
  /^movie\/\d+$/
];

function json(data, status = 200, extra = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": status === 200 ? "public, max-age=60, s-maxage=300" : "no-store",
      "X-Content-Type-Options": "nosniff",
      ...extra
    }
  });
}

export async function onRequest({ request, env }) {
  if (request.method !== "GET") return json({ error: "Method not allowed" }, 405, { Allow: "GET" });
  if (!env.TMDB_API_KEY) return json({ error: "TV and movie catalogue is not configured yet." }, 503);

  const incoming = new URL(request.url);
  const route = incoming.pathname.replace(/^\/api\/tv\/?/, "").replace(/\/$/, "");
  if (!ALLOWED.some(pattern => pattern.test(route))) return json({ error: "Unknown TV catalogue endpoint." }, 404);

  const target = new URL(TMDB_BASE + "/" + route);
  const allowedParams = ["page", "query", "language", "with_genres", "sort_by", "first_air_date_year", "primary_release_year", "release_date_year", "include_adult", "include_null_first_air_dates", "timezone"];
  for (const key of allowedParams) {
    const value = incoming.searchParams.get(key);
    if (value !== null && value.length <= 120) target.searchParams.set(key, value);
  }
  const page = Number(target.searchParams.get("page") || 1);
  if (!Number.isInteger(page) || page < 1 || page > 500) return json({ error: "Page must be between 1 and 500." }, 400);
  if (route.startsWith("search/") && !target.searchParams.get("query")?.trim()) return json({ error: "Enter a title to search." }, 400);
  target.searchParams.set("api_key", env.TMDB_API_KEY);

  try {
    const response = await fetch(target.toString(), {
      headers: { Accept: "application/json" },
      cf: { cacheTtl: 300, cacheEverything: true }
    });
    const body = await response.text();
    if (!response.ok) {
      return json({ error: response.status === 401 ? "TMDB rejected the server API key." : "TMDB could not complete this request.", upstreamStatus: response.status }, response.status === 429 ? 429 : 502);
    }
    return new Response(body, {
      status: 200,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "public, max-age=60, s-maxage=300",
        "X-Content-Type-Options": "nosniff"
      }
    });
  } catch {
    return json({ error: "The TV catalogue is temporarily unavailable." }, 502);
  }
}
