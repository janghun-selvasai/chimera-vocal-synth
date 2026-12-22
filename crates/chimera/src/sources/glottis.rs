//! Parametric vocal-fold source: generates the glottal *area* waveform, which drives the
//! interactive glottal port of the airway network. Flow is computed by the network
//! (Bernoulli + inertance), so pulse skewing, F1 ripple and devoicing under oral closure
//! emerge from the physics.
//!
//! Voicing is gated physiologically:
//!  - transglottal pressure must exceed the phonation threshold (≈2–3 cmH₂O),
//!  - wide abduction (voiceless consonants, /h/) stops vibration.

use crate::math::{Drift, PI, Rng, TAU, clamp, cos, exp, js_max, js_min, pow, sin, smoothstep};
use crate::physics::CM_H2O;

#[derive(Clone, Copy, Debug)]
pub struct GlottisParams {
    /// fundamental frequency (Hz)
    pub f0: f64,
    /// peak vibratory area (cm²) at full effort
    pub amplitude: f64,
    /// abduction: static opening between the vocal processes (cm²)
    pub abduction: f64,
    /// posterior chink leakage (cm²), always open
    pub chink: f64,
    /// open quotient 0..1
    pub open_quotient: f64,
    /// how much of the cycle folds held apart lose of their closed phase, per cm² of abduction
    pub open_with_abduction: f64,
    /// fraction of the open phase spent opening (0.5 symmetric, larger = faster closing)
    pub skew: f64,
    /// 0 = smooth (raised-cosine) closure, 1 = abrupt slope at closure
    pub closure_sharpness: f64,
    /// vocal effort 0..1 (scales amplitude; pressed voice lowers OQ)
    pub effort: f64,
    /// cycle-to-cycle period perturbation (fraction, e.g. 0.006)
    pub jitter: f64,
    /// cycle-to-cycle amplitude perturbation (fraction, e.g. 0.04)
    pub shimmer: f64,
    /// vibrato depth (cents) and rate (Hz)
    pub vibrato_depth: f64,
    pub vibrato_rate: f64,
    /// slow random pitch drift (cents)
    pub drift: f64,
    /// vocal fry 0..1: low-frequency double-pulsing with short open phase
    pub fry: f64,
    /// diplophonia / period doubling 0..1 (alternating amplitude & period)
    pub diplophonia: f64,
    /// extra glottal closure force 0..1 (glottal stop / ejective: holds the folds shut)
    pub closure: f64,
    /// bifurcation 0..1: a logistic map drives per-cycle period and amplitude. Rising values walk
    /// through period doubling (subharmonics, ~0.3), period four (~0.55) into deterministic chaos (>0.62).
    pub chaos: f64,
}

pub const DEFAULT_GLOTTIS: GlottisParams = GlottisParams {
    f0: 110.0,
    amplitude: 0.16,
    abduction: 0.0,
    chink: 0.006,
    open_quotient: 0.62,
    open_with_abduction: 0.0,
    skew: 0.62,
    closure_sharpness: 0.6,
    effort: 0.7,
    jitter: 0.004,
    shimmer: 0.03,
    vibrato_depth: 0.0,
    vibrato_rate: 6.0,
    drift: 6.0,
    fry: 0.0,
    diplophonia: 0.0,
    closure: 0.0,
    chaos: 0.0,
};

/// A continuous modal-to-upper register blend. The wider open phase in the
/// upper register follows Henrich et al. (2005, PMID 15807029). The transition
/// range and coupling strengths are synthesis choices, not measured thresholds.
#[derive(Clone, Debug)]
struct Register {
    modal_hz: f64,
    upper: f64,
    light: f64,
    sustain: f64,
    oq: f64,
    sharp: f64,
    chink: f64,
    motion: Drift,
    target: f64,
    motion_sm: f64,
}

