//! Runs a game's controls and force feedback from what the Game Controls page
//! stores.
//!
//! Two small Python programs do the work (`game-controls/`, embedded here and
//! unpacked next to the app's data): `wheelpad.py` presents the rig as one
//! virtual Xbox controller, `ffb.py` drives the wheelbase from telemetry. They
//! are programs of their own, not tasks of this backend, because they have to
//! outlive it: a restart of the app must not take someone's steering away in
//! the middle of a race.
//!
//! So nothing here holds on to them. This side writes a settings file, which
//! they apply within a second, and `"enabled": false` in it ends them. They
//! write a status file every second, which is how this side knows they run,
//! and a file lock keeps a second copy from starting. Files also work from
//! inside a Flatpak, where the programs run on the host.

use crate::typiql_types::{GameControlBinding, GameControlProfile, GameForceFeedback};
use async_graphql::SimpleObject;
use serde_json::{json, Map, Value};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use typiql::{TypiQLAdapter, TypiQLType};

const TICK: Duration = Duration::from_secs(1);
/// A program that writes every second and hasn't for this long is gone.
const STATUS_TTL_S: f64 = 4.0;
/// Between two attempts to start the same program.
const RETRY: Duration = Duration::from_secs(8);

const GALACTIC_RACER: &str = "galactic-racer";
const VEHICLES: [&str; 4] = ["car", "bike", "skimmer", "pod"];

const FILES: [(&str, &str); 6] = [
    ("wheelpad.py", include_str!("../game-controls/wheelpad.py")),
    ("ffb.py", include_str!("../game-controls/ffb.py")),
    ("service.py", include_str!("../game-controls/service.py")),
    (
        "telemetry/watch.py",
        include_str!("../game-controls/telemetry/watch.py"),
    ),
    (
        "telemetry/LICENSE.upstream",
        include_str!("../game-controls/telemetry/LICENSE.upstream"),
    ),
    (
        "telemetry/GalacticRacerShm/Scripts/main.lua",
        include_str!("../game-controls/telemetry/GalacticRacerShm/Scripts/main.lua"),
    ),
];

#[derive(Clone, Copy)]
enum Program {
    Pad,
    Forces,
}

impl Program {
    fn script(self) -> &'static str {
        match self {
            Program::Pad => "wheelpad.py",
            Program::Forces => "ffb.py",
        }
    }

    fn settings(self) -> &'static str {
        match self {
            Program::Pad => "controls.json",
            Program::Forces => "forces.json",
        }
    }
}

static DIR: OnceLock<PathBuf> = OnceLock::new();
/// Why the settings can't be used, per program: found here, shown on the page.
static PROBLEMS: Mutex<[Option<String>; 2]> = Mutex::new([None, None]);

// ── Settings files ──────────────────────────────────────────────────────────

fn share(percent: f64) -> f64 {
    (percent * 1e4).round() / 1e6
}

/// wheelpad.py's settings: every binding that has a device.
fn controls_settings(bindings: &[GameControlBinding]) -> Value {
    let map: Vec<Value> = bindings
        .iter()
        .filter(|b| !b.device.is_empty())
        .map(|b| {
            let mut m = Map::new();
            m.insert("name".into(), json!(b.name));
            m.insert("dev".into(), json!(b.device));
            m.insert("to".into(), json!(b.output));
            if b.kind != "axis" {
                m.insert("button".into(), json!(b.code));
                return Value::Object(m);
            }
            m.insert("axis".into(), json!(b.code));
            let ends = b.released.zip(b.pressed).filter(|(r, p)| r != p);
            if let Some((released, pressed)) = ends {
                m.insert("rest".into(), json!(released));
                m.insert("full".into(), json!(pressed));
            } else {
                m.insert(
                    "range".into(),
                    json!(share(b.travel.unwrap_or(100.0)).clamp(0.01, 1.0)),
                );
                for (key, value) in [
                    ("deadzone", b.deadzone),
                    ("skip_game_deadzone", b.game_deadzone),
                ] {
                    m.insert(
                        key.into(),
                        json!(share(value.unwrap_or(0.0)).clamp(0.0, 0.9)),
                    );
                }
                m.insert("invert".into(), json!(b.invert.unwrap_or(false)));
            }
            m.insert(
                "threshold".into(),
                json!(share(b.press_point.unwrap_or(50.0)).clamp(0.01, 0.99)),
            );
            Value::Object(m)
        })
        .collect();
    json!({ "enabled": true, "map": map })
}

