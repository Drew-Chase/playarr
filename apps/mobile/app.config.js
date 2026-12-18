// The app's config is app.json; this adds what depends on the build machine.
//
// - google-services.json (Firebase, for Android push) is each fork's own and
//   isn't checked in. It is used when it is there, next to this file or where
//   GOOGLE_SERVICES_JSON points, and left out otherwise so builds without it
//   still work; push then says it isn't set up in that build.
// - EAS_PROJECT_ID is the Expo project push tokens are issued for
//   (extra.eas.projectId). Without it the app can't get a push token either.
const fs = require("fs");
const path = require("path");

module.exports = ({config}) => {
    // A relative GOOGLE_SERVICES_JSON is taken from this folder, for the check and for the build alike.
    const googleServices = path.resolve(__dirname, process.env.GOOGLE_SERVICES_JSON || "google-services.json");
    const projectId = process.env.EAS_PROJECT_ID;
    return {
        ...config,
        android: {
            ...config.android,
            ...(fs.existsSync(googleServices) ? {googleServicesFile: googleServices} : {}),
        },
        extra: {
            ...config.extra,
            ...(projectId ? {eas: {...config.extra?.eas, projectId}} : {}),
        },
    };
};
