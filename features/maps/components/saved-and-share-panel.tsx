"use client";

import { useEffect, useState } from "react";

interface SavedPlaceItem {
  id: string;
  collection: string;
  name: string;
  placeId?: string | null;
}

export function SavedAndSharePanel({
  selectedPlace,
}: {
  selectedPlace?: { name: string; placeId?: string; latitude?: number; longitude?: number } | null;
}) {
  const [places, setPlaces] = useState<SavedPlaceItem[]>([]);
  const [collection, setCollection] = useState("Favorites");
  const [placeName, setPlaceName] = useState("");
  const [shareUrl, setShareUrl] = useState<string | null>(null);
  const [shareToken, setShareToken] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  async function loadSaved() {
    try {
      const res = await fetch("/api/maps/saved");
      if (res.ok) {
        const data = (await res.json()) as { places?: SavedPlaceItem[] };
        setPlaces(data.places ?? []);
      }
    } catch {
      // ignore initial load error
    }
  }

  useEffect(() => {
    let active = true;
    fetch("/api/maps/saved")
      .then((res) => (res.ok ? (res.json() as Promise<{ places?: SavedPlaceItem[] }>) : null))
      .then((data) => {
        if (active && data?.places) setPlaces(data.places);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  async function handleSave() {
    const name = (placeName.trim() || selectedPlace?.name || "").trim();
    if (!name) return;
    const res = await fetch("/api/maps/saved", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name,
        collection,
        placeId: selectedPlace?.placeId,
      }),
    });
    if (res.ok) {
      setPlaceName("");
      setStatusMsg(`Saved "${name}" to ${collection}.`);
      await loadSaved();
    } else {
      const errData = (await res.json().catch(() => ({}))) as { error?: string };
      setStatusMsg(`Save failed (${res.status}): ${errData.error ?? "Unknown error"}`);
    }
  }

  async function handleDelete(id: string) {
    const res = await fetch(`/api/maps/saved?id=${encodeURIComponent(id)}`, {
      method: "DELETE",
    });
    if (res.ok) {
      setStatusMsg("Removed saved place.");
      await loadSaved();
    }
  }

  async function handleShare() {
    const title = (selectedPlace?.name || placeName.trim() || "Shared Location").trim();
    const res = await fetch("/api/maps/share", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title,
        placeId: selectedPlace?.placeId,
        latitude: selectedPlace?.latitude,
        longitude: selectedPlace?.longitude,
        ttlMinutes: 60,
      }),
    });
    if (res.ok) {
      const data = (await res.json()) as { token: string; shareUrl: string };
      setShareToken(data.token);
      setShareUrl(data.shareUrl);
      setStatusMsg("Share link created (expires in 60 min).");
    } else {
      const errData = (await res.json().catch(() => ({}))) as { error?: string };
      setStatusMsg(`Share failed (${res.status}): ${errData.error ?? "Unknown error"}`);
    }
  }

  async function handleRevoke() {
    if (!shareToken) return;
    const res = await fetch(`/api/maps/share?token=${encodeURIComponent(shareToken)}`, {
      method: "DELETE",
    });
    if (res.ok) {
      setShareToken(null);
      setShareUrl(null);
      setStatusMsg("Share link revoked.");
    }
  }

  return (
    <div className="rounded-lg border p-3 space-y-3 bg-card">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">Saved Places &amp; Shareable Locations</h3>
        {statusMsg && <span className="text-xs text-muted-foreground">{statusMsg}</span>}
      </div>
      <div className="flex flex-wrap gap-2">
        <input
          type="text"
          value={placeName}
          onChange={(e) => setPlaceName(e.target.value)}
          placeholder={selectedPlace?.name ? `Save "${selectedPlace.name}"` : "Place name to save..."}
          aria-label="Place name to save"
          className="flex-1 min-w-[160px] rounded border bg-background px-2.5 py-1.5 text-sm"
        />
        <select
          value={collection}
          onChange={(e) => setCollection(e.target.value)}
          aria-label="Collection"
          className="rounded border bg-background px-2.5 py-1.5 text-sm"
        >
          <option value="Favorites">Favorites</option>
          <option value="Home">Home</option>
          <option value="Work">Work</option>
        </select>
        <button
          type="button"
          onClick={() => void handleSave()}
          className="rounded bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground"
        >
          Save Place
        </button>
        <button
          type="button"
          onClick={() => void handleShare()}
          className="rounded border px-3 py-1.5 text-sm"
        >
          Create Share Link
        </button>
      </div>

      {shareUrl && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded border bg-muted/40 px-2.5 py-1.5 text-xs">
          <span className="truncate font-mono">{shareUrl}</span>
          <button
            type="button"
            onClick={() => void handleRevoke()}
            className="rounded border px-2 py-0.5 text-xs text-destructive"
          >
            Revoke
          </button>
        </div>
      )}

      {places.length > 0 && (
        <ul className="space-y-1 text-sm">
          {places.map((p) => (
            <li key={p.id} className="flex items-center justify-between rounded border px-2.5 py-1">
              <span>
                <strong>{p.name}</strong>{" "}
                <span className="text-xs text-muted-foreground">({p.collection})</span>
              </span>
              <button
                type="button"
                onClick={() => void handleDelete(p.id)}
                className="text-xs text-destructive hover:underline"
              >
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
