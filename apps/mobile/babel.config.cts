// Babel is Metro's transformer pipeline for Expo native targets:
// babel-preset-expo (JSX/TS), NativeWind className transform, and
// Reanimated/Worklets all ship as Babel plugins. Vite cannot replace
// Metro for native bundles (see docs/adr-0001-monorepo-typescript.md).
interface BabelApi {
  cache: (enabled: boolean) => void;
}

export default function babelConfig(api: BabelApi) {
  api.cache(true);
  return {
    presets: [["babel-preset-expo", { jsxImportSource: "nativewind" }], "nativewind/babel"],
  };
}
