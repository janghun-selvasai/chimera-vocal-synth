# CHIMERA SING

[sing.huny.dev](https://sing.huny.dev) runs independently of the speech lab.
The client loads the same Rust WASM binary as the lab. Each run between rests
uses Korean syllabification, planSong, tuned vowels and the studio singing
source. The playhead, F0, pressure and flow use the generated WAV clock.

## Build and test

From the repository root, run `bun run wasm` on Linux or WSL. Then with
Node 22.19 or later run:

```sh
npm ci --prefix sing
node --test sing/score.test.js
node sing/build.mjs
```

Serve `sing/dist/assets` as the static root. The local static preview can
synthesize, edit and import MIDI or uncompressed partwise MusicXML without
a server. The production Worker is `sing/dist/index.js`. Bind the D1 database
`chimera-sing` as DB using `schema.sql`, and the static directory as ASSETS
with the rules in `_headers` and Worker-first routing for `/api/*`.
Enable nodejs_compat. Preserve secrets across deployments. To rotate the key
interactively use `cf workers secrets update OPENAI_API_KEY --type secret_text --worker chimera-sing`.
The RP ID and allowed origin are pinned to the production domain.
Anyone can enroll a discoverable passkey. A verified login creates a
24-hour secure session. Registration alone does not allow paid requests.

## Analysis and limits

The browser rasterizes one PDF page or image to JPEG, up to 2200 px on the
long side. The Worker receives that image and optional measured staff positions
only after explicit submission. The Responses request uses store=false.
D1 holds passkey public credentials, challenges, hashed sessions and a usage
ledger. It does not hold sheet music, audio or lyrics.

A single conditional INSERT reserves 1,000,000 microdollars per analysis across
all accounts for the KST month. One JPEG with bounded optical hints and a fixed
prompt has an input allowance of 40k tokens plus 16k output tokens at
standard GPT-6.3 Astra pricing. We use original image detail and medium reasoning. Successful responses
including incomplete generations settle at $8/M input and $40/M output,
rounding up and ignoring cache discounts. Ambiguous failures keep the hold.
See [model pricing](https://developers.openai.com/api/docs/models/gpt-6.3-astra).
This local $20 guard excludes other services, taxes and any other uses of the key.
Review the rates, model snapshot, hold and tests together before changing models.

Image transcription is approximate. Check lyrics, rhythm and pitch before saving.
The editor is monophonic, up to 320 events and 180 seconds. One lyric syllable
per attack, a hyphen for melisma, a trailing space for a word break. The server checks printed bar lengths, unfolds one repeat with alternate endings, joins same-pitch ties and subdivides short multi-syllable lyrics before synthesis. MusicXML
uses the first part and voice. MIDI takes the first non-drum track, prioritizing
higher simultaneous notes. Playback uses a single tempo. Staff symbols are
simplified, especially for rests and tuplets. No account-based score storage.
