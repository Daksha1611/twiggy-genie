/** Reads Genie's reply: an AI SDK UI message stream, as server-sent events. */
import type { ChatPart, GenieData } from '@twiggy/shared';

export type StreamEvent = ChatPart | { type: 'cart'; data: GenieData['cart'] };

/** One `data:` line of the stream, or nothing for the lines that only mark its shape. */
export function parseLine(line: string): StreamEvent | null {
  if (!line.startsWith('data: ') || line === 'data: [DONE]') return null;
  const part = JSON.parse(line.slice(6)) as {
    type: string;
    delta?: string;
    data?: unknown;
    errorText?: string;
  };
  if (part.type === 'text-delta') return { type: 'text', text: part.delta ?? '' };
  if (part.type === 'error') throw new Error(part.errorText ?? 'The reply stopped.');
  if (!part.type.startsWith('data-')) return null;
  return { type: part.type.slice(5), data: part.data } as StreamEvent;
}

export async function readStream(
  res: Response,
  onEvent: (event: StreamEvent) => void,
): Promise<void> {
  const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader();
  let text = '';
  for (;;) {
    const { value, done } = await reader.read();
    text += value ?? '';
    const lines = text.split('\n');
    // The last piece may be half a line.
    text = done ? '' : lines.pop()!;
    for (const line of lines) {
      const event = parseLine(line.trimEnd());
      if (event) onEvent(event);
    }
    if (done) return;
  }
}