impl Register {
    /// One shared contact state links pitch, excursion, pulse return and leakage.
    #[inline]
    fn step(&mut self, p: &GlottisParams, coef: f64, drive: f64, voicing: f64) -> f64 {
        // Follow the score pitch over ~22 ms, excluding jitter and vibrato.
        let relative = smoothstep(1.25, 2.45, p.f0 / self.modal_hz);
        // Short cycles have less time to return. Even for a short fold, limit
        // the closing edge as the period approaches 2 ms.
        let short = smoothstep(310.0, 510.0, p.f0);
        let target = (relative + (1.0 - relative) * 0.8 * short) * (1.0 - p.fry);
        self.upper += 0.18 * coef * (relative * (1.0 - p.fry) - self.upper);
        self.light += 0.18 * coef * (target - self.light);
        // Accumulate continuous phonation over ~0.8 s. Let a consonant or
        // breath reset it quickly enough to start a new sustained vowel.
        let rate = if voicing > self.sustain { 0.005 } else { 0.08 };
        self.sustain += rate * coef * (voicing - self.sustain);
        self.motion_sm += coef * (1.0 - 0.7 * self.light) * (self.target - self.motion_sm);
        let variation = js_min(1.0, 0.62 * js_min(1.0, p.shimmer / 0.04) + 3.0 * p.shimmer);
        (self.motion_sm * variation * (1.0 - 0.3 * self.light) + 1.6 * (drive - 0.7)) * (1.0 - p.fry)
    }
}

#[derive(Clone, Debug)]
pub struct ParametricGlottis {
    pub fs: f64,
    pub params: GlottisParams,
    phase: f64,
    cycle_amp: f64,
    cycle_period_scale: f64,
    cycle_index: u64,
    chaos_x: f64,
    vib_phase: f64,
    rng: Rng,
    drift: Drift,
    drift_value: f64,
    drift_counter: i32,
    pitch_factor: f64,
    register: Option<Register>,
    pub two_mass: Option<crate::sources::two_mass::TwoMass>,
    /// smoothed voicing gate 0..1 (telemetry)
    pub voicing: f64,
    voicing_sm: f64,
    /// smoothed transglottal pressure (dyn/cm²)
    dp_sm: f64,
    dp_coef: f64,
    voice_coef: f64,
    /// last area (telemetry)
    pub area: f64,
    /// instantaneous f0 actually used (telemetry)
    pub f0_now: f64,
    /// phonation threshold pressure (dyn/cm²)
    pub threshold: f64,
    // per-sample smoothing of control-rate parameters (steps in the glottal area at high airflow
    // radiate as clicks, because the output is the derivative of flow)
    static_sm: f64,
    closure_sm: f64,
    amp_sm: f64,
    sm_coef: f64,
}

impl ParametricGlottis {
    pub fn new(fs: f64) -> Self {
        ParametricGlottis {
            fs,
            params: DEFAULT_GLOTTIS,
            phase: 0.0,
            cycle_amp: 1.0,
            cycle_period_scale: 1.0,
            cycle_index: 0,
            chaos_x: 0.37,
            vib_phase: 0.0,
            rng: Rng::new(777),
            drift: Drift::new(fs / 32.0, 0.3, 4242),
            drift_value: 0.0,
            drift_counter: 0,
            pitch_factor: 1.0,
            register: None,
            two_mass: None,
            voicing: 0.0,
            voicing_sm: 0.0,
            dp_sm: 0.0,
            dp_coef: 1.0 - exp(-TAU * 30.0 / fs),
            voice_coef: 1.0 - exp(-TAU * 25.0 / fs),
            area: 0.0,
            f0_now: 110.0,
            threshold: 2.5 * CM_H2O,
            static_sm: 0.0,
            closure_sm: 0.0,
            amp_sm: 0.0,
            sm_coef: 1.0 - exp(-1.0 / (0.004 * fs)),
        }
    }

    /// Enable before rendering, with the speaker's habitual pitch, not the score's first note.
    pub fn enable_register(&mut self, modal_hz: f64) {
        if modal_hz.is_finite() && modal_hz > 0.0 {
            self.register = Some(Register {
                modal_hz,
                upper: 0.0,
                light: 0.0,
                sustain: 0.0,
                oq: self.params.open_quotient,
                sharp: self.params.closure_sharpness,
                chink: self.params.chink,
                motion: Drift::new(self.fs / 32.0, 3.5, 8191),
                target: 0.0,
                motion_sm: 0.0,
            });
        }
    }

    /// Reset phase etc.
    pub fn reset(&mut self) {
        if let Some(m) = &mut self.two_mass { m.reset(); }
        self.phase = 0.0;
        self.voicing_sm = 0.0;
        self.dp_sm = 0.0;
    }

