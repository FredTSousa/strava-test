"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { findProbableLinks, type ClubMember, type MatchReason, type MoveraUser, type ProbableLink } from "../utils/matching";
import { getSupabase } from "../utils/supabase";

const PAGE_SIZE = 1000;

const REASON_LABEL: Record<MatchReason, string> = {
  exact: "Nome igual",
  first_last: "Primeiro e último nome iguais",
  email: "Primeiro nome + apelido no email",
};

// O Supabase devolve no máximo 1000 linhas por pedido.
async function fetchAll<T>(table: string, columns: string): Promise<T[]> {
  const rows: T[] = [];
  while (true) {
    const { data, error } = await getSupabase()
      .from(table)
      .select(columns)
      .order("id")
      .range(rows.length, rows.length + PAGE_SIZE - 1);
    if (error) throw new Error(error.message);
    rows.push(...(data as T[]));
    if (data.length < PAGE_SIZE) return rows;
  }
}

export default function ProbableLinksPage() {
  const [signedIn, setSignedIn] = useState<boolean | null>(null);
  const [users, setUsers] = useState<MoveraUser[]>([]);
  const [members, setMembers] = useState<ClubMember[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [savingUserId, setSavingUserId] = useState<string | null>(null);

  useEffect(() => {
    async function load() {
      try {
        const { data } = await getSupabase().auth.getSession();
        setSignedIn(!!data.session);
        if (!data.session) return;

        const [userRows, memberRows] = await Promise.all([
          fetchAll<MoveraUser>("users_firestore", "id, display_name, email, athlete_id"),
          fetchAll<ClubMember>("club_members", "id, nome_completo, athlete_id"),
        ]);
        setUsers(userRows);
        setMembers(memberRows);
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      } finally {
        setLoading(false);
      }
    }
    load();
  }, []);

  const { certain, ambiguous } = useMemo(() => findProbableLinks(users, members), [users, members]);

  const handleLink = async ({ user, member }: ProbableLink) => {
    const confirmed = window.confirm(
      `Ligar ${member.nome_completo} (Strava ${member.athlete_id}) a ${user.display_name} (${user.email})?\n\n` +
        "As próximas atividades deste atleta deverão ser atribuídas a este user."
    );
    if (!confirmed) return;

    setSavingUserId(user.id);
    setError(null);
    try {
      const db = getSupabase();

      // A lista pode estar desatualizada: confirma que ninguém ficou com este atleta entretanto.
      const { data: owners, error: ownerError } = await db
        .from("users_firestore")
        .select("id")
        .eq("athlete_id", member.athlete_id);
      if (ownerError) throw new Error(ownerError.message);
      if (owners.length > 0) throw new Error("Este atleta já foi ligado a um user. Recarrega a página.");

      const { data: updated, error: updateError } = await db
        .from("users_firestore")
        .update({ athlete_id: member.athlete_id })
        .eq("id", user.id)
        .is("athlete_id", null)
        .select("id");
      if (updateError) throw new Error(updateError.message);
      if (updated.length === 0) throw new Error("Nada foi gravado: o user já tem um atleta ligado ou não tens permissão.");

      setUsers((prev) => prev.map((u) => (u.id === user.id ? { ...u, athlete_id: member.athlete_id } : u)));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSavingUserId(null);
    }
  };

  return (
    <div className="min-h-screen text-slate-100">
      <header className="border-b border-slate-800 bg-slate-900/80">
        <div className="mx-auto max-w-5xl px-4 py-6 sm:px-6 lg:px-8">
          <Link href="/" className="text-sm text-slate-400 hover:text-white">← Activity Feed</Link>
          <h1 className="mt-2 text-2xl font-bold tracking-tight text-white">Ligações prováveis</h1>
          <p className="mt-1 text-sm text-slate-400">
            Users do Movera ainda sem Strava que parecem ser um atleta do clube. Nada é ligado sem confirmares.
          </p>
        </div>
      </header>

      <main className="mx-auto max-w-5xl px-4 py-6 sm:px-6 lg:px-8">
        {error && <div role="alert" className="mb-6 rounded-lg border border-red-900/50 bg-red-950/40 px-4 py-3 text-red-300">{error}</div>}
        {loading && <p className="py-12 text-center text-slate-400">A carregar…</p>}

        {!loading && signedIn === false && (
          <p className="py-12 text-center text-slate-400">
            Precisas de <Link href="/" className="text-[#fc4c02] hover:underline">iniciar sessão</Link> para ver esta página.
          </p>
        )}

        {!loading && signedIn && users.length > 0 && (
          <>
            <h2 className="text-lg font-semibold text-white">Quase certas ({certain.length})</h2>
            <p className="mb-4 mt-1 text-sm text-slate-400">
              Só há um par possível. Ligar não atribui as atividades antigas: essas escolhem-se no feed.
            </p>
            {certain.length === 0 ? (
              <p className="py-6 text-slate-500">Não há ligações por confirmar.</p>
            ) : (
              <LinkList links={certain} savingUserId={savingUserId} onLink={handleLink} />
            )}

            {ambiguous.length > 0 && (
              <details className="mt-10">
                <summary className="cursor-pointer text-lg font-semibold text-white">Ambíguas ({ambiguous.length})</summary>
                <p className="mb-4 mt-1 text-sm text-slate-400">
                  O mesmo user ou atleta aparece em mais do que um par. Confirma com a pessoa e escolhe o user no feed.
                </p>
                <LinkList links={ambiguous} />
              </details>
            )}
          </>
        )}
      </main>
    </div>
  );
}

function LinkList({ links, savingUserId = null, onLink }: { links: ProbableLink[]; savingUserId?: string | null; onLink?: (link: ProbableLink) => void }) {
  return (
    <ul className="divide-y divide-slate-800 rounded-xl border border-slate-800 bg-slate-900/40">
      {links.map((link) => {
        const { user, member, reason, hasLinkedNamesake } = link;
        return (
          <li key={`${user.id}-${member.id}`} className="grid gap-3 p-4 sm:grid-cols-[1fr_1fr_auto] sm:items-center">
            <div className="min-w-0">
              <p className="text-xs text-slate-500">Strava</p>
              <a href={`https://www.strava.com/athletes/${member.athlete_id}`} target="_blank" rel="noopener noreferrer" className="break-words font-medium text-[#fc4c02] hover:underline">
                {member.nome_completo}
              </a>
              <p className="text-xs text-slate-400">{REASON_LABEL[reason]}</p>
              {hasLinkedNamesake && <p className="text-xs text-amber-400">Há outro atleta com este nome, já ligado</p>}
            </div>
            <div className="min-w-0">
              <p className="text-xs text-slate-500">Movera</p>
              <p className="break-words font-medium text-white">{user.display_name}</p>
              <p className="break-all text-xs text-slate-400">{user.email}</p>
            </div>
            {onLink && (
              <button
                type="button"
                onClick={() => onLink(link)}
                disabled={savingUserId !== null}
                aria-label={`Ligar ${member.nome_completo} a ${user.email}`}
                className="rounded-lg border border-slate-700 bg-slate-950 px-4 py-2 text-sm font-medium text-slate-200 transition hover:border-[#fc4c02] hover:text-white disabled:opacity-50"
              >
                {savingUserId === user.id ? "A ligar…" : "Ligar"}
              </button>
            )}
          </li>
        );
      })}
    </ul>
  );
}