/// ffb.py's settings. The wheel and how far it turns for full lock come from
/// the binding that steers, so the forces always match the steering.
fn forces_settings(
    profile: &GameControlProfile,
    bindings: &[GameControlBinding],
    feel: &[GameForceFeedback],
) -> Result<Value, String> {
    let steering = bindings
        .iter()
        .find(|b| {
            b.output == "lx" && b.kind == "axis" && b.released.is_none() && !b.device.is_empty()
        })
        .ok_or("Force feedback needs a wheel bound to \"Left stick: left/right\".")?;
    let mut vehicles = Map::new();
    for name in VEHICLES {
        let f = feel
            .iter()
            .find(|f| f.vehicle == name)
            .ok_or_else(|| format!("There are no force feedback settings for \"{name}\"."))?;
        vehicles.insert(
            name.into(),
            json!({
                "aligning_peak_slip_deg": f.aligning_peak_slip_deg,
                "load_reference": f.load_reference,
                "impact_reference": f.impact_reference,
                "impact_decay_ms": f.impact_decay_ms,
                "lean_reference": f.lean_reference,
                "air_centering": share(f.air_centering),
                "drift_lightening": share(f.drift_lightening),
                "wreck_centering": share(f.wreck_centering),
                "gains": {
                    "centering": share(f.centering),
                    "aligning": share(f.aligning),
                    "load": share(f.load),
                    "damping": share(f.damping),
                    "lean": share(f.lean),
                    "road": share(f.road),
                    "engine": share(f.engine),
                    "boost": share(f.boost),
                    "scrape": share(f.scrape),
                    "impacts": share(f.impacts),
                    "landing": share(f.landing),
                },
            }),
        );
    }
    Ok(json!({
        "enabled": true,
        "device": steering.device,
        "axis": steering.code,
        "rotation_deg": profile.rotation_deg.unwrap_or(900.0),
        "range": share(steering.travel.unwrap_or(100.0)).clamp(0.01, 1.0),
        "base_nm": profile.base_nm.unwrap_or(12.0),
        "max_nm": profile.max_nm.unwrap_or(3.3),
        "master": 1.0,
        "sign": profile.motor_sign.unwrap_or(0),
        "vehicles": vehicles,
    }))
}

/// Renamed into place: the programs must never read half a file.
fn write_if_changed(path: &Path, text: &str) -> std::io::Result<()> {
    if std::fs::read_to_string(path).is_ok_and(|old| old == text) {
        return Ok(());
    }
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let tmp = path.with_extension("new");
    std::fs::write(&tmp, text)?;
    std::fs::rename(&tmp, path)
}

/// Applies the wanted settings of one program; `None` switches it off.
fn apply(program: Program, wanted: Option<&Value>, dir: &Path) -> std::io::Result<()> {
    let path = dir.join(program.settings());
    match wanted {
        Some(settings) => write_if_changed(&path, &format!("{settings:#}\n")),
        // Never been on: there is nothing to switch off.
        None if !path.exists() => Ok(()),
        None => write_if_changed(&path, "{\"enabled\": false, \"map\": []}\n"),
    }
}

// ── Status ──────────────────────────────────────────────────────────────────

#[derive(SimpleObject, Clone, Debug, Default, PartialEq)]
pub struct GameControlsProgram {
    pub running: bool,
    /// Devices in use.
    pub devices: Vec<String>,
    /// "vvvv:pppp" of devices the settings name that are not connected.
    pub missing: Vec<String>,
    /// The last button pressed and what it plays.
    pub last_input: Option<String>,
    /// Force feedback only: "driving", "paused", "no vehicle", ...
    pub state: Option<String>,
    pub vehicle: Option<String>,
    pub problem: Option<String>,
}

#[derive(SimpleObject, Clone, Debug)]
pub struct GameControlsStatus {
    pub controls: GameControlsProgram,
    pub forces: GameControlsProgram,
}

