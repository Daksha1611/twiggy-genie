import type { ChatPart } from '@twiggy/shared';
import { addChatPart } from '@twiggy/shared';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import { describe, expect, it } from 'vitest';
import { PreviewCard } from '../src/components/chat/cards';
import { parseLine } from '../src/lib/chatStream';
import { clientSetups } from '../src/lib/clientSetup';
import { AuthProvider } from '../src/lib/auth';
import { Login } from '../src/pages/AuthPages';

const line = (part: object) => `data: ${JSON.stringify(part)}`;

describe('the sign-in page', () => {
  it('has the product name and a form', () => {
    const html = renderToStaticMarkup(
      <AuthProvider>
        <MemoryRouter>
          <Login />
        </MemoryRouter>
      </AuthProvider>,
    );
    expect(html).toContain('Genie');
    expect(html).toContain('type="password"');
  });
});

describe('the chat stream', () => {
  it('is read into text and data events', () => {
    expect(parseLine(line({ type: 'text-delta', id: 't', delta: 'Hi' }))).toEqual({
      type: 'text',
      text: 'Hi',
    });
    expect(parseLine(line({ type: 'data-question', data: { question: 'Which?' } }))).toEqual({
      type: 'question',
      data: { question: 'Which?' },
    });
    expect(parseLine(line({ type: 'start' }))).toBeNull();
    expect(parseLine('data: [DONE]')).toBeNull();
    expect(() => parseLine(line({ type: 'error', errorText: 'No.' }))).toThrow('No.');
  });

  it('builds a message: text runs on, a finished tool replaces its running self', () => {
    const tool = (status: 'running' | 'done'): ChatPart => ({
      type: 'tool',
      data: { id: '1', name: 'view_cart', args: {}, status },
    });
    const parts = [
      tool('running'),
      tool('done'),
      { type: 'text', text: 'Here ' } as const,
      { type: 'text', text: 'it is.' } as const,
    ].reduce<ChatPart[]>(addChatPart, []);

    expect(parts).toEqual([tool('done'), { type: 'text', text: 'Here it is.' }]);
  });
});

describe('the preview card', () => {
  const preview = {
    restaurant: { name: 'Test Kitchen' },
    items: [{ dish_id: 'D1', name: 'Veg Korma', qty: 2, line_total: 400 }],
    total: 400,
    eta_min: 30,
    expires_at: new Date(Date.now() + 300_000).toISOString(),
    safety_receipt: [{ check: 'allergens', pass: true, detail: 'No listed allergen.' }],
    requires_reconfirm: false,
  } as unknown as Parameters<typeof PreviewCard>[0]['preview'];
  const card = (live: boolean) =>
    renderToStaticMarkup(
      <PreviewCard preview={preview} live={live} busy={false} onYes={() => {}} onEdit={() => {}} />,
    );

  it('shows the receipt and, while it is the newest, the buttons', () => {
    expect(card(true)).toContain('✓');
    expect(card(true)).toContain('Yes, place order');
    expect(card(true)).toContain('₹400');
    expect(card(false)).not.toContain('Yes, place order');
  });
});

describe('the client settings', () => {
  it('carry the address and the token', () => {
    for (const { code } of clientSetups('http://host/mcp', 'twg_abc')) {
      expect(code).toContain('http://host/mcp');
      expect(code).toContain('Bearer twg_abc');
    }
  });
});
