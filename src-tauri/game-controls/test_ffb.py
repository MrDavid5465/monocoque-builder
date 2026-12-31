import json, math, os, pathlib, struct, tempfile, unittest
import ffb, telemetry.watch as watch
HERE = pathlib.Path(__file__).parent
CFG = ffb.load(HERE / "galactic-racer-ffb.json")
CAR = CFG["vehicles"]["car"]

def fr(n=0, **k):
    """A car at half speed; n makes each frame's orientation unique, as in a moving vehicle."""
    f = dict.fromkeys(watch.F + watch.B, 0.0) | {"flags": 1, "class": 1, "hits": [], "SpeedKmph": 200.0, "TopSpeedKmph": 400.0,
        "OnGroundScale": 1.0, "InputMode": 3, "RelVelX": 5555.0, "QuatX": n * 1e-6}
    return f | k

def drive(model, seconds, make=fr, angle=0.0, t=0.0, frames=True):
    """Run the live timing: 500 Hz ticks, a frame every 14 ms. Returns (time, last force)."""
    x = 0.0
    for i in range(int(seconds / 0.002)):
        t += 0.002
        if frames and i % 7 == 0: model.on_frame(make(int(t * 1000)), t)
        x = model.step(t, 0.002, angle, 0.0, CFG["lock"])
    return t, x

class Model(unittest.TestCase):
    def setUp(self): self.m = ffb.Model(CAR)
    def test_centering_pushes_back(self):
        for angle in (30, -30):
            m = ffb.Model(CAR); drive(m, 0.5, angle=angle)
            self.assertLess(m.out["centering"] * angle, -0.1 * abs(angle))
    def test_engine_hum_is_a_whole_wave(self):
        """Even after days of uptime and with RPM moving, one tick never turns the wave more than its pitch allows."""
        t, old = 1e6, None
        for i in range(2000):
            t += 0.002
            if i % 7 == 0: self.m.on_frame(fr(i, Throttle=1.0, RpmScale=0.5 + 0.4 * math.sin(i / 90)), t)
            self.m.step(t, 0.002, 0, 0, 126)
            if old is not None: self.assertLessEqual((self.m.hum - old) % 1, 65 * 0.002 + 1e-9)
            old = self.m.hum
    def test_slide_and_load_signs(self):
        drive(self.m, 0.5, lambda n: fr(n, SlipDeg=8.0, AngVelZ=1.0))
        self.assertGreater(self.m.out["aligning"], 0.1); self.assertLess(self.m.out["load"], -0.05)
    def test_hit_kicks_to_its_side(self):
        for y in (60, -60):
            m = ffb.Model(CAR); t, _ = drive(m, 0.3)
            m.on_frame(fr(1, hits=[(0, 0, 0, 200, y, 0, 3000, 7, 0)]), t); m.step(t + 0.01, 0.01, 0, 0, 126)
            self.assertGreater(m.out["impacts"] * y, 0)
    def fades(self, **k):
        t, x = drive(self.m, 0.5, angle=60); self.assertLess(x, -0.2)
        t, x = drive(self.m, 0.5, angle=60, t=t, **k); self.assertEqual(x, 0)
    def test_no_frames(self): self.fades(frames=False)
    def test_frozen_frames(self): self.fades(make=lambda n: fr(1))
    def test_pause_flag(self): self.fades(make=lambda n: fr(n, flags=1 | ffb.PAUSED))
    def test_race_done(self): self.fades(make=lambda n: fr(n, flags=1 | ffb.RACE_DONE))
    def test_not_in_control(self): self.fades(make=lambda n: fr(n, InputMode=0))
    def test_no_vehicle(self): self.fades(make=lambda n: {"flags": 0})
    def test_never_over_one(self):
        _, x = drive(self.m, 0.3, lambda n: fr(n, SlipDeg=-9.0, AngVelZ=50.0), angle=5000)
        self.assertEqual(x, -1)
    def test_nan_recovers(self):
        t, _ = drive(self.m, 0.3); self.m.speed = math.nan
        self.assertEqual(self.m.step(t + .002, .002, 10, 0, 126), 0)
        self.assertTrue(math.isfinite(drive(self.m, 0.3, t=t, angle=10)[1]))
    def test_released_wheel_settles(self):
        """Hands off at 40 degrees, with the late reaction of a real loop: the swing must die out, not grow."""
        for vehicle in ffb.CLASSES[1:]:
            for inertia in (0.02, 0.08):
                feel = CFG["vehicles"][vehicle] | {"gains": {k: v for k, v in CFG["vehicles"][vehicle]["gains"].items() if k in ("centering", "damping")}}
                m, a, v, late, peaks = ffb.Model(feel), 40.0, 0.0, [0.0] * 5, []
                for i in range(3000):
                    t = i * 0.002
                    if i % 7 == 0: m.on_frame(fr(i, SpeedKmph=400.0), t)
                    late.append(m.step(t, 0.002, a, v, CFG["lock"]) * CFG["max_nm"])      # at master 1.0, no friction at all
                    v += math.degrees(late.pop(0) / inertia) * 0.002; a += v * 0.002; peaks.append(abs(a))
                self.assertLess(max(peaks[2000:]), 0.5 * max(peaks[:1000]), (vehicle, inertia))

