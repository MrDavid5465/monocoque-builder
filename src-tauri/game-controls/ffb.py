#!/usr/bin/env python3
"""Force feedback for STAR WARS: Galactic Racer, worked out from telemetry (the game has none of its own).

  ffb.py run CONFIG.json         drive the wheelbase until Ctrl+C / SIGTERM; config edits apply live, "enabled": false
                                 ends it, and CONFIG.json.status says what it is doing
  ffb.py motortest CONFIG.json   hands off the wheel: find which way the motor turns and print it as "sign +1" or "sign -1"
  ffb.py replay RECORDING CONFIG.json   work out the forces for a recording; never opens the wheel

The force model is a port of FfbModel.cs from CCappsDevelopment/galactic-racer-moza-wheel-bridge, and the
per-vehicle settings are its default profiles (MIT, see telemetry/LICENSE.upstream). Its "Rumble" layer (the
game's own controller rumble) is not ported. Standard library only.

Safety: no force before a motor test; output never exceeds master * max_nm, nor 6 Nm; the force fades out when telemetry
stops, the game pauses or the race ends; if this program dies or hangs, the kernel drops the effect.
"""
import fcntl, json, math, os, pathlib, signal, struct, sys, threading, time
sys.path.insert(0, str(pathlib.Path(__file__).parent / "telemetry"))
from watch import parse
from service import Service
from wheelpad import Device, EV, EV_ABS, _ioc, ior, joysticks

SHM = "/dev/shm/swgr_telemetry"
HAS_VEHICLE, DRIFTING, RACE_DONE, PAUSED = 1, 2, 32, 128
CLASSES = ("unknown", "car", "bike", "skimmer", "pod")
LAYERS = ("centering", "aligning", "load", "damping", "impacts", "scrape", "road", "engine", "boost", "landing", "lean")
FEEL = ("aligning_peak_slip_deg", "load_reference", "impact_reference", "impact_decay_ms", "air_centering",
        "drift_lightening", "wreck_centering", "lean_reference")
DEFAULT_NM, CEILING_NM = 3.3, 6.0              # limit without "max_nm" (upstream's for an untested base); no config gets past the ceiling
LIMIT_PER_S = 0.1                              # a higher limit comes in this gently (share of full force a second)
STALE = 0.120                                  # s without a new frame before the force fades

def clamp(v, lo, hi): return lo if v < lo else hi if v > hi else v
def lerp(a, b, t): return a + (b - a) * t
def low_pass(dt, hz): return 1 - math.exp(-dt * 2 * math.pi * hz)
def wave(t, hz): return math.sin(t * 2 * math.pi * hz)

