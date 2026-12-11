"use client";

import * as React from "react";
import { toast } from "sonner";
import {
  CircleX,
  Copy,
  Download,
  FileCode2,
  Lightbulb,
  TriangleAlert,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ViewHeader } from "@/components/pidiam/view-header";
import { SeverityBadge } from "@/components/pidiam/severity-badge";
import { StatusPill } from "@/components/pidiam/status-pill";
import { Skeleton } from "@/components/pidiam/skeleton";
import { EmptyState, type PidiamViewProps } from "@/components/pidiam/view-props";
import { formatNumber } from "@/lib/utils";
import {
  downloadDexpi,
  useDexpi,
  useGraph,
  usePid,
  useValidation,
} from "@/hooks/use-pidiam";

const XML_CAP = 60_000;

interface Token {
  text: string;
  cls: string;
}

function tokenizeXml(xml: string): Token[] {
  const tokens: Token[] = [];
  const re =
    /(<!--[\s\S]*?-->)|(<\/?[A-Za-z_][\w:.-]*)|(\/?>)|([A-Za-z_][\w:.-]*)(?==)|("[^"]*")|([=])/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml)) !== null) {
    if (m.index > last) {
      tokens.push({ text: xml.slice(last, m.index), cls: "text-slate-300" });
    }
    if (m[1] !== undefined) tokens.push({ text: m[1], cls: "text-slate-500 italic" });
    else if (m[2] !== undefined) tokens.push({ text: m[2], cls: "text-amber-400" });
    else if (m[3] !== undefined) tokens.push({ text: m[3], cls: "text-amber-400" });
    else if (m[4] !== undefined) tokens.push({ text: m[4], cls: "text-slate-200" });
    else if (m[5] !== undefined) tokens.push({ text: m[5], cls: "text-emerald-400" });
    else if (m[6] !== undefined) tokens.push({ text: m[6], cls: "text-slate-500" });
    last = re.lastIndex;
  }
  if (last < xml.length) {
    tokens.push({ text: xml.slice(last), cls: "text-slate-300" });
  }
  return tokens;
}