    /// Advance one sample. `dp` is the instantaneous transglottal pressure (p_sub − p_supra).
    /// Returns the glottal area (cm²).
    #[inline]
    pub fn next(&mut self, dp: f64) -> f64 {
        let p = self.params;
        self.dp_sm += self.dp_coef * (dp - self.dp_sm);

        // drift and vibrato evaluated at a decimated rate (pitch modulation is slow)
        self.drift_counter -= 1;
        if self.drift_counter <= 0 {
            self.drift_counter = 32;
            self.drift_value = self.drift.step();
            if let Some(r) = &mut self.register {
                r.target = clamp(r.motion.step(), -2.0, 2.0);
            }
            self.vib_phase += ((p.vibrato_rate * 32.0) / self.fs) * (1.0 + 0.04 * self.drift_value);
            if self.vib_phase > 1.0 {
                self.vib_phase -= 1.0;
            }
            let cents = p.vibrato_depth * sin(TAU * self.vib_phase) + p.drift * self.drift_value;
            self.pitch_factor = pow(2.0, cents / 1200.0);
        }
        let mut f0 = p.f0 * self.pitch_factor;
        // fry pulls the rate down toward ~45 Hz
        if p.fry > 0.0 {
            f0 = f0 * (1.0 - p.fry) + js_min(f0, 48.0) * p.fry;
        }
        let mut contact = 0.0;
        if let Some(r) = &mut self.register {
            let drive = smoothstep(self.threshold, self.threshold * 3.6, self.dp_sm);
            contact = r.step(&p, self.sm_coef, drive, self.voicing_sm);
            // Keep the long sung notes centred while allowing a pressure-dependent onset.
            f0 *= 1.0 + (0.008 - 0.005 * r.light) * contact;
        }
        self.f0_now = f0;

        // voicing gate: pressure above threshold, adduction sufficient, not forcibly closed
        let pressure_gate = smoothstep(self.threshold * 0.8, self.threshold * 1.6, self.dp_sm);
        let adduct_gate = 1.0 - smoothstep(0.08, 0.22, self.static_sm - p.chink);
        let target = pressure_gate * adduct_gate * (1.0 - self.closure_sm);
        self.voicing_sm += self.voice_coef * (target - self.voicing_sm);
        self.voicing = self.voicing_sm;

        // phase advance with per-cycle perturbations
        if self.two_mass.is_none() {
            self.phase += (f0 / self.fs) / self.cycle_period_scale;
        }
        if self.phase >= 1.0 {
            self.phase -= 1.0;
            self.cycle_index += 1;
            let alt = if self.cycle_index & 1 == 1 { 1.0 } else { -1.0 };
            let mut chaos_p = 0.0;
            let mut chaos_a = 0.0;
            if p.chaos > 0.0 {
                let r = 2.9 + 1.1 * js_min(1.0, p.chaos);
                self.chaos_x = r * self.chaos_x * (1.0 - self.chaos_x);
                if !(self.chaos_x > 0.0 && self.chaos_x < 1.0) {
                    self.chaos_x = 0.37;
                }
                let dev = self.chaos_x - 0.5;
                chaos_p = 0.45 * p.chaos * dev;
                chaos_a = 1.1 * p.chaos * dev;
            }
            // Some of the perturbation now spans several cycles.
            let white = self.register.as_ref().map_or(1.0, |r| 0.74 - 0.26 * r.light);
            self.cycle_period_scale = 1.0 + p.jitter * white * self.rng.gauss() + p.diplophonia * 0.08 * alt + chaos_p;
            self.cycle_period_scale = clamp(self.cycle_period_scale, 0.55, 1.8);
            self.cycle_amp = js_max(0.12, 1.0 + p.shimmer * white * self.rng.gauss() - p.diplophonia * 0.35 * (if alt > 0.0 { 1.0 } else { 0.0 }) + chaos_a);
        }

        // pulse shape within the cycle
        let mut oq = clamp(p.open_quotient - 0.18 * (p.effort - 0.5), 0.25, 0.98);
        // the chink is left out: it's a gap behind folds that still meet
        oq = js_min(0.98, oq + p.open_with_abduction * js_max(0.0, self.static_sm - p.chink));
        if p.fry > 0.0 {
            oq = oq * (1.0 - p.fry) + 0.28 * p.fry;
        }
        let mut excursion = 1.0;
        let mut gap = 0.0;
        let mut skew = p.skew;
        let mut sharp = p.closure_sharpness;
        if let Some(r) = &mut self.register {
            // Smooth control-rate changes *before* evaluating the pulse. Even a
            // small step during closure radiates a click in the flow derivative.
            r.oq += self.sm_coef * (oq - r.oq);
            r.sharp += self.sm_coef * (sharp - r.sharp);
            r.chink += self.sm_coef * (p.chink - r.chink);
            // Ease contact and excursion on a held vowel. Keep the score pitch.
            let release = smoothstep(0.40, 0.96, r.sustain) * (1.0 - p.fry);
            let contact = contact - 1.05 * release;
            let open = r.oq + r.upper * 0.34 * js_max(0.0, 0.86 - r.oq);
            oq = clamp(open - 0.04 * contact, 0.25, 0.98);
            skew += 0.028 * contact - 0.038 * r.light;
            let edge = clamp(r.sharp + 0.105 * contact, 0.0, 1.0) * (1.0 - 0.45 * r.light);
            sharp = clamp(edge + 0.18 * (1.0 - r.light) * self.voicing_sm, 0.0, 1.0);
            excursion += 0.14 * contact - 0.16 * release;
            // The posterior gap narrows with firmer contact. Leave the static
            // abduction and its voicing threshold alone during stops and /h/.
            let leak = clamp(0.58 - 0.82 * contact + 0.36 * r.light, -0.25, 2.0);
            gap = r.chink * leak * self.voicing_sm;
        }
        let mut pulse = if let Some(m) = &mut self.two_mass {
            let aperture = m.step(self.fs, f0, dp, adduct_gate * (1.0 - self.closure_sm), oq, sharp);
            self.f0_now = m.hz;
            self.voicing = self.voicing_sm * m.strength;
            aperture
        } else {
            shape(self.phase, oq, skew, sharp)
        };
        if p.fry > 0.3 && self.two_mass.is_none() {
            // second, weaker pulse shortly after the first (double pulsing typical of fry)
            let ph2 = self.phase - 0.38;
            if ph2 > 0.0 {
                pulse += 0.55 * smoothstep(0.3, 0.8, p.fry) * shape(ph2, oq * 0.8, p.skew, p.closure_sharpness);
            }
        }
        let effort_scale = 0.45 + 0.75 * p.effort;
        let sc = self.sm_coef;
        self.amp_sm += sc * (p.amplitude * effort_scale - self.amp_sm);
        self.closure_sm += sc * (p.closure - self.closure_sm);
        self.static_sm += sc * (p.abduction + p.chink - self.static_sm);
        let vib = self.amp_sm * self.cycle_amp * self.voicing_sm * pulse * excursion;
        let statics = (self.static_sm + gap) * (1.0 - 0.92 * self.closure_sm);
        let a = js_max(0.0, vib + statics);
        self.area = a;
        a
    }