class Model:
    """Same frames, wheel motion and times in, same force out. Positive force, angle, slip and yaw are to the right."""
    def __init__(self, feel):
        self.feel = feel
        self.frame, self.frame_time = None, -math.inf
        self.contacts, self.impacts = {}, []                 # id -> (frames, pvd); [(start, amplitude)]
        self.landing_start, self.landing_amp, self.last_grade = -math.inf, 0.0, 0
        self.last_sig, self.frozen, self.live = None, 0, 0.0
        self.paused = self.not_racing = self.wrecked = False
        self.state, self.out = "no vehicle", dict.fromkeys(LAYERS, 0.0)
        self.reset_filters()

    def reset_filters(self):
        self.speed = self.slip = self.lat_g = self.drift = self.ground = self.rpm = self.wheel_vel = self.lean = 0.0
        self.distance = self.hum = 0.0                       # m on the ground; engine wave phase (turns)

    def on_frame(self, f, now):
        if not f["flags"] & HAS_VEHICLE:
            self.frame = None
            self.paused = self.not_racing = self.wrecked = False
            self.contacts.clear(); self.impacts.clear()
            return
        # A moving vehicle never repeats its orientation bit for bit, so identical frames at speed mean "paused".
        sig = tuple(f[k] for k in ("RelVelX", "RelVelY", "RelVelZ", "AngVelZ", "QuatX", "QuatY", "QuatZ", "QuatW"))
        self.frozen = self.frozen + 1 if sig == self.last_sig else 0
        self.last_sig = sig
        self.paused = bool(f["flags"] & PAUSED) or (self.frozen >= 3 and f["SpeedKmph"] > 1)
        self.not_racing = f["InputMode"] == 0 or bool(f["flags"] & RACE_DONE)

        # A new contact is a kick; one that persists becomes a scrape.
        c, seen = self.feel, set()
        for *_dir, x, y, _z, pvd, cid, _other in f["hits"]:
            seen.add(cid)
            if cid in self.contacts:
                n, most = self.contacts[cid]
                self.contacts[cid] = (n + 1, max(most, pvd))
                continue
            self.contacts[cid] = (1, pvd)
            side = clamp(y / 40, -1, 1)                       # left -1 .. right +1
            if abs(side) < 0.15: side = 0                     # head-on: no steering direction
            strength = clamp(pvd / c["impact_reference"], 0, 1.5) ** 0.7
            if side and strength > 0.02:                      # front hits steer harder than rear ones
                self.impacts.append((now, side * strength * (0.5 + 0.5 * clamp(x / 250, 0, 1))))
        self.expire_impacts(now)
        self.contacts = {k: v for k, v in self.contacts.items() if k in seen}

        grade = f["PerfectLandingState"]                      # 2 bad, 3 good, 4 perfect
        if grade != self.last_grade and grade in (2, 3, 4):
            self.landing_start, self.landing_amp = now, {2: 1.0, 3: 0.55, 4: 0.35}[grade]
        self.last_grade = grade
        self.frame, self.frame_time = f, now

    def expire_impacts(self, now):
        limit = self.feel["impact_decay_ms"] / 1000 * 6
        self.impacts = [i for i in self.impacts if now - i[0] <= limit]

    def step(self, now, dt, angle, vel, lock):
        """One tick: wheel angle (deg), its speed (deg/s) and the game's lock-to-lock range (deg) -> force -1..1."""
        c, f, raw = self.feel, self.frame, dict.fromkeys(LAYERS, 0.0)
        fresh = f is not None and now - self.frame_time < STALE
        playing = fresh and not self.paused and not self.not_racing
        self.state = ("no vehicle" if f is None else "telemetry lost" if not fresh else "paused" if self.paused
                      else "not racing" if self.not_racing else "driving")
        self.live = min(1.0, self.live + dt / 0.05) if playing else max(0.0, self.live - dt / 0.2)
        live, a = self.live, angle / max(10, lock / 2)
        if math.isfinite(vel): self.wheel_vel = lerp(self.wheel_vel, vel, low_pass(dt, 40))
        w = clamp(self.wheel_vel / 500, -1.5, 1.5)
        raw["damping"] = -(0.3 + 0.7 * (self.speed if f else 0)) * w * live

        if f and live > 0:
            self.wrecked = f["CrashTimeRemaining"] > 0
            k = low_pass(dt, 25)
            self.speed = lerp(self.speed, clamp(f["SpeedKmph"] / max(100, f["TopSpeedKmph"]), 0, 1.3), k)
            self.slip = lerp(self.slip, f["SlipDeg"], k)
            self.lat_g = lerp(self.lat_g, f["RelVelX"] * f["AngVelZ"] / 981, k)
            self.drift = lerp(self.drift, 1 if f["flags"] & DRIFTING else 0, low_pass(dt, 4))
            self.ground = lerp(self.ground, f["OnGroundScale"], low_pass(dt, 8))
            self.rpm = lerp(self.rpm, f["RpmScale"], k)
            speed, ground = self.speed, self.ground
            self.distance += ground * f["SpeedKmph"] / 3.6 * dt
            if self.wrecked:
                raw["centering"] = -c["wreck_centering"] * a * live
            else:
                light = 1 - c["drift_lightening"] * self.drift
                raw["centering"] = -(0.15 + 0.85 * speed) * a * lerp(c["air_centering"], 1, ground) * light * live
                # Toward the direction of travel; peaks, then fades like a tyre letting go.
                s = self.slip / c["aligning_peak_slip_deg"]
                sat = 0 if abs(self.slip) > 90 else s * math.exp(1 - abs(s))
                raw["aligning"] = sat * min(1, speed * 2) * ground * live
                raw["load"] = -math.tanh(self.lat_g / c["load_reference"]) * ground * light * live
                self.lean = lerp(self.lean, -f["Roll"], low_pass(dt, 10))      # Roll is negative leaning right
                raw["lean"] = -math.tanh(self.lean / c["lean_reference"]) * min(1, speed * 2) * ground * live
                d = self.distance
                raw["road"] = (math.sin(d * 2.1) * 0.6 + math.sin(d * 5.3 + 1.3) * 0.4) * speed * ground * live
                scrape = max((clamp(p / 1500, 0.2, 1) for n, p in self.contacts.values() if n >= 3), default=0)
                raw["scrape"] = scrape * wave(now, 38) * live
                # Upstream takes sin(now * pitch), whose phase leaps with every change of RPM and more so the longer
                # it has run: noise, not a hum. Adding up the turns keeps the wave whole.
                self.hum = (self.hum + (25 + 40 * self.rpm) * dt) % 1
                raw["engine"] = self.rpm * f["Throttle"] * wave(self.hum, 1) * live
                jet, buzz = f["RamjetState"], 0.0
                if jet == 2: buzz = 0.4 * wave(now, 45)
                elif jet == 3: buzz = (0.4 + 0.6 * f["RamjetHeat"]) * wave(now, 55)
                elif jet in (4, 5, 6): buzz = (1 if wave(now, 6) > 0 else 0.2) * wave(now, 70)
                elif f["BoostState"] == 2: buzz = 0.5 * wave(now, 30)
                raw["boost"] = buzz * live
            self.expire_impacts(now)
            tau = c["impact_decay_ms"] / 1000
            kick = sum(amp * min(1, (now - t0) / 0.008) * math.exp(-(now - t0) / tau) for t0, amp in self.impacts)
            raw["impacts"] = clamp(kick, -1.5, 1.5) * live
            t = now - self.landing_start
            if 0 <= t < 0.3: raw["landing"] = self.landing_amp * wave(t, 12) * math.exp(-t / 0.08) * live

        gains = c["gains"]
        self.out = {n: v * gains.get(n, 0) for n, v in raw.items()}
        total = sum(self.out.values())
        if not math.isfinite(total):
            self.reset_filters(); self.out = dict.fromkeys(LAYERS, 0.0)
            return 0.0
        return clamp(total, -1, 1)

