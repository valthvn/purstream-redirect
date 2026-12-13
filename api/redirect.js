import { createRedirectHandler } from "../lib/handlers.js";

export const config = {
  runtime: "edge",
};

/** Redirection HTTP 307 vers le domaine officiel actif (/direct, /go). */
export default createRedirectHandler();
