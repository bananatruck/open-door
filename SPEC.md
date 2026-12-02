# Open Door - build spec

Status: binding design document for the build that started on 2026-12-01.

## 1. Idea

Open Door turns a small community organization's opening hours and services into a conforming agentic website in five minutes, and links many of those sites into one neighborhood help desk whose agent answers "where can I get help, when, and what do I need to bring" only from what each organization published.

## 2. Who it is for

- People looking for free food, a clinic, a shower or laundry, often on a phone, often in a language other than English, often without ID.
- Volunteers at food pantries, free clinics and drop-in centers, who keep a paper schedule and have no budget for a chatbot or a developer.
- Anyone who runs a neighborhood or city directory and wants its assistant to answer from the organizations' own published facts instead of from a model's memory.

## 3. Why this idea

The open agentic web lets a static site publish an agent network that any other site can link to and run in the visitor's browser on the visitor's own model, which is exactly what an unfunded volunteer organization needs: no server, no model bill, and facts that stay under its own control.
The strongest fit we found is a community-services network because it uses every part of the specification for a public purpose (a published network per organization, a hub that links them across sites, website actions that ground the answers, bring-your-own-key) and because the kit is a tool other entrants and real organizations can reuse, which is what Potential Impact rewards.
The second-best idea was "Form Buddy", an agentic site that helps a person fill in a long public form through undoable website actions while only the person can submit it; it was rejected because it needs a real public form to matter and it does not use links between agentic sites.

## 4. Hackathon rules this design relies on

Every rule below is as recorded 2026-11-17, not re-read.
Nobody could open the hackathon pages on 2026-12-01.

| # | Rule | Source |
| --- | --- | --- |
| R1 | One entrant may submit several substantially different projects. | the entrant's planning notes (`SHORTLIST.md`) line 62 |
| R2 | The entry is the URL of a public open agentic website that contains a conforming `.json` agent network description, a runtime file that runs the network in the browser, an interface for users or agents, an optional interface to configure LLMs and keys, and agents that interact with the website and optionally with other agentic sites. | `SHORTLIST.md` line 63; the Agent Passport repository (`docs/SPEC.md`) line 11 |
| R3 | The site must conform to the "Minimum Viable Specification for a Worldwide Agentic Web" (MVP Profile 0.2, 6 November 2026) in `github.com/cognizant-ai-labs/agentic-web`, as of the start of the Submission Period (2026-11-11 20:00 PT). | `SHORTLIST.md` line 64; `agent-passport/docs/SPEC.md` lines 9-10 |
| R4 | Agents run in the browser and may use backend services; any LLM is allowed as long as the project is open source. | `SHORTLIST.md` line 64; `agent-passport/docs/SPEC.md` line 16 |
| R5 | No account is mandatory; bring-your-own-key is allowed; Otari is optional; a free static host such as GitHub Pages serves the public URL. | `SHORTLIST.md` line 65; `agent-passport/docs/SPEC.md` line 17 |
| R6 | Judging Stage One is pass or fail on conformance; Stage Two scores Technological Implementation, Design, Potential Impact and Quality of the Idea, equally weighted. | `agent-passport/docs/SPEC.md` line 12 |
| R7 | Potential Impact explicitly rewards tools or services the entrant built and shared with the community. | `agent-passport/docs/SPEC.md` line 13 |
| R8 | The video is under two minutes, shows the project running in a browser, is public on YouTube, and has the entrant explaining the project in a voice that is not AI generated. | `SHORTLIST.md` line 63; `agent-passport/docs/SPEC.md` line 14; `agent-passport/docs/VIDEO.md` line 4 |
| R9 | The submission also needs a text description and one or more screenshots. | `SHORTLIST.md` line 63 |
| R10 | Projects must be new or significantly updated during the period, with an explanation of the update. | `SHORTLIST.md` line 66 |
| R11 | The rules read on 2026-11-17 do not address AI-written code; only the video voice must not be AI generated. | `SHORTLIST.md` line 67 |
| R12 | Deadline Jan 11, 2027, 8:00 am PST. | `SHORTLIST.md` line 58 |
| R13 | The owner registered as a solo entrant. | the entrant's planning notes (`REGISTRATIONS.md`) lines 19-33 |

The challenge tags (Machine Learning/AI, Web, Social Good) come from the planner's prompt, not from a recorded file.
The specification text itself was not re-read for this build.
Conformance is therefore built and tested against the partner's own published code at the pinned commit (section 5): the reference runtime must load and run every network in the browser, its validator (`validateNetwork`) must accept them, the upstream network builder (`build_network.mjs --check`) must find nothing to change in any generated site, and the upstream partner checker (`check_partner.mjs`) must accept every organization site as a partner.
Those upstream files were read as code and templates, not as hackathon rules.

## 5. The partner runtime

`site/runtime/` is the browser runtime from `skills/agentify-website/runtime/` of `https://github.com/cognizant-ai-labs/agentic-web` at commit `a39df2b7376ccf4a0dbe1c7dc411d04189838979`, the same commit the first entry uses.
It was fetched from GitHub on 2026-12-01 and compared byte for byte with the first entry's copy: identical.
It is unmodified and stays under its Apache License 2.0 (`site/runtime/LICENSE.txt`).
`upstream/agentify-website/` holds the rest of that commit's `skills/agentify-website/` folder, also unmodified: the network builder, the partner checker, the templates whose rules (`grounding_rules`, `peer_rules`, `partner_rules`) every generated network reuses, and the action bridge page.
`runtime.lock.json` records the SHA-256 of every vendored file, and a test fails if any file changes, appears or disappears (the drift check).
`scripts/check-upstream.mjs` re-fetches the pinned commit and compares both folders with it byte for byte; CI runs it.

