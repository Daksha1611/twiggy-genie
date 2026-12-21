import type { ChatPart, GenieData, ToolEvent } from '@twiggy/shared';
import { Sparkles } from 'lucide-react';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { OrderTracker } from '../OrderTracker';
import { Button } from '../ui';
import {
  BusyCard,
  CancelCard,
  CancelledCard,
  PlacedNote,
  PreviewCard,
  ReconfirmCard,
} from './cards';
import { ToolChip } from './ToolChip';

export interface Message {
  key: string;
  role: 'user' | 'assistant';
  parts: ChatPart[];
}

export interface Actions {
  send: (message: string) => void;
  confirm: (body: { confirmation_id: string } | { cancel_order_id: string }) => void;
  edit: () => void;
  retry?: () => void;
}

/** What code writes as the user's side of a button. */
const TAPPED: Record<string, string> = {
  '(tapped Yes)': 'You tapped Yes',
  '(tapped Cancel)': 'You tapped Cancel',
};

type Block = { type: 'tools'; tools: ToolEvent[] } | Exclude<ChatPart, { type: 'tool' }>;

/** Tool calls in a row become one block; of several previews only the last still stands. */
function blocksOf(parts: ChatPart[]): Block[] {
  const lastPreview = parts.findLastIndex((p) => p.type === 'preview');
  const busy = parts.find((p) => p.type === 'busy');
  return parts.reduce<Block[]>((blocks, part, i) => {
    if (part.type === 'preview' && i !== lastPreview) return blocks;
    if (part.type === 'tool') {
      const last = blocks.at(-1);
      if (last?.type === 'tools') last.tools.push(part.data);
      else blocks.push({ type: 'tools', tools: [part.data] });
      return blocks;
    }
    if (part.type === 'text') {
      // The busy card says it instead.
      const text = (busy ? part.text.replace(busy.data.message, '') : part.text).trim();
      if (text) blocks.push({ type: 'text', text });
      return blocks;
    }
    blocks.push(part);
    return blocks;
  }, []);
}

function Question({
  data,
  live,
  onPick,
}: {
  data: GenieData['question'];
  live: boolean;
  onPick: (option: string) => void;
}) {
  return (
    <div className="flex flex-wrap gap-2" data-testid="question-options">
      {data.options.map((option) => (
        <Button
          key={option}
          variant="outline"
          size="sm"
          className="rounded-full text-left"
          disabled={!live}
          onClick={() => onPick(option)}
        >
          {option}
        </Button>
      ))}
    </div>
  );
}

export function MessageView({
  message,
  live,
  busy,
  actions,
}: {
  message: Message;
  /** The newest reply: its buttons work, once it has finished. */
  live: boolean;
  busy: boolean;
  actions: Actions;
}) {
  if (message.role === 'user') {
    const text = message.parts.map((p) => (p.type === 'text' ? p.text : '')).join('');
    return TAPPED[text] ? (
      <p className="text-center text-xs text-muted">{TAPPED[text]}</p>
    ) : (
      <div className="flex justify-end">
        <p className="max-w-[85%] rounded-2xl rounded-br-md bg-brand-600 px-4 py-2 text-sm whitespace-pre-wrap text-white">
          {text}
        </p>
      </div>
    );
  }

  const blocks = blocksOf(message.parts);
  return (
    <div className="flex gap-2.5" data-testid="assistant-message">
      <div className="mt-0.5 grid size-7 shrink-0 place-items-center rounded-full bg-brand-100 text-brand-700">
        <Sparkles className="size-4" aria-hidden />
      </div>
      <div className="min-w-0 flex-1 space-y-2">
        {blocks.length === 0 && (
          <p className="flex gap-1 py-2" role="status" aria-label="Genie is typing">
            {[0, 150, 300].map((delay) => (
              <span
                key={delay}
                className="size-2 animate-bounce rounded-full bg-brand-300"
                style={{ animationDelay: `${delay}ms` }}
              />
            ))}
          </p>
        )}
        {blocks.map((block, i) => {
          switch (block.type) {
            case 'tools':
              return (
                <div key={i} className="flex flex-wrap items-start gap-1.5">
                  {block.tools.map((tool) => (
                    <ToolChip key={tool.id} tool={tool} />
                  ))}
                </div>
              );
            case 'text':
              return (
                <div
                  key={i}
                  className="prose-chat w-fit max-w-full rounded-2xl rounded-tl-md border border-line bg-white px-4 py-2 text-sm"
                >
                  {/* No links or images: replies can quote restaurant data. */}
                  <Markdown
                    remarkPlugins={[remarkGfm]}
                    disallowedElements={['a', 'img']}
                    unwrapDisallowed
                  >
                    {block.text}
                  </Markdown>
                </div>
              );
            case 'question':
              return (
                <Question key={i} data={block.data} live={live && !busy} onPick={actions.send} />
              );
            case 'preview':
              return (
                <PreviewCard
                  key={i}
                  preview={block.data}
                  live={live}
                  busy={busy}
                  onYes={() => actions.confirm({ confirmation_id: block.data.confirmation_id })}
                  onEdit={actions.edit}
                />
              );
            case 'reconfirm':
              return (
                <ReconfirmCard
                  key={i}
                  data={block.data}
                  live={live}
                  busy={busy}
                  onYes={() => actions.confirm({ confirmation_id: block.data.confirmation_id })}
                  onEdit={actions.edit}
                />
              );
            case 'order':
              return (
                <div key={i} className="space-y-2">
                  <PlacedNote />
                  <OrderTracker orderId={block.data.order_id} />
                </div>
              );
            case 'cancel':
              return (
                <CancelCard
                  key={i}
                  data={block.data}
                  live={live}
                  busy={busy}
                  onYes={() => actions.confirm({ cancel_order_id: block.data.order_id })}
                />
              );
            case 'cancelled':
              return <CancelledCard key={i} orderId={block.data.order_id} />;
            case 'busy':
              return (
                <BusyCard
                  key={i}
                  message={block.data.message}
                  onRetry={live && !busy ? actions.retry : undefined}
                />
              );
          }
        })}
      </div>
    </div>
  );
}
