"use client";

import { OlaMapsWebSdkComponent } from "@/features/maps/components/ola-maps-sdk/ola-maps-web-sdk-component";

import * as React from "react";
import { isTextUIPart, type ChatStatus, type UIMessage } from "ai";
import {
  CheckIcon,
  CopyIcon,
  FileTextIcon,
  HistoryIcon,
  PencilIcon,
  RefreshCwIcon,
  AlertCircleIcon,
} from "lucide-react";
import type { SentAttachmentMeta } from "./chat-composer";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { MessageVersionItem } from "../actions/branch-actions";
import { Textarea } from "@/components/ui/textarea";

import {
  Conversation,
  ConversationContent,
  ConversationScrollButton,
} from "@/components/ai-elements/conversation";
import {
  Message,
  MessageActions,
  MessageContent,
  MessageResponse,
} from "@/components/ai-elements/message";
import { Loader } from "@/components/ai-elements/loader";
import { Button } from "@/components/ui/button";

/** Extracts plain text from a `UIMessage` by joining all text parts. */
function getMessageText(message: UIMessage) {
  return (message.parts ?? [])
    .filter(isTextUIPart)
    .map((part) => part.text)
    .join("");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isRouteCoordinate(value: unknown): value is [number, number] {
  return (
    Array.isArray(value) &&
    value.length === 2 &&
    typeof value[0] === "number" &&
    Number.isFinite(value[0]) &&
    value[0] >= -180 &&
    value[0] <= 180 &&
    typeof value[1] === "number" &&
    Number.isFinite(value[1]) &&
    value[1] >= -90 &&
    value[1] <= 90
  );
}

function readCoordinates(
  longitude: unknown,
  latitude: unknown
): { longitude: number; latitude: number } | null {
  if (
    typeof longitude !== "number" ||
    !Number.isFinite(longitude) ||
    longitude < -180 ||
    longitude > 180 ||
    typeof latitude !== "number" ||
    !Number.isFinite(latitude) ||
    latitude < -90 ||
    latitude > 90
  ) {
    return null;
  }
  return { longitude, latitude };
}

function renderOlaMapsToolCards(message: UIMessage) {
  if (message.role !== "assistant" || !Array.isArray(message.parts)) return null;
  const cards: React.ReactNode[] = [];
  const hasDirectionsTool = message.parts.some((rawPart) => {
    const part = rawPart as Record<string, unknown>;
    const type = String(part?.type ?? "");
    return (
      type === "tool-get_directions" ||
      (type === "dynamic-tool" && part.toolName === "get_directions")
    );
  });

  for (let i = 0; i < message.parts.length; i++) {
    const part = message.parts[i] as Record<string, unknown>;
    const type = String(part?.type ?? "");
    const toolName =
      type === "dynamic-tool"
        ? String(part.toolName ?? "")
        : type.startsWith("tool-")
          ? type.slice(5)
          : "";
    if (!["get_directions", "search_places", "nearby_places", "geocode_location", "get_distance_matrix", "get_route_optimization"].includes(toolName)) {
      continue;
    }
    const output = isRecord(part.output) ? part.output : undefined;
    if (!output) continue;
    if (typeof output.error === "string") continue;
    const result = isRecord(output.data) ? output.data : output;

    if (toolName === "get_distance_matrix") {
      const rows = Array.isArray(result.rows) ? result.rows.filter(isRecord) : [];
      const pairsCount = typeof result.pairsCount === "number" ? result.pairsCount : 0;
      if (rows.length > 0 || pairsCount > 0) {
        cards.push(
          <div key={`ola-${i}`} className="mb-3 overflow-hidden rounded-lg border bg-card p-3 text-card-foreground">
            <div className="mb-2 flex items-center justify-between text-xs">
              <span className="font-medium text-foreground">Distance Matrix</span>
              <span className="text-muted-foreground">{pairsCount} pairs</span>
            </div>
            <div className="space-y-1.5 text-xs">
              {rows.slice(0, 5).map((row, rIdx) => {
                const elements = Array.isArray(row.elements) ? row.elements.filter(isRecord) : [];
                return (
                  <div key={rIdx} className="rounded border bg-muted/30 px-2.5 py-1.5">
                    <span className="font-medium text-foreground">Origin {rIdx + 1}: </span>
                    {elements.map((el, eIdx) => {
                      const dKm = typeof el.distanceMeters === "number" ? `${(el.distanceMeters / 1000).toFixed(2)} km` : "N/A";
                      const dMin = typeof el.durationSeconds === "number" ? `${Math.round(el.durationSeconds / 60)} min` : "N/A";
                      return (
                        <span key={eIdx} className="mr-2 text-muted-foreground">
                          Dest {eIdx + 1}: {el.status === "OK" ? `${dKm} (${dMin})` : String(el.status ?? "UNREACHABLE")}
                        </span>
                      );
                    })}
                  </div>
                );
              })}
            </div>
          </div>
        );
      }
      continue;
    }

    if (toolName === "get_route_optimization") {
      const distKm = typeof result.distanceMeters === "number" ? (result.distanceMeters / 1000).toFixed(2) : null;
      const durMin = typeof result.durationSeconds === "number" ? Math.round(result.durationSeconds / 60) : null;
      const waypointOrder = Array.isArray(result.waypointOrder)
        ? result.waypointOrder.filter((n): n is number => typeof n === "number")
        : [];
      const routeCoordinates = Array.isArray(result.routeCoordinates)
        ? result.routeCoordinates.filter(isRouteCoordinate)
        : [];
      cards.push(
        <div key={`ola-${i}`} className="mb-3 overflow-hidden rounded-lg border bg-card text-card-foreground">
          <div className="flex items-center justify-between px-3 py-2 text-xs">
            <span className="font-medium text-foreground">Optimized Route</span>
            {distKm && durMin !== null ? (
              <span className="text-muted-foreground">{distKm} km · {durMin} min</span>
            ) : null}
          </div>
          {routeCoordinates.length > 0 ? (
            <OlaMapsWebSdkComponent
              heightClassName="h-56"
              routeCoordinates={routeCoordinates}
              className="rounded-none border-x-0"
            />
          ) : null}
          {waypointOrder.length > 0 ? (
            <div className="px-3 py-2 text-xs text-muted-foreground">
              Stop order: {waypointOrder.map((idx) => `#${idx + 1}`).join(" → ")}
            </div>
          ) : null}
        </div>
      );
      continue;
    }

    if (toolName === "get_directions") {
      const distKm = typeof result.distanceMeters === "number" ? (result.distanceMeters / 1000).toFixed(2) : null;
      const durMin = typeof result.durationSeconds === "number" ? Math.round(result.durationSeconds / 60) : null;
      const routeCoordinates = Array.isArray(result.routeCoordinates)
        ? result.routeCoordinates.filter(isRouteCoordinate)
        : [];
      const hasFullRouteGeometry = result.geometryQuality === "full";
      const steps = Array.isArray(result.steps)
        ? result.steps.filter(isRecord).slice(0, 8)
        : [];
      const alternatives = Array.isArray(result.alternatives)
        ? result.alternatives.filter(isRecord).slice(0, 3)
        : [];
      const inp = part.input as Record<string, unknown> | undefined;
      const originLat = typeof inp?.originLat === "number" ? inp.originLat : null;
      const originLng = typeof inp?.originLng === "number" ? inp.originLng : null;
      const destLat = typeof inp?.destLat === "number" ? inp.destLat : null;
      const destLng = typeof inp?.destLng === "number" ? inp.destLng : null;
      const mapMarkers = [];
      if (originLat !== null && originLng !== null) mapMarkers.push({ lat: originLat, lng: originLng, label: "Origin", color: "#22c55e" });
      if (destLat !== null && destLng !== null) mapMarkers.push({ lat: destLat, lng: destLng, label: "Destination", color: "#ef4444" });
      const mapCenter: [number, number] | undefined =
        destLat !== null && destLng !== null ? [destLng, destLat] : undefined;
      cards.push(
        <div key={`ola-${i}`} className="mb-3 overflow-hidden rounded-lg border bg-card text-card-foreground">
          <div className="flex items-center justify-between px-3 py-2 text-xs">
            <span className="font-medium text-foreground">Route Details</span>
            {distKm && durMin !== null ? (
              <span className="text-muted-foreground">{distKm} km · {durMin} min</span>
            ) : null}
          </div>
          <OlaMapsWebSdkComponent
            heightClassName="h-64"
            markers={mapMarkers}
            center={mapCenter}
            routeCoordinates={routeCoordinates}
            className="rounded-none border-x-0"
          />
          <p className="px-3 pt-2 text-xs text-muted-foreground">
            {hasFullRouteGeometry
              ? "Road-following route geometry from Ola Maps."
              : "Full route geometry is unavailable; this line connects maneuver points and is approximate."}
          </p>
          {steps.length > 0 && (
            <div className="border-t px-3 py-3">
              <div className="mb-2 text-xs font-medium">Directions</div>
              <ol className="space-y-1.5">
                {steps.map((step, stepIndex) => (
                  <li key={stepIndex} className="flex gap-2 text-xs text-muted-foreground">
                    <span className="mt-1 size-1.5 shrink-0 rounded-full bg-primary" />
                    <span>
                      {String(step.instruction || "Continue")}
                      {typeof step.distanceMeters === "number" && step.distanceMeters > 0
                        ? ` · ${step.distanceMeters >= 1000 ? `${(step.distanceMeters / 1000).toFixed(1)} km` : `${step.distanceMeters} m`}`
                        : ""}
                    </span>
                  </li>
                ))}
              </ol>
            </div>
          )}
          {alternatives.length > 0 && (
            <div className="border-t px-3 py-3">
              <div className="mb-2 text-xs font-medium">Suggested Routes</div>
              <div className="space-y-1.5">
                {alternatives.map((alternative, alternativeIndex) => {
                  const distance =
                    typeof alternative.distanceMeters === "number"
                      ? `${(alternative.distanceMeters / 1000).toFixed(1)} km`
                      : null;
                  const duration =
                    typeof alternative.durationSeconds === "number"
                      ? `${Math.round(alternative.durationSeconds / 60)} min`
                      : null;
                  return (
                    <div
                      key={alternativeIndex}
                      className="flex items-center justify-between rounded border px-2 py-1.5 text-xs"
                    >
                      <span>{String(alternative.summary || `Suggested Route ${alternativeIndex + 2}`)}</span>
                      <span className="text-muted-foreground">
                        {[distance, duration].filter(Boolean).join(" · ")}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      );
    } else if (
      toolName === "search_places" ||
      toolName === "nearby_places" ||
      toolName === "geocode_location"
    ) {
      const resultItems = Array.isArray(result.places)
        ? result.places
        : Array.isArray(result.results)
          ? result.results
          : [];
      const items = resultItems.filter(isRecord);
      if (
        items.length === 0 &&
        toolName === "geocode_location" &&
        isRouteCoordinate([result.longitude, result.latitude])
      ) {
        items.push({
          name: result.formattedAddress,
          address: result.formattedAddress,
          latitude: result.latitude,
          longitude: result.longitude,
        });
      }
      if (items.length > 0 || toolName === "nearby_places") {
        const visibleItems = items.slice(0, toolName === "nearby_places" ? 10 : 4);
        const mapMarkers = items
          .slice(0, toolName === "nearby_places" ? 10 : 4)
          .flatMap((place) => {
            const coordinates = readCoordinates(place.longitude, place.latitude);
            return coordinates
              ? [{
                  lat: coordinates.latitude,
                  lng: coordinates.longitude,
                  label: String(place.name ?? "Location"),
                }]
              : [];
          });
        const firstWithCoords = items
          .map((place) => ({
            place,
            coordinates: readCoordinates(place.longitude, place.latitude),
          }))
          .find((entry) => entry.coordinates !== null);
        const mapCenter: [number, number] | undefined =
          firstWithCoords?.coordinates
            ? [
                firstWithCoords.coordinates.longitude,
                firstWithCoords.coordinates.latitude,
              ]
            : undefined;
        cards.push(
          <div key={`ola-${i}`} className="mb-3 rounded-lg border bg-card p-3 text-xs text-card-foreground">
            <div className="mb-1.5 font-medium text-foreground">
              {toolName === "nearby_places" ? "Nearby Places" : "Ola Maps Locations"}
            </div>
            {visibleItems.length > 0 ? (
              <ul className="mb-2 space-y-1 text-muted-foreground">
                {visibleItems.map((p, idx) => (
                  <li key={idx}>
                    <span className="font-medium text-foreground">{String(p.name ?? p.address ?? "Location")}</span>
                    {p.address && p.name ? ` — ${String(p.address)}` : ""}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mb-2 text-muted-foreground">No nearby places were found.</p>
            )}
            {mapMarkers.length > 0 && !hasDirectionsTool && (
              <OlaMapsWebSdkComponent
                heightClassName="h-40"
                markers={mapMarkers}
                center={mapCenter}
                zoom={mapMarkers.length === 1 ? 14 : 11}
              />
            )}
          </div>
        );
      }
    }
  }
  return cards.length > 0 ? cards : null;
}

type ChatMessagesProps = {
  messages: UIMessage[];
  status: ChatStatus;
  error?: Error | null;
  onRegenerate?: () => void;
  onEditMessage?: (messageId: string, newContent: string) => Promise<void> | void;
  onLoadVersions?: (messageId: string) => Promise<MessageVersionItem[]>;
  onRestoreVersion?: (versionMessageId: string) => Promise<void> | void;
};

/**
 * Renders the conversation message list with markdown responses, inline user
 * message editing, version history inspection/restoration, copy/regenerate actions,
 * error retry banner, and scroll-to-bottom.
 */
export function ChatMessages({
  messages,
  status,
  error,
  onRegenerate,
  onEditMessage,
  onLoadVersions,
  onRestoreVersion,
}: ChatMessagesProps) {
  const [copiedId, setCopiedId] = React.useState<string | null>(null);
  const [editingId, setEditingId] = React.useState<string | null>(null);
  const [editText, setEditText] = React.useState("");
  const [isSavingEdit, setIsSavingEdit] = React.useState(false);
  const [versionsOpen, setVersionsOpen] = React.useState(false);
  const [versions, setVersions] = React.useState<MessageVersionItem[]>([]);
  const [loadingVersions, setLoadingVersions] = React.useState(false);
  const [restoringVersionId, setRestoringVersionId] = React.useState<string | null>(null);
  const isWaiting =
    status === "submitted" && messages.at(-1)?.role === "user";
  const isStreaming = status === "streaming" || status === "submitted";

  async function handleCopy(id: string, text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => {
        setCopiedId((prev) => (prev === id ? null : prev));
      }, 1800);
    } catch {
      // Clipboard unavailable
    }
  }

  async function handleSaveEdit(messageId: string) {
    const trimmed = editText.trim();
    if (!trimmed || !onEditMessage || isSavingEdit) return;
    setIsSavingEdit(true);
    try {
      await onEditMessage(messageId, trimmed);
      setEditingId(null);
    } finally {
      setIsSavingEdit(false);
    }
  }

  async function handleOpenVersions(messageId: string) {
    if (!onLoadVersions) return;
    setVersionsOpen(true);
    setLoadingVersions(true);
    try {
      const list = await onLoadVersions(messageId);
      setVersions(list);
    } finally {
      setLoadingVersions(false);
    }
  }

  async function handleRestore(versionId: string) {
    if (!onRestoreVersion || restoringVersionId) return;
    setRestoringVersionId(versionId);
    try {
      await onRestoreVersion(versionId);
      setVersionsOpen(false);
    } finally {
      setRestoringVersionId(null);
    }
  }

  const lastAssistantIndex = messages.findLastIndex(
    (m) => m.role === "assistant"
  );

  return (
    <Conversation>
      <ConversationContent className="mx-auto w-full max-w-220 px-5 py-6 md:px-8 md:py-8">
        {messages.map((message, index) => {
          const text = getMessageText(message);
          const isLastAssistant = index === lastAssistantIndex;
          const isEditing = editingId === message.id;

          return (
            <Message key={message.id} from={message.role}>
              <MessageContent>
                {isEditing ? (
                  <div className="w-full min-w-60 space-y-2">
                    <Textarea
                      value={editText}
                      onChange={(e) => setEditText(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" && !e.shiftKey) {
                          e.preventDefault();
                          void handleSaveEdit(message.id);
                        } else if (e.key === "Escape") {
                          setEditingId(null);
                        }
                      }}
                      rows={3}
                      aria-label="Edit message"
                      className="min-h-20 resize-y text-sm"
                      autoFocus
                    />
                    <div className="flex justify-end gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => setEditingId(null)}
                        disabled={isSavingEdit}
                      >
                        Cancel
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        disabled={!editText.trim() || isSavingEdit}
                        onClick={() => void handleSaveEdit(message.id)}
                      >
                        {isSavingEdit ? "Saving…" : "Save & Resend"}
                      </Button>
                    </div>
                  </div>
                ) : (
                  <>
                    {(() => {
                      const msgAttachments = (
                        message.metadata as
                          | { attachments?: SentAttachmentMeta[] }
                          | undefined
                      )?.attachments;
                      if (!msgAttachments?.length) return null;
                      return (
                        <div className="mb-2 flex flex-wrap gap-2">
                          {msgAttachments.map((att) => {
                            const isImg = att.mimeType.startsWith("image/");
                            return (
                              <a
                                key={att.id}
                                href={`/api/attachments/${att.id}`}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="flex max-w-60 items-center gap-2 rounded-lg border border-border/70 bg-background/70 px-2.5 py-1.5 text-xs hover:bg-accent/50"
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
                                <span className="truncate font-medium">
                                  {att.originalName}
                                </span>
                              </a>
                            );
                          })}
                        </div>
                      );
                    })()}
                    {renderOlaMapsToolCards(message)}
                    <MessageResponse>{text}</MessageResponse>
                  </>
                )}
              </MessageContent>

              {!isEditing &&
              text.trim().length > 0 &&
              !(isLastAssistant && isStreaming) ? (
                <MessageActions
                  className={
                    message.role === "user" ? "justify-end" : "justify-start"
                  }
                >
                  {message.role === "user" && onEditMessage && !isStreaming ? (
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      title="Edit message"
                      aria-label="Edit message"
                      onClick={() => {
                        setEditingId(message.id);
                        setEditText(text);
                      }}
                      className="size-7 text-muted-foreground hover:text-foreground"
                    >
                      <PencilIcon className="size-3.5" />
                    </Button>
                  ) : null}

                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    title={copiedId === message.id ? "Copied" : "Copy message"}
                    aria-label="Copy message"
                    onClick={() => void handleCopy(message.id, text)}
                    className="size-7 text-muted-foreground hover:text-foreground"
                  >
                    {copiedId === message.id ? (
                      <CheckIcon className="size-3.5 text-emerald-500" />
                    ) : (
                      <CopyIcon className="size-3.5" />
                    )}
                  </Button>

                  {onLoadVersions ? (
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      title="View versions"
                      aria-label="View versions"
                      onClick={() => void handleOpenVersions(message.id)}
                      className="size-7 text-muted-foreground hover:text-foreground"
                    >
                      <HistoryIcon className="size-3.5" />
                    </Button>
                  ) : null}

                  {isLastAssistant && onRegenerate ? (
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      title="Regenerate response"
                      aria-label="Regenerate response"
                      onClick={onRegenerate}
                      className="size-7 text-muted-foreground hover:text-foreground"
                    >
                      <RefreshCwIcon className="size-3.5" />
                    </Button>
                  ) : null}
                </MessageActions>
              ) : null}
            </Message>
          );
        })}

        {isWaiting ? (
          <Message from="assistant">
            <MessageContent>
              <Loader />
            </MessageContent>
          </Message>
        ) : null}

        {error ? (
          <div
            role="alert"
            className="flex items-center justify-between gap-3 rounded-xl border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-destructive"
          >
            <div className="flex items-center gap-2">
              <AlertCircleIcon className="size-4 shrink-0" />
              <span>{error.message || "Failed to generate response."}</span>
            </div>
            {onRegenerate ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={onRegenerate}
                className="shrink-0"
              >
                Retry
              </Button>
            ) : null}
          </div>
        ) : null}
      </ConversationContent>
      <ConversationScrollButton aria-label="Scroll to bottom" />

      <Dialog open={versionsOpen} onOpenChange={setVersionsOpen}>
        <DialogContent className="max-h-[80vh] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Version History</DialogTitle>
            <DialogDescription>
              Inspect previous versions or restore an earlier version non-destructively.
            </DialogDescription>
          </DialogHeader>
          {loadingVersions ? (
            <p className="py-4 text-sm text-muted-foreground">Loading versions…</p>
          ) : versions.length === 0 ? (
            <p className="py-4 text-sm text-muted-foreground">No historical versions found.</p>
          ) : (
            <div className="space-y-3">
              {versions.map((v) => (
                <div
                  key={v.id}
                  className="rounded-lg border border-border/70 bg-card/50 p-3 text-sm"
                >
                  <div className="mb-1.5 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="font-medium">v{v.versionNumber}</span>
                      {v.isCurrent ? (
                        <span className="rounded-full bg-primary/15 px-2 py-0.5 text-xs font-medium text-primary">
                          Current
                        </span>
                      ) : null}
                    </div>
                    <span className="text-xs text-muted-foreground">
                      {new Date(v.createdAt).toLocaleString()}
                    </span>
                  </div>
                  <p className="line-clamp-4 whitespace-pre-wrap text-muted-foreground">
                    {v.content}
                  </p>
                  {!v.isCurrent && onRestoreVersion ? (
                    <div className="mt-2 flex justify-end">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={restoringVersionId === v.id}
                        onClick={() => void handleRestore(v.id)}
                      >
                        {restoringVersionId === v.id ? "Restoring…" : "Restore"}
                      </Button>
                    </div>
                  ) : null}
                </div>
              ))}
            </div>
          )}
        </DialogContent>
      </Dialog>
    </Conversation>
  );
}
