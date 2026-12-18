import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AiStreamResult } from '$lib/ai/client';
import { runAgentTurn } from '$lib/ai/agent';
import type { AgentTool, AgentWorkspaceContext } from '$lib/ai/tools';

vi.mock('$lib/ai/client', () => ({
  streamChatCompletion: vi.fn(),
}));

import { streamChatCompletion } from '$lib/ai/client';

const mockedStream = vi.mocked(streamChatCompletion);

function context(): AgentWorkspaceContext {
  return {
    workspace: 'gene',
    protein: {
      sequence: 'MKTA',
      env: { ph: 7, tempK: 310, pressureBar: 1, ionicStrengthM: 0 },
      metrics: null,
    },
    gene: { dnaSequence: 'ATGC', plasmidName: 'pTEST', gcContent: 50, codonHost: 'ecoli' },
    documents: [],
    memory: [],
    actions: {},
    mcpServers: [],
  };
}

function definition(name: string) {
  return {
    type: 'function' as const,
    function: { name, description: name, parameters: { type: 'object', properties: {} } },
  };
}

function readTool(execute = vi.fn(() => ({ ok: true, summary: 'read ok', data: { value: 42 } }))): AgentTool {
  return { name: 'read_thing', permission: 'read', definition: definition('read_thing'), execute };
}

function writeTool(execute = vi.fn(() => ({ ok: true, summary: 'wrote ok' }))): AgentTool {
  return {
    name: 'write_thing',
    permission: 'write',
    definition: definition('write_thing'),
    describe: () => 'Change the thing.',
    execute,
  };
}

function toolCallResult(name: string, args: unknown, id = 'call_1'): AiStreamResult {
  return {
    content: '',
    toolCalls: [{ id, type: 'function', function: { name, arguments: JSON.stringify(args) } }],
    finishReason: 'tool_calls',
  };
}

function finalResult(content: string): AiStreamResult {
  return { content, toolCalls: [], finishReason: 'stop' };
}

const CONFIG = { endpoint: 'http://localhost/v1/chat/completions', model: 'test' };
const MESSAGES = [{ role: 'user' as const, content: 'hello' }];

beforeEach(() => {
  mockedStream.mockReset();
});

