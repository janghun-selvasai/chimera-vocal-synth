//! How the human voice's source settings shape the glottis.
use chimera::voice::human_voice::{HumanVoice, SourcePatch};

#[test]
fn a_pressed_voice_still_closes_abruptly() {
    // a sung or spoken voice closes softly (tension 0.5-0.55), but the "Pressed" control's top end
    // keeps the abrupt closure of a pressed voice, and the closure sharpens with tension throughout
    let mut v = HumanVoice::with_defaults(48000.0);
    let mut sharpness = |tension: f64| {
        v.set_source(&SourcePatch { tension: Some(tension), ..Default::default() });
        v.glottis.params.closure_sharpness
    };
    assert!(sharpness(0.55) < 0.25);
    assert!(sharpness(1.0) > 0.9);
    let mut last = -1.0;
    for i in 0..=20 {
        let t = i as f64 / 20.0;
        let s = sharpness(t);
        assert!(s > last, "closure sharpness falls at tension {t}");
        last = s;
    }
}

#[test]
fn brightness_tilts_the_voice_and_its_default_changes_nothing() {
    // the Bright control: at its default the closure is what tension alone gives; turned up, the
    // folds close more abruptly and the voice carries more high-frequency energy
    let mut v = HumanVoice::with_defaults(48000.0);
    v.set_source(&SourcePatch { tension: Some(0.55), ..Default::default() });
    let default = v.glottis.params.closure_sharpness;
    assert!((default - 0.22).abs() < 1e-12, "{default}");
    let tilt = |b: f64| {
        let mut v = HumanVoice::with_defaults(48000.0);
        v.set_source(&SourcePatch { tension: Some(0.55), brightness: Some(b), ..Default::default() });
        v.set_gate(1.0);
        let mut out = vec![0.0f32; 48000];
        for c in out.chunks_mut(128) {
            v.render(c);
        }
        // mean squared first difference over mean square: rises with the share of high frequencies
        let x = &out[24000..];
        let d: f64 = x.windows(2).map(|w| ((w[1] - w[0]) as f64).powi(2)).sum();
        let e: f64 = x.iter().map(|s| (*s as f64).powi(2)).sum();
        (v.glottis.params.closure_sharpness, 10.0 * (d / e).log10())
    };
    let (dark, mid, bright) = (tilt(0.0), tilt(0.25), tilt(1.0));
    assert_eq!(mid.0, default);
    assert!(dark.0 < mid.0 && mid.0 < bright.0);
    println!("high-frequency share (dB): dark {:.1}, default {:.1}, bright {:.1}", dark.1, mid.1, bright.1);
    // little room to darken (the default closure is already soft), a lot to brighten
    assert!(dark.1 < mid.1 && mid.1 < bright.1 - 3.0, "{dark:?} {mid:?} {bright:?}");
}

// Compare the same note at two relative heights, so cycle resolution and
// pressure are identical. Count the moving part above the posterior gap.
#[test]
fn register_opens_longer_and_returns_more_gently_without_retuning_the_note() {
    use chimera::{physics::CM_H2O, sources::glottis::ParametricGlottis};
    let measure = |modal| {
        let mut g = ParametricGlottis::new(96000.0);
        g.params.f0 = 500.0;
        g.params.drift = 0.0;
        g.params.shimmer = 0.0;
        g.params.jitter = 0.0;
        g.params.chink = 0.0;
        g.enable_register(modal);
        for _ in 0..24000 {
            g.next(7.0 * CM_H2O);
        }
        let mut open = 0;
        let mut slope = 0.0_f64;
        for _ in 0..1920 {
            let before = g.area;
            let area = g.next(7.0 * CM_H2O);
            open += usize::from(area > 1e-6);
            slope = slope.max(before - area);
        }
        assert!((g.f0_now - 500.0).abs() < 1.0);
        (open, slope)
    };
    let (modal, steep) = measure(420.0);
    let (upper, soft) = measure(200.0);
    assert!(upper > modal + 100, "{upper} {modal}");
    assert!(soft < 0.9 * steep, "{soft} {steep}");
}

#[test]
fn register_couples_pressure_to_contact_and_still_stops_without_air() {
    use chimera::{physics::CM_H2O, sources::glottis::ParametricGlottis};
    let mut g = ParametricGlottis::new(96000.0);
    g.params.drift = 0.0;
    g.params.shimmer = 0.0;
    g.enable_register(110.0);
    let mut pulse = |pressure| {
        for _ in 0..24000 {
            g.next(pressure * CM_H2O);
        }
        let (mut lo, mut hi) = (1.0_f64, 0.0_f64);
        for _ in 0..1800 {
            let area = g.next(pressure * CM_H2O);
            lo = lo.min(area);
            hi = hi.max(area);
        }
        (lo, hi - lo, g.f0_now)
    };
    let light = pulse(4.5);
    let firm = pulse(8.0);
    assert!(firm.0 < light.0 && firm.1 > light.1 && firm.2 > light.2);
    assert!(pulse(0.0).1 < 1e-9);
}

#[test]
fn register_is_block_independent_at_device_rates() {
    for rate in [16000.0, 44100.0, 48000.0, 96000.0] {
        let render = |block| {
            let mut v = HumanVoice::new(rate, chimera::anatomy::human::BODY_FEMALE, chimera::voice::human_voice::oversample_for(rate));
            v.set_source(&SourcePatch::f0(587.33));
            v.glottis.enable_register(205.0);
            v.set_gate(1.0);
            let mut out = vec![0.0; (rate * 0.32) as usize];
            for b in out.chunks_mut(block) {
                v.render(b);
            }
            assert!(out.iter().all(|x| x.is_finite() && x.abs() < 1.0));
            assert!(out.iter().any(|x| x.abs() > 0.01));
            out
        };
        assert!(render(128) == render(479));
    }
}

#[test]
fn a_held_vowel_eases_and_the_next_attack_recovers() {
    use chimera::{physics::CM_H2O, sources::glottis::ParametricGlottis};
    let mut g = ParametricGlottis::new(96000.0);
    g.params.f0 = 440.0;
    g.params.drift = 0.0;
    g.params.shimmer = 0.0;
    g.params.jitter = 0.0;
    g.enable_register(205.0);
    let mut peak = |ms, pressure| {
        let mut max = 0.0_f64;
        for i in 0..ms * 96 {
            let area = g.next(pressure * CM_H2O);
            if i >= (ms - 20) * 96 {
                max = max.max(area);
            }
        }
        max
    };
    let attack = peak(250, 7.0);
    let tail = peak(1600, 7.0);
    peak(300, 0.0);
    let again = peak(250, 7.0);
    assert!(tail > 0.6 * attack && tail < 0.9 * attack, "{attack} {tail}");
    assert!((again - attack).abs() < 0.01 * attack);
}
