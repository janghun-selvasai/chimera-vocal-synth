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
node --test sing/*.test.js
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
per vocal attack, a hyphen for melisma, a trailing space for a word break.
A pitched note with an empty lyric plays on piano in the accompaniment and
breaks the vocal phrase. Use _ in the bulk editor or clear a note's lyric.
A literal 라 remains a sung syllable. The server checks printed bar lengths, unfolds one repeat with alternate endings, joins same-pitch ties and subdivides short multi-syllable lyrics before synthesis. MusicXML
uses the first part and voice. MIDI takes the first non-drum track, prioritizing
higher simultaneous notes. Playback uses a single tempo. Staff symbols are
simplified, especially for rests and tuplets. No account-based score storage.

## Playback, engraving and video

The editor stores concert MIDI and a signed fifths count. The key menu changes
spelling only. The semitone shift affects audio, including accompaniment.
Bar boundaries are computed in quarter beats. The display splits tied notes at
barlines without adding syllables. It uses Bravura music symbols (OFL 1.1,
license distributed in music-symbols.LICENSE.txt). Only the initial key and
meter and the first supported chord symbol per measure are read. A printed
symbol carries forward until the next change. With no chord chart the arranger
estimates triads from melody and key. Rhythmic engraving remains approximate
for tuplets, dense passages, and nonstandard durations.

Web Audio renders the backing track on the same timeline as the vocal PCM,
including the 320 ms engine lead-in. The WAV, player and recording all use
the same mix. The video exporter draws 1280 × 720 frames at 24 fps on the
PCM timeline. WebCodecs and Mediabunny encode H.264/AAC MP4 or VP9/VP8 and
Opus WebM locally without starting playback. Hiding a tab does not cancel
export. A suspended browser may pause work. Devices without a usable codec
pair fall back to foreground-only MediaRecorder capture in real time.
Neither path requests access to a camera, microphone or screen. Save the
result before reloading the page or creating another video.

## Local recording input

The audio/video dialog uses the browser's media decoder. It accepts a file up to
150 MiB and 20 minutes with a selected excerpt of up to 180 seconds. The original
audio, lyrics and PCM remain in the tab. The separate melody worker receives a
transferable 12 kHz mono buffer. It measures harmonic salience at 10 ms intervals,
follows a single line with a transition cost, estimates tempo and phase, and
quantizes to eighth notes. A second alignment pass uses gaps, repeated attacks,
vowel changes and word boundaries to allocate Korean syllables. A hyphen in
the lyrics can explicitly continue a vowel onto another pitch.

This is a draft transcription. It does not isolate vocals, recognize lyrics,
recreate the singer's timbre, recover the arrangement or follow arbitrary
tempo changes. Backing vocals, drums, prominent instruments and long intros
can shift the detected notes. For best results select a short vocal passage,
enter the sung text including repeats, then check against the local preview.
You can override tempo and meter, re-run the excerpt and edit individual notes.
Use `node --test sing/*.test.js` to run the offline tests.
