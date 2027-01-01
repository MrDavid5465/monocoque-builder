#!/usr/bin/env python3
"""Set the library commits in the Flatpak manifest to the ones this tree records for its submodules.

The manifest needs its own copy of them (flatpak-builder clones the libraries itself), and kept by hand they fall behind.
  sync-submodules.py          rewrite the manifest
  sync-submodules.py --check  only say whether it is up to date (exit 1 when not)"""
import configparser, pathlib, re, subprocess, sys

root = pathlib.Path(__file__).resolve().parent.parent
manifest = root / "flatpak/io.github.mrdavid5465.MonocoqueBuilder.yml"
text = old = manifest.read_text()
mods = configparser.ConfigParser()
mods.read(root / ".gitmodules")
for s in mods.sections():
    path = mods[s]["path"]
    commit = subprocess.run(["git", "-C", root, "rev-parse", f"HEAD:{path}"],
                            capture_output=True, text=True, check=True).stdout.strip()
    text, n = re.subn(r"(commit: )[0-9a-f]{40}(\n\s+dest: src/monocoque-builder/" + re.escape(path) + r"\n)",
                      rf"\g<1>{commit}\g<2>", text)
    if n != 1: sys.exit(f"{path}: expected one source in {manifest.name}, found {n}")
if text == old: print("library versions are up to date")
elif "--check" in sys.argv: sys.exit("library versions are out of date: run sync-submodules.py")
else:
    manifest.write_text(text)
    print("library versions updated")
