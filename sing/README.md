# CHIMERA SING

[sing.huny.dev](https://sing.huny.dev) runs independently of the speech lab.
The client loads the same Rust WASM binary as the lab. Each run between rests
uses Korean syllabification, planSong, tuned vowels and the studio singing
source. The same planner handles both dense and sustained passages. Below
200 ms per syllable it smoothly scales articulator speed, contact and
voicing transitions, taking the previous coda and upcoming onset into
account. Short runs get a small pressure contour at word boundaries.
Held syllables do not count as repeated attacks. Adjacent vowels blend
within the phrase. Before a rest the voice tapers into short early reflections
without extending the score. The playhead, F0, pressure and flow use the generated WAV clock.

Sentence dynamics are planned before splitting the score for WASM. Short
rests can share a swell, while longer breaths reset it. Word starts get
a small lift and endings taper. Spacing takes priority. With unspaced
lyrics, particles and endings are only clues, so the planner can misread
a word boundary. It does not infer meaning or rewrite lyrics. Breath
gestures and smooth vocal gain share the same vowel timing. The backing
track is mixed afterwards.

## Build and test

From the repository root, run `bun run wasm` on Linux or WSL. Then with
Node 22.19 or later run:

```sh
npm ci --prefix sing
node --test sing/*.test.js
node sing/build.mjs
```

Serve `sing/dist/assets` as the static root. The local static preview can
synthesize, edit and import MIDI or uncompressed partwise MusicXML without
a server. The production Worker is `sing/dist/index.js`. Bind the D1 database
`chimera-sing` as DB using `schema.sql`, and the static directory as ASSETS
with the rules in `_headers` and Worker-first routing for `/api/*`.
The player loads /voice-worker.js on demand. Keep this URL revalidated and
the render message format compatible with open tabs. The Worker maps the
previous hashed names to this asset. If the script fails to start, the page
can synthesize with its loaded engine until a new playback starts. Score
errors and failures after the first block propagate to the player.

Enable nodejs_compat. Preserve secrets across deployments. To rotate the key
interactively use `cf workers secrets update OPENAI_API_KEY --type secret_text --worker chimera-sing`.
The RP ID and allowed origin are pinned to the production domain.
Anyone can enroll a discoverable passkey. A verified login creates a
24-hour secure session. Registration alone does not allow paid requests.

## Analysis and limits

For supported vector PDFs the browser reads individual Maestro glyphs, beam
paths and text coordinates. This path expects a single treble staff with
common time and a consistent flat or natural key. It checks 48 ticks per bar,
resolves one repeat across pages and applies 8vb to sounding pitches. A
page without verifiable geometry falls back to image analysis. Images and
remaining PDF pages are rasterized to JPEG at up to 2200 px on the long side. The Worker receives that image and optional measured staff positions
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
The editor shows one melodic line. Single pages allow 320 events and 180
seconds. Joined pages allow 960 events and 360 seconds. One lyric syllable
per vocal attack, a hyphen for melisma, a trailing space for a word break.
A pitched note with an empty lyric plays on piano in the accompaniment and
breaks the vocal phrase. Printed-only accompaniment plays those pitches and
their detected lower chord tones without filling rests. Use _ in the bulk editor or clear a note's lyric.
A literal 라 remains a sung syllable. The server checks printed bar lengths, unfolds one repeat with alternate endings, joins same-pitch ties and subdivides short multi-syllable lyrics before synthesis. MusicXML
uses the first part and voice. MIDI takes the first non-drum track, prioritizing
higher simultaneous notes. Playback uses a single tempo. Staff symbols are
simplified, especially for rests and tuplets. No account-based score storage.

## Playback, engraving and video

The editor stores concert MIDI and a signed fifths count. The key menu changes
spelling only. The semitone shift affects audio, including accompaniment.
Bar boundaries are computed in quarter beats. The display splits tied notes at
barlines without adding syllables. It uses Bravura music symbols (OFL 1.1,
license distributed in music-symbols.LICENSE.txt). Only the initial key and meter are read.
Vector PDF imports place chord changes at the nearest printed attack,
including inside measures. Image analysis reads one symbol per measure.
For imports with chord symbols, 악보 음표 + 코드 plays the printed
instrumental notes and sustained chords even under lyrics. 악보 음표만
keeps just the instrumental notes. 끄기 isolates the voice. The separate
piano and band styles use a bar-level chart and can estimate missing harmony. Rhythmic engraving remains approximate
for tuplets, dense passages, and nonstandard durations.

Web Audio renders the backing track on the same timeline as the vocal PCM,
including the 320 ms engine lead-in. The WAV, player and recording all use
the same mix. Use the scissors in the player to mark a start and end, drag the handles or enter minutes and seconds (e.g. `1:05.25` or `65.25`). Preview stops on the same exclusive sample boundary used by both saves. A fresh clip render keeps the preceding musical context and stops the voice worker after the requested end. Extending beyond a cached prefix restarts synthesis. The fallback without a worker can take the full render time. The video exporter draws 1280 × 720 frames at 24 fps on the
PCM timeline. WebCodecs and Mediabunny encode H.264/AAC MP4 or VP9/VP8 and
Opus WebM locally without starting playback. Hiding a tab does not cancel
export. A suspended browser may pause work. Devices without a usable codec
pair fall back to foreground-only MediaRecorder capture in real time.
Neither path requests access to a camera, microphone or screen. Save the
result before reloading the page or creating another video.

Use `node --test sing/*.test.js` to run the offline tests.
