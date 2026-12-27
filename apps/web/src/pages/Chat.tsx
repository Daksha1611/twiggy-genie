import { addChatPart, type ChatHistory, type SuggestionsView, type Usual } from '@twiggy/shared';
import {
  MessageSquarePlus,
  Mic,
  SendHorizontal,
  ShoppingBag,
  Sparkles,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { CartPanel, useCart } from '../components/CartPanel';
import { MessageView, type Actions, type Message } from '../components/chat/MessageView';
import { Button, Empty, ErrorNote, inputClass, Loading } from '../components/ui';
import { api, ApiError, messageOf, request } from '../lib/api';
import { useAuth } from '../lib/auth';
import { readStream } from '../lib/chatStream';
import { rupees } from '../lib/format';
import { canSpeak, speak, spoken, useListening, type VoiceLang } from '../lib/voice';

interface Greeting {
  greeting: string;
  usual: (Usual & { label: string }) | null;
}

/** Shown until the server's own ideas arrive, or if they do not. */
const SUGGESTIONS = [
  'Something spicy and veg under ₹300',
  'Biryani for two',
  'Something sweet',
  'Lunch in 30 minutes',
].map((text) => ({ label: text, message: text }));

const isFinal = (error: unknown) =>
  error instanceof ApiError &&
  error.status >= 400 &&
  error.status < 500 &&
  error.status !== 429 &&
  error.code !== 'BUSY';

const newId = () =>
  // randomUUID needs a secure page; a phone on the local network is not one.
  globalThis.crypto.randomUUID?.() ?? `c${Date.now()}-${Math.random().toString(36).slice(2)}`;

export function Chat() {
  const { me } = useAuth();
  const storageKey = `twiggy.chat.${me!.user.id}`;
  const [conversationId, setConversationId] = useState('');
  const [messages, setMessages] = useState<Message[] | null>(null);
  const [greeting, setGreeting] = useState<Greeting | null>(null);
  const [ideas, setIdeas] = useState<SuggestionsView | null>(null);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [cartOpen, setCartOpen] = useState(false);
  /** A message whose button the server has refused for good. */
  const [refused, setRefused] = useState<string | null>(null);
  const [lang, setLang] = useState<VoiceLang>('en-IN');
  const [readAloud, setReadAloud] = useState(
    () => localStorage.getItem('twiggy.readAloud') === 'on',
  );
  const inputRef = useRef<HTMLInputElement>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const cart = useCart();

  const load = useCallback(() => {
    const stored = localStorage.getItem(storageKey);
    const query = stored ? `?conversationId=${encodeURIComponent(stored)}` : '';
    return api<ChatHistory>(`/chat/history${query}`).then(
      (history) => {
        const id = history.conversationId ?? newId();
        localStorage.setItem(storageKey, id);
        setConversationId(id);
        setMessages(history.messages.map((m) => ({ ...m, key: newId() })));
        setError(null);
      },
      (caught: unknown) => setError(messageOf(caught)),
    );
  }, [storageKey]);

  useEffect(() => {
    void load();
  }, [load]);

  const fresh = messages?.length === 0;
  useEffect(() => {
    if (!fresh) return;
    // Without the greeting the chat still works, so a failure here is not shown.
    void api<Greeting>('/chat/greeting').then(setGreeting, () => setGreeting(null));
    void api<SuggestionsView>('/chat/suggestions').then(setIdeas, () => setIdeas(null));
  }, [fresh, conversationId]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: 'end' });
  }, [messages]);

  /** Sends one request to Genie and shows the reply as it arrives. */
  async function run(path: string, body: object, said: string) {
    if (sending) return;
    setSending(true);
    setError(null);
    const tapped = messages?.at(-1)?.key;
    const user: Message = { key: newId(), role: 'user', parts: [{ type: 'text', text: said }] };
    const reply: Message = { key: newId(), role: 'assistant', parts: [] };
    setMessages((all) => [...(all ?? []), user, reply]);
    let answered = false;
    try {
      const res = await request(path, { method: 'POST', body: { conversationId, ...body } });
      await readStream(res, (event) => {
        answered = true;
        if (event.type === 'cart') return;
        setMessages((all) =>
          (all ?? []).map((m) =>
            m.key === reply.key ? { ...m, parts: addChatPart(m.parts, event) } : m,
          ),
        );
      });
    } catch (caught) {
      setError(messageOf(caught));
      // A used, expired or outdated confirmation stays refused; "busy" and "too many" pass.
      if (path === '/chat/confirm' && isFinal(caught)) setRefused(tapped ?? null);
      if (!answered) {
        setMessages((all) => (all ?? []).filter((m) => m !== user && m.key !== reply.key));
        if (path === '/chat') setInput(said);
      }
    } finally {
      setSending(false);
    }
  }

  const lastSaid = [...(messages ?? [])]
    .reverse()
    .find((m) => m.role === 'user' && m.parts[0]?.type === 'text')?.parts[0];

  const actions: Actions = {
    send: (message) => void run('/chat', { message }, message),
    confirm: (body) =>
      void run(
        '/chat/confirm',
        body,
        'confirmation_id' in body ? '(tapped Yes)' : '(tapped Cancel)',
      ),
    edit: () => {
      setInput('Change ');
      inputRef.current?.focus();
    },
    retry:
      lastSaid?.type === 'text' && !lastSaid.text.startsWith('(')
        ? () => actions.send(lastSaid.text)
        : undefined,
  };

  function submit(event: FormEvent) {
    event.preventDefault();
    const message = input.trim();
    if (!message || sending) return;
    setInput('');
    actions.send(message);
  }

  const voice = useListening(
    // What was said is sent as it is, so a spoken "yes" is read like a typed one.
    (heard) => actions.send(heard),
    (problem) => setError(problem),
  );

  // Reads a reply out once it has finished arriving.
  const wasSending = useRef(false);
  useEffect(() => {
    const reply = messages?.at(-1);
    if (wasSending.current && !sending && readAloud && reply?.role === 'assistant') {
      speak(spoken(reply.parts), lang);
    }
    wasSending.current = sending;
  }, [sending, messages, readAloud, lang]);

  function toggleReadAloud() {
    const on = !readAloud;
    setReadAloud(on);
    localStorage.setItem('twiggy.readAloud', on ? 'on' : 'off');
    if (!on) globalThis.speechSynthesis?.cancel();
  }

  function startOver() {
    const id = newId();
    localStorage.setItem(storageKey, id);
    setConversationId(id);
    setGreeting(null);
    setMessages([]);
    setError(null);
  }

  const budget = me!.profile!.budget;

  return (
    <div className="mx-auto flex min-h-0 w-full max-w-6xl flex-1 gap-4 lg:px-4 lg:py-3">
      <section className="flex min-w-0 flex-1 flex-col" aria-label="Chat with Genie">
        <div className="flex-1 space-y-4 overflow-y-auto px-3 py-4 lg:px-1" aria-live="polite">
          {messages === null ? (
            !error && <Loading label="Loading your chat" />
          ) : messages.length === 0 ? (
            <Empty
              icon={<Sparkles className="size-6" />}
              title={greeting?.greeting ?? 'Hi, I am Genie. What would you like to eat?'}
            >
              <p>Tell me in English, Hindi or Hinglish. Nothing is ordered without your yes.</p>
              {ideas?.suggestions.length ? (
                <p className="mt-3 text-sm font-medium" data-testid="ideas-headline">
                  {ideas.headline}
                </p>
              ) : null}
              <div className="mt-4 flex flex-wrap justify-center gap-2">
                {greeting?.usual && (
                  <Button
                    size="sm"
                    className="rounded-full"
                    data-testid="usual-chip"
                    onClick={() => void run('/chat/usual', {}, 'My usual, please.')}
                  >
                    {greeting.usual.label}
                  </Button>
                )}
                {(ideas?.suggestions.length ? ideas.suggestions : SUGGESTIONS).map((idea) => (
                  <Button
                    key={idea.label}
                    variant="outline"
                    size="sm"
                    className="rounded-full"
                    onClick={() => actions.send(idea.message)}
                  >
                    {idea.label}
                  </Button>
                ))}
              </div>
            </Empty>
          ) : (
            messages.map((message, i) => (
              <MessageView
                key={message.key}
                message={message}
                live={i === messages.length - 1 && message.key !== refused}
                busy={sending}
                actions={actions}
              />
            ))
          )}
          <div ref={endRef} />
        </div>

        <div className="space-y-2 border-t border-line bg-paper px-3 py-3 lg:px-1">
          {error && (
            <ErrorNote onRetry={messages === null ? () => void load() : undefined}>
              {error}
            </ErrorNote>
          )}
          {cart.count > 0 && (
            <Button
              variant="outline"
              className="w-full justify-between lg:hidden"
              onClick={() => setCartOpen(true)}
            >
              <span className="flex items-center gap-2">
                <ShoppingBag className="size-4 text-brand-600" /> Cart · {cart.count}
              </span>
              <span>{rupees(cart.cart!.total)}</span>
            </Button>
          )}
          {(voice.supported || canSpeak()) && (
            <div className="flex items-center justify-end gap-1 text-xs">
              {voice.supported && (
                <Button
                  variant="ghost"
                  size="sm"
                  aria-label={`Voice language: ${lang === 'en-IN' ? 'English' : 'Hindi'}`}
                  onClick={() => setLang(lang === 'en-IN' ? 'hi-IN' : 'en-IN')}
                >
                  {lang === 'en-IN' ? 'English' : 'हिन्दी'}
                </Button>
              )}
              {canSpeak() && (
                <Button
                  variant="ghost"
                  size="sm"
                  aria-pressed={readAloud}
                  aria-label="Read replies aloud"
                  title="Read replies aloud"
                  onClick={toggleReadAloud}
                >
                  {readAloud ? <Volume2 className="size-4" /> : <VolumeX className="size-4" />}
                </Button>
              )}
            </div>
          )}
          <form onSubmit={submit} className="flex gap-2">
            <Button
              variant="ghost"
              size="icon"
              className="size-11 shrink-0"
              aria-label="New chat"
              title="New chat"
              onClick={startOver}
              disabled={sending || !messages?.length}
            >
              <MessageSquarePlus className="size-5" />
            </Button>
            {voice.supported && (
              <Button
                variant={voice.listening ? 'primary' : 'ghost'}
                size="icon"
                className="size-11 shrink-0"
                aria-pressed={voice.listening}
                aria-label={voice.listening ? 'Stop listening' : 'Speak'}
                title={voice.listening ? 'Stop listening' : 'Speak'}
                disabled={sending || messages === null}
                onClick={() => (voice.listening ? voice.stop() : voice.start(lang))}
              >
                <Mic className="size-5" />
              </Button>
            )}
            <input
              ref={inputRef}
              className={inputClass}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="What would you like to eat?"
              aria-label="Message Genie"
              maxLength={2000}
              data-testid="chat-input"
              disabled={messages === null}
            />
            <Button
              type="submit"
              size="icon"
              className="size-11 shrink-0"
              aria-label="Send"
              busy={sending}
              disabled={!input.trim()}
            >
              {!sending && <SendHorizontal className="size-5" />}
            </Button>
          </form>
        </div>
      </section>

      <aside className="hidden w-80 shrink-0 overflow-y-auto rounded-2xl border border-line bg-white p-4 lg:block">
        <CartPanel state={cart} budget={budget} />
      </aside>

      {cartOpen && (
        <div className="fixed inset-0 z-20 flex flex-col justify-end bg-ink/40 lg:hidden">
          <button
            type="button"
            className="flex-1"
            aria-label="Close cart"
            onClick={() => setCartOpen(false)}
          />
          <div className="max-h-[80dvh] overflow-y-auto rounded-t-3xl bg-white p-4 shadow-xl">
            <div className="flex justify-end">
              <Button
                variant="ghost"
                size="icon"
                aria-label="Close cart"
                onClick={() => setCartOpen(false)}
              >
                <X className="size-5" />
              </Button>
            </div>
            <CartPanel state={cart} budget={budget} />
          </div>
        </div>
      )}
    </div>
  );
}