fn read_status(text: &str, now: f64) -> Option<GameControlsProgram> {
    let v: Value = serde_json::from_str(text).ok()?;
    if (now - v["time"].as_f64()?).abs() > STATUS_TTL_S {
        return None;
    }
    let strings = |key: &str| -> Vec<String> {
        v[key]
            .as_array()
            .map(|a| {
                a.iter()
                    .filter_map(|s| s.as_str().map(Into::into))
                    .collect()
            })
            .unwrap_or_default()
    };
    let string = |key: &str| v[key].as_str().map(str::to_string);
    let mut devices = strings("devices");
    devices.extend(string("wheel"));
    Some(GameControlsProgram {
        running: true,
        devices,
        missing: strings("missing"),
        last_input: string("last"),
        state: string("state"),
        vehicle: string("vehicle"),
        problem: string("error"),
    })
}

fn program_status(program: Program) -> GameControlsProgram {
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0.0, |d| d.as_secs_f64());
    let mut status = DIR
        .get()
        .and_then(|dir| {
            std::fs::read_to_string(dir.join(format!("{}.status", program.settings()))).ok()
        })
        .and_then(|text| read_status(&text, now))
        .unwrap_or_default();
    if let Ok(problems) = PROBLEMS.lock() {
        if let Some(problem) = &problems[program as usize] {
            status.problem = Some(problem.clone());
        }
    }
    status
}

pub fn status() -> GameControlsStatus {
    GameControlsStatus {
        controls: program_status(Program::Pad),
        forces: program_status(Program::Forces),
    }
}

// ── Running ─────────────────────────────────────────────────────────────────

/// Detached with `setsid -f`, so it belongs to no terminal or process group
/// that ends with this app. Its output goes to a log beside its settings.
fn start(program: Program, dir: &Path) -> std::io::Result<()> {
    let settings = dir.join(program.settings());
    let log = std::fs::File::create(settings.with_extension("log"))?;
    let status = crate::host_command::host_command("setsid")
        .args(["-f", "python3", "-u"])
        .arg(dir.join(program.script()))
        .arg("run")
        .arg(&settings)
        .stdin(std::process::Stdio::null())
        .stdout(log.try_clone()?)
        .stderr(log)
        .status()?;
    if status.success() {
        Ok(())
    } else {
        Err(std::io::Error::other(format!("setsid: {status}")))
    }
}

fn last_log_line(program: Program, dir: &Path) -> Option<String> {
    let log = std::fs::read_to_string(dir.join(program.settings()).with_extension("log")).ok()?;
    let line = log.lines().rfind(|l| !l.trim().is_empty())?;
    Some(line.trim().to_string())
}

fn unpack(dir: &Path) -> std::io::Result<()> {
    for (name, text) in FILES {
        write_if_changed(&dir.join(name), text)?;
    }
    Ok(())
}

async fn rows<T: TypiQLType + serde::de::DeserializeOwned>(
    adapter: &Arc<dyn TypiQLAdapter>,
) -> Vec<T> {
    adapter
        .get_many(T::collection_name().into(), vec![])
        .await
        .into_iter()
        .filter_map(|v| serde_json::from_value(v).ok())
        .collect()
}

/// What the two programs should be doing for the profile that is on.
async fn wanted(adapter: &Arc<dyn TypiQLAdapter>) -> [Result<Option<Value>, String>; 2] {
    let profiles: Vec<GameControlProfile> = rows(adapter).await;
    let Some(profile) = profiles.into_iter().find(|p| p.enabled == Some(true)) else {
        return [Ok(None), Ok(None)];
    };
    let mut bindings: Vec<GameControlBinding> = rows(adapter).await;
    bindings.retain(|b| b.profile_id == profile.id);
    let forces = if profile.force_feedback.as_deref() == Some(GALACTIC_RACER) {
        let mut feel: Vec<GameForceFeedback> = rows(adapter).await;
        feel.retain(|f| f.profile_id == profile.id);
        forces_settings(&profile, &bindings, &feel).map(Some)
    } else {
        Ok(None)
    };
    [Ok(Some(controls_settings(&bindings))), forces]
}

