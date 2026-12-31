//! Finds the axis of a pedal by watching which one moves while it is pressed.

use async_graphql::SimpleObject;
use evdev::Device;
use std::time::{Duration, Instant};

const BY_ID: &str = "/dev/input/by-id";
const POLL: Duration = Duration::from_millis(15);
const TIMEOUT: Duration = Duration::from_secs(8);
/// Part of its range an axis has to cover to count as a pressed pedal.
const PRESSED: f64 = 0.5;
/// Back within this part of the range of where it started: let go again.
const LET_GO: f64 = 0.1;

#[derive(Debug, Clone, PartialEq, SimpleObject)]
pub struct PedalInput {
    /// The /dev/input/by-id path, which survives replugging.
    pub input: String,
    /// The ABS_ code.
    pub axis: u16,
    /// Axis value with the pedal up. Many pedals count down when pressed.
    pub released: i32,
    /// Axis value with the pedal fully down.
    pub pressed: i32,
}

/// One axis followed over time.
#[derive(Debug)]
struct Track {
    input: usize,
    axis: u16,
    range: f64,
    start: i32,
    extreme: i32,
    last: i32,
}

impl Track {
    fn new(input: usize, axis: u16, min: i32, max: i32, value: i32) -> Self {
        Track {
            input,
            axis,
            range: f64::from(max) - f64::from(min),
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

    fn let_go(&self) -> bool {
        self.moved() >= PRESSED && self.distance(self.last) <= LET_GO
    }
}

fn read(device: &Device, axis: u16) -> Option<(i32, i32, i32)> {
    let state = device.get_abs_state().ok()?;
    let info = state.get(usize::from(axis))?;
    Some((info.minimum, info.maximum, info.value))
}

/// Blocks until a pedal was pressed and let go, or for `TIMEOUT`. Only
/// devices listed by id are watched, which leaves out virtual controllers
/// that merely repeat a pedal.
pub fn detect() -> Result<PedalInput, String> {
    let entries = std::fs::read_dir(BY_ID).map_err(|e| format!("{BY_ID}: {e}"))?;
    let devices: Vec<(String, Device)> = entries
        .flatten()
        .filter(|e| e.file_name().to_string_lossy().ends_with("-event-joystick"))
        .filter_map(|e| Some((e.path().display().to_string(), Device::open(e.path()).ok()?)))
        .collect();
    if devices.is_empty() {
        return Err("No pedals or controllers that can be read are connected.".into());
    }

    let mut tracks = Vec::new();
    for (i, (_, device)) in devices.iter().enumerate() {
        for axis in device
            .supported_absolute_axes()
            .into_iter()
            .flat_map(|a| a.iter())
        {
            if let Some((min, max, value)) = read(device, axis.0) {
                if max > min {
                    tracks.push(Track::new(i, axis.0, min, max, value));
                }
            }
        }
    }

    let started = Instant::now();
    while started.elapsed() < TIMEOUT && !tracks.iter().any(Track::let_go) {
        std::thread::sleep(POLL);
        for (i, (_, device)) in devices.iter().enumerate() {
            let Ok(state) = device.get_abs_state() else {
                continue;
            };
            for t in tracks.iter_mut().filter(|t| t.input == i) {
                t.see(state[usize::from(t.axis)].value);
            }
        }
    }

    pick(&tracks)
        .map(|t| PedalInput {
            input: devices[t.input].0.clone(),
            axis: t.axis,
            released: t.start,
            pressed: t.extreme,
        })
        .ok_or_else(|| "No pedal was pressed. Try again and push it all the way down.".into())
}

/// The pedal that was let go, else the axis that moved the furthest.
fn pick(tracks: &[Track]) -> Option<&Track> {
    tracks.iter().find(|t| t.let_go()).or_else(|| {
        tracks
            .iter()
            .filter(|t| t.moved() >= PRESSED)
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
        assert!(found.let_go());
    }

    #[test]
    fn a_held_pedal_counts_but_a_nudge_does_not() {
        let mut held = Track::new(0, 5, 0, 1023, 0);
        held.see(1000);
        assert!(!held.let_go());
        assert!(pick(&[held]).is_some());
        let mut nudged = Track::new(0, 5, 0, 1023, 0);
        nudged.see(200);
        nudged.see(0);
        assert!(pick(&[nudged]).is_none());
    }
}
