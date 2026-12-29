import type { ColorValue } from "react-native";
import Svg, { Path } from "react-native-svg";
import { withUniwind } from "uniwind";

const ThemedPath = withUniwind(Path);

export function T3Wordmark(props: {
  readonly height: number;
  readonly color?: ColorValue;
  readonly colorClassName?: string;
}) {
  const aspectRatio = 94.3941 / 56.96;
  return (
    <Svg
      accessibilityLabel="NKR"
      height={props.height}
      width={props.height * aspectRatio}
      viewBox="15.5309 37 94.3941 56.96"
    >
      <ThemedPath
        d="M15.5309,93.96L15.5309,37L24.5309,37L34.5309,71.176L34.5309,37L43.5309,37L43.5309,93.96L34.5309,93.96L24.5309,59.784L24.5309,93.96ZM48.5309,37L57.5309,37L57.5309,59.2L66.5309,37L77.0309,37L65.0309,65.5L77.0309,93.96L66.5309,93.96L57.5309,71.7L57.5309,93.96L48.5309,93.96ZM81.5309,37L100.5309,37C106.0309,37 109.9309,41 109.9309,47L109.9309,57C109.9309,62.5 106.5309,66 101.5309,67L109.9309,93.96L100.0309,93.96L92.5309,68L90.5309,68L90.5309,93.96L81.5309,93.96ZM90.5309,45.5L90.5309,59.5L98.5309,59.5C100.3309,59.5 100.9309,58.5 100.9309,57L100.9309,48C100.9309,46.5 100.3309,45.5 98.5309,45.5Z"
        color={props.color}
        colorClassName={props.colorClassName}
        fill="currentColor"
      />
    </Svg>
  );
}
