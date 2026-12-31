import unittest
import json, os, signal, tempfile, threading, time
import wheelpad
from wheelpad import axis_value, compute, check, wait_before_send, EV, EV_ABS, EV_KEY
W, P = "346e:0006", "044f:b678"
CFG = check({"map": [
    {"dev": W, "axis": 0, "to": "lx", "range": 0.5},
    {"dev": P, "axis": 2, "to": "rt", "rest": 1023, "full": 0},
    {"dev": W, "button": 300, "to": "ly-"}, {"dev": W, "button": 301, "to": "ly+"},
    {"dev": P, "axis": 5, "to": "x", "rest": 0, "full": 100, "threshold": 0.4}]})
class T(unittest.TestCase):
    def go(self, **k): return compute(CFG, {(W if n[0] == "w" else P, "axis" if n[1] == "a" else "button", int(n[2:])): v for n, v in k.items()})
    def test_rest(self): self.assertTrue(all(v == 0 for v in self.go().values()))
    def test_steer(self):
        self.assertEqual(self.go(wa0=(16384, -32767, 32767))["lx"], 32767)
        self.assertEqual(self.go(wa0=(-32767, -32767, 32767))["lx"], -32767)
        self.assertAlmostEqual(self.go(wa0=(8192, -32767, 32767))["lx"], 16384, delta=2)
    def test_inverted_pedal(self):
        self.assertEqual(self.go(pa2=(0, 0, 1023))["rt"], 255)
        self.assertEqual(self.go(pa2=(1023, 0, 1023))["rt"], 0)
    def test_pitch(self):
        self.assertEqual(self.go(wb300=1)["ly"], -32767); self.assertEqual(self.go(wb301=1)["ly"], 32767)
    def test_axis_as_button(self):
        self.assertEqual(self.go(pa5=(50, 0, 100))["x"], 1); self.assertEqual(self.go(pa5=(30, 0, 100))["x"], 0)
    def test_deadzones(self):
        m = {"deadzone": 0.1, "skip_game_deadzone": 0.2}
        self.assertEqual(axis_value(m, 5, -100, 100), 0); self.assertAlmostEqual(axis_value(m, 11, -100, 100), 0.2, delta=0.02)
    def test_pacing(self):
        rest, turned = self.go(), self.go(wa0=(100, -32767, 32767)); pressed = self.go(pa5=(50, 0, 100))
        self.assertIsNone(wait_before_send(rest, rest, 0, 50))
        self.assertAlmostEqual(wait_before_send(rest, turned, 0.005, 50), 0.015)
        self.assertEqual(wait_before_send(rest, turned, 0.03, 50), 0)
        self.assertEqual(wait_before_send(rest, pressed, 0.001, 50), 0)
class Live(unittest.TestCase):
    """cmd_run itself, with a pipe as the wheel (1000 updates/s) and a pad that writes down what it is sent."""
    def test_flood(self):
        r, w = os.pipe(); os.set_blocking(r, False); sent = []
        class Dev:
            id, name, path, fd, keys = W, "fake", "fake", r, {300}
            abs = {0: [0, -32767, 32767]}; read = wheelpad.Device.read
        class Pad:
            def __init__(self): self.last = {}
            def send(self, pad): sent.append((time.monotonic(), pad)); self.last = pad
        def feed():
            for i in range(1000):
                ev = [EV.pack(0, 0, EV_ABS, 0, i * 16)]
                if i in (500, 501): ev.append(EV.pack(0, 0, EV_KEY, 300, 501 - i))
                os.write(w, b"".join(ev)); time.sleep(0.001)
            time.sleep(0.1); os.kill(os.getpid(), signal.SIGTERM)
        old = wheelpad.Pad, wheelpad.joysticks, wheelpad.held_buttons, signal.getsignal(signal.SIGTERM)
        wheelpad.Pad, wheelpad.joysticks, wheelpad.held_buttons = Pad, lambda wanted, skip: [Dev()], lambda d: {300: 0}
        with tempfile.NamedTemporaryFile("w", suffix=".json") as f:
            json.dump({"map": [{"dev": W, "axis": 0, "to": "lx"}, {"dev": W, "button": 300, "to": "a"}]}, f); f.flush()
            threading.Thread(target=feed, daemon=True).start(); t0 = time.monotonic()
            try:
                with self.assertRaises(SystemExit): wheelpad.cmd_run(f.name)
            finally:
                wheelpad.Pad, wheelpad.joysticks, wheelpad.held_buttons = old[:3]; signal.signal(signal.SIGTERM, old[3])
        took = time.monotonic() - t0
        self.assertLessEqual(len(sent), took * 50 + 5); self.assertGreater(len(sent), took * 35)
        self.assertEqual(sent[-1][1]["lx"], 999 * 16)                      # ends on the newest position
        self.assertIn(1, [p["a"] for _, p in sent])                        # a 1 ms tap still arrives
        self.assertEqual(sent[-1][1]["a"], 0)
unittest.main()