def frame(raw):
    """Parse one telemetry frame; a NaN from the game would stay in the filters, so it reads as 0."""
    f = parse(raw)
    if f:
        for k, v in f.items():
            if isinstance(v, float) and not math.isfinite(v): f[k] = 0.0
        f["hits"] = [tuple(v if math.isfinite(v) else 0.0 for v in h) for h in f["hits"]]
    return f

def load(path):
    cfg = json.loads(pathlib.Path(path).read_text())
    if not cfg.get("enabled", True): return {"enabled": False}
    for name in CLASSES[1:]:
        v = cfg["vehicles"][name]
        for k in FEEL: v[k] = float(v[k])
        if v["impact_decay_ms"] <= 0 or min(v[k] for k in ("aligning_peak_slip_deg", "load_reference", "impact_reference", "lean_reference")) <= 0:
            raise ValueError(f"{name}: references must be above 0")
        if set(v["gains"]) - set(LAYERS): raise ValueError(f"{name}: unknown layer {set(v['gains']) - set(LAYERS)}")
        v["gains"] = {k: clamp(float(g), 0, 2) for k, g in v["gains"].items()}
    max_nm = float(cfg.get("max_nm", DEFAULT_NM))
    if not (max_nm > 0 and float(cfg["base_nm"]) > 0): raise ValueError("max_nm and base_nm must be above 0")
    cfg["limit"] = clamp(float(cfg["master"]), 0, 1) * min(1, min(max_nm, CEILING_NM) / float(cfg["base_nm"]))
    cfg["lock"] = float(cfg["rotation_deg"]) * float(cfg["range"])
    if cfg["sign"] not in (-1, 0, 1): raise ValueError("sign must be -1, 0 (not tested) or 1")
    return cfg

