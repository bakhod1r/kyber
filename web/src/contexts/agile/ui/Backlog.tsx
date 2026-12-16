import { priorityLabel, sprintStateLabel, typeLabel } from "../../../shared/i18n/labels";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type DragEvent, type FormEvent, useState } from "react";
import { agileUseCases, type Sprint } from "../application";
import { issueUseCases, type Issue } from "../../issue/application";
import { QuickAdd } from "./QuickAdd";
import { useT } from "../../../shared/i18n/i18n";

const DRAG_TYPE = "application/x-kyber-issue";

type Section = { id: string | null; title: string; sprint?: Sprint };
type Target = { section: string | null; beforeKey?: string };

export function Backlog({ projectKey, onOpen }: { projectKey: string; onOpen?: (issueKey: string) => void }) {
  const t = useT();
  const qc = useQueryClient();
  const sprints = useQuery({ queryKey: ["sprints", projectKey], queryFn: () => agileUseCases.sprints(projectKey) });
  const issues = useQuery({ queryKey: ["issues", projectKey, "all"], queryFn: () => issueUseCases.issues(projectKey) });
  const workflow = useQuery({ queryKey: ["workflow", projectKey], queryFn: () => issueUseCases.workflow(projectKey) });
  const statusName = (id: string) => workflow.data?.statuses.find((st) => st.id === id)?.name ?? id.replace("_", " ");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const [carryTo, setCarryTo] = useState("");

  const refresh = () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: ["issues", projectKey] }),
      qc.invalidateQueries({ queryKey: ["sprints", projectKey] }),
    ]);

  // A drop may need two calls: change sprint (if the section differs), then rank before the target row.
  const move = useMutation({
    mutationFn: async ({ issue, to }: { issue: Issue; to: Target }) => {
      if ((issue.sprint_id ?? null) !== to.section) {
        await issueUseCases.editIssue(issue.key, { version: issue.version, sprint_id: to.section });
      }
      if (to.beforeKey && to.beforeKey !== issue.key) {
        await issueUseCases.rankIssue(issue.key, { before: to.beforeKey });
      }
    },
    onMutate: () => setError(null),
    onError: (err) => setError(err.message),
    onSettled: refresh,
  });

  const start = useMutation({
    mutationFn: ({ id, endDate }: { id: string; endDate: string }) =>
      agileUseCases.startSprint(id, endDate ? `${endDate}T23:59:59.000Z` : undefined),
    onMutate: () => setError(null),
    onError: (err) => setError(err.message),
    onSettled: refresh,
  });
  const complete = useMutation({
    mutationFn: ({ id, moveTo }: { id: string; moveTo: string }) => agileUseCases.completeSprint(id, moveTo),
    onMutate: () => {
      setError(null);
      setNotice(null);
    },
    onSuccess: (c, { moveTo }) =>
      setNotice(
        t("{sprint} completed: {done} done, {returned} carried over to {to}.", {
          sprint: c.sprint.name,
          done: c.completed,
          returned: c.returned,
          to: sprints.data?.find((s) => s.id === moveTo)?.name ?? t("the backlog"),
        }),
      ),
    onError: (err) => setError(err.message),
    onSettled: refresh,
  });

  function drop(e: DragEvent, to: Target) {
    e.preventDefault();
    e.stopPropagation(); // a row drop must not also count as a drop on its section
    setOver(null);
    const key = e.dataTransfer.getData(DRAG_TYPE);
    const issue = issues.data?.find((i) => i.key === key);
    if (issue) move.mutate({ issue, to });
  }

  if (sprints.isPending || issues.isPending) return <p className="muted">{t("Loading backlog…")}</p>;
  if (issues.isError) return <p role="alert" className="error">{issues.error.message}</p>;

  const open = (sprints.data ?? []).filter((s) => s.state !== "closed");
  const hasActive = open.some((s) => s.state === "active");
  const sections: Section[] = [
    ...open.map((s) => ({ id: s.id, title: s.name, sprint: s })),
    { id: null, title: t("Backlog") },
  ];

  return (
    <div className="backlog">
      {error && <p role="alert" className="error">{error}</p>}
      {notice && <p role="status" className="notice">{notice}</p>}
      {sections.map((sec) => {
        const rows = issues.data.filter((i) => (i.sprint_id ?? null) === sec.id);
        const zone = sec.id ?? "backlog";
        return (
          <section
            key={zone}
            aria-label={sec.title}
            className={`backlog-section${over === zone ? " over" : ""}`}
            onDragOver={(e) => {
              e.preventDefault();
              setOver(zone);
            }}
            onDragLeave={() => setOver(null)}
            onDrop={(e) => drop(e, { section: sec.id })}
          >
            <header className="backlog-head">
              <div>
                <h2>
                  {sec.title} {sec.sprint && <span className={`state state-${sec.sprint.state}`}>{sprintStateLabel(t, sec.sprint.state)}</span>}
                  <span className="count">{t(rows.length === 1 ? "{n} issue" : "{n} issues", { n: rows.length })}</span>
                  {rows.some((i) => i.estimate !== null) && (
                    <span className="count">{fmt(rows.reduce((sum, i) => sum + (i.estimate ?? 0), 0))} {t("pts")}</span>
                  )}
                </h2>
                {sec.sprint?.goal && <p className="muted goal">{sec.sprint.goal}</p>}
              </div>
              {sec.sprint?.state === "planned" && (
                <StartSprint
                  disabled={hasActive || start.isPending}
                  onStart={(endDate) => start.mutate({ id: sec.sprint!.id, endDate })}
                />
              )}
              {sec.sprint?.state === "active" && (
                <span className="row">
                  <label>
                    {t("Unfinished issues to")}
                    <select value={carryTo} onChange={(e) => setCarryTo(e.target.value)}>
                      <option value="">{t("Backlog")}</option>
                      {sprints.data
                        ?.filter((s) => s.state === "planned")
                        .map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.name}
                          </option>
                        ))}
                    </select>
                  </label>
                  <button type="button" disabled={complete.isPending} onClick={() => complete.mutate({ id: sec.sprint!.id, moveTo: carryTo })}>
                    {t("Complete sprint")}
                  </button>
                </span>
              )}
            </header>
            <ul className="backlog-rows">
              {rows.length === 0 && <li className="empty muted">{t("Drag issues here")}</li>}
              {rows.map((i) => (
                <li
                  key={i.id}
                  draggable
                  className="backlog-row"
                  onDragStart={(e) => {
                    e.dataTransfer.setData(DRAG_TYPE, i.key);
                    e.dataTransfer.effectAllowed = "move";
                  }}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => drop(e, { section: sec.id, beforeKey: i.key })}
                >
                  <span className={`type type-${i.type}`}>{typeLabel(t, i.type)}</span>
                  <button type="button" className="row-open" onClick={() => onOpen?.(i.key)}>
                    {i.title}
                  </button>
                  <span className={`status status-${i.status}`}>{statusName(i.status)}</span>
                  <span className={`prio prio-${i.priority}`} aria-label={t("Priority: {priority}", { priority: priorityLabel(t, i.priority) })} />
                  <span className="points" aria-label={i.estimate === null ? t("Not estimated") : t("Story points: {points}", { points: fmt(i.estimate) })}>
                    {i.estimate === null ? "–" : fmt(i.estimate)}
                  </span>
                  <small className="key">{i.key}</small>
                </li>
              ))}
            </ul>
          </section>
        );
      })}
      <QuickAdd projectKey={projectKey} />
      <CreateSprint projectKey={projectKey} />
    </div>
  );
}

