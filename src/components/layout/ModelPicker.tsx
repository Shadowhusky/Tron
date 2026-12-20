import React, { useState } from "react";
import * as Popover from "@radix-ui/react-popover";
import { Search, Settings, ChevronDown } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { useAllConfiguredModels } from "../../hooks/useModels";
import { useLayout } from "../../contexts/LayoutContext";
import { useConfig } from "../../contexts/ConfigContext";
import { useTheme } from "../../contexts/ThemeContext";
import { aiService, providerUsesBaseUrl } from "../../services/ai";
import { isTouchDevice } from "../../utils/platform";
import { themeClass } from "../../utils/theme";

export function ModelPicker({
  sessionId,
  compact,
}: {
  sessionId: string;
  compact?: boolean;
}) {
  const { sessions, updateSessionConfig, openSettingsTab } = useLayout();
  const { config: appConfig } = useConfig();
  const { resolvedTheme: theme } = useTheme();
  const [showModelMenu, setShowModelMenu] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const { data: availableModels = [] } = useAllConfiguredModels();
  const queryClient = useQueryClient();
  const activeModel =
    sessions.get(sessionId)?.aiConfig?.model || aiService.getConfig().model;
  const displayModels = React.useMemo(() => {
    let filtered = availableModels;
    const globalCfg = aiService.getConfig();
    const favs = globalCfg.favoritedModels || [];

    const grouped: Record<string, typeof availableModels> = {};

    // 1. Filter by search query
    if (searchQuery) {
      const lower = searchQuery.toLowerCase();
      filtered = filtered.filter(
        (m) =>
          m.name.toLowerCase().includes(lower) ||
          m.provider.toLowerCase().includes(lower),
      );
      // Limit to 50 models to prevent dropped frames when searching
      filtered = filtered.slice(0, 50);

      filtered.forEach((current) => {
        if (!grouped[current.provider]) grouped[current.provider] = [];
        grouped[current.provider].push(current);
      });

      return grouped;
    }

    // 2. Default View: Favorites/Active first, then top 3 per provider
    const favoriteModels = filtered.filter(
      (m) => favs.includes(m.name) || m.name === activeModel,
    );
    // Ensure uniqueness
    const uniqueFavs = favoriteModels.filter(
      (m, i, self) => i === self.findIndex((t) => t.name === m.name),
    );

    if (uniqueFavs.length > 0) {
      grouped["Favorites & Active"] = uniqueFavs;
    }

    filtered.forEach((current) => {
      // Exclude favorites from the popular lists
      if (favs.includes(current.name) || current.name === activeModel) return;

      if (!grouped[current.provider]) grouped[current.provider] = [];
      if (grouped[current.provider].length < 3) {
        grouped[current.provider].push(current);
      }
    });

    return grouped;
  }, [availableModels, searchQuery, activeModel]);

  return (
    <div className={`min-w-0 overflow-hidden ${compact ? "max-w-[26cqw]" : ""}`}>
      <Popover.Root
        open={showModelMenu}
        onOpenChange={(open) => {
          setShowModelMenu(open);
          if (open)
            void queryClient.invalidateQueries({
              queryKey: ["allConfiguredModels"],
            });
          else setSearchQuery("");
        }}
      >
        <Popover.Trigger
          type="button"
          title="Choose a model"
          data-testid="model-selector"
          className="model-picker"
        >
          <span
            className="truncate"
            title={availableModels.length ? activeModel : undefined}
          >
            {availableModels.length
              ? activeModel?.split("/").pop() || "Choose model"
              : "Set up AI"}
          </span>
          <ChevronDown size={13} />
        </Popover.Trigger>
        <Popover.Portal>
          <Popover.Content
            side="top"
            sideOffset={6}
            collisionPadding={8}
            align="end"
            onOpenAutoFocus={(e) => {
              if (isTouchDevice()) e.preventDefault();
            }}
            aria-label="Select Model"
            data-testid="model-menu"
            className="tron-pop z-[999] max-h-72 w-72 overflow-y-auto rounded-xl border pt-0 shadow-xl"
          >
            <div
              className={`sticky top-0 z-10 mb-1 rounded-t-xl border-b px-2 py-1.5 shadow-sm ${themeClass(
                theme,
                {
                  dark: "border-white/[0.08] bg-[var(--dock)]",
                  modern: "border-white/[0.08] bg-[#101828]",
                  light: "border-black/[0.06] bg-gray-50",
                },
              )}`}
            >
              <h3 className="px-1 pt-1 pb-2 text-xs font-medium">
                Select Model
              </h3>
              <div className="relative flex items-center">
                <Search className="absolute left-2 h-3 w-3 opacity-50" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search models..."
                  className={`w-full bg-transparent py-1 pr-2 pl-7 text-xs outline-none placeholder:opacity-50 ${theme === "light" ? "text-gray-900" : "text-white"}`}
                />
              </div>
            </div>
            {Object.entries(displayModels).map(([provider, models]) => (
              <div key={provider} className="mb-2">
                <div className="mb-0.5 px-3 py-1 text-[11px] font-medium tracking-wide text-gray-500 uppercase opacity-60">
                  {provider}
                </div>
                {models.map((m) => (
                  <button
                    key={`${m.provider}-${m.name}`}
                    data-testid={`model-option-${m.name}`}
                    onClick={() => {
                      const update: Partial<import("../../types").AIConfig> = {
                        provider: m.provider,
                        model: m.name,
                      };
                      const globalCfg = aiService.getConfig();
                      const providerCfg =
                        appConfig.providerConfigs?.[m.provider];
                      const selected = providerCfg ?? (m.provider===globalCfg.provider ? globalCfg : undefined);
                      update.apiKey = selected?.apiKey;
                      update.baseUrl = providerUsesBaseUrl(m.provider)
                        ? selected?.baseUrl
                        : undefined;
                      update.cliMode = selected?.cliMode;
                      updateSessionConfig(sessionId, update);
                      setShowModelMenu(false);
                      setSearchQuery("");
                    }}
                    className={`group mx-1 flex w-[calc(100%-8px)] items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-[13px] transition-colors ${themeClass(theme, { dark: "hover:bg-white/10", modern: "hover:bg-white/10", light: "hover:bg-black/[0.05]" })} ${activeModel === m.name ? "bg-blue-500/10 text-blue-400" : themeClass(theme, { dark: "text-gray-400", modern: "text-gray-400", light: "text-gray-600" })}`}
                  >
                    <span className="flex-1 truncate">{m.name}</span>
                    <div className="flex shrink-0 gap-1">
                      {m.capabilities?.map((cap) => (
                        <span
                          key={cap}
                          className={`rounded-full px-1.5 py-0.5 text-[9px] font-medium ${
                            cap === "thinking"
                              ? "bg-blue-500/20 text-blue-400"
                              : cap === "vision"
                                ? "bg-blue-500/20 text-blue-400"
                                : cap === "tools"
                                  ? "bg-green-500/20 text-green-400"
                                  : "bg-gray-500/20 text-gray-400"
                          }`}
                        >
                          {cap}
                        </span>
                      ))}
                    </div>
                  </button>
                ))}
              </div>
            ))}
            {Object.keys(displayModels).length === 0 && (
              <div className="px-3 py-4 text-center text-xs text-gray-500 italic">
                {searchQuery
                  ? "No matching models"
                  : "Connect a provider in Model Settings"}
              </div>
            )}
            {/* Settings shortcut */}
            <div
              className={`sticky bottom-0 border-t px-2 py-1.5 ${themeClass(
                theme,
                {
                  dark: "border-white/10 bg-[var(--dock)]",
                  modern: "border-white/8 bg-[#101828]",
                  light: "border-gray-200 bg-gray-50",
                },
              )}`}
            >
              <button
                onClick={() => {
                  setShowModelMenu(false);
                  setSearchQuery("");
                  openSettingsTab("ai");
                }}
                className={`flex w-full items-center justify-center gap-1.5 rounded-md px-2 py-1 text-[12px] text-gray-500 transition-colors ${themeClass(theme, { dark: "hover:bg-white/10 hover:text-gray-300", modern: "hover:bg-white/10 hover:text-gray-300", light: "hover:bg-black/[0.05] hover:text-gray-700" })}`}
              >
                <Settings className="h-3 w-3" />
                Model Settings
              </button>
            </div>
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>
    </div>
  );
}
