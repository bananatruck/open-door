// Generates the files of a conforming agentic website: one per organization (what the kit downloads)
// and the hub's agent files. It follows the upstream agentify-website templates, and the build checks
// every generated site with the upstream network builder, which must find nothing to change.

import { CATEGORIES, COSTS, DAY_NAMES, LANGUAGES } from "./vocab.js";
import { openings } from "./hours.js";

/**
 * @typedef {import("./schema.js").Facts} Facts
 * @typedef {{ site_name?: string, grounding_rules: string, peer_rules: string, partner_rules: string }} TemplateRules
 * @typedef {Record<string, string>} FileMap
 */

/** The protocol name the vendored runtime uses for its discovery files. */
export const PROTOCOL = "nsdeploy";
/** The model the upstream template names, used when the visitor picks none. */
export const DEFAULT_MODEL = "alibaba/qwen3.8-flash";
/** Hosted Otari, the template's default bring-your-own-key router. */
export const BYOK_ROUTER = "https://api.otari.ai/api/v1";

/** An organization's sample questions, kept equal in its manifest and its network. */
export const ORG_QUERIES = Object.freeze(["When are you open this week?", "Do I need ID?", "Can I get help in Spanish?"]);

const REQUEST_PARAMETERS = {
  type: "object",
  properties: { request: { type: "string", description: "The request in plain language." } },
  required: ["request"],
};

/**
 * The network and front agent name for an organization id.
 * @param {string} id
 */
export function networkName(id) {
  return id.replace(/-/g, "_");
}

/**
 * Pretty JSON with a final newline, the format the upstream builder writes.
 * @param {unknown} value
 */
export function json(value) {
  return `${JSON.stringify(value, null, 2)}\n`;
}

/**
 * Fill the template's grounding rules: its one TODO line becomes this site's own limits, and
 * website_<read_action> becomes the action that reads this site's facts.
 * @param {TemplateRules} rules
 * @param {string} limits
 * @param {string} readAction
 */
export function groundingRules(rules, limits, readAction) {
  const lines = rules.grounding_rules.split("\n");
  const todo = lines.findIndex((line) => line.startsWith("TODO:"));
  if (todo < 0) throw new Error("The template's grounding rules no longer have the TODO line this generator fills.");
  lines[todo] = limits;
  return lines.join("\n").replaceAll("website_<read_action>", `website_${readAction}`);
}

/**
 * The organization's facts as plain text for its agent's instructions.
 * @param {Facts} facts
 */
export function factsText(facts) {
  const org = facts.org;
  const out = [
    `Published by ${org.name} in its services.json, last updated ${facts.updated}.${org.sample ? " This organization is a fictional sample for a demo." : ""}`,
    `Address: ${org.address}.${org.phone ? ` Phone: ${org.phone}.` : ""}${org.website ? ` Website: ${org.website}.` : ""}`,
    `Hours are in the ${facts.timezone} time zone.`,
  ];
  for (const s of facts.services) {
    out.push(`- ${s.name} (${CATEGORIES[s.category]}). ${hoursText(s.hours)}. Languages: ${s.languages.map((c) => LANGUAGES[c]).join(", ")}. ID needed: ${s.id_required ? "yes" : "no"}. Cost: ${COSTS[s.cost]}.`
      + (s.eligibility ? ` Who can come: ${oneLine(s.eligibility)}` : "")
      + (s.description ? ` About: ${oneLine(s.description)}` : "")
      + (s.notes ? ` Notes: ${oneLine(s.notes)}` : ""));
  }
  return `${out.join("\n")}\n`;
}

/** @param {string} text */
function oneLine(text) {
  const t = text.replace(/\s*\n\s*/g, " ").trim();
  return /[.!?]$/.test(t) ? t : `${t}.`;
}

/**
 * The hours in week order, with each overnight opening written as one: "Friday 21:00 to Saturday 07:00".
 * @param {import("./schema.js").Hours[]} hours
 */
export function hoursText(hours) {
  return openings(hours)
    .map((h) => (h.close_day ? `${DAY_NAMES[h.day]} ${h.open} to ${DAY_NAMES[h.close_day]} ${h.close}` : `${DAY_NAMES[h.day]} ${h.open}-${h.close}`))
    .join("; ");
}

/**
 * The agent network an organization publishes.
 * @param {Facts} facts
 * @param {TemplateRules} rules
 */
