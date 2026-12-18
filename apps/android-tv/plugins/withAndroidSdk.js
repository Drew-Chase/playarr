// A config plugin: at prebuild, write sdk.dir into android/local.properties,
// so a clean `prebuild` and `run:android` build without ANDROID_HOME set
// (Gradle needs one or the other). The folder comes from ANDROID_HOME, or
// Android Studio's default; an sdk.dir already in the file is kept.
const fs = require("fs");
const path = require("path");
const {withDangerousMod} = require("expo/config-plugins");
const {sdkDir} = require("./androidSdk");

/** local.properties is a Java properties file: backslashes and colons are escaped (C\:\\Users\\…). */
const escape = value => value.replace(/\\/g, "\\\\").replace(/:/g, "\\:");

module.exports = function withAndroidSdk(config) {
    return withDangerousMod(config, ["android", async cfg => {
        const file = path.join(cfg.modRequest.platformProjectRoot, "local.properties");
        const existing = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
        if (/^\s*sdk\.dir\s*=/m.test(existing)) return cfg;
        const dir = sdkDir();
        if (!dir) {
            console.warn("withAndroidSdk: no Android SDK found. Set ANDROID_HOME, or add sdk.dir to android/local.properties.");
            return cfg;
        }
        const sep = existing && !existing.endsWith("\n") ? "\n" : "";
        fs.writeFileSync(file, `${existing}${sep}sdk.dir=${escape(dir)}\n`);
        return cfg;
    }]);
};
