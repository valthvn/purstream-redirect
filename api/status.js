import { createStatusHandler } from "../lib/handlers.js";

export const config = {
  runtime: "edge",
};

/** JSON { url, domain, source, cached, checkedAt } du domaine officiel actif. */
export default createStatusHandler();
