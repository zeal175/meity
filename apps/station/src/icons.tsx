import Svg, { Circle, Path, Rect } from "react-native-svg";
import type { SvgProps } from "react-native-svg";

type Props = SvgProps;

export function LogoMark(props: Props) {
  return (
    <Svg width={36} height={36} viewBox="0 0 32 32" {...props}>
      <Rect x={2.5} y={2.5} width={27} height={27} rx={8} fill="#141414" />
      <Circle cx={16} cy={11} r={2.1} fill="#f15a24" />
      <Path
        d="M16 14.2v6.2M12.4 18h7.2M13.2 25.6l2.8-4.6 2.8 4.6"
        fill="none"
        stroke="#ffffff"
        strokeWidth={1.8}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  );
}

export function BackIcon() {
  return (
    <Svg width={22} height={22} viewBox="0 0 24 24" fill="none">
      <Path d="M15 6 7 12l8 6" stroke="#141414" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" />
      <Path d="M8 12h10" stroke="#141414" strokeWidth={1.75} strokeLinecap="round" />
    </Svg>
  );
}

export function ChevronIcon() {
  return (
    <Svg width={20} height={20} viewBox="0 0 24 24" fill="none">
      <Path d="m9 6 6 6-6 6" stroke="#141414" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" />
    </Svg>
  );
}

export function ShieldIcon() {
  return (
    <Svg width={24} height={24} viewBox="0 0 24 24" fill="none">
      <Path d="M12 3.5 19 6.2v5.4c0 4-2.8 6.6-7 8.4-4.2-1.8-7-4.4-7-8.4V6.2z" stroke="#141414" strokeWidth={1.75} strokeLinejoin="round" />
      <Path d="m9 12 2 2 4-4.2" stroke="#141414" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" />
    </Svg>
  );
}

export function DeviceIcon() {
  return (
    <Svg width={28} height={28} viewBox="0 0 24 24" fill="none">
      <Rect x={7} y={2.5} width={10} height={19} rx={2} stroke="#141414" strokeWidth={1.75} />
      <Path d="M11 18.5h2" stroke="#141414" strokeWidth={1.75} strokeLinecap="round" />
    </Svg>
  );
}
