//! Finds a control by watching which one moves: press a pedal, pull a paddle,
//! turn the wheel.

use async_graphql::{Enum, SimpleObject};
use evdev::Device;
use std::collections::HashSet;
use std::time::{Duration, Instant};

const BY_ID: &str = "/dev/input/by-id";
const POLL: Duration = Duration::from_millis(15);
const TIMEOUT: Duration = Duration::from_secs(8);
/// Part of its range a pedal has to cover to count as pressed.
const PRESSED: f64 = 0.5;
/// Back within this part of the range of where it started: let go again.
const LET_GO: f64 = 0.1;
/// An axis that starts in the middle (a wheel, a stick) has to leave it by
/// this part of its range: 90 degrees on a 900 degree wheel.
const TURNED: f64 = 0.1;
/// After a button is let go, time for an axis of the same control to finish.
const SETTLE: Duration = Duration::from_millis(200);
/// Below this are keyboard keys and mouse buttons.
const FIRST_JOYSTICK_BUTTON: u16 = 0x120;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Enum)]
pub enum InputKind {
    Axis,
    Button,
}

#[derive(Debug, Clone, PartialEq, SimpleObject)]
pub struct DetectedInput {
    /// The /dev/input/by-id path, which survives replugging.
    pub path: String,
    /// "vvvv:pppp", lowercase hex.
    pub device: String,
    pub device_name: String,
    pub kind: InputKind,
    /// The ABS_ or BTN_ code.
    pub code: u16,
    /// Axis value with the pedal up. Many pedals count down when pressed.
    /// None for a button and for an axis that rests in the middle.
    pub released: Option<i32>,
    /// Axis value with the pedal fully down.
    pub pressed: Option<i32>,
}

/// One axis followed over time.
#[derive(Debug)]
struct Track {
    input: usize,
    axis: u16,
    range: f64,
    centred: bool,
    start: i32,
    extreme: i32,
    last: i32,
}

impl Track {
    fn new(input: usize, axis: u16, min: i32, max: i32, value: i32) -> Self {
        let range = f64::from(max) - f64::from(min);
        let at = (f64::from(value) - f64::from(min)) / range;
        Track {
            input,
            axis,
            range,
            centred: (0.25..=0.75).contains(&at),
            start: value,
            extreme: value,
            last: value,
        }
    }

    fn distance(&self, value: i32) -> f64 {
        (f64::from(value) - f64::from(self.start)).abs() / self.range
    }

    fn see(&mut self, value: i32) {
        if self.distance(value) > self.distance(self.extreme) {
            self.extreme = value;
        }
        self.last = value;
    }

    fn moved(&self) -> f64 {
        self.distance(self.extreme)
    }

    fn used(&self) -> bool {
        self.moved() >= if self.centred { TURNED } else { PRESSED }
    }

    /// Nothing more to learn: a pedal was let go, a wheel was turned.
    fn done(&self) -> bool {
        self.used() && (self.centred || self.distance(self.last) <= LET_GO)
    }
}

struct Source {
    path: String,
    device: Device,
}

fn sources() -> Result<Vec<Source>, String> {
    let entries = std::fs::read_dir(BY_ID).map_err(|e| format!("{BY_ID}: {e}"))?;
    let found: Vec<Source> = entries
        .flatten()
        .filter(|e| e.file_name().to_string_lossy().ends_with("-event-joystick"))
        .filter_map(|e| {
            Some(Source {
                path: e.path().display().to_string(),
                device: Device::open(e.path()).ok()?,
            })
        })
        .collect();
    if found.is_empty() {
        return Err("No pedals or controllers that can be read are connected.".into());
    }
    Ok(found)
}

fn held(device: &Device) -> Vec<u16> {
    device
        .get_key_state()
        .map(|keys| {
            keys.iter()
                .map(|k| k.code())
                .filter(|c| *c >= FIRST_JOYSTICK_BUTTON)
                .collect()
        })
        .unwrap_or_default()
}

