import { CopyButton } from "../../../components/ui/CopyButton";
import Modal from "../../../components/ui/Modal";
import { Select } from "../../../components/ui/Select";
import { SwitchRow } from "../../../components/ui/Switch";
import { useSlow } from "../../../hooks/useSlow";
import { hereName } from "../providers";
import { useWebServer } from "../useWebServer";
import { PortField } from "./PortField";

const TAILSCALE = /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./;
const REACH = [
  { value: "here", label: "Only this computer" },
  { value: "network", label: "Every device on your network" },
];

export function RemoteAccess() {
  const { wanted, status, busy, taken, apply, leaveIt } = useWebServer();
  const { enabled, port, expose } = wanted;
  const slow = useSlow(busy);
  const running = !!status?.running;
  const at = status?.port ?? port;

  const addresses = [
    ...(expose ? (status?.localIPs ?? []).map((ip) => ({ host: ip, where: TAILSCALE.test(ip) ? "Over Tailscale" : "On your network" })) : []),
    { host: "localhost", where: "On this computer" },
  ];
  const trouble = enabled && status && !running && !busy ? status.error : null;

  return (
    <>
      <SwitchRow
        label="Open Tron in a browser"
        note={`A terminal on ${hereName()}, from any device that can reach it.`}
        on={enabled}
        testId="toggle-webServer"
        onChange={(on) => void apply({ ...wanted, enabled: on })}
      />
      <div className="setting">
        <span className="setting-text">
          <b>Who can open it</b>
          <small>
            {expose
              ? "Anyone who can reach this port can use the terminal. Restrict it to trusted devices."
              : "Only accessible from this computer."}
          </small>
        </span>
        <Select
          label="Who can open it"
          testId="web-server-reach"
          value={expose ? "network" : "here"}
          options={REACH}
          onChange={(reach) => void apply({ ...wanted, expose: reach === "network" })}
        />
      </div>
      <PortField port={port} own={running ? at : null} onSave={(next) => void apply({ ...wanted, port: next })} />

      <section className="settings-group">
        <h2>Address</h2>
        <ul className="address-rows" data-testid="web-server-addresses">
          {running && !slow ? (
            addresses.map(({ host, where }) => {
              const url = `http://${host}:${at}`;
              return (
                <li key={host} className="address-row">
                  <span>
                    <b className="font-mono">{url}</b>
                    <small>{where}</small>
                  </span>
                  <CopyButton text={url} what={url} />
                  <a className="button" data-kind="ghost" href={url} target="_blank" rel="noreferrer">
                    Open
                  </a>
                </li>
              );
            })
          ) : (
            <li className="address-row" role="status">
              {slow ? (
                <>
                  <i className="spinner" aria-hidden />
                  <span>{enabled ? "Starting" : "Stopping"}</span>
                </>
              ) : trouble ? (
                <>
                  <i className="problem" aria-hidden />
                  <span>It did not start. {trouble}</span>
                  <button type="button" className="button" onClick={() => void apply(wanted)}>
                    Try again
                  </button>
                </>
              ) : (
                <span>{enabled ? "" : "It is off. Turn it on and the address to open is here."}</span>
              )}
            </li>
          )}
        </ul>
        <p className="settings-foot">
          {running && at !== port && `Port ${port} was taken, so it uses ${at} until it starts again. `}
          {expose
            ? "Use the IP address to access from other devices on your local network. For remote access, use Tailscale or a reverse proxy to securely expose this address."
            : ""}
        </p>
      </section>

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
