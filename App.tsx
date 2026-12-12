import { useCallback, useState } from "react";
import {
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from "react-native";

import MyuAlarm, { isNativeAvailable } from "./modules/myu-alarm";
import type { AlarmState, PermissionState } from "./modules/myu-alarm";
import {
  clampSettings,
  DEFAULT_SETTINGS,
  FADE_OPTIONS,
  formatDateTime,
  nextTriggerMillis,
} from "./src/alarmSettings";
import type { AlarmSettings, VibPattern } from "./src/alarmSettings";

const PATTERN_LABELS = ["一定", "短いパルス", "強弱の波"] as const;

function Chip(props: { label: string; selected: boolean; onPress: () => void }) {
  return (
    <Pressable
      onPress={props.onPress}
      style={[styles.chip, props.selected ? styles.chipSelected : null]}
    >
      <Text style={[styles.chipText, props.selected ? styles.chipTextSelected : null]}>
        {props.label}
      </Text>
    </Pressable>
  );
}

function ActionButton(props: { label: string; onPress: () => void; danger?: boolean }) {
  return (
    <Pressable
      onPress={props.onPress}
      style={[styles.button, props.danger ? styles.buttonDanger : null]}
    >
      <Text style={styles.buttonText}>{props.label}</Text>
    </Pressable>
  );
}

export default function App() {
  const [settings, setSettings] = useState<AlarmSettings>(() =>
    MyuAlarm ? clampSettings(MyuAlarm.getSettings()) : DEFAULT_SETTINGS,
  );
  const [state, setState] = useState<AlarmState | null>(() => MyuAlarm?.getState() ?? null);
  const [perms, setPerms] = useState<PermissionState | null>(
    () => MyuAlarm?.getPermissions() ?? null,
  );
  const [hour, setHour] = useState("7");
  const [minute, setMinute] = useState("30");

  const refresh = useCallback(() => {
    if (!MyuAlarm) return;
    setSettings(clampSettings(MyuAlarm.getSettings()));
    setState(MyuAlarm.getState());
    setPerms(MyuAlarm.getPermissions());
  }, []);

  const update = useCallback(
    (patch: Partial<AlarmSettings>) => {
      const next = clampSettings({ ...settings, ...patch });
      setSettings(next);
      MyuAlarm?.setSettings(next);
    },
    [settings],
  );

  const requireNative = useCallback((): boolean => {
    if (isNativeAvailable) return true;
    Alert.alert(
      "ネイティブモジュールがありません",
      "アラーム本体は開発ビルド（expo run:android / EAS development build）でのみ動きます。Expo GoやWebプレビューでは設定画面だけ表示されます。",
    );
    return false;
  }, []);

  const schedule = useCallback(() => {
    if (!requireNative() || !MyuAlarm) return;
    const h = Math.max(0, Math.min(23, Number.parseInt(hour, 10) || 0));
    const m = Math.max(0, Math.min(59, Number.parseInt(minute, 10) || 0));
    const at = nextTriggerMillis(h, m);
    MyuAlarm.scheduleAlarm(at);
    refresh();
    Alert.alert("セットした", `次回アラーム: ${formatDateTime(at)}`);
  }, [hour, minute, refresh, requireNative]);

  return (
    <ScrollView style={styles.root} contentContainerStyle={styles.content}>
      <Text style={styles.title}>みゅアラーム</Text>
      <Text style={styles.sub}>
        起きた自撮りをみゅが判定して、合格コードを入れるまで鳴り続ける。
      </Text>
      {!isNativeAvailable ? (
        <Text style={styles.warn}>
          ネイティブモジュール未接続（Web / Expo Go
          プレビュー）。アラームは開発ビルドでのみ鳴ります。
        </Text>
      ) : null}

      <Text style={styles.heading}>起床時刻</Text>
      <View style={styles.row}>
        <TextInput
          style={styles.timeInput}
          keyboardType="number-pad"
          maxLength={2}
          value={hour}
          onChangeText={setHour}
        />
        <Text style={styles.colon}>:</Text>
        <TextInput
          style={styles.timeInput}
          keyboardType="number-pad"
          maxLength={2}
          value={minute}
          onChangeText={setMinute}
        />
      </View>
      <Text style={styles.note}>
        次回アラーム: {state ? formatDateTime(state.nextAlarmMillis) : "—"}
      </Text>
      <ActionButton label="この時刻にセット" onPress={schedule} />
      <ActionButton
        label="1分後にテスト鳴動"
        onPress={() => {
          if (requireNative()) {
            MyuAlarm?.scheduleTest();
            refresh();
          }
        }}
      />
      <ActionButton
        label="アラーム取消"
        danger
        onPress={() => {
          MyuAlarm?.cancelAlarm();
          refresh();
        }}
      />

      <Text style={styles.heading}>フェードイン</Text>
      <View style={styles.row}>
        {FADE_OPTIONS.map((sec) => (
          <Chip
            key={sec}
            label={sec >= 60 ? `${sec / 60}分` : `${sec}秒`}
            selected={settings.fadeSec === sec}
            onPress={() => update({ fadeSec: sec })}
          />
        ))}
      </View>

      <Text style={styles.heading}>バイブの強さ: {settings.vibAmp}</Text>
      <View style={styles.row}>
        {[50, 100, 150, 200, 255].map((amp) => (
          <Chip
            key={amp}
            label={String(amp)}
            selected={settings.vibAmp === amp}
            onPress={() => update({ vibAmp: amp })}
          />
        ))}
      </View>
      <Text style={styles.heading}>バイブのパターン</Text>
      <View style={styles.row}>
        {PATTERN_LABELS.map((label, i) => (
          <Chip
            key={label}
            label={label}
            selected={settings.vibPattern === i}
            onPress={() => update({ vibPattern: i as VibPattern })}
          />
        ))}
      </View>

      <Text style={styles.heading}>イヤホン</Text>
      <View style={styles.switchRow}>
        <Text style={styles.label}>イヤホン接続時はイヤホン内のみで鳴らす</Text>
        <Switch value={settings.earphoneOnly} onValueChange={(v) => update({ earphoneOnly: v })} />
      </View>
      <Text style={styles.note}>イヤホンが無いとき</Text>
      <View style={styles.row}>
        <Chip
          label="本体スピーカー"
          selected={settings.noEarphone === 0}
          onPress={() => update({ noEarphone: 0 })}
        />
        <Chip
          label="バイブのみ"
          selected={settings.noEarphone === 1}
          onPress={() => update({ noEarphone: 1 })}
        />
      </View>

      <Text style={styles.heading}>権限チェック</Text>
      <Text style={styles.note}>
        {perms
          ? [
              `通知: ${perms.notifications ? "OK" : "未許可"}`,
              `正確なアラーム: ${perms.exactAlarm ? "OK" : "未許可"}`,
              `全画面表示: ${perms.fullScreenIntent ? "OK" : "未許可"}`,
              `バッテリー最適化除外: ${perms.batteryOptimizationIgnored ? "OK" : "未除外"}`,
            ].join("\n")
          : "ネイティブモジュール接続時に表示されます"}
      </Text>
      <ActionButton label="通知設定を開く" onPress={() => MyuAlarm?.openNotificationSettings()} />
      <ActionButton
        label="正確なアラーム設定を開く"
        onPress={() => MyuAlarm?.openExactAlarmSettings()}
      />
      <ActionButton
        label="全画面表示の許可設定を開く"
        onPress={() => MyuAlarm?.openFullScreenIntentSettings()}
      />
      <ActionButton
        label="バッテリー最適化の除外をリクエスト"
        onPress={() => MyuAlarm?.requestBatteryOptimizationExemption()}
      />
      <ActionButton
        label="アプリ設定を開く（Xiaomi自動起動はここから）"
        onPress={() => MyuAlarm?.openAppSettings()}
      />
      <ActionButton label="状態を再読み込み" onPress={refresh} />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: "#111111" },
  content: { padding: 20, paddingBottom: 48 },
  title: { color: "#ffffff", fontSize: 32, fontWeight: "700" },
  sub: { color: "#bbbbbb", fontSize: 14, marginTop: 6, marginBottom: 12 },
  warn: { color: "#ffd166", fontSize: 13, marginBottom: 12 },
  heading: { color: "#ffffff", fontSize: 18, fontWeight: "600", marginTop: 24, marginBottom: 10 },
  note: { color: "#bbbbbb", fontSize: 14, marginVertical: 8, lineHeight: 22 },
  label: { color: "#eeeeee", fontSize: 15, flex: 1, paddingRight: 12 },
  row: { flexDirection: "row", flexWrap: "wrap", gap: 8, alignItems: "center" },
  switchRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  timeInput: {
    backgroundColor: "#222222",
    color: "#ffffff",
    fontSize: 36,
    textAlign: "center",
    width: 84,
    paddingVertical: 8,
    borderRadius: 10,
  },
  colon: { color: "#ffffff", fontSize: 32 },
  chip: {
    borderColor: "#555555",
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  chipSelected: { backgroundColor: "#ffd166", borderColor: "#ffd166" },
  chipText: { color: "#eeeeee", fontSize: 15 },
  chipTextSelected: { color: "#111111", fontWeight: "700" },
  button: {
    backgroundColor: "#2b2b2b",
    borderRadius: 10,
    paddingVertical: 13,
    paddingHorizontal: 16,
    marginTop: 10,
  },
  buttonDanger: { backgroundColor: "#4a1f1f" },
  buttonText: { color: "#ffffff", fontSize: 16, textAlign: "center" },
});