/// Runs forever; spawned once at startup (api.rs). Looks at the stored rows
/// once a second instead of listening for changes: they are in memory, and a
/// look can't miss anything.
pub async fn run(adapter: Arc<dyn TypiQLAdapter>) {
    let dir = crate::api::typiql_data_dir().join("game-controls");
    DIR.set(dir.clone()).ok();
    let mut unpacked = false;
    let mut last_start: [Option<Instant>; 2] = [None, None];
    let mut failure: [Option<String>; 2] = [None, None];

    loop {
        for (program, wanted) in [Program::Pad, Program::Forces]
            .into_iter()
            .zip(wanted(&adapter).await)
        {
            let i = program as usize;
            let (settings, mut problem) = match wanted {
                Ok(settings) => (settings, None),
                Err(e) => (None, Some(e)),
            };
            if let Err(e) = apply(program, settings.as_ref(), &dir) {
                problem = Some(format!("Could not save the settings: {e}"));
            } else if settings.is_some() && !program_status(program).running {
                // Only once it is needed: most people never open this page.
                if !unpacked {
                    match unpack(&dir) {
                        Ok(()) => unpacked = true,
                        Err(e) => problem = Some(format!("Could not install the programs: {e}")),
                    }
                }
                if unpacked && last_start[i].is_none_or(|at| at.elapsed() >= RETRY) {
                    // Still not there after the last start: its log says why.
                    failure[i] = last_start[i].and_then(|_| last_log_line(program, &dir));
                    last_start[i] = Some(Instant::now());
                    if let Err(e) = start(program, &dir) {
                        failure[i] = Some(format!("{e} (it needs python3)"));
                    }
                }
                if let Some(why) = &failure[i] {
                    problem = Some(format!("It does not stay running: {why}"));
                }
            } else {
                failure[i] = None;
            }
            if let Ok(mut problems) = PROBLEMS.lock() {
                problems[i] = problem;
            }
        }
        tokio::time::sleep(TICK).await;
    }
}

/// Turns the wheel a few degrees each way; 1 or -1. Blocks for about 5 s.
pub fn motor_test() -> Result<i32, String> {
    let forces = program_status(Program::Forces);
    if !forces.running {
        return Err("Turn this game's controls and force feedback on first.".into());
    }
    if forces.state.as_deref() == Some("driving") {
        return Err("Not while driving.".into());
    }
    let dir = DIR.get().ok_or("Not ready yet.")?;
    let out = crate::host_command::host_command("python3")
        .arg("-u")
        .arg(dir.join(Program::Forces.script()))
        .arg("motortest")
        .arg(dir.join(Program::Forces.settings()))
        .output()
        .map_err(|e| format!("Could not start the test: {e}"))?;
    let text = String::from_utf8_lossy(&out.stdout);
    if let Some(sign) = parse_sign(&text) {
        return Ok(sign);
    }
    let errors = String::from_utf8_lossy(&out.stderr);
    Err(errors
        .lines()
        .rfind(|l| !l.trim().is_empty())
        .unwrap_or("The test gave no answer.")
        .to_string())
}

