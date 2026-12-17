import { useCallback, useRef, useState, type ClipboardEvent, type DragEvent, type ReactNode } from 'react';
import { formatApiError } from '../../api/client';
import {
  isAttachableImage,
  MAIL_ATTACH_ACCEPT,
  uploadMailAttachment,
  type MailAttachment,
} from '../../lib/mailAttachments';
import { MAIL_ATTACH } from '../../lib/ko/mail';
import { Button } from '../Button';
import { StatusBadge } from '../StatusBadge';

interface AttachmentDropProps {
  attachments: ReadonlyArray<MailAttachment>;
  onChange: (next: MailAttachment[]) => void;
  disabled?: boolean;
  /** The text box (or other field) the drop / paste zone wraps. */
  children: ReactNode;
  /** Test seam. */
  upload?: (file: File) => Promise<MailAttachment>;
}

/**
 * Wraps a mail text box: drop images onto it, paste them (⌘V), or pick them
 * with 「사진 첨부」. Each image is uploaded right away and shown as a thumbnail
 * with 「빼기」; the caller appends the paths to the body when sending.
 */
export function AttachmentDrop({
  attachments,
  onChange,
  disabled = false,
  children,
  upload = uploadMailAttachment,
}: AttachmentDropProps) {
  const [dragging, setDragging] = useState(false);
  const [uploading, setUploading] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const latest = useRef(attachments);
  latest.current = attachments;

  const addFiles = useCallback(
    async (files: ReadonlyArray<File>) => {
      if (disabled) return;
      const images = files.filter(isAttachableImage);
      if (images.length < files.length) setError(MAIL_ATTACH.onlyImages);
      else setError(null);
      for (const file of images) {
        setUploading((n) => n + 1);
        try {
          const att = await upload(file);
          const next = [...latest.current, att];
          latest.current = next;
          onChange(next);
        } catch (err) {
          setError(formatApiError(err, MAIL_ATTACH.uploadFailed));
        } finally {
          setUploading((n) => n - 1);
        }
      }
    },
    [disabled, onChange, upload],
  );

  const onDrop = (e: DragEvent<HTMLDivElement>) => {
    if (!e.dataTransfer?.files?.length) return;
    e.preventDefault();
    setDragging(false);
    void addFiles([...e.dataTransfer.files]);
  };
  const onDragOver = (e: DragEvent<HTMLDivElement>) => {
    if (disabled || ![...(e.dataTransfer?.types ?? [])].includes('Files')) return;
    e.preventDefault();
    setDragging(true);
  };
  const onPaste = (e: ClipboardEvent<HTMLDivElement>) => {
    const files = [...(e.clipboardData?.files ?? [])].filter(isAttachableImage);
    if (files.length === 0) return;
    e.preventDefault();
    void addFiles(files);
  };

  return (
    <div className="space-y-2">
      <div
        data-testid="attachment-drop"
        onDrop={onDrop}
        onDragOver={onDragOver}
        onDragLeave={() => setDragging(false)}
        onPaste={onPaste}
        className={`relative rounded-sm ${dragging ? 'ring-2 ring-accent ring-offset-2' : ''}`}
      >
        {children}
        {dragging && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-surface/80 text-body text-accent font-medium">
            {MAIL_ATTACH.dropHere}
          </div>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button tone="quiet" size="sm" disabled={disabled} onClick={() => inputRef.current?.click()}>
          {MAIL_ATTACH.pick}
        </Button>
        <span className="text-caption text-fg-muted">{MAIL_ATTACH.hint}</span>
        {uploading > 0 && <span className="text-caption text-fg-muted">{MAIL_ATTACH.uploading}</span>}
        <input
          ref={inputRef}
          type="file"
          accept={MAIL_ATTACH_ACCEPT}
          multiple
          hidden
          aria-label={MAIL_ATTACH.pick}
          onChange={(e) => {
            const files = [...(e.target.files ?? [])];
            e.target.value = '';
            void addFiles(files);
          }}
        />
      </div>
      {attachments.length > 0 && (
        <ul className="flex flex-wrap gap-3" aria-label={MAIL_ATTACH.listLabel}>
          {attachments.map((a) => (
            <li key={a.name} className="w-36 space-y-1">
              <img
                src={a.url}
                alt={a.label}
                className="h-24 w-36 rounded-sm border border-rule object-cover bg-surface-tint"
              />
              <div className="flex items-center justify-between gap-1">
                <span className="min-w-0 truncate text-caption text-fg-muted" title={a.path}>
                  {a.label}
                </span>
                <button
                  type="button"
                  className="shrink-0 whitespace-nowrap text-caption text-accent hover:underline disabled:opacity-50"
                  disabled={disabled}
                  aria-label={MAIL_ATTACH.removeLabel(a.label)}
                  onClick={() => onChange(attachments.filter((x) => x.name !== a.name))}
                >
                  {MAIL_ATTACH.remove}
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {error && <StatusBadge tone="stuck" label={error} />}
    </div>
  );
}
