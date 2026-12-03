// Liste des tickets au back-office (relecture du 03/12/2026) : la liste des
// tickets était recopiée dans l'adresse de lecture des réponses
// (`target_id=in.(…)`). Au-delà de quelques centaines de tickets, l'adresse
// devenait trop longue, la lecture était refusée, et chaque ticket s'affichait
// sans ses réponses — 0 sur 111 en recette, avec 706 tickets.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import crypto from "node:crypto";

const json = (v, status = 200) => Promise.resolve(new Response(JSON.stringify(v), { status }));
const uuid = (i) => `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`;

function jeton() {
  const ts = String(Math.floor(Date.now() / 1000)), nonce = "abcdef0123456789";
  return `Bearer ${ts}.${nonce}.${crypto.createHmac("sha256", "secret").update(`${ts}.${nonce}`).digest("hex")}`;
}

function simuler(nbTickets) {
  const tickets = Array.from({ length: nbTickets }, (_, i) => ({ id: uuid(i + 1), subject: `T${i + 1}`, status: "closed" }));
  const urls = [];
  vi.stubGlobal("fetch", vi.fn((url) => {
    const u = String(url);
    urls.push(u);
    if (u.includes("/support_tickets?")) return json(u.includes("offset=0") || !u.includes("offset=") ? tickets : []);
    if (u.includes("/bo_logs?")) {
      // Une adresse trop longue est refusée, comme par le serveur réel.
      if (u.length > 8000) return json({ message: "URI Too Long" }, 414);
      return json(u.includes("offset=") && !u.includes("offset=0") ? [] : [
        { target_id: uuid(1), details: { reponse: "Première réponse" }, created_at: "2026-12-01T10:00:00Z" },
        { target_id: uuid(nbTickets), details: { reponse: "Dernière réponse" }, created_at: "2026-12-02T10:00:00Z" },
        { target_id: uuid(999999), details: { reponse: "Ticket d'ailleurs" }, created_at: "2026-12-02T11:00:00Z" },
      ]);
    }
    return json([]);
  }));
  return urls;
}

const lister = async () => {
  const { default: handler } = await import("../../../api/bo-action.js");
  const r = { statut: 0, corps: null };
  r.status = (s) => { r.statut = s; return r; }; r.json = (c) => { r.corps = c; return r; }; r.send = () => r; r.end = () => r; r.setHeader = () => r;
  await handler({ method: "POST", headers: { authorization: jeton() }, body: { action: "list_tickets" } }, r);
  return r;
};

describe("liste des tickets : les réponses d'ALANE", () => {
  beforeEach(() => { vi.stubEnv("BO_SESSION_SECRET", "secret"); vi.stubEnv("VITE_SUPABASE_URL", "https://b.test"); vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "cle");
    for (const f of ["error", "log", "warn"]) vi.spyOn(console, f).mockImplementation(() => {}); });
  afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.restoreAllMocks(); });

  it("706 tickets : chaque réponse reste rattachée à son ticket", async () => {
    simuler(706);
    const r = await lister();
    expect(r.statut).toBe(200);
    expect(r.corps).toHaveLength(706);
    expect(r.corps.find(t => t.id === uuid(1)).reponses.map(x => x.texte)).toEqual(["Première réponse"]);
    expect(r.corps.find(t => t.id === uuid(706)).reponses.map(x => x.texte)).toEqual(["Dernière réponse"]);
  });

  it("l'adresse de lecture des réponses ne grandit pas avec le nombre de tickets", async () => {
    const urls = simuler(706);
    await lister();
    for (const u of urls.filter(x => x.includes("/bo_logs?"))) expect(u.length).toBeLessThan(500);
  });

  it("une réponse d'un ticket absent de la liste n'est rattachée à rien", async () => {
    simuler(3);
    const r = await lister();
    expect(r.corps.flatMap(t => t.reponses).map(x => x.texte)).not.toContain("Ticket d'ailleurs");
  });
});
