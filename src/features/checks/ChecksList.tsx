import { useQuery } from "@tanstack/react-query";
import { Ban, Check as Passed, Minus, Repeat, RotateCw, Wrench } from "lucide-react";
import type { Check, State, Why } from "../../../shared/checks.cjs";
import { MenuItem, MenuNote, MenuRule } from "../../components/ui/Menu";
import { checksOf, keepFixing } from "../../services/checks";
import { openUrlExternally } from "../../services/portForwards";
import { sayTime } from "../two/amounts";
import { ChecksSign } from "./ChecksSign";
import { startAgain, useChecksHere, useFixChecks } from "./useChecks";

/** So many are named: what has failed, waits or runs. All others are a number. */
const MOST = 6;
const NAMED = new Set<State>(["failed", "asks", "runs", "waits"]);
const EVERY_MS = 10_000;

const WHY: Record<Why, string> = {
  missing: "With GitHub’s own program gh installed, the checks of this branch stand here.",
  signin: "Sign in with “gh auth login”, and the checks of this branch stand here.",
  hidden: "GitHub does not show the checks of this repository to the account in gh.",
  away: "GitHub does not answer.",
};

const hintOf = ({ state, since, till }: Check) => (state === "asks" ? "Needs a yes" : state === "waits" ? "Waits" : since ? sayTime((till ?? Date.now()) - since) : "") || undefined;
const more = (checks: Check[], states: State[]) => checks.filter(({ state }) => states.includes(state)).length;

/** The checks of the branch, what has failed first. Nothing where the project is not on GitHub. */
export function ChecksList({ sessionId, open }: { sessionId: string; open: boolean }) {
  const followed = useChecksHere(sessionId);
  const { fixer, fix, fixFollowed } = useFixChecks(sessionId);
  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ["checks", sessionId],
    queryFn: () => checksOf(sessionId),
    enabled: open,
    refetchInterval: open && EVERY_MS,
    staleTime: 0,
    retry: false,
  });
  if (isLoading) return <><p className="menu-note checks-look"><i className="spinner" aria-hidden />Looking for checks</p><MenuRule /></>;
  if (isError || !data) return null;
  const { checks, why, url, sha, mayRepeat, keeps } = data;
  if (why || !checks.length) return <><MenuNote>{why ? WHY[why] : "Nothing was checked for the last push of this branch."}</MenuNote><MenuRule /></>;

  const named = checks.filter(({ state }) => NAMED.has(state)).slice(0, MOST);
  const [failed, runs, waits, cancelled, passed, skipped] = ([["failed"], ["runs"], ["waits", "asks"], ["cancelled"], ["passed"], ["skipped"]] satisfies State[][]).map((states) => more(checks, states) - more(named, states));
  const failures = more(checks, ["failed"]);
  const isAllWell = passed + skipped === checks.length;
  const onFix = () => {
    if (followed?.sha === sha) return void fixFollowed(followed);
    void fix({ sha, says: checks.length === 1 ? "The check failed" : `${failures} of ${checks.length} checks failed` });
  };
  const show = (address: string) => () => openUrlExternally(address);
  return (
    <div role="group" aria-label="Checks on GitHub" className="checks-list">
      <p className="menu-head"><span>Checks on GitHub</span><span>{`${passed + skipped + cancelled + failures} of ${checks.length}`}</span></p>
      {named.map((check) => (
        <MenuItem key={check.name + check.url} sign={<ChecksSign state={check.state} />} hint={hintOf(check)} onSelect={show(check.url ?? url)}>{check.name}</MenuItem>
      ))}
      {failed > 0 && <MenuItem sign={<ChecksSign state="failed" />} onSelect={show(url)}>{`${failed} more failed`}</MenuItem>}
      {runs > 0 && <MenuItem sign={<ChecksSign state="runs" />} onSelect={show(url)}>{`${runs} more ${runs === 1 ? "is" : "are"} running`}</MenuItem>}
      {waits > 0 && <MenuItem sign={<ChecksSign state="waits" />} onSelect={show(url)}>{`${waits} more ${waits === 1 ? "waits" : "wait"}`}</MenuItem>}
      {cancelled > 0 && <MenuItem icon={Ban} onSelect={show(url)}>{`${cancelled} cancelled`}</MenuItem>}
      {passed > 0 && <MenuItem icon={Passed} onSelect={show(url)}>{`${passed} passed`}</MenuItem>}
      {skipped > 0 && <MenuItem icon={Minus} onSelect={show(url)}>{`${skipped} skipped`}</MenuItem>}
      {failures > 0 && <MenuItem icon={Wrench} testId="fix-checks" onSelect={onFix}>{`Have ${fixer} fix it`}</MenuItem>}
      {mayRepeat && <MenuItem icon={RotateCw} testId="repeat-checks" onSelect={() => startAgain(sessionId, sha)}>{failures ? "Run failed checks again" : "Run cancelled checks again"}</MenuItem>}
      {!isAllWell && (
        <>
          <MenuItem icon={Repeat} isOn={!!keeps} testId="keep-fixing" onSelect={() => void keepFixing(sessionId, !keeps).then(() => refetch())}>Fix and push until they pass</MenuItem>
          <MenuNote>What fails goes to {fixer} by itself, up to three times. You hear when everything has passed, or when that did not help.</MenuNote>
        </>
      )}
      <MenuRule />
    </div>
  );
}
