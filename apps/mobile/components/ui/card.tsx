import type { ReactNode } from "react";
import { View } from "react-native";
import { tv } from "tailwind-variants";

import { cn } from "../../lib/utils";

const cardVariants = tv({
  base: "rounded-2xl border border-line bg-surface p-5",
});

export function Card(props: { children: ReactNode; accent?: string; className?: string }) {
  return (
    <View
      className={cn(cardVariants(), props.className)}
      style={props.accent ? { borderColor: props.accent } : undefined}
    >
      {props.children}
    </View>
  );
}

export { cardVariants };
