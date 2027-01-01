import { Download, Mail, MessageCircle, MessageSquare, Share2, X } from "lucide-react";

export function ShareSheetModal({
  title,
  shareText,
  fileName,
  onSharePdfFile,
  onDownloadPdf,
  onClose,
  canNativeShareFile,
  busy = false,
}: {
  title: string;
  shareText: string;
  fileName: string;
  onSharePdfFile: () => Promise<void> | void;
  onDownloadPdf: () => Promise<void> | void;
  onClose: () => void;
  canNativeShareFile: boolean;
  busy?: boolean;
}) {
  const waHref = `https://wa.me/?text=${encodeURIComponent(shareText)}`;
  const mailHref = `mailto:?subject=${encodeURIComponent(title)}&body=${encodeURIComponent(shareText)}`;
  const smsHref = `sms:?body=${encodeURIComponent(shareText)}`;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-4 sm:items-center print:hidden"
      onClick={onClose}
    >
      <div
        className="w-full max-w-sm space-y-3 rounded-2xl border bg-card p-5 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-2">
          <div>
            <p className="text-sm font-bold text-foreground">Share {title}</p>
            <p className="text-[11px] text-muted-foreground">
              Choose how to send this Trip Agent PDF document.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close share options"
            className="rounded-lg border p-1 text-muted-foreground hover:text-foreground"
          >
            <X className="size-4" />
          </button>
        </div>

        {canNativeShareFile && (
          <button
            type="button"
            disabled={busy}
            onClick={onSharePdfFile}
            className="flex w-full items-center gap-3 rounded-xl bg-primary px-4 py-3 text-left text-xs font-bold text-primary-foreground disabled:opacity-50"
          >
            <Share2 className="size-4 shrink-0" />
            <span>
              Share PDF File Directly
              <span className="block font-normal opacity-85">{fileName}</span>
            </span>
          </button>
        )}

        <div className="grid grid-cols-3 gap-2 text-xs font-semibold">
          <a
            href={waHref}
            target="_blank"
            rel="noopener noreferrer"
            onClick={() => {
              void onDownloadPdf();
            }}
            className="flex flex-col items-center gap-1.5 rounded-xl border border-emerald-600/30 bg-emerald-50 px-2 py-3 text-emerald-900 hover:bg-emerald-100"
          >
            <MessageCircle className="size-5 text-emerald-700" />
            WhatsApp
          </a>
          <a
            href={mailHref}
            onClick={() => {
              void onDownloadPdf();
            }}
            className="flex flex-col items-center gap-1.5 rounded-xl border border-sky-600/30 bg-sky-50 px-2 py-3 text-sky-900 hover:bg-sky-100"
          >
            <Mail className="size-5 text-sky-700" />
            Email
          </a>
          <a
            href={smsHref}
            className="flex flex-col items-center gap-1.5 rounded-xl border border-amber-600/30 bg-amber-50 px-2 py-3 text-amber-900 hover:bg-amber-100"
          >
            <MessageSquare className="size-5 text-amber-700" />
            SMS
          </a>
        </div>

        <button
          type="button"
          disabled={busy}
          onClick={onDownloadPdf}
          className="flex w-full items-center justify-center gap-2 rounded-xl border bg-background py-2.5 text-xs font-semibold hover:bg-secondary disabled:opacity-50"
        >
          <Download className="size-4" />
          Download PDF ({fileName})
        </button>

        <p className="text-center text-[10px] text-muted-foreground">
          WhatsApp &amp; Email also download the styled PDF so you can attach it immediately.
        </p>
      </div>
    </div>
  );
}
