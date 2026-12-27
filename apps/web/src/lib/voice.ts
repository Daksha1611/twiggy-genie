/**
 * Voice through the browser's own Web Speech API: nothing to sign up for and no key. Where a
 * browser lacks it, the buttons are not shown. Chrome sends the audio to Google to be recognised.
 */
import type { ChatPart } from '@twiggy/shared';
import { useCallback, useEffect, useRef, useState } from 'react';

export type VoiceLang = 'en-IN' | 'hi-IN';

/** The parts of `SpeechRecognition` used here; TypeScript's DOM types leave it out. */
interface Recognition {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  abort(): void;
}

function recognitionClass(): (new () => Recognition) | undefined {
  const scope = globalThis as unknown as Record<string, (new () => Recognition) | undefined>;
  return scope.SpeechRecognition ?? scope.webkitSpeechRecognition;
}

const PROBLEMS: Record<string, string> = {
  'not-allowed': 'The microphone is blocked. Allow it for this site and try again.',
  'no-speech': 'I did not hear anything.',
  network: 'Voice needs an internet connection.',
};

/** One thing said at a time: `onHeard` gets it once the speaker stops. */
export function useListening(onHeard: (text: string) => void, onProblem: (text: string) => void) {
  const [listening, setListening] = useState(false);
  const current = useRef<Recognition | null>(null);
  const Recognition = recognitionClass();

  const stop = useCallback(() => {
    current.current?.abort();
    current.current = null;
    setListening(false);
  }, []);
  useEffect(() => stop, [stop]);

  function start(lang: VoiceLang) {
    if (!Recognition) return;
    stop();
    // Or the microphone would hear the reply being read out.
    globalThis.speechSynthesis?.cancel();
    const recognition = new Recognition();
    recognition.lang = lang;
    recognition.interimResults = false;
    recognition.maxAlternatives = 1;
    recognition.onresult = (event) => {
      const text = event.results[0]?.[0]?.transcript.trim();
      if (text) onHeard(text);
    };
    recognition.onerror = (event) => {
      if (event.error !== 'aborted') onProblem(PROBLEMS[event.error] ?? 'Voice did not work.');
    };
    recognition.onend = () => setListening(false);
    current.current = recognition;
    setListening(true);
    recognition.start();
  }

  return { supported: Boolean(Recognition), listening, start, stop };
}

export const canSpeak = () => 'speechSynthesis' in globalThis;

/** A reply as it should sound: no markdown, and the total of an order that is waiting for a yes. */
export function spoken(parts: readonly ChatPart[]): string {
  const said = parts.map((part) => {
    if (part.type === 'text') return part.text;
    if (part.type === 'preview')
      return `The total is ${part.data.total} rupees, from ${part.data.restaurant.name}.`;
    if (part.type === 'reconfirm') return part.data.message.split('.').slice(0, 2).join('.') + '.';
    if (part.type === 'busy') return part.data.message;
    return '';
  });
  return said
    .join(' ')
    .replace(/₹\s?([\d,]+)/g, '$1 rupees')
    .replace(/[*_`#>|]+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function speak(text: string, lang: VoiceLang) {
  if (!canSpeak() || !text) return;
  const speech = globalThis.speechSynthesis;
  speech.cancel();
  const utterance = new SpeechSynthesisUtterance(text);
  // The reply's own script decides the voice: Hindi text read by an English one is noise.
  utterance.lang = /[\u0900-\u097F]/.test(text) ? 'hi-IN' : lang === 'hi-IN' ? 'hi-IN' : 'en-IN';
  speech.speak(utterance);
}
