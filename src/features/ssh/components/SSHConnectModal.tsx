import { useLayout } from "../../../contexts/LayoutContext";
import type { SSHConnectionConfig } from "../../../types";
import { ConnectPage } from "../../connect/ConnectPage";

interface SSHConnectModalProps {
  profileId?: string;
  show: boolean;
  resolvedTheme: "dark" | "light" | "modern";
  onConnect: (config: SSHConnectionConfig) => Promise<void>;
  onClose: () => void;
  preventClose?: boolean;
}

export default function SSHConnectModal({ profileId, show, onConnect, onClose, preventClose }: SSHConnectModalProps) {
  const { createRemoteTab } = useLayout();
  if (!show) return null;
  return (
    <div className="connect-cover">
      <ConnectPage
        machine={{ ssh: profileId }}
        onSsh={onConnect}
        onRemote={createRemoteTab}
        onClose={preventClose ? undefined : onClose}
      />
    </div>
  );
}
