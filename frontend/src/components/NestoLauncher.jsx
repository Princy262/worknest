import { useEffect, useRef, useState } from 'react';
import { useSelector } from 'react-redux';
import { Sparkles, X, Send, RotateCcw } from 'lucide-react';
import api from '../api/axios';
import { ROLES } from '../constants';

const SUGGESTIONS = {
  [ROLES.COMPANY_HEAD]: [
    'How many people work here?',
    'Which departments have no head?',
    'Which teams have no manager?',
    'What changed recently?',
  ],
  [ROLES.DEPT_HEAD]: ['List the teams in my department', 'Who is in my department?', 'Which teams have no manager?'],
  [ROLES.TEAM_MANAGER]: ['Who is in my team?', 'How many people are on my team?', 'Is anyone on leave?'],
  [ROLES.EMPLOYEE]: ['Who do I report to?', 'Which team am I in?', 'What is my position history?'],
};

const NestoLauncher = () => {
  const { user } = useSelector((state) => state.auth);
  const isOwner = user.role === ROLES.PLATFORM_OWNER;

  const [enabled, setEnabled] = useState(false);
  const [remaining, setRemaining] = useState(null);
  const [open, setOpen] = useState(false);
  const [messages, setMessages] = useState([]); // { role, content, error? }
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const bottomRef = useRef(null);

  // Ask the server whether Nesto is switched on
  useEffect(() => {
    if (isOwner) return undefined;
    let cancelled = false;

    api
      .get('/assistant/status')
      .then((res) => {
        if (cancelled) return;
        setEnabled(Boolean(res.data.enabled));
        setRemaining(res.data.remaining ?? null);
      })
      .catch(() => {}); // no Nesto if the server doesn't answer

    return () => {
      cancelled = true;
    };
  }, [isOwner]);

  // Keep the newest message in view
  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, sending, open]);

  if (isOwner || !enabled) return null;

  const send = async (text) => {
    const question = text.trim();
    if (!question || sending) return;

    // The last 8 messages go along with each question. Error notices stay in the browser.
    const history = messages.filter((m) => !m.error).map(({ role, content }) => ({ role, content }));

    setMessages((prev) => [...prev, { role: 'user', content: question }]);
    setInput('');
    setSending(true);

    try {
      const { data } = await api.post('/assistant/chat', {
        messages: [...history, { role: 'user', content: question }].slice(-8),
      });
      setMessages((prev) => [...prev, { role: 'assistant', content: data.answer }]);
      setRemaining(data.remaining);
    } catch (err) {
      setMessages((prev) => [
        ...prev,
        {
          role: 'assistant',
          content: err.response?.data?.message || 'Nesto could not answer right now. Please try again.',
          error: true,
        },
      ]);
    } finally {
      setSending(false);
    }
  };

  if (!open) {
    return (
      <button
        onClick={() => setOpen(true)}
        aria-label="Ask Nesto"
        className="fixed bottom-5 right-5 z-30 flex items-center gap-2 rounded-full bg-primary hover:bg-primary-hover text-white shadow-lg px-5 py-3 text-sm font-medium transition-colors"
      >
        <Sparkles size={18} />
        Ask Nesto
      </button>
    );
  }

  const firstName = user.name.split(' ')[0];

  return (
    <div
      role="dialog"
      aria-label="Nesto"
      className="fixed bottom-4 right-4 z-40 w-[calc(100vw-2rem)] sm:w-96 h-[min(34rem,calc(100vh-6rem))] flex flex-col bg-surface border border-line rounded-2xl shadow-xl"
    >
      {/* Header */}
      <div className="flex items-center justify-between rounded-t-2xl bg-primary text-white px-4 py-3">
        <div className="flex items-center gap-3">
          <span className="h-9 w-9 rounded-full bg-white/15 flex items-center justify-center">
            <Sparkles size={18} />
          </span>
          <div className="leading-tight">
            <p className="font-semibold">Nesto</p>
            <p className="text-xs text-white/70">Only knows what you are allowed to see</p>
          </div>
        </div>
        <div className="flex items-center gap-1">
          <button
            onClick={() => setMessages([])}
            disabled={messages.length === 0 || sending}
            aria-label="New chat"
            title="New chat"
            className="p-2 rounded-lg hover:bg-white/15 disabled:opacity-40"
          >
            <RotateCcw size={16} />
          </button>
          <button onClick={() => setOpen(false)} aria-label="Close" className="p-2 rounded-lg hover:bg-white/15">
            <X size={18} />
          </button>
        </div>
      </div>

      {/* Conversation */}
      <div className="flex-1 overflow-y-auto bg-background p-4 space-y-3">
        {messages.length === 0 && (
          <div>
            <p className="text-sm text-ink mb-3">
              Hi {firstName}, I'm Nesto. Ask me about the people, teams and departments you can see. I can only
              look things up. I can't change anything.
            </p>
            <div className="flex flex-wrap gap-2">
              {(SUGGESTIONS[user.role] || []).map((suggestion) => (
                <button
                  key={suggestion}
                  onClick={() => send(suggestion)}
                  className="rounded-full border border-primary/40 text-primary hover:bg-primary hover:text-white text-xs font-medium px-3 py-1.5 transition-colors"
                >
                  {suggestion}
                </button>
              ))}
            </div>
          </div>
        )}

        {messages.map((message, index) => (
          <div key={index} className={`flex ${message.role === 'user' ? 'justify-end' : 'justify-start'}`}>
            <div
              className={`max-w-[85%] rounded-2xl px-3.5 py-2.5 text-sm whitespace-pre-wrap wrap-break-word ${
                message.role === 'user'
                  ? 'bg-primary text-white'
                  : message.error
                    ? 'bg-status-inactive-soft text-status-inactive-text'
                    : 'bg-accent/30 text-dark'
              }`}
            >
              {message.content}
            </div>
          </div>
        ))}

        {sending && (
          <div className="flex justify-start">
            <div className="rounded-2xl bg-accent/30 px-3.5 py-2.5 text-sm text-muted">Nesto is thinking...</div>
          </div>
        )}
        <div ref={bottomRef} />
      </div>

      {/* Input */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          send(input);
        }}
        className="border-t border-line p-3"
      >
        <div className="flex gap-2">
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            maxLength={500}
            placeholder="Ask about your team..."
            aria-label="Your question"
            className="min-w-0 flex-1 rounded-lg border border-line bg-surface px-3 py-2 text-sm text-ink placeholder:text-muted focus:outline-none focus:border-primary focus:ring-2 focus:ring-secondary/40"
          />
          <button
            type="submit"
            disabled={sending || !input.trim()}
            aria-label="Send"
            className="rounded-lg bg-primary hover:bg-primary-hover disabled:opacity-50 text-white px-3 transition-colors"
          >
            <Send size={16} />
          </button>
        </div>
        <p className="text-[11px] text-muted mt-2">
          {remaining !== null && `${remaining} questions left today. `}Nesto can make mistakes.
        </p>
      </form>
    </div>
  );
};

export default NestoLauncher;