fn parse_sign(output: &str) -> Option<i32> {
    let sign = output.lines().find_map(|l| l.strip_prefix("sign "))?;
    match sign.trim() {
        "+1" => Some(1),
        "-1" => Some(-1),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn binding(output: &str, kind: &str, code: u32) -> GameControlBinding {
        GameControlBinding {
            id: output.into(),
            profile_id: "p".into(),
            name: output.into(),
            device: "346e:0006".into(),
            device_name: None,
            kind: kind.into(),
            code,
            output: output.into(),
            released: None,
            pressed: None,
            press_point: None,
            travel: None,
            deadzone: None,
            game_deadzone: None,
            invert: None,
        }
    }

    fn steering() -> GameControlBinding {
        GameControlBinding {
            travel: Some(12.0),
            deadzone: Some(3.0),
            game_deadzone: Some(24.0),
            ..binding("lx", "axis", 0)
        }
    }

    fn profile() -> GameControlProfile {
        GameControlProfile {
            id: "p".into(),
            name: "Galactic Racer".into(),
            enabled: Some(true),
            force_feedback: Some(GALACTIC_RACER.into()),
            base_nm: Some(12.0),
            max_nm: Some(4.8),
            rotation_deg: Some(900.0),
            motor_sign: Some(-1),
        }
    }

    fn feel(vehicle: &str) -> GameForceFeedback {
        serde_json::from_value(json!({
            "id": vehicle, "profile_id": "p", "vehicle": vehicle,
            "centering": 67.0, "aligning": 42.0, "load": 30.0, "damping": 25.0, "lean": 0.0,
            "road": 21.5, "engine": 11.2, "boost": 16.6, "scrape": 8.3, "impacts": 55.2,
            "landing": 51.1, "aligning_peak_slip_deg": 10.0, "load_reference": 12.0,
            "impact_reference": 3000.0, "impact_decay_ms": 70.0, "lean_reference": 1.0,
            "air_centering": 15.0, "drift_lightening": 50.0, "wreck_centering": 20.0,
        }))
        .expect("a complete row")
    }

    #[test]
    fn controls_settings_match_what_the_program_reads() {
        let clutch = GameControlBinding {
            released: Some(1000),
            pressed: Some(10),
            press_point: Some(30.0),
            ..binding("x", "axis", 5)
        };
        let unset = GameControlBinding {
            device: String::new(),
            ..binding("b", "button", 0)
        };
        let s = controls_settings(&[steering(), clutch, binding("a", "button", 301), unset]);
        assert_eq!(
            s["map"],
            json!([
                {"name": "lx", "dev": "346e:0006", "to": "lx", "axis": 0, "range": 0.12, "deadzone": 0.03,
                 "skip_game_deadzone": 0.24, "invert": false, "threshold": 0.5},
                {"name": "x", "dev": "346e:0006", "to": "x", "axis": 5, "rest": 1000, "full": 10, "threshold": 0.3},
                {"name": "a", "dev": "346e:0006", "to": "a", "button": 301},
            ])
        );
    }

    #[test]
    fn forces_follow_the_steering() {
        let all: Vec<_> = VEHICLES.iter().map(|v| feel(v)).collect();
        let s = forces_settings(&profile(), &[steering()], &all).expect("complete settings");
        assert_eq!((&s["range"], &s["sign"]), (&json!(0.12), &json!(-1)));
        assert_eq!(s["vehicles"]["pod"]["gains"]["engine"], json!(0.112));
        assert!(forces_settings(&profile(), &[binding("a", "button", 1)], &all).is_err());
        assert!(forces_settings(&profile(), &[steering()], &all[1..]).is_err());
    }

    #[test]
    fn an_old_status_means_not_running() {
        let text = r#"{"time": 100.0, "wheel": "MOZA R12", "state": "driving", "error": null}"#;
        let s = read_status(text, 101.0).expect("fresh");
        assert_eq!((s.running, s.devices), (true, vec!["MOZA R12".to_string()]));
        assert_eq!(read_status(text, 110.0), None);
        assert_eq!(read_status("{", 0.0), None);
    }

    #[test]
    fn reads_the_motor_test_answer() {
        assert_eq!(parse_sign("push one way: +3\nsign -1\n"), Some(-1));
        assert_eq!(parse_sign("sign +1"), Some(1));
        assert_eq!(parse_sign("Not clear"), None);
    }

    /// The real programs, with what this module writes for them.
    #[test]
    fn the_programs_accept_the_settings() {
        let dir = std::env::temp_dir().join(format!("mb-game-controls-{}", std::process::id()));
        unpack(&dir).expect("unpack");
        let all: Vec<_> = VEHICLES.iter().map(|v| feel(v)).collect();
        let forces = forces_settings(&profile(), &[steering()], &all).expect("settings");
        apply(Program::Pad, Some(&controls_settings(&[steering()])), &dir).expect("write");
        apply(Program::Forces, Some(&forces), &dir).expect("write");
        let script = "import json, ffb, wheelpad\n\
            wheelpad.check(json.load(open('controls.json')))\n\
            c = ffb.load('forces.json'); print(round(c['limit'], 3), round(c['lock'], 1), end=' ')\n\
            open('off.json', 'w').write('{\"enabled\": false, \"map\": []}')\n\
            wheelpad.cmd_run('off.json'); ffb.cmd_run('off.json'); print('off')";
        let out = std::process::Command::new("python3")
            .args(["-c", script])
            .current_dir(&dir)
            .output();
        std::fs::remove_dir_all(&dir).ok();
        let Ok(out) = out else {
            return; // no python3 here
        };
        assert_eq!(
            String::from_utf8_lossy(&out.stdout).trim(),
            "0.4 108.0 off",
            "{}",
            String::from_utf8_lossy(&out.stderr)
        );
    }
}
