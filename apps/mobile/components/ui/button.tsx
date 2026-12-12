import { Pressable, Text } from "react-native";
import { tv } from "tailwind-variants";
import type { VariantProps } from "tailwind-variants";

import { cn } from "../../lib/utils";

// shadcn-style button: variants defined with tailwind-variants,
// tokens from tailwind.config.ts. Friction placement (design.md):
// wake actions are large, stop actions are not emphasized.
const buttonVariants = tv({
  base: "mt-3 min-h-[56px] items-center justify-center rounded-xl px-4 py-3",
  variants: {
    variant: {
      primary: "bg-myu",
      secondary: "bg-control",
      danger: "bg-ring-surface",
    },
  },
  defaultVariants: { variant: "secondary" },
});

const buttonTextVariants = tv({
  base: "text-center text-base",
  variants: {
    variant: {
      primary: "font-bold text-ink",
      secondary: "text-white",
      danger: "text-white",
    },
  },
  defaultVariants: { variant: "secondary" },
});

export interface ButtonProps extends VariantProps<typeof buttonVariants> {
  label: string;
  onPress: () => void;
  className?: string;
}

export function Button({ label, onPress, variant, className }: ButtonProps) {
  return (
    <Pressable onPress={onPress} className={cn(buttonVariants({ variant }), className)}>
      <Text className={buttonTextVariants({ variant })}>{label}</Text>
    </Pressable>
  );
}

export { buttonVariants };
