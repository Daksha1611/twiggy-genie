import { Check, Copy, KeyRound, Plug } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { Page } from '../components/Layout';
import { Badge, Button, Card, cn, Empty, ErrorNote, inputClass, Loading } from '../components/ui';
import { api, messageOf } from '../lib/api';
import { clientSetups } from '../lib/clientSetup';
import { dateTime } from '../lib/format';
import { useLoad } from '../lib/hooks';

interface Token {
  id: string;
  label: string;
  created_at: string;
  last_used_at: string | null;
  revoked_at: string | null;
}

function Snippet({ code }: { code: string }) {
  const [copied, setCopied] = useState(false);
  async function copy() {
    await navigator.clipboard.writeText(code);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  }
  return (
    <div className="relative">
      <pre className="overflow-x-auto rounded-xl bg-ink p-3 pr-12 text-xs text-paper">{code}</pre>
      <Button
        variant="outline"
        size="icon"
        className="absolute top-2 right-2 size-8"
        aria-label="Copy"
        onClick={() => void copy()}
      >
        {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
      </Button>
    </div>
  );
}

export function Connect() {
  const { data, error, reload } = useLoad<{ tokens: Token[] }>('/mcp-tokens');
  const [label, setLabel] = useState('');
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  /** Shown once: the server keeps only its hash. */
  const [created, setCreated] = useState<string | null>(null);
  const [client, setClient] = useState(0);

  const url = `${window.location.origin}/mcp`;
  const setups = clientSetups(url, created ?? '<token>');

  async function create(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setFailed(null);
    try {
      const made = await api<{ token: string }>('/mcp-tokens', {
        method: 'POST',
        body: { label: label.trim() },
      });
      setCreated(made.token);
      setLabel('');
      reload();
    } catch (caught) {
      setFailed(messageOf(caught));
    }
    setBusy(false);
  }

  async function revoke(id: string) {
    setFailed(null);
    try {
      await api(`/mcp-tokens/${id}`, { method: 'DELETE' });
    } catch (caught) {
      setFailed(messageOf(caught));
    }
    reload();
  }

  return (
    <Page
      title="Connect your own agent"
      intro="Any MCP client can order for you, under the same diet, allergy and confirmation rules."
    >
      <Card>
        <h2 className="font-bold">Access tokens</h2>
        <form onSubmit={(e) => void create(e)} className="mt-3 flex gap-2">
          <input
            className={inputClass}
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            placeholder="Label, such as laptop"
            aria-label="Token label"
            maxLength={60}
          />
          <Button type="submit" busy={busy} className="shrink-0">
            <KeyRound className="size-4" /> Create
          </Button>
        </form>
        {failed && (
          <div className="mt-3">
            <ErrorNote>{failed}</ErrorNote>
          </div>
        )}
        {created && (
          <div
            className="mt-3 rounded-xl border border-brand-200 bg-brand-50 p-3"
            data-testid="new-token"
          >
            <p className="mb-2 text-sm font-semibold">
              Copy this token now. It will not be shown again.
            </p>
            <Snippet code={created} />
          </div>
        )}
        {error && (
          <div className="mt-3">
            <ErrorNote onRetry={reload}>{error}</ErrorNote>
          </div>
        )}
        {!data ? (
          !error && (
            <div className="mt-3">
              <Loading label="Loading tokens" />
            </div>
          )
        ) : data.tokens.length === 0 ? (
          <Empty icon={<Plug className="size-5" />} title="No tokens yet">
            Create one to connect a client.
          </Empty>
        ) : (
          <ul className="mt-3 divide-y divide-line">
            {data.tokens.map((token) => (
              <li key={token.id} className="flex items-center justify-between gap-3 py-2">
                <div className="min-w-0">
                  <p className={cn('truncate font-semibold', token.revoked_at && 'text-muted')}>
                    {token.label || 'Unnamed token'}
                  </p>
                  <p className="text-xs text-muted">
                    Created {dateTime(token.created_at)} ·{' '}
                    {token.last_used_at
                      ? `last used ${dateTime(token.last_used_at)}`
                      : 'never used'}
                  </p>
                </div>
                {token.revoked_at ? (
                  <Badge className="bg-line text-muted">Revoked</Badge>
                ) : (
                  <Button variant="danger" size="sm" onClick={() => void revoke(token.id)}>
                    Revoke
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card>
        <h2 className="font-bold">Client setup</h2>
        <div className="mt-3 flex flex-wrap gap-2" role="tablist">
          {setups.map((setup, i) => (
            <Button
              key={setup.name}
              role="tab"
              aria-selected={i === client}
              variant={i === client ? 'primary' : 'outline'}
              size="sm"
              onClick={() => setClient(i)}
            >
              {setup.name}
            </Button>
          ))}
        </div>
        <p className="mt-3 mb-2 text-sm text-muted">{setups[client]!.steps}</p>
        <Snippet code={setups[client]!.code} />
      </Card>
    </Page>
  );
}
