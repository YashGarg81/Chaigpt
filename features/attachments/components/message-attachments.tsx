"use client";

import * as React from "react";
import { FileTextIcon } from "lucide-react";
import { CsvAttachmentCard } from "@/features/analysis/components/csv-attachment-card";
import {
  AttachmentPreviewDialog,
  type PreviewRequest,
} from "./attachment-preview";

export interface MessageAttachmentMeta {
  id: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  fileExtension?: string;
}

function isCsv(att: MessageAttachmentMeta) {
  return att.mimeType === "text/csv" || att.fileExtension === "csv";
}

/**
 * W4: Attachment chips on a sent message. Chips open the owner-scoped preview
 * dialog; CSV attachments additionally render a deterministic table + chart.
 */
export function MessageAttachments({
  attachments,
}: {
  attachments: MessageAttachmentMeta[];
}) {
  const [preview, setPreview] = React.useState<PreviewRequest | null>(null);

  if (!attachments.length) return null;

  return (
    <div className="mb-2 space-y-2">
      <div className="flex flex-wrap gap-2">
        {attachments.map((att) => {
          const isImg = att.mimeType.startsWith("image/");
          return (
            <button
              key={att.id}
              type="button"
              onClick={() =>
                setPreview({
                  id: att.id,
                  originalName: att.originalName,
                  mimeType: att.mimeType,
                  fileExtension: att.fileExtension,
                })
              }
              title={`Preview ${att.originalName}`}
              className="flex max-w-60 items-center gap-2 rounded-lg border border-border/70 bg-background/70 px-2.5 py-1.5 text-left text-xs hover:bg-accent/50"
            >
              {isImg ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={`/api/attachments/${att.id}`}
                  alt={att.originalName}
                  className="size-8 rounded object-cover"
                />
              ) : (
                <FileTextIcon className="size-4 shrink-0 text-primary" />
              )}
              <span className="truncate font-medium">{att.originalName}</span>
            </button>
          );
        })}
      </div>

      {attachments
        .filter((att) => isCsv(att))
        .map((att) => (
          <CsvAttachmentCard
            key={`csv-${att.id}`}
            attachmentId={att.id}
            name={att.originalName}
          />
        ))}

      <AttachmentPreviewDialog
        request={preview}
        onOpenChange={(open) => {
          if (!open) setPreview(null);
        }}
      />
    </div>
  );
}
