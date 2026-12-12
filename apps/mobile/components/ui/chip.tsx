import type { ReactNode } from "react";
import { Pressable, Text, View } from "react-native";
import { tv } from "tailwind-variants";

const chipVariants = tv({
  base: "min-h-[44px] items-center justify-center rounded-full border px-4 py-2",
  variants: {
    selected: {
      true: "border-myu bg-myu",
      false: "border-line-strong",
    },
  },
  defaultVariants: { selected: false },
});

const chipTextVariants = tv({
  base: "text-[15px]",
  variants: {
    selected: {
      true: "font-bold text-ink",
      false: "text-foreground",
    },
  },
  defaultVariants: { selected: false },
});

export function Chip(props: { label: string; selected: boolean; onPress: () => void }) {
  return (
    <Pressable onPress={props.onPress} className={chipVariants({ selected: props.selected })}>
      <Text className={chipTextVariants({ selected: props.selected })}>{props.label}</Text>
    </Pressable>
  );
}

export function ChipRow(props: { children: ReactNode }) {
  return <View className="flex-row flex-wrap items-center gap-2">{props.children}</View>;
}

export { chipVariants };
