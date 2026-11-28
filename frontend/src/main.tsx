import {StrictMode} from "react";
import {createRoot} from "react-dom/client";
import {BrowserRouter, Route, Routes} from "react-router-dom";

import {Toast} from "@heroui/react";

import {AdminCodeProvider} from "./components/AdminCode";
import {AppShell} from "./components/AppShell";
import {ManagerPage} from "./pages/ManagerPage";
import {ManagersPage} from "./pages/ManagersPage";
import {NotFoundPage} from "./pages/NotFoundPage";
import {ReportPage} from "./pages/ReportPage";
import {OverviewPage} from "./pages/OverviewPage";
import {RecordPage} from "./pages/RecordPage";
import {RegulationPage} from "./pages/RegulationPage";
import {SettingsPage} from "./pages/SettingsPage";
import {ComparePage} from "./pages/ComparePage";
import {SignalsPage} from "./pages/SignalsPage";
import {TrustPage} from "./pages/TrustPage";
import {PricePage} from "./pages/PricePage";
import {HeadlinesDemo} from "./pages/HeadlinesDemo";
import {ShiftPage} from "./pages/ShiftPage";
import {VisitPage} from "./pages/VisitPage";

import "./styles.css";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <BrowserRouter basename={import.meta.env.BASE_URL.replace(/\/$/, "") || undefined}>
      <Routes>
        <Route element={<RecordPage />} path="/record" />
        <Route element={<ReportPage />} path="/report" />
        <Route element={<AppShell />}>
          <Route element={<OverviewPage />} index />
          <Route element={<ShiftPage />} path="/shifts/:id" />
          <Route element={<VisitPage />} path="/visits/:id" />
          <Route element={<ManagersPage />} path="/managers" />
          <Route element={<ManagerPage />} path="/managers/:id" />
          <Route element={<RegulationPage />} path="/regulation" />
          <Route element={<PricePage />} path="/price" />
          <Route element={<SettingsPage />} path="/settings" />
          <Route element={<SignalsPage />} path="/signals" />
          <Route element={<ComparePage />} path="/compare" />
          <Route element={<TrustPage />} path="/trust" />
          {import.meta.env.DEV ? <Route element={<HeadlinesDemo />} path="/dev/headlines" /> : null}
          <Route element={<NotFoundPage />} path="*" />
        </Route>
      </Routes>
    </BrowserRouter>
    <Toast.Provider placement="bottom" />
    <AdminCodeProvider />
  </StrictMode>,
);
