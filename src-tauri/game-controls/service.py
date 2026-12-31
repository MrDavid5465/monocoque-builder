"""What the builder needs from a program it starts but does not hold on to: only one copy, a status it can read, and a
switch in the config that ends it. All of it goes through files, so it also works from inside a Flatpak, and the
programs carry on when the builder restarts."""
import fcntl, json, os, sys, time

EVERY = 1.0                                        # s between status updates when nothing changes

class Service:
    def __init__(self, config_path):
        self.path = config_path + ".status"
        self.lock = open(config_path + ".lock", "w")
        try: fcntl.flock(self.lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            print("already running", flush=True)
            sys.exit(0)
        self.shown, self.at = None, 0.0

    def status(self, now, **fields):
        """Call often: it writes when something changed, and once a second to say it is still there."""
        if fields == self.shown and now - self.at < EVERY: return
        self.shown, self.at = fields, now
        tmp = self.path + ".new"
        try:
            with open(tmp, "w") as f: json.dump(fields | {"time": time.time()}, f)
            os.replace(tmp, self.path)
        except OSError: pass                       # a full disk must not take the controls away

    def gone(self):
        try: os.unlink(self.path)
        except OSError: pass
