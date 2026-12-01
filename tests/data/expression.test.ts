import { describe, expect, it } from 'vitest';
import { compileExpression } from '$lib/tools/data/expression';

const row: Record<string, string> = {
  intensity: '12.5',
  background: '2',
  label: 'sample A',
  'odd name': '4'
};
const lookup = (name: string) => row[name] ?? '';

describe('compileExpression', () => {
  it('evaluates arithmetic with precedence', () => {
    const compiled = compileExpression('(intensity - background) * 2 ^ 2');
    expect(compiled.error).toBe('');
    expect(compiled.evaluate(lookup)).toBeCloseTo(42, 9);
  });

  it('reads bracketed headers and reports references', () => {
    const compiled = compileExpression('[odd name] + intensity');
    expect(compiled.references).toEqual(['odd name', 'intensity']);
    expect(compiled.evaluate(lookup)).toBeCloseTo(16.5, 9);
  });

  it('returns null rather than NaN for blank or non-numeric input', () => {
    expect(compileExpression('intensity / 0').evaluate(lookup)).toBeNull();
    expect(compileExpression('missing + 1').evaluate(lookup)).toBeNull();
    expect(compileExpression('sqrt(intensity)').evaluate(lookup)).toBeCloseTo(Math.sqrt(12.5), 9);
    expect(compileExpression('sqrt(-1)').evaluate(lookup)).toBeNull();
    expect(compileExpression('ln(0)').evaluate(lookup)).toBeNull();
  });

  it('supports conditionals and comparisons', () => {
    expect(compileExpression('if(intensity > 10, 1, 0)').evaluate(lookup)).toBe(1);
    expect(compileExpression('if(background > intensity, 1, 0)').evaluate(lookup)).toBe(0);
    expect(compileExpression('label == "sample A"').evaluate(lookup)).toBe(1);
    expect(compileExpression('if(label == "sample A", 5, 1)').evaluate(lookup)).toBe(5);
  });

  it('handles min/max/round and logical operators', () => {
    expect(compileExpression('max(intensity, 100)').evaluate(lookup)).toBe(100);
    expect(compileExpression('round(intensity)').evaluate(lookup)).toBe(13);
    expect(compileExpression('if(intensity > 1 and background < 3, 7, 0)').evaluate(lookup)).toBe(7);
    expect(compileExpression('isnull(missing)').evaluate(lookup)).toBe(1);
    expect(compileExpression('len(label)').evaluate(lookup)).toBe(8);
  });

  it('reports syntax errors without throwing', () => {
    expect(compileExpression('intensity +').error).not.toBe('');
    expect(compileExpression('[unclosed').error).not.toBe('');
    expect(compileExpression('nope(1)').error).not.toBe('');
    expect(compileExpression('   ').error).toBe('expression is empty');
  });
});