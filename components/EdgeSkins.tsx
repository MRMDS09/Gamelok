import React from 'react';
import { ClipPath, G, LinearGradient, Path, Rect, Stop, Use } from 'react-native-svg';

// Coordinates follow skin/sikouk-corners.svg and skin/bouhajra-granite.svg.
// Both originals are 44 units high. Fit the ends separately from the middle.
const HEIGHT = 44;

export function EdgeSkinDefinitions({ length, thickness }: { length: number; thickness: number }) {
  const scale = thickness / HEIGHT;
  const width = length / scale;
  const corner = Math.min(137, width * 0.34);
  const cuffScale = Math.min(1, width * 0.12 / 38);
  const cuff = 30 * cuffScale;
  const stoneWidth = width - 2 * cuff;
  return (
    <>
      <LinearGradient id="cloth" x1="0%" y1="0%" x2="15%" y2="100%">
        <Stop offset="0" stopColor="#345454" /><Stop offset={0.47} stopColor="#183837" /><Stop offset="1" stopColor="#102927" />
      </LinearGradient>
      <LinearGradient id="copper" x1="0%" x2="100%" y1="0%" y2="0%">
        <Stop offset="0" stopColor="#94573e" /><Stop offset={0.35} stopColor="#ddac80" />
        <Stop offset={0.62} stopColor="#b57553" /><Stop offset="1" stopColor="#89513d" />
      </LinearGradient>
      <LinearGradient id="granite" x1="0%" x2="0%" y1="0%" y2="100%">
        <Stop offset="0" stopColor="#b79982" /><Stop offset={0.32} stopColor="#897566" />
        <Stop offset={0.64} stopColor="#705e56" /><Stop offset="1" stopColor="#443b38" />
      </LinearGradient>
      <ClipPath id="skin-clip"><Rect width={width} height={HEIGHT} rx={3} /></ClipPath>
      <G id="copper-corner">
        <Path d="M0 0h98l-42 44H0Z" fill="url(#copper)" />
        <Path d="M6 6h72l-30 32H6Z" fill="#162d2d" />
        <Path d="M11 11h49l-21 22H11Z" fill="#326462" />
        <Path d="M86 44l43-44h8L93 44Z" fill="#d3b99c" />
      </G>
      <G id="skin-sikouk" scale={scale}>
        <G clipPath="url(#skin-clip)">
          <Rect width={width} height={HEIGHT} fill="url(#cloth)" />
          <Path transform={`scale(${width / 640} 1)`} d="M121 33Q294 5 514 12Q282 17 121 37Z" fill="#62817a" opacity={0.32} />
          <Use href="#copper-corner" transform={`scale(${corner / 137} 1)`} />
          <Use href="#copper-corner" transform={`translate(${width} 44) rotate(180) scale(${corner / 137} 1)`} />
        </G>
        <Rect width={width} height={HEIGHT} rx={3} fill="none" stroke="#93715a" />
      </G>
      <G id="skin-bouhajra" scale={scale}>
        <G clipPath="url(#skin-clip)">
          <Rect width={width} height={HEIGHT} fill="url(#granite)" />
          <G transform={`scale(${width / 640} 1)`}>
            <Path d="M0 3h153l-13 8-114 5z M166 4h144l-42 8-97 4z M323 3h149l-29 9-114 4z M487 3h150l-41 8-84 6z" fill="#d1b49a" opacity={0.65} />
            <Path d="M0 37l96-8 42 5-8 10H0z M165 37l102-12 33 9-6 10H164z M321 35l78-8 64 8-5 9H321z M482 35l95-7 63 6v10H482z" fill="#514440" />
          </G>
          {/* Keep the fracture strokes legible as the space between them changes. */}
          {[0.22, 0.5, 0.77].map((fraction) => (
            <G key={fraction} transform={`translate(${cuff + stoneWidth * fraction} 0) scale(${Math.min(1, stoneWidth / 145)} 1)`}>
              <Path d="M7 -2l-11 16 9 10-15 22" fill="none" stroke="#392b37" strokeWidth={8} />
              <Path d="M10 0l-11 14 9 10" fill="none" stroke="#cfb399" strokeWidth={2} />
            </G>
          ))}
          <G transform={`scale(${cuffScale} 1)`}>
            <Path d="M0 0h30l-9 44H0z" fill="#633461" /><Path d="M30 0l-9 44" stroke="#c29969" strokeWidth={4} />
          </G>
          <G transform={`translate(${width} 0) scale(${cuffScale} 1)`}>
            <Path d="M-29 0H0v44h-38z" fill="#633461" /><Path d="M-29 0l-9 44" stroke="#c29969" strokeWidth={4} />
          </G>
        </G>
      </G>
    </>
  );
}
