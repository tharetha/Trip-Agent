import { useState } from "react";
import { FileText, ImagePlus, Trash2, UploadCloud } from "lucide-react";
import { toast } from "sonner";

export const DOC_PRESET_LABELS = [
  "PACRA Certificate of Incorporation",
  "RTSA Road Service License",
  "ZRA Tax Clearance Certificate",
  "Fleet Insurance Policy",
  "Director NRC / Business Permit",
] as const;

export interface StagedOperatorDoc {
  docLabel: string;
  fileName: string;
  mimeType: "application/pdf";
  fileBase64: string;
  sizeBytes: number;
}

export function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("Could not read file"));
    reader.readAsDataURL(file);
  });
}

export function OperatorDocUploads({
  logoDataUrl,
  onLogoChange,
  docs,
  onDocsChange,
  maxDocs = 5,
}: {
  logoDataUrl: string;
  onLogoChange: (next: string) => void;
  docs: StagedOperatorDoc[];
  onDocsChange: (next: StagedOperatorDoc[]) => void;
  maxDocs?: number;
}) {
  const [docLabel, setDocLabel] = useState<string>(DOC_PRESET_LABELS[0]);
  const [logoDrag, setLogoDrag] = useState(false);
  const [pdfDrag, setPdfDrag] = useState(false);

  async function acceptLogoFile(file: File | undefined) {
    if (!file) return;
    if (!/^image\/(png|jpe?g|webp)$/i.test(file.type)) {
      toast.error("Logo must be a PNG, JPEG, or WebP image.");
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      toast.error("Logo image must be under 2 MB.");
      return;
    }
    try {
      onLogoChange(await readFileAsDataUrl(file));
    } catch {
      toast.error("Could not load logo preview.");
    }
  }

  async function acceptPdfFiles(fileList: FileList | File[]) {
    const incoming = Array.from(fileList);
    const remaining = maxDocs - docs.length;
    if (remaining <= 0) {
      toast.error(`You can attach up to ${maxDocs} legal/business PDF documents.`);
      return;
    }
    const nextDocs: StagedOperatorDoc[] = [];
    for (const file of incoming.slice(0, remaining)) {
      if (file.type !== "application/pdf" && !file.name.toLowerCase().endsWith(".pdf")) {
        toast.error(`${file.name}: Only PDF files are accepted.`);
        continue;
      }
      if (file.size > 5 * 1024 * 1024) {
        toast.error(`${file.name}: Each PDF must be 5 MB or smaller.`);
        continue;
      }
      try {
        const dataUrl = await readFileAsDataUrl(file);
        const idx = docs.length + nextDocs.length;
        const label =
          nextDocs.length === 0 && docLabel.trim()
            ? docLabel.trim()
            : DOC_PRESET_LABELS[Math.min(idx, DOC_PRESET_LABELS.length - 1)];
        nextDocs.push({
          docLabel: label,
          fileName: file.name,
          mimeType: "application/pdf",
          fileBase64: dataUrl,
          sizeBytes: file.size,
        });
      } catch {
        toast.error(`Could not read ${file.name}.`);
      }
    }
    if (nextDocs.length > 0) {
      const updated = [...docs, ...nextDocs];
      onDocsChange(updated);
      setDocLabel(DOC_PRESET_LABELS[Math.min(updated.length, DOC_PRESET_LABELS.length - 1)]);
      if (incoming.length > remaining) {
        toast.info(`Attached first ${remaining} PDF(s); maximum is ${maxDocs}.`);
      }
    }
  }

  return (
    <div className="space-y-3">
      {/* Company Logo Dropzone */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setLogoDrag(true);
        }}
        onDragLeave={() => setLogoDrag(false)}
        onDrop={(e) => {
          e.preventDefault();
          setLogoDrag(false);
          void acceptLogoFile(e.dataTransfer.files?.[0]);
        }}
        className={`rounded-xl border-2 border-dashed p-3.5 transition ${
          logoDrag ? "border-primary bg-primary/5" : "border-border bg-background"
        }`}
      >
        <div className="flex items-center gap-3">
          {logoDataUrl ? (
            <img
              src={logoDataUrl}
              alt="Company logo preview"
              className="size-14 shrink-0 rounded-xl border bg-white object-contain p-1"
            />
          ) : (
            <div className="flex size-14 shrink-0 items-center justify-center rounded-xl border border-dashed bg-card text-muted-foreground">
              <ImagePlus className="size-5" />
            </div>
          )}
          <div className="min-w-0 flex-1 space-y-1">
            <p className="text-xs font-bold uppercase text-muted-foreground">
              Company Logo (PNG / JPG / WebP · max 2 MB)
            </p>
            <p className="text-[11px] text-muted-foreground">
              Drag &amp; drop your logo here, or{" "}
              <label className="cursor-pointer font-semibold text-primary underline">
                browse file
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  onChange={(e) => {
                    void acceptLogoFile(e.target.files?.[0]);
                    e.target.value = "";
                  }}
                  className="hidden"
                />
              </label>
            </p>
            {logoDataUrl && (
              <button
                type="button"
                onClick={() => onLogoChange("")}
                className="text-[11px] font-semibold text-destructive underline"
              >
                Remove logo
              </button>
            )}
          </div>
        </div>
      </div>

      {/* PDF Business & Legal Documents Dropzone */}
      <div className="space-y-2.5 rounded-xl border bg-background p-3.5">
        <div className="flex items-center justify-between gap-2">
          <p className="text-xs font-bold uppercase text-muted-foreground">
            Business &amp; Legal Documents (PDF · {docs.length}/{maxDocs})
          </p>
          <span className="text-[11px] text-muted-foreground">Max 5 MB each</span>
        </div>

        <input
          value={docLabel}
          onChange={(e) => setDocLabel(e.target.value)}
          placeholder="Document label (e.g. PACRA Certificate)"
          className="input text-xs"
        />

        <label
          onDragOver={(e) => {
            e.preventDefault();
            if (docs.length < maxDocs) setPdfDrag(true);
          }}
          onDragLeave={() => setPdfDrag(false)}
          onDrop={(e) => {
            e.preventDefault();
            setPdfDrag(false);
            void acceptPdfFiles(e.dataTransfer.files);
          }}
          className={`flex flex-col items-center justify-center rounded-xl border-2 border-dashed px-4 py-5 text-center transition ${
            docs.length >= maxDocs
              ? "cursor-not-allowed border-border bg-muted/40 opacity-50"
              : pdfDrag
                ? "cursor-pointer border-primary bg-primary/10"
                : "cursor-pointer border-primary/35 bg-card hover:border-primary/70 hover:bg-primary/5"
          }`}
        >
          <UploadCloud className="size-6 text-primary" />
          <p className="mt-1.5 text-xs font-semibold text-foreground">
            {docs.length >= maxDocs
              ? `Maximum of ${maxDocs} PDF documents attached`
              : "Drag & drop PDF documents here"}
          </p>
          <p className="mt-0.5 text-[11px] text-muted-foreground">
            or click to browse (PACRA, RTSA License, ZRA Tax Clearance, Insurance, NRC)
          </p>
          <input
            type="file"
            accept="application/pdf,.pdf"
            multiple
            disabled={docs.length >= maxDocs}
            onChange={(e) => {
              if (e.target.files) void acceptPdfFiles(e.target.files);
              e.target.value = "";
            }}
            className="hidden"
          />
        </label>

        {docs.length > 0 && (
          <ul className="space-y-1.5">
            {docs.map((d, idx) => (
              <li
                key={`${d.fileName}-${idx}`}
                className="flex items-center justify-between gap-2 rounded-lg border bg-card px-3 py-2 text-xs"
              >
                <div className="flex min-w-0 items-center gap-2">
                  <FileText className="size-4 shrink-0 text-primary" />
                  <div className="min-w-0">
                    <p className="truncate font-semibold">{d.docLabel}</p>
                    <p className="truncate text-[11px] text-muted-foreground">
                      {d.fileName} · {(d.sizeBytes / 1024).toFixed(0)} KB
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => onDocsChange(docs.filter((_, i) => i !== idx))}
                  className="inline-flex shrink-0 items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-semibold text-destructive hover:bg-destructive/5"
                >
                  <Trash2 className="size-3" /> Remove
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
