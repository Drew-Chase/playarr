// Builds the dev client and runs it on a real TV over the network:
//   node scripts/device.js <address>[:port] [more expo run:android options]
// It connects adb to the TV (port 5555 unless given), waits while the TV asks
// to allow debugging, then hands that TV to `expo run:android --device`, so
// Expo never starts an emulator in its place. Metro starts with it, and the
// TV reaches Metro on this computer's network address, so the two must be on
// the same network.
const {execFileSync, spawnSync} = require("child_process");
const {sdkDir, sdkTool} = require("../plugins/androidSdk");

const adb = sdkTool("adb");
const [address, ...rest] = process.argv.slice(2);
if (!address) {
    console.error("Usage: just tv-device <tv-address>[:port]   (for example 192.168.1.50, or 192.168.1.50:37045 for wireless debugging)");
    process.exit(1);
}
// IPv6 addresses come bracketed ([fe80::1]:5555); a bare one gets the port added the same way
const serial = /:\d+$/.test(address) && (!address.includes("::") || address.startsWith("[")) ? address : `${address.includes(":") ? `[${address}]` : address}:5555`;

// connect waits a long time on an address that doesn't answer, so every call is cut short
const adbOut = (...args) => {
    try {
        return execFileSync(adb, args, {encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 15_000}).trim();
    } catch (e) {
        return `${e.stdout ?? ""}${e.stderr ?? ""}`.trim() || String(e.message);
    }
};
/** The TV's state in `adb devices`: device, unauthorized, offline, or undefined when it isn't listed. */
const state = () => adbOut("devices").split("\n").map(l => l.trim().split(/\s+/)).find(([s]) => s === serial)?.[1];
const sleep = ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

if (state() !== "device") {
    // A stale entry (the TV slept or changed address) makes connect report "already connected" to nothing
    if (state()) adbOut("disconnect", serial);
    const said = adbOut("connect", serial);
    console.log(said);
    if (/fail|refused|unable|cannot|timed out|ETIMEDOUT|no route/i.test(said)) {
        console.error([
            `Couldn't reach the TV at ${serial}. On the TV:`,
            "  1. Settings › System › About (or Device Preferences › About): select Build seven times to turn on Developer options.",
            "  2. Developer options: turn on USB debugging, and Network debugging if the TV has it.",
            "  3. Newer Google TVs have Wireless debugging instead: turn it on, choose Pair device with pairing code, run",
            "       adb pair <address>:<pairing port> <code>",
            "     then run this again with the address and port Wireless debugging shows.",
            "The TV's address is under Settings › Network & Internet, on the network it uses.",
        ].join("\n"));
        process.exit(1);
    }
}

// The first time, the TV asks whether to allow debugging from this computer
let told = false;
for (let waited = 0; state() !== "device"; waited += 1000) {
    if (waited >= 120_000) {
        console.error(`The TV at ${serial} is "${state() ?? "gone"}" after two minutes. Allow debugging on the TV, then run this again.`);
        process.exit(1);
    }
    if (!told && state() === "unauthorized") {
        console.log("Allow debugging on the TV (tick Always allow from this computer)…");
        told = true;
    }
    sleep(1000);
}
console.log(`Connected to ${adbOut("-s", serial, "shell", "getprop", "ro.product.model") || serial}.`);

// expo's own CLI through node, which works the same in every shell (no .cmd shims on Windows)
const expo = require.resolve("expo/bin/cli");
const run = spawnSync(process.execPath, [expo, "run:android", "--device", serial, ...rest], {
    stdio: "inherit",
    // Gradle finds the SDK even when android/local.properties is missing (it is written only by a prebuild)
    env: {...process.env, EXPO_TV: "1", ...(sdkDir() && !process.env.ANDROID_HOME ? {ANDROID_HOME: sdkDir()} : {})},
});
process.exit(run.status ?? 1);