# ---- wheelbase ---------------------------------------------------------------------------------
class Wheel:
    """The base's steering axis, and one constant-force effect that is rewritten in place."""
    FF_CONSTANT, FF_GAIN, EV_FF = 0x52, 0x60, 0x15

    def __init__(self, cfg):
        found = joysticks({cfg["device"]})
        if not found: raise OSError(f"no wheelbase {cfg['device']}")
        self.dev, self.axis, self.half = found[0], cfg["axis"], cfg["rotation_deg"] / 2
        for d in found[1:]: d.close()
        self.fd = os.open(self.dev.path, os.O_RDWR | os.O_NONBLOCK)
        bits = fcntl.ioctl(self.fd, ior(0x20 + self.EV_FF, 16), bytes(16))
        if not bits[self.FF_CONSTANT // 8] >> self.FF_CONSTANT % 8 & 1: raise OSError("this device has no constant force")
        self.id, self.level = -1, None
        self.force(0.0)
        for code, value in ((self.FF_GAIN, 0xffff), (self.id, 1)):       # full gain (we scale), then play
            os.write(self.fd, EV.pack(0, 0, self.EV_FF, code, value))

    def force(self, x):
        """-1..1 of the motor's full force."""
        level = round(clamp(x if math.isfinite(x) else 0.0, -1, 1) * 32767)
        if level == self.level: return
        e = bytearray(struct.pack("HhH4xHH2xh30x", self.FF_CONSTANT, self.id, 0x4000, 0, 0, level))   # length 0: until stopped
        fcntl.ioctl(self.fd, _ioc(1, "E", 0x80, 48), e)
        self.id, self.level = struct.unpack_from("h", e, 2)[0], level

    def angle(self):
        while events := self.dev.read():
            for t, c, v in events:
                if t == EV_ABS and c == self.axis: self.dev.abs[c][0] = v
        v, lo, hi = self.dev.abs[self.axis]
        return (v - (lo + hi) / 2) / ((hi - lo) / 2) * self.half

    def close(self):
        try: self.force(0.0)
        except OSError: pass
        os.close(self.fd); self.dev.close()                              # closing also erases the effect

class Telemetry:
    """New frames from the exporter's file. The first one seen may be left over from an earlier run, so it is skipped."""
    def __init__(self): self.fd, self.seq, self.retry = None, None, 0.0
    def poll(self, now):
        if now >= self.retry:                                            # the file may be replaced: reopen now and then
            self.retry = now + 2
            if self.fd is not None: os.close(self.fd)
            try: self.fd = os.open(SHM, os.O_RDONLY)
            except OSError: self.fd = None
        if self.fd is None: return None
        raw = os.pread(self.fd, 4096, 0)
        if len(raw) < 12 or raw[8:12] == self.seq: return None
        f = frame(raw)
        if f is None: return None                                        # caught mid-write
        first, self.seq = self.seq is None, raw[8:12]
        return None if first else f

def watchdog(beat):
    """A stuck loop would leave the last force on; exiting makes the kernel drop it."""
    while True:
        time.sleep(0.1)
        if time.monotonic() - beat[0] > 0.5:
            print("loop stuck: exiting so the force stops", flush=True)
            os._exit(3)

def cmd_run(path):
    cfg, stamp = load(path), os.stat(path).st_mtime_ns
    if not cfg.get("enabled", True): return
    service, problem, limit = Service(path), None, cfg["limit"]
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(0))
    model, tele, wheel, beat = Model(cfg["vehicles"]["car"]), Telemetry(), None, [time.monotonic()]
    threading.Thread(target=watchdog, args=(beat,), daemon=True).start()
    if not cfg["sign"]: print("no force until `ffb.py motortest` has been run", flush=True)
    last, check, retry, prev, shown, cls = time.monotonic(), 0.0, 0.0, 0.0, None, 0
    try:
        while True:
            now = beat[0] = time.monotonic()
            dt, last = clamp(now - last, 0.0005, 0.05), now
            if now >= check:
                check = now + 1
                try:
                    if (new := os.stat(path).st_mtime_ns) != stamp:
                        stamp = new; cfg = load(path); cls, problem = 0, None
                        if not cfg.get("enabled", True):
                            print("switched off", flush=True); service.gone(); return
                        print(f"settings reloaded (limit {cfg['limit']:.0%} of full force)", flush=True)
                except (OSError, ValueError, KeyError, TypeError) as e:
                    problem = f"settings not applied: {e}"; print(f"settings NOT reloaded: {e!r}", flush=True)
            limit = min(cfg["limit"], limit + LIMIT_PER_S * dt)
            service.status(now, wheel=wheel.dev.name if wheel else None, state=model.state, tested=bool(cfg["sign"]),
                           vehicle=CLASSES[cls] if cls else None, error=problem)
            if wheel is None:
                if now >= retry:
                    retry = now + 3
                    try: wheel = Wheel(cfg); prev = wheel.angle(); print(f"using {wheel.dev.name} (limit {cfg['limit']:.0%} of full force)", flush=True)
                    except OSError as e: print(f"wheel not ready: {e}", flush=True)
                if wheel is None: time.sleep(0.1); continue
            if f := tele.poll(now):
                if f["class"] and f["class"] != cls:
                    cls = f["class"]; model.feel = cfg["vehicles"][CLASSES[cls]]
                    print("vehicle:", CLASSES[cls], flush=True)
                model.on_frame(f, now)
            try:
                angle = wheel.angle()
                x = model.step(now, dt, angle, (angle - prev) / dt, cfg["lock"])
                prev = angle
                wheel.force(x * limit * cfg["sign"])
            except OSError as e:
                print(f"lost the wheel: {e}", flush=True)
                try: wheel.close()
                except OSError: pass
                wheel = None; continue
            if model.state != shown: shown = model.state; print(shown, flush=True)
            # Full rate only while there is force to play; otherwise stay out of the game's way.
            time.sleep(max(0.0, now + (0.002 if model.live > 0 else 0.02) - time.monotonic()))
    finally:
        if wheel: wheel.close()

