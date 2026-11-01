import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import type { ReactNode } from "react";
import { BackIcon, ChevronIcon, LogoMark } from "./icons";
import { colors } from "./theme";

export function Screen({
  title,
  lede,
  kicker,
  onBack,
  footer,
  children,
  edge = false,
  brand = false,
}: {
  title: string;
  lede?: string;
  kicker?: string;
  onBack?: () => void;
  footer?: ReactNode;
  children: ReactNode;
  edge?: boolean;
  brand?: boolean;
}) {
  return (
    <SafeAreaView style={styles.screen} edges={["top", "bottom"]}>
      {edge ? <View style={styles.edge} /> : null}
      <View style={styles.top}>
        {onBack ? (
          <Pressable accessibilityRole="button" accessibilityLabel="Back" onPress={onBack} style={styles.iconButton}>
            <BackIcon />
          </Pressable>
        ) : brand ? (
          <View style={styles.brand}>
            <LogoMark />
            <Text style={styles.brandText}>AthleteVision</Text>
          </View>
        ) : (
          <View style={styles.iconButton} />
        )}
      </View>
      <ScrollView style={styles.flex} contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
        {kicker ? (
          <View style={styles.kickerRow}>
            <View style={styles.dot} />
            <Text style={styles.kicker}>{kicker}</Text>
          </View>
        ) : null}
        <Text style={styles.h1}>{title}</Text>
        {lede ? <Text style={styles.lede}>{lede}</Text> : null}
        {children}
      </ScrollView>
      {footer ? <View style={styles.footer}>{footer}</View> : null}
    </SafeAreaView>
  );
}

export function Button({
  children,
  onPress,
  tone = "primary",
  disabled = false,
}: {
  children: string;
  onPress?: () => void;
  tone?: "primary" | "secondary" | "quiet";
  disabled?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        tone === "primary" && { backgroundColor: pressed ? colors.orangePress : colors.orange },
        tone === "secondary" && styles.secondary,
        tone === "quiet" && styles.quiet,
        disabled && styles.disabled,
      ]}
    >
      <Text style={styles.buttonText}>{children}</Text>
    </Pressable>
  );
}

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <View style={styles.field}>
      <Text style={styles.fieldLabel}>{label}</Text>
      {children}
      {hint ? <Text style={styles.hint}>{hint}</Text> : null}
    </View>
  );
}

export function Banner({ children, warn = false }: { children: string; warn?: boolean }) {
  return (
    <View style={[styles.banner, warn && styles.bannerWarn]}>
      <Text style={styles.bannerText}>{children}</Text>
    </View>
  );
}

export function Choice({
  selected,
  title,
  detail,
  onPress,
}: {
  selected: boolean;
  title: string;
  detail: string;
  onPress: () => void;
}) {
  return (
    <Pressable accessibilityRole="button" onPress={onPress} style={[styles.choice, selected && styles.choiceOn]}>
      <Text style={styles.choiceTitle}>{title}</Text>
      <Text style={styles.hint}>{detail}</Text>
    </Pressable>
  );
}

export function Row({
  badge,
  title,
  detail,
  onPress,
  marked = false,
}: {
  badge: string;
  title: string;
  detail: string;
  onPress: () => void;
  marked?: boolean;
}) {
  return (
    <Pressable accessibilityRole="button" onPress={onPress} style={styles.row}>
      <View style={[styles.num, marked && styles.numMark]}>
        <Text style={[styles.numText, marked && { color: colors.ink }]}>{badge}</Text>
      </View>
      <View style={styles.flex}>
        <Text style={styles.rowTitle}>{title}</Text>
        <Text style={styles.hint}>{detail}</Text>
      </View>
      <ChevronIcon />
    </Pressable>
  );
}

export function Chip({ label, selected, onPress }: { label: string; selected: boolean; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" onPress={onPress} style={[styles.chip, selected && styles.chipOn]}>
      <Text style={[styles.chipText, selected && { color: colors.paper }]}>{label}</Text>
    </Pressable>
  );
}

