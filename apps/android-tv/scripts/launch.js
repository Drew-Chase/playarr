// Opens the installed dev client on Metro (localhost:8081 through adb
// reverse, with the backend on 8080 too) with the dev menu's floating button
// and onboarding off, so screenshots and D-pad tests see only the app. The
// dev menu still opens from the remote's Menu key or `adb shell input
// keyevent 82`.
const {execFileSync} = require("child_process");
const {sdkTool} = require("../plugins/androidSdk");
const {expo} = require("../app.json");

const adb = sdkTool("adb");
const metro = process.env.RCT_METRO_PORT || "8081";
const run = (...args) => execFileSync(adb, args, {stdio: "inherit"});

run("reverse", `tcp:${metro}`, `tcp:${metro}`);
run("reverse", "tcp:8080", "tcp:8080");
const url = `exp+${expo.slug}://expo-development-client/?url=${encodeURIComponent(`http://localhost:${metro}`)}`
    + "&__expo_disable_fab=1&__expo_disable_onboarding=1";
// adb shell hands the command to the device's shell, where an unquoted & would end it
run("shell", "am", "start", "-a", "android.intent.action.VIEW", "-d", `'${url}'`, expo.android.package);
