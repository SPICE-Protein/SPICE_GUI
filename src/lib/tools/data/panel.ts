// Panel composition: several rendered charts in one figure. Charts stay
// independent SVG documents, so a panel is a viewer grid rather than a second
// layout engine — moving a chart into a panel can never change its marks.

export interface PanelChart {
  title: string;
  svg: string;
  width: number;
  height: number;
}

export interface PanelDoc {
  svg: string;
  width: number;
  height: number;
}

const FONT = 'Helvetica, Arial, sans-serif';
const LABEL_HEIGHT = 22;

function escapeText(value: string): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** Inner markup of a chart SVG (everything between the outer <svg> tags). */
export function svgInner(svg: string): string {
  const match = /<svg\b[^>]*>([\s\S]*)<\/svg>\s*$/i.exec(svg);
  return match ? match[1] : svg;
}

export function renderPanel(
  charts: PanelChart[],
  columns = 2,
  gap = 12,
  showTitles = true
): PanelDoc {
  if (!charts.length) {
    return {
      svg: `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="200" viewBox="0 0 600 200"><text x="300" y="104" text-anchor="middle" font-family="${FONT}" font-size="13" fill="#4a5262">No charts connected</text></svg>`,
      width: 600,
      height: 200
    };
  }
  const cols = Math.min(4, Math.max(1, Math.round(columns)));
  const rows = Math.ceil(charts.length / cols);
  const cellWidth = Math.max(...charts.map((chart) => chart.width || 900));
  const cellHeight = Math.max(...charts.map((chart) => chart.height || 480));
  const labelHeight = showTitles ? LABEL_HEIGHT : 0;
  const width = cols * cellWidth + (cols - 1) * gap;
  const height = rows * (cellHeight + labelHeight) + (rows - 1) * gap;

  const parts: string[] = [
    `<rect x="0" y="0" width="${width}" height="${height}" fill="#ffffff"/>`
  ];
  charts.forEach((chart, index) => {
    const column = index % cols;
    const row = Math.floor(index / cols);
    const x = column * (cellWidth + gap);
    const y = row * (cellHeight + labelHeight + gap);
    if (showTitles && chart.title) {
      parts.push(
        `<text x="${x + 6}" y="${y + 15}" font-family="${FONT}" font-size="13" font-weight="bold" fill="#1a1f2b">${escapeText(chart.title)}</text>`
      );
    }
    parts.push(
      `<svg x="${x}" y="${y + labelHeight}" width="${chart.width}" height="${chart.height}" viewBox="0 0 ${chart.width} ${chart.height}" preserveAspectRatio="xMidYMid meet">${svgInner(chart.svg)}</svg>`
    );
  });

  return {
    svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${parts.join('')}</svg>`,
    width,
    height
  };
}