#!/usr/bin/env python3
"""Show live Galactic Racer telemetry from /dev/shm/swgr_telemetry.  watch.py [SECONDS]"""
import re, struct, sys, time, pathlib
LUA = (pathlib.Path(__file__).parent / "GalacticRacerShm/Scripts/main.lua").read_text()
def names(var): return re.findall(r'\{ "(\w+)"', LUA.split(f"local {var} = {{")[1].split("\n}")[0])
F, B = names("FLOATS"), names("BYTES")
HEAD = struct.Struct("<4sHHIdfIBB"); BODY = struct.Struct(f"<{len(F)}f{len(B)}B"); COLL = struct.Struct("<7fiB")
TAIL = struct.Struct("<IfffIfI"); EVENTS = ("impactCount", "impactSpeed", "impactX", "impactY", "landingCount", "landingAirTime")
CORE = HEAD.size + BODY.size + 4 * COLL.size; SIZE = CORE + TAIL.size
def parse(b):
    if len(b) not in (SIZE, CORE + 4) or b[:4] != b"SWGR": return None
    magic, ver, size, seq, t, dt, flags, cls, n = HEAD.unpack_from(b)
    # version 2 had no event counters, only the closing seq
    *ev, end = TAIL.unpack_from(b, CORE) if ver == 3 and len(b) == SIZE else (0,) * 6 + struct.unpack_from("<I", b, CORE)
    if ver not in (2, 3) or size != len(b) or (ver == 3) != (len(b) == SIZE) or end != seq: return None
    d = dict(zip(F + B, BODY.unpack_from(b, HEAD.size)))
    hits = [COLL.unpack_from(b, HEAD.size + BODY.size + i * COLL.size) for i in range(min(n, 4))]
    return d | dict(zip(EVENTS, ev)) | {"seq": seq, "simTime": t, "dt": dt, "flags": flags, "class": cls, "hits": hits}
if __name__ == "__main__":
    path, end, last, bad = sys.argv[2] if len(sys.argv) > 2 else "/dev/shm/swgr_telemetry", time.time() + float(sys.argv[1] if len(sys.argv) > 1 else 60), None, 0
    while time.time() < end:
        try: d = parse(open(path, "rb").read())
        except FileNotFoundError: d = None
        if d is None: bad += 1; print("no valid frame", flush=True)
        elif d["seq"] == last: print("stale (game paused, closed or still loading)", flush=True)
        else:
            print(f"seq {d['seq']} class {d['class']} {d['SpeedKmph']:.0f} km/h rpm {d['Rpm']:.0f} throttle {d['Throttle']:.2f} "
                  f"brake {d['Brake']:.2f} slip {d['SlipDeg']:.0f} air {d['TimeInAir']:.2f}s boost {d['BoostState']} landing {d['LandingState']} "
                  f"flags {d['flags']} impacts {d['impactCount']} ({d['impactSpeed']:.0f} m/s) landings {d['landingCount']} ({d['landingAirTime']:.1f} s) hits {[round(h[6]) for h in d['hits']]}", flush=True)
        last = d and d["seq"]; time.sleep(0.5)
