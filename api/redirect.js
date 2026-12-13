import { resolveLiveUrl } from "../lib/purstream.js";

export const config = {
  runtime: "edge",
};

/**
 * Redirection HTTP brute (307) vers le domaine officiel actif.
 * Utilisable via /direct ou /go.
 */
export default async function handler() {
  const { url } = await resolveLiveUrl();

  return new Response(null, {
    status: 307,
    headers: {
      Location: url,
      "Cache-Control": "no-store, max-age=0, must-revalidate",
      "Access-Control-Allow-Origin": "*",
    },
  });
}
