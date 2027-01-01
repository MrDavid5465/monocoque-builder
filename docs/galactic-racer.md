# Star Wars: Galactic Racer on a sim rig (Linux)

Play the game with a wheel, pedals and buttons, with force feedback, shakers,
shift lights and pedal haptics. The game supports none of this itself.

**This is work in progress.** It has been driven on one rig so far: a Moza R12
with a CS V2.1 wheel, Moza S12 pedal motors and audio shakers, with the game
running under GE-Proton. Other wheelbases should steer and get forces through
the normal Linux force feedback driver, but nobody has tried one.

| What | Where it happens |
|---|---|
| Wheel, pedals and buttons as one virtual Xbox controller | builder, Game Controls page |
| Force feedback | builder, Game Controls page |
| Telemetry out of the game | a UE4SS mod in the game's folder |
| Telemetry for shakers, lights and dashboards | `simd`, from simapi |
| Shakers, Moza shift lights, Moza pedal motors | monocoque |

## 1. Install the three programs

Each has beta packages. Take the newest release marked **Pre-release**:

- [monocoque-builder](https://github.com/MrDavid5465/monocoque-builder/releases),
  and `galactic-racer-mods.zip` from the same page
- [monocoque](https://github.com/MrDavid5465/monocoque/releases)
- [simd](https://github.com/MrDavid5465/simapi/releases)
  (as `.deb` or `.rpm`: install `libsimapi` and `simd` together)

On an immutable system such as Bazzite, take the `.flatpak` files and run
`flatpak install --user <file>` for each. Otherwise take the `.deb`, `.rpm` or
AppImage. They replace an installed stable version of the same program.

If a page has no pre-release yet, [build from source](#build-from-source).

## 2. Install the game mods

Controls work without it. Force feedback, shakers and lights need it.

1. Close the game. Download **UE4SS Galactic Racer Edition** from the game's
   page on Nexus Mods (V0.9.5 is the version tested).
2. Put its `dwmapi.dll` and `ue4ss` folder next to `SWGR-Win64-Shipping.exe`, in
   `steamapps/common/STAR WARS Galactic Racer/Griffin/Binaries/Win64`.
3. Unpack `galactic-racer-mods.zip` into `ue4ss/Mods` there. From source: copy
   the two `GalacticRacer...` folders in `src-tauri/game-controls/telemetry`.
4. In Steam, set the game's launch options to
   `WINEDLLOVERRIDES="dwmapi=n,b" %command%`, so Proton loads the mod.
5. Start a race. With an entry set up (step 3), the Game Controls page then shows
   the force feedback as "driving".

To remove the mod, delete `dwmapi.dll` and `ue4ss`, and clear the launch option.

`GalacticRacerShm` is the telemetry, and only reads from the game.
`GalacticRacerCamera` is optional: it keeps the camera view you chose when you
change vehicle. Leave its folder out if you don't want it.

UE4SS changes what the game loads, so use it at your own risk online.

## 3. Set it up

- **Game Controls**: add an entry for the game, run the wizard to bind each
  control, and switch the entry on before starting the game. It needs `python3`
  and write access to `/dev/uinput`, which Steam's controller rules
  (`steam-devices`) normally give you.
- **Force feedback** is on the same page. Hold on to the wheel the first time,
  and start with a low strength.
- **Shakers**: an existing setup works as it is. Landings and hits play as
  suspension, drifting as tyre slip, hard braking as tyre lock.
- **Moza shift lights** show how hot the ramjet is, and can show what is left of
  the afterburner. **Moza pedal motors** are set on the Shakers page.

## The game ignores the wheel

If the Game Controls page shows your last input but the game does not react,
Steam Input is probably in between. In Steam, open the game's Properties,
Controller, and choose **Disable Steam Input**, then restart the game. Switch
other gamepads on after the game has started.

## Build from source

Each repository has a branch called `feat/galactic-racer`. The builder also
expects typiql-rs next to it, on the branch below: its `master` is too old.

```bash
git clone --recursive -b feat/galactic-racer https://github.com/MrDavid5465/monocoque.git
git clone -b feat/galactic-racer https://github.com/MrDavid5465/simapi.git
git clone -b feat/typiql-csharp-parity https://github.com/MrDavid5465/typiql-rs.git
git clone --recursive -b feat/galactic-racer https://github.com/MrDavid5465/monocoque-builder.git
```

To update later: `git pull && git submodule update --init --recursive`.

### simd and monocoque

Install the packages listed in monocoque's README first.

```bash
cmake -S simapi -B simapi/build && cmake --build simapi/build
cmake -S monocoque -B monocoque/build && cmake --build monocoque/build
```

Stop any other copy of `simd` and `monocoque` first. simd reads
`~/.config/simd/simd.config`; a starting point is `simapi/simd/conf/simd.config`.

### The builder

A development build starts only the programs it is told about:

```bash
cd monocoque-builder
npm install
export MONOCOQUE_BUILDER_SIMD_DEV_COMMAND="$PWD/../simapi/build/simd/simd"
export MONOCOQUE_BUILDER_MONOCOQUE_DEV_COMMAND="$PWD/../monocoque/build/monocoque play"
npm run tauri dev
```

The first build compiles DuckDB and takes a while.

## Credits

The force model and the telemetry mod are ported from
[galactic-racer-moza-wheel-bridge](https://github.com/CCappsDevelopment/galactic-racer-moza-wheel-bridge)
(MIT, see `src-tauri/game-controls/telemetry/LICENSE.upstream`). The Moza lights
and pedal motors in monocoque are ported from
[AZOM](https://github.com/giantorth/AZOM) (GPL-3.0).
