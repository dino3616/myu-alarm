// Metro is the bundler for Expo native (Android/iOS) targets.
// Vite (vite-plus) serves the web preview and tooling only; it does
// not replace Metro for native bundles. See docs/adr-0001.
import path from "node:path";

import { getDefaultConfig } from "expo/metro-config";
import { withNativeWind } from "nativewind/metro";

const projectRoot = __dirname;
const workspaceRoot = path.resolve(projectRoot, "../..");

const config = getDefaultConfig(projectRoot);

// Monorepo: watch the workspace root so packages/shared changes are
// picked up, and resolve modules from both app and root node_modules.
config.watchFolders = [workspaceRoot];
config.resolver.nodeModulesPaths = [
  path.resolve(projectRoot, "node_modules"),
  path.resolve(workspaceRoot, "node_modules"),
];

// Expo's Metro config type and nativewind's expected type disagree on
// file-map internals; the runtime object is the same config.
export default withNativeWind(config as never, { input: "./global.css" } as never);
