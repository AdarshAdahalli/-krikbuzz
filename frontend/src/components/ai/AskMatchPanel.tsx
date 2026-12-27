import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertCircle,
  Loader2,
  LogIn,
  Mic,
  MicOff,
  Send,
  Sparkles,
  Square,
  Trash2,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { extractApiErrorMessage } from '../../services/authService';
import { askMatchQuestion } from '../../services/askService';
import { useAuthStore } from '../../store/useAuthStore';

const SUGGESTED_QUESTIONS = [
  'Who is the top scorer?',
  'What is the current run rate?',
  'How many sixes have been hit?',
  'Who has taken the most wickets?',
  'What happened on the last ball?',
] as const;

interface QAItem {
  id: string;
  question: string;
  answer: string;
}

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}

interface SpeechRecognitionResultLike {
  0: SpeechRecognitionAlternativeLike;
  isFinal: boolean;
}

interface SpeechRecognitionEventLike {
  results: ArrayLike<SpeechRecognitionResultLike>;
}

interface SpeechRecognitionErrorEventLike {
  error: string;
}

interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  start(): void;
  stop(): void;
  abort(): void;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') {
    return null;
  }
  const win = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return win.SpeechRecognition ?? win.webkitSpeechRecognition ?? null;
}

interface AskMatchPanelProps {
  matchId: string;
}

