// Metro in the pnpm workspace (same as apps/mobile). Expo's defaults already watch the workspace
// root and resolve its packages. The shared packages (packages/ui-native,
// player-native, app-native) have their own node_modules, so packages that
// must exist once (React, React Native, NativeWind's runtime, every native
// module they import) are always resolved from this app. A native module
// imported from a shared package and missing here loads a second copy, which crashes.
// Every native module the TV or a shared package imports is therefore a
// direct dependency in this app's package.json and listed here.
// NativeWind turns global.css and the Tailwind classes into styles.
const path = require("path");
const {getDefaultConfig} = require("expo/metro-config");
const {withNativeWind} = require("nativewind/metro");

const config = getDefaultConfig(__dirname);

const SINGLETONS = [
    "react",
    "react-dom",
    "react-native", // react-native-tvos, aliased in package.json
    "react-native-web",
    "react-native-css-interop",
    "react-native-reanimated",
    "react-native-safe-area-context",
    "nativewind",
    "@expo/vector-icons",
    "@tanstack/react-query",
    "react-native-svg",
    "expo-video",
    "expo-secure-store",
    "react-native-zeroconf",
    "expo",
    "expo-router",
    "react-native-screens",
    "expo-linking",
    "expo-constants",
    "expo-splash-screen",
    "expo-device",
    "expo-keep-awake",
    "expo-image",
    "expo-linear-gradient",
];
// Not a dependency of the app itself: resolved from the app's own expo.
// pnpm links packages such as expo-secure-store and expo-device to one copy
// of expo shared by both apps, so the singletons above and these keep each
// app on its own expo and expo-modules-core.
const VIA_EXPO = ["expo-modules-core"];
const fromApp = path.join(__dirname, "index.ts");
const fromExpo = require.resolve("expo/package.json", {paths: [__dirname]});
const upstream = config.resolver.resolveRequest;
config.resolver.resolveRequest = (context, name, platform) => {
    const resolve = upstream ?? context.resolveRequest;
    const is = s => name === s || name.startsWith(s + "/");
    if (SINGLETONS.some(is)) return resolve({...context, originModulePath: fromApp}, name, platform);
    if (VIA_EXPO.some(is)) return resolve({...context, originModulePath: fromExpo}, name, platform);
    return resolve(context, name, platform);
};

module.exports = withNativeWind(config, {input: "./global.css"});
