import type { ReactNode } from "react";
import { Text } from "react-native";
import { tv } from "tailwind-variants";

const sectionTitleVariants = tv({ base: "mb-3 mt-8 text-lg font-semibold text-white" });
const noteVariants = tv({ base: "my-2 text-[15px] leading-6 text-muted" });

export function SectionTitle(props: { children: ReactNode }) {
  return <Text className={sectionTitleVariants()}>{props.children}</Text>;
}

export function Note(props: { children: ReactNode }) {
  return <Text className={noteVariants()}>{props.children}</Text>;
}