## 6. User flow

### 6.1 A person looking for help (the hub)

1. Opens the hub page and reads, in one line, that the organizations shown are fictional samples.
2. Types a question into the agent, for example "Where can I get groceries on Saturday without ID? I speak Spanish."
3. The agent calls the website action `find_services`, which runs deterministic code on the page: it reads each linked organization's published `services.json`, applies the filters (category, day, language, no ID), and returns only the services that match, each with its hours, requirements, languages, address, phone, the URL of the published file and the date the organization last updated it.
4. The page shows those results as cards at the same moment, so what the person reads on the page comes from the organizations' files, whatever the model writes.
5. The agent may call `show_service` to scroll to one card and highlight it.
6. For a follow-up about one organization, the agent calls that organization's own published agent network, which the runtime loads from the organization's site and runs in the person's browser, on the person's model; on another origin the runtime first asks the person.
7. Without a key the runtime's built-in scripted mock runs instead of a model: it calls every tool once in the order the runtime lists them (each organization's network, then `find_services`, then `show_service`) and ends with a reply that starts "(mock summary)"; with the person's own key a real model chooses which tools to call.
8. The same search is available as a plain form with no model at all.

### 6.2 A volunteer publishing an organization (the kit)

1. Opens the kit page and fills in a form: name, address, phone, time zone, and each service with its category, one opening per day, languages, whether ID is needed, cost and eligibility in plain words.
2. Sees the generated files update live and any validation error next to the field it concerns.
3. Downloads one `.zip`: `index.html` (the organization's facts as plain HTML plus its own agent), `services.json`, `agent-manifest.json`, the network definition, `links.json`, the unmodified runtime with its licence, and a short `README.txt` on how to publish it on any static host.
4. Sends the site URL to a directory such as the hub, which adds one line to its `directory.json`.

## 7. How it is built

- Plain ES modules with JSDoc types, checked by `tsc --checkJs`; no framework and no bundler.
- `src/` holds the logic shared by the browser and the build: the `services.json` schema and validator, the deterministic search, the site generator and a small store-only ZIP writer.
- `site/` holds the hub page, the kit page and the vendored runtime.
- `orgs/` holds the three fictional sample organizations as `services.json` input.
- `scripts/build.mjs` writes `dist/`: the hub, the kit, and one generated agentic site per sample organization under `dist/orgs/<id>/`, built by the same generator the kit uses.
- The only absolute URLs (the hub's links to organization networks and the directory's site list) come from `SITE_URL` and `ORGS_URL`; `SITE_URL` defaults to `https://bananatruck.github.io/open-door/`, and organization sites contain no absolute URL, so a download works on any host.
- An organization network answers on its own site through the website action `get_services`, and, when another site runs it as a partner (where it has no website actions), from a copy of the same facts written into its instructions, as the upstream partner model expects.

## 8. Out of scope

- Real organizations or real service data: the three sample organizations are fictional and say so on every page.
- Hosting for organizations: the kit produces files; the organization publishes them.
- Geolocation, maps and distance ranking.
- Signatures or any trust scheme beyond what the specification defines; the hub trusts the origins it lists.
- Editing a published site after download, except by filling in the kit again.
- Translation of the organizations' own text; the language filter matches the languages an organization says it serves.

## 9. Test plan

- Unit tests (`node --test`): the schema validator (every field, every rejection), time and day handling, the query parser (days, categories, languages, "no ID"), the search (filters, ordering, the explanation of what was applied, the closest relaxation when nothing matches), the generator (every file, absolute URLs, HTML escaping of every field), the ZIP writer (CRC-32 against known values, a round trip through the system `unzip`).
- Conformance tests: every generated network, and the hub network, passes the vendored runtime's own `validateNetwork` with no errors, its front agent is the one the manifest names, and it keeps the template's peer rules.
- Drift test: the vendored files match `runtime.lock.json`.
- Build test: the build succeeds only when the upstream builder's `--check` finds nothing to change for the hub and every organization.
- Browser test (`scripts/e2e.mjs`, Chromium from `/opt/pw-browsers/chromium-1243` or Playwright's cache) on production builds served locally, at 1440 by 900 and 390 by 844: the upstream partner checker accepts each organization from the hub's origin; the runtime boots from the published manifest; the scripted mock runs the full flow with the organizations on a second origin (three consent prompts, three partner networks, the website action, its cards and the highlight); the no-model form gives the same results; each organization page works on its own; the kit's example downloads a ZIP that the upstream builder and partner checker accept and whose own assistant answers in the browser; axe finds no WCAG 2 A or AA violation; every form control has a name; keyboard focus is visible; no console errors or failed requests; and the same-origin layout GitHub Pages uses runs the flow without consent prompts.

## 10. Demo script (under 2 minutes)

1. The hub: what Open Door is, the sample-data notice, and the three organizations.
2. Ask: "Where can I get groceries on Saturday without ID? I speak Spanish." with no key: the runtime's scripted mock runs each linked organization network, then `find_services`, whose two cards appear with source and update date, then `show_service` highlights the first card, and the mock's labelled summary ends the turn.
3. The same search through the plain form, with no model.
4. The kit: fill in a new organization, watch the files and the validation update, download the ZIP.
5. The generated organization page opened on its own: plain facts first, its own agent below.
6. One line on bring-your-own-key and the source link.

The entrant records the narration in their own voice (R8); the captioned footage in the submission pack is silent.
