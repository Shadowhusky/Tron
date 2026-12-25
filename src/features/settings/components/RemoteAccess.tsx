import Modal from "../../../components/ui/Modal";
import { Select } from "../../../components/ui/Select";
import { SwitchRow } from "../../../components/ui/Switch";
import { useSlow } from "../../../hooks/useSlow";
import { isElectronApp } from "../../../utils/platform";
import { hereName } from "../providers";
import { useWebServer } from "../useWebServer";
import { Devices } from "./Devices";
import { Https } from "./Https";
import { PortField } from "./PortField";

const REACH = [
  { value: "here", label: "Only this computer" },
  { value: "network", label: "Every device on your network" },
];

/** In a browser that is signed in, only the devices: the rest belongs to the computer. */
export const RemoteAccess = () => (isElectronApp() ? <OnThisComputer /> : <Devices />);

function OnThisComputer() {
  const { wanted, status, busy, taken, apply, stayAwake, leaveIt } = useWebServer();
  const { enabled, port, expose } = wanted;
  const slow = useSlow(busy);
  const running = !!status?.running;
  const at = status?.port ?? port;
  const trouble = enabled && status && !running && !busy ? status.error : null;

  return (
    <>
      <SwitchRow
        label="Open Tron in a browser"
        note={`Your terminals and your models on ${hereName()}, on every device you let in.`}
        on={enabled}
        testId="toggle-webServer"
        onChange={(on) => void apply({ ...wanted, enabled: on })}
      />
      <div className="setting">
        <span className="setting-text">
          <b>Who can reach it</b>
          <small>
            {expose ? "Every device on your network finds the page. Only devices you let in can use it." : "Only a browser on this computer."}
          </small>
        </span>
        <Select
          label="Who can reach it"
          testId="web-server-reach"
          value={expose ? "network" : "here"}
          options={REACH}
          onChange={(reach) => void apply({ ...wanted, expose: reach === "network" })}
        />
      </div>
      {expose && <Https on={!!wanted.https} port={running ? at : null} onChange={(https) => void apply({ ...wanted, https })} />}
      <PortField port={port} own={running ? at : null} onSave={(next) => void apply({ ...wanted, port: next })} />
      <SwitchRow
        label="Stay awake for your devices"
        note="They can only reach this computer while it is awake. On battery, or when you close the lid, it sleeps as usual."
        on={!!wanted.staysAwake}
        testId="toggle-staysAwakeForDevices"
        onChange={stayAwake}
      />

      {enabled && running && !slow ? (
        <Devices reachable={expose} letThemReach={() => apply({ ...wanted, expose: true })} />
      ) : (
        enabled && (
          <section className="settings-group">
            <h2>Devices</h2>
            <div className="address-row" role="status" data-testid="web-server-status">
              {slow ? (
                <>
                  <i className="spinner" aria-hidden />
                  <span>Starting</span>
                </>
              ) : trouble ? (
                <>
                  <i className="problem" aria-hidden />
                  <span>It did not start. {trouble}</span>
                  <button type="button" className="button" onClick={() => void apply(wanted)}>
                    Try again
                  </button>
                </>
              ) : null}
            </div>
          </section>
        )
      )}
      {running && at !== port && <p className="settings-foot">Port {port} was taken, so it uses {at} until it starts again.</p>}

      <Modal
        show={!!taken}
        onClose={leaveIt}
        title={`Port ${taken?.next.port} is in use`}
        description={`${taken?.by ?? "Another program"} is using it. Tron can stop it and take the port, and what it was doing is lost. Or pick another port.`}
        buttons={[
          { label: "Cancel", type: "ghost", onClick: leaveIt },
          { label: "Stop it and start", type: "danger", testId: "kill-port", onClick: () => taken && void apply(taken.next, true) },
        ]}
      />
    </>
  );
}
