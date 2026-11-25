import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { ShieldCheck } from "lucide-react";
import { PageHeader } from "@/components/AppShell";
import { supabase } from "@/integrations/supabase/client";
import { useI18n } from "@/lib/i18n";
import { formatDateTime } from "@/lib/format";

export const Route = createFileRoute("/_authenticated/activity")({
  head: () => ({ meta: [{ title: "سجل النشاطات — حمورابي" }] }),
  component: ActivityPage,
});

type ActivityRow = {
  id: string;
  actor_id: string;
  actor_name: string | null;
  action: string;
  entity_type: string;
  entity_id: string | null;
  metadata: { changed_fields?: string[] } | null;
  created_at: string;
};

function ActivityPage() {
  const { t, language } = useI18n();
  const [action, setAction] = useState("all");
  const {
    data = [],
    isLoading,
    isError,
  } = useQuery({
    queryKey: ["activity-log", action],
    queryFn: async () => {
      let query = supabase
        .from("activity_logs")
        .select("id,actor_id,actor_name,action,entity_type,entity_id,metadata,created_at")
        .order("created_at", { ascending: false })
        .limit(100);
      if (action !== "all") query = query.eq("action", action);
      const { data: rows, error } = await query;
      if (error) throw error;
      return (rows ?? []) as ActivityRow[];
    },
  });
  const actions = useMemo(() => ["all", "create", "update", "delete", "login", "logout"], []);
  const actionLabel = (value: string) =>
    value === "all"
      ? t("allActions")
      : value === "create"
        ? t("created")
        : value === "update"
          ? t("updated")
          : value === "delete"
            ? t("deleted")
            : value === "login"
              ? t("login")
              : t("logout");
  const sectionLabel = (value: string) => {
    const ar: Record<string, string> = {
      clients: "الموكلون",
      cases: "القضايا",
      documents: "المستندات",
      notes: "الملاحظات",
      fees: "الرسوم",
      hearings: "الجلسات",
      profiles: "المستخدمون",
      user_roles: "الصلاحيات",
      auth: "المصادقة",
    };
    const en: Record<string, string> = {
      clients: "Clients",
      cases: "Cases",
      documents: "Documents",
      notes: "Notes",
      fees: "Fees",
      hearings: "Hearings",
      profiles: "Users",
      user_roles: "Roles",
      auth: "Authentication",
    };
    return (language === "ar" ? ar : en)[value] ?? value;
  };

  return (
    <div>
      <PageHeader title={t("activityTitle")} subtitle={t("activitySubtitle")} />
      <div className="mb-5 flex flex-wrap gap-2" role="group" aria-label={t("allActions")}>
        {actions.map((value) => (
          <button
            key={value}
            type="button"
            onClick={() => setAction(value)}
            className={`rounded-full px-3 py-1.5 text-xs ${action === value ? "bg-primary text-primary-foreground" : "bg-secondary text-muted-foreground"}`}
          >
            {actionLabel(value)}
          </button>
        ))}
      </div>
      {isLoading ? (
        <p className="py-12 text-center text-sm text-muted-foreground">{t("loading")}</p>
      ) : isError ? (
        <p className="rounded-xl border border-destructive/30 p-5 text-sm text-destructive">
          {t("error")}
        </p>
      ) : data.length === 0 ? (
        <p className="rounded-xl border border-dashed border-border p-10 text-center text-sm text-muted-foreground">
          {t("noData")}
        </p>
      ) : (
        <div className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-card shadow-card">
          {data.map((row) => (
            <article key={row.id} className="flex flex-wrap items-start gap-3 p-4 sm:items-center">
              <span className="rounded-lg bg-primary/10 p-2 text-primary">
                <ShieldCheck className="size-4" />
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
                  <strong>{actionLabel(row.action)}</strong>
                  <span className="text-muted-foreground">· {sectionLabel(row.entity_type)}</span>
                </div>
                <div className="mt-1 text-xs text-muted-foreground">
                  {t("actor")}: {row.actor_name || row.actor_id.slice(0, 8)}
                  {row.metadata?.changed_fields?.length
                    ? ` · ${t("changed")}: ${row.metadata.changed_fields.join(", ")}`
                    : ""}
                </div>
              </div>
              <time className="shrink-0 text-xs text-muted-foreground" dir="auto">
                {formatDateTime(row.created_at)}
              </time>
            </article>
          ))}
        </div>
      )}
      <p className="mt-4 text-xs text-muted-foreground">{t("ownData")}</p>
    </div>
  );
}
