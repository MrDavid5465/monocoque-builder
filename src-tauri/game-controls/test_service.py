"""The files the builder and the programs talk through."""
import json, os, pathlib, subprocess, sys, tempfile, time, unittest
HERE = pathlib.Path(__file__).parent
PAD = """
import sys, wheelpad
class Pad:
    def __init__(self): self.last = {}
    def send(self, pad): self.last = pad
wheelpad.Pad = Pad; wheelpad.joysticks = lambda wanted, skip: []; wheelpad.cmd_run(sys.argv[1])
"""
FORCES = """
import sys, ffb
def no_wheel(cfg): raise OSError("no wheelbase")
ffb.Wheel = no_wheel; ffb.cmd_run(sys.argv[1])
"""
class Files(unittest.TestCase):
    def run_one(self, child, settings):
        d = tempfile.TemporaryDirectory(); self.addCleanup(d.cleanup)
        path = pathlib.Path(d.name, "c.json"); path.write_text(json.dumps(settings))
        start = lambda: subprocess.Popen([sys.executable, "-u", "-c", child, str(path)], cwd=HERE, stdout=subprocess.PIPE, text=True)
        p = start(); self.addCleanup(lambda: p.poll() is None and p.kill())
        status = pathlib.Path(str(path) + ".status")
        for _ in range(50):
            if status.exists(): break
            time.sleep(0.05)
        first = json.loads(status.read_text()); self.assertLess(abs(first["time"] - time.time()), 2)
        time.sleep(2.2); self.assertGreater(json.loads(status.read_text())["time"], first["time"] + 0.9)
        second = start(); self.assertIn("already running", second.communicate(timeout=5)[0]); self.assertIsNone(p.poll())
        path.write_text("{ half a file"); time.sleep(1.5)
        self.assertIsNone(p.poll()); self.assertIn("not applied", json.loads(status.read_text())["error"])
        path.write_text('{"enabled": false, "map": []}')
        self.assertEqual(p.wait(5), 0); self.assertFalse(status.exists())
        return first
    def test_controls(self):
        s = self.run_one(PAD, {"map": [{"dev": "1234:5678", "button": 300, "to": "a"}]})
        self.assertEqual((s["devices"], s["missing"]), ([], ["1234:5678"]))
    def test_forces(self):
        s = self.run_one(FORCES, json.loads((HERE / "galactic-racer-ffb.json").read_text()))
        self.assertEqual((s["wheel"], s["state"], s["tested"]), (None, "no vehicle", False))
unittest.main()
