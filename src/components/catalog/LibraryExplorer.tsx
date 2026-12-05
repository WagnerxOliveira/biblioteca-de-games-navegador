"use client";

import React, { useEffect, useMemo, useState } from "react";
import {
  Disc3,
  Filter,
  Guitar,
  Heart,
  Search,
  ShieldCheck,
  X,
} from "lucide-react";
import type { ConsoleId, LibraryCatalog, PlayHistoryItem } from "@/types/library";
import { GameSearchIndex } from "@/lib/algorithms/search-index";
import {
  getFavoriteGameIds,
  listContinuePlaying,
  toggleFavoriteGame,
} from "@/lib/saves/indexeddb-store";
import { ConsoleHub } from "./ConsoleHub";
import { ContinuePlayingRow } from "./ContinuePlayingRow";
import { GameCard } from "./GameCard";

interface LibraryExplorerProps {
  catalog: LibraryCatalog;
  initialConsole?: ConsoleId | "all";
}

export function LibraryExplorer({
  catalog,
  initialConsole = "all",
}: LibraryExplorerProps): React.ReactElement {
  const [query, setQuery] = useState("");
  const [selectedConsole, setSelectedConsole] = useState<ConsoleId | "all">(
    initialConsole
  );
  const [selectedGenre, setSelectedGenre] = useState<string>("all");
  const [selectedRegion, setSelectedRegion] = useState<string>("all");
  const [onlyFavorites, setOnlyFavorites] = useState(false);
  const [onlyMultiDisc, setOnlyMultiDisc] = useState(false);
  const [onlyGuitarHero, setOnlyGuitarHero] = useState(false);
  const [showQuarantined, setShowQuarantined] = useState(false);

  const [favoriteIds, setFavoriteIds] = useState<Set<string>>(new Set());
  const [historyItems, setHistoryItems] = useState<PlayHistoryItem[]>([]);
  const [searchLatencyMs, setSearchLatencyMs] = useState<number>(0.2);

  useEffect(() => {
    void getFavoriteGameIds().then(setFavoriteIds);
    void listContinuePlaying(8).then(setHistoryItems);
  }, []);

  const searchIndex = useMemo(
    () => new GameSearchIndex(catalog.games),
    [catalog.games]
  );

  const availableGenres = useMemo(() => {
    const set = new Set<string>();
    for (const g of catalog.games) {
      if (g.playable) set.add(g.genre);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [catalog.games]);

  const filteredGames = useMemo(() => {
    const raw = searchIndex.search({
      query,
      consoleId: selectedConsole,
      genre: selectedGenre,
      region: selectedRegion,
      onlyFavorites,
      onlyMultiDisc,
      onlyGuitarHero,
      includeQuarantined: showQuarantined,
      favoriteIds,
    });
    if (query.trim().length > 0 || process.env.NEXT_PUBLIC_R2_PUBLIC_URL) {
      return raw;
    }
    // Surface cloud-published Instant-Play titles first when browsing without a text query
    return [...raw].sort((a, b) => {
      const aCloud = a.cloudMedia ? 1 : 0;
      const bCloud = b.cloudMedia ? 1 : 0;
      if (aCloud !== bCloud) return bCloud - aCloud;
      return a.title.localeCompare(b.title);
    });
  }, [
    searchIndex,
    query,
    selectedConsole,
    selectedGenre,
    selectedRegion,
    onlyFavorites,
    onlyMultiDisc,
    onlyGuitarHero,
    showQuarantined,
    favoriteIds,
  ]);

  const handleQueryChange = (nextQuery: string) => {
    const t0 = performance.now();
    searchIndex.search({ query: nextQuery, consoleId: selectedConsole });
    setSearchLatencyMs(Number((performance.now() - t0).toFixed(2)));
    setQuery(nextQuery);
  };

  const handleToggleFavorite = async (gameId: string) => {
    const nowFav = await toggleFavoriteGame(gameId);
    setFavoriteIds((prev) => {
      const next = new Set(prev);
      if (nowFav) next.add(gameId);
      else next.delete(gameId);
      return next;
    });
  };

  const resetFilters = () => {
    setQuery("");
    setSelectedConsole(initialConsole);
    setSelectedGenre("all");
    setSelectedRegion("all");
    setOnlyFavorites(false);
    setOnlyMultiDisc(false);
    setOnlyGuitarHero(false);
    setShowQuarantined(false);
  };

  return (
    <div className="space-y-10">
      {initialConsole === "all" && (
        <ConsoleHub
          catalog={catalog}
          selectedConsole={selectedConsole}
          onSelectConsole={setSelectedConsole}
        />
      )}

      <ContinuePlayingRow items={historyItems} />

      {/* Instant Fuzzy Search & Facet Bar */}
      <section aria-label="Busca e Filtros da Biblioteca" className="space-y-4">
        <div className="flex flex-col gap-3 rounded-2xl border border-white/10 bg-slate-900/75 p-4 backdrop-blur-md lg:flex-row lg:items-center">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="search"
              value={query}
              onChange={(e) => handleQueryChange(e.target.value)}
              placeholder="Buscar instantaneamente por jogo, franquia, serial (SLUS-00067) ou estúdio..."
              className="w-full rounded-xl border border-white/10 bg-slate-950/90 py-2.5 pl-10 pr-24 text-sm text-white placeholder-slate-500 outline-none transition focus:border-cyan-400/60 focus:ring-2 focus:ring-cyan-400/20"
            />
            <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 font-mono text-[10px] text-emerald-400">
              {searchLatencyMs}ms
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-slate-950/80 px-3 py-2 text-xs text-slate-300">
              <Filter className="h-3.5 w-3.5 text-cyan-400" />
              <select
                aria-label="Filtrar por gênero"
                value={selectedGenre}
                onChange={(e) => setSelectedGenre(e.target.value)}
                className="bg-transparent font-medium text-white outline-none"
              >
                <option value="all" className="bg-slate-900">
                  Todos os Gêneros
                </option>
                {availableGenres.map((g) => (
                  <option key={g} value={g} className="bg-slate-900">
                    {g}
                  </option>
                ))}
              </select>
            </div>

            <div className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-slate-950/80 px-3 py-2 text-xs text-slate-300">
              <select
                aria-label="Filtrar por região"
                value={selectedRegion}
                onChange={(e) => setSelectedRegion(e.target.value)}
                className="bg-transparent font-medium text-white outline-none"
              >
                <option value="all" className="bg-slate-900">
                  Todas Regiões
                </option>
                <option value="USA" className="bg-slate-900">
                  NTSC-U (USA)
                </option>
                <option value="Europe" className="bg-slate-900">
                  PAL (Europe)
                </option>
                <option value="Japan" className="bg-slate-900">
                  NTSC-J (Japan)
                </option>
                <option value="World" className="bg-slate-900">
                  World
                </option>
              </select>
            </div>

            <button
              type="button"
              onClick={() => setOnlyFavorites((v) => !v)}
              className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-bold transition ${
                onlyFavorites
                  ? "border-rose-500/60 bg-rose-500/20 text-rose-200"
                  : "border-white/10 bg-slate-950/80 text-slate-300 hover:border-white/25"
              }`}
            >
              <Heart className="h-3.5 w-3.5" />
              <span>Favoritos</span>
            </button>

            <button
              type="button"
              onClick={() => setOnlyGuitarHero((v) => !v)}
              className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-bold transition ${
                onlyGuitarHero
                  ? "border-amber-400/60 bg-amber-400/20 text-amber-200"
                  : "border-white/10 bg-slate-950/80 text-slate-300 hover:border-white/25"
              }`}
            >
              <Guitar className="h-3.5 w-3.5" />
              <span>Guitar Hero (9)</span>
            </button>

            <button
              type="button"
              onClick={() => setOnlyMultiDisc((v) => !v)}
              className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-bold transition ${
                onlyMultiDisc
                  ? "border-cyan-400/60 bg-cyan-400/20 text-cyan-200"
                  : "border-white/10 bg-slate-950/80 text-slate-300 hover:border-white/25"
              }`}
            >
              <Disc3 className="h-3.5 w-3.5" />
              <span>Multi-Disco</span>
            </button>

            <button
              type="button"
              onClick={() => setShowQuarantined((v) => !v)}
              title="Exibir itens retidos pela auditoria binária (.exe / .ips sem ROM base)"
              className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-bold transition ${
                showQuarantined
                  ? "border-purple-400/60 bg-purple-500/20 text-purple-200"
                  : "border-white/10 bg-slate-950/80 text-slate-400 hover:border-white/25"
              }`}
            >
              <ShieldCheck className="h-3.5 w-3.5" />
              <span>Auditoria ({catalog.anomalies.length})</span>
            </button>
          </div>
        </div>

        <div className="flex items-center justify-between text-xs text-slate-400">
          <p>
            Exibindo <strong className="text-white">{filteredGames.length}</strong> de{" "}
            <strong className="text-white">{catalog.totalPlayableGames}</strong> títulos
            jogáveis ({catalog.totalPhysicalFilesScanned} arquivos físicos auditados)
          </p>
          {(query ||
            selectedGenre !== "all" ||
            selectedRegion !== "all" ||
            onlyFavorites ||
            onlyMultiDisc ||
            onlyGuitarHero ||
            showQuarantined) && (
            <button
              type="button"
              onClick={resetFilters}
              className="inline-flex items-center gap-1 font-semibold text-cyan-400 hover:text-cyan-300"
            >
              <X className="h-3.5 w-3.5" />
              Limpar filtros
            </button>
          )}
        </div>

        {/* Responsive Box-Art Grid */}
        {filteredGames.length === 0 ? (
          <div className="rounded-2xl border border-white/10 bg-slate-900/50 p-12 text-center">
            <p className="text-base font-bold text-white">
              Nenhum jogo corresponde aos filtros selecionados.
            </p>
            <button
              type="button"
              onClick={resetFilters}
              className="mt-4 rounded-full bg-cyan-400 px-5 py-2 text-xs font-black uppercase text-slate-950"
            >
              Restaurar Biblioteca Completa
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
            {filteredGames.map((game) => (
              <GameCard
                key={game.id}
                entry={game}
                isFavorite={favoriteIds.has(game.id)}
                onToggleFavorite={handleToggleFavorite}
              />
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
