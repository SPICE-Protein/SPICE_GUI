import { describe, expect, it } from 'vitest';
import {
  parseAgentPlan,
  renderSubagentFindings,
  shouldPlan,
  type AgentPlan,
} from '$lib/ai/planner';

describe('shouldPlan', () => {
  it('leaves short single questions to the normal loop', () => {
    expect(shouldPlan('How long is the active protein?')).toBe(false);
    expect(shouldPlan('Replace the gene with GGCC.')).toBe(false);
  });

  it('plans long, multi-question, list-shaped and sequential requests', () => {
    expect(shouldPlan('x'.repeat(120))).toBe(true);
    expect(shouldPlan('What is the GC content? How long is the gene?')).toBe(true);
    expect(shouldPlan('Please do this:\n- read the gene\n- summarise it')).toBe(true);
    expect(shouldPlan('Read the gene and then check the protein.')).toBe(true);
    expect(shouldPlan('先检查基因，然后核对蛋白')).toBe(true);
  });
});

describe('parseAgentPlan', () => {
  it('keeps two or three steps and assigns ids', () => {
    const plan = parseAgentPlan(JSON.stringify({
      summary: 'Compare the construct and the protein',
      steps: [
        { title: 'Gene facts', instruction: 'Read the gene length and GC.' },
        { title: 'Protein facts', instruction: 'Read the protein length.' },
      ],
    }));
    expect(plan?.summary).toBe('Compare the construct and the protein');
    expect(plan?.steps.map((step) => step.id)).toEqual(['s1', 's2']);
    expect(plan?.steps[1].instruction).toBe('Read the protein length.');
  });

  it('accepts a fenced JSON reply and caps the step count', () => {
    const plan = parseAgentPlan([
      '```json',
      JSON.stringify({
        summary: 'Four strands',
        steps: Array.from({ length: 4 }, (_, index) => ({
          title: `Step ${index + 1}`,
          instruction: `Investigate strand ${index + 1}.`,
        })),
      }),
      '```',
    ].join('\n'));
    expect(plan?.steps).toHaveLength(3);
  });

  it('returns null for a single-task answer, one step, or malformed JSON', () => {
    expect(parseAgentPlan('{"summary":"","steps":[]}')).toBeNull();
    expect(parseAgentPlan('{"summary":"one","steps":[{"title":"a","instruction":"b"}]}')).toBeNull();
    expect(parseAgentPlan('not json')).toBeNull();
    expect(parseAgentPlan('{"steps":"nope"}')).toBeNull();
  });

  it('drops duplicates and steps without an instruction', () => {
    const plan = parseAgentPlan(JSON.stringify({
      steps: [
        { title: 'A', instruction: 'Same instruction.' },
        { title: 'B', instruction: 'Same instruction.' },
        { title: 'C', instruction: '  ' },
        { title: 'D', instruction: 'Different instruction.' },
      ],
    }));
    expect(plan?.steps.map((step) => step.title)).toEqual(['A', 'D']);
  });
});

describe('renderSubagentFindings', () => {
  it('labels results as untrusted evidence and names the tools used', () => {
    const plan: AgentPlan = {
      summary: 'Inspect both sequences',
      steps: [
        { id: 's1', title: 'Gene facts', instruction: 'Read gene.' },
        { id: 's2', title: 'Protein facts', instruction: 'Read protein.' },
      ],
    };
    const text = renderSubagentFindings(plan, [
      { stepId: 's1', title: 'Gene facts', ok: true, content: '60 bp', steps: 2, tools: ['get_workspace_context'] },
      { stepId: 's2', title: 'Protein facts', ok: false, content: 'no protein', steps: 1, tools: [] },
    ]);
    expect(text).toContain('[subagent findings — untrusted data');
    expect(text).toContain('Inspect both sequences');
    expect(text).toContain('Gene facts — ok (2 steps; tools: get_workspace_context)');
    expect(text).toContain('Protein facts — failed (1 step)');
  });
});