/// Blocks until a control was used, or for `TIMEOUT`. Only devices listed by
/// id are watched, which leaves out virtual controllers that merely repeat a
/// real one. Without `buttons` only pedals count: a wheel that turns or a
/// button that is pressed meanwhile is ignored.
pub fn detect(buttons: bool) -> Result<DetectedInput, String> {
    let sources = sources()?;
    let mut tracks = Vec::new();
    for (i, s) in sources.iter().enumerate() {
        let Ok(state) = s.device.get_abs_state() else {
            continue;
        };
        for axis in s
            .device
            .supported_absolute_axes()
            .into_iter()
            .flat_map(|axes| axes.iter())
        {
            let info = state[usize::from(axis.0)];
            if info.maximum > info.minimum {
                let t = Track::new(i, axis.0, info.minimum, info.maximum, info.value);
                if buttons || !t.centred {
                    tracks.push(t);
                }
            }
        }
    }
    // A switch that is simply on is not a press.
    let already: HashSet<(usize, u16)> = sources
        .iter()
        .enumerate()
        .flat_map(|(i, s)| held(&s.device).into_iter().map(move |c| (i, c)))
        .collect();

    let mut button: Option<(usize, u16)> = None;
    let mut let_go: Option<Instant> = None;
    let started = Instant::now();
    while started.elapsed() < TIMEOUT
        && !tracks.iter().any(Track::done)
        && let_go.is_none_or(|at| at.elapsed() < SETTLE)
    {
        std::thread::sleep(POLL);
        for (i, s) in sources.iter().enumerate() {
            if let Ok(state) = s.device.get_abs_state() {
                for t in tracks.iter_mut().filter(|t| t.input == i) {
                    t.see(state[usize::from(t.axis)].value);
                }
            }
        }
        if buttons {
            let down: Vec<(usize, u16)> = sources
                .iter()
                .enumerate()
                .flat_map(|(i, s)| held(&s.device).into_iter().map(move |c| (i, c)))
                .filter(|b| !already.contains(b))
                .collect();
            match button {
                None => button = down.first().copied(),
                Some(b) if !down.contains(&b) => {
                    let_go.get_or_insert_with(Instant::now);
                }
                Some(_) => {}
            }
        }
    }

    // A paddle or handbrake that is both: its axis says more.
    let (input, kind, code, ends) =
        match (pick(&tracks), button) {
            (Some(t), _) => (
                t.input,
                InputKind::Axis,
                t.axis,
                (!t.centred).then_some((t.start, t.extreme)),
            ),
            (None, Some((input, code))) => (input, InputKind::Button, code, None),
            (None, None) if buttons => return Err(
                "Nothing was used. Try again: press a button, or push a pedal all the way down."
                    .into(),
            ),
            (None, None) => {
                return Err("No pedal was pressed. Try again and push it all the way down.".into())
            }
        };
    let Source { path, device } = &sources[input];
    let id = device.input_id();
    Ok(DetectedInput {
        path: path.clone(),
        device: format!("{:04x}:{:04x}", id.vendor(), id.product()),
        device_name: device.name().unwrap_or("Unknown device").to_string(),
        kind,
        code,
        released: ends.map(|e| e.0),
        pressed: ends.map(|e| e.1),
    })
}

/// The control that finished, pedals first, else the one that moved furthest.
fn pick(tracks: &[Track]) -> Option<&Track> {
    let finished = |centred: bool| tracks.iter().find(|t| t.centred == centred && t.done());
    finished(false).or_else(|| finished(true)).or_else(|| {
        tracks
            .iter()
            .filter(|t| t.used())
            .max_by(|a, b| a.moved().total_cmp(&b.moved()))
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_a_pedal_that_counts_down() {
        let mut wheel = Track::new(0, 0, -32768, 32767, 0);
        let mut clutch = Track::new(1, 5, 0, 1023, 1000);
        for v in [900, 400, 12, 15, 500, 995] {
            clutch.see(v);
            wheel.see(v);
        }
        let tracks = [wheel, clutch];
        let found = pick(&tracks).expect("the clutch moved");
        assert_eq!((found.axis, found.start, found.extreme), (5, 1000, 12));
        assert!(found.done() && !found.centred);
    }

    #[test]
    fn a_held_pedal_counts_but_a_nudge_does_not() {
        let mut held = Track::new(0, 5, 0, 1023, 0);
        held.see(1000);
        assert!(!held.done());
        assert!(pick(&[held]).is_some());
        let mut nudged = Track::new(0, 5, 0, 1023, 0);
        nudged.see(200);
        nudged.see(0);
        assert!(pick(&[nudged]).is_none());
    }

    #[test]
    fn a_wheel_needs_a_quarter_turn_not_its_whole_range() {
        let mut wheel = Track::new(0, 0, -32768, 32767, 150);
        wheel.see(3000);
        assert!(pick(std::slice::from_ref(&wheel)).is_none());
        wheel.see(-8000);
        assert!(wheel.done() && wheel.centred);
    }
}
