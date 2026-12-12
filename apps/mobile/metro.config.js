// Metro is the bundler for the Expo native (Android/iOS) targets.
// Vite (vite-plus) is used for the web preview and tooling only;
// it does not replace Metro for native bundles. See README.md.
const { getDefaultConfig } = require("expo/metro-config");
const { withNativeWind } = require("nativewind/metro");

const config = getDefaultConfig(__dirname);

module.exports = withNativeWind(config, { input: "./global.css" });
