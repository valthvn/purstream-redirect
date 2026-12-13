import { resolveLiveUrl } from "../lib/purstream.js";

export const config = {
  runtime: "edge",
};

function json(body, status, extraHeaders = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type",
      ...extraHeaders,
    },
  });
}

export default async function handler(request) {
  if (request.method === "OPTIONS") {
    return new Response(null, {
      status: 204,
      headers: {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Methods": "GET, OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type",
        "Access-Control-Max-Age": "86400",
      },
    });
  }

  const { searchParams } = new URL(request.url);
  const refresh = searchParams.has("refresh");

  const { url, source, cached } = await resolveLiveUrl({ refresh });

  return json(
    {
      url,
      domain: new URL(url).hostname,
      source,
      cached,
      checkedAt: new Date().toISOString(),
    },
    200,
    {
      "Cache-Control": refresh
        ? "no-store, max-age=0"
        : "public, max-age=0, s-maxage=120, stale-while-revalidate=600",
      "CDN-Cache-Control": refresh
        ? "no-store"
        : "public, s-maxage=120, stale-while-revalidate=600",
      "Vercel-CDN-Cache-Control": refresh
        ? "no-store"
        : "public, s-maxage=120, stale-while-revalidate=600",
    },
  );
}
