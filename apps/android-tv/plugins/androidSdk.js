// Where the Android SDK is: ANDROID_HOME (or the older ANDROID_SDK_ROOT),
// else where Android Studio installs it on this system. Used by the prebuild
// plugin (withAndroidSdk.js) and the launch script.
const fs = require("fs");
const os = require("os");
const path = require("path");

/** Android Studio's default SDK folder on each system. */
function defaultSdkDir() {
    const home = os.homedir();
    if (process.platform === "win32") return path.join(process.env.LOCALAPPDATA || path.join(home, "AppData", "Local"), "Android", "Sdk");
    if (process.platform === "darwin") return path.join(home, "Library", "Android", "sdk");
    return path.join(home, "Android", "Sdk");
}

/** The SDK folder, or undefined when there is none to be found. */
function sdkDir() {
    const fromEnv = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT;
    if (fromEnv) return fromEnv;
    const guess = defaultSdkDir();
    return fs.existsSync(guess) ? guess : undefined;
}

/** A program from the SDK's platform-tools (adb), or its bare name to find on PATH. */
function sdkTool(name) {
    const dir = sdkDir();
    const exe = process.platform === "win32" ? `${name}.exe` : name;
    const full = dir && path.join(dir, "platform-tools", exe);
    return full && fs.existsSync(full) ? full : name;
}

module.exports = {sdkDir, sdkTool};
