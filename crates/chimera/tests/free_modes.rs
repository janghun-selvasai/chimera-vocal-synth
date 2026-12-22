use chimera::anatomy::human::{BODY_CHILD, BODY_FEMALE, BODY_MALE};
use chimera::physics::CM_H2O;
use chimera::sources::{glottis::ParametricGlottis, two_mass::TwoMass};
use chimera::voice::human_voice::{HumanVoice, SourcePatch, oversample_for};

#[test]
fn two_histories_hold_different_periods_under_identical_load() {
    for competing in [false, true] {
        let mut g = ParametricGlottis::new(96000.0);
        g.params.f0 = 200.0;
        g.params.drift = 0.0;
        g.params.chink = 0.0;
        g.two_mass = Some(TwoMass::modal(1.0, 1.0, 0.0, competing));
        // No timed register instructions: the second and fourth holds
        // have identical boundary conditions for two full seconds.
        for (p, fast) in [
            (3.9, false),
            (5.44, false),
            (7.2, true),
            (5.44, true),
            (3.9, false),
        ] {
            let mut peaks = 0;
            let mut prev = 0.0;
            for i in 0..192000 {
                g.next(p * CM_H2O);
                let opening = g.two_mass.as_ref().unwrap().openings[0];
                if i >= 96000 && opening > 0.3 && prev <= 0.3 {
                    peaks += 1;
                }
                prev = opening;
            }
            let share = g.two_mass.as_ref().unwrap().edge_share();
            println!("competing {competing} p {p} count {peaks} share {share}");
            if fast && competing {
                assert!((295..325).contains(&peaks) && share > 0.9);
            } else {
                assert!((185..215).contains(&peaks) && share < 0.1);
            }
            assert!((g.f0_now - peaks as f64).abs() < 2.0);
        }
        for _ in 0..96000 {
            g.next(0.0);
        }
        assert!(g.f0_now == 0.0 && g.area < 1e-8);
        g.reset();
        assert_eq!(g.two_mass.as_ref().unwrap().edge_share(), 0.0);
    }
}

#[test]
fn free_modes_hold_on_the_airway_at_device_rates() {
    for (rate, body) in [
        (16000.0, BODY_CHILD),
        (44100.0, BODY_MALE),
        (48000.0, BODY_FEMALE),
        (96000.0, BODY_CHILD),
    ] {
        for (mass, tension, contact, f0) in [(0.6, 1.5, 1.0, 590.0), (1.5, 0.6, -1.0, 110.0)] {
            let render = |n| {
                let mut v = HumanVoice::new(rate, body, oversample_for(rate));
                v.set_source(&SourcePatch {
                    f0: Some(f0),
                    pressure: Some(12.0),
                    ..Default::default()
                });
                v.glottis.two_mass = Some(TwoMass::modal(mass, tension, contact, true));
                v.set_gate(1.0);
                let mut samples = vec![0.0; (0.4 * rate) as usize];
                for part in samples.chunks_mut(n) {
                    v.render(part);
                }
                assert!(samples.iter().all(|x| x.is_finite() && x.abs() < 1.0));
                assert!(samples[samples.len() / 2..].iter().any(|x| x.abs() > 0.001));
                let m = v.glottis.two_mass.as_ref().unwrap();
                assert!(m.hz.is_finite() && m.edge_share() > 0.9);
                samples
            };
            assert!(render(128) == render(479));
        }
    }
}
