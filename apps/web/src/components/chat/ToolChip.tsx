import type { ToolEvent } from '@twiggy/shared';
import { AlertCircle, Check, ChevronRight, Loader2, Wrench } from 'lucide-react';

/** One tool call: its name and time, and on opening, what went in and what came back. */
export function ToolChip({ tool }: { tool: ToolEvent }) {
  const Status =
    tool.status === 'running' ? Loader2 : tool.status === 'error' ? AlertCircle : Check;
  return (
    <details className="group max-w-full text-xs" data-testid="tool-chip">
      <summary className="inline-flex max-w-full list-none items-center gap-1.5 rounded-full border border-line bg-white px-2.5 py-1 text-muted hover:border-brand-300">
        <Wrench className="size-3 shrink-0" aria-hidden />
        <span className="truncate font-mono font-medium text-ink">{tool.name}</span>
        {tool.duration_ms !== undefined && <span>{tool.duration_ms} ms</span>}
        <Status
          className={
            tool.status === 'running'
              ? 'size-3 animate-spin'
              : tool.status === 'error'
                ? 'size-3 text-red-600'
                : 'size-3 text-green-700'
          }
          aria-label={tool.status}
        />
        <ChevronRight className="size-3 transition group-open:rotate-90" aria-hidden />
      </summary>
      <dl className="mt-1 space-y-1 rounded-xl border border-line bg-white p-2.5">
        <div>
          <dt className="font-semibold">Arguments</dt>
          <dd>
            <pre className="overflow-x-auto font-mono whitespace-pre-wrap text-muted">
              {JSON.stringify(tool.args, null, 1)}
            </pre>
          </dd>
        </div>
        <div>
          <dt className="font-semibold">Result</dt>
          <dd className="text-muted">{tool.summary ?? 'Running…'}</dd>
        </div>
      </dl>
    </details>
  );
}
