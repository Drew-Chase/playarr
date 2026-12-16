# Playarr for Android TV

An Expo app built with [`react-native-tvos`](https://github.com/react-native-tvos/react-native-tvos)
(aliased as `react-native` in `package.json`) and Expo's TV config plugin
(`@react-native-tvos/config-tv`). It uses the shared `@playarr/core`,
`@playarr/theme` and `@playarr/ui-native` packages.

`react-native-tvos` is pinned to `0.88.1-0`: `0.88.2-0` is on npm but its
Android library was never published to Maven Central, so Gradle can't
resolve it.

## Run it

From the repository root:

```sh
just tv                 # Metro, for an installed debug build
just tv prebuild        # generate android/ for TV (Leanback launcher, banner, no touch screen needed)
just tv android         # build, install and start on a running Android TV emulator or device
```

`android/` is generated and not committed; `prebuild` recreates it from
`app.json`.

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
