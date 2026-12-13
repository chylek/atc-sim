# Pseudo-pilot: ATC radar trainer

A browser game for practising radar-controller phraseology. You work the ROSE sector:
traffic calls in, you hold SPACE (push-to-talk) and give instructions, simulated pilots
read back and fly them. Pilot voices come through a VHF radio effect. At the end you get a
score and a debrief listing what was wrong.

A remake of the _aPP – automatic pseudo-pilot_ from the IT-BLP research project
(University of West Bohemia, ~2015).

## Play

**https://chylek.github.io/atc-sim/** (GitHub Pages, deployed by CI from `main`).

## Run locally

Static files only, no backend. Mic access needs `localhost` or HTTPS:

    python3 -m http.server 8000   # then open http://localhost:8000

Click **API key** and paste an OpenAI key (bring your own key). It goes only to `api.openai.com`, straight
from the browser. By default it lives in sessionStorage (gone when the tab closes); tick _Remember on this
device_ to keep it in localStorage. **Forget key** clears both.

Use a dedicated key: a separate OpenAI project with a low monthly budget and a _restricted_ key (audio + chat
completions). Script running on the page (an XSS bug, a malicious fork you are playing on, a browser extension)
could read the key wherever it is stored; the budget caps the damage and the key can be revoked.

| step                                | model                                                    |
| ----------------------------------- | -------------------------------------------------------- |
| speech → text                       | `gpt-transcribe`, prompt-biased with callsigns and fixes |
| understanding (drives the pilot)    | `gpt-5.4-mini`, reasoning off, ~0.8 s, structured output |
| phraseology grading for the debrief | `gpt-6.2-sol`, runs in parallel, ~2–3 s                  |
| pilot voice                         | `gpt-4o-mini-tts`, accent per airline                    |

No mic? Type transmissions into the text box instead.

## Scenarios

Pick one from the header (`?s=<id>` in the URL also works).

| id        | level  | what it trains                                                                                                                                              |
| --------- | ------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `rose0`   | intro  | three well-spaced aircraft: the call / radar contact / level change / transfer flow                                                                         |
| `rose1`   | medium | star of airways through CAP, two set-up conflicts over the hub                                                                                              |
| `luna2`   | medium | grid of four airways, conflicts at three different crossings plus an overtake                                                                               |
| `tera3`   | hard   | arrival funnel: descend early, space everyone ≥5 NM at one exit fix, a departure climbing against the flow                                                  |
| `teraapp` | hard   | **approach control**: vector arrivals onto the runway 24 ILS (feet on QNH below 5000 ft), cleared ILS, tower transfer; departures on a SID; 3 NM separation |

A scenario is one JS file in `scenarios/` (fixes, airways, flights) listed in `scenarios/index.js`.
`node test/scenarios.test.mjs` checks fixes, telephony (against `scenarios/telephony.js`, taken from FAA
JO 7340.2P), and that each scenario plays through when left alone.

### Generated scenarios

**Scenarios… → Generate**: describe what you want to practise and pick a difficulty. `gpt-6.2-sol`
designs the sector and traffic as structured JSON (~40–60 s). Telephony is filled in from the FAA table,
never taken from the model. The result is validated (`validateScenario`) and played through once
with nobody controlling (`playthrough`); problems go back to the model for one repair round. Generated
scenarios live in this browser's localStorage (★ in the picker). Any scenario can be exported as JSON,
and an imported file goes through the same checks (markup in text fields is rejected).
`test/scenarios-e2e.cjs` exercises the whole dialog against the real API.

## Offline engine (no key)

API key dialog → **Speech engine → In the browser**. Everything then runs locally after a one-off download of about
200 MB (cached by the browser):

| step          | offline                                                                                                                 |
| ------------- | ----------------------------------------------------------------------------------------------------------------------- |
| speech → text | Whisper `base.en` (transformers.js, WASM): ~4.4 s for a 10 s transmission                                               |
| understanding | `parse.js`, a lenient rule parser (call sign fuzzy-matched, numbers as words or digits)                                 |
| pilot voice   | Piper `en_GB-vctk-medium` (onnxruntime-web + espeak-ng WASM): ~1.5 s per readback, accent by airline where VCTK has one |

Release-to-readback is about 6 s instead of ~3 s. There are no phraseology notes (only scoring by the simulation) and no
scenario generator. Third-party code (transformers.js, onnxruntime-web, the phonemizer) is loaded from jsDelivr
and runs only in the two workers (`local-asr-worker.js`, `local-tts-worker.js`), which cannot read the API key.
`test/parse.test.mjs` pins the parser on real in-browser Whisper output, mistakes included.

## How it works

- `sim.js`: 1 s fixed-step kinematics (standard-rate turns, climb/descent rates,
  waypoint LNAV), pilot readbacks, separation checks (5 NM / 1000 ft), exit scoring.
  Pure JS, tested by `npm test` (`test/sim.test.mjs`, `test/scenarios.test.mjs`). `test/nlu-live.mjs` checks callsign judging against the real API.
- `speech.js`: OpenAI calls, a Web Audio radio chain (300–3000 Hz band-pass, clipping,
  hiss, squelch tail), push-to-talk recorder.
- `app.js`: radar canvas, strips, radio queue, debrief.

Understanding is deliberately lenient: "Skytravel 24 go down to 150" still gets flown. Each
deviation from ICAO phraseology costs points and appears in the debrief, next to the
correct phrasing.

## Radar

