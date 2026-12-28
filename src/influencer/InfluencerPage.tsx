import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router";
import {
  createAiInfluencer,
  deleteAiInfluencer,
  getAiInfluencerQuote,
  getAiInfluencers,
  syncAiInfluencers,
  updateAiInfluencer,
  useQuery,
} from "wasp/client/operations";
import type { AiInfluencer, User } from "wasp/entities";
import {
  AlertCircle,
  Check,
  ChevronDown,
  Clapperboard,
  Dices,
  Download,
  ImagePlus,
  Loader2,
  Lock,
  LockOpen,
  Pencil,
  RefreshCw,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";

import { FayaaLogo } from "../client/design";
import { cn } from "../client/utils";
import { toast } from "../client/hooks/use-toast";
import { uploadMedia } from "../video-studio/hf/generation/upload";
import {
  buildSheetPrompt,
  EMPTY_DESIGN,
  fitDesign,
  MAX_BRIEF_LENGTH,
  MAX_NAME_LENGTH,
  parseDesign,
  pickedCount,
  randomSeed,
  shuffleDesign,
  suggestName,
  type InfluencerDesign,
} from "./design";
import { INFLUENCER_PRESETS } from "./presets";
import {
  influencerSheetCredits,
  SHEET_BATCH_SIZES,
  SHEET_RESOLUTIONS,
  type SheetBatchSize,
  type SheetResolution,
} from "./pricing";
import {
  groupsFor,
  LOOK_LEVEL_INFO,
  LOOK_LEVELS,
  optionAllowed,
  SECTIONS,
  SPECIES,
  SPECIES_INFO,
  type TraitGroup,
  type TraitSection,
} from "./traits";

const POLL_MS = 4000;

function chip(active: boolean) {
  return cn(
    "rounded-full border px-3 py-1.5 text-xs font-medium transition-colors",
    active
      ? "border-fy-accent bg-fy-accent/15 text-fy-accent-200"
      : "border-fy-line bg-fy-surface-2 text-fy-muted hover:border-fy-line-strong hover:text-fy-text"
  );
}

function errorMessage(error: unknown): string {
  if (error && typeof error === "object") {
    const e = error as { data?: { message?: string }; message?: string };
    if (e.data?.message) return e.data.message;
    if (e.message) return e.message;
  }
  return "Something went wrong. Please try again.";
}

export function InfluencerPage({ user }: { user: User }) {
  const { data: influencers, isLoading, refetch } = useQuery(getAiInfluencers);

  const [design, setDesign] = useState<InfluencerDesign>(EMPTY_DESIGN);
  const [name, setName] = useState("");
  const [section, setSection] = useState<TraitSection>("identity");
  const [resolution, setResolution] = useState<SheetResolution>("720p");
  const [batchSize, setBatchSize] = useState<SheetBatchSize>(1);
  const [seed, setSeed] = useState<number>(() => randomSeed());
  const [seedLocked, setSeedLocked] = useState(false);
  const [reference, setReference] = useState<{ url: string; preview: string } | null>(null);
  const [uploading, setUploading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [showPrompt, setShowPrompt] = useState(false);
  const [focusId, setFocusId] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  // Live price from Higgsfield's estimate; the fallback table shows while it loads.
  const { data: quote } = useQuery(getAiInfluencerQuote, {
    resolution,
    batchSize,
    hasReference: Boolean(reference),
  });
  const credits = quote?.credits ?? influencerSheetCredits(resolution, batchSize);
  const prompt = useMemo(() => buildSheetPrompt(design), [design]);
  const groups = useMemo(() => groupsFor(design.species), [design.species]);
  const visibleGroups = groups.filter((g) => g.section === section);
  const processing = influencers?.some((i) => i.status === "PROCESSING") ?? false;
  const focused = influencers?.find((i) => i.id === focusId) ?? influencers?.[0];

  // While anything renders, ask the server to settle it, then refresh the list.
  useEffect(() => {
    if (!processing) return;
    const timer = setInterval(async () => {
      try {
        await syncAiInfluencers();
      } catch {
        /* next tick retries */
      }
      refetch();
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [processing, refetch]);

  const update = (next: Partial<InfluencerDesign>) =>
    setDesign((current) => fitDesign({ ...current, ...next }));

  const togglePick = (group: TraitGroup, optionId: string) => {
    setDesign((current) => {
      const picks = current.traits[group.id] ?? [];
      let next: string[];
      if (picks.includes(optionId)) next = picks.filter((id) => id !== optionId);
      else if (group.max === 1) next = [optionId];
      else if (picks.length >= group.max) next = [...picks.slice(1), optionId];
      else next = [...picks, optionId];
      return { ...current, traits: { ...current.traits, [group.id]: next } };
    });
  };

  const shuffle = () => {
    setDesign((current) => shuffleDesign(current));
    if (!seedLocked) setSeed(randomSeed());
  };

  const loadDesign = (next: InfluencerDesign, nextName = "", nextSeed?: number) => {
    setDesign(fitDesign(next));
    setName(nextName);
    if (nextSeed) {
      setSeed(nextSeed);
      setSeedLocked(true);
    }
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const onPickReference = async (file: File | undefined) => {
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      toast({ title: "Use an image", description: "Upload a JPEG, PNG or WebP photo.", variant: "destructive" });
      return;
    }
    setUploading(true);
    try {
      const { url } = await uploadMedia(file);
      setReference({ url, preview: URL.createObjectURL(file) });
    } catch (error) {
      toast({ title: "Upload failed", description: errorMessage(error), variant: "destructive" });
    } finally {
      setUploading(false);
      if (fileInput.current) fileInput.current.value = "";
    }
  };

  const generate = async (input: {
    design: InfluencerDesign;
    name: string;
    seed: number;
    resolution: SheetResolution;
    batchSize: SheetBatchSize;
    referenceImageUrl?: string | null;
  }) => {
    setSubmitting(true);
    try {
      const created = await createAiInfluencer({
        design: input.design,
        name: input.name,
        seed: input.seed,
        resolution: input.resolution,
        batchSize: input.batchSize,
        referenceImageUrl: input.referenceImageUrl ?? undefined,
      });
      setFocusId(created.id);
      if (!seedLocked) setSeed(randomSeed());
      refetch();
    } catch (error) {
      toast({ title: "Could not start the render", description: errorMessage(error), variant: "destructive" });
    } finally {
      setSubmitting(false);
    }
  };

  const onGenerate = () =>
    generate({ design, name, seed, resolution, batchSize, referenceImageUrl: reference?.url });

  return (
    <div className="min-h-screen bg-fy-ink text-fy-text">
      <header className="sticky top-0 z-20 flex items-center justify-between border-b border-fy-line bg-fy-ink/90 px-4 py-3 backdrop-blur md:px-8">
        <div className="flex items-center gap-4">
          <FayaaLogo to="/studio" />
          <span className="hidden text-sm text-fy-muted sm:inline">AI Influencer</span>
        </div>
        <nav className="flex items-center gap-2 text-sm">
          <Link className="rounded-fy-sm px-3 py-1.5 text-fy-muted hover:text-fy-text" to="/studio">
            Studio
          </Link>
          <Link className="rounded-fy-sm px-3 py-1.5 text-fy-muted hover:text-fy-text" to="/account">
            Account
          </Link>
          <Link
            className="rounded-full border border-fy-line bg-fy-surface-2 px-3 py-1.5 text-xs text-fy-text"
            to="/pricing"
          >
            {user.credits} credits
          </Link>
        </nav>
      </header>

      <main className="mx-auto grid max-w-7xl grid-cols-1 gap-6 px-4 py-6 md:px-8 lg:grid-cols-[minmax(0,440px)_minmax(0,1fr)]">
        {/* Builder */}
        <section className="flex min-w-0 flex-col gap-5 rounded-fy-lg border border-fy-line bg-fy-surface-1 p-4 sm:p-5">
          <div>
            <h1 className="font-display text-2xl font-semibold">Create an AI influencer</h1>
            <p className="mt-1 text-sm text-fy-muted">
              Pick traits or shuffle, describe the signature look, and get a character sheet you can reuse in
              every video.
            </p>
          </div>

          <div>
            <Label>Start from</Label>
            <div className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1">
              {INFLUENCER_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => loadDesign(preset.design, preset.name)}
                  className="min-w-36 rounded-fy-md border border-fy-line bg-fy-surface-2 px-3 py-2 text-left hover:border-fy-line-strong"
                >
                  <div className="text-xs font-semibold">{preset.name}</div>
                  <div className="text-[11px] text-fy-subtle">{preset.tagline}</div>
                </button>
              ))}
            </div>
          </div>

          <div>
            <Label>Character type</Label>
            <div className="flex flex-wrap gap-2">
              {SPECIES.map((species) => (
                <button
                  key={species}
                  type="button"
                  className={chip(design.species === species)}
                  onClick={() => update({ species })}
                >
                  {SPECIES_INFO[species].label}
                </button>
              ))}
            </div>
          </div>

          <div>
            <Label>Look</Label>
            <div className="grid grid-cols-3 gap-2">
              {LOOK_LEVELS.map((level) => (
                <button
                  key={level}
                  type="button"
                  onClick={() => update({ level })}
                  className={cn(
                    "rounded-fy-md border px-3 py-2 text-left transition-colors",
                    design.level === level
                      ? "border-fy-accent bg-fy-accent/10"
                      : "border-fy-line bg-fy-surface-2 hover:border-fy-line-strong"
                  )}
                >
                  <div className="text-sm font-semibold">{LOOK_LEVEL_INFO[level].label}</div>
                  <div className="text-[11px] leading-tight text-fy-subtle">{LOOK_LEVEL_INFO[level].hint}</div>
                </button>
              ))}
            </div>
          </div>

          <div>
            <div className="mb-2 flex items-center justify-between">
              <Label className="mb-0">Traits</Label>
              <span className="text-[11px] text-fy-subtle">
                {pickedCount(design)} picked. Empty groups are filled when you shuffle.
              </span>
            </div>
            <div className="mb-3 flex gap-1 rounded-fy-md bg-fy-surface-2 p-1">
              {SECTIONS.filter((s) => groups.some((g) => g.section === s.id)).map((s) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => setSection(s.id)}
                  className={cn(
                    "flex-1 rounded-fy-sm px-2 py-1.5 text-xs font-medium",
                    section === s.id ? "bg-fy-surface-4 text-fy-text" : "text-fy-muted hover:text-fy-text"
                  )}
                >
                  {s.label}
                </button>
              ))}
            </div>
            <div className="flex flex-col gap-4">
              {visibleGroups.map((group) => {
                const picks = design.traits[group.id] ?? [];
                return (
                  <div key={group.id}>
                    <div className="mb-1.5 flex items-center justify-between text-xs">
                      <span className="font-medium text-fy-text">{group.label}</span>
                      <span className="text-fy-subtle">
                        {group.max > 1 ? `up to ${group.max}` : ""}
                        {picks.length > 0 && (
                          <button
                            type="button"
                            className="ml-2 text-fy-muted underline-offset-2 hover:underline"
                            onClick={() =>
                              setDesign((d) => ({ ...d, traits: { ...d.traits, [group.id]: [] } }))
                            }
                          >
                            clear
                          </button>
                        )}
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {group.options
                        .filter((option) => optionAllowed(option, design.level))
                        .map((option) => (
                          <button
                            key={option.id}
                            type="button"
                            className={chip(picks.includes(option.id))}
                            onClick={() => togglePick(group, option.id)}
                          >
                            {option.label}
                          </button>
                        ))}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <div>
            <Label htmlFor="influencer-brief">Signature look</Label>
            <textarea
              id="influencer-brief"
              value={design.brief}
              maxLength={MAX_BRIEF_LENGTH}
              onChange={(e) => setDesign((d) => ({ ...d, brief: e.target.value }))}
              rows={3}
              placeholder="Outfit, colors, makeup, the one thing people remember. E.g. lime mohair cardigan, brown leather skirt, white knee socks."
              className="w-full resize-y rounded-fy-md border border-fy-line bg-fy-surface-2 px-3 py-2 text-sm text-fy-text placeholder:text-fy-subtle focus:border-fy-accent focus:outline-none"
            />
          </div>

          <div>
            <Label>Face reference (optional)</Label>
            <input
              ref={fileInput}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              className="hidden"
              onChange={(e) => onPickReference(e.target.files?.[0])}
            />
            {reference ? (
              <div className="flex items-center gap-3 rounded-fy-md border border-fy-line bg-fy-surface-2 p-2">
                <img src={reference.preview} alt="Face reference" className="size-14 rounded-fy-sm object-cover" />
                <p className="flex-1 text-xs text-fy-muted">Guides the face. Your traits still apply.</p>
                <button
                  type="button"
                  aria-label="Remove reference"
                  className="rounded-full p-1.5 text-fy-muted hover:bg-white/5 hover:text-fy-text"
                  onClick={() => setReference(null)}
                >
                  <X className="size-4" />
                </button>
              </div>
            ) : (
              <button
                type="button"
                disabled={uploading}
                onClick={() => fileInput.current?.click()}
                className="flex w-full items-center justify-center gap-2 rounded-fy-md border border-dashed border-fy-line-strong px-3 py-3 text-xs text-fy-muted hover:text-fy-text disabled:opacity-60"
              >
                {uploading ? <Loader2 className="size-4 animate-spin" /> : <ImagePlus className="size-4" />}
                {uploading ? "Uploading..." : "Add a photo to guide the face"}
              </button>
            )}
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label>Quality</Label>
              <Segmented
                values={SHEET_RESOLUTIONS}
                value={resolution}
                onChange={setResolution}
                label={(v) => v}
              />
            </div>
            <div>
              <Label>Takes</Label>
              <Segmented
                values={SHEET_BATCH_SIZES}
                value={batchSize}
                onChange={setBatchSize}
                label={(v) => (v === 1 ? "1 sheet" : "4 sheets")}
              />
            </div>
          </div>

          <div className="flex items-center gap-2 text-xs text-fy-muted">
            <SlidersHorizontal className="size-3.5" />
            <span>Seed</span>
            <input
              type="number"
              min={1}
              max={1_000_000}
              value={seed}
              onChange={(e) => {
                const n = Number(e.target.value);
                if (Number.isInteger(n) && n >= 1 && n <= 1_000_000) setSeed(n);
              }}
              className="w-24 rounded-fy-sm border border-fy-line bg-fy-surface-2 px-2 py-1 text-fy-text"
            />
            <button
              type="button"
              onClick={() => setSeedLocked((v) => !v)}
              className="flex items-center gap-1 rounded-fy-sm px-2 py-1 hover:bg-white/5 hover:text-fy-text"
              title={seedLocked ? "Seed stays the same between renders" : "A new seed is used after each render"}
            >
              {seedLocked ? <Lock className="size-3.5" /> : <LockOpen className="size-3.5" />}
              {seedLocked ? "Locked" : "New each time"}
            </button>
          </div>

          <div>
            <Label htmlFor="influencer-name">Name</Label>
            <input
              id="influencer-name"
              value={name}
              maxLength={MAX_NAME_LENGTH}
              onChange={(e) => setName(e.target.value)}
              placeholder={suggestName(design)}
              className="w-full rounded-fy-md border border-fy-line bg-fy-surface-2 px-3 py-2 text-sm text-fy-text placeholder:text-fy-subtle focus:border-fy-accent focus:outline-none"
            />
          </div>

          <div className="flex flex-col gap-2">
            <div className="flex gap-2">
              <button
                type="button"
                onClick={shuffle}
                className="flex h-11 flex-1 items-center justify-center gap-2 rounded-fy-md border border-fy-line-strong text-sm font-semibold hover:bg-white/5"
              >
                <Dices className="size-4" /> Shuffle
              </button>
              <button
                type="button"
                onClick={() => {
                  setDesign({ ...EMPTY_DESIGN, species: design.species, level: design.level });
                  setName("");
                }}
                className="flex h-11 items-center justify-center gap-2 rounded-fy-md border border-fy-line px-4 text-sm text-fy-muted hover:text-fy-text"
              >
                <RotateCcw className="size-4" /> Reset
              </button>
            </div>
            <button
              type="button"
              disabled={submitting}
              onClick={onGenerate}
              className="fy-heat-bg flex h-12 items-center justify-center gap-2 rounded-fy-md text-sm font-semibold text-fy-on-accent disabled:opacity-60"
            >
              {submitting ? <Loader2 className="size-4 animate-spin" /> : <Sparkles className="size-4" />}
              Generate character sheet · {credits} credits
            </button>
            <button
              type="button"
              onClick={() => setShowPrompt((v) => !v)}
              className="flex items-center gap-1 self-start text-[11px] text-fy-subtle hover:text-fy-muted"
            >
              <ChevronDown className={cn("size-3 transition-transform", showPrompt && "rotate-180")} />
              {showPrompt ? "Hide" : "See"} the prompt we send
            </button>
            {showPrompt && (
              <p className="rounded-fy-md bg-fy-surface-2 p-3 text-[11px] leading-relaxed text-fy-muted">{prompt}</p>
            )}
          </div>
        </section>

        {/* Preview and library */}
        <section className="flex min-w-0 flex-col gap-6">
          {focused ? (
            <CharacterDetail
              key={focused.id}
              influencer={focused}
              busy={submitting}
              onLoad={(i) => loadDesign(asDesign(i.design), i.name, i.seed)}
              onNewTake={(i) =>
                generate({
                  design: asDesign(i.design),
                  name: i.name,
                  seed: randomSeed(),
                  resolution: i.resolution as SheetResolution,
                  batchSize: 1,
                  referenceImageUrl: i.referenceImageUrl,
                })
              }
              onChanged={() => refetch()}
            />
          ) : (
            <EmptyPreview loading={isLoading} />
          )}

          {influencers && influencers.length > 1 && (
            <div>
              <h2 className="mb-3 text-sm font-semibold text-fy-muted">Your characters</h2>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4">
                {influencers.map((i) => (
                  <button
                    key={i.id}
                    type="button"
                    onClick={() => setFocusId(i.id)}
                    className={cn(
                      "overflow-hidden rounded-fy-md border bg-fy-surface-1 text-left",
                      focused?.id === i.id ? "border-fy-accent" : "border-fy-line hover:border-fy-line-strong"
                    )}
                  >
                    <div className="flex aspect-video items-center justify-center bg-fy-surface-2">
                      {i.selectedSheetUrl ? (
                        <img src={i.selectedSheetUrl} alt={i.name} className="size-full object-cover" loading="lazy" />
                      ) : i.status === "PROCESSING" ? (
                        <Loader2 className="size-5 animate-spin text-fy-muted" />
                      ) : (
                        <AlertCircle className="size-5 text-fy-danger" />
                      )}
                    </div>
                    <div className="truncate px-2 py-1.5 text-xs">{i.name}</div>
                  </button>
                ))}
              </div>
            </div>
          )}
        </section>
      </main>
    </div>
  );
}

/** Stored designs are re-checked, and anything stale is dropped instead of failing. */
function asDesign(value: unknown): InfluencerDesign {
  try {
    return parseDesign(value);
  } catch {
    const raw = (value ?? {}) as Partial<InfluencerDesign>;
    return fitDesign({ ...EMPTY_DESIGN, ...raw, traits: raw.traits ?? {} });
  }
}

function Label({
  children,
  htmlFor,
  className,
}: {
  children: React.ReactNode;
  htmlFor?: string;
  className?: string;
}) {
  return (
    <label htmlFor={htmlFor} className={cn("mb-2 block text-xs font-semibold uppercase tracking-wide text-fy-subtle", className)}>
      {children}
    </label>
  );
}

function Segmented<T extends string | number>({
  values,
  value,
  onChange,
  label,
}: {
  values: readonly T[];
  value: T;
  onChange: (value: T) => void;
  label: (value: T) => string;
}) {
  return (
    <div className="flex gap-1 rounded-fy-md bg-fy-surface-2 p-1">
      {values.map((v) => (
        <button
          key={String(v)}
          type="button"
          onClick={() => onChange(v)}
          className={cn(
            "flex-1 rounded-fy-sm px-2 py-1.5 text-xs font-medium",
            value === v ? "bg-fy-surface-4 text-fy-text" : "text-fy-muted hover:text-fy-text"
          )}
        >
          {label(v)}
        </button>
      ))}
    </div>
  );
}

function EmptyPreview({ loading }: { loading: boolean }) {
  return (
    <div className="flex aspect-video flex-col items-center justify-center gap-3 rounded-fy-lg border border-dashed border-fy-line-strong bg-fy-surface-1 p-8 text-center">
      {loading ? (
        <Loader2 className="size-6 animate-spin text-fy-muted" />
      ) : (
        <>
          <Sparkles className="size-7 text-fy-accent-300" />
          <p className="max-w-sm text-sm text-fy-muted">
            Your character sheet shows up here: a close-up portrait and a full-body shot of the same person, ready to
            animate in the Studio.
          </p>
        </>
      )}
    </div>
  );
}

function CharacterDetail({
  influencer,
  busy,
  onLoad,
  onNewTake,
  onChanged,
}: {
  influencer: AiInfluencer;
  busy: boolean;
  onLoad: (i: AiInfluencer) => void;
  onNewTake: (i: AiInfluencer) => void;
  onChanged: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [draftName, setDraftName] = useState(influencer.name);
  const sheet = influencer.selectedSheetUrl ?? influencer.sheetUrls[0];

  const run = async (fn: () => Promise<unknown>) => {
    try {
      await fn();
      onChanged();
    } catch (error) {
      toast({ title: "That did not work", description: errorMessage(error), variant: "destructive" });
    }
  };

  return (
    <div className="overflow-hidden rounded-fy-lg border border-fy-line bg-fy-surface-1">
      <div className="relative flex aspect-video items-center justify-center bg-white/[0.03]">
        {influencer.status === "COMPLETED" && sheet ? (
          <img src={sheet} alt={influencer.name} className="size-full object-contain" />
        ) : influencer.status === "PROCESSING" ? (
          <div className="flex flex-col items-center gap-2 text-sm text-fy-muted">
            <Loader2 className="size-6 animate-spin" />
            Rendering {influencer.batchSize > 1 ? `${influencer.batchSize} sheets` : "the sheet"}. This takes about a
            minute.
          </div>
        ) : (
          <div className="flex max-w-md flex-col items-center gap-2 px-6 text-center text-sm text-fy-muted">
            <AlertCircle className="size-6 text-fy-danger" />
            {influencer.error ?? "Generation failed."}
            {influencer.creditsCharged > 0 && <span className="text-xs text-fy-subtle">Your credits were refunded.</span>}
          </div>
        )}
      </div>

      {influencer.sheetUrls.length > 1 && (
        <div className="flex gap-2 border-b border-fy-line p-3">
          {influencer.sheetUrls.map((url, idx) => (
            <button
              key={url}
              type="button"
              onClick={() => run(() => updateAiInfluencer({ id: influencer.id, selectedSheetUrl: url }))}
              className={cn(
                "relative aspect-video w-24 overflow-hidden rounded-fy-sm border",
                url === sheet ? "border-fy-accent" : "border-fy-line"
              )}
              aria-label={`Use take ${idx + 1}`}
            >
              <img src={url} alt="" className="size-full object-cover" />
              {url === sheet && (
                <Check className="absolute right-1 top-1 size-3.5 rounded-full bg-fy-accent p-0.5 text-fy-on-accent" />
              )}
            </button>
          ))}
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3 p-4">
        <div className="min-w-0">
          {editing ? (
            <form
              className="flex items-center gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                setEditing(false);
                if (draftName.trim() && draftName.trim() !== influencer.name) {
                  run(() => updateAiInfluencer({ id: influencer.id, name: draftName }));
                }
              }}
            >
              <input
                autoFocus
                value={draftName}
                maxLength={MAX_NAME_LENGTH}
                onChange={(e) => setDraftName(e.target.value)}
                className="rounded-fy-sm border border-fy-line bg-fy-surface-2 px-2 py-1 text-sm"
              />
              <button type="submit" className="text-xs text-fy-accent-300">
                Save
              </button>
            </form>
          ) : (
            <button
              type="button"
              onClick={() => setEditing(true)}
              className="flex items-center gap-2 text-base font-semibold"
            >
              <span className="truncate">{influencer.name}</span>
              <Pencil className="size-3.5 text-fy-subtle" />
            </button>
          )}
          <p className="text-xs text-fy-subtle">
            {influencer.resolution} · seed {influencer.seed} ·{" "}
            {influencer.creditsCharged > 0 ? `${influencer.creditsCharged} credits` : "free"}
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          {influencer.status === "COMPLETED" && sheet && (
            <>
              <Link
                to={`/studio?ref=${encodeURIComponent(sheet)}`}
                className="flex h-9 items-center gap-1.5 rounded-fy-md bg-fy-accent px-3 text-xs font-semibold text-fy-on-accent hover:bg-fy-accent-hover"
              >
                <Clapperboard className="size-3.5" /> Animate
              </Link>
              <a
                href={sheet}
                target="_blank"
                rel="noreferrer"
                download
                className="flex h-9 items-center gap-1.5 rounded-fy-md border border-fy-line-strong px-3 text-xs hover:bg-white/5"
              >
                <Download className="size-3.5" /> Download
              </a>
            </>
          )}
          <button
            type="button"
            disabled={busy}
            onClick={() => onNewTake(influencer)}
            className="flex h-9 items-center gap-1.5 rounded-fy-md border border-fy-line-strong px-3 text-xs hover:bg-white/5 disabled:opacity-60"
            title="Same traits, new seed"
          >
            <RefreshCw className="size-3.5" /> New take
          </button>
          <button
            type="button"
            onClick={() => onLoad(influencer)}
            className="flex h-9 items-center gap-1.5 rounded-fy-md border border-fy-line px-3 text-xs text-fy-muted hover:text-fy-text"
            title="Load these traits into the builder to tweak them"
          >
            <SlidersHorizontal className="size-3.5" /> Edit traits
          </button>
          {influencer.status !== "PROCESSING" && (
            <button
              type="button"
              aria-label="Delete character"
              onClick={() => {
                if (window.confirm(`Delete ${influencer.name}? This cannot be undone.`)) {
                  run(() => deleteAiInfluencer({ id: influencer.id }));
                }
              }}
              className="flex h-9 items-center rounded-fy-md px-2 text-fy-subtle hover:bg-fy-danger/10 hover:text-fy-danger"
            >
              <Trash2 className="size-3.5" />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
