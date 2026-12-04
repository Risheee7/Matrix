import React, { useState } from 'react';
import { Send, Mail, Copy, Check, Download, AlertCircle, MessageSquareWarning } from 'lucide-react';
import type { CarDeviceInfo } from '../types/carPanel';
import type { DeviceViewportInfo } from '../hooks/useDeviceViewport';

interface ChatMessage {
  id: string;
  role: 'user' | 'oracle';
  text: string;
  category?: string;
}

interface EmailDraftState {
  to: string;
  subject: string;
  body: string;
  category: string;
}

interface GeminiOracleViewProps {
  connectedDevice: CarDeviceInfo | null;
  viewport: DeviceViewportInfo;
  onQueryCompleted?: () => void;
}

const FUNNY_QUICK_PROMPTS = [
  'Why does my car panel block .apk files like an overprotective bouncer?',
  'Complaint: Wireless ADB keeps dropping on my car hotspot and the text looks tiny!',
  'Which extension should I convert my split XAPK into for a BYD DiLink panel?',
];

export const GeminiOracleView: React.FC<GeminiOracleViewProps> = ({
  connectedDevice,
  viewport,
  onQueryCompleted,
}) => {
  const [queryInput, setQueryInput] = useState('');
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: 'welcome',
      role: 'oracle',
      text: 'Welcome to the Matrix Oracle, Neo. Ask me anything about your car panel, APK extensions, or USB/Wi-Fi hacks. Got a complaint or feedback? Vent right here—I will listen carefully and draft a crystal-clear report email ready for you to send.',
    },
  ]);
  const [emailDraft, setEmailDraft] = useState<EmailDraftState | null>(null);
  const [isSending, setIsSending] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const submitQuery = async (promptText: string) => {
    const trimmed = promptText.trim();
    if (!trimmed || isSending) return;

    setErrorMsg(null);
    setQueryInput('');
    const userMsg: ChatMessage = {
      id: `u-${Date.now()}`,
      role: 'user',
      text: trimmed,
    };
    const nextHistory = [...messages, userMsg];
    setMessages(nextHistory);
    setIsSending(true);

    try {
      const res = await fetch('/api/gemini/query', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          query: trimmed,
          history: nextHistory.map((m) => ({ role: m.role === 'user' ? 'user' : 'assistant', text: m.text })),
          deviceContext: connectedDevice
            ? {
                model: connectedDevice.model,
                brand: connectedDevice.brand,
                androidVersion: connectedDevice.androidVersion,
                sdkLevel: connectedDevice.sdkLevel,
                abi: connectedDevice.abi,
                transport: connectedDevice.transport,
              }
            : null,
          viewportContext: {
            device: viewport.effectiveLayout,
            os: viewport.osName,
            screen: `${viewport.width}x${viewport.height}`,
          },
        }),
      });

      const data = (await res.json()) as {
        ok?: boolean;
        answer?: string;
        isFeedbackOrComplaint?: boolean;
        complaintCategory?: string;
        emailSubject?: string;
        emailBody?: string;
        recipientEmail?: string;
        error?: string;
      };

      if (!res.ok || !data.answer) {
        throw new Error(data.error || 'The Oracle failed to respond.');
      }

      onQueryCompleted?.();

      setMessages((prev) => [
        ...prev,
        {
          id: `o-${Date.now()}`,
          role: 'oracle',
          text: data.answer!,
          category: data.complaintCategory,
        },
      ]);

      if (data.isFeedbackOrComplaint && (data.emailSubject || data.emailBody)) {
        setEmailDraft({
          to: data.recipientEmail || 'sariyathavara2026@gmail.com',
          subject: data.emailSubject || '[CarPanel Bridge Feedback] User Report',
          body: data.emailBody || '',
          category: data.complaintCategory || 'Feedback / Complaint',
        });
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to reach Gemini.');
    } finally {
      setIsSending(false);
    }
  };

  const handleFormSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void submitQuery(queryInput);
  };

  const handleCopyEmail = async () => {
    if (!emailDraft) return;
    const text = `Subject: ${emailDraft.subject}\n\n${emailDraft.body}`;
    await navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleDownloadEml = () => {
    if (!emailDraft) return;
    const eml = [
      `To: ${emailDraft.to}`,
      `Subject: ${emailDraft.subject}`,
      'MIME-Version: 1.0',
      'Content-Type: text/plain; charset=UTF-8',
      '',
      emailDraft.body,
    ].join('\r\n');
    const blob = new Blob([eml], { type: 'message/rfc822' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'carpanel_feedback_draft.eml';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const mailtoHref = emailDraft
    ? `mailto:${encodeURIComponent(emailDraft.to)}?subject=${encodeURIComponent(emailDraft.subject)}&body=${encodeURIComponent(emailDraft.body)}`
    : '#';

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-[#00FF41]">
          Ask Gemini Oracle (Queries &amp; Complaints)
        </h1>
        <p className="mt-1 text-xs sm:text-sm text-emerald-300/80">
          Ask car-tech questions or drop your complaints and feedback. If you report an issue, Gemini listens and drafts a detailed support email ready for one-tap sending.
        </p>
      </div>

      {/* Quick Prompt Buttons */}
      <div className="flex flex-wrap gap-2">
        {FUNNY_QUICK_PROMPTS.map((prompt, idx) => (
          <button
            key={idx}
            type="button"
            onClick={() => void submitQuery(prompt)}
            disabled={isSending}
            className="matrix-btn min-h-[44px] rounded-lg border border-emerald-500/30 bg-[#071309] px-3 py-2 text-left text-xs text-emerald-200 hover:border-[#00FF41] hover:text-[#00FF41]"
          >
            {prompt}
          </button>
        ))}
      </div>

      {/* Chat Stream */}
      <div className="rounded-xl border border-emerald-500/30 bg-[#071309]/95 p-4 sm:p-5 space-y-4">
        <div className="space-y-3 max-h-[340px] overflow-y-auto pr-1">
          {messages.map((m) => (
            <div
              key={m.id}
              className={`rounded-lg border p-3.5 text-sm leading-relaxed ${
                m.role === 'user'
                  ? 'border-emerald-400/40 bg-emerald-950/40 text-emerald-50 ml-4 sm:ml-10'
                  : 'border-emerald-500/20 bg-[#030804] text-emerald-200 mr-2 sm:mr-10'
              }`}
            >
              <div className="mb-1 flex items-center justify-between text-[11px] font-mono text-emerald-400/80">
                <span>{m.role === 'user' ? 'YOU (DRIVER)' : 'GEMINI ORACLE'}</span>
                {m.category && <span>{m.category}</span>}
              </div>
              <p className="whitespace-pre-wrap">{m.text}</p>
            </div>
          ))}
          {isSending && (
            <div className="rounded-lg border border-emerald-500/20 bg-[#030804] p-3.5 text-xs font-mono text-[#00FF41]">
              Decoding Matrix signals via Gemini...
            </div>
          )}
        </div>

        {errorMsg && (
          <div className="flex items-start gap-2 rounded-lg border border-red-500/40 bg-red-950/30 p-3 text-xs text-red-300">
            <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
            <span>{errorMsg}</span>
          </div>
        )}

        <form onSubmit={handleFormSubmit} className="flex flex-col sm:flex-row gap-2.5 pt-2 border-t border-emerald-500/20">
          <input
            type="text"
            value={queryInput}
            onChange={(e) => setQueryInput(e.target.value)}
            placeholder="Ask a question or tell me what's bugging you..."
            aria-label="Gemini query or complaint input"
            className="min-h-[44px] flex-1 rounded-lg border border-emerald-500/35 bg-[#030804] px-3.5 py-2 text-sm text-emerald-50 placeholder:text-emerald-600 focus:outline-none focus:border-[#00FF41]"
          />
          <button
            type="submit"
            disabled={isSending || !queryInput.trim()}
            className="matrix-btn-primary min-h-[44px] inline-flex items-center justify-center gap-2 rounded-lg bg-[#00FF41] px-4 py-2 text-sm font-semibold text-[#030804] hover:bg-emerald-400 disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <Send className="h-4 w-4" />
            Ask Gemini
          </button>
        </form>
      </div>

      {/* Complaint / Feedback Auto-Drafted Email (Recipient Email Hidden from UI) */}
      {emailDraft && (
        <section className="rounded-xl border border-[#00FF41]/50 bg-[#071309]/95 p-4 sm:p-5 space-y-4 shadow-[0_0_24px_rgba(0,255,65,0.12)]">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-2">
              <MessageSquareWarning className="h-5 w-5 text-[#00FF41] shrink-0" />
              <div>
                <h2 className="text-base font-semibold text-[#00FF41]">
                  Feedback / Complaint Email Draft Ready
                </h2>
                <p className="text-xs text-emerald-300/80 font-mono">
                  Category: {emailDraft.category} · Recipient configured privately · Keep venting above to refine
                </p>
              </div>
            </div>
          </div>

          <div className="space-y-3">
            <div>
              <label htmlFor="draft-subject" className="block text-xs font-mono text-emerald-400 mb-1">
                Clear Subject
              </label>
              <input
                id="draft-subject"
                type="text"
                value={emailDraft.subject}
                onChange={(e) => setEmailDraft((d) => (d ? { ...d, subject: e.target.value } : d))}
                className="min-h-[44px] w-full rounded-lg border border-emerald-500/30 bg-[#030804] px-3 py-2 text-sm font-medium text-emerald-50 focus:outline-none focus:border-[#00FF41]"
              />
            </div>

            <div>
              <label htmlFor="draft-body" className="block text-xs font-mono text-emerald-400 mb-1">
                Detailed Complaint / Feedback Body
              </label>
              <textarea
                id="draft-body"
                rows={8}
                value={emailDraft.body}
                onChange={(e) => setEmailDraft((d) => (d ? { ...d, body: e.target.value } : d))}
                className="w-full rounded-lg border border-emerald-500/30 bg-[#030804] p-3 text-xs sm:text-sm font-mono leading-relaxed text-emerald-100 focus:outline-none focus:border-[#00FF41]"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 pt-2">
            <a
              href={mailtoHref}
              className="matrix-btn-primary min-h-[44px] inline-flex items-center justify-center gap-2 rounded-lg bg-[#00FF41] px-4 py-2 text-sm font-semibold text-[#030804] hover:bg-emerald-400 whitespace-nowrap shrink-0"
            >
              <Mail className="h-4 w-4" />
              Open in Email App
            </a>

            <button
              type="button"
              onClick={() => void handleCopyEmail()}
              className="matrix-btn min-h-[44px] inline-flex items-center justify-center gap-2 rounded-lg border border-emerald-500/40 bg-[#030804] px-4 py-2 text-xs font-medium text-emerald-200 hover:border-[#00FF41] hover:text-[#00FF41] whitespace-nowrap shrink-0"
            >
              {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
              {copied ? 'Copied!' : 'Copy Draft'}
            </button>

            <button
              type="button"
              onClick={handleDownloadEml}
              className="matrix-btn min-h-[44px] inline-flex items-center justify-center gap-2 rounded-lg border border-emerald-500/40 bg-[#030804] px-4 py-2 text-xs font-medium text-emerald-200 hover:border-[#00FF41] hover:text-[#00FF41] whitespace-nowrap shrink-0"
            >
              <Download className="h-4 w-4" />
              Download .eml
            </button>
          </div>
        </section>
      )}
    </div>
  );
};
