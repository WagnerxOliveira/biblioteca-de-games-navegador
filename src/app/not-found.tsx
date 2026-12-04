import React from "react";
import Link from "next/link";

export default function NotFound(): React.ReactElement {
  return (
    <main className="mx-auto flex min-h-[70vh] max-w-lg flex-col items-center justify-center px-4 text-center">
      <p className="font-mono text-sm font-bold uppercase tracking-widest text-cyan-400">
        Erro 404
      </p>
      <h1 className="mt-2 text-3xl font-black text-white">
        Título ou Console Não Encontrado
      </h1>
      <p className="mt-2 text-sm text-slate-400">
        Verifique se o jogo está disponível no catálogo ou retorne ao Hub Principal.
      </p>
      <Link
        href="/"
        className="mt-6 rounded-full bg-cyan-400 px-6 py-2.5 text-xs font-black uppercase tracking-wider text-slate-950 transition hover:bg-cyan-300"
      >
        Voltar à Biblioteca
      </Link>
    </main>
  );
}
