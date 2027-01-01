export type MoveraUser = {
  id: string;
  display_name: string | null;
  email: string | null;
  athlete_id: number | null;
};

export type ClubMember = {
  id: number;
  nome_completo: string | null;
  athlete_id: number | null;
};

export type MatchReason = "exact" | "first_last" | "email";

export type ProbableLink = {
  user: MoveraUser;
  member: ClubMember;
  reason: MatchReason;
  // Outro atleta do clube com o mesmo nome já está ligado a outro user.
  hasLinkedNamesake: boolean;
};

export type ProbableLinks = {
  certain: ProbableLink[];
  ambiguous: ProbableLink[];
};

const STRENGTH: Record<MatchReason, number> = { exact: 3, first_last: 2, email: 1 };
const PARTICLES = new Set(["da", "de", "do", "das", "dos", "e"]);

// "José  Exemplo 🚵" -> ["jose", "exemplo"]
function nameTokens(text: string | null): string[] {
  return (text ?? "")
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .split(" ")
    .filter((token) => token && !PARTICLES.has(token));
}

function matchReason(user: MoveraUser, member: ClubMember): MatchReason | null {
  // Há users cujo "nome" é o próprio email: não é um nome, não serve para comparar.
  if (user.display_name?.includes("@")) return null;

  const userName = nameTokens(user.display_name);
  const memberName = nameTokens(member.nome_completo);
  if (userName.length === 0 || memberName.length < 2) return null;
  if (userName[0] !== memberName[0]) return null;

  if (userName.join(" ") === memberName.join(" ")) return "exact";

  const surname = memberName[memberName.length - 1];
  // Um apelido de uma só letra é um nome truncado pelo Strava ("José E."), não prova nada.
  if (surname.length < 2) return null;
  if (userName.length > 1 && userName[userName.length - 1] === surname) return "first_last";

  // Nome incompleto no Movera ("José"), mas o email traz o apelido ("joseexemplo@").
  // O que existe do nome não pode contradizer o Strava.
  if (!userName.every((token) => memberName.includes(token))) return null;
  const emailName = nameTokens((user.email ?? "").split("@")[0]).join("");
  const minLength = emailName.includes(memberName[0]) ? 3 : 4;
  return surname.length >= minLength && emailName.includes(surname) ? "email" : null;
}

export function findProbableLinks(users: MoveraUser[], members: ClubMember[]): ProbableLinks {
  const linkedIds = new Set(users.filter((u) => u.athlete_id !== null).map((u) => Number(u.athlete_id)));
  const identified = members.filter((m) => m.athlete_id !== null);
  const freeMembers = identified.filter((m) => !linkedIds.has(Number(m.athlete_id)));
  const linkedNames = new Set(
    identified.filter((m) => linkedIds.has(Number(m.athlete_id))).map((m) => nameTokens(m.nome_completo).join(" "))
  );

  const candidates: ProbableLink[] = [];
  for (const user of users) {
    if (user.athlete_id !== null) continue;
    for (const member of freeMembers) {
      const reason = matchReason(user, member);
      if (!reason) continue;
      const hasLinkedNamesake = linkedNames.has(nameTokens(member.nome_completo).join(" "));
      candidates.push({ user, member, reason, hasLinkedNamesake });
    }
  }

  // Só conta a correspondência mais forte de cada lado: um nome exato ganha a um parcial.
  const bestByUser = new Map<string, number>();
  const bestByMember = new Map<number, number>();
  for (const { user, member, reason } of candidates) {
    bestByUser.set(user.id, Math.max(bestByUser.get(user.id) ?? 0, STRENGTH[reason]));
    bestByMember.set(member.id, Math.max(bestByMember.get(member.id) ?? 0, STRENGTH[reason]));
  }
  const best = candidates.filter(
    ({ user, member, reason }) =>
      STRENGTH[reason] === bestByUser.get(user.id) && STRENGTH[reason] === bestByMember.get(member.id)
  );

  const isUnique = (link: ProbableLink) =>
    best.every((other) => other === link || (other.user.id !== link.user.id && other.member.id !== link.member.id));

  const sorted = best.sort(
    (a, b) =>
      STRENGTH[b.reason] - STRENGTH[a.reason] ||
      (a.user.display_name ?? "").localeCompare(b.user.display_name ?? "", "pt")
  );
  return { certain: sorted.filter(isUnique), ambiguous: sorted.filter((link) => !isUnique(link)) };
}
