// The apps run this package outside a browser: fail on browser-only globals.
import fs from "node:fs";
import path from "node:path";

const banned = /\b(window|document|localStorage|sessionStorage|navigator|location)\s*\./;
const problems = [];
function walk(dir) {
    for (const entry of fs.readdirSync(dir, {withFileTypes: true})) {
        const file = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(file);
        else if (/\.tsx?$/.test(entry.name)) {
            fs.readFileSync(file, "utf8").split(/\r?\n/).forEach((line, i) => {
                const code = line.replace(/\/\/.*$/, "");
                if (banned.test(code)) problems.push(`${file}:${i + 1}: ${line.trim()}`);
            });
        }
    }
}
walk(path.join(import.meta.dirname, "src"));
if (problems.length) {
    console.error("Browser-only globals in @playarr/core (pass them in with configureCore):\n" + problems.join("\n"));
    process.exit(1);
}
