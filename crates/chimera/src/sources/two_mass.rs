//! Symmetric two-mass experiment. Normalised time is the lower spring's
//! natural angular frequency times seconds. One half-fold mirrors the other.
//! The air load uses a reduced mucosal-wave approximation (pressure-dependent
//! negative damping), not a second Bernoulli solver in series with the network.
use crate::math::{TAU, clamp, js_max, js_min, smoothstep, sqrt};
use crate::physics::CM_H2O;

#[derive(Clone, Debug)]
pub struct TwoMass {
    lower: f64,
    upper: f64,
    v1: f64,
    v2: f64,
    load: f64,
    elapsed: f64,
    requested_cycles: f64,
    correction: f64,
    previous: bool,
    ratio: f64,
    contact: f64,
    pub openings: [f64; 2],
    pub hz: f64,
    pub strength: f64,
    pub phase: f64,
}

impl TwoMass {
    /// Relative tissue mass and spring tension, plus a medial compression offset.
    pub fn new(mass: f64, tension: f64, contact: f64) -> Self {
        Self {
            lower: 0.0,
            upper: 0.0,
            v1: 0.0,
            v2: 0.0,
            load: 0.0,
            elapsed: 0.0,
            requested_cycles: 0.0,
            correction: 1.0,
            previous: false,
            ratio: sqrt(clamp(tension, 0.5, 2.0) / clamp(mass, 0.5, 2.0)),
            contact: clamp(contact, -1.0, 1.0),
            openings: [0.0; 2],
            hz: 0.0,
            strength: 0.0,
            phase: 0.0,
        }
    }

    pub(super) fn reset(&mut self) {
        *self = Self {
            ratio: self.ratio,
            ..Self::new(1.0, 1.0, self.contact)
        };
    }

    #[inline]
    pub(super) fn step(
        &mut self,
        fs: f64,
        f0: f64,
        dp: f64,
        adduction: f64,
        oq: f64,
        sharp: f64,
    ) -> f64 {
        let goal = clamp(f0 * self.ratio, 45.0, 1100.0);
        // Bound the integration increment also for standalone low-rate probes.
        let h = js_min(0.15, TAU * goal * self.correction / fs);
        // The port's own upstream-minus-downstream pressure includes acoustic
        // feedback. Tissue averages the fastest pressure spikes.
        self.load += 1800.0 / (fs + 1800.0) * (clamp(dp / CM_H2O, -4.0, 18.0) - self.load);
        let p = clamp(self.load / 7.2, 0.0, 1.6) * adduction;
        let (x, y) = (self.lower, self.upper);
        let (v, w) = (self.v1, self.v2);
        let rest = clamp(0.32 + 1.4 * (oq - 0.6) - 0.26 * self.contact, 0.05, 0.86);
        let coupling = 0.30 * (y - x);
        // The bias starts the motion. Air does work on the moving lower
        // edge, saturating as excursion grows. With no pressure both lose energy.
        let energy = x * x + v * v;
        let onset = 0.58 * (1.0 - smoothstep(0.0, 0.38, energy)) * smoothstep(0.35, 0.9, p);
        let air = p * (0.14 + (0.94 + onset) * v + 0.12 * (x - y));
        let a = air - x + coupling - (0.21 + 0.61 * energy) * v + impact(x + rest, v);
        let b = (0.035 * p - 0.47 * y - coupling - 0.17 * w + impact(y + rest, w)) / 0.52;
        // Semi-implicit Euler, at the internal airway sample rate.
        self.v1 += h * a;
        self.v2 += h * b;
        self.lower += h * self.v1;
        self.upper += h * self.v2;
        self.strength += 170.0 / fs * (smoothstep(0.006, 0.32, energy) - self.strength);

        // Measure upward crossings; correct the spring time scale slowly.
        // No phase accumulator drives the tissue. The integral accounts for
        // portamento during the measured period, including vibrato.
        self.elapsed += 1.0 / fs;
        self.requested_cycles += goal / fs;
        if x <= 0.0 && self.lower > 0.0 && self.v1 > 0.06 {
            let tail = self.lower / (self.lower - x) / fs;
            let period = self.elapsed - tail;
            let cycles = self.requested_cycles - tail * goal;
            if self.previous && (0.70..1.35).contains(&cycles) {
                self.hz = 1.0 / period;
                self.correction =
                    clamp(self.correction * (1.0 + 0.22 * (cycles - 1.0)), 0.76, 1.22);
            }
            self.elapsed = tail;
            self.requested_cycles = tail * goal;
            self.previous = true;
        }
        if self.requested_cycles > 1.65 {
            self.previous = false;
            self.hz = 0.0;
            self.elapsed = 0.0;
            self.requested_cycles = 0.0;
        }
        self.phase = js_min(0.9999, self.elapsed * self.hz);
        let lo = self.lower + rest;
        let hi = self.upper + rest;
        self.openings = [js_max(0.0, lo), js_max(0.0, hi)];
        // Narrowest cross-section with a short rounded transition between lips.
        let d = lo - hi;
        let throat = 0.5 * (lo + hi - sqrt(d * d + 0.0049));
        // Round the contact over more of a short cycle to avoid an
        // unrealistically fast return at the top of the range.
        let edge = (0.14 + 0.27 * smoothstep(114.0, 266.0, goal)) * (1.0 - 0.82 * sharp);
        let z = js_max(0.0, throat);
        if z < edge {
            z * z / (2.0 * edge)
        } else {
            z - 0.5 * edge
        }
    }

    pub(super) fn flush(&mut self) {
        use crate::airway::network::tiny;
        for x in [
            &mut self.lower,
            &mut self.upper,
            &mut self.v1,
            &mut self.v2,
            &mut self.load,
            &mut self.strength,
        ] {
            tiny(x);
        }
    }
}

// Compression spring and loss on approach only. No tensile force on separation.
#[inline]
fn impact(gap: f64, velocity: f64) -> f64 {
    let depth = js_max(0.0, -gap);
    depth * (1.1 + 0.9 * js_max(0.0, -velocity))
}
