"""Runs the live loop in a child process against a stand-in wheel and a scratch telemetry file (no hardware)."""
import json, os, pathlib, signal, struct, subprocess, sys, tempfile, time, unittest
HERE = pathlib.Path(__file__).parent; sys.path.insert(0, str(HERE / "telemetry"))
import watch
CHILD = '''
import sys, time, ffb
ffb.SHM = sys.argv[1] + "/t"; log = open(sys.argv[1] + "/log", "w", buffering=1)
class Wheel:
    class dev: name = "stand-in"
    def __init__(self, cfg): pass
    def angle(self): return 40.0
    def force(self, x):
        log.write(f"{time.monotonic()} {x}\\n")
        if sys.argv[3] == "hang" and x: time.sleep(60)
    def close(self): self.force(0.0); log.write("closed\\n")
ffb.Wheel = Wheel; ffb.cmd_run(sys.argv[2])
'''
class Loop(unittest.TestCase):
    def go(self, sign=1, mode="ok"):
        d = tempfile.TemporaryDirectory(); self.addCleanup(d.cleanup)
        c = json.loads((HERE / "galactic-racer-ffb.json").read_text()); c["sign"] = sign
        pathlib.Path(d.name, "c.json").write_text(json.dumps(c))
        p = subprocess.Popen([sys.executable, "-c", CHILD, d.name, d.name + "/c.json", mode], cwd=HERE, stdout=subprocess.PIPE, text=True)
        self.addCleanup(lambda: p.poll() is None and p.kill())
        for i in range(100):                                       # 1.4 s of driving, then the game goes quiet
            vals = dict.fromkeys(watch.F + watch.B, 0) | {"SpeedKmph": 300.0, "TopSpeedKmph": 400.0, "OnGroundScale": 1.0, "InputMode": 3, "QuatX": i * 1e-3}
            raw = watch.HEAD.pack(b"SWGR", 3, watch.SIZE, i + 1, i * .014, .014, 1, 1, 0) + watch.BODY.pack(*(vals[k] for k in watch.F + watch.B))
            raw += bytes(watch.CORE - len(raw)) + watch.TAIL.pack(0, 0, 0, 0, 0, 0, i + 1)
            pathlib.Path(d.name, "t").write_bytes(raw); time.sleep(0.014)
        quiet = time.monotonic(); time.sleep(0.7)
        if mode == "ok": p.send_signal(signal.SIGTERM)
        code = p.wait(5); out = p.communicate()[0]
        lines = pathlib.Path(d.name, "log").read_text().split("\n")
        return code, out, [tuple(map(float, l.split())) for l in lines if l[:1].isdigit()], "closed" in lines, quiet
    def test_drives_fades_and_stops(self):
        code, out, log, closed, quiet = self.go()
        x = [v for _, v in log]
        self.assertEqual((code, closed, x[-1]), (0, True, 0.0), out)
        self.assertLess(min(x), -0.05); self.assertLessEqual(max(map(abs, x)), 0.1382)
        self.assertTrue(all(v == 0 for t, v in log if t > quiet + 0.45), "still pushing after the telemetry stopped")
        busy = [t for t, v in log if v]; print(f"\n{len(busy) / (busy[-1] - busy[0]):.0f} updates/s")
    def test_no_force_before_motortest(self): self.assertFalse(any(v for _, v in self.go(sign=0)[2]))
    def test_hang_exits(self):
        code, out, *_ = self.go(mode="hang"); self.assertEqual(code, 3, out)
unittest.main()