- **Label:** callsign / FL, trend arrow, cleared level, X = exit level / ground speed ÷10, next fix or
  H = assigned heading, S = assigned speed.
- **Extended label** (hover, or tap to pin): type/wake category, squawk, and Mode S downlinked selected
  level (SFL), heading and IAS.
- **⚠ SFL/SHDG/SSPD** in amber: what the pilot selected differs from your clearance (a cleared-level
  adherence check). This is how a wrong readback you missed shows up.
- **STCA** (orange): straight-line prediction of a loss of separation within 2 minutes. Red means it has
  already happened.
- **Phraseology** button (or `?`): a quick reference card in a modal, or on its own via _Open in new tab_
  (`phraseology.html`, printable). Built from ICAO Doc 4444 ch. 12 and Annex 10 Vol II ch. 5, with paragraph
  references; lines marked _practice_ are common usage rather than quoted ICAO phrases.
- **Labels** can be dragged (mouse or finger) to untangle holding stacks; a leader line keeps them attached.
- **Measure:** range/bearing line between two points or aircraft. An end snapped to an aircraft follows it.

- **Areas** (magenta, P/R/D/TRA with vertical limits and optional active time): entering one costs 100;
  APW warns when an aircraft is predicted to enter within 2 minutes.
- **Thunderstorms** (drifting cells): pilots ask to deviate ("approved" / a heading / "unable"); unanswered
  and close, they deviate on their own (−30); flying through costs 50. When clear they ask for a direct.
- **Fix restrictions** (amber under a fix, e.g. ≤260): checked when an aircraft passes within 2 NM (−30).
- **Pilot requests** (REQ in the label): directs and levels; answer within a minute or they ask again,
  two minutes unanswered costs 20.

- **Emergencies**: MAYDAY decompression (emergency descent to FL100, squawk 7700), MAYDAY engine failure
  (drift-down), PAN PAN medical (priority direct), radio failure (7600, no replies). "Roger MAYDAY" within
  30 s earns 20; unacknowledged after a minute costs 20; exit rules are waived for the aircraft concerned.

- **Approach scenarios** (`kind: 'approach'`, airport + runways): arrivals hold at their IAF until vectored,
  "cleared ILS approach runway 24" arms the localizer (captured within 1 NM at ≤70° intercept), the glideslope
  is captured from below, too high at 4 NM means a go-around (−50); landing without a tower transfer −50;
  7 minutes in the hold and they divert (−100). Departures start airborne off the runway climbing to a stop
  altitude. Everyone keeps 250 kt below FL100. Ask the generator for "approach" / "ILS" / "airport" to get one.

Pilots mishear about 15 % of level/heading/speed instructions. They read back the wrong value and fly
it. `?errors=0.5` in the URL sets the rate.

## Scoring

Each flight is worth +100 if it leaves at its exit level over its exit fix and has been
transferred to the right frequency. Deductions:

- −50: no transfer
- −50: wrong exit level
- −30: wrong frequency
- −30: wrong exit point
- −100: each loss of separation
- −10: each "say again"
- −5: each phraseology issue
- −30: each wrong readback not corrected within 60 s

Bonus: +20 for each wrong readback you catch and correct.

## Privacy and costs

- No backend. The game is static files; scores and custom scenarios stay in your browser's localStorage, the key
  in sessionStorage (or localStorage if you ask it to remember).
- Push-to-talk audio and the transcripts go to OpenAI (transcription, understanding, TTS) under your own key and
  OpenAI's terms. A 20-minute session costs a few cents; generating a scenario costs more (a reasoning model, ~1 min).
- The page ships a Content-Security-Policy that only allows its own scripts and connections to `api.openai.com`.
  Imported scenarios are untrusted: they are validated structurally and every text field is escaped when shown.
- Pilot voices are AI-generated (OpenAI TTS); the UI says so.

## Disclaimer

A game for practising radio phraseology, not a certified training device. Sectors, fixes and frequencies are
fictional; airline designators and telephony come from FAA JO 7340.2P and are used only as call signs.
The simplified aircraft model (constant speed, no wind, straight-line STCA) is not realistic enough for real
procedures. Phraseology feedback comes from a language model and can be wrong.

## Credits

Remake of the _aPP – automatic pseudo-pilot_ demonstrator from the IT-BLP project (University of West Bohemia,
2015). The ROSE sector layout follows that demonstrator's radar screen. This code is a new implementation.

Offline voices: Piper voice `en_GB-vctk-medium` (Rhasspy) trained on the CSTR VCTK Corpus, University of Edinburgh,
CC BY 4.0. Speech recognition: OpenAI Whisper `base.en` (MIT) via transformers.js (Apache-2.0). Phonemes: espeak-ng
(GPL-3.0) in `@diffusionstudio/piper-wasm`, loaded at runtime from a CDN, not distributed with this repo.

## License

MIT, see [LICENSE](LICENSE).

## Development

    npm ci          # only dev dependency: Biome (lint + format)
    npm run lint    # biome ci . (what CI runs)
    npm run format  # apply formatting
    npm test        # sim + scenario tests (no API key needed)

`test/nlu-live.mjs`, `test/ptt-e2e.cjs` and `test/scenarios-e2e.cjs` hit the real OpenAI API and are run by hand.
CI (`.github/workflows/ci.yml`) runs lint and tests on every push and PR, and deploys `main` to GitHub Pages.
A new runtime file must be added to the copy step there. Scenario files are excluded from formatting so they stay
one flight per line.
