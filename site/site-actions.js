// Registers the help desk page's two website actions with the agent runtime.
// agent-manifest.json loads this module through actions.module and lists both names under
// actions.agentTools, so the model sees them as website_find_services and website_show_service.
// The page (app.js) publishes globalThis.openDoor before it boots the runtime.

const CATEGORY = ["food", "health", "hygiene", "clothing", "shelter", "legal", "learning"];
const DAY = ["mon", "tue", "wed", "thu", "fri", "sat", "sun", "today", "tomorrow", "now"];
const LANGUAGE = ["en", "es", "zh", "tl", "vi", "ko", "km", "hy", "fa", "ar", "ru", "pt", "asl"];

/** @returns {{ find(args: object): unknown, show(args: object): unknown }} */
function page() {
  const facade = /** @type {any} */ (globalThis).openDoor;
  if (!facade) throw new Error("The help desk page is not ready.");
  return facade;
}

/** @param {{ register(definition: object): unknown }} actions */
export function registerActions(actions) {
  actions.register({
    name: "find_services",
    description:
      "Search the services that the organizations in this directory publish in their own services.json files. " +
      "Returns only matching services, each with hours, languages, whether ID is needed, cost, who can come, address, phone, " +
      "the source URL and the date the organization last updated it, plus the filters applied, the words it recognized but did not use with the reason (ignored), " +
      "and, when nothing matches, how many results dropping each filter would give. The page shows the same results as cards. " +
      "Only query words in its fixed English and Spanish lists are read; words outside its fixed English and Spanish lists are neither used nor reported, " +
      "so set category, day, language and no_id yourself for anything the visitor asked.",
    effect: "read",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        query: { type: "string", description: "The visitor's request in their own words. Filters are also read from it." },
        category: { type: "string", enum: CATEGORY, description: "What the visitor needs." },
        day: { type: "string", enum: DAY, description: "The day the visitor wants to go, or now for services open at this moment on each organization's own clock. An overnight opening is returned whole, with close_day set, for either of its days." },
        language: { type: "string", enum: LANGUAGE, description: "A language the visitor speaks, as a code." },
        no_id: { type: "boolean", description: "True when the visitor has no ID." },
      },
    },
    execute: (/** @type {object | undefined} */ args) => page().find(args ?? {}),
  });
  actions.register({
    name: "show_service",
    description:
      "Scroll the page to one service card from the latest results and highlight it. " +
      "Without org_id and service_id, shows the first result. Changes nothing else.",
    effect: "write",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        org_id: { type: "string", description: "The org_id of a result." },
        service_id: { type: "string", description: "The service_id of a result." },
      },
    },
    execute: (/** @type {object | undefined} */ args) => page().show(args ?? {}),
  });
}
