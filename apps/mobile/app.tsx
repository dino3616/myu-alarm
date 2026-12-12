import * as Notifications from "expo-notifications";
import { useCallback, useEffect, useState } from "react";
import { Alert, Linking, ScrollView, Switch, Text, TextInput, View } from "react-native";

import "./global.css";
import { Button } from "./components/ui/button";
import { Card } from "./components/ui/card";
import { Chip, ChipRow } from "./components/ui/chip";
import { Note, SectionTitle } from "./components/ui/text";
import MyuAlarm, { isNativeAvailable } from "./modules/myu-alarm";
import type { AlarmRecord, AlarmState, PermissionState } from "./modules/myu-alarm";
import {
  clampSettings,
  DEFAULT_SETTINGS,
  FADE_OPTIONS,
  formatDateTime,
  GUARD_INACTIVITY_OPTIONS,
  GUARD_WINDOW_OPTIONS,
  nextTriggerMillis,
} from "./src/alarm-settings";
import type { AlarmSettings, VibPattern } from "./src/alarm-settings";
import { ALARM_STATE_LABELS, alarmTimeLabel, sortAlarms } from "./src/alarms";
import { parseRemoteSet, parseRemoteStop } from "./src/deep-link";

const PATTERN_LABELS = ["一定", "短いパルス", "強弱の波"] as const;

// Remote stop arrives as a push whose data carries the HMAC stop code.
// The app verifies locally; only みゅ (secret holder) can issue it.
Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: false,
    shouldSetBadge: false,
  }),
});

type Phase = "ringing" | "guarding" | "waiting" | "idle";

function phaseOf(state: AlarmState | null, now: number): Phase {
  if (!state) return "idle";
  if (state.sessionId && !state.stopped) return "ringing";
  if (state.guardWatchUntilMillis > now) return "guarding";
  if (state.nextAlarmMillis > now) return "waiting";
  return "idle";
}

const PHASE_META: Record<Phase, { label: string; color: string }> = {
  ringing: { label: "鳴動中・証明待ち", color: "#ff6b6b" },
  guarding: { label: "二度寝監視中", color: "#4ecdc4" },
  waiting: { label: "待機中", color: "#ffd166" },
  idle: { label: "未設定", color: "#888888" },
};

