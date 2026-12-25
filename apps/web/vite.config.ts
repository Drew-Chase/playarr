import {createServer} from "node:net";
import {defineConfig} from "vite";
import react from "@vitejs/plugin-react";

/**
 * The first port from `from` up that nothing listens on. The dev server takes
 * 3000 when it can; with another project's dev server already there it moves
 * up instead of failing. The backend reads the port from Vite's output, and
 * hot reload has to be told the same one, so it is settled here.
 */
function freePort(from: number): Promise<number> {
    return new Promise((resolve, reject) => {
        if (from > 3100) return reject(new Error("No free port for Vite between 3000 and 3100"));
        const probe = createServer();
        probe.once("error", () => resolve(freePort(from + 1)));
        probe.once("listening", () => probe.close(() => resolve(from)));
        probe.listen(from);
    });
}

export default defineConfig(async ({command}) => {
    const port = command === "serve" ? await freePort(3000) : 3000;
    return {
        plugins: [react()],
        esbuild: {
            legalComments: "none",
            supported: {
                "top-level-await": true // browsers can handle top-level-await features
            }
        },
        clearScreen: false,
        server: {
            host: true,
            port,
            strictPort: true,
            allowedHosts: ["playarr.dclabs.app"],
            hmr: {
                protocol: "ws",
                host: "localhost",
                port,
                clientPort: port,
                overlay: true
            },
            watch: {
                ignored: ["**/src-*/**"]
            }
        },
        build: {
            // The server embeds the bundle from the repository's target/wwwroot.
            outDir: "../../target/wwwroot",
            emptyOutDir: true
        }
    };
});