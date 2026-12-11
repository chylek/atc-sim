# Pseudo-pilot: ATC radar trainer

A browser game for practising radar-controller phraseology. You work the ROSE sector:
traffic calls in, you hold SPACE (push-to-talk) and give instructions, simulated pilots
read back and fly them. Pilot voices come through a VHF radio effect. At the end you get a
score and a debrief listing what was wrong.

A remake of the *aPP – automatic pseudo-pilot* from the IT-BLP research project
(University of West Bohemia, ~2015).

## Run

Static files only, no backend. Mic access needs `localhost` or HTTPS:

    python3 -m http.server 8000   # then open http://localhost:8000

Click **API key** and paste an OpenAI key (bring your own key). The key is stored in
localStorage and sent only to `api.openai.com`, straight from the browser.

| step | model |
|---|---|
| speech → text | `gpt-transcribe`, prompt-biased with callsigns and fixes |
| understanding (drives the pilot) | `gpt-5.4-mini`, reasoning off, ~0.8 s, structured output |
| phraseology grading for the debrief | `gpt-6.2-sol`, runs in parallel, ~2–3 s |
| pilot voice | `gpt-4o-mini-tts`, accent per airline |

No mic? Type transmissions into the text box instead.

## How it works

- `sim.js`: 1 s fixed-step kinematics (standard-rate turns, climb/descent rates,
  waypoint LNAV), pilot readbacks, separation checks (5 NM / 1000 ft), exit scoring.
  Pure JS, tested by `node test/sim.test.mjs`. `test/nlu-live.mjs` checks callsign judging against the real API.
- `speech.js`: OpenAI calls, a Web Audio radio chain (300–3000 Hz band-pass, clipping,
  hiss, squelch tail), push-to-talk recorder.
- `app.js`: radar canvas, strips, radio queue, debrief.
- `scenarios/rose1.js`: fixes and flights. Copy it to make new exercises.

Understanding is deliberately lenient: "Skytravel 24 go down to 150" still gets flown. Each
deviation from ICAO phraseology costs points and appears in the debrief, next to the
correct phrasing.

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
