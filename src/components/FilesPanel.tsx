import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { toast } from "sonner";
import {
  FileText,
  ImageIcon,
  Loader2,
  Music,
  Trash2,
  Upload,
  File as FileIcon,
  ExternalLink,
  History,
  RotateCcw,
  GitCompareArrows,
} from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { fileSize, formatDate } from "@/lib/format";
import { useI18n } from "@/lib/i18n";

export const BUCKET = "client-files";

type Version = {
  id: string;
  document_id: string;
  version_number: number;
  change_type: string;
  name: string;
  path: string;
  mime: string | null;
  size: number | null;
  created_at: string;
  created_by: string | null;
};
type DocumentRow = {
  id: string;
  path: string;
  name: string;
  mime: string | null;
  size: number | null;
  url?: string;
};

export async function signedUrl(path: string) {
  const { data } = await supabase.storage.from(BUCKET).createSignedUrl(path, 3600);
  return data?.signedUrl ?? "";
}

function iconFor(mime?: string | null) {
  if (mime?.startsWith("image/")) return ImageIcon;
  if (mime?.startsWith("audio/")) return Music;
  if (mime === "application/pdf") return FileText;
  return FileIcon;
}

export function FilesPanel({
  clientId,
  caseId,
  section,
  title,
  hint,
}: {
  clientId: string;
  caseId?: string;
  section: string;
  title: string;
  hint?: string;
}) {
  const qc = useQueryClient();
  const input = useRef<HTMLInputElement>(null);
  const versionInput = useRef<HTMLInputElement>(null);
  const versionTarget = useRef<DocumentRow | null>(null);
  const [busy, setBusy] = useState(false);
  const [compareDoc, setCompareDoc] = useState<string | null>(null);
  const [compareText, setCompareText] = useState<{ left: string; right: string } | null>(null);
  const [comparing, setComparing] = useState(false);
  const key = ["docs", clientId, caseId ?? null, section];
  const { t } = useI18n();

  const { data: docs = [] } = useQuery({
    queryKey: key,
    queryFn: async () => {
      let q = supabase
        .from("documents")
        .select("*")
        .eq("client_id", clientId)
        .eq("section", section)
        .order("created_at", { ascending: false });
      q = caseId ? q.eq("case_id", caseId) : q.is("case_id", null);
      const { data, error } = await q;
      if (error) throw error;
      return Promise.all(
        (data ?? []).map(async (d) => ({
          ...d,
          url:
            d.mime?.startsWith("image/") || d.mime?.startsWith("audio/")
              ? await signedUrl(d.path)
              : "",
        })),
      );
    },
  });

  const documentIds = docs.map((d) => d.id);
  const { data: versions = [] } = useQuery({
    queryKey: ["document-versions", clientId, caseId ?? null, section, documentIds.join(",")],
    enabled: documentIds.length > 0,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("document_versions")
        .select(
          "id,document_id,version_number,change_type,name,path,mime,size,created_at,created_by",
        )
        .in("document_id", documentIds)
        .order("version_number", { ascending: false });
      if (error) throw error;
      return (data ?? []) as Version[];
    },
  });

  async function upload(files: FileList | null) {
    if (!files?.length) return;
    setBusy(true);
    try {
      const { data: u } = await supabase.auth.getUser();
      if (!u.user) throw new Error("Authentication required");
      for (const file of Array.from(files)) {
        const ext = file.name.split(".").pop() ?? "bin";
        const path = `${u.user.id}/${clientId}/${crypto.randomUUID()}.${ext}`;
        const { error: uploadError } = await supabase.storage
          .from(BUCKET)
          .upload(path, file, { contentType: file.type });
        if (uploadError) throw uploadError;
        const { error } = await supabase.from("documents").insert({
          client_id: clientId,
          case_id: caseId ?? null,
          section,
          name: file.name,
          path,
          mime: file.type,
          size: file.size,
        });
        if (error) {
          // Keep the object on uncertain database failures: the insert may have committed.
          throw error;
        }
      }
      toast.success(t("uploadSuccess"));
      qc.invalidateQueries({ queryKey: key });
    } catch (e: unknown) {
      toast.error(`${t("uploadFailed")}: ${e instanceof Error ? e.message : t("error")}`);
    } finally {
      setBusy(false);
      if (input.current) input.current.value = "";
    }
  }

  async function uploadVersion(file: File | undefined) {
    const document = versionTarget.current;
    if (!file || !document) return;
    setBusy(true);
    try {
      const { data: u } = await supabase.auth.getUser();
      if (!u.user) throw new Error("Authentication required");
      const ext = file.name.split(".").pop() ?? "bin";
      const uploadedPath = `${u.user.id}/${clientId}/${crypto.randomUUID()}.${ext}`;
      const { error: uploadError } = await supabase.storage
        .from(BUCKET)
        .upload(uploadedPath, file, { contentType: file.type });
      if (uploadError) throw uploadError;
      const { error } = await supabase
        .from("documents")
        .update({ name: file.name, path: uploadedPath, mime: file.type, size: file.size })
        .eq("id", document.id);
      if (error) throw error;
      toast.success(t("saved"));
      await qc.invalidateQueries({ queryKey: key });
      await qc.invalidateQueries({ queryKey: ["document-versions"] });
    } catch (e: unknown) {
      // A failed response does not prove the update was rolled back; preserve the uploaded object.
      toast.error(e instanceof Error ? e.message : t("error"));
    } finally {
      setBusy(false);
      versionTarget.current = null;
      if (versionInput.current) versionInput.current.value = "";
    }
  }

  async function restoreVersion(version: Version) {
    if (!window.confirm(t("restoreConfirm"))) return;
    const { error } = await supabase.rpc("restore_document_version", {
      _version_id: version.id,
    });
    if (error) {
      toast.error(error.message);
      return;
    }
    toast.success(t("restoreDone"));
    await qc.invalidateQueries({ queryKey: key });
    await qc.invalidateQueries({ queryKey: ["document-versions"] });
  }

  async function compareVersions(a: Version, b: Version) {
    setComparing(true);
    setCompareText(null);
    try {
      const urls = await Promise.all([signedUrl(a.path), signedUrl(b.path)]);
      if (!urls[0] || !urls[1]) throw new Error("Signed URL unavailable");
      if (a.mime?.startsWith("text/") || a.mime === "application/json") {
        const [leftResponse, rightResponse] = await Promise.all([fetch(urls[0]), fetch(urls[1])]);
        if (!leftResponse.ok || !rightResponse.ok) throw new Error("Could not read text versions");
        const [left, right] = await Promise.all([leftResponse.text(), rightResponse.text()]);
        setCompareText({ left, right });
      } else {
        window.open(urls[0], "_blank", "noopener,noreferrer");
        window.open(urls[1], "_blank", "noopener,noreferrer");
        toast.info(t("fileDiffUnavailable"));
      }
    } catch {
      toast.error(t("fileDiffUnavailable"));
    } finally {
      setComparing(false);
    }
  }

  async function remove(d: { id: string }) {
    if (!window.confirm(t("deleteDocumentConfirm"))) return;
    const { error } = await supabase.from("documents").delete().eq("id", d.id);
    if (error) {
      toast.error(error.message);
      return;
    }
    await qc.invalidateQueries({ queryKey: key });
    await qc.invalidateQueries({ queryKey: ["document-versions"] });
  }

  return (
    <section className="rounded-2xl border border-border bg-card p-5 shadow-card">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-lg">{title}</h3>
          {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
        </div>
        <input
          ref={input}
          type="file"
          multiple
          hidden
          accept="image/*,application/pdf,audio/*,.doc,.docx,.xls,.xlsx,.txt,.json"
          onChange={(e) => upload(e.target.files)}
        />
        <input
          ref={versionInput}
          type="file"
          hidden
          onChange={(e) => uploadVersion(e.target.files?.[0])}
        />
        <Button variant="outline" onClick={() => input.current?.click()} disabled={busy}>
          {busy ? <Loader2 className="animate-spin" /> : <Upload />} {t("uploadFiles")}
        </Button>
      </div>
      <div
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          upload(e.dataTransfer.files);
        }}
        className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3"
      >
        {docs.length === 0 && (
          <div className="col-span-full rounded-xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground">
            {t("uploadFilesHint")}
          </div>
        )}
        {docs.map((d) => {
          const Icon = iconFor(d.mime);
          const history = versions.filter((v) => v.document_id === d.id);
          const previous = history.filter((v) => v.path !== d.path);
          const previousVersion = previous[0];
          const currentVersion = history[0];
          const isComparing = compareDoc === d.id;
          return (
            <article
              key={d.id}
              className="overflow-hidden rounded-xl border border-border bg-secondary/40"
            >
              {d.mime?.startsWith("image/") && d.url && (
                <img src={d.url} alt={d.name} loading="lazy" className="h-36 w-full object-cover" />
              )}
              <div className="p-3">
                <div className="flex items-start gap-2">
                  <Icon className="mt-0.5 size-4 shrink-0 text-primary" />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-medium" title={d.name}>
                      {d.name}
                    </div>
                    <div className="text-[11px] text-muted-foreground">
                      {formatDate(d.created_at)} · {fileSize(d.size)}
                    </div>
                  </div>
                </div>
                {d.mime?.startsWith("audio/") && d.url && (
                  <audio controls src={d.url} className="mt-2 w-full" />
                )}
                {history.length > 0 && (
                  <div className="mt-3 rounded-lg border border-border/70 bg-background/60 p-2">
                    <div className="mb-2 flex items-center gap-1.5 text-xs font-medium">
                      <History className="size-3.5" />
                      {t("versions")} ({history.length})
                    </div>
                    <div className="max-h-36 space-y-1 overflow-y-auto">
                      {history.map((v) => (
                        <div
                          key={v.id}
                          className="flex items-center justify-between gap-2 text-[11px]"
                        >
                          <span className="min-w-0 truncate">
                            v{v.version_number} · {formatDate(v.created_at)} · {v.change_type}
                          </span>
                          <div className="flex shrink-0 gap-1">
                            <Button
                              size="sm"
                              variant="ghost"
                              className="h-6 px-1.5"
                              onClick={async () =>
                                window.open(
                                  await signedUrl(v.path),
                                  "_blank",
                                  "noopener,noreferrer",
                                )
                              }
                              aria-label={t("open")}
                            >
                              <ExternalLink className="size-3" />
                            </Button>
                            {v.path !== d.path && (
                              <Button
                                size="sm"
                                variant="ghost"
                                className="h-6 px-1.5"
                                onClick={() => restoreVersion(v)}
                                aria-label={t("restore")}
                              >
                                <RotateCcw className="size-3" />
                              </Button>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                    {previous.length > 0 && (
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-7 text-[11px]"
                          onClick={() => setCompareDoc(isComparing ? null : d.id)}
                        >
                          <GitCompareArrows className="size-3" />
                          {t("compare")}
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-7 text-[11px]"
                          onClick={() => {
                            versionTarget.current = d;
                            versionInput.current?.click();
                          }}
                          disabled={busy}
                        >
                          <Upload className="size-3" />
                          {t("newVersion")}
                        </Button>
                      </div>
                    )}
                    {isComparing && previousVersion && currentVersion && (
                      <div className="mt-2">
                        <p className="mb-1 text-[10px] text-muted-foreground">
                          {t("previous")}: v{previousVersion.version_number} ↔ {t("current")}: v
                          {currentVersion.version_number}
                        </p>
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-7 text-[11px]"
                          disabled={comparing}
                          onClick={() => compareVersions(previousVersion, currentVersion)}
                        >
                          {comparing ? (
                            <Loader2 className="size-3 animate-spin" />
                          ) : (
                            <GitCompareArrows className="size-3" />
                          )}
                          {t("compare")}
                        </Button>
                      </div>
                    )}
                  </div>
                )}
                {compareText && isComparing && (
                  <div className="mt-2 grid gap-2 md:grid-cols-2">
                    <pre className="max-h-48 overflow-auto whitespace-pre-wrap rounded bg-background p-2 text-[10px]">
                      {compareText.left}
                    </pre>
                    <pre className="max-h-48 overflow-auto whitespace-pre-wrap rounded bg-background p-2 text-[10px]">
                      {compareText.right}
                    </pre>
                  </div>
                )}
                <div className="mt-2 flex justify-end gap-1">
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={async () =>
                      window.open(await signedUrl(d.path), "_blank", "noopener,noreferrer")
                    }
                  >
                    <ExternalLink /> {t("open")}
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="text-destructive"
                    onClick={() => remove(d)}
                  >
                    <Trash2 />
                  </Button>
                </div>
              </div>
            </article>
          );
        })}
      </div>
    </section>
  );
}
