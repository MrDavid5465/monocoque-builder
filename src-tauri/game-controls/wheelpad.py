#!/usr/bin/env python3
"""Present a sim rig (wheel, pedals, shifter, handbrake, sticks) as one virtual Xbox 360 pad.

  wheelpad.py list                 show the joystick devices and their axes
  wheelpad.py record [SECONDS]     log which axis/button moves, in order (read-only)
  wheelpad.py run CONFIG.json      create the pad and translate until Ctrl+C / SIGTERM; edits to the
                                   config apply live, "enabled": false ends it, and CONFIG.json.status
                                   says what it is doing

Standard library only. Needs access to /dev/input/event* and, for `run`, /dev/uinput
(a logged-in desktop user already has both on Bazzite).
"""
import fcntl, glob, json, os, select, signal, struct, sys, time
from service import Service

EV = struct.Struct("llHHi")
EV_SYN, EV_KEY, EV_ABS = 0, 1, 3
BTN_JOY_FIRST = 0x100          # below this are keyboard keys

def _ioc(d, t, n, size): return (d << 30) | (size << 16) | (ord(t) << 8) | n
def ior(n, size): return _ioc(2, "E", n, size)
def uiow(n, size): return _ioc(1, "U", n, size)

class Device:
    def __init__(self, path):
        self.path = path
        self.fd = os.open(path, os.O_RDONLY | os.O_NONBLOCK)
        try:
            _, v, p, _ = struct.unpack("4H", fcntl.ioctl(self.fd, ior(0x02, 8), bytes(8)))
            self.id = f"{v:04x}:{p:04x}"
            self.name = fcntl.ioctl(self.fd, ior(0x06, 256), bytes(256)).split(b"\0")[0].decode(errors="replace")
            self.keys = self._bits(EV_KEY, 96)
            self.abs = {}
            for code in self._bits(EV_ABS, 8):
                val, lo, hi, *_ = struct.unpack("6i", fcntl.ioctl(self.fd, ior(0x40 + code, 24), bytes(24)))
                self.abs[code] = [val, lo, hi]
        except OSError:
            os.close(self.fd)
            raise

    def _bits(self, ev, size):
        raw = fcntl.ioctl(self.fd, ior(0x20 + ev, size), bytes(size))
        return {i for i in range(size * 8) if raw[i // 8] >> (i % 8) & 1}

    def read(self):
        """Pending (type, code, value) events; raises OSError once unplugged."""
        try:
            data = os.read(self.fd, EV.size * 64)
        except BlockingIOError:
            return []
        return [EV.unpack_from(data, o)[2:] for o in range(0, len(data), EV.size)]

    def close(self): os.close(self.fd)

VIRTUAL = {"28de:11ff", "045e:028e"}   # Steam's pad and ours: never read these back

def joysticks(wanted=None, skip=()):
    out = []
    for path in sorted(glob.glob("/dev/input/event*"), key=lambda p: int(p[16:])):
        if path in skip: continue
        try: d = Device(path)
        except OSError: continue
        # pedal sets can have axes and no buttons at all; keyboards and mice only have axis 32 and up
        is_joy = (any(c < 0x18 for c in d.abs) and (not d.keys or any(k >= 0x120 for k in d.keys))
                  and d.id not in VIRTUAL)
        if is_joy and (wanted is None or d.id in wanted): out.append(d)
        else: d.close()
    return out

def cmd_list():
    for d in joysticks():
        print(f"{d.id}  {d.path}  {d.name}  ({sum(k >= BTN_JOY_FIRST for k in d.keys)} buttons)")
        for c, (v, lo, hi) in d.abs.items(): print(f"    axis {c}: {v}  [{lo}..{hi}]")

def cmd_record(seconds):
    cmd_list()
    devs = {d.fd: d for d in joysticks()}
    settled = {(fd, c): a[0] for fd, d in devs.items() for c, a in d.abs.items()}
    moving, start = {}, time.monotonic()
    print(f"--- recording {seconds}s", flush=True)
    while (now := time.monotonic()) - start < seconds:
        for fd in select.select(list(devs), [], [], 0.05)[0]:
            d = devs[fd]
            try: events = d.read()
            except OSError:
                print(f"{now-start:6.1f}  {d.id} unplugged", flush=True); del devs[fd]; continue
            for t, c, v in events:
                if t == EV_KEY and v < 2: print(f"{now-start:6.1f}  {d.id} button {c} {'down' if v else 'up'}", flush=True)
                elif t == EV_ABS and c in d.abs: d.abs[c][0] = v; moving[fd, c] = now
        for key, t in list(moving.items()):          # report an axis once it rests
            if now - t < 0.25: continue
            del moving[key]
            if key[0] not in devs: continue
            d = devs[key[0]]; v, lo, hi = d.abs[key[1]]
            if abs(v - settled[key]) > (hi - lo) * 0.08:
                print(f"{now-start:6.1f}  {d.id} axis {key[1]}: {settled[key]} -> {v}  [{lo}..{hi}]", flush=True)
                settled[key] = v
    print("--- done")

# ---- mapping ---------------------------------------------------------------------------------
BUTTONS = {"a": 0x130, "b": 0x131, "x": 0x133, "y": 0x134, "lb": 0x136, "rb": 0x137, "view": 0x13a,
           "menu": 0x13b, "guide": 0x13c, "l3": 0x13d, "r3": 0x13e}
AXES = {"lx": (0, -32768, 32767), "ly": (1, -32768, 32767), "lt": (2, 0, 255), "rx": (3, -32768, 32767),
        "ry": (4, -32768, 32767), "rt": (5, 0, 255), "dx": (16, -1, 1), "dy": (17, -1, 1)}

def check(cfg):
    for m in cfg["map"]:
        name = m["to"].rstrip("+-")
        if name not in BUTTONS and name not in AXES: raise SystemExit(f"unknown target {m['to']!r}")
        if ("axis" in m) == ("button" in m): raise SystemExit(f"need exactly one of axis/button: {m}")
    if not 10 <= cfg.get("max_rate", 50) <= 1000: raise SystemExit("max_rate must be 10 to 1000 updates a second")
    return cfg

def axis_value(m, v, lo, hi):
    """Raw reading -> 0..1 for pedals ("rest"/"full" given), -1..1 for centred axes."""
    if "full" in m:
        return max(0.0, min(1.0, (v - m["rest"]) / (m["full"] - m["rest"])))
    x = (v - (lo + hi) / 2) / ((hi - lo) / 2) / m.get("range", 1.0)   # range: share of travel for full lock
    if m.get("invert"): x = -x
    dead, jump = m.get("deadzone", 0.0), m.get("skip_game_deadzone", 0.0)
    mag = max(0.0, min(1.0, (abs(x) - dead) / (1 - dead)))
    if mag: mag = jump + (1 - jump) * mag ** m.get("curve", 1.0)
    return mag if x >= 0 else -mag

def compute(cfg, state):
    """state: {(id, 'axis'|'button', code): value or (value, lo, hi)} -> pad {target: value}."""
    out = {n: 0.0 for n in AXES} | {n: 0 for n in BUTTONS}
    for m in cfg["map"]:
        kind = "axis" if "axis" in m else "button"
        raw = state.get((m["dev"], kind, m[kind]))
        if raw is None: continue                       # unplugged: contributes nothing
        x = axis_value(m, *raw) if kind == "axis" else float(bool(raw))
        name = m["to"].rstrip("+-")
        if m["to"].endswith("-"): x = -x
        if name in BUTTONS: out[name] |= x > m.get("threshold", 0.5)
        elif abs(x) > abs(out[name]): out[name] = x    # strongest input wins
    pad = {n: int(v) for n, v in out.items() if n in BUTTONS}
    for n, (_, lo, hi) in AXES.items():
        pad[n] = max(lo, min(hi, round(out[n] * hi)))
    return pad

class Pad:
    def __init__(self):
        self.fd = os.open("/dev/uinput", os.O_WRONLY | os.O_NONBLOCK)
        for ev in (EV_KEY, EV_ABS): fcntl.ioctl(self.fd, uiow(100, 4), ev)
        for code in BUTTONS.values(): fcntl.ioctl(self.fd, uiow(101, 4), code)
        for code, lo, hi in AXES.values():
            fcntl.ioctl(self.fd, uiow(103, 4), code)
            fcntl.ioctl(self.fd, uiow(4, 28), struct.pack("Hxx6i", code, 0, lo, hi, 0, 0, 0))
        ident = struct.pack("4H", 3, 0x045e, 0x028e, 0x0114)
        fcntl.ioctl(self.fd, uiow(3, 92), ident + struct.pack("80sI", b"Microsoft X-Box 360 pad", 0))
        fcntl.ioctl(self.fd, _ioc(0, "U", 1, 0))
        self.last = {}

    def send(self, pad):
        ev = [(EV_KEY, BUTTONS[n], v) if n in BUTTONS else (EV_ABS, AXES[n][0], v)
              for n, v in pad.items() if self.last.get(n) != v]
        if ev:
            os.write(self.fd, b"".join(EV.pack(0, 0, *e) for e in ev + [(EV_SYN, 0, 0)]))
            self.last = pad

def wait_before_send(old, new, since, rate):
    """Seconds to hold a changed pad state back (0 = send now, None = nothing to send).
    Games can read queued reports more slowly than a 1000 Hz wheel makes them, and then react seconds late. So axis
    changes go out at most `rate` times a second, always as the newest state; a button change never waits, or a quick
    tap could vanish between two reports."""
    if new == old: return None
    if any(old.get(n) != new[n] for n in BUTTONS): return 0.0
    return max(0.0, 1 / rate - since)

def held_buttons(d):
    raw = fcntl.ioctl(d.fd, ior(0x18, 96), bytes(96))
    return {k: raw[k // 8] >> (k % 8) & 1 for k in d.keys}

def cmd_run(path):
    cfg, stamp = check(json.load(open(path))), os.stat(path).st_mtime_ns
    if not cfg.get("enabled", True): return
    service, pressed, problem = Service(path), None, None
    wanted = {m["dev"] for m in cfg["map"]}
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(0))
    pad, devs, state, scan, reload_at, sent, hold = Pad(), {}, {}, 0.0, 0.0, 0.0, None
    print("virtual Xbox pad created", flush=True)
    while True:
        now = time.monotonic()
        if now >= reload_at:
            reload_at = now + 1
            try:
                new = os.stat(path).st_mtime_ns
                if new != stamp:
                    stamp = new
                    cfg = check(json.load(open(path)))
                    if not cfg.get("enabled", True):
                        print("switched off", flush=True); service.gone(); return
                    wanted, problem = {m["dev"] for m in cfg["map"]}, None
                    print("mapping reloaded", flush=True)
            except (OSError, ValueError, KeyError, SystemExit) as e:   # keep driving on the old mapping
                problem = f"settings not applied: {e}"
                print(f"mapping NOT reloaded: {e!r}", flush=True)
        have = {d.id for d in devs.values()}
        service.status(now, devices=sorted(d.name for d in devs.values()), missing=sorted(wanted - have), last=pressed, error=problem)
        if now >= scan and wanted - {d.id for d in devs.values()}:   # hotplug
            scan = now + 2
            for d in joysticks(wanted, {d.path for d in devs.values()}):
                devs[d.fd] = d
                state |= {(d.id, "axis", c): tuple(a) for c, a in d.abs.items()}
                state |= {(d.id, "button", c): v for c, v in held_buttons(d).items()}
                print(f"using {d.id} {d.name}", flush=True)
        for fd in select.select(list(devs), [], [], 1.0 if hold is None else hold)[0]:
            d = devs[fd]
            try: events = d.read()
            except OSError:
                print(f"lost {d.id} {d.name}", flush=True)
                state = {k: v for k, v in state.items() if k[0] != d.id}
                d.close(); del devs[fd]; continue
            for t, c, v in events:
                if t == EV_KEY:
                    state[d.id, "button", c] = v
                    now = time.monotonic(); new = compute(cfg, state)
                    if wait_before_send(pad.last, new, now - sent, cfg.get("max_rate", 50)) == 0.0: pad.send(new); sent = now
                    if v == 1:
                        to = [m.get("name", m["to"]) for m in cfg["map"] if (m["dev"], m.get("button")) == (d.id, c)]
                        pressed = f"{d.name}, button {c}: {', '.join(to) or 'not bound'}"
                elif t == EV_ABS and c in d.abs: state[d.id, "axis", c] = (v, *d.abs[c][1:])
        now = time.monotonic(); new = compute(cfg, state)
        hold = wait_before_send(pad.last, new, now - sent, cfg.get("max_rate", 50))
        if hold == 0.0: pad.send(new); sent, hold = now, None

if __name__ == "__main__":
    a = sys.argv[1:]
    try:
        if a[:1] == ["list"]: cmd_list()
        elif a[:1] == ["record"]: cmd_record(int(a[1]) if len(a) > 1 else 60)
        elif a[:1] == ["run"] and len(a) == 2: cmd_run(a[1])
        else: sys.exit(__doc__)
    except KeyboardInterrupt: pass
