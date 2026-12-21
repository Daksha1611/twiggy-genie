import { FlaskConical } from 'lucide-react';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { Page } from '../components/Layout';
import { Card, Empty, ErrorNote, Loading } from '../components/ui';
import { useLoad } from '../lib/hooks';

export function Evals() {
  const { data, error, reload } = useLoad<{ report: string | null }>('/evals/report');
  return (
    <Page title="Evals" intro="The latest report of the agent evaluation.">
      {error && <ErrorNote onRetry={reload}>{error}</ErrorNote>}
      {!data ? (
        !error && <Loading label="Loading report" />
      ) : data.report === null ? (
        <Card>
          <Empty icon={<FlaskConical className="size-5" />} title="No report yet">
            It appears here after an eval run writes <code>evals/results/REPORT.md</code>.
          </Empty>
        </Card>
      ) : (
        <Card className="report">
          <Markdown remarkPlugins={[remarkGfm]}>{data.report}</Markdown>
        </Card>
      )}
    </Page>
  );
}
