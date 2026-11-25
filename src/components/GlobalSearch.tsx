import { useEffect, useMemo, useState } from "react";
import { Search, FileText, Users, Briefcase, StickyNote, FileSignature } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { CONTRACTS } from "@/lib/contracts";
import { useI18n } from "@/lib/i18n";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";

type Kind = "clients" | "cases" | "documents" | "notes" | "contracts";
type Result = { id: string; kind: Kind; title: string; subtitle: string; href: string };
type SearchRow = {
  id: string;
  full_name?: string;
  phone?: string | null;
  national_id?: string | null;
  title?: string;
  case_number?: string | null;
  status?: string;
  name?: string;
  description?: string | null;
  section?: string;
  case_id?: string | null;
  client_id?: string;
  content?: string;
};
type SearchResponse = { data: SearchRow[] | null };

function literalPattern(value: string) {
  const safe = value
    .replace(/[\\%_*()[\],]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80);
  return `%${safe}%`;
}

export function GlobalSearch() {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState<Kind | "all">("all");
  const [results, setResults] = useState<Result[]>([]);
  const [loading, setLoading] = useState(false);
  const pattern = useMemo(() => literalPattern(query), [query]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setOpen((value) => !value);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    if (!open || query.trim().length < 2) {
      setResults([]);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      setLoading(true);
      try {
        const q = pattern;
        const jobs: PromiseLike<SearchResponse>[] = [];
        if (kind === "all" || kind === "clients") {
          jobs.push(
            supabase
              .from("clients")
              .select("id,full_name,phone,national_id")
              .ilike("full_name", q)
              .limit(5),
          );
          jobs.push(
            supabase
              .from("clients")
              .select("id,full_name,phone,national_id")
              .ilike("phone", q)
              .limit(3),
          );
          jobs.push(
            supabase
              .from("clients")
              .select("id,full_name,phone,national_id")
              .ilike("national_id", q)
              .limit(3),
          );
        }
        if (kind === "all" || kind === "cases") {
          jobs.push(
            supabase
              .from("cases")
              .select("id,title,case_number,status,client_id")
              .ilike("title", q)
              .limit(5),
          );
          jobs.push(
            supabase
              .from("cases")
              .select("id,title,case_number,status,client_id")
              .ilike("case_number", q)
              .limit(5),
          );
          jobs.push(
            supabase
              .from("cases")
              .select("id,title,case_number,status,client_id")
              .ilike("court", q)
              .limit(3),
          );
        }
        if (kind === "all" || kind === "documents") {
          jobs.push(
            supabase
              .from("documents")
              .select("id,name,description,client_id,case_id,section")
              .ilike("name", q)
              .limit(5),
          );
          jobs.push(
            supabase
              .from("documents")
              .select("id,name,description,client_id,case_id,section")
              .ilike("description", q)
              .limit(3),
          );
        }
        if (kind === "all" || kind === "notes")
          jobs.push(
            supabase
              .from("notes")
              .select("id,content,client_id,case_id,created_at")
              .ilike("content", q)
              .limit(5),
          );
        const responses = await Promise.all(jobs);
        if (cancelled) return;
        const found: Result[] = [];
        const seen = new Set<string>();
        const add = (item: Result) => {
          const key = `${item.kind}:${item.id}`;
          if (!seen.has(key)) {
            seen.add(key);
            found.push(item);
          }
        };
        let i = 0;
        const take = (
          kindName: Kind,
          label: (row: SearchRow) => [string, string],
          href: (row: SearchRow) => string,
        ) => {
          const count =
            kindName === "clients"
              ? 3
              : kindName === "cases"
                ? 3
                : kindName === "documents"
                  ? 2
                  : 1;
          for (let j = 0; j < count; j++) {
            const response = responses[i++];
            for (const row of response?.data ?? []) {
              const [title, subtitle] = label(row);
              if (!title) continue;
              add({ id: row.id, kind: kindName, title, subtitle, href: href(row) });
            }
          }
        };
        if (kind === "all" || kind === "clients")
          take(
            "clients",
            (r) => [r.full_name ?? "", r.phone || r.national_id || ""],
            (r) => `/clients/${r.id}`,
          );
        if (kind === "all" || kind === "cases")
          take(
            "cases",
            (r) => [r.title ?? "", [r.case_number, r.status].filter(Boolean).join(" · ")],
            (r) => `/cases/${r.id}`,
          );
        if (kind === "all" || kind === "documents")
          take(
            "documents",
            (r) => [r.name ?? "", r.description || r.section || ""],
            (r) => (r.case_id ? `/cases/${r.case_id}` : `/clients/${r.client_id}`),
          );
        if (kind === "all" || kind === "notes")
          take(
            "notes",
            (r) => [(r.content ?? "").slice(0, 90), ""],
            (r) => (r.case_id ? `/cases/${r.case_id}` : `/clients/${r.client_id}`),
          );
        if (kind === "all" || kind === "contracts") {
          const needle = query.trim().toLocaleLowerCase();
          for (const template of CONTRACTS.filter((c) =>
            `${c.title} ${c.category} ${c.body}`.toLocaleLowerCase().includes(needle),
          ).slice(0, 5)) {
            add({
              id: template.id,
              kind: "contracts",
              title: template.title,
              subtitle: template.category,
              href: "/contracts",
            });
          }
        }
        setResults(found.slice(0, 20));
      } catch {
        if (!cancelled) setResults([]);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }, 280);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [open, query, kind, pattern]);

  const label: Record<Kind | "all", string> = {
    all: t("filterAll"),
    clients: t("clientsType"),
    cases: t("casesType"),
    documents: t("documentsType"),
    notes: t("notesType"),
    contracts: t("contractsType"),
  };
  const Icon = ({ value }: { value: Kind }) =>
    value === "clients" ? (
      <Users className="size-4" />
    ) : value === "cases" ? (
      <Briefcase className="size-4" />
    ) : value === "documents" ? (
      <FileText className="size-4" />
    ) : value === "notes" ? (
      <StickyNote className="size-4" />
    ) : (
      <FileSignature className="size-4" />
    );

  return (
    <>
      <Button
        type="button"
        variant="outline"
        className="h-10 w-full justify-between gap-3 sm:w-72"
        onClick={() => setOpen(true)}
      >
        <span className="flex items-center gap-2 text-muted-foreground">
          <Search className="size-4" />
          {t("search")}
        </span>
        <kbd className="rounded border border-border px-1.5 py-0.5 text-[10px] text-muted-foreground">
          Ctrl K
        </kbd>
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="top-[8%] max-h-[84vh] translate-y-0 overflow-y-auto p-0 sm:max-w-2xl">
          <DialogHeader className="border-b border-border px-5 py-4 text-start">
            <DialogTitle>{t("search")}</DialogTitle>
          </DialogHeader>
          <div className="space-y-4 p-5">
            <div className="relative">
              <Search className="absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                autoFocus
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={t("searchPlaceholder")}
                className="h-12 ps-10"
              />
            </div>
            <div className="flex gap-2 overflow-x-auto pb-1">
              {(["all", "clients", "cases", "documents", "notes", "contracts"] as const).map(
                (value) => (
                  <button
                    key={value}
                    type="button"
                    onClick={() => setKind(value)}
                    className={`shrink-0 rounded-full px-3 py-1.5 text-xs ${kind === value ? "bg-primary text-primary-foreground" : "bg-secondary text-muted-foreground"}`}
                  >
                    {label[value]}
                  </button>
                ),
              )}
            </div>
            {query.trim().length < 2 ? (
              <p className="py-8 text-center text-sm text-muted-foreground">{t("searchMin")}</p>
            ) : loading ? (
              <p className="py-8 text-center text-sm text-muted-foreground">{t("loading")}</p>
            ) : results.length === 0 ? (
              <p className="py-8 text-center text-sm text-muted-foreground">{t("noResults")}</p>
            ) : (
              <div className="divide-y divide-border rounded-xl border border-border">
                {results.map((result) => (
                  <a
                    key={`${result.kind}:${result.id}`}
                    href={result.href}
                    onClick={() => setOpen(false)}
                    className="flex min-w-0 items-start gap-3 p-3 text-start transition hover:bg-secondary/60"
                  >
                    <span className="mt-0.5 rounded-lg bg-primary/10 p-2 text-primary">
                      <Icon value={result.kind} />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium">{result.title}</span>
                      <span className="block truncate text-xs text-muted-foreground">
                        {result.subtitle || label[result.kind]}
                      </span>
                    </span>
                    <span className="shrink-0 text-[10px] text-muted-foreground">
                      {label[result.kind]}
                    </span>
                  </a>
                ))}
              </div>
            )}
            <p className="text-[11px] text-muted-foreground">{t("searchHint")}</p>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
