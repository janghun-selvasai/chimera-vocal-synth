use chimera::anatomy::human::{BODY_CHILD, BODY_FEMALE, BODY_MALE};
use chimera::physics::CM_H2O;
use chimera::sources::{glottis::ParametricGlottis, two_mass::TwoMass};
use chimera::voice::human_voice::{HumanVoice, SourcePatch, oversample_for};

fn folds(mass: f64, tension: f64, contact: f64) -> ParametricGlottis {
    let mut g = ParametricGlottis::new(96000.0);
    g.params.f0 = 200.0;
    g.params.drift = 0.0;
    g.params.chink = 0.0;
    g.two_mass = Some(TwoMass::new(mass, tension, contact));
    g
}

#[test]
fn constant_pressure_drives_two_lagged_edges_then_silence() {
    let mut g = folds(1.0, 1.0, 0.0);
    for _ in 0..24000 {
        assert_eq!(g.next(0.0), 0.0);
    }
    for _ in 0..48000 {
        g.next(7.2 * CM_H2O);
    }
    let mut last = [0.0; 2];
    let mut events = [vec![], vec![]];
    let mut peak = 0.0_f64;
    for i in 0..4800 {
        peak = peak.max(g.next(7.2 * CM_H2O));
        let now = g.two_mass.as_ref().unwrap().openings;
        for j in 0..2 {
            if last[j] < 0.4 && now[j] >= 0.4 {
                events[j].push(i);
            }
        }
        last = now;
    }
    let lag = events[0]
        .iter()
        .skip(1)
        .take(7)
        .map(|a| events[1].iter().find(|&b| b > a).unwrap() - a)
        .sum::<i32>() as f64
        / 7.0;
    println!(
        "lag {} ms, counts {:?}, peak {peak}, F0 {}",
        lag / 96.0,
        events.each_ref().map(|v| v.len()),
        g.f0_now
    );
    assert!((9..=11).contains(&events[0].len()) && (9..=11).contains(&events[1].len()));
    assert!((10.0..160.0).contains(&lag));
    assert!(peak > 0.05 && (g.f0_now - 200.0).abs() < 1.0);
    for _ in 0..48000 {
        g.next(0.0);
    }
    assert!(g.area < 1e-10 && g.f0_now == 0.0 && g.voicing < 1e-9);
    assert!(g.two_mass.as_ref().unwrap().strength < 1e-9);
}

#[test]
fn tension_mass_and_contact_change_the_motion() {
    let trial = |mass, tension, contact| {
        let mut g = folds(mass, tension, contact);
        for _ in 0..48000 {
            g.next(7.2 * CM_H2O);
        }
        let mut closed = 0;
        for _ in 0..9600 {
            g.next(7.2 * CM_H2O);
            if g.two_mass.as_ref().unwrap().openings.contains(&0.0) {
                closed += 1;
            }
        }
        (g.f0_now, closed)
    };
    let heavy = trial(1.44, 1.0, 0.0);
    let taut = trial(1.0, 1.44, 0.0);
    let light = trial(1.0, 1.0, -1.0);
    let firm = trial(1.0, 1.0, 1.0);
    println!("heavy {heavy:?}, taut {taut:?}, light {light:?}, firm {firm:?}");
    assert!((heavy.0 - 200.0 / 1.2).abs() < 1.0 && (taut.0 - 240.0).abs() < 1.0);
    assert!(firm.1 > light.1 + 500);
}

#[test]
fn extremes_on_the_live_airway_are_finite_and_block_independent() {
    for (rate, body) in [
        (16000.0, BODY_CHILD),
        (44100.0, BODY_MALE),
        (48000.0, BODY_FEMALE),
        (96000.0, BODY_CHILD),
    ] {
        for (mass, tension, contact, f0, pressure) in
            [(0.6, 1.5, 1.0, 587.33, 12.0), (1.5, 0.6, -1.0, 112.0, 7.2)]
        {
            let render = |block| {
                let mut v = HumanVoice::new(rate, body, oversample_for(rate));
                v.set_source(&SourcePatch {
                    f0: Some(f0),
                    pressure: Some(pressure),
                    ..Default::default()
                });
                v.glottis.enable_register(205.0);
                v.glottis.two_mass = Some(TwoMass::new(mass, tension, contact));
                v.set_gate(1.0);
                let mut samples = vec![0.0; (0.35 * rate) as usize];
                for part in samples.chunks_mut(block) {
                    v.render(part);
                }
                assert!(samples.iter().all(|x| x.is_finite() && x.abs() < 1.0));
                assert!(samples[samples.len() / 2..].iter().any(|x| x.abs() > 0.001));
                assert!(
                    v.glottis.f0_now > 40.0 && v.glottis.f0_now < 1200.0,
                    "{}",
                    v.glottis.f0_now
                );
                samples
            };
            assert!(render(128) == render(479));
        }
    }
}
