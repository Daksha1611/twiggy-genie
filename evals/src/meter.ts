/** Counts what each model answered and the tokens the provider says it used. */
import type { LanguageModelV4, LanguageModelV4StreamPart } from '@ai-sdk/provider';

export interface Request {
  model: string;
  input: number;
  output: number;
}

type Finish = Extract<LanguageModelV4StreamPart, { type: 'finish' }>;

const counted = (part: Pick<Finish, 'usage' | 'providerMetadata'>): Request => ({
  model: String(part.providerMetadata?.twiggy?.model ?? 'unknown'),
  input: part.usage.inputTokens.total ?? 0,
  output: part.usage.outputTokens.total ?? 0,
});

export function metered(model: LanguageModelV4, requests: Request[]): LanguageModelV4 {
  return {
    ...model,
    async doStream(options) {
      const result = await model.doStream(options);
      const meter = new TransformStream<LanguageModelV4StreamPart, LanguageModelV4StreamPart>({
        transform(part, controller) {
          if (part.type === 'finish') requests.push(counted(part));
          controller.enqueue(part);
        },
      });
      return { ...result, stream: result.stream.pipeThrough(meter) };
    },
    async doGenerate(options) {
      const result = await model.doGenerate(options);
      requests.push(counted(result));
      return result;
    },
  };
}
