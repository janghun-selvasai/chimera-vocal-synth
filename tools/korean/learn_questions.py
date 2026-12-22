"""Fit a small relative question contour locally. See docs/korean-speech/performance.md."""
import argparse
import json
from pathlib import Path
import numpy as np
from scipy.io import wavfile
from reference_fit import Analysis, alignment, split_recording, PRESETS


def relative_pitch(audio, spans):
    # Suppress octave errors above the range of this calibration prompt.
    values = []
    for start, end in spans:
        mask = ((audio.t >= start) & (audio.t <= end)
                & (audio.hz > 0) & (audio.hz < 400))
        if mask.sum() < 2:
            raise ValueError("no periodic vowel")
        values.append(np.median(audio.hz[mask]))
    st = 12 * np.log2(values)
    return st - st.mean()


def measure(folder, voice, reference, target=None):
    rate, y = wavfile.read(folder / (voice + ".wav"))
    take = Analysis(y / 32768., rate)
    spans = json.loads((folder / (voice + ".json")).read_text())
    a, b, spectrum = alignment(take, reference)
    if target is None:
        target = relative_pitch(reference, np.interp(spans, a, b))
    delta = target - relative_pitch(take, spans)
    duration = take.end - take.start
    ratio = (reference.end - reference.start) / duration
    return delta, ratio, target, [np.mean(abs(delta)), abs(1-ratio)*duration*1000, spectrum]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("folder", type=Path)
    parser.add_argument("recordings", nargs=3, type=Path, help="three seven-prompt files in preset order")
    parser.add_argument("--score", action="store_true")
    args = parser.parse_args()
    folder = args.folder
    refs = [Analysis(*split_recording(p)[-1][:2]) for p in args.recordings]
    base = [measure(folder / "base", v, r) for v, r in zip(PRESETS, refs)]
    shift = np.median([x[0] for x in base], axis=0)
    ratio = np.median([x[1] for x in base])
    grid = {}
    for i, strength in enumerate([.45, .7, .9, 1]):
        for j, speed in enumerate([.65, 1]):
            grid[f"q{i}{j}"] = dict(offsets=np.round(shift*strength, 2).tolist(),
                                     duration=round(1-speed*(1-ratio), 3), articulation=True)
    path = folder / "candidates.json"
    if not args.score:
        path.write_text(json.dumps(grid, indent=2))
        return
    if grid != json.loads(path.read_text()):
        raise ValueError("Calibration inputs changed. Render candidates again.")
    initial = np.array([x[3] for x in base])
    ranked = []
    for name, fit in grid.items():
        try:
            observed = np.array([measure(folder/name, v, r, x[2])[3]
                                 for v, r, x in zip(PRESETS, refs, base)])
        except ValueError:
            print(name, "missing vowel")
            continue
        # Keep spectral drift small and penalise worse errors on any one voice.
        means = observed.mean(axis=0)
        penalty = np.maximum(0, observed-initial).max(axis=0)
        cost = (means+penalty) @ [1., .003, .20]
        print(name, np.round(means, 3), round(cost, 3))
        if means[0] < initial[:, 0].mean() and means[1] < initial[:, 1].mean() and penalty[2] < 1:
            ranked.append((cost, name, fit, observed.tolist()))
    print("base", initial.mean(axis=0))
    if not ranked:
        raise ValueError("No candidate passed")
    _, name, fit, scores = min(ranked)
    print(name, fit, scores)
    (folder / "best.json").write_text(json.dumps(fit, indent=2))


if __name__ == "__main__":
    main()