describe('runAgentTurn', () => {
  it('executes a read tool and feeds the result back before answering', async () => {
    mockedStream
      .mockResolvedValueOnce(toolCallResult('read_thing', { query: 'x' }))
      .mockResolvedValueOnce(finalResult('The answer is 42.'));
    const audit = vi.fn();

    const result = await runAgentTurn({
      config: CONFIG,
      messages: MESSAGES,
      tools: [readTool()],
      context: context(),
      audit,
    });

    expect(result.content).toBe('The answer is 42.');
    expect(result.stoppedReason).toBe('complete');
    expect(result.toolEvents).toHaveLength(1);
    expect(result.toolEvents[0].result).toMatchObject({ ok: true, summary: 'read ok' });
    expect(result.messages.some((message) => message.role === 'tool')).toBe(true);
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({
      kind: 'tool',
      tool: 'read_thing',
      permission: 'read',
      ok: true,
    }));
    expect(mockedStream.mock.calls[1][1].some((message) => message.role === 'tool')).toBe(true);
  });

  it('rejects a write tool when no approval handler exists', async () => {
    const execute = vi.fn(() => ({ ok: true, summary: 'wrote' }));
    mockedStream
      .mockResolvedValueOnce(toolCallResult('write_thing', { value: 1 }))
      .mockResolvedValueOnce(finalResult('I did not change anything.'));
    const audit = vi.fn();

    const result = await runAgentTurn({
      config: CONFIG,
      messages: MESSAGES,
      tools: [writeTool(execute)],
      context: context(),
      audit,
    });

    expect(execute).not.toHaveBeenCalled();
    expect(result.toolEvents[0].result).toMatchObject({ ok: false });
    expect(result.toolEvents[0].approved).toBe(false);
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({ kind: 'approval', approved: false }));
  });

  it('executes an approved write tool and records an applied audit entry', async () => {
    const execute = vi.fn(() => ({ ok: true, summary: 'wrote' }));
    mockedStream
      .mockResolvedValueOnce(toolCallResult('write_thing', { value: 2 }))
      .mockResolvedValueOnce(finalResult('Done.'));
    const audit = vi.fn();
    const requestApproval = vi.fn().mockResolvedValue(true);

    const result = await runAgentTurn({
      config: CONFIG,
      messages: MESSAGES,
      tools: [writeTool(execute)],
      context: context(),
      requestApproval,
      audit,
    });

    expect(requestApproval).toHaveBeenCalledWith(expect.objectContaining({
      preview: 'Change the thing.',
      args: { value: 2 },
    }));
    expect(execute).toHaveBeenCalledWith({ value: 2 }, expect.anything());
    expect(result.toolEvents[0].approved).toBe(true);
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({ kind: 'applied', tool: 'write_thing' }));
  });

  it('does not execute a write tool when the user rejects it', async () => {
    const execute = vi.fn(() => ({ ok: true, summary: 'wrote' }));
    mockedStream
      .mockResolvedValueOnce(toolCallResult('write_thing', { value: 3 }))
      .mockResolvedValueOnce(finalResult('Cancelled.'));
    const requestApproval = vi.fn().mockResolvedValue(false);

    await runAgentTurn({
      config: CONFIG,
      messages: MESSAGES,
      tools: [writeTool(execute)],
      context: context(),
      requestApproval,
    });

    expect(execute).not.toHaveBeenCalled();
  });

  it('returns malformed tool arguments to the model instead of crashing', async () => {
    mockedStream
      .mockResolvedValueOnce({
        content: '',
        toolCalls: [{ id: 'bad', type: 'function', function: { name: 'read_thing', arguments: '{not json' } }],
        finishReason: 'tool_calls',
      })
      .mockResolvedValueOnce(finalResult('Recovered.'))
      .mockResolvedValueOnce(finalResult('Recovered.'));
    const execute = vi.fn(() => ({ ok: true, summary: 'should not run' }));

    const result = await runAgentTurn({
      config: CONFIG,
      messages: MESSAGES,
      tools: [readTool(execute)],
      context: context(),
    });

    expect(execute).not.toHaveBeenCalled();
    expect(result.content).toBe('Recovered.');
    expect(result.toolEvents[0].result?.summary).toContain('Invalid arguments');
    // One failure nudge, then the repeated close is honoured.
    expect(mockedStream).toHaveBeenCalledTimes(3);
  });

  it('turns tool exceptions into model-visible failures', async () => {
    const execute = vi.fn(() => {
      throw new Error('calculator exploded');
    });
    mockedStream
      .mockResolvedValueOnce(toolCallResult('read_thing', {}))
      .mockResolvedValueOnce(finalResult('The tool failed.'))
      .mockResolvedValueOnce(finalResult('The tool failed.'));

    const result = await runAgentTurn({
      config: CONFIG,
      messages: MESSAGES,
      tools: [readTool(execute)],
      context: context(),
    });

    expect(result.toolEvents[0].result).toEqual({ ok: false, summary: 'calculator exploded' });
    expect(mockedStream).toHaveBeenCalledTimes(3);
  });

  it('stops at the configured step limit', async () => {
    mockedStream.mockResolvedValue(toolCallResult('read_thing', {}));

    const result = await runAgentTurn({
      config: CONFIG,
      messages: MESSAGES,
      tools: [readTool()],
      context: context(),
      maxSteps: 2,
    });

    expect(result.stoppedReason).toBe('max-steps');
    expect(result.steps).toBe(2);
    expect(result.toolEvents).toHaveLength(2);
    expect(mockedStream).toHaveBeenCalledTimes(2);
  });

  it('reports the step index to token callbacks', async () => {
    mockedStream
      .mockResolvedValueOnce(toolCallResult('read_thing', {}))
      .mockResolvedValueOnce(finalResult('done'));
    const onToken = vi.fn();
    const onStepStart = vi.fn();

    await runAgentTurn({
      config: CONFIG,
      messages: MESSAGES,
      tools: [readTool()],
      context: context(),
      onToken,
      onStepStart,
    });

    expect(onStepStart.mock.calls.map(([step]) => step)).toEqual([0, 1]);
  });

  it('propagates transport cancellation', async () => {
    mockedStream.mockRejectedValueOnce(new Error('request cancelled'));

    await expect(runAgentTurn({
      config: CONFIG,
      messages: MESSAGES,
      tools: [readTool()],
      context: context(),
    })).rejects.toThrow('request cancelled');
  });
});