    pub fn cycle_phase(&self) -> f64 {
        self.two_mass.as_ref().map_or(self.phase, |m| m.phase)
    }

    /// How many of the smoothed values are denormal (for tests: none should be).
    pub fn denormal_states(&self) -> usize {
        let base = [self.dp_sm, self.voicing_sm, self.amp_sm, self.closure_sm, self.static_sm];
        let extra = self.register.iter().flat_map(|r| [r.upper, r.light, r.sustain, r.oq, r.sharp, r.chink, r.motion_sm]);
        base.into_iter().chain(extra).filter(|x| crate::airway::network::is_denormal(*x)).count()
    }

    /// Zero the smoothed values that have decayed to nothing (see `AirwayNetwork::flush_tiny`):
    /// with the breath off or the folds apart each of them heads for zero and would otherwise
    /// stall among the denormals. Called at control rate.
    pub fn flush_tiny(&mut self) {
        use crate::airway::network::tiny;
        if let Some(m) = &mut self.two_mass { m.flush(); }
        tiny(&mut self.dp_sm);
        tiny(&mut self.voicing_sm);
        tiny(&mut self.amp_sm);
        tiny(&mut self.closure_sm);
        tiny(&mut self.static_sm);
        if let Some(r) = &mut self.register {
            tiny(&mut r.upper);
            tiny(&mut r.light);
            tiny(&mut r.sustain);
            tiny(&mut r.oq);
            tiny(&mut r.sharp);
            tiny(&mut r.chink);
            tiny(&mut r.motion_sm);
        }
    }
}

/// Normalised area pulse (0..1) at cycle phase ph.
#[inline]
fn shape(ph: f64, oq: f64, skew: f64, sharp: f64) -> f64 {
    if ph >= oq {
        return 0.0;
    }
    let t = ph / oq;
    let s = clamp(skew, 0.3, 0.9);
    if t < s {
        return 0.5 - 0.5 * cos((PI * t) / s);
    }
    let u = (t - s) / (1.0 - s);
    let soft = 0.5 + 0.5 * cos(PI * u);
    let hard = cos(0.5 * PI * u);
    soft + (hard - soft) * sharp
}
