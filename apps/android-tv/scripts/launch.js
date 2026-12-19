// Opens the installed dev client on Metro (localhost:8081 through adb
// reverse, with the backend on 8080 too) with the dev menu's floating button
// and onboarding off, so screenshots and D-pad tests see only the app. The
// dev menu still opens from the remote's Menu key or `adb shell input
// keyevent 82`.
//
// With no TV connected it starts the TV emulator first (Playarr_TV, or the
// one named in PLAYARR_TV_AVD) and waits for it to boot. With several devices
// connected it picks the TV among them; ANDROID_SERIAL picks one outright.
const {execFileSync, spawn} = require("child_process");
const path = require("path");
const fs = require("fs");
const {sdkDir, sdkTool} = require("../plugins/androidSdk");
const {expo} = require("../app.json");

const adb = sdkTool("adb");
const metro = process.env.RCT_METRO_PORT || "8081";
const AVD = process.env.PLAYARR_TV_AVD || "Playarr_TV";
const BOOT_TIMEOUT_MS = 180_000;

const out = (...args) => {
    try {
        return execFileSync(adb, args, {encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 15_000}).trim();
    } catch {
        return "";
    }
};
const sleep = ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
/** Serials of the devices adb can use (not offline or unauthorized ones). */
const devices = () => out("devices").split("\n").slice(1).map(l => l.trim().split(/\s+/)).filter(([, s]) => s === "device").map(([d]) => d);
const isTv = serial => out("-s", serial, "shell", "getprop", "ro.build.characteristics").includes("tv");

/** The emulator program, or undefined when the SDK has none. */
function emulatorPath() {
    const dir = sdkDir();
    const exe = path.join(dir ?? "", "emulator", process.platform === "win32" ? "emulator.exe" : "emulator");
    return dir && fs.existsSync(exe) ? exe : undefined;
}

/** Starts the TV emulator in its own window, left running after this script ends, and waits for it to boot. */
function startEmulator() {
    const emulator = emulatorPath();
    if (!emulator) {
        console.error("No device is connected, and the Android emulator isn't installed. Install it with the SDK manager, or connect a TV (just tv-device <address>).");
        process.exit(1);
    }
    const avds = execFileSync(emulator, ["-list-avds"], {encoding: "utf8"}).split(/\r?\n/).map(s => s.trim()).filter(Boolean);
    if (!avds.includes(AVD)) {
        console.error(`No device is connected, and there is no "${AVD}" emulator (found: ${avds.join(", ") || "none"}).`
            + " Create it as AGENTS.md describes, or set PLAYARR_TV_AVD to another TV emulator's name.");
        process.exit(1);
    }
    console.log(`Starting the ${AVD} emulator…`);
    const before = new Set(devices());
    // A cold boot: a saved snapshot from an emulator that was killed can make it quit at start
    const child = spawn(emulator, ["-avd", AVD, "-no-boot-anim", "-gpu", "host", "-no-snapshot-load"], {detached: true, stdio: "ignore"});
    child.unref();
    let exited = false;
    child.on("exit", () => (exited = true));

    for (let waited = 0; waited < BOOT_TIMEOUT_MS; waited += 2000) {
        sleep(2000);
        if (exited) break;
        const serial = devices().find(d => !before.has(d) && d.startsWith("emulator-"));
        if (serial && out("-s", serial, "shell", "getprop", "sys.boot_completed") === "1") {
            console.log("The emulator is ready.");
            return serial;
        }
    }
    console.error(exited
        ? `The ${AVD} emulator closed while starting. Start it by hand to see why: ${emulator} -avd ${AVD}`
        : `The ${AVD} emulator didn't finish booting in ${BOOT_TIMEOUT_MS / 1000} s. Run this again once it shows the TV home screen.`);
    process.exit(1);
}

/** The device to open the app on: ANDROID_SERIAL, the only one connected, the TV among several, or a new emulator. */
function target() {
    if (process.env.ANDROID_SERIAL) return process.env.ANDROID_SERIAL;
    const connected = devices();
    if (connected.length === 1) return connected[0];
    if (connected.length > 1) {
        const tvs = connected.filter(isTv);
        if (tvs.length) return tvs[0];
        console.error(`Several devices are connected and none is a TV (${connected.join(", ")}). Set ANDROID_SERIAL to the one to use.`);
        process.exit(1);
    }
    return startEmulator();
}

const serial = target();
const run = (...args) => execFileSync(adb, ["-s", serial, ...args], {stdio: "inherit"});
const installed = out("-s", serial, "shell", "pm", "list", "packages", expo.android.package).split("\n").some(l => l.trim() === `package:${expo.android.package}`);
if (!installed) {
    console.error(`The dev client isn't installed on ${serial}. Build and install it once with: just tv android`);
    process.exit(1);
}

run("reverse", `tcp:${metro}`, `tcp:${metro}`);
run("reverse", "tcp:8080", "tcp:8080");
const url = `exp+${expo.slug}://expo-development-client/?url=${encodeURIComponent(`http://localhost:${metro}`)}`
    + "&__expo_disable_fab=1&__expo_disable_onboarding=1";
// adb shell hands the command to the device's shell, where an unquoted & would end it
run("shell", "am", "start", "-a", "android.intent.action.VIEW", "-d", `'${url}'`, expo.android.package);