class Settings(unittest.TestCase):
    def test_limit(self):
        self.assertAlmostEqual(CFG["limit"], 0.5 * 4.8 / 12, places=4)
        self.assertAlmostEqual(self.bad(lambda c: c.pop("max_nm"))["limit"], 0.5 * 3.3 / 12, places=4)
    def test_max_nm_has_a_ceiling(self):
        self.assertAlmostEqual(self.bad(lambda c: c.update(master=1, max_nm=50))["limit"], 6 / 12)
        self.assertEqual(self.bad(lambda c: c.update(master=1, base_nm=3))["limit"], 1)
    def test_shipped_without_a_direction(self): self.assertEqual(CFG["sign"], 0)
    def bad(self, change):
        c = json.loads((HERE / "galactic-racer-ffb.json").read_text()); change(c)
        with tempfile.NamedTemporaryFile("w", suffix=".json") as f:
            json.dump(c, f); f.flush(); return ffb.load(f.name)
    def test_master_is_capped(self): self.assertLess(self.bad(lambda c: c.update(master=50))["limit"], 0.401)
    def test_bad_values(self):
        for ch in (lambda c: c.update(sign=2), lambda c: c.update(max_nm=0), lambda c: c["vehicles"]["car"]["gains"].update(typo=1), lambda c: c["vehicles"]["pod"].update(load_reference=0)):
            with self.assertRaises(ValueError): self.bad(ch)
    def test_find_sign(self):
        self.assertEqual([ffb.find_sign(*p) for p in ((3, -3), (-3, 3), (3, 3), (0.5, -3), (0, 0))], [1, -1, 0, 0, 0])

class Reader(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory(); self.old, ffb.SHM = ffb.SHM, self.dir.name + "/t"
    def tearDown(self): ffb.SHM = self.old; self.dir.cleanup()
    def put(self, seq, end=None):
        head = watch.HEAD.pack(b"SWGR", 3, watch.SIZE, seq, 0, 0, 1, 1, 0)
        pathlib.Path(ffb.SHM).write_bytes(head + bytes(watch.CORE - len(head)) + watch.TAIL.pack(0, 0, 0, 0, 0, 0, seq if end is None else end))
    def test_reads_only_new_whole_frames(self):
        t = ffb.Telemetry(); self.assertIsNone(t.poll(0))                  # no file yet
        self.put(5); self.assertIsNone(t.poll(3)); self.assertIsNone(t.poll(3.1))   # maybe left over
        self.put(6, end=5); self.assertIsNone(t.poll(3.2))                 # half written
        self.put(6); self.assertEqual(t.poll(3.3)["seq"], 6); self.assertIsNone(t.poll(3.4))
        pathlib.Path(ffb.SHM).write_bytes(b""); self.assertIsNone(t.poll(3.5))        # truncated
unittest.main()