export default function App() {
  const [settings, setSettings] = useState<AlarmSettings>(() =>
    MyuAlarm ? clampSettings(MyuAlarm.getSettings()) : DEFAULT_SETTINGS,
  );
  const [state, setState] = useState<AlarmState | null>(() => MyuAlarm?.getState() ?? null);
  const [alarms, setAlarms] = useState<AlarmRecord[]>(() => MyuAlarm?.getAlarms() ?? []);
  const [perms, setPerms] = useState<PermissionState | null>(
    () => MyuAlarm?.getPermissions() ?? null,
  );
  const [hour, setHour] = useState("7");
  const [minute, setMinute] = useState("30");
  const [stopCode, setStopCode] = useState("");
  const [now, setNow] = useState(() => Date.now());
  const [remote, setRemote] = useState(() =>
    MyuAlarm
      ? MyuAlarm.getRemoteConfig()
      : {
          serverUrl: "",
          deviceToken: "",
          residentEnabled: true,
          lastPollAtMillis: 0,
          lastPollStatus: "",
        },
  );
  const [serverUrlInput, setServerUrlInput] = useState(remote.serverUrl);
  const [deviceTokenInput, setDeviceTokenInput] = useState(remote.deviceToken);

  const refresh = useCallback(() => {
    if (!MyuAlarm) return;
    setSettings(clampSettings(MyuAlarm.getSettings()));
    setState(MyuAlarm.getState());
    setAlarms(MyuAlarm.getAlarms());
    setPerms(MyuAlarm.getPermissions());
  }, []);

  // 状態を定期的に読み直す。どの画面にいても状態と次アクションが見えるように。
  useEffect(() => {
    const native = MyuAlarm;
    if (!native) return;
    const timer = setInterval(() => {
      setState(native.getState());
      setAlarms(native.getAlarms());
      setRemote(native.getRemoteConfig());
      setNow(Date.now());
    }, 2000);
    return () => clearInterval(timer);
  }, []);

  const tryRemoteStop = useCallback(
    (session: string, code: string) => {
      if (!MyuAlarm) return;
      const current = MyuAlarm.getState();
      if (current.sessionId && current.sessionId !== session) return;
      if (MyuAlarm.verifyAndStop(code)) {
        refresh();
        Alert.alert("みゅが止めた", "起床証明合格。おはよう。");
      }
    },
    [refresh],
  );

  // Resident polling (みゅが自律セット) + optional push stop listener.
  // Main remote path is HTTPS long-polling in native code; push is a
  // future option and its token is no longer fetched/displayed.
  useEffect(() => {
    MyuAlarm?.startResident();
    const onData = (data: Record<string, unknown> | undefined) => {
      if (
        data?.type === "stop" &&
        typeof data.session === "string" &&
        typeof data.code === "string"
      ) {
        tryRemoteStop(data.session, data.code);
      }
    };
    const received = Notifications.addNotificationReceivedListener((n) =>
      onData(n.request.content.data as Record<string, unknown>),
    );
    const responded = Notifications.addNotificationResponseReceivedListener((r) =>
      onData(r.notification.request.content.data as Record<string, unknown>),
    );
    return () => {
      received.remove();
      responded.remove();
    };
  }, [tryRemoteStop]);

  // Deep links: myualarm://set?... (遠隔セット) / myualarm://stop?... (遠隔停止)
  useEffect(() => {
    const handle = (url: string | null) => {
      if (!url || !MyuAlarm) return;
      const stop = parseRemoteStop(url);
      if (stop) {
        tryRemoteStop(stop.session, stop.code);
        return;
      }
      const cmd = parseRemoteSet(url);
      if (!cmd) return;
      if (cmd.serverUrl || cmd.deviceToken) {
        MyuAlarm.setRemoteConfig({
          serverUrl: cmd.serverUrl ?? MyuAlarm.getRemoteConfig().serverUrl,
          deviceToken: cmd.deviceToken ?? MyuAlarm.getRemoteConfig().deviceToken,
        });
        setRemote(MyuAlarm.getRemoteConfig());
        setServerUrlInput(MyuAlarm.getRemoteConfig().serverUrl);
        setDeviceTokenInput(MyuAlarm.getRemoteConfig().deviceToken);
        MyuAlarm.startResident();
      }
      setHour(String(cmd.hour));
      setMinute(String(cmd.minute).padStart(2, "0"));
      // fade/guard in the link apply to THIS alarm only; vibe/earphone
      // remain global settings. Adding never overwrites other alarms.
      const merged = clampSettings({ ...clampSettings(MyuAlarm.getSettings()), ...cmd.patch });
      MyuAlarm.setSettings(merged);
      setSettings(merged);
      MyuAlarm.addAlarm({
        hour: cmd.hour,
        minute: cmd.minute,
        fadeSec: merged.fadeSec,
        guardEnabled: merged.guardEnabled,
        guardWindowMin: merged.guardWindowMin,
        guardInactivityMin: merged.guardInactivityMin,
        source: "deep-link",
      });
      const at = nextTriggerMillis(cmd.hour, cmd.minute);
      refresh();
      Alert.alert("アラームを追加", `${formatDateTime(at)} に追加した（既存はそのまま）`);
    };
    Linking.getInitialURL()
      .then(handle)
      .catch(() => {});
    const sub = Linking.addEventListener("url", (e) => handle(e.url));
    return () => sub.remove();
  }, [refresh, tryRemoteStop]);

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
    MyuAlarm.addAlarm({
      hour: h,
      minute: m,
      fadeSec: settings.fadeSec,
      guardEnabled: settings.guardEnabled,
      guardWindowMin: settings.guardWindowMin,
      guardInactivityMin: settings.guardInactivityMin,
      source: "manual",
    });
    refresh();
    Alert.alert("アラームを追加", `${formatDateTime(at)} に追加した`);
  }, [hour, minute, refresh, requireNative, settings]);

  const phase = phaseOf(state, now);
  const meta = PHASE_META[phase];
  const permsMissing =
    perms &&
    (!perms.notifications ||
      !perms.exactAlarm ||
      !perms.fullScreenIntent ||
      !perms.batteryOptimizationIgnored);

  return (
    <ScrollView className="flex-1 bg-ink" contentContainerClassName="p-5 pb-12">
      <Text className="text-[32px] font-bold text-white">みゅアラーム</Text>
      <Note>ベッドから抜け出した写真をみゅに送ると、みゅが遠隔で止める。</Note>
      {!isNativeAvailable ? (
        <Text className="mb-3 text-[13px] text-myu">
          ネイティブモジュール未接続（Web / Expo Go
          プレビュー）。アラームは開発ビルドでのみ鳴ります。
        </Text>
      ) : null}

      {/* 状態カード: 常に先頭。状態と次に起きることだけを大きく出す */}
      <Card accent={meta.color}>
        <Text className="text-[28px] font-bold" style={{ color: meta.color }}>
          {meta.label}
        </Text>
        {phase === "ringing" && state ? (
          <>
            <Note>ベッドから抜け出した写真と、このセッションIDをみゅに送って。</Note>
            <Text className="my-1 text-[44px] font-bold tracking-[4px] text-myu">
              {state.sessionId}
            </Text>
            <Note>合格したらみゅが遠隔で止める。届かないときだけ下で手入力。</Note>
            <TextInput
              className="mt-2 rounded-xl bg-raised py-3 text-center text-2xl tracking-[6px] text-white"
              keyboardType="number-pad"
              maxLength={6}
              placeholder="停止コード（6桁）"
              placeholderTextColor="#777777"
              value={stopCode}
              onChangeText={setStopCode}
            />
            <Button
              label="コードで停止"
              onPress={() => {
                if (!requireNative() || !MyuAlarm) return;
                if (MyuAlarm.verifyAndStop(stopCode.trim())) {
                  setStopCode("");
                  refresh();
                  Alert.alert("止まった", "起床証明合格。おはよう。");
                } else {
                  Alert.alert("コードが違う", "鳴り続けるよ。写真とセッションIDをみゅに送って。");
                }
              }}
            />
          </>
        ) : null}
        {phase === "guarding" && state ? (
          <>
            <Note>
              {formatDateTime(state.guardWatchUntilMillis)} まで監視中。スマホ操作が
              {settings.guardInactivityMin}分観測できないと、もう一度鳴る。
            </Note>
            {settings.guardConfirmMode === 0 ? (
              <Button
                label="起きてる（監視を解除）"
                variant="primary"
                onPress={() => {
                  MyuAlarm?.confirmAwake();
                  refresh();
                }}
              />
            ) : (
              <Note>厳格モード: 無活動が続くと再証明が必要。</Note>
            )}
          </>
        ) : null}
        {phase === "waiting" && state ? (
          <Note>
            次のアラーム: {formatDateTime(state.nextAlarmMillis)}
            {alarms.filter((a) => a.enabled && a.state === "waiting").length > 1
              ? `（ほか ${alarms.filter((a) => a.enabled && a.state === "waiting").length - 1} 件待機中）`
              : ""}
          </Note>
        ) : null}
        {phase === "idle" ? <Note>起床時刻をセットするか、みゅに任せて。</Note> : null}
        {permsMissing ? (
          <Text className="mt-2 text-[15px] font-semibold text-ring">
            権限が足りない。このままだと鳴らない可能性がある。下の権限チェックを確認して。
          </Text>
        ) : null}
      </Card>

      {/* Alarm オブジェクト（複数） */}
      <SectionTitle>アラーム</SectionTitle>
      {alarms.length === 0 ? <Note>アラームはまだない。下で追加するか、みゅに任せて。</Note> : null}
      {sortAlarms(alarms).map((a) => (
        <Card key={a.id}>
          <View className="flex-row items-center justify-between">
            <Text
              className={`text-[36px] font-bold ${a.enabled ? "text-white" : "text-faint"}`}
            >
              {alarmTimeLabel(a)}
            </Text>
            {a.state === "waiting" ? (
              <Switch
                value={a.enabled}
                onValueChange={(v) => {
                  MyuAlarm?.setAlarmEnabled(a.id, v);
                  refresh();
                }}
              />
            ) : null}
          </View>
          <Note>
            {ALARM_STATE_LABELS[a.state]}
            {a.state === "waiting" ? ` ・ 次回 ${formatDateTime(a.triggerAtMillis)}` : ""}
            {` ・ フェード${a.fadeSec}秒`}
            {a.guardEnabled
              ? ` ・ ガード${a.guardWindowMin}分/${a.guardInactivityMin}分`
              : " ・ ガードなし"}
            {a.source === "remote" ? " ・ みゅがセット" : ""}
          </Note>
          {a.state !== "ringing" ? (
            <Button
              label="このアラームを削除"
              variant="danger"
              onPress={() => {
                MyuAlarm?.deleteAlarm(a.id);
                refresh();
              }}
            />
          ) : null}
        </Card>
      ))}
      <Note>新しいアラームを追加（既存のアラームはそのまま残る）</Note>
      <View className="flex-row items-center gap-2">
        <TextInput
          className="w-[84px] rounded-xl bg-raised py-2 text-center text-4xl text-white"
          keyboardType="number-pad"
          maxLength={2}
          value={hour}
          onChangeText={setHour}
        />
        <Text className="text-[32px] text-white">:</Text>
        <TextInput
          className="w-[84px] rounded-xl bg-raised py-2 text-center text-4xl text-white"
          keyboardType="number-pad"
          maxLength={2}
          value={minute}
          onChangeText={setMinute}
        />
      </View>
      <Button label="この時刻にアラームを追加" variant="primary" onPress={schedule} />
      <Button
        label="1分後にテスト鳴動"
        onPress={() => {
          if (requireNative()) {
            MyuAlarm?.scheduleTest();
            refresh();
          }
        }}
      />

      {/* Guard オブジェクト */}
      <SectionTitle>二度寝ガード</SectionTitle>
      <Note>
        起床証明の後、スマホが実際に操作されているか監視する。操作が観測できないまま無活動が続くと二度寝の疑いで再鳴動し、再証明が必要。監視ウィンドウを活動ありで乗り切ったら起床完了。
      </Note>
      <View className="flex-row items-center justify-between">
        <Text className="flex-1 pr-3 text-[15px] text-foreground">二度寝ガード有効</Text>
        <Switch value={settings.guardEnabled} onValueChange={(v) => update({ guardEnabled: v })} />
      </View>
      <Note>監視ウィンドウ</Note>
      <ChipRow>
        {GUARD_WINDOW_OPTIONS.map((min) => (
          <Chip
            key={min}
            label={`${min}分`}
            selected={settings.guardWindowMin === min}
            onPress={() => update({ guardWindowMin: min })}
          />
        ))}
      </ChipRow>
      <Note>無活動の閾値</Note>
      <ChipRow>
        {GUARD_INACTIVITY_OPTIONS.map((min) => (
          <Chip
            key={min}
            label={`${min}分`}
            selected={settings.guardInactivityMin === min}
            onPress={() => update({ guardInactivityMin: min })}
          />
        ))}
      </ChipRow>
      <Note>確認方式</Note>
      <ChipRow>
        <Chip
          label="「起きてる」ボタンで解除"
          selected={settings.guardConfirmMode === 0}
          onPress={() => update({ guardConfirmMode: 0 })}
        />
        <Chip
          label="厳格（再証明のみ）"
          selected={settings.guardConfirmMode === 1}
          onPress={() => update({ guardConfirmMode: 1 })}
        />
      </ChipRow>

      {/* Settings オブジェクト */}
      <SectionTitle>鳴り方</SectionTitle>
      <Note>フェードイン</Note>
      <ChipRow>
        {FADE_OPTIONS.map((sec) => (
          <Chip
            key={sec}
            label={sec >= 60 ? `${sec / 60}分` : `${sec}秒`}
            selected={settings.fadeSec === sec}
            onPress={() => update({ fadeSec: sec })}
          />
        ))}
      </ChipRow>
      <Note>バイブの強さ: {settings.vibAmp}</Note>
      <ChipRow>
        {[50, 100, 150, 200, 255].map((amp) => (
          <Chip
            key={amp}
            label={String(amp)}
            selected={settings.vibAmp === amp}
            onPress={() => update({ vibAmp: amp })}
          />
        ))}
      </ChipRow>
      <Note>バイブのパターン</Note>
      <ChipRow>
        {PATTERN_LABELS.map((label, i) => (
          <Chip
            key={label}
            label={label}
            selected={settings.vibPattern === i}
            onPress={() => update({ vibPattern: i as VibPattern })}
          />
        ))}
      </ChipRow>
      <View className="mt-4 flex-row items-center justify-between">
        <Text className="flex-1 pr-3 text-[15px] text-foreground">
          イヤホン接続時はイヤホン内のみで鳴らす
        </Text>
        <Switch value={settings.earphoneOnly} onValueChange={(v) => update({ earphoneOnly: v })} />
      </View>
      <Note>イヤホンが無いとき</Note>
      <ChipRow>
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
      </ChipRow>

      {/* みゅとの接続: HTTPSロングポーリング（Firebase不要） */}
      <SectionTitle>みゅとの接続</SectionTitle>
      <Note>
        みゅのサーバーをポーリングして、セットと停止のコマンドを受け取る。コマンドは署名付きなので、URLが漏れても第三者はセットも停止もできない。
      </Note>
      <Note>
        {remote.serverUrl
          ? `接続先: ${remote.serverUrl}\n最終ポーリング: ${
              remote.lastPollAtMillis ? formatDateTime(remote.lastPollAtMillis) : "まだ"
            } ${remote.lastPollStatus}`
          : "未接続。みゅから接続用リンクをもらうか、下にURLとトークンを入れて。"}
      </Note>
      <TextInput
        className="mt-2 rounded-xl bg-raised p-3 text-[13px] text-white"
        autoCapitalize="none"
        autoCorrect={false}
        placeholder="サーバーURL (https://…)"
        placeholderTextColor="#777777"
        value={serverUrlInput}
        onChangeText={setServerUrlInput}
      />
      <TextInput
        className="mt-2 rounded-xl bg-raised p-3 text-[13px] text-white"
        autoCapitalize="none"
        autoCorrect={false}
        placeholder="デバイストークン"
        placeholderTextColor="#777777"
        value={deviceTokenInput}
        onChangeText={setDeviceTokenInput}
      />
      <Button
        label="接続設定を保存"
        variant="primary"
        onPress={() => {
          MyuAlarm?.setRemoteConfig({
            serverUrl: serverUrlInput.trim(),
            deviceToken: deviceTokenInput.trim(),
          });
          MyuAlarm?.startResident();
          if (MyuAlarm) setRemote(MyuAlarm.getRemoteConfig());
          Alert.alert("保存した", "ポーリングを開始するよ。");
        }}
      />
      <View className="mt-4 flex-row items-center justify-between">
        <Text className="flex-1 pr-3 text-[15px] text-foreground">
          常駐ポーリング（閉じていてもみゅがセットできる）
        </Text>
        <Switch
          value={remote.residentEnabled}
          onValueChange={(v) => {
            MyuAlarm?.setRemoteConfig({ residentEnabled: v });
            if (MyuAlarm) setRemote(MyuAlarm.getRemoteConfig());
          }}
        />
      </View>
      <Note>
        常駐はロングポーリングで接続を保ち、みゅのセットをほぼ即時に受け取る。電池が気になる場合はOFFにできる（その場合みゅの自律セットはできない）。Xiaomiでは自動起動を許可し、バッテリー最適化を除外して。
      </Note>

      {/* Permission オブジェクト */}
      <SectionTitle>権限チェック</SectionTitle>
      <Note>
        {perms
          ? [
              `通知: ${perms.notifications ? "OK" : "未許可"}`,
              `正確なアラーム: ${perms.exactAlarm ? "OK" : "未許可"}`,
              `全画面表示: ${perms.fullScreenIntent ? "OK" : "未許可"}`,
              `バッテリー最適化除外: ${perms.batteryOptimizationIgnored ? "OK" : "未除外"}`,
            ].join("\n")
          : "ネイティブモジュール接続時に表示されます"}
      </Note>
      <Button label="通知設定を開く" onPress={() => MyuAlarm?.openNotificationSettings()} />
      <Button label="正確なアラーム設定を開く" onPress={() => MyuAlarm?.openExactAlarmSettings()} />
      <Button
        label="全画面表示の許可設定を開く"
        onPress={() => MyuAlarm?.openFullScreenIntentSettings()}
      />
      <Button
        label="バッテリー最適化の除外をリクエスト"
        onPress={() => MyuAlarm?.requestBatteryOptimizationExemption()}
      />
      <Button
        label="アプリ設定を開く（Xiaomi自動起動はここから）"
        onPress={() => MyuAlarm?.openAppSettings()}
      />
      <Button label="状態を再読み込み" onPress={refresh} />
    </ScrollView>
  );
}