def push(wheel, direction, most):
    """Raise a gentle force until the wheel has turned 3 degrees or `most` is reached; returns how far it turned."""
    start, t0 = wheel.angle(), time.monotonic()
    moved = 0.0
    try:
        while (t := time.monotonic() - t0) < 1.5 and abs(moved) < 3:
            wheel.force(direction * most * min(1, t))
            time.sleep(0.004); moved = wheel.angle() - start
    finally: wheel.force(0.0)
    time.sleep(0.6)                                                      # let it settle before the next push
    return moved

def find_sign(first, second):
    """Two opposite pushes must turn the wheel opposite ways, or it was a hand (or nothing) that moved it."""
    if min(abs(first), abs(second)) < 2 or first * second > 0: return 0
    return 1 if first > 0 else -1

def cmd_motortest(path):
    cfg = load(path); wheel = Wheel(cfg)
    try: a, b = push(wheel, 1, 0.12), push(wheel, -1, 0.12)
    finally: wheel.close()
    sign = find_sign(a, b)
    print(f"push one way: {a:+.1f} deg, the other way: {b:+.1f} deg")
    if not sign: sys.exit("Not clear which way the motor turns; nothing changed. Were your hands on the wheel?")
    print(f"sign {sign:+d}")

# ---- offline -------------------------------------------------------------------------------------
def replay(raw, cfg, tick=0.002):
    """Yield (now, dt, angle, vel, frame index or -1, model, force) at the live tick rate for a raw recording.
    The recording has no wheel, so the game's own steering value stands in for it."""
    size = struct.unpack_from("<H", raw, 6)[0]
    frames = [f for i in range(0, len(raw) - size + 1, size) if (f := frame(raw[i:i + size]))]
    model, t, due, i, target, a, start = Model(cfg["vehicles"]["car"]), 0.0, 0.0, 0, 0.0, 0.0, frames[0]["simTime"]
    offset = 0.0
    while i < len(frames):
        t += tick; index = -1
        if t >= due:
            f = frames[i]; index = i; i += 1
            if f["class"]: model.feel = cfg["vehicles"][CLASSES[f["class"]]]
            model.on_frame(f, t); target = f["SteerInput"] * cfg["lock"] / 2
            if i < len(frames): due = t + clamp(frames[i]["simTime"] - f["simTime"], 0.001, 1.0)
        old, a = a, a + (target - a) * low_pass(tick, 10)
        yield t, tick, a, (a - old) / tick, index, model, model.step(t, tick, a, (a - old) / tick, cfg["lock"])

def cmd_replay(recording, path):
    cfg, stats, cls = load(path), {}, 0
    for t, dt, a, v, i, m, x in replay(open(recording, "rb").read(), cfg):
        if m.frame is None or m.state != "driving": continue
        s = stats.setdefault(CLASSES[m.frame["class"]], {"n": 0, "clip": 0, "total": [], **{l: [] for l in LAYERS}})
        s["n"] += 1; s["clip"] += abs(x) >= 1; s["total"].append(abs(x))
        for l in LAYERS: s[l].append(abs(m.out[l]))
    print(f"limit {cfg['limit']:.1%} of full force = {cfg['limit'] * cfg['base_nm']:.1f} Nm; shares of that limit, typical (median) / strong (99%)")
    for name, s in stats.items():
        print(f"{name}: {s['n'] * 0.002:.0f} s driving, at the limit {s['clip'] / s['n']:.1%} of the time")
        for l in ("total", *LAYERS):
            v = sorted(s[l]); print(f"    {l:10} {v[len(v) // 2]:6.1%} / {v[int(len(v) * .99)]:6.1%}")

if __name__ == "__main__":
    a = sys.argv[1:]
    try:
        if a[:1] == ["run"] and len(a) == 2: cmd_run(a[1])
        elif a[:1] == ["motortest"] and len(a) == 2: cmd_motortest(a[1])
        elif a[:1] == ["replay"] and len(a) == 3: cmd_replay(*a[1:])
        else: sys.exit(__doc__)
    except KeyboardInterrupt: pass