export function TextField({
  value,
  onChangeText,
  keyboard = "default",
  placeholder,
}: {
  value: string;
  onChangeText: (value: string) => void;
  keyboard?: "default" | "decimal-pad" | "number-pad";
  placeholder?: string;
}) {
  return (
    <TextInput
      value={value}
      onChangeText={onChangeText}
      keyboardType={keyboard}
      placeholder={placeholder}
      placeholderTextColor={colors.muted}
      style={styles.input}
    />
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.paper },
  flex: { flex: 1 },
  edge: { height: 6, backgroundColor: colors.orange },
  top: { minHeight: 64, paddingHorizontal: 14, justifyContent: "center" },
  iconButton: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
  brand: { flexDirection: "row", alignItems: "center", gap: 10 },
  brandText: { fontSize: 18, fontWeight: "700", color: colors.ink, letterSpacing: -0.3 },
  body: { paddingHorizontal: 22, paddingBottom: 32 },
  kickerRow: { flexDirection: "row", alignItems: "center", gap: 8, marginBottom: 12 },
  dot: { width: 9, height: 9, borderRadius: 9, backgroundColor: colors.orange },
  kicker: { fontSize: 13, fontWeight: "700", letterSpacing: 1.2, textTransform: "uppercase", color: colors.ink },
  h1: { fontSize: 32, lineHeight: 36, fontWeight: "700", letterSpacing: -0.6, color: colors.ink, maxWidth: 320 },
  lede: { marginTop: 12, marginBottom: 8, color: colors.muted, fontSize: 17, lineHeight: 24 },
  footer: { gap: 10, paddingHorizontal: 22, paddingTop: 14, paddingBottom: 14, borderTopWidth: 1, borderTopColor: colors.line },
  button: { minHeight: 54, borderRadius: 14, alignItems: "center", justifyContent: "center", paddingHorizontal: 16 },
  secondary: { backgroundColor: colors.paper, borderWidth: 1.5, borderColor: colors.ink },
  quiet: { backgroundColor: "transparent", minHeight: 44 },
  disabled: { opacity: 0.42 },
  buttonText: { fontSize: 17, fontWeight: "700", color: colors.ink },
  field: { marginTop: 18, gap: 8 },
  fieldLabel: { fontSize: 16, fontWeight: "700", color: colors.ink },
  hint: { color: colors.muted, lineHeight: 20, fontSize: 15 },
  input: {
    minHeight: 52,
    borderRadius: 12,
    borderWidth: 1.5,
    borderColor: colors.line,
    paddingHorizontal: 14,
    fontSize: 16,
    color: colors.ink,
    backgroundColor: colors.paper,
  },
  banner: { marginTop: 18, padding: 14, borderRadius: 14, backgroundColor: colors.wash, borderWidth: 1.5, borderColor: colors.line },
  bannerWarn: { borderLeftWidth: 4, borderLeftColor: colors.orange },
  bannerText: { color: colors.ink, lineHeight: 22, fontSize: 16 },
  choice: { marginTop: 12, borderWidth: 1.5, borderColor: colors.line, borderRadius: 18, padding: 18 },
  choiceOn: { borderColor: colors.ink, borderLeftWidth: 4, borderLeftColor: colors.orange },
  choiceTitle: { fontSize: 17, fontWeight: "700", color: colors.ink },
  row: { minHeight: 76, flexDirection: "row", alignItems: "center", gap: 14, borderBottomWidth: 1, borderBottomColor: colors.line, paddingVertical: 12 },
  num: { width: 44, height: 44, borderRadius: 12, backgroundColor: colors.ink, alignItems: "center", justifyContent: "center" },
  numMark: { backgroundColor: colors.orange },
  numText: { color: colors.paper, fontWeight: "700", fontVariant: ["tabular-nums"] },
  rowTitle: { fontSize: 17, fontWeight: "700", color: colors.ink },
  chip: { minHeight: 44, paddingHorizontal: 14, borderRadius: 999, borderWidth: 1.5, borderColor: colors.line, alignItems: "center", justifyContent: "center" },
  chipOn: { backgroundColor: colors.ink, borderColor: colors.ink },
  chipText: { color: colors.ink, fontWeight: "600" },
});
