# Playarr for Android TV

An Expo app built with [`react-native-tvos`](https://github.com/react-native-tvos/react-native-tvos)
(aliased as `react-native` in `package.json`) and Expo's TV config plugin
(`@react-native-tvos/config-tv`), with Expo Router. It uses the shared
`@playarr/core`, `@playarr/theme`, `@playarr/ui-native`, `@playarr/player-native`
and `@playarr/app-native` packages; `app-native` holds what the phone and the TV
share that draws no screen (the session, watch party, queue, Home data).

`react-native-tvos` is pinned to `0.88.1-0`: `0.88.2-0` is on npm but its
Android library was never published to Maven Central, so Gradle can't
resolve it.

## Run it

The app runs in an Expo dev client (`expo-dev-client`), so it needs a native
build once, and again after a native module is added. From the repository
root, with the `Playarr_TV` emulator (see AGENTS.md) or a device connected:

```sh
just tv prebuild        # generate android/ for TV (Leanback launcher, banner, no touch screen needed)
just tv android         # build and install the dev client, then start it
just tv                 # Metro alone, for a dev client that is already installed
adb reverse tcp:8081 tcp:8081   # the emulator reaches Metro as localhost
adb reverse tcp:8080 tcp:8080   # and the backend
```

`android/` is generated and not committed; `prebuild` recreates it from
`app.json`. Every script sets `EXPO_TV=1`; a prebuild without it makes a
phone app.

## How it is laid out

- `app/`: the routes (Expo Router). `_layout.tsx` has the providers in the
  phone's order (no push), the side rail and the sign-in guards; signed out,
  the TV opens `/connect`, which can show Home with sample titles. `index.tsx`
  is Home; the other destinations are placeholders for now.
- `src/Rail.tsx`: the side rail (72 dp icons, 240 dp with labels while it has
  focus). Back on Home focuses it, then asks to exit.
- `src/tv/`: focus and remote helpers on react-native-tvos APIs that
  react-native's types lack: `FocusRow` (focus memory per row),
  `FocusTrap`, `useBackHandler`, `useRemote`, `requestFocus`.
- `src/home/`, `src/Page.tsx`: Home's hero and rows, and the screen frame
  with the overscan-safe margins (`tv` in `@playarr/theme`).
- Shared ten-foot pieces (`Dialog`, `SidePanel`, `QrCode`, `Keyboard`,
  `CodePad`, `FocusGrid`) are in `@playarr/ui-native`.

Every native module the TV or a shared package imports must be a direct
dependency here and listed in `SINGLETONS` in `metro.config.js`, or the
phone's copy (built against react-native 0.88.2) loads and crashes.

## Building on Windows

Two things can stop the native build on Windows:

- **`ninja: error: manifest 'build.ninja' still dirty after 100 tries`.**
  The C++ libraries (Reanimated, Worklets) build inside pnpm's store, where
  paths pass 260 characters, and the ninja that comes with Android's
  CMake 3.22 can't open them. Use a CMake 3.31 or later and ninja 1.12 or
  later (Visual Studio's Build Tools include one), with long paths turned on
  in Windows, and point Gradle at that CMake in `android/local.properties`
  (run `prebuild` first; `--clean` removes it):

  ```properties
  cmake.dir=C\:\\Program Files\\CMake
  ```

  Then put the folder with `ninja.exe` on `PATH` for the build.

- **`java.io.IOException: Unable to establish loopback connection`.**
  Java couldn't create its internal socket in the temp folder. Point it at a
  short folder:

  ```sh
  JAVA_TOOL_OPTIONS="-Djdk.net.unixdomain.tmpdir=D:\tmp -Djava.io.tmpdir=D:\tmp"
  ```
