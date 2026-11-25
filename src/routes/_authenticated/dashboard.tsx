import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import {
  Users,
  Briefcase,
  CalendarClock,
  Wallet,
  Plus,
  FileText,
  CheckCircle2,
  CircleAlert,
  Activity,
} from "lucide-react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { supabase } from "@/integrations/supabase/client";
import { PageHeader } from "@/components/AppShell";
import { Button } from "@/components/ui/button";
import { useMe } from "@/lib/auth";
import { useI18n } from "@/lib/i18n";
import { formatDateTime, money } from "@/lib/format";

export const Route = createFileRoute("/_authenticated/dashboard")({
  head: () => ({
    meta: [{ title: "الرئيسية — حمورابي" }, { name: "description", content: "ملخص بيانات حسابك." }],
  }),
  component: Dashboard,
});

const COLORS = ["hsl(var(--primary))", "hsl(var(--muted-foreground))"];

function Dashboard() {
  const { me } = useMe();
  const { t, language } = useI18n();
  const { data } = useQuery({
    queryKey: ["dashboard", language],
    queryFn: async () => {
      const now = new Date().toISOString();
      const [
        clients,
        allCases,
        closedCases,
        upcoming,
        fees,
        recentCases,
        documents,
        completedTasks,
        openTaskCount,
        overdueTasks,
        followUpCount,
        activity,
      ] = await Promise.all([
        supabase.from("clients").select("id", { count: "exact", head: true }),
        supabase.from("cases").select("id", { count: "exact", head: true }),
        supabase.from("cases").select("id", { count: "exact", head: true }).eq("status", "مغلقة"),
        supabase
          .from("cases")
          .select("id,title,court,next_session,clients(full_name)")
          .gte("next_session", now)
          .order("next_session")
          .limit(6),
        supabase.from("fees").select("kind,amount"),
        supabase
          .from("cases")
          .select("id,title,status,next_session,created_at,clients(full_name)")
          .order("created_at", { ascending: false })
          .limit(6),
        supabase.from("documents").select("id", { count: "exact", head: true }),
        supabase
          .from("notes")
          .select("id", { count: "exact", head: true })
          .eq("is_task", true)
          .eq("done", true),
        supabase
          .from("notes")
          .select("id", { count: "exact", head: true })
          .eq("is_task", true)
          .eq("done", false),
        supabase
          .from("notes")
          .select("id", { count: "exact", head: true })
          .eq("is_task", true)
          .eq("done", false)
          .lt("due_at", now),
        supabase
          .from("cases")
          .select("id", { count: "exact", head: true })
          .neq("status", "مغلقة")
          .is("next_session", null),
        supabase
          .from("activity_logs")
          .select("id,actor_name,action,entity_type,created_at")
          .order("created_at", { ascending: false })
          .limit(5),
      ]);
      const feeRows = fees.data ?? [];
      const agreed = feeRows
        .filter((f) => f.kind === "agreement")
        .reduce((a, f) => a + Number(f.amount), 0);
      const paid = feeRows
        .filter((f) => f.kind === "payment")
        .reduce((a, f) => a + Number(f.amount), 0);
      const closed = closedCases.count ?? 0;
      const total = allCases.count ?? 0;
      const active = Math.max(total - closed, 0);
      const overdue = overdueTasks.error ? 0 : (overdueTasks.count ?? 0);
      const completed = completedTasks.error ? 0 : (completedTasks.count ?? 0);
      const openTasks = openTaskCount.error ? 0 : (openTaskCount.count ?? 0);
      return {
        clients: clients.count ?? 0,
        totalCases: total,
        closedCases: closed,
        activeCases: active,
        upcoming: upcoming.data ?? [],
        recent: recentCases.data ?? [],
        documents: documents.count ?? 0,
        openTasks,
        completed,
        overdue,
        followUp: followUpCount.error ? 0 : (followUpCount.count ?? 0),
        due: agreed - paid,
        activity: activity.error ? [] : (activity.data ?? []),
      };
    },
  });
  const caseChart = [
    { name: t("activeCases"), value: data?.activeCases ?? 0 },
    { name: t("closedCases"), value: data?.closedCases ?? 0 },
  ];
  const taskChart = [
    { name: t("completedTasks"), value: data?.completed ?? 0 },
    { name: t("overdueTasks"), value: data?.overdue ?? 0 },
  ];

  return (
    <div>
      <PageHeader
        title={`${language === "ar" ? "مرحباً،" : "Hello,"} ${me?.full_name?.split(" ")[0] ?? ""}`}
        subtitle={t("dashboardSubtitle")}
        actions={
          <Button asChild variant="gold">
            <Link to="/clients">
              <Plus /> {language === "ar" ? "موكل جديد" : "New client"}
            </Link>
          </Button>
        }
      />
      <div className="mb-4 flex items-center gap-2 rounded-xl border border-primary/20 bg-primary/5 px-4 py-2 text-xs text-muted-foreground">
        <Users className="size-4 text-primary" />
        {t("ownData")}
        {" · "}
        {t("teamUnavailable")}
      </div>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {[
          { icon: Users, label: t("totalClients"), v: data?.clients ?? 0 },
          { icon: Briefcase, label: t("totalCases"), v: data?.totalCases ?? 0 },
          { icon: Briefcase, label: t("activeCases"), v: data?.activeCases ?? 0 },
          { icon: Briefcase, label: t("closedCases"), v: data?.closedCases ?? 0 },
          { icon: FileText, label: t("totalDocuments"), v: data?.documents ?? 0 },
          { icon: CheckCircle2, label: t("completedTasks"), v: data?.completed ?? 0 },
          { icon: CircleAlert, label: t("overdueTasks"), v: data?.overdue ?? 0 },
          { icon: CalendarClock, label: t("upcomingHearings"), v: data?.upcoming.length ?? 0 },
        ].map((stat) => (
          <div
            key={stat.label}
            className="rounded-2xl border border-border bg-card p-4 shadow-card"
          >
            <div className="flex items-center justify-between">
              <span className="text-sm text-muted-foreground">{stat.label}</span>
              <stat.icon className="size-5 text-primary" />
            </div>
            <div className="mt-3 font-display text-3xl">{stat.v}</div>
          </div>
        ))}
      </div>
      <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <div className="rounded-2xl border border-border bg-card p-4 shadow-card">
          <span className="text-sm text-muted-foreground">
            {language === "ar" ? "أتعاب مستحقة" : "Fees outstanding"}
          </span>
          <div className="mt-2 font-display text-2xl">{money(data?.due ?? 0)}</div>
        </div>
        <div className="rounded-2xl border border-border bg-card p-4 shadow-card">
          <span className="text-sm text-muted-foreground">{t("followUp")}</span>
          <div className="mt-2 font-display text-2xl">{data?.followUp ?? 0}</div>
        </div>
        <div className="rounded-2xl border border-border bg-card p-4 shadow-card">
          <span className="text-sm text-muted-foreground">
            {language === "ar" ? "مهام مفتوحة" : "Open tasks"}
          </span>
          <div className="mt-2 font-display text-2xl">{data?.openTasks ?? 0}</div>
        </div>
      </div>
      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <section className="rounded-2xl border border-border bg-card p-5 shadow-card">
          <h2 className="mb-3 text-lg">{t("casesChart")}</h2>
          <div className="h-56">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie
                  data={caseChart}
                  dataKey="value"
                  nameKey="name"
                  innerRadius={48}
                  outerRadius={78}
                  paddingAngle={3}
                >
                  {caseChart.map((entry, index) => (
                    <Cell key={entry.name} fill={COLORS[index]} />
                  ))}
                </Pie>
                <Tooltip />
              </PieChart>
            </ResponsiveContainer>
          </div>
        </section>
        <section className="rounded-2xl border border-border bg-card p-5 shadow-card">
          <h2 className="mb-3 text-lg">{t("tasksChart")}</h2>
          <div className="h-56">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={taskChart} margin={{ left: 0, right: 12 }}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                <Tooltip />
                <Bar dataKey="value" fill="hsl(var(--primary))" radius={[5, 5, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </section>
      </div>
      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <section className="rounded-2xl border border-border bg-card p-5 shadow-card">
          <h2 className="mb-4 text-lg">{t("upcomingHearings")}</h2>
          {!data?.upcoming.length ? (
            <p className="text-sm text-muted-foreground">{t("noData")}</p>
          ) : (
            <ul className="space-y-2">
              {data.upcoming.map((c) => (
                <li key={c.id}>
                  <Link
                    to="/cases/$caseId"
                    params={{ caseId: c.id }}
                    className="flex items-center justify-between gap-3 rounded-xl bg-secondary/60 p-3 hover:bg-accent"
                  >
                    <div className="min-w-0">
                      <div className="truncate font-medium">{c.title}</div>
                      <div className="truncate text-xs text-muted-foreground">
                        {c.clients?.full_name} · {c.court}
                      </div>
                    </div>
                    <div className="shrink-0 text-xs text-primary">
                      {formatDateTime(c.next_session)}
                    </div>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>
        <section className="rounded-2xl border border-border bg-card p-5 shadow-card">
          <h2 className="mb-4 text-lg">{t("recentActivity")}</h2>
          {!data?.activity.length ? (
            <p className="text-sm text-muted-foreground">{t("noData")}</p>
          ) : (
            <ul className="space-y-2">
              {data.activity.map((item) => (
                <li
                  key={item.id}
                  className="flex items-center justify-between gap-2 rounded-xl bg-secondary/60 p-3 text-sm"
                >
                  <span className="flex min-w-0 items-center gap-2 truncate">
                    <Activity className="size-4 shrink-0 text-primary" />
                    {item.actor_name || (language === "ar" ? "النظام" : "System")} · {item.action} ·{" "}
                    {item.entity_type}
                  </span>
                  <time className="shrink-0 text-xs text-muted-foreground">
                    {formatDateTime(item.created_at)}
                  </time>
                </li>
              ))}
            </ul>
          )}
          <Link to="/activity" className="mt-3 inline-block text-xs text-primary hover:underline">
            {t("activityTitle")}
          </Link>
        </section>
      </div>
      <section className="mt-6 rounded-2xl border border-border bg-card p-5 shadow-card">
        <h2 className="mb-4 text-lg">{language === "ar" ? "أحدث القضايا" : "Recent cases"}</h2>
        {!data?.recent.length ? (
          <p className="text-sm text-muted-foreground">{t("noData")}</p>
        ) : (
          <ul className="grid gap-2 md:grid-cols-2">
            {data.recent.map((c) => (
              <li key={c.id}>
                <Link
                  to="/cases/$caseId"
                  params={{ caseId: c.id }}
                  className="flex items-center justify-between gap-3 rounded-xl bg-secondary/60 p-3 hover:bg-accent"
                >
                  <div className="min-w-0">
                    <div className="truncate font-medium">{c.title}</div>
                    <div className="truncate text-xs text-muted-foreground">
                      {c.clients?.full_name} · {c.status}
                    </div>
                  </div>
                  <CalendarClock className="size-4 shrink-0 text-muted-foreground" />
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