export function ModelView({ pidId }: PidiamViewProps) {
  const dexpiQ = useDexpi(pidId);
  const validationQ = useValidation(pidId);
  const pidQ = usePid(pidId);
  const graphQ = useGraph(pidId, "full");

  const [copying, setCopying] = React.useState(false);
  const [downloading, setDownloading] = React.useState(false);

  const xml = dexpiQ.data ?? "";
  const truncated = xml.length > XML_CAP;
  const tokens = React.useMemo(
    () => tokenizeXml(truncated ? xml.slice(0, XML_CAP) : xml),
    [xml, truncated],
  );
  const report = validationQ.data;
  const pid = pidQ.data;
  const graph = graphQ.data;

  if (!pidId) {
    return (
      <div className="space-y-6">
        <ViewHeader
          title="DEXPI model"
          description="Inspect, validate and export the DEXPI 2.0.1 representation."
        />
        <EmptyState
          title="No active drawing"
          hint="Select a drawing in the header first."
        />
      </div>
    );
  }

  async function handleCopy(): Promise<void> {
    if (!xml) return;
    setCopying(true);
    try {
      await navigator.clipboard.writeText(xml);
      toast.success("DEXPI XML copied to clipboard");
    } catch {
      toast.error("Clipboard unavailable in this context");
    } finally {
      setCopying(false);
    }
  }

  async function handleDownload(): Promise<void> {
    if (!pidId) return;
    setDownloading(true);
    try {
      await downloadDexpi(pidId, pid?.drawingNumber ?? pidId);
    } finally {
      setDownloading(false);
    }
  }

  const violations = report?.violations ?? [];
  const errors = violations.filter((v) => v.severity === "error").length;

  return (
    <div className="space-y-4">
      <ViewHeader
        title="DEXPI model"
        description="DEXPI 2.0.1 XML representation, ISA-5.1 symbol mapping validation and model metadata."
        actions={
          <>
            <Button
              variant="outline"
              size="sm"
              onClick={handleCopy}
              disabled={!xml || copying}
            >
              <Copy /> Copy XML
            </Button>
            <Button
              size="sm"
              onClick={handleDownload}
              disabled={!xml || downloading}
            >
              <Download /> Download XML
            </Button>
          </>
        }
      />

      <Tabs defaultValue="xml">
        <TabsList>
          <TabsTrigger value="xml">
            <FileCode2 /> DEXPI XML
          </TabsTrigger>
          <TabsTrigger value="validation">
            Validation
            {report ? (
              <Badge
                variant={report.valid ? "emerald" : errors > 0 ? "rose" : "amber"}
                className="ml-1"
              >
                {report.valid ? "VALID" : `${violations.length} issues`}
              </Badge>
            ) : null}
          </TabsTrigger>
          <TabsTrigger value="meta">Meta</TabsTrigger>
        </TabsList>

        <TabsContent value="xml">
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm">dexpi.xml</CardTitle>
              <CardDescription>
                {xml
                  ? `${xml.length.toLocaleString()} chars${truncated ? " — preview truncated, use Download for the full file" : ""}`
                  : "No model generated yet"}
              </CardDescription>
            </CardHeader>
            <CardContent className="p-0 pb-2">
              {dexpiQ.isLoading ? (
                <Skeleton className="m-4 h-96 w-[calc(100%-2rem)]" />
              ) : dexpiQ.isError ? (
                <div className="p-4">
                  <EmptyState
                    title="DEXPI model unavailable"
                    hint={`${(dexpiQ.error as Error).message} — approve the drawing review to generate DEXPI.`}
                  />
                </div>
              ) : !xml ? (
                <div className="p-4">
                  <EmptyState
                    title="No DEXPI XML yet"
                    hint="The model is generated after detection review is complete."
                  />
                </div>
              ) : (
                <pre
                  aria-label="DEXPI XML source"
                  className="m-4 max-h-[480px] overflow-auto rounded-md border bg-background/60 p-4 font-mono text-xs leading-relaxed"
                >
                  <code>
                    {tokens.map((t, i) => (
                      <span key={i} className={t.cls}>
                        {t.text}
                      </span>
                    ))}
                  </code>
                </pre>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="validation">
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="flex items-center gap-2 text-sm">
                Validation report
                {report ? (
                  <Badge variant={report.valid ? "emerald" : errors > 0 ? "rose" : "amber"}>
                    {report.valid ? "VALID" : `${violations.length} issues`}
                  </Badge>
                ) : null}
              </CardTitle>
              <CardDescription>
                {report
                  ? `${report.checked_rules.length} rules checked`
                  : "Run validation from the model pipeline"}
              </CardDescription>
            </CardHeader>
            <CardContent className="p-4 pt-0">
              {validationQ.isLoading ? (
                <div className="space-y-2">
                  {Array.from({ length: 3 }).map((_, i) => (
                    <Skeleton key={i} className="h-14 w-full" />
                  ))}
                </div>
              ) : validationQ.isError ? (
                <EmptyState
                  title="Validation unavailable"
                  hint={`${(validationQ.error as Error).message}`}
                />
              ) : violations.length === 0 ? (
                <div className="flex flex-col items-center gap-2 py-10 text-center">
                  {report?.valid ? (
                    <Badge variant="emerald" className="text-sm">
                      <CircleX className="hidden" /> VALID — no violations
                    </Badge>
                  ) : (
                    <p className="text-sm text-muted-foreground">
                      No violations reported
                    </p>
                  )}
                </div>
              ) : (
                <ul className="max-h-[480px] space-y-2 overflow-y-auto">
                  {violations.map((v, i) => (
                    <li
                      key={`${v.rule}-${i}`}
                      className="rounded-md border border-border/60 bg-background/40 p-3"
                    >
                      <div className="flex items-start gap-2">
                        <SeverityBadge severity={v.severity} />
                        <div className="min-w-0 flex-1">
                          <p className="text-xs font-medium">
                            <span className="font-mono text-muted-foreground">
                              {v.rule}
                            </span>
                            {v.component_tag ? (
                              <span className="ml-2 font-mono text-amber-400">
                                {v.component_tag}
                              </span>
                            ) : null}
                          </p>
                          <p className="mt-0.5 text-xs text-foreground/90">
                            {v.message}
                          </p>
                          {v.suggestion ? (
                            <p className="mt-1 flex items-start gap-1 text-[11px] text-muted-foreground">
                              <Lightbulb
                                className="mt-0.5 h-3 w-3 shrink-0 text-amber-400"
                                aria-hidden
                              />
                              {v.suggestion}
                            </p>
                          ) : null}
                        </div>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
              {report && !report.valid && violations.length === 0 ? (
                <p className="mt-2 flex items-center gap-1.5 text-xs text-amber-400">
                  <TriangleAlert className="h-3.5 w-3.5" aria-hidden />
                  Report marked invalid but listed no violations.
                </p>
              ) : null}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="meta">
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm">Drawing</CardTitle>
              </CardHeader>
              <CardContent className="space-y-2 p-4 pt-0 text-sm">
                {pidQ.isLoading ? (
                  <Skeleton className="h-24 w-full" />
                ) : pid ? (
                  <dl className="grid grid-cols-2 gap-x-4 gap-y-2">
                    <MetaItem label="Drawing" value={pid.drawingNumber} mono />
                    <MetaItem label="Revision" value={pid.revision} mono />
                    <MetaItem
                      label="Status"
                      value={<StatusPill status={pid.status} />}
                    />
                    <MetaItem
                      label="Quality"
                      value={formatNumber(pid.qualityScore, 0)}
                    />
                    <MetaItem
                      label="Components"
                      value={String(pid.componentCount)}
                    />
                    <MetaItem
                      label="Connections"
                      value={String(pid.connectionCount)}
                    />
                    <MetaItem
                      label="DEXPI"
                      value={pid.hasDexpi ? "generated" : "—"}
                    />
                    <MetaItem
                      label="Flow solved"
                      value={pid.hasFlow ? "yes" : "no"}
                    />
                  </dl>
                ) : (
                  <p className="text-xs text-muted-foreground">
                    Metadata unavailable
                  </p>
                )}
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm">Graph topology</CardTitle>
              </CardHeader>
              <CardContent className="p-4 pt-0">
                {graphQ.isLoading ? (
                  <Skeleton className="h-24 w-full" />
                ) : graph ? (
                  <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
                    <MetaItem label="Nodes" value={String(graph.stats.node_count)} />
                    <MetaItem label="Edges" value={String(graph.stats.edge_count)} />
                    <MetaItem
                      label="Connected sets"
                      value={String(graph.stats.connected_components)}
                    />
                    <MetaItem label="Loops" value={String(graph.stats.loops)} />
                    <MetaItem
                      label="Avg degree"
                      value={formatNumber(graph.stats.avg_degree, 2)}
                    />
                    <MetaItem label="Level" value={graph.level} mono />
                  </dl>
                ) : (
                  <p className="text-xs text-muted-foreground">
                    Graph unavailable
                  </p>
                )}
              </CardContent>
            </Card>
          </div>
        </TabsContent>
      </Tabs>
    </div>
  );
}

function MetaItem({
  label,
  value,
  mono,
}: {
  label: string;
  value: React.ReactNode;
  mono?: boolean;
}) {
  return (
    <>
      <dt className="text-xs uppercase tracking-wider text-muted-foreground">
        {label}
      </dt>
      <dd className={mono ? "font-mono text-sm" : "text-sm"}>{value}</dd>
    </>
  );
}
