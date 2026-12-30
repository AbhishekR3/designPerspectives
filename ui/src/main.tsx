import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@xyflow/react/dist/style.css";
import "./styles/tokens.css";
import "./styles/base.css";
import "./styles/layout.css";
import "./styles/overlays.css";
import "./styles/canvas.css";
import "./styles/panels.css";
import "./styles/dialogs.css";
import "./styles/testing.css";
import "./styles/pages.css";
import "./styles/home.css";
import { installFonts } from "./fonts/inter";
import { AuthGate } from "./pages/SignIn";
import { ErrorBoundary } from "./common/ErrorBoundary";
import { Tooltip } from "./common/Tooltip";
import { installNavigationGate } from "./common/unsavedRegistry";
import { installSaveShortcut } from "./common/saveShortcut";
import { installTheme } from "./common/theme";
import { installWindowClasses } from "./common/windowClasses";

// Before the app renders, so its popstate listener runs before the Router's and the hooks' (CAN-11).
installNavigationGate();
// Ctrl/Cmd+S on every page, including those outside App (CAN-12).
installSaveShortcut();
// The typeface, before the first text is drawn.
installFonts();
// Dark or light, set before the first render so that nothing flashes in the other one (MOD-14).
installTheme();
// The window-size attributes on <html> that the CSS rules use, set before the first render (CAN-05).
installWindowClasses();

const render = () =>
  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      <ErrorBoundary>
        <AuthGate />
      </ErrorBoundary>
      <Tooltip />
    </StrictMode>,
  );

// development only: the layout tuning panel, mounted before the first render so that the page is laid out once, with its saved
// values; production builds drop this branch and the file, and render at once. If the panel fails to load or mount, the app
// still renders and the console says that only the panel failed.
if (import.meta.env.DEV)
  void import("./dev/LayoutTuner")
    .then((m) => m.mountLayoutTuner())
    .catch((e: unknown) => console.warn("The layout tuning panel did not load:", e))
    .finally(render);
else render();
