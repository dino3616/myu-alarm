import { StrictMode, useState } from "react";
import { createRoot } from "react-dom/client";

import { clampSettings, DEFAULT_SETTINGS, FADE_OPTIONS } from "../alarm-settings";
import type { AlarmSettings } from "../alarm-settings";

// Web preview of the settings model only. The alarm itself is native
// (Expo development build); nothing rings from this page.
function Preview() {
  const [settings, setSettings] = useState<AlarmSettings>(DEFAULT_SETTINGS);
  const update = (patch: Partial<AlarmSettings>) =>
    setSettings((s) => clampSettings({ ...s, ...patch }));

  return (
    <main style={{ fontFamily: "sans-serif", padding: 24, maxWidth: 560 }}>
      <h1>みゅアラーム（Webプレビュー）</h1>
      <p>
        設定モデルのプレビューです。アラーム本体はExpo開発ビルドのネイティブモジュールで鳴ります。
      </p>
      <label>
        フェードイン
        <select
          value={settings.fadeSec}
          onChange={(e) => update({ fadeSec: Number(e.target.value) })}
        >
          {FADE_OPTIONS.map((sec) => (
            <option key={sec} value={sec}>
              {sec >= 60 ? `${sec / 60}分` : `${sec}秒`}
            </option>
          ))}
        </select>
      </label>
      <label style={{ display: "block", marginTop: 16 }}>
        バイブの強さ: {settings.vibAmp}
        <input
          type="range"
          min={1}
          max={255}
          value={settings.vibAmp}
          onChange={(e) => update({ vibAmp: Number(e.target.value) })}
        />
      </label>
      <label style={{ display: "block", marginTop: 16 }}>
        <input
          type="checkbox"
          checked={settings.earphoneOnly}
          onChange={(e) => update({ earphoneOnly: e.target.checked })}
        />
        イヤホン接続時はイヤホン内のみで鳴らす
      </label>
      <pre>{JSON.stringify(settings, null, 2)}</pre>
    </main>
  );
}

createRoot(document.getElementById("root") as HTMLElement).render(
  <StrictMode>
    <Preview />
  </StrictMode>,
);
