// Writes Expo Router's route types (.expo/types/router.d.ts) from app/, as
// `expo start` does, so `pnpm run typecheck` knows routes added since Metro
// last ran (router.push to a new screen fails the check otherwise). The file
// is generated and ignored by git.
const path = require("path");

const root = path.join(__dirname, "..");
// The copy expo-router itself uses, as the Expo CLI resolves it
const typedRoutes = require.resolve("@expo/router-server/build/typed-routes", {paths: [require.resolve("expo-router/package.json", {paths: [root]})]});
process.env.EXPO_ROUTER_APP_ROOT = path.join(root, "app");
require(typedRoutes).regenerateDeclarations(path.join(root, ".expo", "types"), {});