export function AskMatchPanel({ matchId }: AskMatchPanelProps) {
  const token = useAuthStore((s) => s.token);
  const [question, setQuestion] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [history, setHistory] = useState<QAItem[]>([]);

  // Voice input / TTS state (no raw audio stored).
  const [voiceSupported, setVoiceSupported] = useState(false);
  const [ttsSupported, setTtsSupported] = useState(false);
  const [isListening, setIsListening] = useState(false);
  const [voiceNotice, setVoiceNotice] = useState<string | null>(null);
  const [speakingId, setSpeakingId] = useState<string | null>(null);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);

  useEffect(() => {
    setVoiceSupported(getSpeechRecognitionCtor() !== null);
    setTtsSupported(typeof window !== 'undefined' && 'speechSynthesis' in window);
    return () => {
      try {
        recognitionRef.current?.abort();
      } catch {
        // Ignore abort cleanup error.
      }
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        try {
          window.speechSynthesis.cancel();
        } catch {
          // Ignore TTS cleanup error.
        }
      }
    };
  }, []);

  function stopListening() {
    const rec = recognitionRef.current;
    if (rec) {
      recognitionRef.current = null;
      try {
        rec.stop();
      } catch {
        // Ignore stop errors.
      }
    }
    setIsListening(false);
  }

  function startListening() {
    if (isListening) {
      stopListening();
      return;
    }
    if (!navigator.onLine) {
      setVoiceNotice('Voice recognition requires an active internet connection.');
      return;
    }
    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) {
      setVoiceNotice('Voice input is not supported in this browser.');
      return;
    }
    if (recognitionRef.current) {
      return;
    }

    setVoiceNotice(null);
    setErrorMessage(null);
    const recognition = new Ctor();
    recognition.lang = 'en-IN';
    recognition.continuous = false;
    recognition.interimResults = true;
    recognition.maxAlternatives = 1;

    recognition.onresult = (event) => {
      let combined = '';
      for (let i = 0; i < event.results.length; i += 1) {
        const res = event.results[i];
        if (res && res[0]?.transcript) {
          combined += res[0].transcript;
        }
      }
      if (combined.trim()) {
        setQuestion(combined.trim());
      }
    };

    recognition.onerror = (event) => {
      const code = event.error;
      if (code === 'not-allowed' || code === 'service-not-allowed') {
        setVoiceNotice('Microphone access was denied. Type your question or allow microphone access.');
      } else if (code === 'no-speech') {
        setVoiceNotice('No speech detected. Try again.');
      } else if (code === 'network') {
        setVoiceNotice('Voice recognition needs a network connection.');
      } else {
        setVoiceNotice('Could not capture voice input. Please try again or type.');
      }
      recognitionRef.current = null;
      setIsListening(false);
    };

    recognition.onend = () => {
      recognitionRef.current = null;
      setIsListening(false);
    };

    recognitionRef.current = recognition;
    try {
      recognition.start();
      setIsListening(true);
    } catch {
      recognitionRef.current = null;
      setIsListening(false);
      setVoiceNotice('Unable to start microphone right now.');
    }
  }

  function toggleSpeakAnswer(item: QAItem) {
    if (!ttsSupported || typeof window === 'undefined' || !('speechSynthesis' in window)) {
      return;
    }
    window.speechSynthesis.cancel();
    if (speakingId === item.id) {
      setSpeakingId(null);
      return;
    }
    const utterance = new SpeechSynthesisUtterance(item.answer);
    utterance.lang = 'en-IN';
    utterance.onend = () => setSpeakingId(null);
    utterance.onerror = () => setSpeakingId(null);
    setSpeakingId(item.id);
    window.speechSynthesis.speak(utterance);
  }

  async function submitQuestion(rawText: string) {
    const cleaned = rawText.trim();
    if (!cleaned || isLoading || !token) {
      return;
    }
    if (!navigator.onLine) {
      setErrorMessage('You are offline. Reconnect to ask live match questions.');
      return;
    }

    stopListening();
    setErrorMessage(null);
    setVoiceNotice(null);
    setIsLoading(true);
    try {
      const answer = await askMatchQuestion(matchId, cleaned);
      setHistory((prev) => [
        ...prev,
        {
          id: `${Date.now()}-${prev.length}`,
          question: cleaned,
          answer,
        },
      ]);
      setQuestion('');
    } catch (err) {
      setErrorMessage(extractApiErrorMessage(err, 'Unable to answer that question right now.'));
    } finally {
      setIsLoading(false);
    }
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void submitQuestion(question);
  }

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'Enter') {
      event.preventDefault();
      void submitQuestion(question);
    }
  }

  return (
    <section
      aria-labelledby="ask-match-heading"
      className="flex flex-col overflow-hidden rounded-2xl border border-[#26364D] bg-[#152238]"
    >
      <div className="flex items-center justify-between border-b border-[#26364D] px-4 py-3 sm:px-5">
        <div className="flex items-center gap-2">
          <Sparkles className="h-4 w-4 text-[#38BDF8]" aria-hidden="true" />
          <h2 id="ask-match-heading" className="text-sm font-bold text-[#F8FAFC] sm:text-base">
            Ask the Match
          </h2>
        </div>
        {history.length > 0 && (
          <button
            type="button"
            onClick={() => {
              if (ttsSupported) window.speechSynthesis.cancel();
              setSpeakingId(null);
              setHistory([]);
            }}
            className="inline-flex items-center gap-1 rounded-lg border border-[#26364D] bg-[#0F192B] px-2.5 py-1 text-xs font-medium text-[#94A3B8] transition hover:border-[#20D995]/50 hover:text-[#F8FAFC]"
          >
            <Trash2 className="h-3 w-3" aria-hidden="true" />
            Clear
          </button>
        )}
      </div>

      {!token ? (
        <div className="p-4 sm:p-5">
          <div className="flex flex-col items-start justify-between gap-3 rounded-xl border border-[#26364D] bg-[#0F192B] p-4 sm:flex-row sm:items-center">
            <p className="text-xs leading-relaxed text-[#94A3B8] sm:text-sm">
              Sign in to ask questions (by text or voice) answered strictly from live persisted match statistics.
            </p>
            <Link
              to="/login"
              className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-[#20D995] px-4 py-2 text-xs font-bold text-[#080F1E] transition hover:bg-[#20D995]/90 sm:text-sm"
            >
              <LogIn className="h-4 w-4" aria-hidden="true" />
              Login to Ask
            </Link>
          </div>
        </div>
      ) : (
        <div className="flex flex-col">
          {/* Conversation thread */}
          <div
            className="kb-scroll max-h-72 min-h-[160px] space-y-3 overflow-y-auto bg-[#0F192B] p-3.5 sm:p-4"
            aria-live="polite"
          >
            {history.length === 0 && !isLoading ? (
              <div className="space-y-3">
                <p className="text-xs text-[#94A3B8]">
                  Try a quick question or ask about scores, batters, bowlers, or overs:
                </p>
                <div className="flex flex-wrap gap-2" role="group" aria-label="Suggested match questions">
                  {SUGGESTED_QUESTIONS.map((q) => (
                    <button
                      key={q}
                      type="button"
                      disabled={isLoading}
                      onClick={() => void submitQuestion(q)}
                      className="rounded-full border border-[#26364D] bg-[#152238] px-3 py-1.5 text-left text-xs font-medium text-[#F8FAFC] transition hover:border-[#38BDF8]/60 hover:text-[#38BDF8] disabled:opacity-50"
                    >
                      {q}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <>
                {history.map((item) => (
                  <div key={item.id} className="space-y-2">
                    <div className="flex justify-end">
                      <p className="max-w-[85%] rounded-2xl rounded-br-sm border border-[#20D995]/30 bg-[#20D995]/15 px-3.5 py-2 text-xs font-medium text-[#F8FAFC] sm:text-sm">
                        {item.question}
                      </p>
                    </div>
                    <div className="flex items-start justify-start gap-2">
                      <div className="max-w-[88%] rounded-2xl rounded-bl-sm border border-[#26364D] bg-[#152238] px-3.5 py-2.5 text-xs leading-relaxed text-[#E2E8F0] sm:text-sm">
                        {item.answer}
                      </div>
                      {ttsSupported && (
                        <button
                          type="button"
                          onClick={() => toggleSpeakAnswer(item)}
                          aria-label={speakingId === item.id ? 'Stop reading answer' : 'Read answer aloud'}
                          className={`mt-1 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border transition ${
                            speakingId === item.id
                              ? 'border-[#38BDF8]/60 bg-[#38BDF8]/15 text-[#38BDF8]'
                              : 'border-[#26364D] bg-[#152238] text-[#94A3B8] hover:text-[#F8FAFC]'
                          }`}
                        >
                          {speakingId === item.id ? (
                            <VolumeX className="h-3.5 w-3.5" aria-hidden="true" />
                          ) : (
                            <Volume2 className="h-3.5 w-3.5" aria-hidden="true" />
                          )}
                        </button>
                      )}
                    </div>
                  </div>
                ))}
                {isLoading && (
                  <div className="flex justify-start">
                    <div className="inline-flex items-center gap-2 rounded-2xl border border-[#26364D] bg-[#152238] px-3.5 py-2 text-xs text-[#94A3B8]">
                      <Loader2 className="h-3.5 w-3.5 animate-spin text-[#38BDF8]" aria-hidden="true" />
                      Checking match stats…
                    </div>
                  </div>
                )}
              </>
            )}
          </div>

          {/* Input bar */}
          <div className="space-y-2.5 border-t border-[#26364D] bg-[#152238] p-3.5 sm:p-4">
            {history.length > 0 && (
              <div className="flex gap-1.5 overflow-x-auto pb-0.5 no-scrollbar">
                {SUGGESTED_QUESTIONS.map((q) => (
                  <button
                    key={q}
                    type="button"
                    disabled={isLoading}
                    onClick={() => void submitQuestion(q)}
                    className="shrink-0 rounded-full border border-[#26364D] bg-[#0F192B] px-2.5 py-1 text-[11px] font-medium text-[#94A3B8] transition hover:border-[#38BDF8]/50 hover:text-[#F8FAFC] disabled:opacity-50"
                  >
                    {q}
                  </button>
                ))}
              </div>
            )}

            {isListening && (
              <div
                role="status"
                className="flex items-center justify-between gap-2 rounded-xl border border-[#38BDF8]/40 bg-[#38BDF8]/10 px-3 py-2 text-xs text-[#38BDF8]"
              >
                <span className="inline-flex items-center gap-2 font-medium">
                  <span className="h-2 w-2 animate-pulse rounded-full bg-[#38BDF8]" />
                  Listening… speak your question (edit transcript before sending)
                </span>
                <button
                  type="button"
                  onClick={stopListening}
                  className="inline-flex items-center gap-1 rounded-md border border-[#38BDF8]/50 px-2 py-0.5 text-[11px] font-semibold hover:bg-[#38BDF8]/20"
                >
                  <Square className="h-2.5 w-2.5 fill-current" aria-hidden="true" />
                  Stop
                </button>
              </div>
            )}

            {voiceNotice && (
              <div
                role="status"
                className="rounded-xl border border-[#FBBF24]/35 bg-[#FBBF24]/10 px-3 py-2 text-xs text-[#FBBF24]"
              >
                {voiceNotice}
              </div>
            )}

            {errorMessage && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-xl border border-[#EF4444]/35 bg-[#EF4444]/10 px-3 py-2 text-xs text-[#EF4444]"
              >
                <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>{errorMessage}</span>
              </div>
            )}

            <form onSubmit={handleSubmit} className="flex gap-2">
              <label htmlFor="ask-match-input" className="sr-only">
                Ask a question about this match
              </label>
              <input
                id="ask-match-input"
                type="text"
                maxLength={500}
                value={question}
                disabled={isLoading}
                onChange={(e) => setQuestion(e.target.value)}
                onKeyDown={handleKeyDown}
                placeholder="Ask about scores, batters, bowlers…"
                className="flex-1 rounded-xl border border-[#26364D] bg-[#0F192B] px-3.5 py-2.5 text-sm text-[#F8FAFC] placeholder-[#64748B] transition focus:border-[#38BDF8] disabled:opacity-60"
              />
              {voiceSupported ? (
                <button
                  type="button"
                  onClick={startListening}
                  disabled={isLoading}
                  aria-label={isListening ? 'Stop voice input' : 'Ask by voice'}
                  aria-pressed={isListening}
                  title={isListening ? 'Stop listening' : 'Ask by voice (requires network)'}
                  className={`inline-flex shrink-0 items-center justify-center rounded-xl border px-3 py-2.5 transition disabled:opacity-45 ${
                    isListening
                      ? 'border-[#38BDF8] bg-[#38BDF8]/20 text-[#38BDF8]'
                      : 'border-[#26364D] bg-[#0F192B] text-[#94A3B8] hover:border-[#38BDF8]/60 hover:text-[#F8FAFC]'
                  }`}
                >
                  {isListening ? (
                    <MicOff className="h-4 w-4" aria-hidden="true" />
                  ) : (
                    <Mic className="h-4 w-4" aria-hidden="true" />
                  )}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setVoiceNotice('Voice input is not supported in this browser.')}
                  aria-label="Voice input unavailable"
                  title="Voice input not supported in this browser"
                  className="inline-flex shrink-0 items-center justify-center rounded-xl border border-[#26364D] bg-[#0F192B] px-3 py-2.5 text-[#64748B] opacity-65"
                >
                  <MicOff className="h-4 w-4" aria-hidden="true" />
                </button>
              )}
              <button
                type="submit"
                disabled={!question.trim() || isLoading}
                aria-label="Send match question"
                className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-xl bg-[#20D995] px-3.5 py-2.5 text-sm font-bold text-[#080F1E] transition hover:bg-[#20D995]/90 disabled:cursor-not-allowed disabled:opacity-45"
              >
                {isLoading ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                ) : (
                  <Send className="h-4 w-4" aria-hidden="true" />
                )}
                <span className="hidden sm:inline">{isLoading ? 'Thinking…' : 'Ask'}</span>
              </button>
            </form>
            <p className="text-[10px] text-[#64748B]">
              Voice transcription uses your browser speech service (requires network); audio is never stored by Krikbuzz Live.
            </p>
          </div>
        </div>
      )}
    </section>
  );
}
