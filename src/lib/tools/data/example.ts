// Built-in tables for the "Load example" button and the E2E flow. They are
// literals so every run produces the same statistics.

export const GROUPED_EXAMPLE = `condition,replicate,fold_change
Control,1,1.02
Control,2,1.08
Control,3,0.97
Control,4,1.05
Control,5,0.99
Control,6,1.03
Drug A,1,0.71
Drug A,2,0.66
Drug A,3,0.74
Drug A,4,0.69
Drug A,5,0.72
Drug A,6,0.68
Drug B,1,0.52
Drug B,2,0.58
Drug B,3,0.55
Drug B,4,0.49
Drug B,5,0.54
Drug B,6,0.51
`;

export const CALIBRATION_EXAMPLE = `concentration,absorbance
0,0.041
0.125,0.132
0.25,0.228
0.5,0.431
1,0.846
2,1.667
`;
