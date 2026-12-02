import React from 'react';
import Svg, { Path, Rect } from 'react-native-svg';

type Props = { size?: number };

/** A small wrapped chocolate square, drawn as vector shapes for crisp scaling. */
export function ChocolatePieceIcon({ size = 24 }: Props) {
  return (
    <Svg width={size} height={size} viewBox="0 0 40 40" accessibilityLabel="Chocolate piece">
      <Path d="M9 12 3 9l2 7-2 4 3 4-2 7 7-4V13Z" fill="#D7A85E" stroke="#F5D7A1" strokeWidth="1.2" strokeLinejoin="round" />
      <Path d="m31 12 6-3-2 7 2 4-3 4 2 7-7-4V13Z" fill="#B98244" stroke="#F5D7A1" strokeWidth="1.2" strokeLinejoin="round" />
      <Path d="m7 15 4 2m-5 6 5-2m18-4 5-2m-5 8 5 2" stroke="#FFF0C9" strokeWidth="1" strokeLinecap="round" opacity="0.9" />
      <Rect x="9" y="10" width="22" height="20" rx="4" fill="#603019" stroke="#E5B675" strokeWidth="1.5" />
      <Path d="M20 11v18M10 20h20" stroke="#C78C58" strokeWidth="1.1" />
      <Path d="M11 12h7v6h-7zm11 0h7v6h-7zM11 22h7v6h-7zm11 0h7v6h-7z" fill="#814326" stroke="#D7A36A" strokeWidth="0.7" />
      <Path d="M12 13h4m7 0h4m-15 10h4m7 0h4" stroke="#E5B675" strokeWidth="0.8" strokeLinecap="round" opacity="0.85" />
    </Svg>
  );
}