const fmt = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));

function StartSprint({ disabled, onStart }: { disabled: boolean; onStart: (endDate: string) => void }) {
  const t = useT();
  // Jira asks for the sprint length on start; two weeks is the default.
  const [end, setEnd] = useState(() => new Date(Date.now() + 14 * 86_400_000).toISOString().slice(0, 10));
  return (
    <div className="start-sprint">
      <label>
        {t("End date")}
        <input type="date" value={end} onChange={(e) => setEnd(e.target.value)} />
      </label>
      <button type="button" disabled={disabled} title={disabled ? t("Complete the active sprint first") : undefined} onClick={() => onStart(end)}>
        {t("Start sprint")}
      </button>
    </div>
  );
}

function CreateSprint({ projectKey }: { projectKey: string }) {
  const t = useT();
  const qc = useQueryClient();
  const [name, setName] = useState("");
  const [goal, setGoal] = useState("");
  const create = useMutation({
    mutationFn: () => agileUseCases.createSprint(projectKey, name, goal),
    onSuccess: () => {
      setName("");
      setGoal("");
      return qc.invalidateQueries({ queryKey: ["sprints", projectKey] });
    },
  });
  function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (name.trim()) create.mutate();
  }
  return (
    <form className="panel inline create-sprint" onSubmit={onSubmit}>
      <h2>{t("New sprint")}</h2>
      <label>
        {t("Sprint name")}
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder={t("Sprint 1")} maxLength={100} required />
      </label>
      <label>
        {t("Goal")}
        <input value={goal} onChange={(e) => setGoal(e.target.value)} placeholder={t("What should this sprint achieve?")} />
      </label>
      <button type="submit" disabled={create.isPending}>
        {t("Create sprint")}
      </button>
      {create.isError && <p role="alert" className="error">{create.error.message}</p>}
    </form>
  );
}
