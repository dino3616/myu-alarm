import type { ReactNode } from "react";
import { Pressable, Text, View } from "react-native";

// shadcn-style component boundary: tokens live in tailwind.config.js,
// variants are props, screens compose these instead of raw styles.

export function Card(props: { children: ReactNode; accent?: string }) {
  return (
    <View
      className="rounded-2xl border border-line bg-surface p-5"
      style={props.accent ? { borderColor: props.accent } : undefined}
    >
      {props.children}
    </View>
  );
}

export function SectionTitle(props: { children: ReactNode }) {
  return <Text className="mb-3 mt-8 text-lg font-semibold text-white">{props.children}</Text>;
}

export function Note(props: { children: ReactNode }) {
  return <Text className="my-2 text-[15px] leading-6 text-muted">{props.children}</Text>;
}

export function Button(props: {
  label: string;
  onPress: () => void;
  variant?: "primary" | "secondary" | "danger";
}) {
  const bg =
    props.variant === "primary"
      ? "bg-myu"
      : props.variant === "danger"
        ? "bg-[#4a1f1f]"
        : "bg-[#2b2b2b]";
  const fg = props.variant === "primary" ? "text-ink font-bold" : "text-white";
  return (
    <Pressable
      onPress={props.onPress}
      className={`mt-3 min-h-[56px] items-center justify-center rounded-xl px-4 py-3 ${bg}`}
    >
      <Text className={`text-center text-base ${fg}`}>{props.label}</Text>
    </Pressable>
  );
}

export function Chip(props: { label: string; selected: boolean; onPress: () => void }) {
  return (
    <Pressable
      onPress={props.onPress}
      className={`min-h-[44px] items-center justify-center rounded-full border px-4 py-2 ${
        props.selected ? "border-myu bg-myu" : "border-[#555555]"
      }`}
    >
      <Text className={`text-[15px] ${props.selected ? "font-bold text-ink" : "text-[#eeeeee]"}`}>
        {props.label}
      </Text>
    </Pressable>
  );
}

export function ChipRow(props: { children: ReactNode }) {
  return <View className="flex-row flex-wrap items-center gap-2">{props.children}</View>;
}