export function orgNetwork(facts, rules) {
  const name = networkName(facts.org.id);
  const limits = "This site cannot book appointments, reserve food or items, or decide whether a person qualifies; it only shares what the organization published.";
  return {
    metadata: {
      description: `Answers questions about ${facts.org.name}: services, opening hours, languages, what to bring and who can come.`,
      sample_queries: ORG_QUERIES,
    },
    llm_config: { model_name: DEFAULT_MODEL },
    max_steps: 6,
    commondefs: {
      replacement_strings: {
        site_name: facts.org.name,
        grounding_rules: groundingRules(rules, limits, "get_services"),
        published_facts: factsText(facts),
        peer_rules: rules.peer_rules,
      },
    },
    tools: [
      {
        name,
        function: {
          description: `Answers questions about ${facts.org.name}'s free services: what, when, where, languages, ID and who can come.`,
          parameters: REQUEST_PARAMETERS,
        },
        instructions: [
          "",
          "You are the assistant on the {site_name} website. You help people find out which services {site_name} offers, when, where, who can come, what to bring and which languages are spoken.",
          "{grounding_rules}",
          "How to work:",
          "- On this site, call website_get_services before answering, in each turn that needs facts. It returns the services.json this site publishes.",
          "- When you have no website_* tools, answer from the published facts below. They are the same file, as of the date it states.",
          "- Give hours exactly as published, with the date the organization last updated them, and suggest calling to confirm.",
          "- Never ask for names, immigration status, ID numbers, health details or any other personal information.",
          "Published facts:",
          "{published_facts}",
          "{peer_rules}",
        ].join("\n"),
        tools: [],
      },
    ],
  };
}

/**
 * The parts of a manifest every generated site shares.
 * @param {string} name network and front agent name
 */
function commonManifest(name) {
  return {
    agent_mcp: {
      protocol: `${PROTOCOL}-agent-mcp/v1`,
      network: name,
      front_man: name,
      available: false,
      reason: "This is a static bundle; a public MCP facade requires an application host.",
    },
    linking: {
      protocol: `${PROTOCOL}-link/v1`,
      exports: [{ network: name, front_man: name, aliases: [name], url: name }],
      imports: [],
      link_updates: { mode: "browser-local" },
    },
    deployment: {
      mode: "static",
      self_contained_runtime: true,
      browser_mock: true,
      direct_byok: true,
      direct_mcp_requires_cors: true,
      public_mcp_facade: false,
    },
  };
}

/** Without a key the runtime's built-in scripted mock answers; a visitor's own key upgrades to a real model. */
const LLM_ROUTER = { base_url: "browser://mock", mock: true, byok_router: BYOK_ROUTER };

/**
 * The agent-manifest.json an organization publishes.
 * @param {Facts} facts
 */
export function orgManifest(facts) {
  const name = networkName(facts.org.id);
  const common = commonManifest(name);
  return {
    brand: facts.org.name,
    networks: [
      {
        name,
        front_man: name,
        hocon: `./${name}.network.json`,
        description: `Ask about ${facts.org.name}: services, hours, languages and what to bring, answered from its published services.json.`,
        tags: ["agentified-website", "community-services", "open-door"],
        sample_queries: ORG_QUERIES,
      },
    ],
    llm_router: LLM_ROUTER,
    allowed_peers: [],
    peer_policy: { mode: "closed", deny_origins: [], note: "This site calls no other agentic sites." },
    agent_mcp: common.agent_mcp,
    theme: { primary: "#0f5132" },
    linking: common.linking,
    deployment: common.deployment,
    actions: { version: 1, module: "./site-actions.js", bridge: "./bridge/action-bridge.html", agentTools: ["get_services"] },
  };
}

/**
 * The discovery files the upstream builder derives from a manifest.
 * @param {ReturnType<typeof orgManifest> | ReturnType<typeof hubManifest>} manifest
 * @returns {FileMap}
 */
export function discoveryFiles(manifest) {
  const agentMcp = json(manifest.agent_mcp);
  return {
    "agent-mcp.json": agentMcp,
    [`.well-known/${PROTOCOL}.json`]: json(manifest.linking),
    [`.well-known/${PROTOCOL}-agent.json`]: agentMcp,
  };
}

/**
 * The action bridge files the upstream builder writes: its unmodified page, and a manifest that names
 * only the network and shares no actions.
 * @param {string} name
 * @param {string} bridgePage the upstream templates/bridge/action-bridge.html
 * @returns {FileMap}
 */
