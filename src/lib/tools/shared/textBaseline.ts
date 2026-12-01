// SVG `dominant-baseline` values such as `text-before-edge`, `text-after-edge`
// and `central` are not applied by every WebKit build the desktop shell ships;
// it falls back to an alphabetic baseline, which shifts glyphs by roughly one
// ascent. Text is therefore placed from an explicit alphabetic baseline so the
// canvas preview, the editor and every SVG exporter agree in any engine.
//
// The constants approximate common sans-serif metrics (Arial/Helvetica:
// ascent 0.905 em, descent 0.212 em). They only need to match the canvas
// `textBaseline` anchors to within a fraction of a pixel.

export const TEXT_ASCENT_EM = 0.9;
export const TEXT_DESCENT_EM = 0.2;

/** Baseline for text whose em-box top sits at `top` (canvas `textBaseline: 'top'`). */
export function baselineFromTop(top: number, fontPx: number): number {
  return top + fontPx * TEXT_ASCENT_EM;
}

/** Baseline for text whose em-box bottom sits at `bottom` (canvas `textBaseline: 'bottom'`). */
export function baselineFromBottom(bottom: number, fontPx: number): number {
  return bottom - fontPx * TEXT_DESCENT_EM;
}

/** Baseline for text centred on `middle` (canvas `textBaseline: 'middle'`). */
export function baselineFromMiddle(middle: number, fontPx: number): number {
  return middle + fontPx * ((TEXT_ASCENT_EM - TEXT_DESCENT_EM) / 2);
}