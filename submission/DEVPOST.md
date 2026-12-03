# Open Door - Devpost text

Video: VIDEO_URL_PENDING

## Inspiration

People who need free food, a clinic or a shower search on a phone, often in a language other than English, often without ID.
The pantries and clinics that help them keep their hours on paper and have no budget for a developer, a chatbot or a model bill.
A general chatbot has no current facts about them and may invent hours, which sends someone to a locked door.
The open agentic web fits this exactly: a static site can publish an agent network that runs in the visitor's browser on the visitor's own model, so an unfunded organization pays nothing and keeps control of its facts.

## What it does

- **The kit** is one form: a volunteer fills in services, hours, languages, whether ID is needed, cost and who can come, and downloads a ZIP that is a complete agentic website (a plain page, `services.json`, the manifest, the agent network, discovery files, the action bridge and the unmodified reference runtime).
  Every problem is listed with a link to its field before the download is allowed, and nothing typed is uploaded.
  A day can hold two openings, such as 9 to 12 and 4 to 7, and a night shelter's hours are entered as a closing time earlier than the opening time.
- **The help desk** is an agentic website whose agent has two website actions.
  `find_services` runs plain code over each listed organization's own `services.json` and puts the matching services on the page as cards, each with its source file and the date the organization last updated it.
  `show_service` scrolls to and highlights a card.
  For a follow-up about one organization, the agent calls that organization's own published network, which the runtime loads from its site and runs in the visitor's browser.
- A plain search form gives the same results with no AI at all.
- One switch at the top of the help desk shows the same page as an agent can act on it: the search form, each card, the chat and each organization's network are marked with the action or file an agent uses there, and the actions and files are read from the site's own `agent-manifest.json`.
- A search can ask what is open now, on each organization's own clock, and an overnight opening counts in the hours after midnight.
- The help desk's and the kit's own text switches between English and Spanish, and the choice carries from one to the other.
- The three sample organizations are fictional and every page says so.

How to check it in three minutes: open the live demo, press "Try the sample help desk", ask "Where can I get groceries on Saturday without ID? I speak Spanish.", and watch two cards appear with their sources; then open the kit, select "Fill in an example" and download the site.
Without a key the reference runtime's built-in scripted mock runs the agents and labels every reply "(mock)"; it is not a model, it calls each tool once.
With your own key in AI model settings a real model runs the same agents.

## How we built it

- Plain ES modules with JSDoc types checked by `tsc --checkJs`, no framework and no bundler; the only shipped third-party code is the partner's runtime.
- The reference runtime and the rest of the upstream `agentify-website` folder (network builder, partner checker, templates) are vendored unmodified from `cognizant-ai-labs/agentic-web` at commit `a39df2b`, hash-locked, and compared with that commit byte for byte in CI.
- Every generated network reuses the upstream templates' own rules, and the build runs the upstream network builder in `--check` mode on the hub and every organization: it fails if the builder would change any file.
- A browser check in Chromium at desktop and phone sizes runs the whole flow with the organizations on a second origin, runs the upstream partner checker on every organization and on the kit's download, serves that download and talks to its assistant, and runs axe for WCAG 2 A and AA.

## Challenges we ran into

- The upstream builder rejects REST toolbox tools in static bundles, so an organization network answers on its own site through a website action and, as a partner, from a copy of the same facts in its instructions, which is the partner model the templates describe.
- The scripted mock calls every tool in the runtime's order, partners first, so the keyless demo contacts all three organizations; we kept it and labelled it rather than faking a smarter run.
- Organization text ends up inside agent instructions, where `{braces}` are substituted and `TODO` fails the builder, so the schema rejects those along with hidden Unicode characters.

## Accomplishments that we're proud of

- The kit's download passes the partner's own builder and partner checker, unmodified, and its assistant answers in the browser.
- Facts reach the page through deterministic code from the organization's own file, so the cards are right even if a model's wording is not.
- 107 unit and integration tests and 151 browser checks, all run in CI.

## What we learned

- The specification's linking model (a caller runs a partner's published network on its own model) suits small nonprofits better than hosted chatbots: no server and no bill on their side.
- Being explicit about which tool ran, and whether a model or a script produced a reply, makes a demo more convincing, not less.

## What's next

- Pilot with one real pantry or clinic directory and its volunteers.
- More than two openings per day and editing an existing site in the kit.
- Spanish for the generated organization pages, and more languages for the help desk and the kit.
- More languages in the plain-words search.

## Built with

javascript, html, css, node.js, open-agentic-web, agentic-web-runtime, playwright, axe-core, github-pages, github-actions

## AI tools used

This project was built by AI coding agents: Claude (Opus 5.5 agents, with a Fable 5.2 planner), directed by the entrant.