describe('agent harness mechanics', () => {
  it('runs read-only calls in parallel and keeps tool results in request order', async () => {
    const order: string[] = [];
    const slow: AgentTool = {
      name: 'slow_read',
      permission: 'read',
      definition: definition('slow_read'),
      execute: async () => {
        await new Promise((resolve) => setTimeout(resolve, 20));
        order.push('slow');
        return { ok: true, summary: 'slow' };
      },
    };
    const fast: AgentTool = {
      name: 'fast_read',
      permission: 'read',
      definition: definition('fast_read'),
      execute: () => {
        order.push('fast');
        return { ok: true, summary: 'fast' };
      },
    };
    mockedStream.mockResolvedValueOnce({
      content: '',
      toolCalls: [
        { id: 'slow', type: 'function', function: { name: 'slow_read', arguments: '{}' } },
        { id: 'fast', type: 'function', function: { name: 'fast_read', arguments: '{}' } },
      ],
      finishReason: 'tool_calls',
    }).mockResolvedValueOnce(finalResult('done'));

    const result = await runAgentTurn({
      config: CONFIG,
      messages: MESSAGES,
      tools: [slow, fast],
      context: context(),
    });

    expect(order).toEqual(['fast', 'slow']);
    const toolMessages = result.messages.filter((message) => message.role === 'tool');
    expect(toolMessages.map((message) => message.tool_call_id)).toEqual(['slow', 'fast']);
  });

  it('executes one write per turn and answers the rest with NOT_EXECUTED', async () => {
    const first = vi.fn(() => ({ ok: true, summary: 'first write' }));
    const second = vi.fn(() => ({ ok: true, summary: 'second write' }));
    const write = (name: string, execute: typeof first): AgentTool => ({
      name,
      permission: 'write',
      definition: definition(name),
      execute,
    });
    mockedStream.mockResolvedValueOnce({
      content: '',
      toolCalls: [
        { id: 'w1', type: 'function', function: { name: 'write_one', arguments: '{}' } },
        { id: 'w2', type: 'function', function: { name: 'write_two', arguments: '{}' } },
      ],
      finishReason: 'tool_calls',
    })
      .mockResolvedValueOnce(finalResult('done'))
      .mockResolvedValueOnce(finalResult('done'));

    const result = await runAgentTurn({
      config: CONFIG,
      messages: MESSAGES,
      tools: [write('write_one', first), write('write_two', second)],
      context: context(),
      requestApproval: vi.fn().mockResolvedValue(true),
    });

    expect(first).toHaveBeenCalledTimes(1);
    expect(second).not.toHaveBeenCalled();
    expect(result.toolEvents[1].result?.summary).toContain('NOT_EXECUTED');
  });

  it('reuses a session grant instead of asking again', async () => {
    const execute = vi.fn(() => ({ ok: true, summary: 'wrote' }));
    const requestApproval = vi.fn().mockResolvedValue('session');
    mockedStream
      .mockResolvedValueOnce(toolCallResult('write_thing', { value: 1 }, 'c1'))
      .mockResolvedValueOnce(toolCallResult('write_thing', { value: 2 }, 'c2'))
      .mockResolvedValueOnce(finalResult('done'));

    const result = await runAgentTurn({
      config: CONFIG,
      messages: MESSAGES,
      tools: [writeTool(execute)],
      context: context(),
      requestApproval,
    });

    expect(requestApproval).toHaveBeenCalledTimes(1);
    expect(execute).toHaveBeenCalledTimes(2);
    expect(result.toolCalls[1].scope).toBe('session');
  });

  it('replays a parked write without another model call', async () => {
    const execute = vi.fn(() => ({ ok: true, summary: 'wrote' }));
    const parked = [
      { role: 'user' as const, content: 'change it' },
      {
        role: 'assistant' as const,
        content: '',
        tool_calls: [{ id: 'pending', type: 'function' as const, function: { name: 'write_thing', arguments: '{"value":7}' } }],
      },
    ];
    mockedStream.mockResolvedValueOnce(finalResult('Applied.'));

    const result = await runAgentTurn({
      config: CONFIG,
      messages: parked,
      tools: [writeTool(execute)],
      context: context(),
      resume: true,
      requestApproval: vi.fn().mockResolvedValue(true),
    });

    expect(execute).toHaveBeenCalledWith({ value: 7 }, expect.anything());
    expect(mockedStream).toHaveBeenCalledTimes(1);
    expect(result.content).toBe('Applied.');
  });

  it('adds a segment to the budget instead of resetting it', async () => {
    mockedStream.mockResolvedValue(toolCallResult('read_thing', {}));

    const result = await runAgentTurn({
      config: CONFIG,
      messages: MESSAGES,
      tools: [readTool()],
      context: context(),
      stepsUsed: 2,
      maxSteps: 2,
    });

    expect(result.budget).toBe(4);
    expect(result.steps).toBe(2);
    expect(result.stepsUsed).toBe(4);
    expect(mockedStream).toHaveBeenCalledTimes(2);
  });

  it('checkpoints before an approval waits and after the tool runs', async () => {
    const states: string[] = [];
    let pendingSeen: unknown;
    mockedStream
      .mockResolvedValueOnce(toolCallResult('write_thing', { value: 1 }))
      .mockResolvedValueOnce(finalResult('done'));

    await runAgentTurn({
      config: CONFIG,
      messages: MESSAGES,
      tools: [writeTool()],
      context: context(),
      requestApproval: async (request) => {
        pendingSeen = request.tool.name;
        return true;
      },
      onCheckpoint: (state) => {
        states.push(state.status);
      },
    });

    expect(pendingSeen).toBe('write_thing');
    expect(states).toContain('awaiting-approval');
    expect(states.at(-1)).toBe('running');
  });
});
