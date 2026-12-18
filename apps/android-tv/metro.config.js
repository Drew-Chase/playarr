// Metro in the pnpm workspace (same as apps/mobile). Expo's defaults already watch the workspace
// root and resolve its packages. The shared packages (packages/ui-native,
// player-native, app-native) have their own node_modules, so packages that
// must exist once (React, React Native, NativeWind's runtime, every native
// module they import) are always resolved from this app. A native module
// imported from a shared package and missing here loads a second copy, which crashes.
// expo-video, expo-secure-store and react-native-zeroconf must be in this
// app's package.json before it imports @playarr/app-native.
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
];
const fromApp = path.join(__dirname, "index.ts");
const upstream = config.resolver.resolveRequest;
config.resolver.resolveRequest = (context, name, platform) => {
    const resolve = upstream ?? context.resolveRequest;
    const single = SINGLETONS.some(s => name === s || name.startsWith(s + "/"));
    return single
        ? resolve({...context, originModulePath: fromApp}, name, platform)
        : resolve(context, name, platform);
};

module.exports = withNativeWind(config, {input: "./global.css"});
