import { Check, KeyRound, Loader2, RefreshCw, X } from "lucide-react";
import { useMemo, useState } from "react";
import type { AIStatusResponse, EngineStatus, GeminiModelOption } from "../api/axpro";
import { fetchGeminiModels, saveGeminiApiKey, saveGeminiModel } from "../api/axpro";

interface GeminiKeyBoxProps {
  engine: EngineStatus;
  aiStatus: AIStatusResponse | null;
  onUpdated: (next: AIStatusResponse) => void;
  compact?: boolean;
}

export function GeminiKeyBox({
  engine,
  aiStatus,
  onUpdated,
  compact = false,
}: GeminiKeyBoxProps) {
  const configured = Boolean(aiStatus?.gemini_configured);
  const masked = aiStatus?.gemini_key_masked || "";
  const activeModel = aiStatus?.gemini_model || "gemini-flash-latest";

  const [editing, setEditing] = useState(false);
  const [keyInput, setKeyInput] = useState("");
  const [saving, setSaving] = useState(false);
  const [savingModel, setSavingModel] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [liveModels, setLiveModels] = useState<GeminiModelOption[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const modelOptions = useMemo(() => {
    const base = liveModels ?? aiStatus?.gemini_models ?? [
      { id: "gemini-flash-latest", name: "Gemini Flash Latest" },
      { id: "gemini-flash-lite-latest", name: "Gemini Flash-Lite Latest" },
      { id: "gemini-2.5-flash", name: "Gemini 2.5 Flash" },
      { id: "gemini-2.5-flash-lite", name: "Gemini 2.5 Flash-Lite" },
      { id: "gemini-2.5-pro", name: "Gemini 2.5 Pro" },
      { id: "gemini-2.0-flash", name: "Gemini 2.0 Flash" },
    ];
    if (base.some((m) => m.id === activeModel)) return base;
    return [{ id: activeModel, name: activeModel }, ...base];
  }, [liveModels, aiStatus?.gemini_models, activeModel]);

  const handleSaveKey = async (val: string) => {
    if (!engine.ready) return;
    setSaving(true);
    setError(null);
    try {
      const next = await saveGeminiApiKey(engine, val);
      onUpdated(next);
      setKeyInput("");
      setEditing(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const handleSelectModel = async (modelId: string) => {
    if (!engine.ready) return;
    setSavingModel(true);
    setError(null);
    try {
      const next = await saveGeminiModel(engine, modelId);
      onUpdated(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSavingModel(false);
    }
  };

  const handleRefreshModels = async () => {
    if (!engine.ready) return;
    setRefreshing(true);
    setError(null);
    try {
      const models = await fetchGeminiModels(engine);
      if (models.length > 0) setLiveModels(models);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setRefreshing(false);
    }
  };

  return (
    <div className="space-y-1.5">
      {/* Gemini Model Picker + Live Account Refresh */}
      <div className="flex items-center gap-1">
        <select
          value={activeModel}
          disabled={!engine.ready || savingModel}
          onChange={(e) => void handleSelectModel(e.target.value)}
          aria-label="Gemini Model"
          title="Choose Gemini model (saved automatically)"
          className={`flex-1 min-w-0 rounded-md bg-neutral-950 border border-neutral-800 px-2 py-1 text-neutral-200 focus:outline-none focus:border-sky-500 ${
            compact ? "text-[10px]" : "text-[11px]"
          }`}
        >
          {modelOptions.map((m) => (
            <option key={m.id} value={m.id}>
              {m.name}
            </option>
          ))}
        </select>
        <button
          type="button"
          disabled={!engine.ready || !configured || refreshing}
          onClick={() => void handleRefreshModels()}
          title={
            configured
              ? "Fetch available Gemini models from your Google account"
              : "Save your Gemini API key first to fetch live models"
          }
          className="p-1.5 rounded-md bg-neutral-800 hover:bg-neutral-700 disabled:opacity-40 text-neutral-300 cursor-pointer shrink-0"
        >
          <RefreshCw className={`w-3 h-3 ${refreshing ? "animate-spin text-sky-400" : ""}`} />
        </button>
      </div>

      {/* API Key Status / Input */}
      {configured && !editing ? (
        <div className={`flex items-center justify-between gap-2 ${compact ? "text-[10px]" : "text-[11px]"}`}>
          <span className="flex items-center gap-1 text-emerald-300 truncate">
            <KeyRound className="w-3 h-3 shrink-0" />
            <span className="truncate">Key saved ({masked})</span>
          </span>
          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => {
                setError(null);
                setEditing(true);
              }}
              className="px-1.5 py-0.5 rounded bg-neutral-800 hover:bg-neutral-700 text-[10px] text-neutral-200 cursor-pointer"
            >
              Change
            </button>
            <button
              type="button"
              disabled={saving || !engine.ready}
              onClick={() => void handleSaveKey("")}
              title="Remove saved Gemini API key"
              className="px-1.5 py-0.5 rounded bg-rose-500/15 hover:bg-rose-500/30 border border-rose-400/40 text-[10px] text-rose-200 cursor-pointer disabled:opacity-45"
            >
              Clear
            </button>
          </div>
        </div>
      ) : (
        <div className="flex items-center gap-1">
          <input
            type="password"
            value={keyInput}
            onChange={(e) => setKeyInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && keyInput.trim()) {
                void handleSaveKey(keyInput);
              }
            }}
            placeholder="Paste Gemini API key (saved locally)..."
            className="flex-1 min-w-0 rounded-md bg-neutral-950 border border-neutral-700 px-2 py-1 text-[11px] text-neutral-100 focus:outline-none focus:border-sky-400"
          />
          <button
            type="button"
            disabled={!engine.ready || saving || !keyInput.trim()}
            onClick={() => void handleSaveKey(keyInput)}
            className="px-2 py-1 rounded-md bg-sky-500 hover:bg-sky-400 disabled:opacity-45 text-neutral-950 text-[10px] font-semibold flex items-center gap-1 cursor-pointer shrink-0"
          >
            {saving ? <Loader2 className="w-3 h-3 animate-spin" /> : <Check className="w-3 h-3" />}
            <span>Save Key</span>
          </button>
          {configured && (
            <button
              type="button"
              onClick={() => {
                setEditing(false);
                setKeyInput("");
                setError(null);
              }}
              className="p-1 rounded bg-neutral-800 hover:bg-neutral-700 text-neutral-300 cursor-pointer"
              title="Cancel"
            >
              <X className="w-3 h-3" />
            </button>
          )}
        </div>
      )}

      {error && <p className="text-[10px] text-rose-300 break-words">{error}</p>}
    </div>
  );
}
