import { MotionConfig } from "framer-motion";
import { AppShell } from "./components/layout/AppShell";
import { AgentProvider } from "./contexts/AgentContext";
import { ConfigProvider } from "./contexts/ConfigContext";
import { HistoryProvider } from "./contexts/HistoryContext";
import { LayoutProvider } from "./contexts/LayoutContext";
import { MachineProvider } from "./contexts/MachineContext";
import { ThemeProvider } from "./contexts/ThemeContext";

const App = () => (
  <MotionConfig reducedMotion="user">
    <ConfigProvider>
      <ThemeProvider>
        <HistoryProvider>
          <AgentProvider>
            <LayoutProvider>
              <MachineProvider>
                <AppShell />
              </MachineProvider>
            </LayoutProvider>
          </AgentProvider>
        </HistoryProvider>
      </ThemeProvider>
    </ConfigProvider>
  </MotionConfig>
);

export default App;