export function bridgeFiles(name, bridgePage) {
  return {
    "bridge/action-bridge.html": bridgePage.replace(/\r\n/g, "\n"),
    "bridge/agent-manifest.json": json({ networks: [{ name }], actions: { version: 1 } }),
  };
}

/**
 * Escape text for HTML element content and quoted attribute values.
 * @param {string} text
 */
export function escapeHtml(text) {
  return text.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] ?? c);
}

/**
 * The organization's home page: its facts as plain HTML first, its own assistant below.
 * @param {Facts} facts
 */
export function orgPage(facts) {
  const o = facts.org;
  const e = escapeHtml;
  const services = facts.services.map((s) => {
    const rows = openings(s.hours)
      .map((h) => `            <tr><th scope="row">${DAY_NAMES[h.day]}</th><td>${h.open} to ${h.close_day ? `${DAY_NAMES[h.close_day]} ` : ""}${h.close}</td></tr>`)
      .join("\n");
    const extra = [
      s.eligibility ? `          <p><strong>Who can come:</strong> ${e(s.eligibility)}</p>` : "",
      s.notes ? `          <p><strong>Notes:</strong> ${e(s.notes)}</p>` : "",
    ].filter(Boolean).join("\n");
    return `      <article class="service" id="service-${s.id}">
        <h3>${e(s.name)} <span class="tag">${e(CATEGORIES[s.category])}</span></h3>
${s.description ? `        <p>${e(s.description)}</p>\n` : ""}        <table>
          <caption>Opening hours (${e(facts.timezone)})</caption>
          <tbody>
${rows}
          </tbody>
        </table>
        <ul class="facts">
          <li><strong>Languages:</strong> ${s.languages.map((c) => e(LANGUAGES[c])).join(", ")}</li>
          <li><strong>ID needed:</strong> ${s.id_required ? "Yes" : "No"}</li>
          <li><strong>Cost:</strong> ${e(COSTS[s.cost])}</li>
        </ul>
${extra ? `${extra}\n` : ""}      </article>`;
  }).join("\n");
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>${e(o.name)}</title>
    <meta name="description" content="${e(`Services, hours and languages at ${o.name}.`)}">
    <link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Crect width='32' height='32' rx='6' fill='%230f5132'/%3E%3Cpath d='M10 6l8 3v20l-8-2z' fill='%23f2c14e'/%3E%3C/svg%3E">
    <link rel="stylesheet" href="./site.css">
    <script type="module" src="./assistant.js"></script>
  </head>
  <body>
    <a class="skip" href="#services">Skip to services</a>
    <header>
      <h1>${e(o.name)}</h1>
${o.sample ? `      <p class="notice">Fictional sample organization, made for a demo. Its services are not real.</p>\n` : ""}      <p>${e(o.address)}${o.phone ? ` &middot; <a href="tel:${e(o.phone.replace(/[^0-9+]/g, ""))}">${e(o.phone)}</a>` : ""}${o.website ? ` &middot; <a href="${e(o.website)}">${e(o.website)}</a>` : ""}</p>
      <p>Last updated ${e(facts.updated)}. These facts are also published for agents and directories as <a href="./services.json">services.json</a>.</p>
    </header>
    <main>
      <section id="services" aria-labelledby="services-heading">
        <h2 id="services-heading">Services</h2>
${services}
      </section>
      <section id="assistant" class="assistant" aria-labelledby="assistant-heading">
        <h2 id="assistant-heading">Ask ${e(o.name)}</h2>
        <p>The assistant answers from the facts above. Without an AI key it runs a scripted demo model that only repeats those facts; add your own key in AI model settings to use a real model.</p>
        <p id="assistant-status" role="status">Connecting the assistant. If this message stays, the assistant could not load; everything above still works.</p>
        <div id="agent-app">
          <div data-ns-slot="header"></div>
          <div class="assistant-panels">
            <div data-ns-slot="chat"></div>
            <div data-ns-slot="agents"></div>
          </div>
          <div data-ns-slot="settings"></div>
        </div>
      </section>
    </main>
    <footer>
      <p>Published with <a href="https://github.com/bananatruck/open-door">Open Door</a>. The assistant runs in your browser on the open agentic web runtime.</p>
    </footer>
  </body>
</html>
`;
}

/**
 * The organization site's action module: one read-only action that returns the published file.
 * It is the same text for every organization; it reads services.json next to it.
 */
export const ORG_SITE_ACTIONS = `// Registers this page's one website action with the agent runtime.
// agent-manifest.json lists it under actions.agentTools, so the model sees it as website_get_services.
export function registerActions(actions) {
  actions.register({
    name: "get_services",
    description: "Read the services.json this site publishes: every service with its category, opening hours, languages, whether ID is needed, cost, who can come and notes, plus the address, phone and the date it was last updated.",
    effect: "read",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    execute: async () => {
      const response = await fetch(new URL("./services.json", import.meta.url), { cache: "no-store" });
      if (!response.ok) return { ok: false, reason: \`services.json could not be read (HTTP \${response.status}).\` };
      return { ok: true, published: await response.json() };
    },
  });
}
`;

/** Boots the vendored runtime in the organization page's assistant section. */
export const ORG_ASSISTANT = `// Boots the agent runtime in this page's assistant section. The facts above work without it.
const status = document.querySelector("#assistant-status");
const base = new URL("./", import.meta.url).href;
try {
  const { boot } = await import("./runtime/index.js");
  const { engine } = await boot("#agent-app", { originUrl: base, sandboxWorkerUrl: new URL("runtime/sandbox-worker.js", base).href });
  // The runtime's message list scrolls; let keyboard users reach it (the runtime files stay unmodified).
  document.querySelector("#ns-msgs")?.setAttribute("tabindex", "0");
  document.querySelector("#ns-msgs")?.setAttribute("aria-label", "Conversation with the assistant");
  const needsKey = !engine.mockLLM && (!engine.byokKey || engine.byokKey === "demo");
  status.textContent = needsKey
    ? "The assistant needs your AI provider key. Add it in AI model settings below."
    : engine.mockLLM
      ? "Assistant connected, running the scripted demo model (no AI key). Its replies start with (mock)."
      : "Assistant connected.";
} catch (error) {
  status.textContent = "The assistant could not load. Everything above still works.";
  console.error("Assistant startup failed", error);
}
`;

/** Plain, readable styles for an organization page. */
export const ORG_CSS = `:root { color-scheme: light; --ink: #1b1f23; --muted: #4a5560; --accent: #0f5132; --line: #c9d1d9; --ns-primary: #0f5132; --ns-muted: #4a5560; font-family: system-ui, sans-serif; }
body { margin: 0 auto; max-width: 52rem; padding: 1rem; color: var(--ink); background: #fff; line-height: 1.5; }
a { color: var(--accent); }
a:focus-visible, button:focus-visible, input:focus-visible, select:focus-visible, textarea:focus-visible { outline: 3px solid #b35c00; outline-offset: 2px; }
.skip { position: absolute; left: -999px; }
.skip:focus { left: 1rem; top: 1rem; background: #fff; padding: .5rem; }
.notice { background: #fff4d6; border-left: 4px solid #b35c00; padding: .5rem .75rem; }
.service { border: 1px solid var(--line); border-radius: 8px; padding: .75rem 1rem; margin: 1rem 0; }
.tag { font-size: .8rem; font-weight: 600; background: #e7f1ec; color: var(--accent); border-radius: 999px; padding: .1rem .5rem; vertical-align: middle; }
table { border-collapse: collapse; margin: .5rem 0; }
caption { text-align: left; color: var(--muted); font-size: .9rem; }
th, td { text-align: left; padding: .2rem 1rem .2rem 0; border-bottom: 1px solid var(--line); }
.facts { padding-left: 1.2rem; }
.assistant { border-top: 2px solid var(--accent); margin-top: 2rem; padding-top: .5rem; }
.assistant-panels { display: grid; gap: 1rem; }
#agent-app .ns-msg { overflow-wrap: anywhere; }
footer { color: var(--muted); font-size: .9rem; margin-top: 2rem; }
`;

/**
 * Every generated file of one organization's site, without the runtime folder, which is copied unmodified beside them.
 * @param {Facts} facts
 * @param {{ rules: TemplateRules, bridgePage: string }} options
 * @returns {FileMap}
 */
export function orgSite(facts, { rules, bridgePage }) {
  const name = networkName(facts.org.id);
  const manifest = orgManifest(facts);
  return {
    "index.html": orgPage(facts),
    "site.css": ORG_CSS,
    "assistant.js": ORG_ASSISTANT,
    "site-actions.js": ORG_SITE_ACTIONS,
    "services.json": json(facts),
    "agent-manifest.json": json(manifest),
    [`${name}.network.json`]: json(orgNetwork(facts, rules)),
    "links.json": json({ version: 1, networks: { [name]: {} } }),
    ...discoveryFiles(manifest),
    ...bridgeFiles(name, bridgePage),
  };
}

/**
 * @typedef {{ name: string, timezone: string, sample: boolean }} DirectoryInfo
 * @typedef {{ name: string, url: string, tool: string }} Partner the organization's name, its network URL, and the tool name the runtime gives that URL
 */

export const HUB_NETWORK = "help_desk";

/** The hub's sample questions, shown in the chat and kept equal in the manifest and the network. */
export const HUB_QUERIES = Object.freeze([
  "Where can I get groceries on Saturday without ID? I speak Spanish.",
  "Is there a free clinic open on Tuesday evening?",
  "Where can I take a shower tomorrow morning?",
]);

/**
 * The hub's agent network: a front agent with two website actions and every listed organization's network as a partner.
 * @param {DirectoryInfo} directory
 * @param {Partner[]} partners
 * @param {TemplateRules} rules
 */
export function hubNetwork(directory, partners, rules) {
  const limits = "This site cannot book appointments, reserve food or items, check whether a person qualifies, or give directions; it only shares what each organization published.";
  /** @type {Record<string, string>} */
  const labels = {};
  for (const p of partners) labels[p.url] = p.name;
  return {
    metadata: {
      description: `${directory.name}: find free food, health care, showers and laundry, clothing and classes, answered from each organization's own published file.`,
      sample_queries: HUB_QUERIES,
    },
    llm_config: { model_name: DEFAULT_MODEL },
    max_steps: 10,
    link_labels: labels,
    commondefs: {
      replacement_strings: {
        site_name: directory.name,
        grounding_rules: groundingRules(rules, limits, "find_services"),
        partner_rules: rules.partner_rules.replaceAll("website_<read_action>", "website_find_services"),
        peer_rules: rules.peer_rules,
      },
    },
    tools: [
      {
        name: HUB_NETWORK,
        function: {
          description: `Finds free services listed in ${directory.name}, from the organizations' own published files.`,
          parameters: REQUEST_PARAMETERS,
        },
        instructions: [
          "",
          "You are the assistant on the {site_name} website, a directory of free services that local organizations publish on their own sites. You help people find food, health care, showers and laundry, clothing, shelter, legal help and classes: what is open, when, where, in which languages, and whether ID is needed.",
          "{grounding_rules}",
          "How to work:",
          "- Call website_find_services before naming any service, hour or requirement, in each turn that needs one. Pass the visitor's words as query, and set category, day, language or no_id when the visitor said them. The page shows the same results as cards.",
          "- Answer from its results: name the organization, give the hours exactly as listed with the updated date, say whether ID is needed, and suggest calling to confirm. If results is empty, say so and offer what closest lists. If ignored lists words, tell the visitor the search did not use them and why.",
          "- To point the visitor at one result on the page, call website_show_service with its org_id and service_id.",
          `- For a question about one organization that the results do not answer, ask that organization's own assistant, which answers only about itself: ${partners.map((p) => `${p.tool} for ${p.name}`).join("; ")}.`,
          "- Never ask for names, immigration status, ID numbers, health details or any other personal information.",
          "{partner_rules}",
          "{peer_rules}",
        ].join("\n"),
        tools: partners.map((p) => p.url),
      },
    ],
  };
}

/**
 * The hub's agent-manifest.json.
 * @param {DirectoryInfo} directory
 * @param {string[]} peerOrigins the origins of the partner networks
 */
export function hubManifest(directory, peerOrigins) {
  const common = commonManifest(HUB_NETWORK);
  return {
    brand: directory.name,
    networks: [
      {
        name: HUB_NETWORK,
        front_man: HUB_NETWORK,
        hocon: `./${HUB_NETWORK}.network.json`,
        description: "Find free food, health care, showers, clothing and classes. The search reads each organization's own published file.",
        tags: ["agentified-website", "community-services", "open-door"],
        sample_queries: HUB_QUERIES,
      },
    ],
    llm_router: LLM_ROUTER,
    allowed_peers: [...new Set(peerOrigins)].sort(),
    peer_policy: {
      mode: "closed",
      deny_origins: [],
      note: "The help desk may run only the published networks of the organizations listed in its directory, on the origins above.",
    },
    agent_mcp: common.agent_mcp,
    theme: { primary: "#0f5132" },
    linking: common.linking,
    deployment: common.deployment,
    actions: { version: 1, module: "./site-actions.js", bridge: "./bridge/action-bridge.html", agentTools: ["find_services", "show_service"] },
  };
}
