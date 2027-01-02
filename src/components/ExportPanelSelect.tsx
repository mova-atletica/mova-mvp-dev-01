"use client";

import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import * as Popover from "@radix-ui/react-popover";
import { ChevronDown } from "lucide-react";
import {
  exportPanelDropdownMenuItemClass,
  exportPanelPopoverContentClass,
  exportPanelSelectTriggerClass,
} from "../app/motion-explore/AssetVideoPlayerExportPanel";
import { MovaPopoverMotionInner } from "./MovaPopoverMotionInner";

interface ExportPanelSelectProps {
  value: string;
  options: Array<{ value: string; label: string; disabled?: boolean }>;
  onSelect: (value: string) => void;
  /** Extra classes on the trigger (e.g. width). */
  triggerClassName?: string;
  /** Extra classes on the portaled menu (e.g. max-height). */
  contentClassName?: string;
  contentStyle?: CSSProperties;
  /** Portal target — use Dialog content node so menus stack above modal overlays. */
  portalContainer?: HTMLElement | null;
  /** When true, popover behaves as a modal layer (needed inside Dialogs). */
  modal?: boolean;
  "aria-label"?: string;
  /** Show a filter field at the top of the menu (long lists / activity pickers). */
  searchable?: boolean;
  searchPlaceholder?: string;
  /** Label when value is empty / not in options. */
  placeholder?: string;
  disabled?: boolean;
}

export default function ExportPanelSelect({
  value,
  options,
  onSelect,
  triggerClassName = "",
  contentClassName = "",
  contentStyle,
  portalContainer,
  modal = false,
  "aria-label": ariaLabel,
  searchable = false,
  searchPlaceholder = "Search…",
  placeholder = "Select…",
  disabled = false,
}: ExportPanelSelectProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const searchRef = useRef<HTMLInputElement>(null);
  const selected = options.find((o) => o.value === value);
  const triggerLabel = selected?.label ?? (value ? value : placeholder);

  const filtered = useMemo(() => {
    if (!searchable) return options;
    const q = query.trim().toLowerCase();
    if (!q) return options;
    return options.filter((o) => o.label.toLowerCase().includes(q));
  }, [options, query, searchable]);

  useEffect(() => {
    if (!open) {
      setQuery("");
      return;
    }
    if (!searchable) return;
    const t = window.setTimeout(() => searchRef.current?.focus(), 0);
    return () => window.clearTimeout(t);
  }, [open, searchable]);

  return (
    <Popover.Root
      modal={modal}
      open={open}
      onOpenChange={(next) => {
        if (disabled) return;
        setOpen(next);
      }}
    >
      <Popover.Trigger asChild>
        <button
          type="button"
          aria-label={ariaLabel}
          disabled={disabled}
          className={`${exportPanelSelectTriggerClass} ${triggerClassName} ${
            disabled ? "opacity-50 cursor-not-allowed" : ""
          }`.trim()}
        >
          <span className="truncate">{triggerLabel}</span>
          <ChevronDown
            className={`h-3.5 w-3.5 shrink-0 text-[color:var(--muted)] transition-transform duration-200 ${open ? "rotate-180" : ""}`}
            aria-hidden
          />
        </button>
      </Popover.Trigger>
      <Popover.Portal container={portalContainer ?? undefined}>
        <Popover.Content
          side="bottom"
          align="start"
          sideOffset={6}
          collisionPadding={12}
          style={contentStyle}
          className={`${exportPanelPopoverContentClass} ${contentClassName}`.trim()}
          onOpenAutoFocus={(e) => {
            if (searchable) e.preventDefault();
          }}
        >
          <MovaPopoverMotionInner scrollable>
            {searchable ? (
              <div className="sticky top-0 z-10 border-b border-border-theme bg-[var(--card-bg)] p-1.5">
                <input
                  ref={searchRef}
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder={searchPlaceholder}
                  aria-label={searchPlaceholder}
                  className="w-full rounded-md border border-border-theme bg-[color:color-mix(in_srgb,var(--foreground)_5%,transparent)] px-2 py-1.5 text-[11px] text-[color:var(--foreground)] outline-none placeholder:text-[color:var(--muted-foreground)] focus:border-[color:var(--foreground)]"
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && filtered[0] && !filtered[0].disabled) {
                      e.preventDefault();
                      onSelect(filtered[0].value);
                      setOpen(false);
                    }
                  }}
                />
              </div>
            ) : null}
            {filtered.length === 0 ? (
              <div className="px-2 py-2 text-[11px] text-[color:var(--muted-foreground)]">
                No matches
              </div>
            ) : (
              filtered.map((opt, index) => (
                <div
                  key={opt.value}
                  role="menuitem"
                  aria-disabled={opt.disabled ? true : undefined}
                  className={`${exportPanelDropdownMenuItemClass} ${index === filtered.length - 1 ? "border-b-0" : ""} ${
                    value === opt.value
                      ? "bg-[color:color-mix(in_srgb,var(--foreground)_12%,transparent)]"
                      : ""
                  } ${opt.disabled ? "cursor-not-allowed opacity-40 pointer-events-none" : ""}`}
                  onClick={() => {
                    if (opt.disabled) return;
                    onSelect(opt.value);
                    setOpen(false);
                  }}
                >
                  {opt.label}
                </div>
              ))
            )}
          </MovaPopoverMotionInner>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
