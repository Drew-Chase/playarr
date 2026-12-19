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
just tv launch          # open the installed dev client on Metro (starting the TV emulator when nothing is connected)
```

With no device connected, `launch` starts the `Playarr_TV` emulator (or the
one `PLAYARR_TV_AVD` names) and waits for it to boot; with several connected
it uses the TV among them, or `ANDROID_SERIAL`. It then runs `adb reverse` for Metro (8081) and the backend (8080), so the
emulator reaches both as `localhost`, then opens the app with
`__expo_disable_fab=1` and `__expo_disable_onboarding=1`: screenshots and
D-pad tests see only the app. The dev menu still opens with the remote's
Menu key or `adb shell input keyevent 82`.

### On a real TV

`just tv-device <address>` runs the app on a TV on your network rather than
an emulator. It connects `adb` to the TV, waits while the TV asks to allow
debugging from this computer, then builds, installs and opens the dev client
there, with Metro. The TV reaches Metro at this computer's network address,
so both must be on the same network.

Turn on debugging on the TV first:

1. **Settings › System › About** (on older TVs **Device Preferences ›
   About**): select **Build** seven times to turn on Developer options.
2. In **Developer options**, turn on **USB debugging**, and **Network
   debugging** if the TV has it. Its address is under **Settings › Network &
   Internet**.
3. Newer Google TVs have **Wireless debugging** instead, on its own port.
   Turn it on, choose **Pair device with pairing code**, run
   `adb pair <address>:<pairing port> <code>` once, then give the address
   and port that Wireless debugging shows.

```sh
just tv-device 192.168.1.50          # Network debugging (port 5555)
just tv-device 192.168.1.50:37045    # Wireless debugging, on the port the TV shows
```

To try the app without building it, install the release's
`playarr-<version>-android-tv.apk` instead: `adb install` it once `adb` is
connected, or open it on the TV from a file manager.

`android/` is generated and not committed; `prebuild` recreates it from
`app.json`. Every script sets `EXPO_TV=1`; a prebuild without it makes a
phone app.

Gradle needs to know where the Android SDK is. `prebuild` writes it to
`android/local.properties` (`plugins/withAndroidSdk.js`): from
`ANDROID_HOME` (or `ANDROID_SDK_ROOT`) when set, else Android Studio's
default folder (`~/Android/Sdk` on Linux, `~/Library/Android/sdk` on macOS,
`%LOCALAPPDATA%\Android\Sdk` on Windows). Nothing needs exporting when the
SDK is in the default place; an `sdk.dir` already in the file is kept.

## How it is laid out

- `app/`: the routes (Expo Router). `_layout.tsx` has the providers in the
  phone's order (no push), the top bar and the sign-in guards; signed out,
  the TV opens `/connect`, which can show Home with sample titles (and the
  whole bar with sample libraries and counts). `index.tsx` is Home; the other
  destinations are placeholders for now.
- `src/nav/`: the top bar, laid out like the web's (`TopBar.tsx`: logo, the
  centred pills, then dashboard, Search, Downloads and the user menu), its
  data from the server or the samples (`data.ts`), and its focus model
  (`NavProvider.tsx`). Top-level screens (`TOP_LEVEL`) have the bar; screens
  pushed over them hide it. On a top-level screen Back puts focus on the
  bar's entry for that screen and Down goes back to exactly the view that
  had focus; Back again goes Home, and on Home asks to exit. Each screen
  keeps its last focused views (`NavScreen`, the Stack's `screenLayout`),
  and coming back to a screen by Back from one pushed over it refocuses its
  view.
- `src/tv/`: focus and remote helpers on react-native-tvos APIs that
  react-native's types lack: `FocusRow` (focus memory per row),
  `FocusGuide` (a guide with a ref, and `focusTags`), `FocusTrap`,
  `useBackHandler`, `useRemote`, `requestFocus`.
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

## Setting a TV up from the phone

The connect screen shows a QR code for the phone app, so nobody types the
server's address on the TV. While that screen is open, the TV runs a small
HTTP server on its network address (`modules/setup-server`, a local Expo
module in Kotlin) and the QR code holds
`playarr://pair?tv=<address:port>&key=<one-time key>`. The phone app, signed
in, scans it (More › Sign in a TV) and posts its own server's address to the
TV's `/setup`. The TV checks the key, connects to that server, goes on to
sign-in, and answers with its pairing code, which the phone then approves as
usual (`src/signin/phoneSetup.ts`, `apps/mobile/app/pair.tsx`). The token
comes from the Playarr server, as in any pairing: nothing secret passes
between the phone and the TV, and only someone who can see the TV's screen
has the key. The phone and TV must be on the same network.

The module is native code: a dev client built before it was added shows no QR
code until it is rebuilt (`just tv android`).
