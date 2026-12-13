import { createRedirectHandler } from "../lib/handlers.js";

export const config = {
  runtime: "edge",
};

/** Alias historique de /api/redirect : même redirection 307. */
export default createRedirectHandler();
